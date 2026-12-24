import {
  createCustomerSchema,
  updateCustomerSchema,
} from '@poscloud/shared';
import { and, asc, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import { branches, customers, sales } from '../../db/schema.js';
import {
  getAccessibleBranchIdsFilter,
  requireActiveTenant,
  requireAuth,
  requireRole,
} from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';
import { AppError, getParam, getQueryString } from '../../utils/http.js';

export const customersRouter = Router();

customersRouter.use(
  requireAuth,
  requireActiveTenant,
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'),
);

customersRouter.get('/', async (req, res) => {
  const tenantId = req.tenant!.id;
  const search = getQueryString(req, 'search')?.toLowerCase();
  const branchFilter = getAccessibleBranchIdsFilter(req.auth!);

  const rows = await db
    .select()
    .from(customers)
    .where(eq(customers.tenantId, tenantId))
    .orderBy(asc(customers.name));

  const salesConds = [
    eq(sales.tenantId, tenantId),
    ne(sales.status, 'VOIDED'),
  ];
  if (branchFilter && branchFilter.length > 0) {
    salesConds.push(inArray(sales.branchId, branchFilter));
  }

  const stats =
    !branchFilter || branchFilter.length > 0
      ? await db
          .select({
            customerId: sales.customerId,
            purchaseCount: count(),
            totalSpent: sql<string>`coalesce(sum(${sales.totalAmount}), 0)`,
          })
          .from(sales)
          .where(and(...salesConds))
          .groupBy(sales.customerId)
      : [];

  const statMap = new Map(
    stats
      .filter((s) => s.customerId !== null)
      .map((s) => [
        s.customerId!,
        { purchaseCount: Number(s.purchaseCount), totalSpent: Number(s.totalSpent) },
      ]),
  );

  let list = rows.map((c) => ({
    ...c,
    purchaseCount: statMap.get(c.id)?.purchaseCount ?? 0,
    totalSpent: statMap.get(c.id)?.totalSpent ?? 0,
  }));

  if (search) {
    list = list.filter(
      (c) =>
        c.name.toLowerCase().includes(search) ||
        (c.documentNumber ?? '').toLowerCase().includes(search) ||
        (c.email ?? '').toLowerCase().includes(search) ||
        (c.phone ?? '').toLowerCase().includes(search),
    );
  }

  res.json({ customers: list });
});

customersRouter.get('/:id', async (req, res) => {
  const tenantId = req.tenant!.id;
  const id = getParam(req, 'id');
  const branchFilter = getAccessibleBranchIdsFilter(req.auth!);

  const [customer] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.id, id), eq(customers.tenantId, tenantId)))
    .limit(1);

  if (!customer) {
    throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Cliente no encontrado.');
  }

  const historyConds = [
    eq(sales.tenantId, tenantId),
    eq(sales.customerId, id),
  ];
  if (branchFilter && branchFilter.length > 0) {
    historyConds.push(inArray(sales.branchId, branchFilter));
  }

  const history =
    !branchFilter || branchFilter.length > 0
      ? await db
          .select({
            id: sales.id,
            receiptNumber: sales.receiptNumber,
            branchName: branches.name,
            status: sales.status,
            totalAmount: sales.totalAmount,
            createdAt: sales.createdAt,
          })
          .from(sales)
          .innerJoin(branches, eq(sales.branchId, branches.id))
          .where(and(...historyConds))
          .orderBy(desc(sales.createdAt))
          .limit(50)
      : [];

  const nonVoid = history.filter((h) => h.status !== 'VOIDED');
  res.json({
    customer: {
      ...customer,
      purchaseCount: nonVoid.length,
      totalSpent: nonVoid.reduce((s, h) => s + Number(h.totalAmount), 0),
    },
    sales: history.map((h) => ({ ...h, totalAmount: Number(h.totalAmount) })),
  });
});

customersRouter.post('/', validateBody(createCustomerSchema), async (req, res) => {
  const [created] = await db
    .insert(customers)
    .values({
      tenantId: req.tenant!.id,
      name: req.body.name,
      documentNumber: req.body.documentNumber ?? null,
      email: req.body.email || null,
      phone: req.body.phone ?? null,
      address: req.body.address ?? null,
      notes: req.body.notes ?? null,
    })
    .returning();
  res.status(201).json({ customer: created });
});

customersRouter.patch(
  '/:id',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateBody(updateCustomerSchema),
  async (req, res) => {
    const id = getParam(req, 'id');
    const patch: Partial<typeof customers.$inferInsert> = {};
    if (req.body.name !== undefined) patch.name = req.body.name;
    if (req.body.documentNumber !== undefined)
      patch.documentNumber = req.body.documentNumber;
    if (req.body.email !== undefined) patch.email = req.body.email || null;
    if (req.body.phone !== undefined) patch.phone = req.body.phone;
    if (req.body.address !== undefined) patch.address = req.body.address;
    if (req.body.notes !== undefined) patch.notes = req.body.notes;
    if (req.body.isActive !== undefined) patch.isActive = req.body.isActive;

    const [updated] = await db
      .update(customers)
      .set(patch)
      .where(and(eq(customers.id, id), eq(customers.tenantId, req.tenant!.id)))
      .returning();
    if (!updated) {
      throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Cliente no encontrado.');
    }

    await writeAuditLog(db, {
      tenantId: req.tenant!.id,
      actorUserId: req.auth!.userId,
      action: 'CUSTOMER_UPDATED',
      entityType: 'customer',
      entityId: id,
      metadata: { changedFields: Object.keys(patch) },
    });

    res.json({ customer: updated });
  },
);
