import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Cấu hình theo từng tài khoản: nhóm mã NPL + mật khẩu tự đổi.
 * Chưa nối SQL Server nên lưu ra file JSON cạnh dữ liệu demo.
 * Khi nối DB thật: thay phần đọc/ghi bên dưới bằng bảng `user_settings`
 * (hoặc để hệ thống đăng nhập của công ty - AD/LDAP - lo phần mật khẩu).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(here, '..', 'data', 'user-settings.json');

const CODE_PATTERN = /^[A-Za-z0-9._-]{1,40}$/;
const MAX_GROUPS = 40;
export const MIN_PASSWORD_LENGTH = 6;

// Đọc lại từ file mỗi lần (file nhỏ) để sửa tay hoặc khởi động lại không bị dữ liệu cũ.
const readAll = () => {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const writeAll = (data) => {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, FILE);
};

const keyOf = (username) => String(username ?? '').trim().toLowerCase();

/** Ghi thêm vào mục của 1 tài khoản, giữ nguyên các thiết lập khác. */
const patchUser = (username, patch) => {
  const data = { ...readAll() };
  const key = keyOf(username);
  data[key] = { ...(data[key] ?? {}), ...patch, updatedAt: new Date().toISOString() };
  writeAll(data);
  return data[key];
};

export const sanitizeGroups = (input) => {
  const list = Array.isArray(input) ? input : String(input ?? '').split(',');
  const seen = new Set();
  const result = [];
  for (const raw of list) {
    const code = String(raw ?? '').trim().toUpperCase();
    if (!CODE_PATTERN.test(code) || seen.has(code)) continue;
    seen.add(code);
    result.push(code);
    if (result.length >= MAX_GROUPS) break;
  }
  return result;
};

/** Danh sách nhóm mã đã cấu hình của 1 tài khoản. */
export const getUserGroups = (username) => {
  if (!username) return [];
  const entry = readAll()[keyOf(username)];
  return sanitizeGroups(entry?.groups ?? []);
};

/** Ghi đè danh sách nhóm mã của 1 tài khoản, trả về danh sách sau khi lưu. */
export const setUserGroups = (username, groups) => {
  if (!username) throw new Error('Thiếu tài khoản');
  const codes = sanitizeGroups(groups);
  patchUser(username, { groups: codes });
  return codes;
};

/* ---------------------------- Kệ PO ---------------------------- */
/**
 * "Kệ" = danh sách PO người dùng tự chọn để theo dõi riêng.
 * Mỗi mục lưu khoá `po_no|po_id|mat_no` + thời điểm lên kệ + bản sao dữ liệu lúc lên kệ
 * (bản sao chỉ dùng khi PO đã ra khỏi cửa sổ 30 ngày, lúc đó vẫn hiện được trên kệ).
 */
const MAX_SHELF = 300;
const SHELF_KEY = /^[^|\s]{1,80}\|[^|]{1,40}\|[^|]{1,120}$/;

export const shelfKeyOf = (row) =>
  `${String(row?.po_no ?? '').trim()}|${String(row?.po_id ?? '').trim()}|${String(row?.mat_no ?? '').trim()}`;

const plainRow = (row) => {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === 'string' || typeof value === 'number' || value === null) out[key] = value;
  }
  return Object.keys(out).length ? out : null;
};

/** Chuẩn hoá danh sách mục trên kệ: bỏ khoá sai/trùng, tối đa MAX_SHELF mục. */
export const sanitizeShelf = (input) => {
  const list = Array.isArray(input) ? input : [];
  const seen = new Set();
  const result = [];
  for (const raw of list) {
    const entry = typeof raw === 'string' ? { key: raw } : raw;
    const key = String(entry?.key ?? '').trim();
    if (!SHELF_KEY.test(key) || seen.has(key)) continue;
    seen.add(key);
    result.push({
      key,
      at: typeof entry?.at === 'string' ? entry.at : new Date().toISOString(),
      row: plainRow(entry?.row),
    });
    if (result.length >= MAX_SHELF) break;
  }
  return result;
};

/** Các PO đang nằm trên kệ của tài khoản (mới lên kệ nhất đứng đầu). */
export const getUserShelf = (username) => {
  if (!username) return [];
  return sanitizeShelf(readAll()[keyOf(username)]?.shelf);
};

/** Ghi đè kệ của tài khoản, trả về danh sách sau khi lưu. */
export const setUserShelf = (username, entries) => {
  if (!username) throw new Error('Thiếu tài khoản');
  const shelf = sanitizeShelf(entries);
  patchUser(username, { shelf });
  return shelf;
};

/* ------------------------ Dãy kệ tôi quản lý ------------------------ */
/**
 * Danh sách mã dãy kệ (A1, B3, D7...) người dùng tự khai báo là mình phụ trách.
 * Dùng để gợi ý ô trống đúng khu vực: dãy khai báo được ưu tiên trước, đúng thứ tự đã chọn.
 */
const MAX_RACKS = 120;
const RACK_CODE = /^[A-Za-z0-9._-]{1,20}$/;

export const sanitizeRacks = (input) => {
  const list = Array.isArray(input) ? input : String(input ?? '').split(',');
  const seen = new Set();
  const result = [];
  for (const raw of list) {
    const code = String(raw ?? '').trim().toUpperCase();
    if (!RACK_CODE.test(code) || seen.has(code)) continue;
    seen.add(code);
    result.push(code);
    if (result.length >= MAX_RACKS) break;
  }
  return result;
};

export const getUserRacks = (username) => {
  if (!username) return [];
  return sanitizeRacks(readAll()[keyOf(username)]?.racks);
};

export const setUserRacks = (username, racks) => {
  if (!username) throw new Error('Thiếu tài khoản');
  const codes = sanitizeRacks(racks);
  patchUser(username, { racks: codes });
  return codes;
};

/** Danh sách dãy kệ của mọi tài khoản (chế độ JSON cũ, chưa nối SQL). */
export const listStoredRacks = () => Object.entries(readAll()).map(([key, entry]) => ({
  username: String(entry?.username || key),
  racks: sanitizeRacks(entry?.racks ?? []),
}));

/* ---------------------------- Ngôn ngữ chính ---------------------------- */
/**
 * Ngôn ngữ chính lưu theo tài khoản (không theo máy), để đổi máy vẫn đúng.
 * Chưa đặt thì trả '' — giao diện tự dùng mặc định tiếng Trung.
 */
const LANGS = new Set(['vi', 'en', 'zh']);

export const getUserLang = (username) => {
  if (!username) return '';
  const code = String(readAll()[keyOf(username)]?.lang ?? '').toLowerCase();
  return LANGS.has(code) ? code : '';
};

export const setUserLang = (username, lang) => {
  if (!username) throw new Error('Thiếu tài khoản');
  const code = String(lang ?? '').toLowerCase();
  if (!LANGS.has(code)) throw new Error('Mã ngôn ngữ không hợp lệ');
  patchUser(username, { lang: code });
  return code;
};

/* ---------------------------- Mật khẩu ---------------------------- */

const derive = (password, salt) =>
  crypto.scryptSync(String(password), salt, 32).toString('hex');

/**
 * Kiểm tra mật khẩu hiện tại của tài khoản.
 * Trả về: true/false nếu tài khoản đã tự đổi mật khẩu,
 *         null nếu chưa đổi (còn dùng mật khẩu trong .env).
 */
export const checkStoredPassword = (username, password) => {
  const record = readAll()[keyOf(username)]?.password;
  if (!record?.salt || !record?.hash) return null;
  const hash = derive(password, record.salt);
  const left = Buffer.from(hash, 'hex');
  const right = Buffer.from(record.hash, 'hex');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

export const hasCustomPassword = (username) => Boolean(readAll()[keyOf(username)]?.password?.hash);

/** Đặt mật khẩu mới cho tài khoản (lưu dạng scrypt + salt, không lưu chữ thường). */
export const setPassword = (username, password) => {
  if (!username) throw new Error('Thiếu tài khoản');
  const salt = crypto.randomBytes(16).toString('hex');
  patchUser(username, { password: { salt, hash: derive(password, salt) } });
  return true;
};
