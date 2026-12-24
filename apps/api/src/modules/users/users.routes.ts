import { createUserSchema, updateUserSchema } from '@poscloud/shared';
import bcrypt from 'bcryptjs';
import { and, asc, count, eq, inArray, isNull, ne } from 'drizzle-orm';
import { Router } from 'express';
import { db, type DbOrTx } from '../../db/index.js';
import {
  branches,
  refreshTokens,
  tenants,
  userBranches,
  users,
} from '../../db/schema.js';
import {
  requireActiveTenant,
  requireAuth,
  requireRole,
} from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';
import { AppError, getParam } from '../../utils/http.js';

export const usersRouter = Router();

usersRouter.use(requireAuth, requireActiveTenant);

async function validateTenantBranches(
  dbConn: DbOrTx,
  tenantId: string,
  branchIds: string[],
) {
  if (branchIds.length === 0) return [];
  const uniqueIds = Array.from(new Set(branchIds));
  const found = await dbConn
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), inArray(branches.id, uniqueIds)));
  if (found.length !== uniqueIds.length) {
    throw new AppError(
      400,
      'INVALID_BRANCH',
      'Una o más sucursales no pertenecen a esta empresa.',
    );
  }
  return uniqueIds;
}

// GET /api/users
usersRouter.get(
  '/',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  async (req, res) => {
    const tenantId = req.tenant!.id;

    const list = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        isActive: users.isActive,
        supervisorPinHash: users.supervisorPinHash,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.tenantId, tenantId))
      .orderBy(asc(users.createdAt));

    const links = await db
      .select({
        userId: userBranches.userId,
        branchId: userBranches.branchId,
      })
      .from(userBranches)
      .where(eq(userBranches.tenantId, tenantId));

    const map = new Map<string, string[]>();
    for (const l of links) {
      const arr = map.get(l.userId) ?? [];
      arr.push(l.branchId);
      map.set(l.userId, arr);
    }

    const sanitized = list.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      hasSupervisorPin: Boolean(u.supervisorPinHash),
      branchIds: map.get(u.id) ?? [],
      createdAt: u.createdAt,
    }));

    const result =
      req.auth!.role === 'TENANT_ADMIN'
        ? sanitized
        : sanitized
            .filter(
              (u) =>
                u.role !== 'TENANT_ADMIN' &&
                u.branchIds.some((bid) => req.auth!.branchIds.includes(bid)),
            )
            .map((u) => ({
              ...u,
              branchIds: u.branchIds.filter((bid) =>
                req.auth!.branchIds.includes(bid),
              ),
            }));

    res.json({ users: result });
  },
);

// POST /api/users
usersRouter.post(
  '/',
  requireRole('TENANT_ADMIN'),
  validateBody(createUserSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;

    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const supervisorPinHash = req.body.supervisorPin
      ? await bcrypt.hash(req.body.supervisorPin, 10)
      : null;

    const created = await db.transaction(async (tx) => {
      // Lock tenant row to prevent concurrent quota bypass (TOCTOU)
      const [lockedTenant] = await tx
        .select({ maxUsers: tenants.maxUsers })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('update');

      if (req.body.isActive) {
        const [uCount] = await tx
          .select({ total: count() })
          .from(users)
          .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)));

        if (Number(uCount?.total ?? 0) >= (lockedTenant?.maxUsers ?? 0)) {
          throw new AppError(
            403,
            'QUOTA_EXCEEDED',
            `Límite del plan alcanzado: máximo ${lockedTenant?.maxUsers ?? 0} usuarios activos.`,
          );
        }
      }

      const validBranchIds = await validateTenantBranches(
        tx,
        tenantId,
        req.body.branchIds,
      );

      const [u] = await tx
        .insert(users)
        .values({
          tenantId,
          role: req.body.role,
          name: req.body.name,
          email: req.body.email,
          passwordHash,
          supervisorPinHash,
          isActive: req.body.isActive,
        })
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          isActive: users.isActive,
          createdAt: users.createdAt,
        });

      if (validBranchIds.length > 0) {
        await tx.insert(userBranches).values(
          validBranchIds.map((branchId) => ({
            tenantId,
            userId: u!.id,
            branchId,
          })),
        );
      }

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'USER_CREATED',
        entityType: 'user',
        entityId: u!.id,
        metadata: { email: u!.email, role: u!.role },
      });

      return {
        ...u!,
        hasSupervisorPin: Boolean(supervisorPinHash),
        branchIds: validBranchIds,
      };
    });

    res.status(201).json({ user: created });
  },
);

// PATCH /api/users/:id
usersRouter.patch(
  '/:id',
  requireRole('TENANT_ADMIN'),
  validateBody(updateUserSchema),
  async (req, res) => {
    const id = getParam(req, 'id');
    const tenantId = req.tenant!.id;

    const patch: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    const changedFields: string[] = [];
    if (req.body.name !== undefined) {
      patch.name = req.body.name;
      changedFields.push('name');
    }
    if (req.body.role !== undefined) {
      patch.role = req.body.role;
      changedFields.push('role');
    }
    if (req.body.isActive !== undefined) {
      patch.isActive = req.body.isActive;
      changedFields.push('isActive');
    }
    if (req.body.password !== undefined) {
      patch.passwordHash = await bcrypt.hash(req.body.password, 12);
      changedFields.push('password');
    }
    if (req.body.supervisorPin !== undefined) {
      patch.supervisorPinHash =
        req.body.supervisorPin === null
          ? null
          : await bcrypt.hash(req.body.supervisorPin, 10);
      changedFields.push('supervisorPin');
    }

    const updated = await db.transaction(async (tx) => {
      const [lockedTenant] = await tx
        .select({ maxUsers: tenants.maxUsers })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('update');

      const [existing] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
        .for('update');

      if (!existing) {
        throw new AppError(404, 'USER_NOT_FOUND', 'Usuario no encontrado.');
      }

      // Prevent locking out the tenant by deactivating/demoting the last active TENANT_ADMIN
      const removingAdminPrivilege =
        existing.role === 'TENANT_ADMIN' &&
        existing.isActive &&
        (req.body.isActive === false ||
          (req.body.role !== undefined && req.body.role !== 'TENANT_ADMIN'));

      if (removingAdminPrivilege) {
        const [otherAdmins] = await tx
          .select({ total: count() })
          .from(users)
          .where(
            and(
              eq(users.tenantId, tenantId),
              eq(users.role, 'TENANT_ADMIN'),
              eq(users.isActive, true),
              ne(users.id, id),
            ),
          );
        if (Number(otherAdmins?.total ?? 0) === 0) {
          throw new AppError(
            409,
            'LAST_ADMIN_REQUIRED',
            'Debe existir al menos un administrador activo en la empresa.',
          );
        }
      }

      if (req.body.isActive === true && !existing.isActive) {
        const [uCount] = await tx
          .select({ total: count() })
          .from(users)
          .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)));

        if (Number(uCount?.total ?? 0) >= (lockedTenant?.maxUsers ?? 0)) {
          throw new AppError(
            403,
            'QUOTA_EXCEEDED',
            `Límite del plan alcanzado: máximo ${lockedTenant?.maxUsers ?? 0} usuarios activos.`,
          );
        }
      }

      const [u] = await tx
        .update(users)
        .set(patch)
        .where(and(eq(users.id, id), eq(users.tenantId, tenantId)))
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          isActive: users.isActive,
          supervisorPinHash: users.supervisorPinHash,
          createdAt: users.createdAt,
        });

      let branchIds: string[];
      if (req.body.branchIds !== undefined) {
        branchIds = await validateTenantBranches(tx, tenantId, req.body.branchIds);
        changedFields.push('branchIds');
        await tx
          .delete(userBranches)
          .where(
            and(
              eq(userBranches.userId, id),
              eq(userBranches.tenantId, tenantId),
            ),
          );
        if (branchIds.length > 0) {
          await tx.insert(userBranches).values(
            branchIds.map((branchId) => ({
              tenantId,
              userId: id,
              branchId,
            })),
          );
        }
      } else {
        const links = await tx
          .select({ branchId: userBranches.branchId })
          .from(userBranches)
          .where(
            and(
              eq(userBranches.userId, id),
              eq(userBranches.tenantId, tenantId),
            ),
          );
        branchIds = links.map((l) => l.branchId);
      }

      // Revoke all refresh tokens on password change, role change, or deactivation
      const mustRevokeSessions =
        req.body.password !== undefined ||
        (req.body.role !== undefined && req.body.role !== existing.role) ||
        req.body.isActive === false;

      if (mustRevokeSessions) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(refreshTokens.userId, id),
              isNull(refreshTokens.revokedAt),
            ),
          );
      }

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'USER_UPDATED',
        entityType: 'user',
        entityId: id,
        metadata: {
          changedFields,
          sessionsRevoked: mustRevokeSessions,
        },
      });

      return {
        id: u!.id,
        name: u!.name,
        email: u!.email,
        role: u!.role,
        isActive: u!.isActive,
        hasSupervisorPin: Boolean(u!.supervisorPinHash),
        branchIds,
        createdAt: u!.createdAt,
      };
    });

    res.json({ user: updated });
  },
);
