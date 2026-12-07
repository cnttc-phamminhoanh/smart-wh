import 'dotenv/config';

const env = process.env;

const asBool = (value, fallback) =>
  value === undefined || value === '' ? fallback : String(value).toLowerCase() === 'true';

const asNumber = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const config = {
  host: env.API_HOST || '127.0.0.1',
  port: asNumber(env.PORT, 3002),
  corsOrigin: env.CORS_ORIGIN || 'http://localhost:5175',
  auth: {
    username: String(env.AUTH_USER ?? '').trim(),
    password: env.AUTH_PASSWORD ?? '',
    secret: env.AUTH_SECRET || '',
    ttlHours: asNumber(env.AUTH_TTL_HOURS, 24),
    secureCookie: asBool(env.COOKIE_SECURE, false),
  },
  db: {
    server: env.DB_SERVER || '',
    port: asNumber(env.DB_PORT, 1433),
    database: env.DB_NAME ?? '',
    user: env.DB_USER || undefined,
    password: env.DB_PASSWORD || undefined,
    domain: env.DB_DOMAIN || undefined,
    encrypt: asBool(env.DB_ENCRYPT, false),
    trustServerCertificate: asBool(env.DB_TRUST_CERT, true),
    options: {
      requestTimeout: 60000,
      ...(env.DB_INSTANCE ? { instanceName: env.DB_INSTANCE } : {}),
    },
  },
  sqlFiles: {
    poList: env.PO_LIST_SQL_FILE || 'sql/po-list.sql',
    goodsType: env.GOODS_TYPE_SQL_FILE || 'sql/goods-type.sql',
  },
};

/**
 * Tên biến môi trường tương ứng từng file SQL — dùng để báo lỗi cho đúng chỗ
 * khi file không có trên máy chủ (file SQL không nằm trong git).
 */
export const sqlFileEnv = {
  poList: 'PO_LIST_SQL_FILE',
  goodsType: 'GOODS_TYPE_SQL_FILE',
};

/** Có cấu hình SQL Server hay chưa. Chưa có thì chạy bằng dữ liệu demo. */
export const useDatabase = Boolean(config.db.server);
