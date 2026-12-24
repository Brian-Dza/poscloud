import { config } from 'dotenv';
import { resolve } from 'node:path';
import { defineConfig } from 'drizzle-kit';

config({ path: resolve(process.cwd(), '../../.env') });

const dbUrl = process.env.DATABASE_URL;
if (process.env.NODE_ENV === 'production' && !dbUrl) {
  throw new Error('[SECURITY] DATABASE_URL is required in production.');
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: dbUrl ?? 'postgresql://poscloud:poscloud_dev@localhost:5433/poscloud',
  },
});
