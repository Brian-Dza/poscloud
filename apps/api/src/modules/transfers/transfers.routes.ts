import {
  createTransferSchema,
  listTransfersQuerySchema,
  receiveTransferSchema,
  type TransferStatus,
} from '@poscloud/shared';
import { and, count, desc, eq, inArray, or } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  branches,
  products,
  productVariants,
  stockTransferItems,
  stockTransfers,
  tenants,
  users,
} from '../../db/schema.js';
import {
  assertBranchAccess,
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

export const transfersRouter = Router();

transfersRouter.use(
  requireAuth,
  requireActiveTenant,
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'INVENTORY_CLERK'),
);

async function loadTransferDetail(tenantId: string, transferId: string) {
  const [transfer] = await db
    .select()
    .from(stockTransfers)
    .where(
      and(
        eq(stockTransfers.id, transferId),
        eq(stockTransfers.tenantId, tenantId),
      ),
    )
    .limit(1);

  if (!transfer) {
    throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transferencia no encontrada.');
  }

  const branchRows = await db
    .select()
    .from(branches)
    .where(eq(branches.tenantId, tenantId));
  const bMap = new Map(branchRows.map((b) => [b.id, b]));

  const items = await db
    .select({
      id: stockTransferItems.id,
      variantId: stockTransferItems.variantId,
      sku: productVariants.sku,
      productName: products.name,
      variantName: productVariants.variantName,
      hasVariants: products.hasVariants,
      sentQty: stockTransferItems.sentQty,
      receivedQty: stockTransferItems.receivedQty,
      damagedQty: stockTransferItems.damagedQty,
      unitCost: stockTransferItems.unitCost,
      discrepancyNote: stockTransferItems.discrepancyNote,
    })
    .from(stockTransferItems)
    .innerJoin(productVariants, eq(stockTransferItems.variantId, productVariants.id))
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(
      and(
        eq(stockTransferItems.tenantId, tenantId),
        eq(stockTransferItems.transferId, transferId),
      ),
    );

  const userRows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.tenantId, tenantId));
  const uMap = new Map(userRows.map((u) => [u.id, u.name]));

  return {
    ...transfer,
    fromBranchName: bMap.get(transfer.fromBranchId)?.name ?? '',
    fromBranchCode: bMap.get(transfer.fromBranchId)?.code ?? '',
    toBranchName: bMap.get(transfer.toBranchId)?.name ?? '',
    toBranchCode: bMap.get(transfer.toBranchId)?.code ?? '',
    createdByName: transfer.createdByUserId ? uMap.get(transfer.createdByUserId) ?? null : null,
    dispatchedByName: transfer.dispatchedByUserId ? uMap.get(transfer.dispatchedByUserId) ?? null : null,
    receivedByName: transfer.receivedByUserId ? uMap.get(transfer.receivedByUserId) ?? null : null,
    items: items.map((i) => ({ ...i, unitCost: Number(i.unitCost) })),
  };
}

// GET /api/transfers
transfersRouter.get(
  '/',
  validateQuery(listTransfersQuerySchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const query = getValidatedQuery<{ status?: TransferStatus }>(req);

    const conditions = [eq(stockTransfers.tenantId, tenantId)];
    if (query.status) {
      conditions.push(eq(stockTransfers.status, query.status));
    }
  if (req.auth!.role !== 'TENANT_ADMIN') {
    if (req.auth!.branchIds.length === 0) {
      res.json({ transfers: [] });
      return;
    }
    conditions.push(
      or(
        inArray(stockTransfers.fromBranchId, req.auth!.branchIds),
        inArray(stockTransfers.toBranchId, req.auth!.branchIds),
      )!,
    );
  }

  const rows = await db
    .select()
    .from(stockTransfers)
    .where(and(...conditions))
    .orderBy(desc(stockTransfers.createdAt));

  const branchRows = await db
    .select()
    .from(branches)
    .where(eq(branches.tenantId, tenantId));
  const bMap = new Map(branchRows.map((b) => [b.id, b]));

  const items =
    rows.length > 0
      ? await db
          .select({
            transferId: stockTransferItems.transferId,
            sentQty: stockTransferItems.sentQty,
            receivedQty: stockTransferItems.receivedQty,
            damagedQty: stockTransferItems.damagedQty,
          })
          .from(stockTransferItems)
          .where(
            and(
              eq(stockTransferItems.tenantId, tenantId),
              inArray(
                stockTransferItems.transferId,
                rows.map((r) => r.id),
              ),
            ),
          )
      : [];

  const totalsMap = new Map<
    string,
    { lineCount: number; totalSent: number; totalReceived: number; totalDamaged: number }
  >();
  for (const it of items) {
    const cur = totalsMap.get(it.transferId) ?? {
      lineCount: 0,
      totalSent: 0,
      totalReceived: 0,
      totalDamaged: 0,
    };
    cur.lineCount += 1;
    cur.totalSent += it.sentQty;
    cur.totalReceived += it.receivedQty;
    cur.totalDamaged += it.damagedQty;
    totalsMap.set(it.transferId, cur);
  }

  res.json({
    transfers: rows.map((t) => ({
      ...t,
      fromBranchName: bMap.get(t.fromBranchId)?.name ?? '',
      toBranchName: bMap.get(t.toBranchId)?.name ?? '',
      ...(totalsMap.get(t.id) ?? {
        lineCount: 0,
        totalSent: 0,
        totalReceived: 0,
        totalDamaged: 0,
      }),
    })),
  });
});

// GET /api/transfers/:id
transfersRouter.get('/:id', async (req, res) => {
  const detail = await loadTransferDetail(req.tenant!.id, getParam(req, 'id'));
  if (
    req.auth!.role !== 'TENANT_ADMIN' &&
    !req.auth!.branchIds.includes(detail.fromBranchId) &&
    !req.auth!.branchIds.includes(detail.toBranchId)
  ) {
    throw new AppError(403, 'BRANCH_FORBIDDEN', 'No tienes acceso a esta transferencia.');
  }
  res.json({ transfer: detail });
});

// POST /api/transfers (DRAFT)
transfersRouter.post(
  '/',
  validateBody(createTransferSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const { fromBranchId, toBranchId, notes, items } = req.body;

    if (fromBranchId === toBranchId) {
      throw new AppError(
        400,
        'SAME_BRANCH',
        'La sucursal de origen y destino deben ser distintas.',
      );
    }

    await assertBranchAccess(req, fromBranchId);

    const [destBranch] = await db
      .select()
      .from(branches)
      .where(and(eq(branches.id, toBranchId), eq(branches.tenantId, tenantId)))
      .limit(1);
    if (!destBranch || !destBranch.isActive) {
      throw new AppError(
        404,
        'BRANCH_NOT_FOUND',
        'Sucursal de destino no encontrada o inactiva.',
      );
    }

    const vIds: string[] = Array.from(
      new Set(items.map((i: { variantId: string }) => i.variantId)),
    );
    const validVars = await db
      .select({ id: productVariants.id, defaultCost: productVariants.defaultCost })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.tenantId, tenantId),
          inArray(productVariants.id, vIds),
        ),
      );

    if (validVars.length !== vIds.length) {
      throw new AppError(400, 'INVALID_VARIANT', 'Uno o más productos no pertenecen a esta empresa.');
    }

    const costMap = new Map(validVars.map((v) => [v.id, v.defaultCost]));

    // Consolidate duplicate variants in payload
    const mergedItems = new Map<string, number>();
    for (const i of items) {
      mergedItems.set(i.variantId, (mergedItems.get(i.variantId) ?? 0) + i.sentQty);
    }

    const createdId = await db.transaction(async (tx) => {
      // Lock tenant row to serialize sequential transferNumber generation
      await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('update');

      const [cnt] = await tx
        .select({ total: count() })
        .from(stockTransfers)
        .where(eq(stockTransfers.tenantId, tenantId));

      const transferNumber = formatSequentialCode('TRF', Number(cnt?.total ?? 0) + 1);
      const [trf] = await tx
        .insert(stockTransfers)
        .values({
          tenantId,
          transferNumber,
          fromBranchId,
          toBranchId,
          status: 'DRAFT',
          notes: notes ?? null,
          createdByUserId: req.auth!.userId,
        })
        .returning();

      await tx.insert(stockTransferItems).values(
        Array.from(mergedItems.entries()).map(([variantId, sentQty]) => ({
          tenantId,
          transferId: trf!.id,
          variantId,
          sentQty,
          unitCost: costMap.get(variantId) ?? '0.0000',
        })),
      );

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'TRANSFER_CREATED',
        entityType: 'stock_transfer',
        entityId: trf!.id,
        metadata: { transferNumber, fromBranchId, toBranchId },
      });

      return trf!.id;
    });

    const detail = await loadTransferDetail(tenantId, createdId);
    res.status(201).json({ transfer: detail });
  },
);

// POST /api/transfers/:id/dispatch (DRAFT -> IN_TRANSIT)
transfersRouter.post('/:id/dispatch', async (req, res) => {
  const tenantId = req.tenant!.id;
  const id = getParam(req, 'id');

  const [trf] = await db
    .select()
    .from(stockTransfers)
    .where(and(eq(stockTransfers.id, id), eq(stockTransfers.tenantId, tenantId)))
    .limit(1);

  if (!trf) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transferencia no encontrada.');
  await assertBranchAccess(req, trf.fromBranchId);

  if (trf.status !== 'DRAFT') {
    throw new AppError(
      409,
      'INVALID_TRANSFER_STATE',
      'Solo se pueden despachar transferencias en estado Borrador.',
    );
  }

  await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select()
      .from(stockTransfers)
      .where(and(eq(stockTransfers.id, id), eq(stockTransfers.tenantId, tenantId)))
      .for('update');
    if (fresh?.status !== 'DRAFT') {
      throw new AppError(409, 'INVALID_TRANSFER_STATE', 'La transferencia ya fue procesada.');
    }

    const items = await tx
      .select({
        id: stockTransferItems.id,
        variantId: stockTransferItems.variantId,
        sentQty: stockTransferItems.sentQty,
        sku: productVariants.sku,
        defaultCost: productVariants.defaultCost,
      })
      .from(stockTransferItems)
      .innerJoin(productVariants, eq(stockTransferItems.variantId, productVariants.id))
      .where(
        and(
          eq(stockTransferItems.transferId, id),
          eq(stockTransferItems.tenantId, tenantId),
        ),
      );

    const locks = await lockBranchInventoryBatch(
      tx,
      tenantId,
      items.map((i) => ({ branchId: trf.fromBranchId, variantId: i.variantId })),
    );

    for (const item of items) {
      const locked = locks.get(invKey(trf.fromBranchId, item.variantId))!;
      const unitCost =
        Number(locked.averageCost) > 0
          ? Number(locked.averageCost)
          : Number(item.defaultCost);

      // Transfers ALWAYS require real stock at origin
      await applyInventoryChange({
        tx,
        lockedRow: locked,
        tenantId,
        branchId: trf.fromBranchId,
        variantId: item.variantId,
        skuLabel: item.sku,
        type: 'TRANSFER_OUT',
        quantityDelta: -item.sentQty,
        allowNegativeStock: false,
        unitCost,
        referenceType: 'TRANSFER',
        referenceId: trf.id,
        reason: `Despacho ${trf.transferNumber}`,
        createdByUserId: req.auth!.userId,
      });

      await tx
        .update(stockTransferItems)
        .set({ unitCost: unitCost.toFixed(4) })
        .where(eq(stockTransferItems.id, item.id));
    }

    await tx
      .update(stockTransfers)
      .set({
        status: 'IN_TRANSIT',
        dispatchedByUserId: req.auth!.userId,
        dispatchedAt: new Date(),
      })
      .where(
        and(eq(stockTransfers.id, id), eq(stockTransfers.tenantId, tenantId)),
      );

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: req.auth!.userId,
      action: 'TRANSFER_DISPATCHED',
      entityType: 'stock_transfer',
      entityId: id,
      metadata: { transferNumber: trf.transferNumber },
    });
  });

  res.json({ transfer: await loadTransferDetail(tenantId, id) });
});

// POST /api/transfers/:id/receive (IN_TRANSIT -> RECEIVED | RECEIVED_WITH_DISCREPANCY)
transfersRouter.post(
  '/:id/receive',
  validateBody(receiveTransferSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const id = getParam(req, 'id');

    const [trf] = await db
      .select()
      .from(stockTransfers)
      .where(and(eq(stockTransfers.id, id), eq(stockTransfers.tenantId, tenantId)))
      .limit(1);

    if (!trf) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transferencia no encontrada.');
    await assertBranchAccess(req, trf.toBranchId);

    if (trf.status !== 'IN_TRANSIT') {
      throw new AppError(
        409,
        'INVALID_TRANSFER_STATE',
        'Solo se pueden recibir transferencias en estado En tránsito.',
      );
    }

    await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select()
        .from(stockTransfers)
        .where(
          and(eq(stockTransfers.id, id), eq(stockTransfers.tenantId, tenantId)),
        )
        .for('update');
      if (fresh?.status !== 'IN_TRANSIT') {
        throw new AppError(409, 'INVALID_TRANSFER_STATE', 'La transferencia ya fue procesada.');
      }

      const dbItems = await tx
        .select({
          id: stockTransferItems.id,
          variantId: stockTransferItems.variantId,
          sentQty: stockTransferItems.sentQty,
          unitCost: stockTransferItems.unitCost,
          sku: productVariants.sku,
        })
        .from(stockTransferItems)
        .innerJoin(productVariants, eq(stockTransferItems.variantId, productVariants.id))
        .where(
          and(
            eq(stockTransferItems.transferId, id),
            eq(stockTransferItems.tenantId, tenantId),
          ),
        );

      const inputMap = new Map<
        string,
        { receivedQty: number; damagedQty: number; discrepancyNote?: string }
      >(
        req.body.items.map(
          (i: {
            variantId: string;
            receivedQty: number;
            damagedQty: number;
            discrepancyNote?: string;
          }) => [i.variantId, i],
        ),
      );

      const locks = await lockBranchInventoryBatch(
        tx,
        tenantId,
        dbItems.map((i) => ({ branchId: trf.toBranchId, variantId: i.variantId })),
      );

      let hasDiscrepancy = false;

      for (const dbItem of dbItems) {
        const rec = inputMap.get(dbItem.variantId);
        if (!rec) {
          throw new AppError(
            400,
            'MISSING_ITEM',
            `Falta confirmar la cantidad recibida para ${dbItem.sku}.`,
          );
        }

        if (rec.receivedQty + rec.damagedQty > dbItem.sentQty) {
          throw new AppError(
            400,
            'INVALID_QUANTITY',
            `Para ${dbItem.sku}, la suma recibida + dañada (${rec.receivedQty + rec.damagedQty}) no puede superar lo enviado (${dbItem.sentQty}).`,
          );
        }

        const missingQty = dbItem.sentQty - rec.receivedQty;
        if (missingQty > 0 || rec.damagedQty > 0) {
          hasDiscrepancy = true;
        }

        const locked = locks.get(invKey(trf.toBranchId, dbItem.variantId))!;
        const unitCost = Number(dbItem.unitCost);

        if (rec.receivedQty > 0) {
          await applyInventoryChange({
            tx,
            lockedRow: locked,
            tenantId,
            branchId: trf.toBranchId,
            variantId: dbItem.variantId,
            skuLabel: dbItem.sku,
            type: 'TRANSFER_IN',
            quantityDelta: rec.receivedQty,
            allowNegativeStock: true,
            recalculateCost: true,
            unitCost,
            referenceType: 'TRANSFER',
            referenceId: trf.id,
            reason: `Recepción ${trf.transferNumber}`,
            createdByUserId: req.auth!.userId,
          });
        }

        if (missingQty > 0) {
          // Audit loss/damage in destination kardex with quantityDelta 0 (already deducted at origin)
          await applyInventoryChange({
            tx,
            lockedRow: locked,
            tenantId,
            branchId: trf.toBranchId,
            variantId: dbItem.variantId,
            skuLabel: dbItem.sku,
            type: 'TRANSFER_LOSS',
            quantityDelta: 0,
            allowNegativeStock: true,
            unitCost,
            referenceType: 'TRANSFER',
            referenceId: trf.id,
            reason:
              rec.discrepancyNote ??
              `Discrepancia en ${trf.transferNumber}: enviados ${dbItem.sentQty}, recibidos ${rec.receivedQty}, dañados ${rec.damagedQty}`,
            createdByUserId: req.auth!.userId,
          });
        }

        await tx
          .update(stockTransferItems)
          .set({
            receivedQty: rec.receivedQty,
            damagedQty: rec.damagedQty,
            discrepancyNote: rec.discrepancyNote ?? null,
          })
          .where(eq(stockTransferItems.id, dbItem.id));
      }

      await tx
        .update(stockTransfers)
        .set({
          status: hasDiscrepancy ? 'RECEIVED_WITH_DISCREPANCY' : 'RECEIVED',
          receivedByUserId: req.auth!.userId,
          receivedAt: new Date(),
          notes: req.body.notes
            ? `${trf.notes ? `${trf.notes} | ` : ''}${req.body.notes}`
            : trf.notes,
        })
        .where(
          and(eq(stockTransfers.id, id), eq(stockTransfers.tenantId, tenantId)),
        );

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'TRANSFER_RECEIVED',
        entityType: 'stock_transfer',
        entityId: id,
        metadata: {
          transferNumber: trf.transferNumber,
          hasDiscrepancy,
        },
      });
    });

    res.json({ transfer: await loadTransferDetail(tenantId, id) });
  },
);

// POST /api/transfers/:id/cancel
transfersRouter.post('/:id/cancel', async (req, res) => {
  const tenantId = req.tenant!.id;
  const id = getParam(req, 'id');

  const [trf] = await db
    .select()
    .from(stockTransfers)
    .where(and(eq(stockTransfers.id, id), eq(stockTransfers.tenantId, tenantId)))
    .limit(1);

  if (!trf) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transferencia no encontrada.');
  await assertBranchAccess(req, trf.fromBranchId);

  if (trf.status !== 'DRAFT' && trf.status !== 'IN_TRANSIT') {
    throw new AppError(
      409,
      'INVALID_TRANSFER_STATE',
      'Solo se pueden cancelar transferencias en Borrador o En tránsito.',
    );
  }

  await db.transaction(async (tx) => {
    const [fresh] = await tx
      .select()
      .from(stockTransfers)
      .where(and(eq(stockTransfers.id, id), eq(stockTransfers.tenantId, tenantId)))
      .for('update');
    if (fresh?.status !== 'DRAFT' && fresh?.status !== 'IN_TRANSIT') {
      throw new AppError(409, 'INVALID_TRANSFER_STATE', 'La transferencia ya no puede cancelarse.');
    }

    if (fresh.status === 'IN_TRANSIT') {
      const items = await tx
        .select({
          variantId: stockTransferItems.variantId,
          sentQty: stockTransferItems.sentQty,
          unitCost: stockTransferItems.unitCost,
          sku: productVariants.sku,
        })
        .from(stockTransferItems)
        .innerJoin(productVariants, eq(stockTransferItems.variantId, productVariants.id))
        .where(
          and(
            eq(stockTransferItems.transferId, id),
            eq(stockTransferItems.tenantId, tenantId),
          ),
        );

      const locks = await lockBranchInventoryBatch(
        tx,
        tenantId,
        items.map((i) => ({ branchId: trf.fromBranchId, variantId: i.variantId })),
      );

      for (const item of items) {
        await applyInventoryChange({
          tx,
          lockedRow: locks.get(invKey(trf.fromBranchId, item.variantId))!,
          tenantId,
          branchId: trf.fromBranchId,
          variantId: item.variantId,
          skuLabel: item.sku,
          type: 'TRANSFER_CANCEL_RETURN',
          quantityDelta: item.sentQty,
          allowNegativeStock: true,
          unitCost: Number(item.unitCost),
          referenceType: 'TRANSFER',
          referenceId: trf.id,
          reason: `Reverso por cancelación de ${trf.transferNumber}`,
          createdByUserId: req.auth!.userId,
        });
      }
    }

    await tx
      .update(stockTransfers)
      .set({
        status: 'CANCELLED',
        cancelledByUserId: req.auth!.userId,
        cancelledAt: new Date(),
      })
      .where(
        and(eq(stockTransfers.id, id), eq(stockTransfers.tenantId, tenantId)),
      );

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: req.auth!.userId,
      action: 'TRANSFER_CANCELLED',
      entityType: 'stock_transfer',
      entityId: id,
      metadata: { transferNumber: trf.transferNumber, previousStatus: fresh.status },
    });
  });

  res.json({ transfer: await loadTransferDetail(tenantId, id) });
});
