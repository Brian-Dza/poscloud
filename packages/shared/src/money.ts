export function toCents(amount: number | string): number {
  const num = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

export function centsToFixed(cents: number): string {
  return (Math.round(cents) / 100).toFixed(2);
}

export function round4(val: number): number {
  return Math.round((val + Number.EPSILON) * 10000) / 10000;
}

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export interface SaleLineInput {
  variantId: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  discountAmount?: number;
}

export interface CalculatedSaleLine {
  variantId: string;
  quantity: number;
  unitPriceCents: number;
  grossCents: number;
  lineDiscountCents: number;
  allocatedOrderDiscountCents: number;
  totalDiscountCents: number;
  lineTotalCents: number;
  taxRate: number;
  taxBaseCents: number;
  taxAmountCents: number;
}

export interface CalculatedSaleTotals {
  lines: CalculatedSaleLine[];
  grossSubtotalCents: number;
  lineDiscountTotalCents: number;
  orderDiscountCents: number;
  totalDiscountCents: number;
  taxBaseCents: number;
  taxAmountCents: number;
  totalCents: number;
  effectiveDiscountPct: number;
}

/**
 * Computes IVA-inclusive sale totals strictly in integer cents.
 * Line discounts are applied first, then the order-level discount is prorated
 * proportionally across lines with any ±1 cent remainder placed on the largest
 * eligible line so sum(lineTotalCents) === totalCents.
 */
export function calculateSaleTotals(
  items: SaleLineInput[],
  orderDiscountAmount = 0,
): CalculatedSaleTotals {
  if (items.length === 0) {
    return {
      lines: [],
      grossSubtotalCents: 0,
      lineDiscountTotalCents: 0,
      orderDiscountCents: 0,
      totalDiscountCents: 0,
      taxBaseCents: 0,
      taxAmountCents: 0,
      totalCents: 0,
      effectiveDiscountPct: 0,
    };
  }

  const working = items.map((item) => {
    const qty = Math.max(0, Math.trunc(item.quantity));
    const unitPriceCents = Math.max(0, toCents(item.unitPrice));
    const grossCents = unitPriceCents * qty;
    const rawLineDisc = Math.max(0, toCents(item.discountAmount ?? 0));
    const lineDiscountCents = Math.min(rawLineDisc, grossCents);
    const afterLineDiscountCents = grossCents - lineDiscountCents;
    return {
      variantId: item.variantId,
      quantity: qty,
      unitPriceCents,
      grossCents,
      lineDiscountCents,
      afterLineDiscountCents,
      taxRate: Math.max(0, Number(item.taxRate) || 0),
      allocatedOrderDiscountCents: 0,
    };
  });

  const grossSubtotalCents = working.reduce((s, l) => s + l.grossCents, 0);
  const lineDiscountTotalCents = working.reduce((s, l) => s + l.lineDiscountCents, 0);
  const afterLineSubtotalCents = grossSubtotalCents - lineDiscountTotalCents;

  const requestedOrderDiscount = Math.max(0, toCents(orderDiscountAmount));
  const orderDiscountCents = Math.min(requestedOrderDiscount, afterLineSubtotalCents);

  if (orderDiscountCents > 0 && afterLineSubtotalCents > 0) {
    let allocated = 0;
    let largestIdx = 0;
    let largestAmount = -1;

    for (let i = 0; i < working.length; i++) {
      const line = working[i]!;
      const share = Math.floor(
        (orderDiscountCents * line.afterLineDiscountCents) / afterLineSubtotalCents,
      );
      line.allocatedOrderDiscountCents = Math.min(share, line.afterLineDiscountCents);
      allocated += line.allocatedOrderDiscountCents;

      if (line.afterLineDiscountCents > largestAmount) {
        largestAmount = line.afterLineDiscountCents;
        largestIdx = i;
      }
    }

    let remainder = orderDiscountCents - allocated;
    if (remainder !== 0) {
      // Distribute remainder safely without making any line negative
      const target = working[largestIdx]!;
      const maxExtra = target.afterLineDiscountCents - target.allocatedOrderDiscountCents;
      if (remainder > 0 && maxExtra >= remainder) {
        target.allocatedOrderDiscountCents += remainder;
        remainder = 0;
      } else {
        for (let i = 0; i < working.length && remainder > 0; i++) {
          const line = working[i]!;
          const room = line.afterLineDiscountCents - line.allocatedOrderDiscountCents;
          const add = Math.min(room, remainder);
          line.allocatedOrderDiscountCents += add;
          remainder -= add;
        }
      }
    }
  }

  const lines: CalculatedSaleLine[] = working.map((l) => {
    const totalDiscountCents = l.lineDiscountCents + l.allocatedOrderDiscountCents;
    const lineTotalCents = l.grossCents - totalDiscountCents;
    const taxBaseCents =
      l.taxRate > 0
        ? Math.round(lineTotalCents / (1 + l.taxRate / 100))
        : lineTotalCents;
    const taxAmountCents = lineTotalCents - taxBaseCents;

    return {
      variantId: l.variantId,
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents,
      grossCents: l.grossCents,
      lineDiscountCents: l.lineDiscountCents,
      allocatedOrderDiscountCents: l.allocatedOrderDiscountCents,
      totalDiscountCents,
      lineTotalCents,
      taxRate: l.taxRate,
      taxBaseCents,
      taxAmountCents,
    };
  });

  const totalDiscountCents = lineDiscountTotalCents + orderDiscountCents;
  const totalCents = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  const taxBaseCents = lines.reduce((s, l) => s + l.taxBaseCents, 0);
  const taxAmountCents = lines.reduce((s, l) => s + l.taxAmountCents, 0);
  const effectiveDiscountPct =
    grossSubtotalCents > 0
      ? round2((totalDiscountCents / grossSubtotalCents) * 100)
      : 0;

  return {
    lines,
    grossSubtotalCents,
    lineDiscountTotalCents,
    orderDiscountCents,
    totalDiscountCents,
    taxBaseCents,
    taxAmountCents,
    totalCents,
    effectiveDiscountPct,
  };
}

/**
 * Calculates Weighted Average Cost on inbound stock receipt.
 * If current stock <= 0, resets average cost to the incoming unit cost.
 */
export function calculateWeightedAverageCost(
  currentQty: number,
  currentAvgCost: number,
  incomingQty: number,
  incomingUnitCost: number,
): number {
  const safeCurrentCost = Math.max(0, Number(currentAvgCost) || 0);
  const safeIncomingCost = Math.max(0, Number(incomingUnitCost) || 0);
  if (incomingQty <= 0) return round4(safeCurrentCost);
  if (currentQty <= 0) return round4(safeIncomingCost);
  const totalQty = currentQty + incomingQty;
  const totalValue = currentQty * safeCurrentCost + incomingQty * safeIncomingCost;
  return round4(totalValue / totalQty);
}

export function formatCurrency(
  amount: number | string,
  currencyCode = 'COP',
  currencySymbol?: string,
): string {
  const num = typeof amount === 'string' ? Number(amount) : amount;
  const safe = Number.isFinite(num) ? num : 0;
  const isZeroDecimal = currencyCode.toUpperCase() === 'COP';

  try {
    const formatted = new Intl.NumberFormat(
      currencyCode.toUpperCase() === 'USD' ? 'en-US' : 'es-CO',
      {
        minimumFractionDigits: isZeroDecimal ? 0 : 2,
        maximumFractionDigits: isZeroDecimal ? 0 : 2,
      },
    ).format(safe);
    const symbol = currencySymbol ?? '$';
    const prefix = safe < 0 ? '-' : '';
    const absFormatted = formatted.replace('-', '');
    return `${prefix}${symbol}${absFormatted}`;
  } catch {
    return `${currencySymbol ?? '$'}${safe.toFixed(isZeroDecimal ? 0 : 2)}`;
  }
}
