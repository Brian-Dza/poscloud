import { describe, expect, it } from 'vitest';
import {
  calculateSaleTotals,
  calculateWeightedAverageCost,
  formatCurrency,
} from '../src/money.js';

describe('calculateSaleTotals (IVA incluido)', () => {
  it('computes 19% inclusive tax accurately for a single item', () => {
    const res = calculateSaleTotals([
      { variantId: 'v1', quantity: 1, unitPrice: 11900, taxRate: 19 },
    ]);
    expect(res.totalCents).toBe(1190000);
    expect(res.taxBaseCents).toBe(1000000);
    expect(res.taxAmountCents).toBe(190000);
    expect(res.effectiveDiscountPct).toBe(0);
  });

  it('handles 0% exempt products mixed with 19% taxed products', () => {
    const res = calculateSaleTotals([
      { variantId: 'v1', quantity: 2, unitPrice: 119, taxRate: 19 },
      { variantId: 'v2', quantity: 1, unitPrice: 50, taxRate: 0 },
    ]);
    expect(res.grossSubtotalCents).toBe(28800);
    expect(res.totalCents).toBe(28800);
    expect(res.taxBaseCents).toBe(25000);
    expect(res.taxAmountCents).toBe(3800);
  });

  it('prorates order-level discounts with exact cent sum invariance', () => {
    const res = calculateSaleTotals(
      [
        { variantId: 'v1', quantity: 1, unitPrice: 10, taxRate: 19, discountAmount: 0 },
        { variantId: 'v2', quantity: 1, unitPrice: 10, taxRate: 19, discountAmount: 0 },
        { variantId: 'v3', quantity: 1, unitPrice: 10, taxRate: 19, discountAmount: 0 },
      ],
      10,
    );
    expect(res.grossSubtotalCents).toBe(3000);
    expect(res.orderDiscountCents).toBe(1000);
    expect(res.totalCents).toBe(2000);
    expect(res.lines.reduce((s, l) => s + l.lineTotalCents, 0)).toBe(2000);
    expect(res.lines.reduce((s, l) => s + l.taxBaseCents + l.taxAmountCents, 0)).toBe(2000);
    expect(res.effectiveDiscountPct).toBe(33.33);
  });

  it('clamps excessive line and order discounts cleanly to zero total', () => {
    const res = calculateSaleTotals(
      [{ variantId: 'v1', quantity: 1, unitPrice: 100, taxRate: 16, discountAmount: 500 }],
      50,
    );
    expect(res.totalCents).toBe(0);
    expect(res.taxBaseCents).toBe(0);
    expect(res.taxAmountCents).toBe(0);
    expect(res.effectiveDiscountPct).toBe(100);
  });
});

describe('calculateWeightedAverageCost', () => {
  it('computes weighted average when existing stock is positive', () => {
    // (10 * 100 + 10 * 140) / 20 = 120
    expect(calculateWeightedAverageCost(10, 100, 10, 140)).toBe(120);
    // (5 * 10 + 3 * 15) / 8 = 11.875
    expect(calculateWeightedAverageCost(5, 10, 3, 15)).toBe(11.875);
  });

  it('resets average cost to incoming unit cost when current stock is zero or negative', () => {
    expect(calculateWeightedAverageCost(0, 80, 10, 125.5)).toBe(125.5);
    expect(calculateWeightedAverageCost(-3, 80, 10, 125.5)).toBe(125.5);
  });

  it('keeps existing cost when incoming qty is zero', () => {
    expect(calculateWeightedAverageCost(5, 99.1234, 0, 200)).toBe(99.1234);
  });
});

describe('formatCurrency', () => {
  it('formats COP and USD cleanly', () => {
    expect(formatCurrency(15000, 'COP', '$')).toContain('15');
    expect(formatCurrency(19.5, 'USD', '$')).toBe('$19.50');
  });
});
