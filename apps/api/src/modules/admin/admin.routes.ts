import {
  createTenantAdminSchema,
  updateTenantAdminSchema,
} from '@poscloud/shared';
import bcrypt from 'bcryptjs';
import { and, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  branches,
  cashRegisters,
  refreshTokens,
  sales,
  tenants,
  users,
} from '../../db/schema.js';
import { requireAuth, requireSuperAdmin } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';
import { AppError, getParam } from '../../utils/http.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireSuperAdmin);

// GET /api/admin/tenants
adminRouter.get('/tenants', async (_req, res) => {
  const allTenants = await db
    .select()
    .from(tenants)
    .orderBy(desc(tenants.createdAt));

  const branchCounts = await db
    .select({ tenantId: branches.tenantId, total: count() })
    .from(branches)
    .groupBy(branches.tenantId);

  const userCounts = await db
    .select({ tenantId: users.tenantId, total: count() })
    .from(users)
    .where(eq(users.isActive, true))
    .groupBy(users.tenantId);

  const salesStats = await db
    .select({
      tenantId: sales.tenantId,
      salesCount: count(),
      totalRevenue: sql<string>`coalesce(sum(${sales.totalAmount}), 0)`,
    })
    .from(sales)
    .where(ne(sales.status, 'VOIDED'))
    .groupBy(sales.tenantId);

  const bMap = new Map(branchCounts.map((b) => [b.tenantId, Number(b.total)]));
  const uMap = new Map(
    userCounts
      .filter((u) => u.tenantId !== null)
      .map((u) => [u.tenantId!, Number(u.total)]),
  );
  const sMap = new Map(
    salesStats.map((s) => [
      s.tenantId,
      { salesCount: Number(s.salesCount), totalRevenue: Number(s.totalRevenue) },
    ]),
  );

  const items = allTenants.map((t) => ({
    ...t,
    branchCount: bMap.get(t.id) ?? 0,
    userCount: uMap.get(t.id) ?? 0,
    salesCount: sMap.get(t.id)?.salesCount ?? 0,
    totalRevenue: sMap.get(t.id)?.totalRevenue ?? 0,
  }));

  res.json({
    tenants: items,
    summary: {
      totalTenants: allTenants.length,
      activeTenants: allTenants.filter((t) => t.status === 'ACTIVE').length,
      suspendedTenants: allTenants.filter((t) => t.status === 'SUSPENDED').length,
      totalBranches: Array.from(bMap.values()).reduce((a, b) => a + b, 0),
      totalUsers: Array.from(uMap.values()).reduce((a, b) => a + b, 0),
    },
  });
});

// POST /api/admin/tenants
adminRouter.post(
  '/tenants',
  validateBody(createTenantAdminSchema),
  async (req, res) => {
    const input = req.body;
    const existingSlug = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, input.slug))
      .limit(1);
    if (existingSlug.length > 0) {
      throw new AppError(
        409,
        'TENANT_SLUG_TAKEN',
        `El identificador de empresa "${input.slug}" ya está en uso.`,
      );
    }

    const passwordHash = await bcrypt.hash(input.adminPassword, 12);

    const tenant = await db.transaction(async (tx) => {
      const [createdTenant] = await tx
        .insert(tenants)
        .values({
          name: input.name,
          slug: input.slug,
          status: 'ACTIVE',
          planName: input.planName,
          maxBranches: input.maxBranches,
          maxUsers: input.maxUsers,
          currencyCode: input.currencyCode,
          currencySymbol: input.currencySymbol,
          defaultTaxRate: Number(input.defaultTaxRate).toFixed(2),
          receiptHeader: input.name,
          receiptFooter: '¡Gracias por su compra!',
        })
        .returning();

      const [branch] = await tx
        .insert(branches)
        .values({
          tenantId: createdTenant!.id,
          code: 'SUC-01',
          name: input.branchName,
        })
        .returning();

      await tx.insert(cashRegisters).values({
        tenantId: createdTenant!.id,
        branchId: branch!.id,
        code: 'CAJA-1',
        name: 'Caja Principal 1',
      });

      await tx.insert(users).values({
        tenantId: createdTenant!.id,
        role: 'TENANT_ADMIN',
        name: input.adminName,
        email: input.adminEmail,
        passwordHash,
        isActive: true,
      });

      await writeAuditLog(tx, {
        tenantId: createdTenant!.id,
        actorUserId: req.auth!.userId,
        action: 'ADMIN_TENANT_CREATED',
        entityType: 'tenant',
        entityId: createdTenant!.id,
        metadata: { slug: createdTenant!.slug, planName: createdTenant!.planName },
      });

      return createdTenant!;
    });

    res.status(201).json({ tenant });
  },
);

// PATCH /api/admin/tenants/:id
adminRouter.patch(
  '/tenants/:id',
  validateBody(updateTenantAdminSchema),
  async (req, res) => {
    const id = getParam(req, 'id');
    const [existing] = await db
      .select()
      .from(tenants)
      .where(eq(tenants.id, id))
      .limit(1);

    if (!existing) {
      throw new AppError(404, 'TENANT_NOT_FOUND', 'Empresa no encontrada.');
    }

    const patch: Partial<typeof tenants.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (req.body.status !== undefined) patch.status = req.body.status;
    if (req.body.planName !== undefined) patch.planName = req.body.planName;
    if (req.body.maxBranches !== undefined) patch.maxBranches = req.body.maxBranches;
    if (req.body.maxUsers !== undefined) patch.maxUsers = req.body.maxUsers;

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(tenants)
        .set(patch)
        .where(eq(tenants.id, id))
        .returning();

      // Revoke all active refresh tokens when suspending a tenant
      if (req.body.status === 'SUSPENDED') {
        const tenantUsers = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.tenantId, id));
        if (tenantUsers.length > 0) {
          await tx
            .update(refreshTokens)
            .set({ revokedAt: new Date() })
            .where(
              and(
                inArray(
                  refreshTokens.userId,
                  tenantUsers.map((u) => u.id),
                ),
                isNull(refreshTokens.revokedAt),
              ),
            );
        }
      }

      await writeAuditLog(tx, {
        tenantId: id,
        actorUserId: req.auth!.userId,
        action: 'ADMIN_TENANT_UPDATED',
        entityType: 'tenant',
        entityId: id,
        metadata: req.body,
      });

      return row!;
    });

    res.json({ tenant: updated });
  },
);
