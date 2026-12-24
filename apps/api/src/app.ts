import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { env } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { branchesRouter } from './modules/branches/branches.routes.js';
import { cashRouter } from './modules/cash/cash.routes.js';
import { catalogRouter } from './modules/catalog/catalog.routes.js';
import { customersRouter } from './modules/customers/customers.routes.js';
import { inventoryRouter } from './modules/inventory/inventory.routes.js';
import { purchasesRouter } from './modules/purchases/purchases.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';
import { salesRouter } from './modules/sales/sales.routes.js';
import { tenantRouter } from './modules/tenant/tenant.routes.js';
import { transfersRouter } from './modules/transfers/transfers.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { AppError } from './utils/http.js';

export interface CreateAppOptions {
  enableRateLimit?: boolean;
  serveWeb?: boolean;
}

function buildRateLimitMessage(code: string, message: string) {
  return {
    error: {
      code,
      message,
    },
  };
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const useRateLimit = options.enableRateLimit ?? !env.isTest;
  const shouldServeWeb = options.serveWeb ?? env.serveWeb;
  const webIndexHtml = join(env.webDistDir, 'index.html');
  const hasWebBundle = shouldServeWeb && existsSync(webIndexHtml);

  app.disable('x-powered-by');
  if (env.trustProxy !== false) {
    app.set('trust proxy', env.trustProxy);
  }

  app.use(
    helmet({
      contentSecurityPolicy: false,
      referrerPolicy: { policy: 'no-referrer' },
      hsts: env.isProd
        ? { maxAge: 31_536_000, includeSubDomains: true, preload: true }
        : false,
    }),
  );

  // Strict zero-script CSP on all API endpoints
  app.use(
    '/api',
    helmet.contentSecurityPolicy({
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    }),
  );

  const allowedOrigins = new Set(env.corsOrigins);
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(
          new AppError(
            403,
            'CORS_ORIGIN_DENIED',
            'Origen no autorizado por política CORS.',
          ),
        );
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '512kb' }));

  // Prevent caching of sensitive API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Structured non-sensitive HTTP request logging outside tests
  if (!env.isTest) {
    app.use('/api', (req, res, next) => {
      const started = Date.now();
      res.on('finish', () => {
        if (res.statusCode >= 400) {
          console.warn(
            JSON.stringify({
              level: 'warn',
              event: 'http_request',
              method: req.method,
              path: req.path,
              status: res.statusCode,
              durationMs: Date.now() - started,
              ip: req.ip,
            }),
          );
        }
      });
      next();
    });
  }

  if (useRateLimit) {
    const apiLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: buildRateLimitMessage(
        'RATE_LIMITED',
        'Demasiadas solicitudes. Intente nuevamente en unos minutos.',
      ),
    });

    const loginLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 10,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: buildRateLimitMessage(
        'AUTH_RATE_LIMITED',
        'Demasiados intentos de inicio de sesión. Espere 15 minutos.',
      ),
    });

    const registerLimiter = rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: 5,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: buildRateLimitMessage(
        'REGISTER_RATE_LIMITED',
        'Límite de registros alcanzado desde esta dirección IP. Intente más tarde.',
      ),
    });

    const refreshLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 30,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: buildRateLimitMessage(
        'REFRESH_RATE_LIMITED',
        'Demasiadas renovaciones de sesión. Espere unos minutos.',
      ),
    });

    app.use('/api', apiLimiter);
    app.use('/api/auth/login', loginLimiter);
    app.use('/api/auth/register-tenant', registerLimiter);
    app.use('/api/auth/refresh', refreshLimiter);
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'poscloud-api',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/tenant', tenantRouter);
  app.use('/api/branches', branchesRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/catalog', catalogRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api/transfers', transfersRouter);
  app.use('/api/purchases', purchasesRouter);
  app.use('/api/customers', customersRouter);
  app.use('/api/cash', cashRouter);
  app.use('/api/sales', salesRouter);
  app.use('/api/reports', reportsRouter);

  app.use('/api/{*splat}', (_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Ruta de API no encontrada.',
      },
    });
  });

  // Same-origin SPA hosting for unified production deployments (Render / Railway / Docker)
  if (hasWebBundle) {
    app.use(
      helmet.contentSecurityPolicy({
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      }),
    );

    app.use(
      '/assets',
      express.static(join(env.webDistDir, 'assets'), {
        immutable: true,
        maxAge: '1y',
        fallthrough: false,
      }),
    );

    app.use(
      express.static(env.webDistDir, {
        index: false,
        maxAge: '1h',
      }),
    );

    app.get('/{*splat}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(webIndexHtml);
    });
  }

  app.use(errorHandler);
  return app;
}

export const app = createApp();
