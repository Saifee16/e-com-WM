import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { TOTP, Secret } from 'otpauth';
import { prisma } from '../../db/prisma.js';
import { env } from '../../config/env.js';

// Some deployments start the compiled API without a Prisma CLI.
export const ensureFactors = () => prisma.$executeRaw`
  CREATE TABLE IF NOT EXISTS admin_factors (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    encrypted_secret text NOT NULL,
    last_step bigint NOT NULL,
    recovery_hashes text[] NOT NULL
  )`;

const key = () => Buffer.from(hkdfSync('sha256', env.JWT_REFRESH_SECRET, '', 'admin-totp-v1', 32));
const seal = (userId: string, secret: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(userId));
  const data = Buffer.concat([cipher.update(secret), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
};
const open = (userId: string, encrypted: string) => {
  const bytes = Buffer.from(encrypted, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(userId));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString();
};
const digest = (code: string) => createHash('sha256').update(code).digest('hex');
export const setupKey = () => new Secret({ size: 20 }).base32;
const validatedStep = (secret: string, token: string) => {
  const timestamp = Date.now();
  const delta = new TOTP({ secret }).validate({ token, timestamp, window: 1 });
  return delta === null ? null : Math.floor(timestamp / 30000) + delta;
};

export const getFactor = async (id: string) => {
  const rows = await prisma.$queryRaw<{ encrypted_secret: string }[]>`
    SELECT encrypted_secret FROM admin_factors WHERE user_id = ${id}::uuid`;
  return rows[0]?.encrypted_secret;
};

export const enroll = async (id: string, secret: string, code: string) => {
  const step = validatedStep(secret, code);
  if (step === null) return null;
  const backup = Array.from({ length: 8 }, () => randomBytes(16).toString('hex'));
  return prisma.$transaction(async (tx) => {
    const inserted = await tx.$executeRaw`
      INSERT INTO admin_factors VALUES (${id}::uuid, ${seal(id, secret)}, ${step}, ${backup.map(digest)}::text[])
      ON CONFLICT DO NOTHING`;
    if (!inserted) return null;
    await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'MFA_ENABLED' } });
    await tx.auditLog.create({ data: { actorUserId: id, action: 'UPDATE', entityType: 'AdminMFA', entityId: id, after: { enabled: true } } });
    return backup;
  });
};

// A conditional update makes each authenticator step or recovery code single-use.
export const verifyFactor = async (id: string, encrypted: string, code: string, recovery?: string) => {
  if (/^[a-f0-9]{32}$/.test(code)) {
    const hash = digest(code);
    return await prisma.$executeRaw`UPDATE admin_factors SET recovery_hashes = array_remove(recovery_hashes, ${hash})
      WHERE user_id = ${id}::uuid AND ${hash} = ANY(recovery_hashes)` === 1;
  }
  if (!/^\d{6}$/.test(code)) return false;
  const step = validatedStep(open(id, encrypted), code);
  if (step === null) return false;
  if (recovery) {
    const hash = digest(recovery);
    return await prisma.$executeRaw`UPDATE admin_factors SET last_step = ${step}, recovery_hashes = array_remove(recovery_hashes, ${hash})
      WHERE user_id = ${id}::uuid AND last_step < ${step} AND encrypted_secret = ${encrypted} AND ${hash} = ANY(recovery_hashes)` === 1;
  }
  return await prisma.$executeRaw`UPDATE admin_factors SET last_step = ${step}
    WHERE user_id = ${id}::uuid AND last_step < ${step} AND encrypted_secret = ${encrypted}` === 1;
};
