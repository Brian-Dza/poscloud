import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from '../src/db/index.js';
import {
  api,
  createSuperAdmin,
  registerTenantHelper,
  resetTestDb,
} from './helpers.js';

describe('Multi-tenant isolation, Super Admin & quotas', () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('registers tenants independently and enforces strict cross-tenant isolation', async () => {
    const tA = await registerTenantHelper({
      companyName: 'Alpha Retail',
      slug: 'alpha-retail',
      adminEmail: 'admin@alpha.test',
    });
    const tB = await registerTenantHelper({
      companyName: 'Beta Retail',
      slug: 'beta-retail',
      adminEmail: 'admin@beta.test',
    });

    // Both tenants can use the EXACT SAME SKU and barcode without colliding
    const prodA = await api()
      .post('/api/catalog/products')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({
        name: 'Producto Alpha',
        hasVariants: false,
        variants: [
          {
            sku: 'SHARED-001',
            barcode: '7709999000011',
            basePrice: 11900,
            defaultCost: 5000,
          },
        ],
      });
    expect(prodA.status).toBe(201);
    const prodAId = prodA.body.product.id;

    const prodB = await api()
      .post('/api/catalog/products')
      .set('Authorization', `Bearer ${tB.token}`)
      .send({
        name: 'Producto Beta',
        hasVariants: false,
        variants: [
          {
            sku: 'SHARED-001',
            barcode: '7709999000011',
            basePrice: 25000,
            defaultCost: 10000,
          },
        ],
      });
    expect(prodB.status).toBe(201);

    // Tenant A creates customer
    const custA = await api()
      .post('/api/customers')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({ name: 'Cliente Secreto A', documentNumber: 'CC 111' });
    expect(custA.status).toBe(201);

    // Tenant B cannot see Tenant A's product or customer in listings or by ID
    const listProdB = await api()
      .get('/api/catalog/products')
      .set('Authorization', `Bearer ${tB.token}`);
    expect(listProdB.status).toBe(200);
    expect(listProdB.body.products).toHaveLength(1);
    expect(listProdB.body.products[0].name).toBe('Producto Beta');

    const getProdAByB = await api()
      .get(`/api/catalog/products/${prodAId}`)
      .set('Authorization', `Bearer ${tB.token}`);
    expect([403, 404]).toContain(getProdAByB.status);

    const getCustAByB = await api()
      .get(`/api/customers/${custA.body.customer.id}`)
      .set('Authorization', `Bearer ${tB.token}`);
    expect([403, 404]).toContain(getCustAByB.status);

    const listCustB = await api()
      .get('/api/customers')
      .set('Authorization', `Bearer ${tB.token}`);
    expect(listCustB.body.customers).toHaveLength(0);

    // Tenant B cannot adjust Tenant A's branch
    const adjCross = await api()
      .post('/api/inventory/adjustments')
      .set('Authorization', `Bearer ${tB.token}`)
      .send({
        branchId: tA.branch.id,
        variantId: prodA.body.product.variants[0].id,
        type: 'ADJUSTMENT_IN',
        quantity: 5,
        reason: 'Intento cruzado',
      });
    expect([403, 404]).toContain(adjCross.status);
  });

  it('allows Super Admin to suspend/reactivate tenants and enforce branch/user quotas', async () => {
    const sa = await createSuperAdmin();
    const tA = await registerTenantHelper({
      companyName: 'Gamma Corp',
      slug: 'gamma-corp',
      adminEmail: 'admin@gamma.test',
    });

    // Regular tenant admin cannot access Super Admin endpoints
    const forbidden = await api()
      .get('/api/admin/tenants')
      .set('Authorization', `Bearer ${tA.token}`);
    expect(forbidden.status).toBe(403);

    // Super Admin lists tenants
    const listRes = await api()
      .get('/api/admin/tenants')
      .set('Authorization', `Bearer ${sa.token}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.tenants.some((t: { id: string }) => t.id === tA.tenant.id)).toBe(true);

    // Super Admin restricts quotas to 1 branch and 1 user
    const quotaRes = await api()
      .patch(`/api/admin/tenants/${tA.tenant.id}`)
      .set('Authorization', `Bearer ${sa.token}`)
      .send({ maxBranches: 1, maxUsers: 1 });
    expect(quotaRes.status).toBe(200);

    // Creating 2nd branch hits quota
    const branch2 = await api()
      .post('/api/branches')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({ code: 'SUC-02', name: 'Sede 2' });
    expect(branch2.status).toBe(403);
    expect(branch2.body.error.code).toBe('QUOTA_EXCEEDED');

    // Creating 2nd active user hits quota
    const user2 = await api()
      .post('/api/users')
      .set('Authorization', `Bearer ${tA.token}`)
      .send({
        name: 'Cajero Extra',
        email: 'cajero@gamma.test',
        password: 'Password123!',
        role: 'CASHIER',
        branchIds: [tA.branch.id],
      });
    expect(user2.status).toBe(403);
    expect(user2.body.error.code).toBe('QUOTA_EXCEEDED');

    // Suspend tenant -> blocks tenant requests with 403 TENANT_SUSPENDED
    const suspendRes = await api()
      .patch(`/api/admin/tenants/${tA.tenant.id}`)
      .set('Authorization', `Bearer ${sa.token}`)
      .send({ status: 'SUSPENDED' });
    expect(suspendRes.status).toBe(200);

    const blocked = await api()
      .get('/api/branches')
      .set('Authorization', `Bearer ${tA.token}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('TENANT_SUSPENDED');

    // Reactivate -> works again
    await api()
      .patch(`/api/admin/tenants/${tA.tenant.id}`)
      .set('Authorization', `Bearer ${sa.token}`)
      .send({ status: 'ACTIVE' });

    const okAgain = await api()
      .get('/api/branches')
      .set('Authorization', `Bearer ${tA.token}`);
    expect(okAgain.status).toBe(200);
  });
});
