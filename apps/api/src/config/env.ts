import { config } from 'dotenv';
import { resolve } from 'node:path';

config({ path: resolve(import.meta.dirname, '../../../../.env') });

const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
const nodeEnv = process.env.NODE_ENV ?? (isTest ? 'test' : 'development');
const isProd = nodeEnv === 'production';

const INSECURE_SECRET_PATTERNS = [
  'change-this',
  'change-me',
  'poscloud-dev',
  'poscloud-local-dev',
  'secret',
];

function derivePlatformOrigin(): string | undefined {
  const renderUrl = process.env.RENDER_EXTERNAL_URL?.trim();
  if (renderUrl) {
    try {
      return new URL(renderUrl).origin;
    } catch {
      return undefined;
    }
  }
  const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (railwayDomain) {
    return `https://${railwayDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`;
  }
  return undefined;
}

function parseCorsOrigins(raw: string | undefined): string[] {
  const fallbackOrigin = isProd ? (derivePlatformOrigin() ?? '') : 'http://localhost:5174';
  const value = raw && raw.trim().length > 0 ? raw : fallbackOrigin;
  const origins = value
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

  if (isProd) {
    if (origins.length === 0) {
      throw new Error(
        '[SECURITY] CORS_ORIGIN must be explicitly configured in production.',
      );
    }
    if (origins.some((o) => o === '*' || o.includes('*'))) {
      throw new Error(
        '[SECURITY] Wildcard CORS_ORIGIN ("*") is forbidden in production when credentials are enabled.',
      );
    }
  }

  return origins;
}

function resolveDatabaseUrl(): string {
  if (isTest) {
    return (
      process.env.TEST_DATABASE_URL ??
      'postgresql://poscloud:poscloud_dev@localhost:5433/poscloud_test'
    );
  }
  const url = process.env.DATABASE_URL;
  if (isProd) {
    if (!url || url.trim().length === 0) {
      throw new Error(
        '[SECURITY] DATABASE_URL must be explicitly set in production.',
      );
    }
    if (url.includes('poscloud_dev')) {
      throw new Error(
        '[SECURITY] Default development database password ("poscloud_dev") is forbidden in production.',
      );
    }
    return url;
  }
  return url ?? 'postgresql://poscloud:poscloud_dev@localhost:5433/poscloud';
}

function resolveJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (isProd) {
    if (!secret || secret.trim().length < 32) {
      throw new Error(
        '[SECURITY] JWT_SECRET must be set and at least 32 characters long in production.',
      );
    }
    const lower = secret.toLowerCase();
    if (INSECURE_SECRET_PATTERNS.some((p) => lower.includes(p))) {
      throw new Error(
        '[SECURITY] JWT_SECRET appears to be a placeholder/development value. Generate a cryptographically random secret.',
      );
    }
    return secret;
  }
  return secret ?? 'poscloud-dev-access-secret-key-change-me-12345';
}

function parseTrustProxy(raw: string | undefined): boolean | number | string {
  if (raw === undefined || raw.trim() === '') {
    return isProd ? 1 : false;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0') return false;
  if (normalized === 'true') return true;
  const asNum = Number(normalized);
  if (Number.isInteger(asNum) && asNum > 0) return asNum;
  return raw.trim();
}

function parseCookieSameSite(
  raw: string | undefined,
): 'lax' | 'strict' | 'none' {
  const v = (raw ?? 'lax').trim().toLowerCase();
  if (v === 'strict' || v === 'none' || v === 'lax') {
    if (v === 'none' && !isProd) {
      return 'lax';
    }
    return v;
  }
  return 'lax';
}

const corsOrigins = parseCorsOrigins(process.env.CORS_ORIGIN);

export const env = {
  nodeEnv,
  isProd,
  isTest,
  port: Number(process.env.PORT ?? 4000),
  corsOrigin: corsOrigins.join(','),
  corsOrigins,
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  databaseUrl: resolveDatabaseUrl(),
  dbSsl:
    process.env.DB_SSL !== undefined
      ? process.env.DB_SSL.toLowerCase() === 'true'
      : isProd,
  dbSslRejectUnauthorized:
    process.env.DB_SSL_REJECT_UNAUTHORIZED !== undefined
      ? process.env.DB_SSL_REJECT_UNAUTHORIZED.toLowerCase() !== 'false'
      : true,
  jwtSecret: resolveJwtSecret(),
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL ?? '15m',
  refreshTokenDays: Math.min(
    30,
    Math.max(1, Number(process.env.REFRESH_TOKEN_DAYS ?? 14) || 14),
  ),
  cookieSameSite: parseCookieSameSite(process.env.COOKIE_SAME_SITE),
  allowPublicTenantRegistration:
    process.env.ALLOW_PUBLIC_TENANT_REGISTRATION !== undefined
      ? process.env.ALLOW_PUBLIC_TENANT_REGISTRATION.toLowerCase() !== 'false'
      : true,
  serveWeb:
    process.env.SERVE_WEB !== undefined
      ? process.env.SERVE_WEB.toLowerCase() === 'true'
      : isProd,
  webDistDir: resolve(import.meta.dirname, '../../../web/dist'),
};
