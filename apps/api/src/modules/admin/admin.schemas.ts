import { z } from 'zod';
import { ADMIN_ROLES } from '../auth/roles.js';

export const userIdParam = z.string().uuid();

export const userSearchSchema = z.object({
  q: z.string().max(50).optional(),
  role: z.enum(ADMIN_ROLES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export const setRolesSchema = z.object({ roles: z.array(z.enum(ADMIN_ROLES)).max(ADMIN_ROLES.length) });

export const setActiveSchema = z.object({ active: z.boolean(), reason: z.string().trim().min(3).max(500) });

export const auditQuerySchema = z.object({
  entityType: z.string().max(50).optional(),
  entityId: z.string().max(100).optional(),
  actorUserId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  beforeId: z.coerce.number().int().positive().optional(),
});

/** 6-digit TOTP code or a recovery code like `k7f3-9qx2`. */
export const mfaCodeSchema = z.object({ code: z.string().trim().min(6).max(9) });
export const totpOnlySchema = z.object({ code: z.string().regex(/^\d{6}$/) });
