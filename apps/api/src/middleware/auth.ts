import type { Role } from '@poscloud/shared';
import { and, eq } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { db } from '../db/index.js';
import { branches, tenants, userBranches, users } from '../db/schema.js';
import { AppError, isUuid } from '../utils/http.js';

export interface AuthContext {
  userId: string;
  isSuperAdmin: boolean;
  tenantId: string | null;
  role: Role;
  email: string;
  name: string;
  branchIds: string[];
}

export type TenantRow = typeof tenants.$inferSelect;
export type BranchRow = typeof branches.$inferSelect;

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      tenant?: TenantRow;
    }
  }
}

export interface AccessTokenPayload {
  sub: string;
  tenantId: string | null;
  role: Role;
  isSuperAdmin: boolean;
}

const JWT_ISSUER = 'poscloud-api';
const JWT_AUDIENCE = 'poscloud-web';

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.jwtSecret, {
    algorithm: 'HS256',
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: env.accessTokenTtl as jwt.SignOptions['expiresIn'],
  });
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida.');
  }

  const token = header.slice(7).trim();
  if (!token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Sesión requerida.');
  }

  let decoded: AccessTokenPayload;
  try {
    decoded = jwt.verify(token, env.jwtSecret, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }) as AccessTokenPayload;
  } catch {
    throw new AppError(401, 'TOKEN_EXPIRED', 'Token inválido o expirado.');
  }

  if (typeof decoded.sub !== 'string' || !isUuid(decoded.sub)) {
    throw new AppError(401, 'TOKEN_EXPIRED', 'Token inválido o expirado.');
  }

  const [user] = await db
    .select({
      id: users.id,
      tenantId: users.tenantId,
      isSuperAdmin: users.isSuperAdmin,
      role: users.role,
      email: users.email,
      name: users.name,
      isActive: users.isActive,
    })
    .from(users)
    .where(eq(users.id, decoded.sub))
    .limit(1);

  if (!user || !user.isActive) {
    throw new AppError(401, 'USER_INACTIVE', 'Usuario inactivo o no encontrado.');
  }

  if (
    user.tenantId !== decoded.tenantId ||
    user.isSuperAdmin !== decoded.isSuperAdmin
  ) {
    throw new AppError(
      401,
      'TOKEN_EXPIRED',
      'La sesión ya no es válida. Inicie sesión nuevamente.',
    );
  }

  let branchIds: string[] = [];
  if (user.tenantId) {
    const assignments = await db
      .select({ branchId: userBranches.branchId })
      .from(userBranches)
      .where(
        and(
          eq(userBranches.userId, user.id),
          eq(userBranches.tenantId, user.tenantId),
        ),
      );
    branchIds = assignments.map((a) => a.branchId);
  }

  req.auth = {
    userId: user.id,
    isSuperAdmin: user.isSuperAdmin,
    tenantId: user.tenantId,
    role: user.role,
    email: user.email,
    name: user.name,
    branchIds,
  };
  next();
}

export function requireSuperAdmin(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  if (!req.auth?.isSuperAdmin) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Se requieren permisos de Super Admin.',
    );
  }
  next();
}

export async function requireActiveTenant(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.auth?.tenantId) {
    throw new AppError(
      403,
      'TENANT_REQUIRED',
      'Esta operación requiere pertenecer a una empresa.',
    );
  }

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, req.auth.tenantId))
    .limit(1);

  if (!tenant) {
    throw new AppError(404, 'TENANT_NOT_FOUND', 'Empresa no encontrada.');
  }

  if (tenant.status !== 'ACTIVE') {
    throw new AppError(
      403,
      'TENANT_SUSPENDED',
      'La cuenta de esta empresa se encuentra suspendida. Contacte al administrador.',
    );
  }

  req.tenant = tenant;
  next();
}

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth || !allowedRoles.includes(req.auth.role)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'No tienes permisos para realizar esta acción.',
      );
    }
    next();
  };
}

export async function assertBranchAccess(
  req: Request,
  branchId: string,
): Promise<BranchRow> {
  const tenantId = req.auth?.tenantId;
  if (!tenantId) {
    throw new AppError(403, 'TENANT_REQUIRED', 'Empresa requerida.');
  }

  const [branch] = await db
    .select()
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.tenantId, tenantId)))
    .limit(1);

  if (!branch) {
    throw new AppError(404, 'BRANCH_NOT_FOUND', 'Sucursal no encontrada.');
  }

  if (
    req.auth?.role !== 'TENANT_ADMIN' &&
    !req.auth?.branchIds.includes(branchId)
  ) {
    throw new AppError(
      403,
      'BRANCH_FORBIDDEN',
      'No tienes acceso asignado a esta sucursal.',
    );
  }

  return branch;
}

export function getAccessibleBranchIdsFilter(
  auth: AuthContext,
  requestedBranchId?: string,
): string[] | null {
  if (auth.role === 'TENANT_ADMIN') {
    return requestedBranchId ? [requestedBranchId] : null;
  }
  if (requestedBranchId) {
    if (!auth.branchIds.includes(requestedBranchId)) {
      throw new AppError(
        403,
        'BRANCH_FORBIDDEN',
        'No tienes acceso asignado a esta sucursal.',
      );
    }
    return [requestedBranchId];
  }
  return auth.branchIds;
}
