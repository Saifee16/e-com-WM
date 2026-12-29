import Fastify from 'fastify';
import { Prisma } from '@prisma/client';
import { afterEach, expect, it, vi } from 'vitest';
import { adminRoutes } from './routes.js';

const tx = vi.hoisted(() => ({ user: { create: vi.fn() }, auditLog: { create: vi.fn() } }));
vi.mock('../../db/prisma.js', () => ({
  prisma: { $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx) },
}));
vi.mock('../../config/env.js', () => ({ env: {} }));
vi.mock('../auth/refresh.js', () => ({ revokeAllUserRefreshTokens: vi.fn() }));
vi.mock('../auth/session.js', () => ({
  requireChangedAdminPassword: async (request: { authUser: unknown }) => {
    request.authUser = { id: 'owner', role: 'SUPER_ADMIN' };
  },
  requireSuperAdminRole: async () => {},
}));
vi.mock('argon2', () => ({ default: { hash: async () => 'hashed' } }));

const payload = { firstName: 'Test', lastName: 'Operator', email: 'staff@example.com', password: 'ExamplePass123!' };
async function create() {
  const server = Fastify();
  try {
    await server.register(adminRoutes);
    return await server.inject({ method: 'POST', url: '/account-management', payload });
  } finally {
    await server.close();
  }
}
afterEach(() => vi.resetAllMocks());

it('writes the audit entry through the same transaction and excludes credentials', async () => {
  tx.user.create.mockResolvedValue({ ...payload, id: 'staff', passwordHash: 'hashed', createdAt: new Date() });
  const response = await create();
  expect(response.statusCode).toBe(201);
  expect(tx.user.create).toHaveBeenCalledWith({ data: expect.objectContaining({ mustChangePassword: true }) });
  expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorUserId: 'owner' }) });
  expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain('hashed');
  expect(response.body).not.toContain(payload.password);
});

it('does not acknowledge creation if the audit write fails', async () => {
  tx.user.create.mockResolvedValue({ ...payload, id: 'staff', createdAt: new Date() });
  tx.auditLog.create.mockRejectedValue(new Error('write failed'));
  expect((await create()).statusCode).toBe(500);
  expect(tx.auditLog.create).toHaveBeenCalledOnce();
});

it('reports concurrent email conflicts without writing another audit entry', async () => {
  tx.user.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('duplicate', {
    code: 'P2002', clientVersion: 'test', meta: { target: ['email'] },
  }));
  expect((await create()).statusCode).toBe(409);
  expect(tx.auditLog.create).not.toHaveBeenCalled();
});
