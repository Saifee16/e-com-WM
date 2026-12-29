import { createHash } from 'node:crypto';
import { getFactor, enroll, setupKey, verifyFactor } from './factors.js';
import type { FastifyPluginAsync } from 'fastify';
import argon2 from 'argon2';
import { z } from 'zod';
import { prisma } from '../../db/prisma.js';
import { fail, ok } from '../../utils/responses.js';
import { clearAuthSession, issueAccessToken, issueAuthSession } from '../auth/cookies.js';
import { exchangeGoogleUser, getGoogleAuthUrl } from '../auth/google.js';
import { exchangeFacebookUser, getFacebookAuthUrl } from '../auth/facebook.js';
import { authenticateAdmin, toSafeUser } from '../auth/session.js';
import { revokeAllUserRefreshTokens, revokeRefreshFamily, rotateRefreshToken } from '../auth/refresh.js';
import { env } from '../../config/env.js';
import {
  loginAbuseStore,
  normalizeLoginIdentifier,
  type LoginAbuseDecision,
} from '../auth/login-abuse.js';

const loginSchema = z.object({
  email: z.string().trim().email().transform(normalizeLoginIdentifier),
  password: z.string().min(1),
  code: z.string().trim().max(32).optional(),
});

const strongPasswordSchema = z.string()
  .min(12, 'Password must be at least 12 characters')
  .max(200)
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/[0-9]/, 'Password must contain a number')
  .regex(/[^A-Za-z0-9]/, 'Password must contain a special character');

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: strongPasswordSchema,
});

const googleCallbackSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(32),
});
const emptyBodySchema = z.undefined();

const failThrottledLogin = (reply: Parameters<typeof fail>[0], decision: LoginAbuseDecision) => {
  if (decision.retryAfterSeconds > 0) {
    reply.header('Retry-After', String(decision.retryAfterSeconds));
  }
  return fail(reply, 429, {
    code: 'LOGIN_TEMPORARILY_THROTTLED',
    message: 'Too many login attempts. Try again later.',
  });
};

export const adminAuthRoutes: FastifyPluginAsync = async (app) => {
  app.post('/login', {
    config: {
      rateLimit: {
        max: env.RATE_LIMIT_LOGIN_MAX,
        timeWindow: `${env.RATE_LIMIT_LOGIN_WINDOW_SECONDS} seconds`,
      },
    },
  }, async (request, reply) => {
    const body = loginSchema.parse(request.body);
    const throttle = await loginAbuseStore.check('admin', body.email);
    if (throttle.blocked) return failThrottledLogin(reply, throttle);

    const user = await prisma.user.findFirst({
      where: {
        email: body.email,
        role: { in: ['ADMIN', 'SUPER_ADMIN'] },
        status: 'ACTIVE',
        deletedAt: null,
      },
    });

    if (!user || !(await argon2.verify(user.passwordHash, body.password))) {
      const failure = await loginAbuseStore.recordFailure('admin', body.email);
      if (failure.blocked) return failThrottledLogin(reply, failure);

      return fail(reply, 401, {
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
    }

    const factor = await getFactor(user.id);
    if (factor && !body.code) return fail(reply, 403, { code: 'MFA_REQUIRED', message: 'Enter your authenticator or recovery code.' });
    if (factor && !await verifyFactor(user.id, factor, body.code!)) {
      await loginAbuseStore.recordFailure('admin', body.email);
      return fail(reply, 403, { code: 'MFA_INVALID', message: 'Invalid or already used code.' });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
    await loginAbuseStore.clear('admin', body.email);

    return reply.send(await issueAuthSession(user, request, reply, 'admin'));
  });

  app.get('/google/start', async (_request, reply) => {
    const authUrl = getGoogleAuthUrl(reply, 'admin');
    if (!authUrl) return;

    return ok(reply, { authUrl });
  });

  app.post('/google/callback', async (request, reply) => {
    const body = googleCallbackSchema.parse(request.body);
    const googleUser = await exchangeGoogleUser(body.code, body.state, request, reply, 'admin');
    if (!googleUser) return;

    const user = await prisma.user.findFirst({
      where: {
        email: googleUser.email,
        role: { in: ['ADMIN', 'SUPER_ADMIN'] },
        status: 'ACTIVE',
        deletedAt: null,
      },
    });

    if (!user) {
      return fail(reply, 403, {
        code: 'ADMIN_REQUIRED',
        message: 'Google admin login is only available for existing admin users',
      });
    }

    if (await getFactor(user.id)) {
      return fail(reply, 403, { code: 'MFA_REQUIRED', message: 'Use password and authenticator sign-in.' });
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return reply.send(await issueAuthSession(user, request, reply, 'admin'));
  });

  app.get('/facebook/start', async (_request, reply) => {
    const authUrl = getFacebookAuthUrl(reply, 'admin');
    if (!authUrl) return;
    return ok(reply, { authUrl });
  });

  app.post('/facebook/callback', async (request, reply) => {
    const body = googleCallbackSchema.parse(request.body);
    const facebookUser = await exchangeFacebookUser(body.code, body.state, request, reply, 'admin');
    if (!facebookUser) return;

    const user = await prisma.user.findFirst({
      where: {
        email: facebookUser.email,
        role: { in: ['ADMIN', 'SUPER_ADMIN'] },
        status: 'ACTIVE',
        deletedAt: null,
      },
    });
    if (!user) {
      return fail(reply, 403, {
        code: 'ADMIN_REQUIRED',
        message: 'Facebook admin login is only available for existing admin users',
      });
    }

    if (await getFactor(user.id)) {
      return fail(reply, 403, { code: 'MFA_REQUIRED', message: 'Use password and authenticator sign-in.' });
    }
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return reply.send(await issueAuthSession(user, request, reply, 'admin'));
  });

  app.post('/refresh', async (request, reply) => {
    emptyBodySchema.parse(request.body);
    const user = await rotateRefreshToken(request, reply, 'admin');
    if (!user) {
      clearAuthSession(reply, 'admin');
      return fail(reply, 401, { code: 'INVALID_REFRESH_TOKEN', message: 'Session expired' });
    }
    issueAccessToken(user, reply, 'admin', user.familyId);
    return ok(reply, toSafeUser(user));
  });

  const limited = { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } };
  app.post('/recover', limited, async (request, reply) => {
    const body = z.object({
      email: loginSchema.shape.email,
      recovery: z.string().regex(/^[a-f0-9]{32}$/),
      code: z.string().regex(/^\d{6}$/),
      newPassword: strongPasswordSchema,
    }).parse(request.body);
    const user = await prisma.user.findFirst({ where: { email: body.email, status: 'ACTIVE', deletedAt: null, role: { in: ['ADMIN','SUPER_ADMIN'] } } });
    const secret = user && await getFactor(user.id);
    if (!user || !secret || !await verifyFactor(user.id, secret, body.code, body.recovery)) {
      return fail(reply, 400, { code: 'RECOVERY_FAILED', message: 'Recovery failed. Use a fresh authenticator code and an unused recovery code.' });
    }
    const passwordHash = await argon2.hash(body.newPassword);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id, passwordHash: user.passwordHash }, data: { passwordHash, mustChangePassword: false } });
      await revokeAllUserRefreshTokens(user.id, 'ADMIN_RECOVERY', tx);
      await tx.auditLog.create({ data: { actorUserId: user.id, action: 'UPDATE', entityType: 'AdminRecovery', entityId: user.id } });
    });
    return ok(reply, { changed: true });
  });

  app.post('/accept', limited, async (request, reply) => {
    const body = z.object({ token: z.string().length(43), newPassword: strongPasswordSchema }).parse(request.body);
    const tokenHash = createHash('sha256').update('invite:' + body.token).digest('hex');
    const invite = await prisma.passwordResetToken.findUnique({ where: { tokenHash }, include: { user: true } });
    if (!invite || invite.consumedAt || invite.expiresAt <= new Date() || invite.user.role !== 'ADMIN'
      || invite.user.deletedAt || invite.user.status !== 'ACTIVE' || !invite.user.mustChangePassword || invite.user.lastLoginAt) {
      return fail(reply, 400, { code: 'INVALID_INVITE', message: 'Invitation invalid or expired.' });
    }
    const passwordHash = await argon2.hash(body.newPassword);
    const accepted = await prisma.$transaction(async (tx) => {
      const consumed = await tx.passwordResetToken.updateMany({ where: { id: invite.id, consumedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() } });
      if (!consumed.count) return false;
      await tx.user.update({ where: { id: invite.userId, role: 'ADMIN', status: 'ACTIVE', deletedAt: null, mustChangePassword: true, lastLoginAt: null, passwordHash: invite.user.passwordHash }, data: { passwordHash, mustChangePassword: false } });
      await tx.auditLog.create({ data: { actorUserId: invite.userId, action: 'UPDATE', entityType: 'AdminInvitation', entityId: invite.userId } });
      return true;
    });
    return accepted ? ok(reply, { accepted }) : fail(reply, 400, { code: 'INVALID_INVITE', message: 'Invitation already used.' });
  });

  await app.register(async (protectedApp) => {
    protectedApp.addHook('preHandler', authenticateAdmin);

    protectedApp.post('/mfa', limited, async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const body = z.object({ password: z.string().min(1), secret: z.string().regex(/^[A-Z2-7]{32}$/).optional(), code: z.string().length(6).optional() }).parse(request.body);
      const user = request.authUser!;
      if (user.mustChangePassword || !await argon2.verify(user.passwordHash, body.password)) {
        return fail(reply, 403, { code: 'AUTH_FAILED', message: 'Check your current password.' });
      }
      if (await getFactor(user.id)) return fail(reply, 409, { code: 'ENROLLED', message: 'Authenticator already enabled.' });
      if (!body.secret || !body.code) return ok(reply, { secret: setupKey() });
      const recovery = await enroll(user.id, body.secret, body.code);
      if (!recovery) return fail(reply, 400, { code: 'INVALID_CODE', message: 'Check your authenticator code.' });
      clearAuthSession(reply, 'admin');
      return ok(reply, { recovery });
    });

    protectedApp.get('/profile', async (request, reply) => {
      return ok(reply, toSafeUser(request.authUser!));
    });

    protectedApp.get('/me', async (request, reply) => {
      return ok(reply, toSafeUser(request.authUser!));
    });

    protectedApp.put('/password', async (request, reply) => {
      const body = passwordChangeSchema.parse(request.body);
      const currentUser = request.authUser!;
      if (!(await argon2.verify(currentUser.passwordHash, body.currentPassword))) {
        return fail(reply, 400, {
          code: 'INVALID_CURRENT_PASSWORD',
          message: 'Current password is incorrect',
        });
      }

      const updated = await prisma.user.update({
        where: { id: currentUser.id },
        data: { passwordHash: await argon2.hash(body.newPassword), mustChangePassword: false },
      });
      await revokeAllUserRefreshTokens(currentUser.id, 'ADMIN_PASSWORD_CHANGE');
      await prisma.auditLog.create({
        data: {
          actorUserId: currentUser.id,
          action: 'UPDATE',
          entityType: 'AdminAccountPassword',
          entityId: currentUser.id,
          after: { accountId: currentUser.id, passwordChanged: true, mustChangePassword: false },
        },
      });
      return reply.send(await issueAuthSession(updated, request, reply, 'admin'));
    });
  });

  app.post('/logout', async (request, reply) => {
    await revokeRefreshFamily(request, 'admin');
    clearAuthSession(reply, 'admin');
    return ok(reply, { loggedOut: true });
  });
};
