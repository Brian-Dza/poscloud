import { updateTenantSettingsSchema } from '@poscloud/shared';
import { and, count, eq } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import { branches, tenants, users } from '../../db/schema.js';
import {
  requireActiveTenant,
  requireAuth,
  requireRole,
} from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';

export const tenantRouter = Router();

tenantRouter.use(requireAuth, requireActiveTenant);

tenantRouter.get('/settings', async (req, res) => {
  const tenantId = req.tenant!.id;

  const [bCount] = await db
    .select({ total: count() })
    .from(branches)
    .where(eq(branches.tenantId, tenantId));

  const [uCount] = await db
    .select({ total: count() })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true)));

  res.json({
    tenant: req.tenant,
    usage: {
      branchCount: Number(bCount?.total ?? 0),
      maxBranches: req.tenant!.maxBranches,
      userCount: Number(uCount?.total ?? 0),
      maxUsers: req.tenant!.maxUsers,
    },
  });
});

tenantRouter.patch(
  '/settings',
  requireRole('TENANT_ADMIN'),
  validateBody(updateTenantSettingsSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const patch: Partial<typeof tenants.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (req.body.name !== undefined) patch.name = req.body.name;
    if (req.body.currencyCode !== undefined)
      patch.currencyCode = req.body.currencyCode;
    if (req.body.currencySymbol !== undefined)
      patch.currencySymbol = req.body.currencySymbol;
    if (req.body.defaultTaxRate !== undefined)
      patch.defaultTaxRate = Number(req.body.defaultTaxRate).toFixed(2);
    if (req.body.cashierMaxDiscountPct !== undefined)
      patch.cashierMaxDiscountPct = Number(
        req.body.cashierMaxDiscountPct,
      ).toFixed(2);
    if (req.body.taxId !== undefined) patch.taxId = req.body.taxId;
    if (req.body.receiptHeader !== undefined)
      patch.receiptHeader = req.body.receiptHeader;
    if (req.body.receiptFooter !== undefined)
      patch.receiptFooter = req.body.receiptFooter;

    const [updated] = await db
      .update(tenants)
      .set(patch)
      .where(eq(tenants.id, tenantId))
      .returning();

    await writeAuditLog(db, {
      tenantId,
      actorUserId: req.auth!.userId,
      action: 'TENANT_SETTINGS_UPDATED',
      entityType: 'tenant',
      entityId: tenantId,
      metadata: req.body,
    });

    res.json({ tenant: updated });
  },
);
