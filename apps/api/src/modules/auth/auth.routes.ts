import {
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerTenantSchema,
} from '@poscloud/shared';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { env } from '../../config/env.js';
import { db, type DbOrTx } from '../../db/index.js';
import {
  branches,
  cashRegisters,
  refreshTokens,
  tenants,
  userBranches,
  users,
} from '../../db/schema.js';
import { requireAuth, signAccessToken } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';
import { AppError, slugify } from '../../utils/http.js';

export const authRouter = Router();

const REFRESH_COOKIE = 'poscloud_refresh';
const MAX_LOGIN_CANDIDATES_WITHOUT_SLUG = 5;
// Valid bcrypt hash used to equalize response timing when email does not exist
const DUMMY_PASSWORD_HASH =
  '$2b$10$CwTycUXWue0Thq9StjUM0uJ8tQ7J5pG8m4e2w9m6mN3K1c8f9vH2a';

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function getRefreshCookieOptions() {
  return {
    httpOnly: true,
    sameSite: env.cookieSameSite,
    secure: env.isProd,
    path: '/api/auth',
  } as const;
}

function setRefreshCookie(res: Response, rawToken: string): void {
  res.cookie(REFRESH_COOKIE, rawToken, {
    ...getRefreshCookieOptions(),
    maxAge: env.refreshTokenDays * 24 * 60 * 60 * 1000,
  });
}

function assertAllowedOriginForCookieAuth(req: Request): void {
  const origin = req.headers.origin;
  if (origin) {
    if (!env.corsOrigins.includes(origin)) {
      throw new AppError(
        403,
        'CSRF_ORIGIN_DENIED',
        'Origen no permitido para esta operación de sesión.',
      );
    }
    return;
  }

  const referer = req.headers.referer;
  if (referer) {
    let refOrigin: string;
    try {
      refOrigin = new URL(referer).origin;
    } catch {
      throw new AppError(
        403,
        'CSRF_ORIGIN_DENIED',
        'Origen no permitido para esta operación de sesión.',
      );
    }
    if (!env.corsOrigins.includes(refOrigin)) {
      throw new AppError(
        403,
        'CSRF_ORIGIN_DENIED',
        'Origen no permitido para esta operación de sesión.',
      );
    }
  }
}

async function issueRefreshToken(
  dbConn: DbOrTx,
  userId: string,
): Promise<string> {
  const raw = crypto.randomBytes(40).toString('hex');
  const expiresAt = new Date(
    Date.now() + env.refreshTokenDays * 24 * 60 * 60 * 1000,
  );
  await dbConn.insert(refreshTokens).values({
    userId,
    tokenHash: hashToken(raw),
    expiresAt,
  });
  return raw;
}

async function buildSessionPayload(dbConn: DbOrTx, userId: string) {
  const [user] = await dbConn
    .select({
      id: users.id,
      tenantId: users.tenantId,
      isSuperAdmin: users.isSuperAdmin,
      role: users.role,
      name: users.name,
      email: users.email,
      isActive: users.isActive,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user || !user.isActive) {
    throw new AppError(401, 'USER_INACTIVE', 'Usuario no disponible.');
  }

  let tenant = null;
  let accessibleBranches: Array<typeof branches.$inferSelect> = [];

  if (user.tenantId) {
    const [t] = await dbConn
      .select()
      .from(tenants)
      .where(eq(tenants.id, user.tenantId))
      .limit(1);
    tenant = t ?? null;

    if (tenant) {
      if (user.role === 'TENANT_ADMIN') {
        accessibleBranches = await dbConn
          .select()
          .from(branches)
          .where(and(eq(branches.tenantId, tenant.id), eq(branches.isActive, true)));
      } else {
        const links = await dbConn
          .select({ branchId: userBranches.branchId })
          .from(userBranches)
          .where(
            and(
              eq(userBranches.userId, user.id),
              eq(userBranches.tenantId, tenant.id),
            ),
          );
        const ids = new Set(links.map((l) => l.branchId));
        const allBranches = await dbConn
          .select()
          .from(branches)
          .where(and(eq(branches.tenantId, tenant.id), eq(branches.isActive, true)));
        accessibleBranches = allBranches.filter((b) => ids.has(b.id));
      }
    }
  }

  const accessToken = signAccessToken({
    sub: user.id,
    tenantId: user.tenantId,
    role: user.role,
    isSuperAdmin: user.isSuperAdmin,
  });

  return {
    accessToken,
    user: {
      id: user.id,
      tenantId: user.tenantId,
      isSuperAdmin: user.isSuperAdmin,
      role: user.role,
      name: user.name,
      email: user.email,
      branchIds: accessibleBranches.map((b) => b.id),
    },
    tenant,
    branches: accessibleBranches,
  };
}

// POST /api/auth/register-tenant
authRouter.post(
  '/register-tenant',
  validateBody(registerTenantSchema),
  async (req, res) => {
    if (!env.allowPublicTenantRegistration) {
      throw new AppError(
        403,
        'REGISTRATION_DISABLED',
        'El registro público de empresas está deshabilitado.',
      );
    }

    const input = req.body;
    const baseSlug = input.slug ? input.slug : slugify(input.companyName);
    if (baseSlug.length < 2) {
      throw new AppError(
        400,
        'INVALID_SLUG',
        'Nombre de empresa inválido para identificador.',
      );
    }

    const existingSlug = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, baseSlug))
      .limit(1);

    if (existingSlug.length > 0) {
      throw new AppError(
        409,
        'TENANT_SLUG_TAKEN',
        `El identificador de empresa "${baseSlug}" ya está en uso.`,
      );
    }

    const passwordHash = await bcrypt.hash(input.password, 12);
    const pinHash = input.supervisorPin
      ? await bcrypt.hash(input.supervisorPin, 10)
      : null;

    const created = await db.transaction(async (tx) => {
      const [tenant] = await tx
        .insert(tenants)
        .values({
          name: input.companyName,
          slug: baseSlug,
          status: 'ACTIVE',
          planName: 'Inicial',
          maxBranches: 3,
          maxUsers: 10,
          currencyCode: input.currencyCode,
          currencySymbol: input.currencySymbol,
          defaultTaxRate: Number(input.defaultTaxRate).toFixed(2),
          cashierMaxDiscountPct: '5.00',
          taxId: input.taxId ?? null,
          receiptHeader: input.companyName,
          receiptFooter: '¡Gracias por su compra!',
        })
        .returning();

      const [branch] = await tx
        .insert(branches)
        .values({
          tenantId: tenant!.id,
          code: 'SUC-01',
          name: input.branchName,
          allowNegativeStock: false,
        })
        .returning();

      await tx.insert(cashRegisters).values({
        tenantId: tenant!.id,
        branchId: branch!.id,
        code: 'CAJA-1',
        name: 'Caja Principal 1',
      });

      const [admin] = await tx
        .insert(users)
        .values({
          tenantId: tenant!.id,
          isSuperAdmin: false,
          role: 'TENANT_ADMIN',
          name: input.adminName,
          email: input.adminEmail,
          passwordHash,
          supervisorPinHash: pinHash,
          isActive: true,
        })
        .returning();

      await writeAuditLog(tx, {
        tenantId: tenant!.id,
        actorUserId: admin!.id,
        action: 'TENANT_REGISTERED',
        entityType: 'tenant',
        entityId: tenant!.id,
        metadata: { slug: tenant!.slug, ip: req.ip },
      });

      const refreshToken = await issueRefreshToken(tx, admin!.id);
      const payload = await buildSessionPayload(tx, admin!.id);
      return { refreshToken, payload };
    });

    setRefreshCookie(res, created.refreshToken);
    res.status(201).json(created.payload);
  },
);

// POST /api/auth/login
authRouter.post('/login', validateBody(loginSchema), async (req, res) => {
  const { email, password, tenantSlug } = req.body;

  const candidates = await db
    .select({
      user: users,
      tenant: tenants,
    })
    .from(users)
    .leftJoin(tenants, eq(users.tenantId, tenants.id))
    .where(and(eq(users.email, email), eq(users.isActive, true)));

  // Always evaluate the unique SUPER_ADMIN candidate first (when no tenantSlug is given)
  // so tenant-registration flooding with the Super Admin's email can never lock out the platform admin.
  if (!tenantSlug) {
    const superAdminCand = candidates.find((c) => c.user.isSuperAdmin);
    if (superAdminCand) {
      const ok = await bcrypt.compare(password, superAdminCand.user.passwordHash);
      if (ok) {
        const { refreshToken, payload } = await db.transaction(async (tx) => {
          const rt = await issueRefreshToken(tx, superAdminCand.user.id);
          const p = await buildSessionPayload(tx, superAdminCand.user.id);
          await writeAuditLog(tx, {
            tenantId: null,
            actorUserId: superAdminCand.user.id,
            action: 'AUTH_LOGIN_SUCCESS',
            entityType: 'user',
            entityId: superAdminCand.user.id,
            metadata: { ip: req.ip, role: superAdminCand.user.role },
          });
          return { refreshToken: rt, payload: p };
        });

        setRefreshCookie(res, refreshToken);
        res.json(payload);
        return;
      }
    }
  }

  let filtered = candidates.filter((c) => !c.user.isSuperAdmin);
  if (tenantSlug) {
    filtered = filtered.filter((c) => c.tenant?.slug === tenantSlug);
  }

  // Prevent CPU DoS via excessive bcrypt loops when an email exists across many tenants
  if (!tenantSlug && filtered.length > MAX_LOGIN_CANDIDATES_WITHOUT_SLUG) {
    throw new AppError(
      400,
      'TENANT_SLUG_REQUIRED',
      'Este correo está asociado a múltiples empresas. Especifica el identificador (slug) de tu empresa.',
    );
  }

  if (filtered.length === 0) {
    // Equalize timing to mitigate account enumeration
    await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
    await writeAuditLog(db, {
      action: 'AUTH_LOGIN_FAILED',
      entityType: 'auth',
      metadata: { email, tenantSlug: tenantSlug ?? null, ip: req.ip },
    });
    throw new AppError(
      401,
      'INVALID_CREDENTIALS',
      'Correo o contraseña incorrectos.',
    );
  }

  const verified: typeof candidates = [];
  for (const cand of filtered) {
    const ok = await bcrypt.compare(password, cand.user.passwordHash);
    if (ok) verified.push(cand);
  }

  if (verified.length === 0) {
    await writeAuditLog(db, {
      tenantId: filtered.length === 1 ? filtered[0]!.user.tenantId : null,
      actorUserId: filtered.length === 1 ? filtered[0]!.user.id : null,
      action: 'AUTH_LOGIN_FAILED',
      entityType: 'auth',
      metadata: { email, tenantSlug: tenantSlug ?? null, ip: req.ip },
    });
    throw new AppError(
      401,
      'INVALID_CREDENTIALS',
      'Correo o contraseña incorrectos.',
    );
  }

  if (verified.length > 1 && !tenantSlug) {
    res.status(200).json({
      requiresWorkspaceSelection: true,
      workspaces: verified
        .filter((v) => v.tenant !== null)
        .map((v) => ({
          slug: v.tenant!.slug,
          name: v.tenant!.name,
          status: v.tenant!.status,
        })),
    });
    return;
  }

  const chosen = verified[0]!;
  if (!chosen.user.isSuperAdmin && chosen.tenant?.status !== 'ACTIVE') {
    throw new AppError(
      403,
      'TENANT_SUSPENDED',
      'La cuenta de esta empresa se encuentra suspendida.',
    );
  }

  const { refreshToken, payload } = await db.transaction(async (tx) => {
    const rt = await issueRefreshToken(tx, chosen.user.id);
    const p = await buildSessionPayload(tx, chosen.user.id);
    await writeAuditLog(tx, {
      tenantId: chosen.user.tenantId,
      actorUserId: chosen.user.id,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'user',
      entityId: chosen.user.id,
      metadata: { ip: req.ip, role: chosen.user.role },
    });
    return { refreshToken: rt, payload: p };
  });

  setRefreshCookie(res, refreshToken);
  res.json(payload);
});

// POST /api/auth/refresh (HttpOnly cookie + atomic rotation + reuse detection)
authRouter.post('/refresh', validateBody(refreshSchema), async (req, res) => {
  assertAllowedOriginForCookieAuth(req);

  const raw = req.cookies?.[REFRESH_COOKIE] as string | undefined;
  if (!raw) {
    throw new AppError(
      401,
      'REFRESH_MISSING',
      'Token de renovación no proporcionado.',
    );
  }

  const hashed = hashToken(raw);
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const [stored] = await tx
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, hashed))
      .for('update');

    if (!stored) {
      return { kind: 'INVALID' as const };
    }

    // Reuse detection: a previously rotated/revoked token was replayed
    if (stored.revokedAt !== null) {
      await tx
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(
          and(
            eq(refreshTokens.userId, stored.userId),
            isNull(refreshTokens.revokedAt),
          ),
        );

      await writeAuditLog(tx, {
        actorUserId: stored.userId,
        action: 'AUTH_REFRESH_REUSE_DETECTED',
        entityType: 'user',
        entityId: stored.userId,
        metadata: { ip: req.ip },
      });
      return { kind: 'REUSED' as const };
    }

    if (stored.expiresAt <= now) {
      return { kind: 'EXPIRED' as const };
    }

    // Atomically revoke current token before issuing replacement
    await tx
      .update(refreshTokens)
      .set({ revokedAt: now })
      .where(eq(refreshTokens.id, stored.id));

    const payload = await buildSessionPayload(tx, stored.userId);
    if (!payload.user.isSuperAdmin && payload.tenant?.status !== 'ACTIVE') {
      throw new AppError(403, 'TENANT_SUSPENDED', 'Empresa suspendida.');
    }

    const nextRefresh = await issueRefreshToken(tx, stored.userId);
    return { kind: 'OK' as const, payload, nextRefresh };
  });

  if (result.kind !== 'OK') {
    res.clearCookie(REFRESH_COOKIE, getRefreshCookieOptions());
    throw new AppError(
      401,
      result.kind === 'REUSED' ? 'REFRESH_REUSED' : 'REFRESH_INVALID',
      'Sesión expirada o revocada, inicie sesión nuevamente.',
    );
  }

  setRefreshCookie(res, result.nextRefresh);
  res.json(result.payload);
});

// POST /api/auth/logout
authRouter.post('/logout', validateBody(logoutSchema), async (req, res) => {
  assertAllowedOriginForCookieAuth(req);

  const raw = req.cookies?.[REFRESH_COOKIE] as string | undefined;
  if (raw) {
    const [revoked] = await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(refreshTokens.tokenHash, hashToken(raw)),
          isNull(refreshTokens.revokedAt),
        ),
      )
      .returning({ userId: refreshTokens.userId });

    if (revoked) {
      await writeAuditLog(db, {
        actorUserId: revoked.userId,
        action: 'AUTH_LOGOUT',
        entityType: 'user',
        entityId: revoked.userId,
        metadata: { ip: req.ip },
      });
    }
  }

  res.clearCookie(REFRESH_COOKIE, getRefreshCookieOptions());
  res.json({ ok: true });
});

// GET /api/auth/me
authRouter.get('/me', requireAuth, async (req, res) => {
  const payload = await buildSessionPayload(db, req.auth!.userId);
  if (!payload.user.isSuperAdmin && payload.tenant?.status !== 'ACTIVE') {
    throw new AppError(403, 'TENANT_SUSPENDED', 'Empresa suspendida.');
  }
  res.json(payload);
});
