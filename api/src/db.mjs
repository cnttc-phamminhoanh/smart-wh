import sql from 'mssql';

import { config } from './config.mjs';

let poolPromise = null;

const buildAuth = (db) =>
  db.domain
    ? {
      authentication: {
        type: 'ntlm',
        options: { domain: db.domain, userName: db.user, password: db.password },
      },
    }
    : { user: db.user, password: db.password };

export const getPool = () => {
  if (!poolPromise) {
    const pool = new sql.ConnectionPool({
      server: config.db.server,
      port: config.db.port,
      database: config.db.database,
      encrypt: config.db.encrypt,
      trustServerCertificate: config.db.trustServerCertificate,
      options: config.db.options,
      pool: { max: 10, min: 2, idleTimeoutMillis: 5 * 60 * 1000 },
      ...buildAuth(config.db),
    });
    poolPromise = pool.connect().catch((error) => {
      poolPromise = null;
      throw error;
    });
  }
  return poolPromise;
};

const runQuery = async (text, params = {}) => {
  const pool = await getPool();
  const request = pool.request();
  Object.entries(params).forEach(([key, value]) => {
    request.input(key, value ?? null);
  });
  const result = await request.query(text);
  return result.recordset ?? [];
};

export const query = runQuery;

export const pingDatabase = async () => {
  await query('SELECT 1 AS ok');
  return true;
};

export const closePool = async () => {
  const pool = await poolPromise?.catch(() => null);
  poolPromise = null;
  if (pool) await pool.close();
};
