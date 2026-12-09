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
  /* Tài khoản khách dùng chung, chỉ xem dữ liệu — để cấp quản lý vẫn vào được
     khi tài khoản riêng gặp sự cố. Tắt bằng GUEST_ENABLED=false. */
  guest: {
    enabled: asBool(env.GUEST_ENABLED, true),
    username: String(env.GUEST_USER ?? 'guest').trim() || 'guest',
    password: env.GUEST_PASSWORD ?? 'Guest@2026',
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
};


/** Có cấu hình SQL Server hay chưa. Chưa có thì chạy bằng dữ liệu demo. */
export const useDatabase = Boolean(config.db.server);
