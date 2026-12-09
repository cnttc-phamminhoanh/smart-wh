import { query } from './db.mjs';
import { STOCK_DETAIL_SQL } from './sql-text.mjs';

/**
 * Bảng "Chi tiết tồn kho" + biểu đồ "Giá trị tồn kho theo năm" lấy thẳng từ ERP (bi_stock).
 *
 * Vì sao nạp một lần rồi giữ trong bộ nhớ:
 * - Chỉ một câu SQL cho cả hai khối, nên bấm một vòng tròn M1–M6 là lọc ngay trên dữ liệu
 *   đã có, không hỏi lại SQL Server; số trên biểu đồ và tổng của bảng chi tiết luôn khớp.
 * - Bản cũ quá 10 phút thì trả ngay bản đang có và cập nhật ngầm phía sau.
 * - Máy chủ vừa chạy thì nạp trước (xem warmStock) để lần mở dashboard đầu tiên có số sẵn.
 * - Truy vấn lỗi (thiếu quyền, sai tên bảng...) thì nhớ 1 phút mới thử lại, tránh mỗi lần
 *   mở dashboard lại ném thêm một câu SQL hỏng xuống ERP.
 */
const TTL = 10 * 60 * 1000;
const FAIL_TTL = 60 * 1000;

let cache = { at: 0, rows: null, chart: null, totals: null, running: null, failAt: 0, error: null };

const pad = (value) => String(value).padStart(2, '0');

/* Cột ngày của SQL Server trả về Date theo UTC — đọc bằng getUTC* để ra đúng ngày. */
const toDay = (value) => {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return '';
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
};

const toNumber = (value) => {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const normalize = (row) => ({
  /* bi_stock không có cột Style; giữ khoá rỗng để bảng chi tiết dùng chung một khuôn dòng. */
  style: '',
  matLot: String(row.mat_lot ?? ''),
  matType: String(row.mat_type ?? ''),
  matNo: String(row.mat_no ?? ''),
  matName: String(row.mat_name ?? ''),
  poWhDate: toDay(row.po_wh_date),
  days: Math.trunc(toNumber(row.stock_days)),
  qty: toNumber(row.stock_qty),
  usd: toNumber(row.stock_usd),
  group: String(row.mat_group ?? '').toUpperCase(),
  year: Number(row.wh_year) || 0,
});

/* Dòng nằm lâu nhất lên trước, đúng thứ tự câu SQL gốc: Stock Days giảm dần → mã hàng → số lô. */
const byOldest = (a, b) => {
  if (a.days !== b.days) return b.days - a.days;
  if (a.matNo !== b.matNo) return a.matNo < b.matNo ? -1 : 1;
  return a.matLot < b.matLot ? -1 : a.matLot > b.matLot ? 1 : 0;
};

/**
 * Biểu đồ: mỗi nhóm mã (M1–M6) × mỗi năm một con số USD.
 * Cùng cách tính với "group by left(goods_no,2), year(stock_in_date), sum(end_usd)"
 * nhưng cộng ngay trên danh sách dòng đã nạp, khỏi chạy thêm câu SQL thứ hai.
 */
const chartFromRows = (rows) => {
  const byKey = new Map();
  rows.forEach((row) => {
    if (!row.group || !row.year) return;
    const key = `${row.group}|${row.year}`;
    byKey.set(key, (byKey.get(key) ?? 0) + row.usd);
  });
  return [...byKey.entries()]
    .map(([key, usd]) => {
      const [group, year] = key.split('|');
      return { group, year: Number(year), usd: Math.round(usd * 100) / 100 };
    })
    .sort((a, b) => (a.group === b.group ? b.year - a.year : a.group < b.group ? -1 : 1));
};

/** Dòng chân bảng chi tiết tồn kho: số lô, tổng số lượng, số ngày tồn trung bình / lớn nhất. */
const totalsFromRows = (rows) => {
  let qtySum = 0;
  let daySum = 0;
  let dayMax = 0;
  rows.forEach((row) => {
    qtySum += row.qty;
    daySum += row.days;
    if (row.days > dayMax) dayMax = row.days;
  });
  return {
    lots: rows.length,
    qty: qtySum,
    daysAvg: rows.length ? Math.round((daySum / rows.length) * 10) / 10 : 0,
    daysMax: dayMax,
  };
};

const fetchRows = async () => {
  const raw = await query(STOCK_DETAIL_SQL);
  // SQL không có ORDER BY (sắp xếp trên ERP tốn thêm thời gian); sắp tại đây.
  return raw.map(normalize).sort(byOldest);
};

/** Nạp mới (hoặc nạp lại). Gọi trùng thì dùng chung một lượt. */
export const refreshStock = () => {
  if (cache.running) return cache.running;
  if (cache.failAt && Date.now() - cache.failAt < FAIL_TTL) {
    return Promise.reject(cache.error ?? new Error('stock query failed'));
  }
  cache.running = fetchRows()
    .then((rows) => {
      cache = {
        at: Date.now(),
        rows,
        chart: chartFromRows(rows),
        totals: totalsFromRows(rows),
        running: null,
        failAt: 0,
        error: null,
      };
      return rows;
    })
    .catch((error) => {
      cache = { ...cache, running: null, failAt: Date.now(), error };
      throw error;
    });
  return cache.running;
};

const ensureCache = async () => {
  if (cache.rows) {
    if (Date.now() - cache.at > TTL) refreshStock().catch(() => {});
    return cache;
  }
  await refreshStock();
  return cache;
};

/** Dòng chi tiết tồn kho đang có; tự nạp nếu chưa có. */
export const getStockRows = async () => (await ensureCache()).rows;

/** Số cho dashboard: danh sách dòng, biểu đồ theo năm, dòng chân bảng. */
export const getStockSummary = async () => {
  const { rows, chart, totals } = await ensureCache();
  return { rows, chart, totals };
};

/** Chỉ biểu đồ theo năm. */
export const getStockByYear = async () => (await ensureCache()).chart;

/** Nạp trước sau khi máy chủ chạy để lần mở dashboard đầu tiên không phải chờ. */
export const warmStock = () => refreshStock().catch(() => {});
