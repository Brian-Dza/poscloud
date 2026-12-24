import {
  calculateWeightedAverageCost,
  type MovementType,
} from '@poscloud/shared';
import { and, eq } from 'drizzle-orm';
import type { DbTx } from '../db/index.js';
import {
  branchInventory,
  inventoryMovements,
  productVariants,
} from '../db/schema.js';
import { AppError } from '../utils/http.js';

export type BranchInventoryRow = typeof branchInventory.$inferSelect;

export function invKey(branchId: string, variantId: string): string {
  return `${branchId}:${variantId}`;
}

/**
 * Ensures missing branch_inventory rows exist and locks all requested rows
 * in deterministic (branchId, variantId) ASC order to prevent deadlocks.
 */
export async function lockBranchInventoryBatch(
  tx: DbTx,
  tenantId: string,
  pairs: Array<{ branchId: string; variantId: string }>,
): Promise<Map<string, BranchInventoryRow>> {
  const uniqueMap = new Map<string, { branchId: string; variantId: string }>();
  for (const p of pairs) {
    uniqueMap.set(invKey(p.branchId, p.variantId), p);
  }

  const sorted = Array.from(uniqueMap.values()).sort((a, b) => {
    if (a.branchId !== b.branchId) return a.branchId.localeCompare(b.branchId);
    return a.variantId.localeCompare(b.variantId);
  });

  const result = new Map<string, BranchInventoryRow>();
  for (const pair of sorted) {
    const [existing] = await tx
      .select()
      .from(branchInventory)
      .where(
        and(
          eq(branchInventory.tenantId, tenantId),
          eq(branchInventory.branchId, pair.branchId),
          eq(branchInventory.variantId, pair.variantId),
        ),
      )
      .for('update');

    if (existing) {
      result.set(invKey(pair.branchId, pair.variantId), existing);
      continue;
    }

    const [variant] = await tx
      .select({ defaultCost: productVariants.defaultCost })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.id, pair.variantId),
          eq(productVariants.tenantId, tenantId),
        ),
      )
      .limit(1);

    await tx
      .insert(branchInventory)
      .values({
        tenantId,
        branchId: pair.branchId,
        variantId: pair.variantId,
        quantity: 0,
        minStock: 5,
        averageCost: variant?.defaultCost ?? '0.0000',
        isActiveInBranch: true,
      })
      .onConflictDoNothing();

    const [created] = await tx
      .select()
      .from(branchInventory)
      .where(
        and(
          eq(branchInventory.tenantId, tenantId),
          eq(branchInventory.branchId, pair.branchId),
          eq(branchInventory.variantId, pair.variantId),
        ),
      )
      .for('update');

    if (!created) {
      throw new AppError(
        500,
        'INVENTORY_LOCK_FAILED',
        'No se pudo inicializar el registro de inventario.',
      );
    }

    result.set(invKey(pair.branchId, pair.variantId), created);
  }

  return result;
}

export interface ApplyInventoryChangeParams {
  tx: DbTx;
  lockedRow: BranchInventoryRow;
  tenantId: string;
  branchId: string;
  variantId: string;
  skuLabel?: string;
  type: MovementType;
  quantityDelta: number;
  allowNegativeStock: boolean;
  recalculateCost?: boolean;
  unitCost?: number;
  referenceType?: string;
  referenceId?: string;
  reason?: string;
  createdByUserId?: string | null;
}

export async function applyInventoryChange(
  params: ApplyInventoryChangeParams,
): Promise<BranchInventoryRow> {
  const {
    tx,
    lockedRow,
    tenantId,
    branchId,
    variantId,
    skuLabel,
    type,
    quantityDelta,
    allowNegativeStock,
    recalculateCost = false,
    unitCost,
    referenceType,
    referenceId,
    reason,
    createdByUserId,
  } = params;

  const currentQty = lockedRow.quantity;
  const newQty = currentQty + quantityDelta;

  if (quantityDelta < 0 && !allowNegativeStock && newQty < 0) {
    throw new AppError(
      409,
      'INSUFFICIENT_STOCK',
      `Stock insuficiente${skuLabel ? ` para ${skuLabel}` : ''}. Disponible: ${currentQty}, requerido: ${Math.abs(quantityDelta)}.`,
      { branchId, variantId, available: currentQty, requested: Math.abs(quantityDelta) },
    );
  }

  const currentAvgCost = Number(lockedRow.averageCost) || 0;
  const incomingCost = unitCost !== undefined ? Math.max(0, unitCost) : currentAvgCost;

  let nextAvgCost = currentAvgCost;
  if (recalculateCost && quantityDelta > 0) {
    nextAvgCost = calculateWeightedAverageCost(
      currentQty,
      currentAvgCost,
      quantityDelta,
      incomingCost,
    );
  }

  const [updated] = await tx
    .update(branchInventory)
    .set({
      quantity: newQty,
      averageCost: nextAvgCost.toFixed(4),
      updatedAt: new Date(),
    })
    .where(eq(branchInventory.id, lockedRow.id))
    .returning();

  // Keep local reference fresh in case the same variant appears again in the same tx
  lockedRow.quantity = updated!.quantity;
  lockedRow.averageCost = updated!.averageCost;

  await tx.insert(inventoryMovements).values({
    tenantId,
    branchId,
    variantId,
    type,
    quantityDelta,
    balanceAfter: newQty,
    unitCost: incomingCost.toFixed(4),
    referenceType: referenceType ?? null,
    referenceId: referenceId ?? null,
    reason: reason ?? null,
    createdByUserId: createdByUserId ?? null,
  });

  return updated!;
}
