import { strongPasswordSchema } from '@poscloud/shared';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { writeAuditLog } from '../services/audit.service.js';
import { closeDb, db } from './index.js';
import { users } from './schema.js';

const emailSchema = z.string().trim().toLowerCase().email().max(254);

async function bootstrapSuperAdmin() {
  const ifConfigured = process.argv.includes('--if-configured');
  const rawEmail = process.env.SUPER_ADMIN_EMAIL?.trim();
  const rawPassword = process.env.SUPER_ADMIN_PASSWORD;
  const rawName = (process.env.SUPER_ADMIN_NAME ?? 'Super Administrador').trim();

  if (!rawEmail || !rawPassword) {
    if (ifConfigured) {
      console.log(
        '[BOOTSTRAP] SUPER_ADMIN_EMAIL/SUPER_ADMIN_PASSWORD not set; skipping bootstrap.',
      );
      return;
    }
    throw new Error(
      '[BOOTSTRAP] SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD environment variables are required.',
    );
  }

  const email = emailSchema.parse(rawEmail);
  const password = strongPasswordSchema.parse(rawPassword);

  const existing = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.isSuperAdmin, true))
    .limit(1);

  if (existing.length > 0) {
    console.log('[BOOTSTRAP] A SUPER_ADMIN account already exists; skipping creation.');
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);

  await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({
        tenantId: null,
        isSuperAdmin: true,
        role: 'SUPER_ADMIN',
        name: rawName.length >= 2 ? rawName.slice(0, 100) : 'Super Administrador',
        email,
        passwordHash,
        isActive: true,
      })
      .returning({ id: users.id });

    await writeAuditLog(tx, {
      tenantId: null,
      actorUserId: created!.id,
      action: 'BOOTSTRAP_SUPER_ADMIN_CREATED',
      entityType: 'user',
      entityId: created!.id,
      metadata: { email },
    });
  });

  console.log(`[BOOTSTRAP] Initial SUPER_ADMIN created (${email}). You may now remove SUPER_ADMIN_PASSWORD from env.`);
}

bootstrapSuperAdmin()
  .catch((err) => {
    console.error('[BOOTSTRAP] Failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
