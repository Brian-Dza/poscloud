import type { DbOrTx } from '../db/index.js';
import { auditLogs } from '../db/schema.js';

export interface AuditEntryInput {
  tenantId?: string | null;
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function writeAuditLog(
  dbConn: DbOrTx,
  entry: AuditEntryInput,
): Promise<void> {
  await dbConn.insert(auditLogs).values({
    tenantId: entry.tenantId ?? null,
    actorUserId: entry.actorUserId ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    metadata: entry.metadata ?? null,
  });
}
