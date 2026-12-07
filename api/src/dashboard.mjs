import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Dashboard quản lý kho — dữ liệu lấy từ file "WH PO List.xlsx"
 * (2 sheet "Dashboard quản lý kho hàng" và "Dashboard lên dữ liệu").
 *
 * File JSON được sinh lại bằng:
 *   python tools\build-dashboard.py "C:\duong\dan\WH PO List.xlsx"
 *
 * Khi nối SQL Server thật, chỉ cần thay nội dung file này (hoặc thay 2 hàm
 * getDashboard / getDetail bằng truy vấn SQL) là giao diện giữ nguyên.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(here, '..', 'data', 'warehouse-dashboard.json');

let cache = { at: 0, data: null };

const load = () => {
  const stat = fs.statSync(DATA_FILE);
  if (cache.data && cache.at === stat.mtimeMs) return cache.data;
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  cache = { at: stat.mtimeMs, data };
  return data;
};

/** Bỏ danh sách dòng lớn khỏi payload tổng quan — bảng chi tiết tải riêng. */
export const getDashboard = () => {
  const data = load();
  const strip = (detail) => ({
    sample: Boolean(detail?.sample),
    totals: detail?.totals ?? {},
    count: detail?.rows?.length ?? 0,
  });
  return {
    generatedAt: data.generatedAt,
    source: data.source,
    subtitle: data.subtitle,
    kpis: data.kpis,
    monthlyReceipts: data.monthlyReceipts,
    stockByYear: data.stockByYear,
    stockByMonth: data.stockByMonth,
    gapDays: data.gapDays,
    receiptDetail: strip(data.receiptDetail),
    stockDetail: strip(data.stockDetail),
  };
};

/**
 * Bốn con số KPI ở chế độ dữ liệu mẫu: lấy đúng 4 con số đã có trong file Excel,
 * không gọi ERP — để bật công tắc là cả dashboard đổi sang số mẫu, không trộn số thật.
 */
export const getDemoKpi = () => {
  const data = load();
  const pick = (id) => Number((data.kpis ?? []).find((kpi) => kpi.id === id)?.value ?? 0);
  return {
    demo: true,
    stock: pick('stock'),
    stockLots: 0,
    early: pick('early'),
    aged: pick('aged'),
    incoming: pick('incoming'),
  };
};

const FIELD = {
  receipts: ['style', 'matType', 'matNo', 'matName', 'pmcDate', 'supplyDate', 'rcvDate', 'po', 'status', 'gap'],
  stock: ['style', 'matLot', 'matType', 'matNo', 'matName', 'poWhDate', 'days', 'qty'],
};

/** Tổng của một tập dòng (dùng khi bảng chi tiết đang lọc theo tháng). */
const totalsOf = (type, rows) => {
  if (type === 'stock') {
    const nums = rows.map((row) => Number(row.days)).filter((n) => Number.isFinite(n));
    return {
      lots: rows.length,
      qty: rows.reduce((sum, row) => sum + (Number(row.qty) || 0), 0),
      daysAvg: nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : 0,
      daysMax: nums.length ? Math.max(...nums) : 0,
    };
  }
  const gaps = rows.map((row) => Number(row.gap)).filter((n) => Number.isFinite(n));
  return {
    rows: rows.length,
    early: rows.filter((row) => row.status === 'early').length,
    late: rows.filter((row) => row.status === 'late').length,
    earlyValue: gaps.filter((n) => n < 0).reduce((a, b) => a + b, 0),
    gapAvg: gaps.length ? Math.round((gaps.reduce((a, b) => a + b, 0) / gaps.length) * 10) / 10 : 0,
    gapMax: gaps.length ? Math.max(...gaps.map((n) => Math.abs(n))) : 0,
  };
};

/**
 * Một trang của bảng chi tiết: lọc theo tháng (yyyy-mm) hoặc theo năm (yyyy) và từ khoá rồi cắt trang.
 * Tháng dùng để bấm vào cột "PO nhận theo tháng", năm dùng để bấm vào vòng tròn "Giá trị tồn kho".
 */
export const getDetail = (type, { q = '', page = 1, pageSize = 50, month = '', matType = '', matGroup = '' } = {}) => {
  const data = load();
  const detail = type === 'stock' ? data.stockDetail : data.receiptDetail;
  const rows = detail?.rows ?? [];
  const needle = String(q).trim().toLowerCase();
  const fields = FIELD[type] ?? FIELD.receipts;
  const monthKey = String(month)
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^\d{4}(-\d{2})?$/.test(part))
    .join(',');
  const periods = monthKey ? monthKey.split(',') : [];
  const dateField = type === 'stock' ? 'poWhDate' : 'rcvDate';
  let filtered = needle
    ? rows.filter((row) => fields.some((field) => String(row[field] ?? '').toLowerCase().includes(needle)))
    : rows;
  if (periods.length) {
    filtered = filtered.filter((row) => {
      const value = String(row[dateField] ?? '');
      return periods.some((part) => value.startsWith(part));
    });
  }
  /* Bấm vào vòng tròn M1–M6 thì lọc thêm theo loại vật tư của nhóm đó. */
  const types = String(matType)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (types.length) {
    filtered = filtered.filter((row) => types.includes(String(row.matType ?? '')));
  }
  /* Nhóm hàng M1–M6 = 2 ký tự đầu của "Mã hàng" (cột Mã & tên hàng). */
  const groups = String(matGroup)
    .split(',')
    .map((part) => part.trim().toUpperCase())
    .filter((part) => /^M\d$/.test(part));
  if (groups.length) {
    filtered = filtered.filter((row) => groups.some((code) => String(row.matNo ?? '').toUpperCase().startsWith(code)));
  }
  const size = Math.min(Math.max(Number(pageSize) || 50, 10), 200);
  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(Number(page) || 1, 1), pages);
  const start = (current - 1) * size;
  return {
    type,
    month: monthKey,
    total,
    page: current,
    pages,
    pageSize: size,
    totals: monthKey ? totalsOf(type, filtered) : (detail?.totals ?? {}),
    rows: filtered.slice(start, start + size),
  };
};
