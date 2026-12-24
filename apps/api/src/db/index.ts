import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../config/env.js';
import * as schema from './schema.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: env.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: env.dbSsl
    ? { rejectUnauthorized: env.dbSslRejectUnauthorized }
    : undefined,
});

export const db = drizzle(pool, { schema });

export type DbClient = typeof db;
export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DbOrTx = DbClient | DbTx;

export async function closeDb(): Promise<void> {
  await pool.end();
}
