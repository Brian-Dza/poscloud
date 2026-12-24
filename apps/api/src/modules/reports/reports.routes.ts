import {
  reportsDateRangeQuerySchema,
  reportsInventoryExportQuerySchema,
} from '@poscloud/shared';
import { and, count, eq, gte, inArray, lte, ne, or } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  branches,
  branchInventory,
  products,
  productVariants,
  saleItems,
  salePayments,
  sales,
  stockTransfers,
} from '../../db/schema.js';
import {
  getAccessibleBranchIdsFilter,
  requireActiveTenant,
  requireAuth,
  requireRole,
} from '../../middleware/auth.js';
import { getValidatedQuery, validateQuery } from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';
import { toCsv } from '../../utils/http.js';

export const reportsRouter = Router();

reportsRouter.use(requireAuth, requireActiveTenant);

function parseDateRange(from?: string, to?: string) {
  const end = to ? new Date(to) : new Date();
  if (to && to.length === 10) end.setUTCHours(23, 59, 59, 999);
  const start = from
    ? new Date(from)
    : new Date(end.getTime() - 29 * 24 * 60 * 60 * 1000);
  if (from && from.length === 10) start.setUTCHours(0, 0, 0, 0);
  return { start, end };
}

// GET /api/reports/overview
reportsRouter.get(
  '/overview',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateQuery(reportsDateRangeQuerySchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const query = getValidatedQuery<{
      branchId?: string;
      from?: string;
      to?: string;
    }>(req);
    const { start, end } = parseDateRange(query.from, query.to);

    const branchFilter = getAccessibleBranchIdsFilter(req.auth!, query.branchId);
    if (branchFilter && branchFilter.length === 0) {
      res.json({
        range: { from: start.toISOString(), to: end.toISOString() },
        kpis: {
          totalSales: 0,
          totalCost: 0,
          grossMargin: 0,
          marginPct: 0,
          salesCount: 0,
          avgTicket: 0,
          totalTax: 0,
          lowStockCount: 0,
          inTransitTransfersCount: 0,
        },
        inventoryValuation: {
          totalUnits: 0,
          totalCostValue: 0,
          totalRetailValue: 0,
        },
        dailySeries: [],
        branchComparison: [],
        topProducts: [],
        paymentBreakdown: [],
      });
      return;
    }

    const saleConds = [
      eq(sales.tenantId, tenantId),
      ne(sales.status, 'VOIDED'),
      gte(sales.createdAt, start),
      lte(sales.createdAt, end),
    ];
    if (branchFilter) saleConds.push(inArray(sales.branchId, branchFilter));

    const salesRows = await db
      .select({
        id: sales.id,
        branchId: sales.branchId,
        totalAmount: sales.totalAmount,
        totalCost: sales.totalCost,
        taxAmount: sales.taxAmount,
        createdAt: sales.createdAt,
      })
      .from(sales)
      .where(and(...saleConds));

    const branchRows = await db
      .select()
      .from(branches)
      .where(
        branchFilter
          ? and(
              eq(branches.tenantId, tenantId),
              inArray(branches.id, branchFilter),
            )
          : eq(branches.tenantId, tenantId),
      );
    const bMap = new Map(branchRows.map((b) => [b.id, b.name]));

    let totalSales = 0;
    let totalCost = 0;
    let totalTax = 0;

    const dailyMap = new Map<
      string,
      { date: string; sales: number; grossProfit: number; count: number }
    >();
    const branchCompMap = new Map<
      string,
      {
        branchId: string;
        branchName: string;
        sales: number;
        grossProfit: number;
        count: number;
      }
    >();

    for (const b of branchRows) {
      branchCompMap.set(b.id, {
        branchId: b.id,
        branchName: b.name,
        sales: 0,
        grossProfit: 0,
        count: 0,
      });
    }

    for (const s of salesRows) {
      const amt = Number(s.totalAmount);
      const cst = Number(s.totalCost);
      const tax = Number(s.taxAmount);
      const profit = amt - cst;
      totalSales += amt;
      totalCost += cst;
      totalTax += tax;

      const dayKey = s.createdAt.toISOString().slice(0, 10);
      const dCur = dailyMap.get(dayKey) ?? {
        date: dayKey,
        sales: 0,
        grossProfit: 0,
        count: 0,
      };
      dCur.sales += amt;
      dCur.grossProfit += profit;
      dCur.count += 1;
      dailyMap.set(dayKey, dCur);

      const bCur = branchCompMap.get(s.branchId) ?? {
        branchId: s.branchId,
        branchName: bMap.get(s.branchId) ?? 'Sucursal',
        sales: 0,
        grossProfit: 0,
        count: 0,
      };
      bCur.sales += amt;
      bCur.grossProfit += profit;
      bCur.count += 1;
      branchCompMap.set(s.branchId, bCur);
    }

    const grossMargin = totalSales - totalCost;
    const salesCount = salesRows.length;
    const avgTicket = salesCount > 0 ? totalSales / salesCount : 0;
    const marginPct = totalSales > 0 ? (grossMargin / totalSales) * 100 : 0;

    // Top Products & Payment Breakdown
    const saleIds = salesRows.map((s) => s.id);
    const topMap = new Map<
      string,
      { sku: string; name: string; qtySold: number; revenue: number; profit: number }
    >();
    const payMap = new Map<string, number>();

    if (saleIds.length > 0) {
      const items = await db
        .select({
          variantId: saleItems.variantId,
          sku: saleItems.skuSnapshot,
          name: saleItems.productNameSnapshot,
          quantity: saleItems.quantity,
          returnedQty: saleItems.returnedQty,
          lineTotal: saleItems.lineTotal,
          unitCost: saleItems.unitCost,
        })
        .from(saleItems)
        .where(
          and(eq(saleItems.tenantId, tenantId), inArray(saleItems.saleId, saleIds)),
        );

      for (const it of items) {
        const netQty = Math.max(0, it.quantity - it.returnedQty);
        if (netQty === 0) continue;
        const rev = (Number(it.lineTotal) / it.quantity) * netQty;
        const profit = rev - Number(it.unitCost) * netQty;
        const cur = topMap.get(it.variantId) ?? {
          sku: it.sku,
          name: it.name,
          qtySold: 0,
          revenue: 0,
          profit: 0,
        };
        cur.qtySold += netQty;
        cur.revenue += rev;
        cur.profit += profit;
        topMap.set(it.variantId, cur);
      }

      const payments = await db
        .select({ method: salePayments.method, amount: salePayments.amount })
        .from(salePayments)
        .where(
          and(
            eq(salePayments.tenantId, tenantId),
            inArray(salePayments.saleId, saleIds),
          ),
        );

      for (const p of payments) {
        payMap.set(p.method, (payMap.get(p.method) ?? 0) + Number(p.amount));
      }
    }

    // Inventory valuation & low stock
    const invConds = [eq(branchInventory.tenantId, tenantId)];
    if (branchFilter) invConds.push(inArray(branchInventory.branchId, branchFilter));

    const invRows = await db
      .select({
        quantity: branchInventory.quantity,
        minStock: branchInventory.minStock,
        averageCost: branchInventory.averageCost,
        priceOverride: branchInventory.priceOverride,
        basePrice: productVariants.basePrice,
      })
      .from(branchInventory)
      .innerJoin(productVariants, eq(branchInventory.variantId, productVariants.id))
      .where(and(...invConds));

    let lowStockCount = 0;
    let totalUnits = 0;
    let totalCostValue = 0;
    let totalRetailValue = 0;

    for (const r of invRows) {
      if (r.quantity <= r.minStock) lowStockCount += 1;
      if (r.quantity > 0) {
        totalUnits += r.quantity;
        totalCostValue += r.quantity * Number(r.averageCost);
        totalRetailValue +=
          r.quantity *
          (r.priceOverride != null ? Number(r.priceOverride) : Number(r.basePrice));
      }
    }

    const trfConds = [
      eq(stockTransfers.tenantId, tenantId),
      eq(stockTransfers.status, 'IN_TRANSIT'),
    ];
    if (branchFilter) {
      trfConds.push(
        or(
          inArray(stockTransfers.fromBranchId, branchFilter),
          inArray(stockTransfers.toBranchId, branchFilter),
        )!,
      );
    }

    const [trfCount] = await db
      .select({ total: count() })
      .from(stockTransfers)
      .where(and(...trfConds));

    res.json({
      range: { from: start.toISOString(), to: end.toISOString() },
      kpis: {
        totalSales: Number(totalSales.toFixed(2)),
        totalCost: Number(totalCost.toFixed(2)),
        grossMargin: Number(grossMargin.toFixed(2)),
        marginPct: Number(marginPct.toFixed(2)),
        salesCount,
        avgTicket: Number(avgTicket.toFixed(2)),
        totalTax: Number(totalTax.toFixed(2)),
        lowStockCount,
        inTransitTransfersCount: Number(trfCount?.total ?? 0),
      },
      inventoryValuation: {
        totalUnits,
        totalCostValue: Number(totalCostValue.toFixed(2)),
        totalRetailValue: Number(totalRetailValue.toFixed(2)),
      },
      dailySeries: Array.from(dailyMap.values())
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((d) => ({
          ...d,
          sales: Number(d.sales.toFixed(2)),
          grossProfit: Number(d.grossProfit.toFixed(2)),
        })),
      branchComparison: Array.from(branchCompMap.values()).map((b) => ({
        ...b,
        sales: Number(b.sales.toFixed(2)),
        grossProfit: Number(b.grossProfit.toFixed(2)),
      })),
      topProducts: Array.from(topMap.values())
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 10)
        .map((p) => ({
          ...p,
          revenue: Number(p.revenue.toFixed(2)),
          profit: Number(p.profit.toFixed(2)),
        })),
      paymentBreakdown: Array.from(payMap.entries()).map(([method, amount]) => ({
        method,
        amount: Number(amount.toFixed(2)),
      })),
    });
  },
);

// GET /api/reports/export/sales.csv
reportsRouter.get(
  '/export/sales.csv',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER'),
  validateQuery(reportsDateRangeQuerySchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const query = getValidatedQuery<{
      branchId?: string;
      from?: string;
      to?: string;
    }>(req);
    const branchFilter = getAccessibleBranchIdsFilter(req.auth!, query.branchId);
    const { start, end } = parseDateRange(query.from, query.to);

    const headers = [
      'Ticket',
      'Sucursal',
      'Estado',
      'Subtotal Bruto',
      'Descuento',
      'Base Gravable',
      'IVA',
      'Total',
      'Costo',
      'Fecha',
    ];

    // Critical branch-isolation guard: non-admin with 0 assigned branches must get 0 rows
    if (branchFilter && branchFilter.length === 0) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="ventas-poscloud.csv"');
      res.send(toCsv(headers, []));
      return;
    }

    const conds = [
      eq(sales.tenantId, tenantId),
      gte(sales.createdAt, start),
      lte(sales.createdAt, end),
    ];
    if (branchFilter) {
      conds.push(inArray(sales.branchId, branchFilter));
    }

    const rows = await db
      .select({
        receiptNumber: sales.receiptNumber,
        branchName: branches.name,
        status: sales.status,
        grossSubtotal: sales.grossSubtotal,
        discountAmount: sales.discountAmount,
        taxBase: sales.taxBase,
        taxAmount: sales.taxAmount,
        totalAmount: sales.totalAmount,
        totalCost: sales.totalCost,
        createdAt: sales.createdAt,
      })
      .from(sales)
      .innerJoin(branches, eq(sales.branchId, branches.id))
      .where(and(...conds));

    await writeAuditLog(db, {
      tenantId,
      actorUserId: req.auth!.userId,
      action: 'REPORT_EXPORTED',
      entityType: 'report',
      metadata: { kind: 'sales.csv', rowCount: rows.length, branchId: query.branchId ?? null },
    });

    const csv = toCsv(
      headers,
      rows.map((r) => [
        r.receiptNumber,
        r.branchName,
        r.status,
        r.grossSubtotal,
        r.discountAmount,
        r.taxBase,
        r.taxAmount,
        r.totalAmount,
        r.totalCost,
        r.createdAt.toISOString(),
      ]),
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ventas-poscloud.csv"');
    res.send(csv);
  },
);

// GET /api/reports/export/inventory.csv
reportsRouter.get(
  '/export/inventory.csv',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'INVENTORY_CLERK'),
  validateQuery(reportsInventoryExportQuerySchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const query = getValidatedQuery<{ branchId?: string }>(req);
    const branchFilter = getAccessibleBranchIdsFilter(req.auth!, query.branchId);

    const headers = [
      'Sucursal',
      'SKU',
      'Código Barras',
      'Producto',
      'Variante',
      'Stock',
      'Mínimo',
      'Costo Promedio',
      'Precio Efectivo',
    ];

    // Critical branch-isolation guard: non-admin with 0 assigned branches must get 0 rows
    if (branchFilter && branchFilter.length === 0) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="inventario-poscloud.csv"',
      );
      res.send(toCsv(headers, []));
      return;
    }

    const conds = [eq(branchInventory.tenantId, tenantId)];
    if (branchFilter) {
      conds.push(inArray(branchInventory.branchId, branchFilter));
    }

    const rows = await db
      .select({
        branchName: branches.name,
        sku: productVariants.sku,
        barcode: productVariants.barcode,
        productName: products.name,
        variantName: productVariants.variantName,
        quantity: branchInventory.quantity,
        minStock: branchInventory.minStock,
        averageCost: branchInventory.averageCost,
        basePrice: productVariants.basePrice,
        priceOverride: branchInventory.priceOverride,
      })
      .from(branchInventory)
      .innerJoin(branches, eq(branchInventory.branchId, branches.id))
      .innerJoin(productVariants, eq(branchInventory.variantId, productVariants.id))
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(and(...conds));

    await writeAuditLog(db, {
      tenantId,
      actorUserId: req.auth!.userId,
      action: 'REPORT_EXPORTED',
      entityType: 'report',
      metadata: {
        kind: 'inventory.csv',
        rowCount: rows.length,
        branchId: query.branchId ?? null,
      },
    });

    const csv = toCsv(
      headers,
      rows.map((r) => [
        r.branchName,
        r.sku,
        r.barcode ?? '',
        r.productName,
        r.variantName,
        r.quantity,
        r.minStock,
        r.averageCost,
        r.priceOverride ?? r.basePrice,
      ]),
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="inventario-poscloud.csv"',
    );
    res.send(csv);
  },
);
