import bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { db } from '../src/db/index.js';
import { users } from '../src/db/schema.js';

export const api = () => request(app);

export async function resetTestDb() {
  if (!env.databaseUrl.includes('poscloud_test')) {
    throw new Error(
      `REFUSING TO TRUNCATE non-test database: ${env.databaseUrl}`,
    );
  }
  await db.execute(
    sql`TRUNCATE TABLE
      audit_logs,
      sale_return_items,
      sale_returns,
      sale_payments,
      sale_items,
      sales,
      cash_movements,
      cash_sessions,
      cash_registers,
      purchase_order_items,
      purchase_orders,
      suppliers,
      stock_transfer_items,
      stock_transfers,
      inventory_movements,
      branch_inventory,
      product_variants,
      products,
      categories,
      customers,
      user_branches,
      branches,
      refresh_tokens,
      users,
      tenants
    CASCADE`,
  );
}

export async function createSuperAdmin(
  email = 'superadmin@test.local',
  password = 'Password123!',
) {
  const passwordHash = await bcrypt.hash(password, 8);
  await db.insert(users).values({
    tenantId: null,
    isSuperAdmin: true,
    role: 'SUPER_ADMIN',
    name: 'Test Super Admin',
    email,
    passwordHash,
    isActive: true,
  });

  const res = await api().post('/api/auth/login').send({ email, password });
  if (res.status !== 200) {
    throw new Error(`Super admin login failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { token: res.body.accessToken as string, user: res.body.user };
}

export async function registerTenantHelper(opts: {
  companyName: string;
  slug: string;
  adminEmail: string;
  password?: string;
  currencyCode?: string;
  defaultTaxRate?: number;
  supervisorPin?: string;
}) {
  const res = await api()
    .post('/api/auth/register-tenant')
    .send({
      companyName: opts.companyName,
      slug: opts.slug,
      currencyCode: opts.currencyCode ?? 'COP',
      currencySymbol: '$',
      defaultTaxRate: opts.defaultTaxRate ?? 19,
      branchName: `${opts.companyName} Sede 1`,
      adminName: `Admin ${opts.slug}`,
      adminEmail: opts.adminEmail,
      password: opts.password ?? 'Password123!',
      supervisorPin: opts.supervisorPin ?? '9999',
    });
  if (res.status !== 201) {
    throw new Error(`Register tenant failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return {
    token: res.body.accessToken as string,
    tenant: res.body.tenant,
    branch: res.body.branches[0],
    user: res.body.user,
  };
}
