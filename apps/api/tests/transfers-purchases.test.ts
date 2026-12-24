import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from '../src/db/index.js';
import { api, registerTenantHelper, resetTestDb } from './helpers.js';

describe('Purchase Orders (Weighted Average Cost) & 2-Step Stock Transfers', () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('recalculates Weighted Average Cost on partial/full purchase receipt', async () => {
    const t = await registerTenantHelper({
      companyName: 'Supply Chain Test',
      slug: 'supply-chain-test',
      adminEmail: 'admin@supply.test',
    });

    const supRes = await api()
      .post('/api/purchases/suppliers')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ name: 'Proveedor Norte' });
    const supplierId = supRes.body.supplier.id as string;

    const prodRes = await api()
      .post('/api/catalog/products')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        name: 'Termo Test',
        hasVariants: false,
        variants: [{ sku: 'TER-01', basePrice: 200, defaultCost: 100 }],
      });
    const variantId = prodRes.body.product.variants[0].id as string;

    // Seed 10 units at cost 100
    await api()
      .post('/api/inventory/adjustments')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        branchId: t.branch.id,
        variantId,
        type: 'ADJUSTMENT_IN',
        quantity: 10,
        unitCost: 100,
        reason: 'Saldo inicial',
      });

    // PO for 10 units at cost 140
    const poRes = await api()
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        supplierId,
        branchId: t.branch.id,
        orderImmediately: true,
        items: [{ variantId, orderedQty: 10, unitCost: 140 }],
      });
    expect(poRes.status).toBe(201);
    const poId = poRes.body.order.id as string;

    // Partial receipt: 5 units at 140 => (10*100 + 5*140)/15 = 113.3333
    const rec1 = await api()
      .post(`/api/purchases/orders/${poId}/receive`)
      .set('Authorization', `Bearer ${t.token}`)
      .send({ items: [{ variantId, receivedQty: 5, unitCost: 140 }] });
    expect(rec1.status).toBe(200);
    expect(rec1.body.order.status).toBe('PARTIALLY_RECEIVED');

    let inv = await api()
      .get(`/api/inventory?branchId=${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(inv.body.items[0].quantity).toBe(15);
    expect(inv.body.items[0].averageCost).toBeCloseTo(113.3333, 3);

    // Remaining receipt: 5 units at 140 => (15*113.3333 + 5*140)/20 = 120
    const rec2 = await api()
      .post(`/api/purchases/orders/${poId}/receive`)
      .set('Authorization', `Bearer ${t.token}`)
      .send({ items: [{ variantId, receivedQty: 5, unitCost: 140 }] });
    expect(rec2.status).toBe(200);
    expect(rec2.body.order.status).toBe('RECEIVED');

    inv = await api()
      .get(`/api/inventory?branchId=${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(inv.body.items[0].quantity).toBe(20);
    expect(inv.body.items[0].averageCost).toBeCloseTo(120, 2);
  });

  it('handles 2-step transfer with IN_TRANSIT, discrepancies (TRANSFER_LOSS), and cancel reversal', async () => {
    const t = await registerTenantHelper({
      companyName: 'Transfer Test Co',
      slug: 'transfer-test-co',
      adminEmail: 'admin@transfer.test',
    });

    const b2Res = await api()
      .post('/api/branches')
      .set('Authorization', `Bearer ${t.token}`)
      .send({ code: 'SUC-02', name: 'Sucursal Destino' });
    const branch2Id = b2Res.body.branch.id as string;

    const prodRes = await api()
      .post('/api/catalog/products')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        name: 'Camisa Polo',
        hasVariants: false,
        variants: [{ sku: 'POLO-M', basePrice: 80, defaultCost: 40 }],
      });
    const variantId = prodRes.body.product.variants[0].id as string;

    await api()
      .post('/api/inventory/adjustments')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        branchId: t.branch.id,
        variantId,
        type: 'ADJUSTMENT_IN',
        quantity: 20,
        unitCost: 40,
        reason: 'Stock inicial origen',
      });

    // Transfer 1: send 10, receive 8, damaged 2 -> RECEIVED_WITH_DISCREPANCY
    const trf1 = await api()
      .post('/api/transfers')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        fromBranchId: t.branch.id,
        toBranchId: branch2Id,
        items: [{ variantId, sentQty: 10 }],
      });
    expect(trf1.status).toBe(201);
    const trf1Id = trf1.body.transfer.id as string;

    const disp1 = await api()
      .post(`/api/transfers/${trf1Id}/dispatch`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(disp1.status).toBe(200);
    expect(disp1.body.transfer.status).toBe('IN_TRANSIT');

    // Origin reduced immediately (20 -> 10), Destination still 0
    let invOrig = await api()
      .get(`/api/inventory?branchId=${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`);
    let invDest = await api()
      .get(`/api/inventory?branchId=${branch2Id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(invOrig.body.items[0].quantity).toBe(10);
    expect(invDest.body.items[0].quantity).toBe(0);

    const rec1 = await api()
      .post(`/api/transfers/${trf1Id}/receive`)
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        items: [
          {
            variantId,
            receivedQty: 8,
            damagedQty: 2,
            discrepancyNote: '2 cajas húmedas',
          },
        ],
      });
    expect(rec1.status).toBe(200);
    expect(rec1.body.transfer.status).toBe('RECEIVED_WITH_DISCREPANCY');

    invDest = await api()
      .get(`/api/inventory?branchId=${branch2Id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(invDest.body.items[0].quantity).toBe(8);

    const movsDest = await api()
      .get(`/api/inventory/movements?branchId=${branch2Id}&type=TRANSFER_LOSS`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(movsDest.body.movements).toHaveLength(1);

    // Transfer 2: dispatch 5, then CANCEL IN_TRANSIT -> restores back to origin (10 -> 5 -> 10)
    const trf2 = await api()
      .post('/api/transfers')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        fromBranchId: t.branch.id,
        toBranchId: branch2Id,
        items: [{ variantId, sentQty: 5 }],
      });
    const trf2Id = trf2.body.transfer.id as string;
    await api()
      .post(`/api/transfers/${trf2Id}/dispatch`)
      .set('Authorization', `Bearer ${t.token}`);

    invOrig = await api()
      .get(`/api/inventory?branchId=${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(invOrig.body.items[0].quantity).toBe(5);

    const cancelRes = await api()
      .post(`/api/transfers/${trf2Id}/cancel`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.transfer.status).toBe('CANCELLED');

    invOrig = await api()
      .get(`/api/inventory?branchId=${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(invOrig.body.items[0].quantity).toBe(10);
  });
});
