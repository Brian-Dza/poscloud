import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from '../src/db/index.js';
import { api, registerTenantHelper, resetTestDb } from './helpers.js';

describe('POS Sales, Cash Sessions, Supervisor PIN & Returns', () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('runs the full POS lifecycle: shift lock, mixed payment, IVA included, stock block/override, idempotency, PIN, partial return (restock/damaged), void & Corte Z', async () => {
    const t = await registerTenantHelper({
      companyName: 'POS Test Store',
      slug: 'pos-test-store',
      adminEmail: 'admin@postest.local',
      supervisorPin: '9999',
    });

    // Create Branch Manager with PIN 1234 and Cashier without PIN
    const mgrRes = await api()
      .post('/api/users')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        name: 'Gerente Ana',
        email: 'gerente@postest.local',
        password: 'Password123!',
        role: 'BRANCH_MANAGER',
        branchIds: [t.branch.id],
        supervisorPin: '1234',
      });
    expect(mgrRes.status).toBe(201);

    const cashRes = await api()
      .post('/api/users')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        name: 'Cajero Luis',
        email: 'cajero@postest.local',
        password: 'Password123!',
        role: 'CASHIER',
        branchIds: [t.branch.id],
      });
    expect(cashRes.status).toBe(201);

    const cashierLogin = await api()
      .post('/api/auth/login')
      .send({ email: 'cajero@postest.local', password: 'Password123!' });
    const cashierToken = cashierLogin.body.accessToken as string;

    // Fetch register
    const regsRes = await api()
      .get('/api/cash/registers')
      .set('Authorization', `Bearer ${t.token}`);
    const registerId = regsRes.body.registers[0].id as string;

    // Open session with 10000
    const openRes = await api()
      .post('/api/cash/sessions/open')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ branchId: t.branch.id, registerId, openingAmount: 10000 });
    expect(openRes.status).toBe(201);
    const sessionId = openRes.body.session.id as string;

    // Duplicate open session on same register is rejected (409)
    const dupOpen = await api()
      .post('/api/cash/sessions/open')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ branchId: t.branch.id, registerId, openingAmount: 5000 });
    expect(dupOpen.status).toBe(409);

    // Create product priced at 11900 (IVA 19% included -> base 10000, tax 1900)
    const prodRes = await api()
      .post('/api/catalog/products')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        name: 'Audífono Demo',
        hasVariants: false,
        variants: [{ sku: 'AUD-1', barcode: '1234567890', basePrice: 11900, defaultCost: 6000 }],
      });
    const variantId = prodRes.body.product.variants[0].id as string;

    // Add initial stock = 3 units
    await api()
      .post('/api/inventory/adjustments')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        branchId: t.branch.id,
        variantId,
        type: 'ADJUSTMENT_IN',
        quantity: 3,
        unitCost: 6000,
        reason: 'Stock inicial prueba',
      });

    // Attempt sale exceeding stock (qty 5 > 3) -> 409 INSUFFICIENT_STOCK
    const noStock = await api()
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', 'idem-nostock-0001')
      .send({
        branchId: t.branch.id,
        sessionId,
        items: [{ variantId, quantity: 5 }],
        payments: [{ method: 'CASH', amount: 60000 }],
      });
    expect(noStock.status).toBe(409);
    expect(noStock.body.error.code).toBe('INSUFFICIENT_STOCK');

    // Sale of 2 units with mixed payment (total 23800: 15000 CASH tendered? wait 10000 CARD + 20000 CASH => change 6200, net cash = 13800)
    const saleRes = await api()
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', 'idem-sale-0001')
      .send({
        branchId: t.branch.id,
        sessionId,
        items: [{ variantId, quantity: 2 }],
        payments: [
          { method: 'CARD', amount: 10000 },
          { method: 'CASH', amount: 20000 },
        ],
      });
    expect(saleRes.status).toBe(201);
    const sale = saleRes.body.sale;
    expect(sale.totalAmount).toBe(23800);
    expect(sale.taxBase).toBe(20000);
    expect(sale.taxAmount).toBe(3800);
    expect(sale.changeAmount).toBe(6200);
    const saleItemId = sale.items[0].id as string;

    // Replay with SAME Idempotency-Key returns 200 and does NOT decrement stock again
    const replayRes = await api()
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', 'idem-sale-0001')
      .send({
        branchId: t.branch.id,
        sessionId,
        items: [{ variantId, quantity: 2 }],
        payments: [{ method: 'CASH', amount: 23800 }],
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.idempotentReplay).toBe(true);
    expect(replayRes.body.sale.id).toBe(sale.id);

    // Check remaining stock is 1 (3 - 2)
    let invRes = await api()
      .get(`/api/inventory?branchId=${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(invRes.body.items[0].quantity).toBe(1);

    // Discount > 5% without PIN rejected for cashier
    const noPinSale = await api()
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', 'idem-disc-nopin-1')
      .send({
        branchId: t.branch.id,
        sessionId,
        orderDiscountAmount: 2000, // ~16.8%
        items: [{ variantId, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 9900 }],
      });
    expect(noPinSale.status).toBe(403);
    expect(noPinSale.body.error.code).toBe('SUPERVISOR_PIN_REQUIRED');

    // Wrong PIN rejected
    const wrongPinSale = await api()
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', 'idem-disc-badpin-1')
      .send({
        branchId: t.branch.id,
        sessionId,
        orderDiscountAmount: 2000,
        supervisorPin: '0000',
        items: [{ variantId, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 9900 }],
      });
    expect(wrongPinSale.status).toBe(403);
    expect(wrongPinSale.body.error.code).toBe('INVALID_SUPERVISOR_PIN');

    // Valid manager PIN approves discount and records authorizedByUserId
    const okPinSale = await api()
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', 'idem-disc-okpin-1')
      .send({
        branchId: t.branch.id,
        sessionId,
        orderDiscountAmount: 2000,
        supervisorPin: '1234',
        items: [{ variantId, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 9900 }],
      });
    expect(okPinSale.status).toBe(201);
    expect(okPinSale.body.sale.authorizedByUserId).toBe(mgrRes.body.user.id);
    expect(okPinSale.body.sale.totalAmount).toBe(9900);

    // Enable allowNegativeStock on branch -> selling when qty is 0 succeeds
    await api()
      .patch(`/api/branches/${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`)
      .send({ allowNegativeStock: true });

    const negSale = await api()
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', 'idem-neg-stock-01')
      .send({
        branchId: t.branch.id,
        sessionId,
        items: [{ variantId, quantity: 1 }],
        payments: [{ method: 'CARD', amount: 11900 }],
      });
    expect(negSale.status).toBe(201);

    // Stock should now be -1
    invRes = await api()
      .get(`/api/inventory?branchId=${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(invRes.body.items[0].quantity).toBe(-1);

    // Partial return of first sale (1 RESTOCK + 1 DAMAGED) requires PIN for cashier
    const retNoPin = await api()
      .post(`/api/sales/${sale.id}/returns`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', 'idem-ret-nopin-01')
      .send({
        reason: 'Defecto parcial',
        refundMethod: 'CASH',
        items: [
          { saleItemId, quantity: 1, disposition: 'RESTOCK' },
          { saleItemId, quantity: 1, disposition: 'DAMAGED' },
        ],
      });
    expect(retNoPin.status).toBe(403);

    const retOk = await api()
      .post(`/api/sales/${sale.id}/returns`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .set('Idempotency-Key', 'idem-ret-ok-0001')
      .send({
        reason: '1 bueno y 1 dañado',
        refundMethod: 'CASH',
        supervisorPin: '1234',
        sessionId,
        items: [
          { saleItemId, quantity: 1, disposition: 'RESTOCK' },
          { saleItemId, quantity: 1, disposition: 'DAMAGED' },
        ],
      });
    expect(retOk.status).toBe(201);
    expect(retOk.body.sale.status).toBe('RETURNED');

    // Only the RESTOCK unit returned to sellable stock (-1 + 1 = 0)
    invRes = await api()
      .get(`/api/inventory?branchId=${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(invRes.body.items[0].quantity).toBe(0);

    // Void the negative-stock sale with PIN -> restores +1 stock
    const voidRes = await api()
      .post(`/api/sales/${negSale.body.sale.id}/void`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ reason: 'Cobro duplicado', supervisorPin: '1234', sessionId });
    expect(voidRes.status).toBe(200);
    expect(voidRes.body.sale.status).toBe('VOIDED');

    invRes = await api()
      .get(`/api/inventory?branchId=${t.branch.id}`)
      .set('Authorization', `Bearer ${t.token}`);
    expect(invRes.body.items[0].quantity).toBe(1);

    // Cash In 5000, Cash Out 2000, then Close Shift (Corte Z)
    await api()
      .post(`/api/cash/sessions/${sessionId}/movements`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ type: 'CASH_IN', amount: 5000, reason: 'Base extra' });
    await api()
      .post(`/api/cash/sessions/${sessionId}/movements`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ type: 'CASH_OUT', amount: 2000, reason: 'Pago mensajero' });

    // Expected cash = 10000 (opening) + 13800 (sale 1 net cash) + 9900 (sale 2 cash) - 23800 (cash refund) + 5000 - 2000 = 12900
    const closeRes = await api()
      .post(`/api/cash/sessions/${sessionId}/close`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ countedCash: 12800, closingNotes: 'Faltan 100 pesos' });
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.session.status).toBe('CLOSED');
    expect(closeRes.body.session.expectedCash).toBe(12900);
    expect(closeRes.body.session.countedCash).toBe(12800);
    expect(closeRes.body.session.difference).toBe(-100);
  });
});
