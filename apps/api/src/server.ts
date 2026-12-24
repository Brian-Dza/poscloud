import { env } from './config/env.js';
import { app } from './app.js';
import { closeDb } from './db/index.js';

const server = app.listen(env.port, () => {
  console.log(`POSCloud API listening on port ${env.port} (${env.nodeEnv})`);
});

// Harden HTTP server timeouts against Slowloris / hanging sockets
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 30_000;

let shuttingDown = false;

async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down POSCloud API gracefully...`);

  const forceTimer = setTimeout(() => {
    console.error('Forced shutdown after timeout.');
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  server.close(async () => {
    try {
      await closeDb();
    } finally {
      clearTimeout(forceTimer);
      process.exit(0);
    }
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]', reason instanceof Error ? reason.message : reason);
});
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err.message);
  void shutdown('uncaughtException');
});
