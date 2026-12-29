import { z } from 'zod';

export const adminPage = z.coerce.number().int().min(1).max(1000000).default(1);
export const adminWindow = (page: number, oldest = false) => ({
  skip: (page - 1) * 100,
  take: 101,
  orderBy: [{ createdAt: oldest ? 'asc' as const : 'desc' as const }, { id: 'desc' as const }],
});
