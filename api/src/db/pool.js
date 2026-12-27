import mysql from 'mysql2/promise';

let pool;

// Builds a pool from a mysql:// URL. Tests use it to open a throwaway database next to the configured one.
export function createPool(connectionUrl) {
  const databaseUrl = new URL(connectionUrl);
  if (!['mysql:', 'mysql2:'].includes(databaseUrl.protocol)) {
    throw new Error('DATABASE_URL must use the mysql:// scheme');
  }
  return mysql.createPool({
    host: databaseUrl.hostname,
    port: Number(databaseUrl.port || 3306),
    user: decodeURIComponent(databaseUrl.username),
    password: decodeURIComponent(databaseUrl.password),
    database: decodeURIComponent(databaseUrl.pathname.slice(1)),
    waitForConnections: true,
    connectionLimit: 10,
    // Fail a connect in seconds instead of hanging, and keep idle sockets alive so a firewall or the server does not drop
    // them silently (which surfaces as ECONNRESET on the next query).
    connectTimeout: 10_000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
    // MySQL forgets cached passwords when it restarts, and the first login after that has to send it again, encrypted with
    // the server's key. mysql2 will not fetch that key over a plain connection unless told to; without this the API cannot
    // start after a reboot. The database is reachable only on the host's private Docker network.
    allowPublicKeyRetrieval: true,
    dateStrings: true,
    decimalNumbers: true
  });
}

export function getPool() {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL must be configured with a MySQL connection URL');
    }
    pool = createPool(process.env.DATABASE_URL);
  }
  return pool;
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}
