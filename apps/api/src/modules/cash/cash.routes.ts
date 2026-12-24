import {
  cashMovementSchema,
  closeCashSessionSchema,
  openCashSessionSchema,
  toCents,
  centsToFixed,
} from '@poscloud/shared';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { Router } from 'express';
import { db } from '../../db/index.js';
import {
  branches,
  cashMovements,
  cashRegisters,
  cashSessions,
  salePayments,
  sales,
  users,
} from '../../db/schema.js';
import {
  assertBranchAccess,
  getAccessibleBranchIdsFilter,
  requireActiveTenant,
  requireAuth,
  requireRole,
} from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { writeAuditLog } from '../../services/audit.service.js';
import { verifySupervisorPin } from '../../services/supervisorPin.service.js';
import { AppError, getParam, getQueryString } from '../../utils/http.js';

export const cashRouter = Router();

cashRouter.use(
  requireAuth,
  requireActiveTenant,
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'),
);

async function computeSessionBreakdown(tenantId: string, sessionId: string) {
  const [session] = await db
    .select({
      id: cashSessions.id,
      branchId: cashSessions.branchId,
      branchName: branches.name,
      branchCode: branches.code,
      registerId: cashSessions.registerId,
      registerName: cashRegisters.name,
      registerCode: cashRegisters.code,
      openedByUserId: cashSessions.openedByUserId,
      closedByUserId: cashSessions.closedByUserId,
      status: cashSessions.status,
      openingAmount: cashSessions.openingAmount,
      expectedCash: cashSessions.expectedCash,
      countedCash: cashSessions.countedCash,
      difference: cashSessions.difference,
      closingNotes: cashSessions.closingNotes,
      openedAt: cashSessions.openedAt,
      closedAt: cashSessions.closedAt,
    })
    .from(cashSessions)
    .innerJoin(branches, eq(cashSessions.branchId, branches.id))
    .innerJoin(cashRegisters, eq(cashSessions.registerId, cashRegisters.id))
    .where(and(eq(cashSessions.id, sessionId), eq(cashSessions.tenantId, tenantId)))
    .limit(1);

  if (!session) {
    throw new AppError(404, 'SESSION_NOT_FOUND', 'Turno de caja no encontrado.');
  }

  const movements = await db
    .select({
      id: cashMovements.id,
      type: cashMovements.type,
      amount: cashMovements.amount,
      reason: cashMovements.reason,
      referenceId: cashMovements.referenceId,
      createdByName: users.name,
      createdAt: cashMovements.createdAt,
    })
    .from(cashMovements)
    .leftJoin(users, eq(cashMovements.createdByUserId, users.id))
    .where(
      and(
        eq(cashMovements.tenantId, tenantId),
        eq(cashMovements.sessionId, sessionId),
      ),
    )
    .orderBy(desc(cashMovements.createdAt));

  let cashInCents = 0;
  let cashOutCents = 0;
  let cashSalesCents = 0;
  let cashRefundsCents = 0;

  for (const m of movements) {
    const c = toCents(m.amount);
    if (m.type === 'CASH_IN') cashInCents += c;
    else if (m.type === 'CASH_OUT') cashOutCents += c;
    else if (m.type === 'SALE_CASH') cashSalesCents += c;
    else if (m.type === 'REFUND_CASH') cashRefundsCents += c;
  }

  const openingCents = toCents(session.openingAmount);
  const expectedCashCents =
    openingCents + cashSalesCents + cashInCents - cashOutCents - cashRefundsCents;

  // Payment totals by method for non-voided sales in this session
  const sessionSales = await db
    .select({ id: sales.id, totalAmount: sales.totalAmount })
    .from(sales)
    .where(
      and(
        eq(sales.tenantId, tenantId),
        eq(sales.sessionId, sessionId),
        ne(sales.status, 'VOIDED'),
      ),
    );

  const methodTotals = { CASH: 0, CARD: 0, TRANSFER: 0, OTHER: 0 };
  if (sessionSales.length > 0) {
    const payments = await db
      .select({ method: salePayments.method, amount: salePayments.amount })
      .from(salePayments)
      .where(
        and(
          eq(salePayments.tenantId, tenantId),
          inArray(
            salePayments.saleId,
            sessionSales.map((s) => s.id),
          ),
        ),
      );
    for (const p of payments) {
      methodTotals[p.method] += toCents(p.amount);
    }
  }

  const userRows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.tenantId, tenantId));
  const uMap = new Map(userRows.map((u) => [u.id, u.name]));

  return {
    ...session,
    openedByName: uMap.get(session.openedByUserId) ?? '',
    closedByName: session.closedByUserId ? (uMap.get(session.closedByUserId) ?? null) : null,
    openingAmount: Number(session.openingAmount),
    expectedCash:
      session.status === 'CLOSED' && session.expectedCash != null
        ? Number(session.expectedCash)
        : expectedCashCents / 100,
    countedCash: session.countedCash != null ? Number(session.countedCash) : null,
    difference: session.difference != null ? Number(session.difference) : null,
    summary: {
      salesCount: sessionSales.length,
      totalSalesAmount:
        sessionSales.reduce((acc, s) => acc + toCents(s.totalAmount), 0) / 100,
      cashIn: cashInCents / 100,
      cashOut: cashOutCents / 100,
      cashSales: cashSalesCents / 100,
      cashRefunds: cashRefundsCents / 100,
      liveExpectedCash: expectedCashCents / 100,
      paymentsByMethod: {
        CASH: methodTotals.CASH / 100,
        CARD: methodTotals.CARD / 100,
        TRANSFER: methodTotals.TRANSFER / 100,
        OTHER: methodTotals.OTHER / 100,
      },
    },
    movements: movements.map((m) => ({ ...m, amount: Number(m.amount) })),
  };
}

// GET /api/cash/registers
cashRouter.get('/registers', async (req, res) => {
  const tenantId = req.tenant!.id;
  const branchId = getQueryString(req, 'branchId');
  const branchFilter = getAccessibleBranchIdsFilter(req.auth!, branchId);
  if (branchFilter && branchFilter.length === 0) {
    res.json({ registers: [] });
    return;
  }

  const conditions = [eq(cashRegisters.tenantId, tenantId)];
  if (branchFilter) conditions.push(inArray(cashRegisters.branchId, branchFilter));

  const regs = await db
    .select({
      id: cashRegisters.id,
      branchId: cashRegisters.branchId,
      branchName: branches.name,
      branchCode: branches.code,
      code: cashRegisters.code,
      name: cashRegisters.name,
      isActive: cashRegisters.isActive,
    })
    .from(cashRegisters)
    .innerJoin(branches, eq(cashRegisters.branchId, branches.id))
    .where(and(...conditions))
    .orderBy(asc(branches.code), asc(cashRegisters.code));

  const openSessions = await db
    .select({
      id: cashSessions.id,
      registerId: cashSessions.registerId,
      openedByName: users.name,
      openingAmount: cashSessions.openingAmount,
      openedAt: cashSessions.openedAt,
    })
    .from(cashSessions)
    .innerJoin(users, eq(cashSessions.openedByUserId, users.id))
    .where(
      and(eq(cashSessions.tenantId, tenantId), eq(cashSessions.status, 'OPEN')),
    );

  const openMap = new Map(
    openSessions.map((s) => [
      s.registerId,
      { ...s, openingAmount: Number(s.openingAmount) },
    ]),
  );

  res.json({
    registers: regs.map((r) => ({
      ...r,
      openSession: openMap.get(r.id) ?? null,
    })),
  });
});

// GET /api/cash/sessions/active
cashRouter.get('/sessions/active', async (req, res) => {
  const tenantId = req.tenant!.id;
  const branchId = getQueryString(req, 'branchId');
  const branchFilter = getAccessibleBranchIdsFilter(req.auth!, branchId);
  if (branchFilter && branchFilter.length === 0) {
    res.json({ sessions: [] });
    return;
  }

  const conditions = [
    eq(cashSessions.tenantId, tenantId),
    eq(cashSessions.status, 'OPEN'),
  ];
  if (branchFilter) conditions.push(inArray(cashSessions.branchId, branchFilter));

  const openRows = await db
    .select({ id: cashSessions.id })
    .from(cashSessions)
    .where(and(...conditions))
    .orderBy(desc(cashSessions.openedAt));

  const sessions = [];
  for (const r of openRows) {
    sessions.push(await computeSessionBreakdown(tenantId, r.id));
  }

  res.json({ sessions });
});

// GET /api/cash/sessions
cashRouter.get('/sessions', async (req, res) => {
  const tenantId = req.tenant!.id;
  const branchId = getQueryString(req, 'branchId');
  const branchFilter = getAccessibleBranchIdsFilter(req.auth!, branchId);
  if (branchFilter && branchFilter.length === 0) {
    res.json({ sessions: [] });
    return;
  }

  const conditions = [eq(cashSessions.tenantId, tenantId)];
  if (branchFilter) conditions.push(inArray(cashSessions.branchId, branchFilter));

  const rows = await db
    .select({
      id: cashSessions.id,
      branchId: cashSessions.branchId,
      branchName: branches.name,
      registerId: cashSessions.registerId,
      registerName: cashRegisters.name,
      registerCode: cashRegisters.code,
      openedByUserId: cashSessions.openedByUserId,
      closedByUserId: cashSessions.closedByUserId,
      status: cashSessions.status,
      openingAmount: cashSessions.openingAmount,
      expectedCash: cashSessions.expectedCash,
      countedCash: cashSessions.countedCash,
      difference: cashSessions.difference,
      closingNotes: cashSessions.closingNotes,
      openedAt: cashSessions.openedAt,
      closedAt: cashSessions.closedAt,
    })
    .from(cashSessions)
    .innerJoin(branches, eq(cashSessions.branchId, branches.id))
    .innerJoin(cashRegisters, eq(cashSessions.registerId, cashRegisters.id))
    .where(and(...conditions))
    .orderBy(desc(cashSessions.openedAt))
    .limit(100);

  const userRows = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.tenantId, tenantId));
  const uMap = new Map(userRows.map((u) => [u.id, u.name]));

  res.json({
    sessions: rows.map((s) => ({
      ...s,
      openedByName: uMap.get(s.openedByUserId) ?? '',
      closedByName: s.closedByUserId ? (uMap.get(s.closedByUserId) ?? null) : null,
      openingAmount: Number(s.openingAmount),
      expectedCash: s.expectedCash != null ? Number(s.expectedCash) : null,
      countedCash: s.countedCash != null ? Number(s.countedCash) : null,
      difference: s.difference != null ? Number(s.difference) : null,
    })),
  });
});

// GET /api/cash/sessions/:id
cashRouter.get('/sessions/:id', async (req, res) => {
  const detail = await computeSessionBreakdown(
    req.tenant!.id,
    getParam(req, 'id'),
  );
  await assertBranchAccess(req, detail.branchId);
  res.json({ session: detail });
});

// POST /api/cash/sessions/open
cashRouter.post(
  '/sessions/open',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'),
  validateBody(openCashSessionSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const { branchId, registerId, openingAmount } = req.body;

    await assertBranchAccess(req, branchId);

    const [reg] = await db
      .select()
      .from(cashRegisters)
      .where(
        and(
          eq(cashRegisters.id, registerId),
          eq(cashRegisters.branchId, branchId),
          eq(cashRegisters.tenantId, tenantId),
          eq(cashRegisters.isActive, true),
        ),
      )
      .limit(1);

    if (!reg) {
      throw new AppError(404, 'REGISTER_NOT_FOUND', 'Caja registradora no encontrada o inactiva.');
    }

    const [alreadyOpen] = await db
      .select({ id: cashSessions.id })
      .from(cashSessions)
      .where(
        and(
          eq(cashSessions.registerId, registerId),
          eq(cashSessions.status, 'OPEN'),
        ),
      )
      .limit(1);

    if (alreadyOpen) {
      throw new AppError(
        409,
        'REGISTER_ALREADY_OPEN',
        'Esta caja ya tiene un turno abierto.',
      );
    }

    const [created] = await db
      .insert(cashSessions)
      .values({
        tenantId,
        branchId,
        registerId,
        openedByUserId: req.auth!.userId,
        status: 'OPEN',
        openingAmount: Number(openingAmount).toFixed(2),
      })
      .returning();

    await writeAuditLog(db, {
      tenantId,
      actorUserId: req.auth!.userId,
      action: 'CASH_SESSION_OPENED',
      entityType: 'cash_session',
      entityId: created!.id,
      metadata: { branchId, registerId, openingAmount: Number(openingAmount) },
    });

    res.status(201).json({
      session: await computeSessionBreakdown(tenantId, created!.id),
    });
  },
);

// POST /api/cash/sessions/:id/movements
cashRouter.post(
  '/sessions/:id/movements',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'),
  validateBody(cashMovementSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const sessionId = getParam(req, 'id');

    const [session] = await db
      .select()
      .from(cashSessions)
      .where(and(eq(cashSessions.id, sessionId), eq(cashSessions.tenantId, tenantId)))
      .limit(1);

    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Turno no encontrado.');
    await assertBranchAccess(req, session.branchId);
    if (session.status !== 'OPEN') {
      throw new AppError(409, 'SESSION_CLOSED', 'El turno de caja ya está cerrado.');
    }

    await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select()
        .from(cashSessions)
        .where(
          and(eq(cashSessions.id, sessionId), eq(cashSessions.tenantId, tenantId)),
        )
        .for('update');
      if (!fresh || fresh.status !== 'OPEN') {
        throw new AppError(409, 'SESSION_CLOSED', 'El turno de caja ya está cerrado.');
      }

      let authorizedByUserId: string | null = null;
      if (
        req.auth!.role === 'CASHIER' &&
        fresh.openedByUserId !== req.auth!.userId
      ) {
        const sup = await verifySupervisorPin({
          tx,
          tenantId,
          branchId: fresh.branchId,
          pin: req.body.supervisorPin,
          actorUserId: req.auth!.userId,
        });
        authorizedByUserId = sup.id;
      }

      await tx.insert(cashMovements).values({
        tenantId,
        sessionId,
        type: req.body.type,
        amount: Number(req.body.amount).toFixed(2),
        reason: req.body.reason,
        createdByUserId: req.auth!.userId,
      });

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'CASH_MOVEMENT_CREATED',
        entityType: 'cash_session',
        entityId: sessionId,
        metadata: {
          type: req.body.type,
          amount: Number(req.body.amount),
          reason: req.body.reason,
          authorizedByUserId,
        },
      });
    });

    res.status(201).json({
      session: await computeSessionBreakdown(tenantId, sessionId),
    });
  },
);

// POST /api/cash/sessions/:id/close (Corte Z)
cashRouter.post(
  '/sessions/:id/close',
  requireRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'),
  validateBody(closeCashSessionSchema),
  async (req, res) => {
    const tenantId = req.tenant!.id;
    const sessionId = getParam(req, 'id');

    const [session] = await db
      .select()
      .from(cashSessions)
      .where(and(eq(cashSessions.id, sessionId), eq(cashSessions.tenantId, tenantId)))
      .limit(1);

    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Turno no encontrado.');
    await assertBranchAccess(req, session.branchId);
    if (session.status !== 'OPEN') {
      throw new AppError(409, 'SESSION_CLOSED', 'Este turno ya fue cerrado.');
    }

    await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select()
        .from(cashSessions)
        .where(
          and(eq(cashSessions.id, sessionId), eq(cashSessions.tenantId, tenantId)),
        )
        .for('update');
      if (fresh?.status !== 'OPEN') {
        throw new AppError(409, 'SESSION_CLOSED', 'Este turno ya fue cerrado.');
      }

      let authorizedByUserId: string | null = null;
      if (
        req.auth!.role === 'CASHIER' &&
        fresh.openedByUserId !== req.auth!.userId
      ) {
        const sup = await verifySupervisorPin({
          tx,
          tenantId,
          branchId: fresh.branchId,
          pin: req.body.supervisorPin,
          actorUserId: req.auth!.userId,
        });
        authorizedByUserId = sup.id;
      }

      const movs = await tx
        .select()
        .from(cashMovements)
        .where(
          and(
            eq(cashMovements.tenantId, tenantId),
            eq(cashMovements.sessionId, sessionId),
          ),
        );

      let expectedCents = toCents(fresh.openingAmount);
      for (const m of movs) {
        const c = toCents(m.amount);
        if (m.type === 'CASH_IN' || m.type === 'SALE_CASH') expectedCents += c;
        else expectedCents -= c;
      }

      const countedCents = toCents(req.body.countedCash);
      const diffCents = countedCents - expectedCents;

      await tx
        .update(cashSessions)
        .set({
          status: 'CLOSED',
          closedByUserId: req.auth!.userId,
          expectedCash: centsToFixed(expectedCents),
          countedCash: centsToFixed(countedCents),
          difference: centsToFixed(diffCents),
          closingNotes: req.body.closingNotes ?? null,
          closedAt: new Date(),
        })
        .where(
          and(eq(cashSessions.id, sessionId), eq(cashSessions.tenantId, tenantId)),
        );

      await writeAuditLog(tx, {
        tenantId,
        actorUserId: req.auth!.userId,
        action: 'CASH_SESSION_CLOSED',
        entityType: 'cash_session',
        entityId: sessionId,
        metadata: {
          expectedCash: centsToFixed(expectedCents),
          countedCash: centsToFixed(countedCents),
          difference: centsToFixed(diffCents),
          authorizedByUserId,
        },
      });
    });

    res.json({
      session: await computeSessionBreakdown(tenantId, sessionId),
    });
  },
);
