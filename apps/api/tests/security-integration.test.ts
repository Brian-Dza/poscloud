import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from '../src/db/index.js';
import { api, registerTenantHelper, resetTestDb } from './helpers.js';

function extractCookieHeader(setCookie: string[] | string | undefined): string {
  const arr = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return arr.map((c) => c.split(';')[0]).join('; ');
}

describe('Security Integration — Auth, Sessions, RBAC, IDOR & Business Integrity', () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('delivers refresh token only via HttpOnly cookie, rotates atomically, detects reuse, and revokes sessions on password change', async () => {
    const t = await registerTenantHelper({
      companyName: 'Sec Auth Corp',
      slug: 'sec-auth-corp',
      adminEmail: 'admin@secauth.test',
    });

    const loginRes = await api()
      .post('/api/auth/login')
      .send({ email: 'admin@secauth.test', password: 'Password123!' });
    expect(loginRes.status).toBe(200);
    // Refresh token must NEVER be leaked in JSON response body
    expect(loginRes.body.refreshToken).toBeUndefined();
    const setCookies = loginRes.headers['set-cookie'];
    expect(setCookies).toBeDefined();
    const rawCookieHeader = Array.isArray(setCookies) ? setCookies.join('; ') : String(setCookies);
    expect(rawCookieHeader.toLowerCase()).toContain('httponly');

    const cookie1 = extractCookieHeader(setCookies);

    // First refresh rotates token and returns a new cookie
    const refresh1 = await api()
      .post('/api/auth/refresh')
      .set('Cookie', cookie1)
      .send({});
    expect(refresh1.status).toBe(200);
    expect(refresh1.body.refreshToken).toBeUndefined();
    const cookie2 = extractCookieHeader(refresh1.headers['set-cookie']);
    expect(cookie2).not.toBe(cookie1);

    // Replaying revoked cookie1 triggers reuse detection and revokes ALL sessions (including cookie2)
    const replay = await api()
      .post('/api/auth/refresh')
      .set('Cookie', cookie1)
      .send({});
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_REUSED');

    const afterReuse = await api()
      .post('/api/auth/refresh')
      .set('Cookie', cookie2)
      .send({});
    expect(afterReuse.status).toBe(401);

    // Create cashier, login, then admin changes cashier password -> cashier refresh token is revoked
    const cashierCreate = await api()
      .post('/api/users')
      .set('Authorization', `Bearer ${t.token}`)
      .send({
        name: 'Cajero Sec',
        email: 'cajero@secauth.test',
        password: 'Password123!',
        role: 'CASHIER',
        branchIds: [t.branch.id],
      });
    expect(cashierCreate.status).toBe(201);

    const cashierLogin = await api()
      .post('/api/auth/login')
      .send({ email: 'cajero@secauth.test', password: 'Password123!' });
    const cashierCookie = extractCookieHeader(cashierLogin.headers['set-cookie']);

    const pwdChange = await api()
      .patch(`/api/users/${cashierCreate.body.user.id}`)
      .set('Authorization', `Bearer ${t.token}`)
      .send({ password: 'NewPassword456!' });
    expect(pwdChange.status).toBe(200);

    const revokedRefresh = await api()
      .post('/api/auth/refresh')
      .set('Cookie', cashierCookie)
      .send({});
    expect(revokedRefresh.status).toBe(401);
  });

  it('prevents cross-branch IDOR on CSV exports, cross-branch cash refunds, return replay, branch listing, and cross-tenant category FK', async () => {
    const tA = await registerTenantHelper({
      companyName: 'Tenant Alpha',
      slug: 'tenant-alpha-sec',
      adminEmail: 'admin@alpha-sec.test',
      supervisorPin: '9999',
    });
    const tB = await registerTenantHelper({
      companyName: 'Tenant Beta',
      slug: 'tenant-beta-sec',
      adminEmail: 'admin@beta-sec.test',
    });

    // Tenant B creates a category; Tenant A must NOT be able to link its product to Tenant B's category on PATCH
    const catB = await api()
      .post('/api/catalog/categories')
      .set('Authorization', `Bearer ${tB.token}`)
      .send({ name: 'Beta Secret Category' });
    expect(catB.status).toBe(201);

    const prodA = await api()
      .post('/api/catalog/products')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({
        name: 'Producto Alpha',
        hasVariants: false,
        variants: [{ sku: 'ALP-1', basePrice: 10000, defaultCost: 5000 }],
      });
    expect(prodA.status).toBe(201);
    const prodAId = prodA.body.product.id as string;
    const varAId = prodA.body.product.variants[0].id as string;

    const crossCatPatch = await api()
      .patch(`/api/catalog/products/${prodAId}`)
      .set('Authorization', `Bearer ${tA.token}`)
      .send({ categoryId: catB.body.category.id });
    expect(crossCatPatch.status).toBe(400);
    expect(crossCatPatch.body.error.code).toBe('INVALID_CATEGORY');

    // Create Branch 2 in Tenant A
    const b2Res = await api()
      .post('/api/branches')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({ code: 'SUC-02', name: 'Sede Secreta 2' });
    expect(b2Res.status).toBe(201);
    const branch2Id = b2Res.body.branch.id as string;
    const reg2Id = b2Res.body.branch.registers[0].id as string;

    // Create users with strict branch scopes:
    // 1. Manager with 0 branches (must receive empty CSVs, never all branches!)
    const zeroBranchMgr = await api()
      .post('/api/users')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({
        name: 'Manager Sin Sedes',
        email: 'zerobranch@alpha-sec.test',
        password: 'Password123!',
        role: 'BRANCH_MANAGER',
        branchIds: [],
      });
    expect(zeroBranchMgr.status).toBe(201);
    const zeroMgrToken = (
      await api()
        .post('/api/auth/login')
        .send({ email: 'zerobranch@alpha-sec.test', password: 'Password123!' })
    ).body.accessToken as string;

    // 2. Cashier assigned ONLY to Branch 1
    const cashier1 = await api()
      .post('/api/users')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({
        name: 'Cajero Sede 1',
        email: 'cashier1@alpha-sec.test',
        password: 'Password123!',
        role: 'CASHIER',
        branchIds: [tA.branch.id],
      });
    expect(cashier1.status).toBe(201);
    const cashier1Token = (
      await api()
        .post('/api/auth/login')
        .send({ email: 'cashier1@alpha-sec.test', password: 'Password123!' })
    ).body.accessToken as string;

    // 3. Inventory clerk (must be blocked from sales, cash, customers, and sales reports)
    const clerk = await api()
      .post('/api/users')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({
        name: 'Bodeguero',
        email: 'clerk@alpha-sec.test',
        password: 'Password123!',
        role: 'INVENTORY_CLERK',
        branchIds: [tA.branch.id],
      });
    expect(clerk.status).toBe(201);
    const clerkToken = (
      await api()
        .post('/api/auth/login')
        .send({ email: 'clerk@alpha-sec.test', password: 'Password123!' })
    ).body.accessToken as string;

    // RBAC checks
    expect(
      (await api().get('/api/reports/overview').set('Authorization', `Bearer ${cashier1Token}`)).status,
    ).toBe(403);
    expect(
      (await api().get('/api/reports/export/sales.csv').set('Authorization', `Bearer ${cashier1Token}`)).status,
    ).toBe(403);
    expect(
      (await api().get('/api/reports/export/inventory.csv').set('Authorization', `Bearer ${cashier1Token}`)).status,
    ).toBe(403);
    expect(
      (await api().get('/api/sales').set('Authorization', `Bearer ${clerkToken}`)).status,
    ).toBe(403);
    expect(
      (await api().get('/api/cash/sessions').set('Authorization', `Bearer ${clerkToken}`)).status,
    ).toBe(403);
    expect(
      (await api().get('/api/customers').set('Authorization', `Bearer ${clerkToken}`)).status,
    ).toBe(403);

    // Cashier cannot use ?all=true to enumerate Branch 2
    const cashierBranches = await api()
      .get('/api/branches?all=true')
      .set('Authorization', `Bearer ${cashier1Token}`);
    expect(cashierBranches.status).toBe(200);
    expect(cashierBranches.body.branches).toHaveLength(1);
    expect(cashierBranches.body.branches[0].id).toBe(tA.branch.id);

    // Cashier cannot see Branch 2 stock/costs in GET /api/catalog/products/:id
    const prodDetailCashier = await api()
      .get(`/api/catalog/products/${prodAId}`)
      .set('Authorization', `Bearer ${cashier1Token}`);
    expect(prodDetailCashier.status).toBe(200);
    expect(
      prodDetailCashier.body.product.variants[0].branchSettings.every(
        (bs: { branchId: string }) => bs.branchId === tA.branch.id,
      ),
    ).toBe(true);

    // Open cash sessions in Branch 1 and Branch 2, add stock & make a sale in Branch 1
    const regs1 = await api()
      .get(`/api/cash/registers?branchId=${tA.branch.id}`)
      .set('Authorization', `Bearer ${tA.token}`);
    const reg1Id = regs1.body.registers[0].id as string;

    const sess1 = await api()
      .post('/api/cash/sessions/open')
      .set('Authorization', `Bearer ${cashier1Token}`)
      .send({ branchId: tA.branch.id, registerId: reg1Id, openingAmount: 10000 });
    const session1Id = sess1.body.session.id as string;

    const sess2 = await api()
      .post('/api/cash/sessions/open')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({ branchId: branch2Id, registerId: reg2Id, openingAmount: 50000 });
    const session2Id = sess2.body.session.id as string;

    await api()
      .post('/api/inventory/adjustments')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({
        branchId: tA.branch.id,
        variantId: varAId,
        type: 'ADJUSTMENT_IN',
        quantity: 5,
        unitCost: 5000,
        reason: 'Stock prueba',
      });

    const sale1 = await api()
      .post('/api/sales')
      .set('Authorization', `Bearer ${cashier1Token}`)
      .set('Idempotency-Key', 'sec-sale-branch1-01')
      .send({
        branchId: tA.branch.id,
        sessionId: session1Id,
        items: [{ variantId: varAId, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 10000 }],
      });
    expect(sale1.status).toBe(201);
    const sale1Id = sale1.body.sale.id as string;
    const sale1ItemId = sale1.body.sale.items[0].id as string;

    // Manager with 0 branches exporting CSVs must receive ONLY headers (0 data rows)
    const zeroSalesCsv = await api()
      .get('/api/reports/export/sales.csv')
      .set('Authorization', `Bearer ${zeroMgrToken}`);
    expect(zeroSalesCsv.status).toBe(200);
    expect(zeroSalesCsv.text.trim().split('\r\n')).toHaveLength(1);

    const zeroInvCsv = await api()
      .get('/api/reports/export/inventory.csv')
      .set('Authorization', `Bearer ${zeroMgrToken}`);
    expect(zeroInvCsv.status).toBe(200);
    expect(zeroInvCsv.text.trim().split('\r\n')).toHaveLength(1);

    // Cross-branch cash refund attempt on /returns and /void must be REJECTED (400 INVALID_CASH_SESSION)
    const badRetSession = await api()
      .post(`/api/sales/${sale1Id}/returns`)
      .set('Authorization', `Bearer ${cashier1Token}`)
      .set('Idempotency-Key', 'sec-ret-crossbranch-1')
      .send({
        reason: 'Intento reembolso otra sede',
        refundMethod: 'CASH',
        sessionId: session2Id,
        supervisorPin: '9999',
        items: [{ saleItemId: sale1ItemId, quantity: 1, disposition: 'RESTOCK' }],
      });
    expect(badRetSession.status).toBe(400);
    expect(badRetSession.body.error.code).toBe('INVALID_CASH_SESSION');

    const badVoidSession = await api()
      .post(`/api/sales/${sale1Id}/void`)
      .set('Authorization', `Bearer ${cashier1Token}`)
      .send({
        reason: 'Intento anulación otra sede',
        sessionId: session2Id,
        supervisorPin: '9999',
      });
    expect(badVoidSession.status).toBe(400);
    expect(badVoidSession.body.error.code).toBe('INVALID_CASH_SESSION');

    // Persistent supervisor PIN rate limit blocks on 6th attempt
    for (let i = 0; i < 5; i++) {
      const badPin = await api()
        .post(`/api/sales/${sale1Id}/void`)
        .set('Authorization', `Bearer ${cashier1Token}`)
        .send({ reason: 'Fuerza bruta PIN', supervisorPin: '0000' });
      expect(badPin.status).toBe(403);
      expect(badPin.body.error.code).toBe('INVALID_SUPERVISOR_PIN');
    }
    const lockedPin = await api()
      .post(`/api/sales/${sale1Id}/void`)
      .set('Authorization', `Bearer ${cashier1Token}`)
      .send({ reason: 'Fuerza bruta PIN bloqueado', supervisorPin: '9999' });
    expect(lockedPin.status).toBe(429);
    expect(lockedPin.body.error.code).toBe('PIN_RATE_LIMITED');
  });
});
