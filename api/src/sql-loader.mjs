import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const cache = new Map();

/** Đường dẫn tuyệt đối của một file SQL (tương đối thì tính từ thư mục api/). */
export const resolveSqlPath = (filePath) => (
  path.isAbsolute(filePath) ? filePath : path.join(API_ROOT, filePath)
);

/**
 * Đọc file SQL và tự nạp lại khi file bị sửa — đổi câu SQL không cần restart API.
 */
export const loadSql = (relativePath, envName = '') => {
  const absolute = resolveSqlPath(relativePath);

  let stat;
  try {
    stat = fs.statSync(absolute);
  } catch {
    // File SQL không nằm trong git (chứa tên bảng/cột) nên trên máy chủ phải tự đặt sẵn.
    const via = envName ? ` qua biến môi trường ${envName}` : '';
    throw new Error(
      `[sql] Không tìm thấy file SQL: ${absolute}${via}. `
      + 'File SQL không được đưa lên git; trên máy chủ hãy đặt file trong /srv/smart-wh/conf/sql/ '
      + `và trỏ ${envName || 'biến môi trường tương ứng'} tới đường dẫn đó.`,
    );
  }
  const cached = cache.get(absolute);

  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached.text;
  }

  const text = fs.readFileSync(absolute, 'utf8').trim();
  cache.set(absolute, { mtimeMs: stat.mtimeMs, text });
  return text;
};
