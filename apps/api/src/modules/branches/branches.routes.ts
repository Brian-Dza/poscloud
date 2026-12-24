import {
  createBranchSchema,
  createCashRegisterSchema,
  updateBranchSchema,
  updateCashRegisterSchema,
} from '@poscloud/shared';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  branches,
  branchInventory,
  cashRegisters,
  productVariants,
  tenants,
} from '../../db/schema.js';
import {
  assertBranchAccess,
  requireActiveTenant,
  requireAuth,
  requireRole,
} from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';
import { AppError, getParam } from '../../utils/http.js';

export const branchesRouter = Router();

branchesRouter.use(requireAuth, requireActiveTenant);

// GET /api/branches
branchesRouter.get('/', async (req, res) => {
  const tenantId = req.tenant!.id;
  // Restrict `?all=true` to management/inventory roles (never CASHIER)
  const canListAllBranches =
    req.auth!.role === 'TENANT_ADMIN' ||
    (req.query.all === 'true' &&
      (req.auth!.role === 'BRANCH_MANAGER' ||
        req.auth!.role === 'INVENTORY_CLERK'));

  let list: Array<typeof branches.$inferSelect>;
  if (canListAllBranches) {
    list = await db
      .select()
      .from(branches)
      .where(eq(branches.tenantId, tenantId))
      .orderBy(asc(branches.createdAt));
  } else if (req.auth!.branchIds.length === 0) {
    list = [];
  } else {
    list = await db
      .select()
      .from(branches)
      .where(
        and(
          eq(branches.tenantId, tenantId),
          inArray(branches.id, req.auth!.branchIds),
        ),
      )
      .orderBy(asc(branches.createdAt));
  }

  // Only return cash registers for branches the caller is authorized to access
  const regConds = [eq(cashRegisters.tenantId, tenantId)];
  if (req.auth!.role !== 'TENANT_ADMIN') {
    if (req.auth!.branchIds.length > 0) {
      regConds.push(inArray(cashRegisters.branchId, req.auth!.branchIds));
    }
  }

  const registers =
    req.auth!.role === 'TENANT_ADMIN' || req.auth!.branchIds.length > 0
      ? await db
          .select()
          .from(cashRegisters)
          .where(and(...regConds))
          .orderBy(asc(cashRegisters.code))
      : [];

  const regMap = new Map<string, Array<typeof cashRegisters.$inferSelect>>();
  for (const r of registers) {
    const arr = regMap.get(r.branchId) ?? [];
    arr.push(r);
    regMap.set(r.branchId, arr);
  }

  res.json({
    branches: list.map((b) => ({
      ...b,
      registers: regMap.get(b.id) ?? [],
    })),
  });
});

// POST /api/branches
branchesRouter.post(
  '/',
  requireRole('TENANT_ADMIN'),
  validateBody(createBranchSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;

    const created = await db.transaction(async (tx) => {
      // Lock tenant row to prevent concurrent branch quota bypass (TOCTOU)
      const [lockedTenant] = await tx
        .select({ maxBranches: tenants.maxBranches })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('update');

      const [bCount] = await tx
        .select({ total: count() })
        .from(branches)
        .where(eq(branches.tenantId, tenantId));

      if (Number(bCount?.total ?? 0) >= (lockedTenant?.maxBranches ?? 0)) {
        throw new AppError(
          403,
          'QUOTA_EXCEEDED',
          `Límite del plan alcanzado: máximo ${lockedTenant?.maxBranches ?? 0} sucursales.`,
        );
      }

      const [branch] = await tx
        .insert(branches)
        .values({
          tenantId,
          code: req.body.code,
          name: req.body.name,
          address: req.body.address ?? null,
          phone: req.body.phone ?? null,
          allowNegativeStock: req.body.allowNegativeStock,
          defaultTaxRate:
            req.body.defaultTaxRate != null
              ? Number(req.body.defaultTaxRate).toFixed(2)
              : null,
        })
        .returning();

      const [reg] = await tx
        .insert(cashRegisters)
        .values({
          tenantId,
          branchId: branch!.id,
          code: 'CAJA-1',
          name: 'Caja Principal 1',
        })
        .returning();

      // Initialize zero-stock rows for existing variants
      const variants = await tx
        .select({
          id: productVariants.id,
          defaultCost: productVariants.defaultCost,
        })
        .from(productVariants)
        .where(eq(productVariants.tenantId, tenantId));

      if (variants.length > 0) {
        await tx
          .insert(branchInventory)
          .values(
            variants.map((v) => ({
              tenantId,
              branchId: branch!.id,
              variantId: v.id,
              quantity: 0,
              minStock: 5,
              averageCost: v.defaultCost,
            })),
          )
          .onConflictDoNothing();
      }

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'BRANCH_CREATED',
        entityType: 'branch',
        entityId: branch!.id,
        metadata: { code: branch!.code, name: branch!.name },
      });

      return { ...branch!, registers: [reg!] };
    });

    res.status(201).json({ branch: created });
  },
);

// PATCH /api/branches/:id
branchesRouter.patch(
  '/:id',
  requireRole('TENANT_ADMIN'),
  validateBody(updateBranchSchema),
  async (req, res) => {
    const id = getParam(req, 'id');
    const tenantId = req.tenant!.id;

    const [existing] = await db
      .select()
      .from(branches)
      .where(and(eq(branches.id, id), eq(branches.tenantId, tenantId)))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'BRANCH_NOT_FOUND', 'Sucursal no encontrada.');
    }

    const patch: Partial<typeof branches.$inferInsert> = {};
    if (req.body.name !== undefined) patch.name = req.body.name;
    if (req.body.address !== undefined) patch.address = req.body.address;
    if (req.body.phone !== undefined) patch.phone = req.body.phone;
    if (req.body.allowNegativeStock !== undefined)
      patch.allowNegativeStock = req.body.allowNegativeStock;
    if (req.body.defaultTaxRate !== undefined)
      patch.defaultTaxRate =
        req.body.defaultTaxRate === null
          ? null
          : Number(req.body.defaultTaxRate).toFixed(2);
    if (req.body.isActive !== undefined) patch.isActive = req.body.isActive;

    const [updated] = await db
      .update(branches)
      .set(patch)
      .where(and(eq(branches.id, id), eq(branches.tenantId, tenantId)))
      .returning();

    await writeAuditLog(db, {
      tenantId,
      actorUserId: req.auth!.userId,
      action: 'BRANCH_UPDATED',
      entityType: 'branch',
      entityId: id,
      metadata: req.body,
    });

    res.json({ branch: updated });
  },
);

// GET /api/branches/:id/registers
branchesRouter.get('/:id/registers', async (req, res) => {
  const branchId = getParam(req, 'id');
  await assertBranchAccess(req, branchId);

  const registers = await db
    .select()
    .from(cashRegisters)
    .where(
      and(
        eq(cashRegisters.tenantId, req.tenant!.id),
        eq(cashRegisters.branchId, branchId),
      ),
    )
    .orderBy(asc(cashRegisters.code));

  res.json({ registers });
});

// POST /api/branches/:id/registers
branchesRouter.post(
  '/:id/registers',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateBody(createCashRegisterSchema),
  async (req, res) => {
    const branchId = getParam(req, 'id');
    await assertBranchAccess(req, branchId);

    const [created] = await db
      .insert(cashRegisters)
      .values({
        tenantId: req.tenant!.id,
        branchId,
        code: req.body.code,
        name: req.body.name,
      })
      .returning();

    await writeAuditLog(db, {
      tenantId: req.tenant!.id,
      actorUserId: req.auth!.userId,
      action: 'REGISTER_CREATED',
      entityType: 'cash_register',
      entityId: created!.id,
      metadata: { branchId, code: created!.code, name: created!.name },
    });

    res.status(201).json({ register: created });
  },
);

// PATCH /api/branches/:id/registers/:registerId
branchesRouter.patch(
  '/:id/registers/:registerId',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateBody(updateCashRegisterSchema),
  async (req, res) => {
    const branchId = getParam(req, 'id');
    const registerId = getParam(req, 'registerId');
    await assertBranchAccess(req, branchId);

    const patch: Partial<typeof cashRegisters.$inferInsert> = {};
    if (req.body.name !== undefined) patch.name = req.body.name;
    if (req.body.isActive !== undefined) patch.isActive = req.body.isActive;

    const [updated] = await db
      .update(cashRegisters)
      .set(patch)
      .where(
        and(
          eq(cashRegisters.id, registerId),
          eq(cashRegisters.branchId, branchId),
          eq(cashRegisters.tenantId, req.tenant!.id),
        ),
      )
      .returning();

    if (!updated) {
      throw new AppError(404, 'REGISTER_NOT_FOUND', 'Caja no encontrada.');
    }

    await writeAuditLog(db, {
      tenantId: req.tenant!.id,
      actorUserId: req.auth!.userId,
      action: 'REGISTER_UPDATED',
      entityType: 'cash_register',
      entityId: registerId,
      metadata: req.body,
    });

    res.json({ register: updated });
  },
);
