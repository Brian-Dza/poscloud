import bcrypt from 'bcryptjs';
import { and, count, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import { db, type DbOrTx } from '../db/index.js';
import { auditLogs, userBranches, users } from '../db/schema.js';
import { AppError } from '../utils/http.js';
import { writeAuditLog } from './audit.service.js';

const PIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_PER_ACTOR = 5;
const MAX_ATTEMPTS_PER_BRANCH = 15;

async function enforcePersistentPinRateLimit(params: {
  tenantId: string;
  branchId: string;
  actorUserId?: string;
}): Promise<void> {
  const since = new Date(Date.now() - PIN_WINDOW_MS);

  // Branch-wide cap stops distributed/multi-cashier PIN brute-forcing
  const [branchFails] = await db
    .select({ total: count() })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.tenantId, params.tenantId),
        eq(auditLogs.action, 'SUPERVISOR_PIN_FAILED'),
        eq(auditLogs.entityType, 'branch'),
        eq(auditLogs.entityId, params.branchId),
        gte(auditLogs.createdAt, since),
      ),
    );

  if (Number(branchFails?.total ?? 0) >= MAX_ATTEMPTS_PER_BRANCH) {
    throw new AppError(
      429,
      'PIN_RATE_LIMITED',
      'Demasiados intentos de PIN fallidos en esta sucursal. Espere 15 minutos.',
    );
  }

  // Per-actor cap prevents a single cashier from exhausting the entire branch quota
  if (params.actorUserId) {
    const [actorFails] = await db
      .select({ total: count() })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tenantId, params.tenantId),
          eq(auditLogs.actorUserId, params.actorUserId),
          eq(auditLogs.action, 'SUPERVISOR_PIN_FAILED'),
          eq(auditLogs.entityType, 'branch'),
          eq(auditLogs.entityId, params.branchId),
          gte(auditLogs.createdAt, since),
        ),
      );

    if (Number(actorFails?.total ?? 0) >= MAX_ATTEMPTS_PER_ACTOR) {
      throw new AppError(
        429,
        'PIN_RATE_LIMITED',
        'Demasiados intentos de PIN fallidos. Espere 15 minutos antes de reintentar.',
      );
    }
  }
}

export async function verifySupervisorPin(params: {
  tx: DbOrTx;
  tenantId: string;
  branchId: string;
  pin?: string;
  actorUserId?: string;
}): Promise<{ id: string; name: string; role: string }> {
  const { tx, tenantId, branchId, pin, actorUserId } = params;
  if (!pin || !/^\d{4,6}$/.test(pin.trim())) {
    throw new AppError(
      403,
      'SUPERVISOR_PIN_REQUIRED',
      'Se requiere un PIN de supervisor válido (4 a 6 dígitos) para autorizar esta operación.',
    );
  }

  await enforcePersistentPinRateLimit({ tenantId, branchId, actorUserId });

  // Candidates: active TENANT_ADMIN of tenant OR active BRANCH_MANAGER assigned to branchId
  const adminCandidates = await tx
    .select({
      id: users.id,
      name: users.name,
      role: users.role,
      supervisorPinHash: users.supervisorPinHash,
    })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        eq(users.isActive, true),
        eq(users.role, 'TENANT_ADMIN'),
        isNotNull(users.supervisorPinHash),
      ),
    );

  const managerLinks = await tx
    .select({ userId: userBranches.userId })
    .from(userBranches)
    .where(
      and(
        eq(userBranches.tenantId, tenantId),
        eq(userBranches.branchId, branchId),
      ),
    );

  const managerIds = managerLinks.map((m) => m.userId);
  const managerCandidates =
    managerIds.length > 0
      ? await tx
          .select({
            id: users.id,
            name: users.name,
            role: users.role,
            supervisorPinHash: users.supervisorPinHash,
          })
          .from(users)
          .where(
            and(
              eq(users.tenantId, tenantId),
              eq(users.isActive, true),
              eq(users.role, 'BRANCH_MANAGER'),
              inArray(users.id, managerIds),
              isNotNull(users.supervisorPinHash),
            ),
          )
      : [];

  const candidates = [...managerCandidates, ...adminCandidates];
  const cleanPin = pin.trim();

  for (const candidate of candidates) {
    if (!candidate.supervisorPinHash) continue;
    const match = await bcrypt.compare(cleanPin, candidate.supervisorPinHash);
    if (match) {
      return {
        id: candidate.id,
        name: candidate.name,
        role: candidate.role,
      };
    }
  }

  // Persist failure outside the caller transaction so rollbacks do NOT erase brute-force counts
  await writeAuditLog(db, {
    tenantId,
    actorUserId: actorUserId ?? null,
    action: 'SUPERVISOR_PIN_FAILED',
    entityType: 'branch',
    entityId: branchId,
    metadata: { branchId },
  });

  throw new AppError(
    403,
    'INVALID_SUPERVISOR_PIN',
    'PIN de supervisor incorrecto o sin autorización para esta sucursal.',
  );
}
