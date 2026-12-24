import {
  createPurchaseOrderSchema,
  createSupplierSchema,
  listPurchaseOrdersQuerySchema,
  receivePurchaseOrderSchema,
  updateSupplierSchema,
  type PurchaseStatus,
} from '@poscloud/shared';
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  branches,
  products,
  productVariants,
  purchaseOrderItems,
  purchaseOrders,
  suppliers,
  tenants,
} from '../../db/schema.js';
import {
  assertBranchAccess,
  getAccessibleBranchIdsFilter,
  requireActiveTenant,
  requireAuth,
  requireRole,
} from '../../middleware/auth.js';
import {
  getValidatedQuery,
  validateBody,
  validateQuery,
} from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';
import {
  applyInventoryChange,
  invKey,
  lockBranchInventoryBatch,
} from '../../services/inventory.service.js';
import {
  AppError,
  formatSequentialCode,
  getParam,
} from '../../utils/http.js';

export const purchasesRouter = Router();

purchasesRouter.use(
  requireAuth,
  requireActiveTenant,
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'INVENTORY_CLERK'),
);

// ---- Suppliers ----
purchasesRouter.get('/suppliers', async (req, res) => {
  const list = await db
    .select()
    .from(suppliers)
    .where(eq(suppliers.tenantId, req.tenant!.id))
    .orderBy(asc(suppliers.name));
  res.json({ suppliers: list });
});

purchasesRouter.post(
  '/suppliers',
  validateBody(createSupplierSchema),
  async (req, res) => {
    const [created] = await db
      .insert(suppliers)
      .values({
        tenantId: req.tenant!.id,
        name: req.body.name,
        taxId: req.body.taxId ?? null,
        email: req.body.email || null,
        phone: req.body.phone ?? null,
        address: req.body.address ?? null,
        notes: req.body.notes ?? null,
      })
      .returning();
    res.status(201).json({ supplier: created });
  },
);

purchasesRouter.patch(
  '/suppliers/:id',
  validateBody(updateSupplierSchema),
  async (req, res) => {
    const id = getParam(req, 'id');
    const patch: Partial<typeof suppliers.$inferInsert> = {};
    if (req.body.name !== undefined) patch.name = req.body.name;
    if (req.body.taxId !== undefined) patch.taxId = req.body.taxId;
    if (req.body.email !== undefined) patch.email = req.body.email || null;
    if (req.body.phone !== undefined) patch.phone = req.body.phone;
    if (req.body.address !== undefined) patch.address = req.body.address;
    if (req.body.notes !== undefined) patch.notes = req.body.notes;
    if (req.body.isActive !== undefined) patch.isActive = req.body.isActive;

    const [updated] = await db
      .update(suppliers)
      .set(patch)
      .where(and(eq(suppliers.id, id), eq(suppliers.tenantId, req.tenant!.id)))
      .returning();

    if (!updated) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Proveedor no encontrado.');
    res.json({ supplier: updated });
  },
);

// ---- Purchase Orders ----
async function loadPoDetail(tenantId: string, poId: string) {
  const [po] = await db
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.tenantId, tenantId)))
    .limit(1);

  if (!po) throw new AppError(404, 'PO_NOT_FOUND', 'Orden de compra no encontrada.');

  const [sup] = await db
    .select({ name: suppliers.name })
    .from(suppliers)
    .where(eq(suppliers.id, po.supplierId))
    .limit(1);

  const [br] = await db
    .select({ name: branches.name, code: branches.code })
    .from(branches)
    .where(eq(branches.id, po.branchId))
    .limit(1);

  const items = await db
    .select({
      id: purchaseOrderItems.id,
      variantId: purchaseOrderItems.variantId,
      sku: productVariants.sku,
      productName: products.name,
      variantName: productVariants.variantName,
      hasVariants: products.hasVariants,
      orderedQty: purchaseOrderItems.orderedQty,
      receivedQty: purchaseOrderItems.receivedQty,
      unitCost: purchaseOrderItems.unitCost,
    })
    .from(purchaseOrderItems)
    .innerJoin(productVariants, eq(purchaseOrderItems.variantId, productVariants.id))
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(
      and(
        eq(purchaseOrderItems.tenantId, tenantId),
        eq(purchaseOrderItems.purchaseOrderId, poId),
      ),
    );

  return {
    ...po,
    totalAmount: Number(po.totalAmount),
    supplierName: sup?.name ?? '',
    branchName: br?.name ?? '',
    branchCode: br?.code ?? '',
    items: items.map((i) => ({ ...i, unitCost: Number(i.unitCost) })),
  };
}

purchasesRouter.get(
  '/orders',
  validateQuery(listPurchaseOrdersQuerySchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const query = getValidatedQuery<{
      branchId?: string;
      status?: PurchaseStatus;
    }>(req);

    const branchFilter = getAccessibleBranchIdsFilter(req.auth!, query.branchId);
    if (branchFilter && branchFilter.length === 0) {
      res.json({ orders: [] });
      return;
    }

    const conditions = [eq(purchaseOrders.tenantId, tenantId)];
    if (branchFilter) conditions.push(inArray(purchaseOrders.branchId, branchFilter));
    if (query.status) {
      conditions.push(eq(purchaseOrders.status, query.status));
    }

  const rows = await db
    .select({
      id: purchaseOrders.id,
      orderNumber: purchaseOrders.orderNumber,
      supplierId: purchaseOrders.supplierId,
      supplierName: suppliers.name,
      branchId: purchaseOrders.branchId,
      branchName: branches.name,
      status: purchaseOrders.status,
      totalAmount: purchaseOrders.totalAmount,
      notes: purchaseOrders.notes,
      orderedAt: purchaseOrders.orderedAt,
      receivedAt: purchaseOrders.receivedAt,
      createdAt: purchaseOrders.createdAt,
    })
    .from(purchaseOrders)
    .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
    .innerJoin(branches, eq(purchaseOrders.branchId, branches.id))
    .where(and(...conditions))
    .orderBy(desc(purchaseOrders.createdAt));

  res.json({
    orders: rows.map((r) => ({ ...r, totalAmount: Number(r.totalAmount) })),
  });
});

purchasesRouter.get('/orders/:id', async (req, res) => {
  const po = await loadPoDetail(req.tenant!.id, getParam(req, 'id'));
  await assertBranchAccess(req, po.branchId);
  res.json({ order: po });
});

purchasesRouter.post(
  '/orders',
  validateBody(createPurchaseOrderSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const { supplierId, branchId, notes, orderImmediately, items } = req.body;

    await assertBranchAccess(req, branchId);

    const [sup] = await db
      .select({ id: suppliers.id })
      .from(suppliers)
      .where(and(eq(suppliers.id, supplierId), eq(suppliers.tenantId, tenantId)))
      .limit(1);
    if (!sup) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Proveedor no encontrado.');

    const vIds: string[] = Array.from(
      new Set(items.map((i: { variantId: string }) => i.variantId)),
    );
    if (vIds.length !== items.length) {
      throw new AppError(
        400,
        'DUPLICATE_VARIANT',
        'No se permiten variantes duplicadas dentro de la misma orden de compra.',
      );
    }

    const foundVars = await db
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.tenantId, tenantId),
          inArray(productVariants.id, vIds),
        ),
      );
    if (foundVars.length !== vIds.length) {
      throw new AppError(400, 'INVALID_VARIANT', 'Uno o más productos no son válidos.');
    }

    const totalAmount = items.reduce(
      (sum: number, i: { orderedQty: number; unitCost: number }) =>
        sum + i.orderedQty * Number(i.unitCost),
      0,
    );

    const poId = await db.transaction(async (tx) => {
      // Lock tenant row to serialize sequential orderNumber generation
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('update');

      const [cnt] = await tx
        .select({ total: count() })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.tenantId, tenantId));

      const orderNumber = formatSequentialCode('OC', Number(cnt?.total ?? 0) + 1);
      const [po] = await tx
        .insert(purchaseOrders)
        .values({
          tenantId,
          orderNumber,
          supplierId,
          branchId,
          status: orderImmediately ? 'ORDERED' : 'DRAFT',
          notes: notes ?? null,
          totalAmount: totalAmount.toFixed(2),
          createdByUserId: req.auth!.userId,
          orderedAt: orderImmediately ? new Date() : null,
        })
        .returning();

      await tx.insert(purchaseOrderItems).values(
        items.map((i: { variantId: string; orderedQty: number; unitCost: number }) => ({
          tenantId,
          purchaseOrderId: po!.id,
          variantId: i.variantId,
          orderedQty: i.orderedQty,
          receivedQty: 0,
          unitCost: Number(i.unitCost).toFixed(4),
        })),
      );

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'PO_CREATED',
        entityType: 'purchase_order',
        entityId: po!.id,
        metadata: { orderNumber, branchId, supplierId, status: po!.status },
      });

      return po!.id;
    });

    res.status(201).json({ order: await loadPoDetail(tenantId, poId) });
  },
);

purchasesRouter.post('/orders/:id/order', async (req, res) => {
  const tenantId = req.tenant!.id;
  const id = getParam(req, 'id');
  const [po] = await db
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)))
    .limit(1);
  if (!po) throw new AppError(404, 'PO_NOT_FOUND', 'Orden no encontrada.');
  await assertBranchAccess(req, po.branchId);
  if (po.status !== 'DRAFT') {
    throw new AppError(409, 'INVALID_PO_STATE', 'Solo borradores pueden marcarse como ordenadas.');
  }

  await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)))
      .for('update');
    if (fresh?.status !== 'DRAFT') {
      throw new AppError(409, 'INVALID_PO_STATE', 'Solo borradores pueden marcarse como ordenadas.');
    }

    await tx
      .update(purchaseOrders)
      .set({ status: 'ORDERED', orderedAt: new Date() })
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)));
  });

  res.json({ order: await loadPoDetail(tenantId, id) });
});

purchasesRouter.post(
  '/orders/:id/receive',
  validateBody(receivePurchaseOrderSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const id = getParam(req, 'id');

    const [po] = await db
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)))
      .limit(1);

    if (!po) throw new AppError(404, 'PO_NOT_FOUND', 'Orden de compra no encontrada.');
    await assertBranchAccess(req, po.branchId);

    if (po.status !== 'ORDERED' && po.status !== 'PARTIALLY_RECEIVED') {
      throw new AppError(
        409,
        'INVALID_PO_STATE',
        'Solo se pueden recibir órdenes en estado Ordenada o Recibida parcial.',
      );
    }

    await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select()
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)))
        .for('update');
      if (
        !fresh ||
        (fresh.status !== 'ORDERED' && fresh.status !== 'PARTIALLY_RECEIVED')
      ) {
        throw new AppError(409, 'INVALID_PO_STATE', 'La orden ya no acepta recepciones.');
      }

      const dbItems = await tx
        .select({
          id: purchaseOrderItems.id,
          variantId: purchaseOrderItems.variantId,
          orderedQty: purchaseOrderItems.orderedQty,
          receivedQty: purchaseOrderItems.receivedQty,
          unitCost: purchaseOrderItems.unitCost,
          sku: productVariants.sku,
        })
        .from(purchaseOrderItems)
        .innerJoin(productVariants, eq(purchaseOrderItems.variantId, productVariants.id))
        .where(
          and(
            eq(purchaseOrderItems.purchaseOrderId, id),
            eq(purchaseOrderItems.tenantId, tenantId),
          ),
        );

      const dbItemMap = new Map(dbItems.map((i) => [i.variantId, i]));
      const incomingItems = req.body.items as Array<{
        variantId: string;
        receivedQty: number;
        unitCost?: number;
      }>;

      // Validate membership in PO BEFORE locking/initializing branchInventory (prevents cross-tenant UUID oracle)
      for (const rec of incomingItems) {
        if (!dbItemMap.has(rec.variantId)) {
          throw new AppError(400, 'ITEM_NOT_IN_PO', 'El artículo no pertenece a esta orden.');
        }
      }

      const locks = await lockBranchInventoryBatch(
        tx,
        tenantId,
        incomingItems.map((i) => ({
          branchId: po.branchId,
          variantId: i.variantId,
        })),
      );

      for (const rec of incomingItems) {
        const dbItem = dbItemMap.get(rec.variantId)!;

        const pending = dbItem.orderedQty - dbItem.receivedQty;
        if (rec.receivedQty > pending) {
          throw new AppError(
            400,
            'OVER_RECEIPT',
            `Para ${dbItem.sku}, la cantidad a recibir (${rec.receivedQty}) supera lo pendiente (${pending}).`,
          );
        }

        const incomingCost =
          rec.unitCost !== undefined ? Number(rec.unitCost) : Number(dbItem.unitCost);

        await applyInventoryChange({
          tx,
          lockedRow: locks.get(invKey(po.branchId, dbItem.variantId))!,
          tenantId,
          branchId: po.branchId,
          variantId: dbItem.variantId,
          skuLabel: dbItem.sku,
          type: 'PURCHASE_RECEIPT',
          quantityDelta: rec.receivedQty,
          allowNegativeStock: true,
          recalculateCost: true,
          unitCost: incomingCost,
          referenceType: 'PURCHASE_ORDER',
          referenceId: po.id,
          reason: `Recepción ${po.orderNumber}`,
          createdByUserId: req.auth!.userId,
        });

        await tx
          .update(purchaseOrderItems)
          .set({
            receivedQty: dbItem.receivedQty + rec.receivedQty,
            unitCost: incomingCost.toFixed(4),
          })
          .where(
            and(
              eq(purchaseOrderItems.id, dbItem.id),
              eq(purchaseOrderItems.tenantId, tenantId),
            ),
          );

        dbItem.receivedQty += rec.receivedQty;
      }

      const allComplete = dbItems.every((i) => i.receivedQty >= i.orderedQty);
      await tx
        .update(purchaseOrders)
        .set({
          status: allComplete ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
          receivedAt: allComplete ? new Date() : po.receivedAt,
          notes: req.body.notes
            ? `${po.notes ? `${po.notes} | ` : ''}${req.body.notes}`
            : po.notes,
        })
        .where(
          and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)),
        );

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'PO_RECEIVED',
        entityType: 'purchase_order',
        entityId: id,
        metadata: {
          orderNumber: po.orderNumber,
          status: allComplete ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
          itemCount: incomingItems.length,
        },
      });
    });

    res.json({ order: await loadPoDetail(tenantId, id) });
  },
);

purchasesRouter.post('/orders/:id/cancel', async (req, res) => {
  const tenantId = req.tenant!.id;
  const id = getParam(req, 'id');
  const [po] = await db
    .select()
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)))
    .limit(1);
  if (!po) throw new AppError(404, 'PO_NOT_FOUND', 'Orden no encontrada.');
  await assertBranchAccess(req, po.branchId);
  if (po.status !== 'DRAFT' && po.status !== 'ORDERED') {
    throw new AppError(
      409,
      'INVALID_PO_STATE',
      'No se puede cancelar una orden con mercancía ya recibida.',
    );
  }

  await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)))
      .for('update');
    if (fresh?.status !== 'DRAFT' && fresh?.status !== 'ORDERED') {
      throw new AppError(
        409,
        'INVALID_PO_STATE',
        'No se puede cancelar una orden con mercancía ya recibida.',
      );
    }

    await tx
      .update(purchaseOrders)
      .set({ status: 'CANCELLED' })
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.tenantId, tenantId)));

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: req.auth!.userId,
      action: 'PO_CANCELLED',
      entityType: 'purchase_order',
      entityId: id,
      metadata: { orderNumber: po.orderNumber },
    });
  });

  res.json({ order: await loadPoDetail(tenantId, id) });
});
