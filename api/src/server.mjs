import fs from 'node:fs';

import cors from 'cors';
import express from 'express';

import { config, sqlFileEnv, useDatabase } from './config.mjs';
import { resolveSqlPath } from './sql-loader.mjs';
import { currentDataMode } from './data-mode.mjs';
import { closePool, pingDatabase } from './db.mjs';
import { authRouter } from './auth.mjs';
import { adminRouter } from './admin.mjs';
import { apiRouter } from './routes.mjs';
import { demoStore } from './demo-store.mjs';

/**
 * File câu SQL không nằm trong git (chứa tên bảng/cột) nên phải kiểm tra sẵn:
 * thiếu file thì báo rõ ngay lúc khởi động, thay vì để người dùng nhận lỗi 500.
 */
const sqlFileState = () => Object.entries(config.sqlFiles).map(([key, file]) => {
  const absolute = resolveSqlPath(file);
  try {
    const stat = fs.statSync(absolute);
    return { key, env: sqlFileEnv[key], path: absolute, ok: stat.isFile(), size: stat.size };
  } catch {
    return { key, env: sqlFileEnv[key], path: absolute, ok: false, size: 0 };
  }
});

const missingSqlFiles = () => sqlFileState().filter((item) => !item.ok);

const app = express();

app.set('trust proxy', 1);
app.use(cors({ origin: config.corsOrigin, credentials: true }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', async (_req, res) => {
  const missing = missingSqlFiles();
  if (missing.length > 0) {
    res.status(503).json({
      ok: false,
      reason: 'sql-files-missing',
      files: sqlFileState().map((item) => ({ key: item.key, env: item.env, ok: item.ok })),
    });
    return;
  }
  if (!useDatabase) {
    res.json({ ok: true, mode: 'demo' });
    return;
  }
  try {
    await pingDatabase();
    res.json({ ok: true, mode: 'sql', dataMode: currentDataMode() });
  } catch (error) {
    res.status(503).json({ ok: false, mode: 'sql', message: error.message });
  }
});

app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api', apiRouter);

app.use((_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route không tồn tại' } });
});

app.use((error, _req, res, _next) => {
  console.error('[api]', error);
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: error?.message ?? 'Lỗi máy chủ' },
  });
});

const server = app.listen(config.port, config.host, () => {
  console.info(`[api] nghe tại http://${config.host}:${config.port}`);

  // Báo rõ tình trạng file SQL để lần deploy nào thiếu file là thấy ngay trong log.
  for (const item of sqlFileState()) {
    if (item.ok) {
      console.info(`[api] SQL ${item.key}: OK (${item.path}, ${Math.round(item.size / 1024)} KB)`);
    } else {
      console.error(
        `[api] THIẾU file SQL cho ${item.env}: ${item.path} — `
        + 'đặt file trong /srv/smart-wh/conf/sql/ hoặc sửa biến môi trường tương ứng.',
      );
    }
  }
  if (useDatabase) {
    console.info('[api] chế độ SQL Server:', config.db.server, config.db.database);
    // Mở sẵn kết nối ngay khi khởi động: request đầu tiên của người dùng không phải
    // chờ bắt tay với SQL Server (và không bị timeout/reset giữa đường).
    pingDatabase()
      .then(() => console.info('[api] đã kết nối SQL Server'))
      .catch((error) => console.warn('[api] chưa kết nối được SQL Server:', error.message));
  } else if (demoStore.isReady()) {
    console.info('[api] chế độ DỮ LIỆU DEMO (chưa cấu hình DB_SERVER)');
  } else {
    console.warn('[api] thiếu api/data/po-list.demo.json — hãy chạy tools/build-demo-data.py');
  }
});

const shutdown = async () => {
  server.close();
  await closePool().catch(() => undefined);
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
