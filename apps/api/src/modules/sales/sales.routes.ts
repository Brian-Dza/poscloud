import {
  calculateSaleTotals,
  centsToFixed,
  createReturnSchema,
  createSaleSchema,
  listSalesQuerySchema,
  toCents,
  voidSaleSchema,
  type SaleStatus,
} from '@poscloud/shared';
import { and, count, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  branches,
  branchInventory,
  cashMovements,
  cashRegisters,
  cashSessions,
  customers,
  products,
  productVariants,
  saleItems,
  salePayments,
  saleReturnItems,
  saleReturns,
  sales,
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
import { verifySupervisorPin } from '../../services/supervisorPin.service.js';
import {
  AppError,
  formatSequentialCode,
  getParam,
} from '../../utils/http.js';

export const salesRouter = Router();

salesRouter.use(
  requireAuth,
  requireActiveTenant,
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'),
);

async function loadSaleReceipt(tenantId: string, saleId: string) {
  const [sale] = await db
    .select()
    .from(sales)
    .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
    .limit(1);

  if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Venta no encontrada.');

  const [branch] = await db
    .select()
    .from(branches)
    .where(eq(branches.id, sale.branchId))
    .limit(1);

  const [register] = await db
    .select()
    .from(cashRegisters)
    .where(eq(cashRegisters.id, sale.registerId))
    .limit(1);

  const [customer] = sale.customerId
    ? await db
        .select({
          id: customers.id,
          name: customers.name,
          documentNumber: customers.documentNumber,
          phone: customers.phone,
        })
        .from(customers)
        .where(eq(customers.id, sale.customerId))
        .limit(1)
    : [null];

  const userRows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.tenantId, tenantId));
  const uMap = new Map(userRows.map((u) => [u.id, u.name]));

  const items = await db
    .select()
    .from(saleItems)
    .where(and(eq(saleItems.tenantId, tenantId), eq(saleItems.saleId, saleId)));

  const payments = await db
    .select()
    .from(salePayments)
    .where(
      and(eq(salePayments.tenantId, tenantId), eq(salePayments.saleId, saleId)),
    );

  const returns = await db
    .select()
    .from(saleReturns)
    .where(
      and(eq(saleReturns.tenantId, tenantId), eq(saleReturns.saleId, saleId)),
    )
    .orderBy(desc(saleReturns.createdAt));

  const retItems =
    returns.length > 0
      ? await db
          .select()
          .from(saleReturnItems)
          .where(
            and(
              eq(saleReturnItems.tenantId, tenantId),
              inArray(
                saleReturnItems.saleReturnId,
                returns.map((r) => r.id),
              ),
            ),
          )
      : [];

  return {
    ...sale,
    grossSubtotal: Number(sale.grossSubtotal),
    discountAmount: Number(sale.discountAmount),
    taxBase: Number(sale.taxBase),
    taxAmount: Number(sale.taxAmount),
    totalAmount: Number(sale.totalAmount),
    totalCost: Number(sale.totalCost),
    tenderedAmount: Number(sale.tenderedAmount),
    changeAmount: Number(sale.changeAmount),
    branchName: branch?.name ?? '',
    branchCode: branch?.code ?? '',
    branchAddress: branch?.address ?? null,
    branchPhone: branch?.phone ?? null,
    registerCode: register?.code ?? '',
    registerName: register?.name ?? '',
    customer: customer ?? null,
    cashierName: uMap.get(sale.createdByUserId) ?? '',
    authorizedByName: sale.authorizedByUserId
      ? (uMap.get(sale.authorizedByUserId) ?? null)
      : null,
    voidedByName: sale.voidedByUserId
      ? (uMap.get(sale.voidedByUserId) ?? null)
      : null,
    items: items.map((i) => ({
      ...i,
      unitPrice: Number(i.unitPrice),
      discountAmount: Number(i.discountAmount),
      taxRate: Number(i.taxRate),
      taxBase: Number(i.taxBase),
      taxAmount: Number(i.taxAmount),
      lineTotal: Number(i.lineTotal),
      unitCost: Number(i.unitCost),
    })),
    payments: payments.map((p) => ({ ...p, amount: Number(p.amount) })),
    returns: returns.map((r) => ({
      ...r,
      totalRefundAmount: Number(r.totalRefundAmount),
      createdByName: uMap.get(r.createdByUserId) ?? '',
      authorizedByName: r.authorizedByUserId
        ? (uMap.get(r.authorizedByUserId) ?? null)
        : null,
      items: retItems
        .filter((ri) => ri.saleReturnId === r.id)
        .map((ri) => ({
          ...ri,
          unitPrice: Number(ri.unitPrice),
          refundAmount: Number(ri.refundAmount),
          unitCost: Number(ri.unitCost),
        })),
    })),
  };
}

// GET /api/sales
salesRouter.get('/', validateQuery(listSalesQuerySchema), async (req, res) => {
  const tenantId = req.tenant!.id;
  const query = getValidatedQuery<{
    branchId?: string;
    status?: SaleStatus;
    from?: string;
    to?: string;
    search?: string;
    limit: number;
  }>(req);
  const search = query.search?.toLowerCase();

  const branchFilter = getAccessibleBranchIdsFilter(req.auth!, query.branchId);
  if (branchFilter && branchFilter.length === 0) {
    res.json({ sales: [] });
    return;
  }

  const conditions = [eq(sales.tenantId, tenantId)];
  if (branchFilter) conditions.push(inArray(sales.branchId, branchFilter));
  if (query.status) {
    conditions.push(eq(sales.status, query.status));
  }
  if (query.from) conditions.push(gte(sales.createdAt, new Date(query.from)));
  if (query.to) {
    const end = new Date(query.to);
    if (query.to.length === 10) end.setUTCHours(23, 59, 59, 999);
    conditions.push(lte(sales.createdAt, end));
  }

  const rows = await db
    .select({
      id: sales.id,
      receiptNumber: sales.receiptNumber,
      branchId: sales.branchId,
      branchName: branches.name,
      customerId: sales.customerId,
      customerName: customers.name,
      status: sales.status,
      grossSubtotal: sales.grossSubtotal,
      discountAmount: sales.discountAmount,
      taxBase: sales.taxBase,
      taxAmount: sales.taxAmount,
      totalAmount: sales.totalAmount,
      totalCost: sales.totalCost,
      cashierName: users.name,
      createdAt: sales.createdAt,
    })
    .from(sales)
    .innerJoin(branches, eq(sales.branchId, branches.id))
    .innerJoin(users, eq(sales.createdByUserId, users.id))
    .leftJoin(customers, eq(sales.customerId, customers.id))
    .where(and(...conditions))
    .orderBy(desc(sales.createdAt))
    .limit(query.limit);

  let result = rows.map((r) => ({
    ...r,
    grossSubtotal: Number(r.grossSubtotal),
    discountAmount: Number(r.discountAmount),
    taxBase: Number(r.taxBase),
    taxAmount: Number(r.taxAmount),
    totalAmount: Number(r.totalAmount),
    totalCost: Number(r.totalCost),
  }));

  if (search) {
    result = result.filter(
      (s) =>
        s.receiptNumber.toLowerCase().includes(search) ||
        (s.customerName ?? '').toLowerCase().includes(search) ||
        s.cashierName.toLowerCase().includes(search),
    );
  }

  res.json({ sales: result });
});

// GET /api/sales/:id
salesRouter.get('/:id', async (req, res) => {
  const receipt = await loadSaleReceipt(req.tenant!.id, getParam(req, 'id'));
  await assertBranchAccess(req, receipt.branchId);
  res.json({ sale: receipt });
});

// POST /api/sales (Idempotent POS checkout)
salesRouter.post(
  '/',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'),
  validateBody(createSaleSchema),
  async (req, res) => {
    const tenant = req.tenant!;
    const tenantId = tenant.id;
    const input = req.body;

    const idempotencyKey = (
      req.header('Idempotency-Key') ??
      input.idempotencyKey ??
      ''
    ).trim();

    if (idempotencyKey.length < 8 || idempotencyKey.length > 120) {
      throw new AppError(
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        'Debe enviar una clave de idempotencia válida (8 a 120 caracteres en header Idempotency-Key).',
      );
    }

    const branch = await assertBranchAccess(req, input.branchId);

    // Fast idempotency check scoped to the requested branch
    const [existingSale] = await db
      .select({ id: sales.id, branchId: sales.branchId })
      .from(sales)
      .where(
        and(
          eq(sales.tenantId, tenantId),
          eq(sales.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (existingSale) {
      if (existingSale.branchId !== branch.id) {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_CONFLICT',
          'La clave de idempotencia ya fue utilizada en otra operación.',
        );
      }
      const receipt = await loadSaleReceipt(tenantId, existingSale.id);
      res.status(200).json({ sale: receipt, idempotentReplay: true });
      return;
    }

    // Validate optional customer belongs to tenant
    if (input.customerId) {
      const [cust] = await db
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(eq(customers.id, input.customerId), eq(customers.tenantId, tenantId)),
        )
        .limit(1);
      if (!cust) {
        throw new AppError(400, 'INVALID_CUSTOMER', 'Cliente no válido.');
      }
    }

    const outcome = await db.transaction(async (tx) => {
      // Lock cash session inside transaction so it cannot close concurrently mid-sale
      const [session] = await tx
        .select()
        .from(cashSessions)
        .where(
          and(
            eq(cashSessions.id, input.sessionId),
            eq(cashSessions.tenantId, tenantId),
            eq(cashSessions.branchId, branch.id),
          ),
        )
        .for('update');

      if (!session || session.status !== 'OPEN') {
        throw new AppError(
          409,
          'SESSION_NOT_OPEN',
          'Debe tener un turno de caja abierto en esta sucursal para cobrar.',
        );
      }
      // Load variants + products
      const requestedVariantIds: string[] = Array.from(
        new Set(input.items.map((i: { variantId: string }) => i.variantId)),
      );

      const varRows = await tx
        .select({
          variantId: productVariants.id,
          sku: productVariants.sku,
          variantName: productVariants.variantName,
          basePrice: productVariants.basePrice,
          defaultCost: productVariants.defaultCost,
          isActive: productVariants.isActive,
          productName: products.name,
          hasVariants: products.hasVariants,
          productTaxRate: products.taxRate,
          productActive: products.isActive,
        })
        .from(productVariants)
        .innerJoin(products, eq(productVariants.productId, products.id))
        .where(
          and(
            eq(productVariants.tenantId, tenantId),
            inArray(productVariants.id, requestedVariantIds),
          ),
        );

      if (varRows.length !== requestedVariantIds.length) {
        throw new AppError(
          400,
          'INVALID_VARIANT',
          'Uno o más productos no existen o no pertenecen a esta empresa.',
        );
      }
      const varMap = new Map(varRows.map((v) => [v.variantId, v]));

      // Merge duplicate variant lines if sent twice
      const mergedMap = new Map<
        string,
        { variantId: string; quantity: number; discountAmount: number }
      >();
      for (const line of input.items as Array<{
        variantId: string;
        quantity: number;
        discountAmount: number;
      }>) {
        const cur = mergedMap.get(line.variantId);
        if (cur) {
          cur.quantity += line.quantity;
          cur.discountAmount += line.discountAmount ?? 0;
        } else {
          mergedMap.set(line.variantId, {
            variantId: line.variantId,
            quantity: line.quantity,
            discountAmount: line.discountAmount ?? 0,
          });
        }
      }
      const mergedItems = Array.from(mergedMap.values());

      // Deterministic inventory locking
      const locks = await lockBranchInventoryBatch(
        tx,
        tenantId,
        mergedItems.map((i) => ({ branchId: branch.id, variantId: i.variantId })),
      );

      // Compute totals using live server-side branch pricing & tax rules
      const calcInputs = mergedItems.map((item) => {
        const vInfo = varMap.get(item.variantId)!;
        if (!vInfo.isActive || !vInfo.productActive) {
          throw new AppError(
            409,
            'PRODUCT_INACTIVE',
            `El producto ${vInfo.sku} se encuentra inactivo.`,
          );
        }
        const invRow = locks.get(invKey(branch.id, item.variantId))!;
        if (!invRow.isActiveInBranch) {
          throw new AppError(
            409,
            'PRODUCT_UNAVAILABLE_IN_BRANCH',
            `El producto ${vInfo.sku} no está habilitado para venta en ${branch.name}.`,
          );
        }

        const effectivePrice =
          invRow.priceOverride != null
            ? Number(invRow.priceOverride)
            : Number(vInfo.basePrice);
        const effectiveTaxRate =
          vInfo.productTaxRate != null
            ? Number(vInfo.productTaxRate)
            : branch.defaultTaxRate != null
              ? Number(branch.defaultTaxRate)
              : Number(tenant.defaultTaxRate);

        return {
          variantId: item.variantId,
          quantity: item.quantity,
          unitPrice: effectivePrice,
          taxRate: effectiveTaxRate,
          discountAmount: item.discountAmount,
        };
      });

      const totals = calculateSaleTotals(
        calcInputs,
        Number(input.orderDiscountAmount ?? 0),
      );

      // Supervisor PIN check if cashier exceeds discount limit
      let authorizedByUserId: string | null = null;
      const maxPct = Number(tenant.cashierMaxDiscountPct);
      if (
        req.auth!.role === 'CASHIER' &&
        totals.effectiveDiscountPct > maxPct
      ) {
        const supervisor = await verifySupervisorPin({
          tx,
          tenantId,
          branchId: branch.id,
          pin: input.supervisorPin,
          actorUserId: req.auth!.userId,
        });
        authorizedByUserId = supervisor.id;
      }

      // Validate mixed payments
      let totalPaidCents = 0;
      let cashPaidCents = 0;
      let nonCashPaidCents = 0;
      for (const p of input.payments as Array<{
        method: 'CASH' | 'CARD' | 'TRANSFER' | 'OTHER';
        amount: number;
      }>) {
        const c = toCents(p.amount);
        totalPaidCents += c;
        if (p.method === 'CASH') cashPaidCents += c;
        else nonCashPaidCents += c;
      }

      if (nonCashPaidCents > totals.totalCents) {
        throw new AppError(
          400,
          'OVERPAYMENT_NON_CASH',
          'Los pagos con tarjeta/transferencia no pueden superar el total de la venta.',
        );
      }

      if (totalPaidCents < totals.totalCents) {
        throw new AppError(
          400,
          'INSUFFICIENT_PAYMENT',
          'El monto pagado es menor al total de la venta.',
        );
      }

      const changeCents = Math.max(0, totalPaidCents - totals.totalCents);
      const netCashCollectedCents = Math.max(0, cashPaidCents - changeCents);

      // Serialize receipt number generation per branch using a row lock
      await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.id, branch.id), eq(branches.tenantId, tenantId)))
        .for('update');

      const [cnt] = await tx
        .select({ total: count() })
        .from(sales)
        .where(and(eq(sales.tenantId, tenantId), eq(sales.branchId, branch.id)));
      const receiptNumber = formatSequentialCode(
        branch.code,
        Number(cnt?.total ?? 0) + 1,
        5,
      );

      // Calculate frozen cost & deduct stock
      let totalCost = 0;
      const itemCosts = new Map<string, number>();
      for (const line of totals.lines) {
        const vInfo = varMap.get(line.variantId)!;
        const lockedRow = locks.get(invKey(branch.id, line.variantId))!;
        const unitCost =
          Number(lockedRow.averageCost) > 0
            ? Number(lockedRow.averageCost)
            : Number(vInfo.defaultCost);
        itemCosts.set(line.variantId, unitCost);
        totalCost += unitCost * line.quantity;

        await applyInventoryChange({
          tx,
          lockedRow,
          tenantId,
          branchId: branch.id,
          variantId: line.variantId,
          skuLabel: vInfo.sku,
          type: 'SALE',
          quantityDelta: -line.quantity,
          allowNegativeStock: branch.allowNegativeStock,
          unitCost,
          referenceType: 'SALE',
          referenceId: receiptNumber,
          reason: `Venta ${receiptNumber}`,
          createdByUserId: req.auth!.userId,
        });
      }

      const [createdSale] = await tx
        .insert(sales)
        .values({
          tenantId,
          branchId: branch.id,
          registerId: session.registerId,
          sessionId: session.id,
          customerId: input.customerId ?? null,
          receiptNumber,
          idempotencyKey,
          status: 'COMPLETED',
          grossSubtotal: centsToFixed(totals.grossSubtotalCents),
          discountAmount: centsToFixed(totals.totalDiscountCents),
          taxBase: centsToFixed(totals.taxBaseCents),
          taxAmount: centsToFixed(totals.taxAmountCents),
          totalAmount: centsToFixed(totals.totalCents),
          totalCost: totalCost.toFixed(4),
          tenderedAmount: centsToFixed(totalPaidCents),
          changeAmount: centsToFixed(changeCents),
          notes: input.notes ?? null,
          createdByUserId: req.auth!.userId,
          authorizedByUserId,
        })
        .returning();

      for (const line of totals.lines) {
        const vInfo = varMap.get(line.variantId)!;
        const displayName = vInfo.hasVariants
          ? `${vInfo.productName} (${vInfo.variantName})`
          : vInfo.productName;
        await tx.insert(saleItems).values({
          tenantId,
          saleId: createdSale!.id,
          variantId: line.variantId,
          skuSnapshot: vInfo.sku,
          productNameSnapshot: displayName,
          quantity: line.quantity,
          returnedQty: 0,
          unitPrice: centsToFixed(line.unitPriceCents),
          discountAmount: centsToFixed(line.totalDiscountCents),
          taxRate: line.taxRate.toFixed(2),
          taxBase: centsToFixed(line.taxBaseCents),
          taxAmount: centsToFixed(line.taxAmountCents),
          lineTotal: centsToFixed(line.lineTotalCents),
          unitCost: (itemCosts.get(line.variantId) ?? 0).toFixed(4),
        });
      }

      for (const p of input.payments as Array<{
        method: 'CASH' | 'CARD' | 'TRANSFER' | 'OTHER';
        amount: number;
        reference?: string;
      }>) {
        await tx.insert(salePayments).values({
          tenantId,
          saleId: createdSale!.id,
          method: p.method,
          amount: Number(p.amount).toFixed(2),
          reference: p.reference ?? null,
        });
      }

      if (netCashCollectedCents > 0) {
        await tx.insert(cashMovements).values({
          tenantId,
          sessionId: session.id,
          type: 'SALE_CASH',
          amount: centsToFixed(netCashCollectedCents),
          reason: `Venta ${receiptNumber}`,
          referenceId: createdSale!.id,
          createdByUserId: req.auth!.userId,
        });
      }

      if (authorizedByUserId) {
        await writeAuditLog(tx, {
          tenantId,
          actorUserId: req.auth!.userId,
          action: 'DISCOUNT_SUPERVISOR_AUTHORIZED',
          entityType: 'sale',
          entityId: createdSale!.id,
          metadata: {
            authorizedByUserId,
            effectiveDiscountPct: totals.effectiveDiscountPct,
            maxAllowedPct: maxPct,
          },
        });
      }

      return createdSale!.id;
    });

    const receipt = await loadSaleReceipt(tenantId, outcome);
    res.status(201).json({ sale: receipt });
  },
);

// POST /api/sales/:id/void
salesRouter.post(
  '/:id/void',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'),
  validateBody(voidSaleSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const saleId = getParam(req, 'id');

    const [sale] = await db
      .select()
      .from(sales)
      .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      .limit(1);

    if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Venta no encontrada.');
    await assertBranchAccess(req, sale.branchId);

    if (sale.status !== 'COMPLETED') {
      throw new AppError(
        409,
        'CANNOT_VOID_SALE',
        'Solo se pueden anular ventas completadas sin devoluciones previas.',
      );
    }

    await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select()
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
        .for('update');
      if (fresh?.status !== 'COMPLETED') {
        throw new AppError(409, 'CANNOT_VOID_SALE', 'La venta ya no puede anularse.');
      }

      let authorizedByUserId: string | null = null;
      if (req.auth!.role === 'CASHIER') {
        const sup = await verifySupervisorPin({
          tx,
          tenantId,
          branchId: sale.branchId,
          pin: req.body.supervisorPin,
          actorUserId: req.auth!.userId,
        });
        authorizedByUserId = sup.id;
      } else {
        authorizedByUserId = req.auth!.userId;
      }

      const items = await tx
        .select()
        .from(saleItems)
        .where(and(eq(saleItems.tenantId, tenantId), eq(saleItems.saleId, saleId)));

      const locks = await lockBranchInventoryBatch(
        tx,
        tenantId,
        items.map((i) => ({ branchId: sale.branchId, variantId: i.variantId })),
      );

      for (const item of items) {
        await applyInventoryChange({
          tx,
          lockedRow: locks.get(invKey(sale.branchId, item.variantId))!,
          tenantId,
          branchId: sale.branchId,
          variantId: item.variantId,
          skuLabel: item.skuSnapshot,
          type: 'SALE_VOID',
          quantityDelta: item.quantity,
          allowNegativeStock: true,
          unitCost: Number(item.unitCost),
          referenceType: 'SALE_VOID',
          referenceId: sale.id,
          reason: `Anulación ${sale.receiptNumber}: ${req.body.reason}`,
          createdByUserId: req.auth!.userId,
        });
      }

      // Refund net cash into provided open session or original session if still open
      const payments = await tx
        .select()
        .from(salePayments)
        .where(
          and(eq(salePayments.tenantId, tenantId), eq(salePayments.saleId, saleId)),
        );
      const cashPaidCents = payments
        .filter((p) => p.method === 'CASH')
        .reduce((s, p) => s + toCents(p.amount), 0);
      const netCashCents = Math.max(0, cashPaidCents - toCents(sale.changeAmount));

      if (netCashCents > 0) {
        const targetSessionId = req.body.sessionId ?? sale.sessionId;
        const [sess] = await tx
          .select()
          .from(cashSessions)
          .where(
            and(
              eq(cashSessions.id, targetSessionId),
              eq(cashSessions.tenantId, tenantId),
              eq(cashSessions.branchId, sale.branchId),
              eq(cashSessions.status, 'OPEN'),
            ),
          )
          .for('update');

        if (req.body.sessionId && !sess) {
          throw new AppError(
            400,
            'INVALID_CASH_SESSION',
            'El turno de caja indicado no existe, está cerrado o no pertenece a la sucursal de la venta.',
          );
        }

        if (sess) {
          await tx.insert(cashMovements).values({
            tenantId,
            sessionId: sess.id,
            type: 'REFUND_CASH',
            amount: centsToFixed(netCashCents),
            reason: `Reverso efectivo anulación ${sale.receiptNumber}`,
            referenceId: sale.id,
            createdByUserId: req.auth!.userId,
          });
        }
      }

      await tx
        .update(sales)
        .set({
          status: 'VOIDED',
          voidedByUserId: req.auth!.userId,
          authorizedByUserId: authorizedByUserId ?? sale.authorizedByUserId,
          voidReason: req.body.reason,
          voidedAt: new Date(),
        })
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)));

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'SALE_VOIDED',
        entityType: 'sale',
        entityId: saleId,
        metadata: {
          receiptNumber: sale.receiptNumber,
          reason: req.body.reason,
          authorizedByUserId,
        },
      });
    });

    res.json({ sale: await loadSaleReceipt(tenantId, saleId) });
  },
);

// POST /api/sales/:id/returns (Partial / Total, Idempotent, RESTOCK / DAMAGED)
salesRouter.post(
  '/:id/returns',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'),
  validateBody(createReturnSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const saleId = getParam(req, 'id');
    const input = req.body;

    const idempotencyKey = (
      req.header('Idempotency-Key') ??
      input.idempotencyKey ??
      ''
    ).trim();

    if (idempotencyKey.length < 8 || idempotencyKey.length > 120) {
      throw new AppError(
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        'Debe enviar una clave de idempotencia válida (8 a 120 caracteres en header Idempotency-Key).',
      );
    }

    const [sale] = await db
      .select()
      .from(sales)
      .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
      .limit(1);

    if (!sale) throw new AppError(404, 'SALE_NOT_FOUND', 'Venta no encontrada.');
    await assertBranchAccess(req, sale.branchId);

    const [existingRet] = await db
      .select({
        id: saleReturns.id,
        saleId: saleReturns.saleId,
        branchId: saleReturns.branchId,
      })
      .from(saleReturns)
      .where(
        and(
          eq(saleReturns.tenantId, tenantId),
          eq(saleReturns.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (existingRet) {
      if (existingRet.saleId !== saleId || existingRet.branchId !== sale.branchId) {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_CONFLICT',
          'La clave de idempotencia ya fue utilizada en otra devolución.',
        );
      }
      res.status(200).json({
        sale: await loadSaleReceipt(tenantId, existingRet.saleId),
        idempotentReplay: true,
      });
      return;
    }

    if (sale.status === 'VOIDED' || sale.status === 'RETURNED') {
      throw new AppError(
        409,
        'CANNOT_RETURN_SALE',
        'Esta venta está anulada o ya fue devuelta en su totalidad.',
      );
    }

    await db.transaction(async (tx) => {
      const [freshSale] = await tx
        .select()
        .from(sales)
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)))
        .for('update');
      if (!freshSale || freshSale.status === 'VOIDED' || freshSale.status === 'RETURNED') {
        throw new AppError(409, 'CANNOT_RETURN_SALE', 'La venta ya no admite devoluciones.');
      }

      let authorizedByUserId: string | null = null;
      if (req.auth!.role === 'CASHIER') {
        const sup = await verifySupervisorPin({
          tx,
          tenantId,
          branchId: sale.branchId,
          pin: input.supervisorPin,
          actorUserId: req.auth!.userId,
        });
        authorizedByUserId = sup.id;
      } else {
        authorizedByUserId = req.auth!.userId;
      }

      const dbItems = await tx
        .select()
        .from(saleItems)
        .where(and(eq(saleItems.tenantId, tenantId), eq(saleItems.saleId, saleId)));
      const dbItemMap = new Map(dbItems.map((i) => [i.id, i]));

      // Validate requested return quantities (aggregating per saleItemId if split RESTOCK/DAMAGED)
      const totalRequestedPerItem = new Map<string, number>();
      for (const reqItem of input.items as Array<{
        saleItemId: string;
        quantity: number;
        disposition: 'RESTOCK' | 'DAMAGED';
      }>) {
        const dbItem = dbItemMap.get(reqItem.saleItemId);
        if (!dbItem) {
          throw new AppError(400, 'INVALID_SALE_ITEM', 'Artículo de venta inválido.');
        }
        const sum = (totalRequestedPerItem.get(reqItem.saleItemId) ?? 0) + reqItem.quantity;
        const availableToReturn = dbItem.quantity - dbItem.returnedQty;
        if (sum > availableToReturn) {
          throw new AppError(
            400,
            'RETURN_EXCEEDS_QTY',
            `La cantidad a devolver de ${dbItem.skuSnapshot} (${sum}) supera lo disponible (${availableToReturn}).`,
          );
        }
        totalRequestedPerItem.set(reqItem.saleItemId, sum);
      }

      const variantPairs = input.items.map((ri: { saleItemId: string }) => ({
        branchId: sale.branchId,
        variantId: dbItemMap.get(ri.saleItemId)!.variantId,
      }));
      const locks = await lockBranchInventoryBatch(tx, tenantId, variantPairs);

      const [retCount] = await tx
        .select({ total: count() })
        .from(saleReturns)
        .where(eq(saleReturns.tenantId, tenantId));
      const returnNumber = formatSequentialCode('DEV', Number(retCount?.total ?? 0) + 1);

      let totalRefundCents = 0;
      const computedReturnLines: Array<{
        saleItemId: string;
        variantId: string;
        sku: string;
        quantity: number;
        disposition: 'RESTOCK' | 'DAMAGED';
        unitPriceCents: number;
        refundCents: number;
        unitCost: number;
      }> = [];

      for (const reqItem of input.items as Array<{
        saleItemId: string;
        quantity: number;
        disposition: 'RESTOCK' | 'DAMAGED';
      }>) {
        const dbItem = dbItemMap.get(reqItem.saleItemId)!;
        const lineTotalCents = toCents(dbItem.lineTotal);
        const unitEffectiveCents = Math.round(lineTotalCents / dbItem.quantity);
        const refundCents = unitEffectiveCents * reqItem.quantity;
        totalRefundCents += refundCents;

        computedReturnLines.push({
          saleItemId: dbItem.id,
          variantId: dbItem.variantId,
          sku: dbItem.skuSnapshot,
          quantity: reqItem.quantity,
          disposition: reqItem.disposition,
          unitPriceCents: unitEffectiveCents,
          refundCents,
          unitCost: Number(dbItem.unitCost),
        });
      }

      // Find open session strictly within the sale's branch if CASH refund
      let targetSessionId: string | null = null;
      if (input.refundMethod === 'CASH') {
        const preferredSessionId = input.sessionId ?? sale.sessionId;
        const [sess] = await tx
          .select()
          .from(cashSessions)
          .where(
            and(
              eq(cashSessions.id, preferredSessionId),
              eq(cashSessions.tenantId, tenantId),
              eq(cashSessions.branchId, sale.branchId),
              eq(cashSessions.status, 'OPEN'),
            ),
          )
          .for('update');
        if (sess) {
          targetSessionId = sess.id;
        } else if (input.sessionId) {
          throw new AppError(
            400,
            'INVALID_CASH_SESSION',
            'El turno de caja indicado no existe, está cerrado o no pertenece a la sucursal de la venta.',
          );
        } else {
          const [anyOpen] = await tx
            .select()
            .from(cashSessions)
            .where(
              and(
                eq(cashSessions.tenantId, tenantId),
                eq(cashSessions.branchId, sale.branchId),
                eq(cashSessions.status, 'OPEN'),
              ),
            )
            .limit(1);
          targetSessionId = anyOpen?.id ?? null;
        }
      }

      const [saleReturn] = await tx
        .insert(saleReturns)
        .values({
          tenantId,
          saleId,
          branchId: sale.branchId,
          sessionId: targetSessionId,
          returnNumber,
          idempotencyKey,
          reason: input.reason,
          totalRefundAmount: centsToFixed(totalRefundCents),
          refundMethod: input.refundMethod,
          createdByUserId: req.auth!.userId,
          authorizedByUserId,
        })
        .returning();

      for (const rl of computedReturnLines) {
        await tx.insert(saleReturnItems).values({
          tenantId,
          saleReturnId: saleReturn!.id,
          saleItemId: rl.saleItemId,
          variantId: rl.variantId,
          quantity: rl.quantity,
          disposition: rl.disposition,
          unitPrice: centsToFixed(rl.unitPriceCents),
          refundAmount: centsToFixed(rl.refundCents),
          unitCost: rl.unitCost.toFixed(4),
        });

        const lockedRow = locks.get(invKey(sale.branchId, rl.variantId))!;
        if (rl.disposition === 'RESTOCK') {
          await applyInventoryChange({
            tx,
            lockedRow,
            tenantId,
            branchId: sale.branchId,
            variantId: rl.variantId,
            skuLabel: rl.sku,
            type: 'RETURN_RESTOCK',
            quantityDelta: rl.quantity,
            allowNegativeStock: true,
            unitCost: rl.unitCost,
            referenceType: 'SALE_RETURN',
            referenceId: returnNumber,
            reason: `Devolución (reingreso) ${returnNumber}: ${input.reason}`,
            createdByUserId: req.auth!.userId,
          });
        } else {
          // DAMAGED: do not increase sellable stock, audit as merma
          await applyInventoryChange({
            tx,
            lockedRow,
            tenantId,
            branchId: sale.branchId,
            variantId: rl.variantId,
            skuLabel: rl.sku,
            type: 'RETURN_DAMAGED',
            quantityDelta: 0,
            allowNegativeStock: true,
            unitCost: rl.unitCost,
            referenceType: 'SALE_RETURN',
            referenceId: returnNumber,
            reason: `Devolución (merma x${rl.quantity}) ${returnNumber}: ${input.reason}`,
            createdByUserId: req.auth!.userId,
          });
        }
      }

      // Update returnedQty on each sale item
      for (const [sItemId, addedQty] of totalRequestedPerItem.entries()) {
        const dbItem = dbItemMap.get(sItemId)!;
        const nextReturned = dbItem.returnedQty + addedQty;
        await tx
          .update(saleItems)
          .set({ returnedQty: nextReturned })
          .where(eq(saleItems.id, sItemId));
        dbItem.returnedQty = nextReturned;
      }

      const allReturned = dbItems.every((i) => i.returnedQty >= i.quantity);
      await tx
        .update(sales)
        .set({ status: allReturned ? 'RETURNED' : 'PARTIALLY_RETURNED' })
        .where(and(eq(sales.id, saleId), eq(sales.tenantId, tenantId)));

      if (input.refundMethod === 'CASH' && targetSessionId && totalRefundCents > 0) {
        await tx.insert(cashMovements).values({
          tenantId,
          sessionId: targetSessionId,
          type: 'REFUND_CASH',
          amount: centsToFixed(totalRefundCents),
          reason: `Devolución ${returnNumber} (ticket ${sale.receiptNumber})`,
          referenceId: saleReturn!.id,
          createdByUserId: req.auth!.userId,
        });
      }

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'SALE_RETURN_CREATED',
        entityType: 'sale_return',
        entityId: saleReturn!.id,
        metadata: {
          returnNumber,
          saleId,
          totalRefundAmount: centsToFixed(totalRefundCents),
          authorizedByUserId,
        },
      });
    });

    res.status(201).json({ sale: await loadSaleReceipt(tenantId, saleId) });
  },
);
