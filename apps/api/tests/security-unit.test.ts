import {
  listInventoryMovementsQuerySchema,
  listSalesQuerySchema,
  reportsDateRangeQuerySchema,
  strongPasswordSchema,
} from '@poscloud/shared';
import express from 'express';
import jwt from 'jsonwebtoken';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { requireAuth, signAccessToken } from '../src/middleware/auth.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { escapeCsvCell, isUuid, toCsv } from '../src/utils/http.js';

const apiRoot = resolve(import.meta.dirname, '..');

describe('Security Controls — Unit & Middleware Verification', () => {
  it('neutralizes CSV Formula Injection (CWE-1236) while preserving valid numbers', () => {
    expect(escapeCsvCell('=CMD|\' /C calc\'!A0')).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCsvCell('+2+3')).toBe("'+2+3");
    expect(escapeCsvCell('-1+1')).toBe("'-1+1");
    expect(escapeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell(' =HYPERLINK("https://evil.test")')).toBe(
      `"' =HYPERLINK(""https://evil.test"")"`,
    );
    expect(escapeCsvCell('\t=1+1')).toBe("'\t=1+1");
    // Pure numbers & standard text remain clean
    expect(escapeCsvCell(-125.5)).toBe('-125.5');
    expect(escapeCsvCell('-42.00')).toBe('-42.00');
    expect(escapeCsvCell('Camiseta Básica')).toBe('Camiseta Básica');

    const csv = toCsv(['Producto', 'Precio'], [['=1+1', '100.00']]);
    expect(csv).toContain("'=1+1,100.00");
  });

  it('enforces strong password policy and strict query parameter validation', () => {
    expect(strongPasswordSchema.safeParse('123456').success).toBe(false);
    expect(strongPasswordSchema.safeParse('password123').success).toBe(false);
    expect(strongPasswordSchema.safeParse('Password123').success).toBe(false);
    expect(strongPasswordSchema.safeParse('Pass1!').success).toBe(false);
    expect(strongPasswordSchema.safeParse('Password123!').success).toBe(true);

    expect(
      listSalesQuerySchema.safeParse({ from: 'not-a-date' }).success,
    ).toBe(false);
    expect(
      listSalesQuerySchema.safeParse({ limit: 'NaN' }).success,
    ).toBe(false);
    expect(
      listSalesQuerySchema.safeParse({ status: 'HACKED' }).success,
    ).toBe(false);
    expect(
      listSalesQuerySchema.safeParse({
        from: '2026-01-01',
        to: '2026-01-31',
        status: 'COMPLETED',
        limit: '50',
      }).success,
    ).toBe(true);

    expect(
      listInventoryMovementsQuerySchema.safeParse({ type: 'INVALID_TYPE' })
        .success,
    ).toBe(false);
    expect(
      reportsDateRangeQuerySchema.safeParse({ branchId: 'not-a-uuid' }).success,
    ).toBe(false);
  });

  it('fails fast on startup in NODE_ENV=production when secrets, DB password, or CORS are insecure', () => {
    const runEnvImport = (extraEnv: Record<string, string>) =>
      spawnSync(
        process.execPath,
        ['./dist/config/env.js'],
        {
          cwd: apiRoot,
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            NODE_ENV: 'production',
            ...extraEnv,
          },
          encoding: 'utf-8',
        },
      );

    // 1. Default/weak JWT_SECRET rejected
    const weakJwt = runEnvImport({
      DATABASE_URL: 'postgresql://produser:Str0ngDbP@ssw0rd!@db.internal:5432/poscloud',
      JWT_SECRET: 'poscloud-dev-access-secret-key-change-me-12345',
      CORS_ORIGIN: 'https://app.poscloud.example',
    });
    expect(weakJwt.status).not.toBe(0);
    expect(weakJwt.stderr).toContain('[SECURITY]');

    // 2. Wildcard CORS_ORIGIN rejected
    const wildcardCors = runEnvImport({
      DATABASE_URL: 'postgresql://produser:Str0ngDbP@ssw0rd!@db.internal:5432/poscloud',
      JWT_SECRET: 'a9f8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6',
      CORS_ORIGIN: '*',
    });
    expect(wildcardCors.status).not.toBe(0);
    expect(wildcardCors.stderr).toContain('[SECURITY]');

    // 3. Default dev DB password rejected
    const devDb = runEnvImport({
      DATABASE_URL: 'postgresql://poscloud:poscloud_dev@db.internal:5432/poscloud',
      JWT_SECRET: 'a9f8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6',
      CORS_ORIGIN: 'https://app.poscloud.example',
    });
    expect(devDb.status).not.toBe(0);
    expect(devDb.stderr).toContain('[SECURITY]');

    // 4. Valid production configuration succeeds
    const validProd = runEnvImport({
      DATABASE_URL: 'postgresql://produser:Str0ngDbP@ssw0rd!@db.internal:5432/poscloud',
      JWT_SECRET: 'a9f8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6',
      CORS_ORIGIN: 'https://app.poscloud.example',
    });
    expect(validProd.status).toBe(0);
  });

  it('refuses to execute demo seed script in NODE_ENV=production', () => {
    const res = spawnSync(process.execPath, ['./dist/db/seed.js'], {
      cwd: apiRoot,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://produser:Str0ngDbP@ssw0rd!@db.internal:5432/poscloud',
        JWT_SECRET: 'a9f8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6',
        CORS_ORIGIN: 'https://app.poscloud.example',
      },
      encoding: 'utf-8',
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('Refusing to execute demo seed');
  });

  it('hardens JWT verification against alg:none, wrong issuer/audience, and non-UUID sub', async () => {
    const testApp = express();
    testApp.get('/protected', requireAuth, (_req, res) => res.json({ ok: true }));
    testApp.use(errorHandler);

    // 1. Forged wrong-issuer token
    const badIss = jwt.sign(
      { sub: '11111111-1111-4111-8111-111111111111', tenantId: null, role: 'SUPER_ADMIN', isSuperAdmin: true },
      env.jwtSecret,
      { algorithm: 'HS256', issuer: 'attacker', audience: 'poscloud-web' },
    );
    const r1 = await request(testApp)
      .get('/protected')
      .set('Authorization', `Bearer ${badIss}`);
    expect(r1.status).toBe(401);

    // 2. Non-UUID subject claim rejected before hitting DB
    const badSub = signAccessToken({
      sub: 'not-a-uuid',
      tenantId: null,
      role: 'SUPER_ADMIN',
      isSuperAdmin: true,
    });
    const r2 = await request(testApp)
      .get('/protected')
      .set('Authorization', `Bearer ${badSub}`);
    expect(r2.status).toBe(401);

    // 3. Unsigned alg:none token rejected
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: '11111111-1111-4111-8111-111111111111',
        iss: 'poscloud-api',
        aud: 'poscloud-web',
        isSuperAdmin: true,
      }),
    ).toString('base64url');
    const r3 = await request(testApp)
      .get('/protected')
      .set('Authorization', `Bearer ${header}.${payload}.`);
    expect(r3.status).toBe(401);

    expect(isUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isUuid('not-a-uuid')).toBe(false);
  });

  it('sets strict security headers, blocks unauthorized CORS/CSRF origins, sanitizes PG errors, and enforces rate limits', async () => {
    const rateLimitedApp = createApp({ enableRateLimit: true });

    // Security headers on health endpoint
    const health = await request(rateLimitedApp).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers['x-powered-by']).toBeUndefined();
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['content-security-policy']).toContain("default-src 'none'");
    expect(health.headers['cache-control']).toBe('no-store');
    expect(health.headers['referrer-policy']).toBe('no-referrer');

    // Unauthorized CORS origin denied
    const badCors = await request(rateLimitedApp)
      .get('/api/health')
      .set('Origin', 'https://evil-attacker.example');
    expect(badCors.status).toBe(403);
    expect(badCors.body.error.code).toBe('CORS_ORIGIN_DENIED');

    // Cookie-auth endpoint blocks cross-origin Referer even without Origin header
    const badRef = await request(rateLimitedApp)
      .post('/api/auth/logout')
      .set('Referer', 'https://evil-attacker.example/phish')
      .send({});
    expect(badRef.status).toBe(403);
    expect(badRef.body.error.code).toBe('CSRF_ORIGIN_DENIED');

    // Rate limiting on /api/auth/login triggers 429 on 11th request (using invalid body so no DB needed)
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const res = await request(rateLimitedApp)
        .post('/api/auth/login')
        .send({ email: 'not-an-email', password: '' });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);

    // Error handler never leaks raw PostgreSQL constraint/detail metadata
    const errApp = express();
    errApp.get('/pg-dup', () => {
      throw {
        code: '23505',
        constraint: 'users_tenant_email_uidx',
        detail: 'Key (tenant_id, email)=(abc, secret@corp.com) already exists.',
      };
    });
    errApp.get('/pg-fk', () => {
      throw {
        code: '23503',
        constraint: 'products_category_id_fkey',
        detail: 'Key (category_id)=(secret-uuid) is not present in table "categories".',
      };
    });
    errApp.use(errorHandler);

    const dupRes = await request(errApp).get('/pg-dup');
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.details).toBeUndefined();
    expect(JSON.stringify(dupRes.body)).not.toContain('users_tenant_email_uidx');
    expect(JSON.stringify(dupRes.body)).not.toContain('secret@corp.com');

    const fkRes = await request(errApp).get('/pg-fk');
    expect(fkRes.status).toBe(400);
    expect(fkRes.body.error.details).toBeUndefined();
    expect(JSON.stringify(fkRes.body)).not.toContain('products_category_id_fkey');
  });

  it('serves built SPA on same origin with strict SPA CSP while keeping API locked to default-src none', async () => {
    const unifiedApp = createApp({ enableRateLimit: false, serveWeb: true });

    const apiHealth = await request(unifiedApp).get('/api/health');
    expect(apiHealth.status).toBe(200);
    expect(apiHealth.headers['content-security-policy']).toContain("default-src 'none'");

    const spaPage = await request(unifiedApp).get('/login');
    expect(spaPage.status).toBe(200);
    expect(spaPage.headers['content-type']).toContain('text/html');
    expect(spaPage.headers['cache-control']).toBe('no-cache');
    expect(spaPage.headers['content-security-policy']).toContain("default-src 'self'");
    expect(spaPage.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(spaPage.headers['content-security-policy']).toContain("object-src 'none'");
    expect(spaPage.text).toContain('<div id="root"></div>');
  });
});
