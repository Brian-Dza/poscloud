import {
  inventoryAdjustmentSchema,
  listInventoryMovementsQuerySchema,
  type MovementType,
} from '@poscloud/shared';
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  branches,
  branchInventory,
  inventoryMovements,
  products,
  productVariants,
  stockTransferItems,
  stockTransfers,
  users,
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
import { AppError, getQueryString } from '../../utils/http.js';

export const inventoryRouter = Router();

inventoryRouter.use(requireAuth, requireActiveTenant);

// GET /api/inventory
inventoryRouter.get('/', async (req, res) => {
  const tenantId = req.tenant!.id;
  const requestedBranchId = getQueryString(req, 'branchId');
  const search = getQueryString(req, 'search')?.toLowerCase();
  const lowStockOnly = req.query.lowStockOnly === 'true';

  const branchFilter = getAccessibleBranchIdsFilter(req.auth!, requestedBranchId);
  if (branchFilter && branchFilter.length === 0) {
    res.json({ items: [] });
    return;
  }

  const conditions = [eq(branchInventory.tenantId, tenantId)];
  if (branchFilter) {
    conditions.push(inArray(branchInventory.branchId, branchFilter));
  }

  const rows = await db
    .select({
      id: branchInventory.id,
      branchId: branchInventory.branchId,
      branchName: branches.name,
      branchCode: branches.code,
      variantId: branchInventory.variantId,
      productId: products.id,
      productName: products.name,
      hasVariants: products.hasVariants,
      variantName: productVariants.variantName,
      sku: productVariants.sku,
      barcode: productVariants.barcode,
      basePrice: productVariants.basePrice,
      priceOverride: branchInventory.priceOverride,
      quantity: branchInventory.quantity,
      minStock: branchInventory.minStock,
      averageCost: branchInventory.averageCost,
      isActiveInBranch: branchInventory.isActiveInBranch,
      updatedAt: branchInventory.updatedAt,
    })
    .from(branchInventory)
    .innerJoin(branches, eq(branchInventory.branchId, branches.id))
    .innerJoin(productVariants, eq(branchInventory.variantId, productVariants.id))
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(and(...conditions))
    .orderBy(products.name, productVariants.sku, branches.code);

  // Compute in-transit quantities per branch+variant
  const inTransitOut = await db
    .select({
      branchId: stockTransfers.fromBranchId,
      variantId: stockTransferItems.variantId,
      qty: sql<string>`sum(${stockTransferItems.sentQty})`,
    })
    .from(stockTransferItems)
    .innerJoin(
      stockTransfers,
      eq(stockTransferItems.transferId, stockTransfers.id),
    )
    .where(
      and(
        eq(stockTransfers.tenantId, tenantId),
        eq(stockTransfers.status, 'IN_TRANSIT'),
      ),
    )
    .groupBy(stockTransfers.fromBranchId, stockTransferItems.variantId);

  const inTransitIn = await db
    .select({
      branchId: stockTransfers.toBranchId,
      variantId: stockTransferItems.variantId,
      qty: sql<string>`sum(${stockTransferItems.sentQty})`,
    })
    .from(stockTransferItems)
    .innerJoin(
      stockTransfers,
      eq(stockTransferItems.transferId, stockTransfers.id),
    )
    .where(
      and(
        eq(stockTransfers.tenantId, tenantId),
        eq(stockTransfers.status, 'IN_TRANSIT'),
      ),
    )
    .groupBy(stockTransfers.toBranchId, stockTransferItems.variantId);

  const outMap = new Map(
    inTransitOut.map((r) => [invKey(r.branchId, r.variantId), Number(r.qty)]),
  );
  const inMap = new Map(
    inTransitIn.map((r) => [invKey(r.branchId, r.variantId), Number(r.qty)]),
  );

  let items = rows.map((r) => {
    const key = invKey(r.branchId, r.variantId);
    const effectivePrice =
      r.priceOverride != null ? Number(r.priceOverride) : Number(r.basePrice);
    const averageCost = Number(r.averageCost);
    return {
      ...r,
      basePrice: Number(r.basePrice),
      priceOverride: r.priceOverride != null ? Number(r.priceOverride) : null,
      effectivePrice,
      averageCost,
      stockValue: r.quantity > 0 ? Number((r.quantity * averageCost).toFixed(2)) : 0,
      isLowStock: r.quantity <= r.minStock,
      inTransitOut: outMap.get(key) ?? 0,
      inTransitIn: inMap.get(key) ?? 0,
    };
  });

  if (lowStockOnly) {
    items = items.filter((i) => i.isLowStock);
  }

  if (search) {
    items = items.filter(
      (i) =>
        i.productName.toLowerCase().includes(search) ||
        i.sku.toLowerCase().includes(search) ||
        (i.barcode ?? '').toLowerCase().includes(search) ||
        i.variantName.toLowerCase().includes(search),
    );
  }

  res.json({ items });
});

// GET /api/inventory/movements (Kardex)
inventoryRouter.get(
  '/movements',
  validateQuery(listInventoryMovementsQuerySchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const query = getValidatedQuery<{
      branchId?: string;
      variantId?: string;
      type?: MovementType;
      from?: string;
      to?: string;
      limit: number;
    }>(req);

    const branchFilter = getAccessibleBranchIdsFilter(req.auth!, query.branchId);
    if (branchFilter && branchFilter.length === 0) {
      res.json({ movements: [] });
      return;
    }

    const conditions = [eq(inventoryMovements.tenantId, tenantId)];
    if (branchFilter) {
      conditions.push(inArray(inventoryMovements.branchId, branchFilter));
    }
    if (query.variantId) {
      conditions.push(eq(inventoryMovements.variantId, query.variantId));
    }
    if (query.type) {
      conditions.push(eq(inventoryMovements.type, query.type));
    }
    if (query.from) {
      conditions.push(gte(inventoryMovements.createdAt, new Date(query.from)));
    }
    if (query.to) {
      const endDate = new Date(query.to);
      if (query.to.length === 10) endDate.setUTCHours(23, 59, 59, 999);
      conditions.push(lte(inventoryMovements.createdAt, endDate));
    }

    const movements = await db
      .select({
        id: inventoryMovements.id,
        branchId: inventoryMovements.branchId,
        branchName: branches.name,
        variantId: inventoryMovements.variantId,
        sku: productVariants.sku,
        productName: products.name,
        variantName: productVariants.variantName,
        hasVariants: products.hasVariants,
        type: inventoryMovements.type,
        quantityDelta: inventoryMovements.quantityDelta,
        balanceAfter: inventoryMovements.balanceAfter,
        unitCost: inventoryMovements.unitCost,
        referenceType: inventoryMovements.referenceType,
        referenceId: inventoryMovements.referenceId,
        reason: inventoryMovements.reason,
        createdByName: users.name,
        createdAt: inventoryMovements.createdAt,
      })
      .from(inventoryMovements)
      .innerJoin(branches, eq(inventoryMovements.branchId, branches.id))
      .innerJoin(productVariants, eq(inventoryMovements.variantId, productVariants.id))
      .innerJoin(products, eq(productVariants.productId, products.id))
      .leftJoin(users, eq(inventoryMovements.createdByUserId, users.id))
      .where(and(...conditions))
      .orderBy(desc(inventoryMovements.createdAt))
      .limit(query.limit);

    res.json({
      movements: movements.map((m) => ({
        ...m,
        unitCost: Number(m.unitCost),
      })),
    });
  },
);

// POST /api/inventory/adjustments
inventoryRouter.post(
  '/adjustments',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'INVENTORY_CLERK'),
  validateBody(inventoryAdjustmentSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const { branchId, variantId, type, quantity, unitCost, reason } = req.body;

    const branch = await assertBranchAccess(req, branchId);

    const [variant] = await db
      .select()
      .from(productVariants)
      .where(
        and(eq(productVariants.id, variantId), eq(productVariants.tenantId, tenantId)),
      )
      .limit(1);

    if (!variant) {
      throw new AppError(404, 'VARIANT_NOT_FOUND', 'Variante no encontrada.');
    }

    const updated = await db.transaction(async (tx) => {
      const locks = await lockBranchInventoryBatch(tx, tenantId, [
        { branchId, variantId },
      ]);
      const lockedRow = locks.get(invKey(branchId, variantId))!;
      const delta = type === 'ADJUSTMENT_IN' ? quantity : -quantity;

      const resInv = await applyInventoryChange({
        tx,
        lockedRow,
        tenantId,
        branchId,
        variantId,
        skuLabel: variant.sku,
        type,
        quantityDelta: delta,
        allowNegativeStock: branch.allowNegativeStock,
        recalculateCost: type === 'ADJUSTMENT_IN' && unitCost !== undefined,
        unitCost: unitCost ?? Number(lockedRow.averageCost),
        referenceType: 'MANUAL_ADJUSTMENT',
        reason,
        createdByUserId: req.auth!.userId,
      });

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'INVENTORY_ADJUSTED',
        entityType: 'branch_inventory',
        entityId: resInv.id,
        metadata: {
          branchId,
          variantId,
          sku: variant.sku,
          type,
          quantityDelta: delta,
          balanceAfter: resInv.quantity,
          reason,
        },
      });

      return resInv;
    });

    res.status(201).json({
      inventory: {
        ...updated,
        averageCost: Number(updated.averageCost),
      },
    });
  },
);
