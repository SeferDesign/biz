import { createApp } from './routing/app.js';
import { initializeSchema } from './db/schema.js';
import { closePool } from './db/pool.js';
import { MySqlStore } from './db/store.js';
import { startRecurringExpenseWorker } from './jobs/recurring-expense-worker.js';
import { startRecurringInvoiceWorker } from './jobs/recurring-invoice-worker.js';

// Long enough for a request or a scheduled send in flight to finish (a stalled mail server can hold one for about 50
// seconds, see email/transport.js), shorter than the time a deploy allows before it kills the process (cdk/host/deploy.sh).
const shutdownGraceMs = 60_000;

// Applies any pending numbered schema migrations (see api/src/db/schema.js) before serving requests.
await initializeSchema();
const store = new MySqlStore();
const stopWorkers = [startRecurringExpenseWorker(store), startRecurringInvoiceWorker(store)];
const app = createApp({ store });
const PORT = process.env.PORT || 3000;

const server = app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
});

// Caddy keeps upstream connections open for reuse. Node's default 5 second keep-alive closes them first, which shows up as
// an occasional 502 when a request lands on a connection that is just closing, so outlast the proxy's idle timeout.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 60_000;

// A port that is already taken would otherwise surface as an unhandled error event; exit so the restart policy retries.
server.once('error', (error) => {
  console.error(`API could not listen on port ${PORT}: ${error.message}`);
  process.exit(1);
});

let shuttingDown = false;
async function shutDown(reason, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Shutting down (${reason})`);
  const forceExit = setTimeout(() => {
    console.error('Shutdown timed out; exiting');
    process.exit(1);
  }, shutdownGraceMs);
  forceExit.unref();
  // Let a worker run already in flight finish (within the grace period) rather than drop work it has claimed.
  const workersStopped = Promise.all(stopWorkers.map((stop) => stop()));
  // Stop accepting connections, close idle keep-alive ones now, and let requests in flight finish.
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeIdleConnections();
  });
  await workersStopped;
  await closePool().catch((error) => console.error(`Could not close the database pool: ${error.message}`));
  process.exit(exitCode);
}

process.on('SIGTERM', () => shutDown('SIGTERM'));
process.on('SIGINT', () => shutDown('SIGINT'));

// A rejection nobody handled is logged and the process stays up: one failed background call must not drop every request.
// An uncaught exception leaves the process in an unknown state, so finish what is in flight and let the restart policy start fresh.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason instanceof Error ? reason.stack || reason.message : reason);
});
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error.stack || error.message);
  void shutDown('uncaught exception', 1);
});
