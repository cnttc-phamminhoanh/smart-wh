import { biQuery, query } from './db.mjs';
import {
  DUE_WEEK_LOTS_SQL, EARLY_LOTS_SQL, FAIL_154_LOTS_SQL, FAIL_SNAPSHOT_LOTS_SQL,
  KPI_SUMMARY_SQL, goodsNameSql,
} from './sql-text.mjs';
import { getAllStockRows } from './dashboard-stock.mjs';

/**
 * Sáu con số thẻ KPI trên dashboard quản lý kho.
 *
 * Tính bằng đúng câu SQL tổng hợp của khách (KPI_SUMMARY_SQL) — chạy một lần trên máy chủ
 * BI vì ở đó có bảng bi_stock và linked server [rds] trỏ về ERP:
 *  - empty    : ô kệ trống (1.750 ô − số ô đang có hàng)
 *  - stock    : tổng giá trị tồn kho 101 (USD, mọi nhóm hàng, 4 năm gần nhất)
 *  - early    : giá trị lô về sớm ≥ 7 ngày trong 6 tháng gần nhất
 *  - aged     : phần tồn đã nằm kho hơn 30 ngày
 *  - fail     : số lô IQC FAIL (kho 154 + snapshot tháng trước)
 *  - incoming : số lô dự kiến về trong 7 ngày tới
 *
 * Bảng chi tiết khi bấm thẻ (getKpiDetail) lấy CÙNG nguồn với từng con số ở trên
 * (tồn kho → bi_stock, giao sớm / sắp về → phiếu mua hàng, fail → 154 + snapshot),
 * nên tổng của bảng luôn bằng số trên thẻ.
 */

export const KPI_KINDS = ['stock', 'early', 'aged', 'fail', 'incoming'];

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const num = (value) => Math.round((Number(value) || 0) * 100) / 100;

const isoDate = (value) => {
  if (!value) return '';
  if (typeof value === 'string') return value.slice(0, 10);
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return '';
  const pad = (v) => String(v).padStart(2, '0');
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
};

/** Sáu con số trên thẻ KPI, lấy từ câu SQL tổng hợp của khách. */
export const getKpiSummary = async () => {
  const rows = await biQuery(KPI_SUMMARY_SQL);
  const row = rows[0] ?? {};
  return {
    empty: Number(row.empty_slots ?? 0),
    stock: round2(row.stock_usd),
    early: round2(row.early_usd),
    aged: round2(row.stock_usd_over_1m),
    fail: Number(row.fail_lot_count ?? 0),
    incoming: Number(row.due_week_lot_count ?? 0),
    /* Câu SQL tổng hợp không trả số lô tồn; giao diện không dùng tới con số này. */
    stockLots: null,
  };
};

/* Danh sách chi tiết (giao sớm / sắp về / fail) tốn 1–3 giây mỗi lần chạy,
   giữ 5 phút trong bộ nhớ để bấm qua lại giữa các thẻ không phải chờ. */
const LIST_TTL = 5 * 60 * 1000;
const lists = new Map();

const getList = (key, loader) => {
  const hit = lists.get(key);
  if (hit?.value && Date.now() - hit.at < LIST_TTL) return Promise.resolve(hit.value);
  if (hit?.running) return hit.running;
  const running = loader().then((value) => {
    lists.set(key, { at: Date.now(), value, running: null });
    return value;
  }).catch((error) => {
    lists.set(key, { at: 0, value: hit?.value ?? null, running: null });
    throw error;
  });
  lists.set(key, { at: hit?.at ?? 0, value: hit?.value ?? null, running });
  return running;
};

const loadEarly = async () => {
  const raw = await query(EARLY_LOTS_SQL);
  return raw.map((row) => ({
    style: row.style ?? '',
    matNo: row.mat_no ?? '',
    matName: '',
    poNo: row.po_no ?? '',
    dueDate: isoDate(row.due_date),
    rcvDate: isoDate(row.rcv_date),
    qty: num(row.qty),
    unit: row.unit_no ?? '',
    amount: round2(row.amount),
    /* Giữ số chưa làm tròn để tổng của bảng khớp từng xu với số trên thẻ. */
    amountRaw: Number(row.amount) || 0,
    earlyDays: row.gap_days === null || row.gap_days === undefined
      ? null
      : Math.max(0, -Number(row.gap_days)),
  }));
};

const loadIncoming = async () => {
  const raw = await query(DUE_WEEK_LOTS_SQL);
  return raw.map((row) => ({
    matNo: row.mat_no ?? '',
    matName: '',
    poNo: row.po_no ?? '',
    dueDate: isoDate(row.due_date),
    qty: num(row.qty),
    unit: row.unit_no ?? '',
  }));
};

/* Danh sách giao sớm / sắp về không join bas_goods (chậm); tên hàng của 50 dòng đang
   hiện được tra riêng ở đây rồi nhớ lại 30 phút. */
const nameCache = new Map();
const NAME_TTL = 30 * 60 * 1000;

const fillNames = async (rows) => {
  const missing = [...new Set(rows.filter((row) => !row.matName).map((row) => row.matNo))];
  if (!missing.length) return rows;
  const stale = missing.filter((code) => {
    const hit = nameCache.get(code);
    return !hit || Date.now() - hit.at > NAME_TTL;
  });
  if (stale.length) {
    try {
      const found = await query(goodsNameSql(stale));
      found.forEach((row) => {
        nameCache.set(String(row.mat_no ?? ''), { at: Date.now(), name: String(row.mat_name ?? '') });
      });
    } catch {
      /* Tra tên lỗi thì để trống, không làm hỏng bảng chi tiết. */
    }
    stale.forEach((code) => {
      if (!nameCache.has(code)) nameCache.set(code, { at: Date.now(), name: '' });
    });
  }
  rows.forEach((row) => {
    if (!row.matName) row.matName = nameCache.get(row.matNo)?.name ?? '';
  });
  return rows;
};

const loadFail = async () => {
  const [from154, snapshot] = await Promise.all([
    biQuery(FAIL_154_LOTS_SQL),
    biQuery(FAIL_SNAPSHOT_LOTS_SQL),
  ]);
  const byPair = new Map();
  const key = (matNo, matLot) => `${matNo}|${matLot}`;

  snapshot.forEach((row) => {
    const matNo = String(row.mat_no ?? '');
    const matLot = String(row.mat_lot ?? '');
    byPair.set(key(matNo, matLot), {
      matNo,
      matLot,
      matName: String(row.mat_name ?? ''),
      qty: num(row.qty),
      source: 'snapshot',
    });
  });
  from154.forEach((row) => {
    const matNo = String(row.mat_no ?? '');
    const matLot = String(row.mat_lot ?? '');
    const cur = byPair.get(key(matNo, matLot));
    if (cur) {
      /* Lô vừa còn ở 154 vừa có trong snapshot: hiện số lượng kho 154, ghi rõ 2 nguồn. */
      byPair.set(key(matNo, matLot), { ...cur, qty: num(row.qty), source: 'both' });
      return;
    }
    byPair.set(key(matNo, matLot), { matNo, matLot, matName: '', qty: num(row.qty), source: '154' });
  });

  const rows = [...byPair.values()];
  await fillNames(rows);
  return rows.sort((a, b) => (a.matNo === b.matNo
    ? (a.matLot < b.matLot ? -1 : 1)
    : (a.matNo < b.matNo ? -1 : 1)));
};

const loadStockLots = async () => {
  const rows = await getAllStockRows();
  return rows.map((row) => ({
    style: row.style,
    matLot: row.matLot,
    matType: row.matType,
    matNo: row.matNo,
    matName: row.matName,
    whDate: row.poWhDate,
    days: row.days,
    aged: row.aged,
    qty: row.qty,
    usd: row.usd,
  }));
};

/**
 * Bảng chi tiết của một thẻ KPI.
 * Trả về cùng bộ khoá với cột mà giao diện khai báo cho từng loại thẻ.
 */
export const getKpiDetail = async ({ kind = 'stock', q = '', page = 1, pageSize = 50 } = {}) => {
  const wanted = KPI_KINDS.includes(kind) ? kind : 'stock';
  let rows = [];

  if (wanted === 'stock' || wanted === 'aged') {
    rows = await loadStockLots();
    if (wanted === 'aged') rows = rows.filter((row) => row.aged);
  } else if (wanted === 'early') {
    rows = await getList('early', loadEarly);
  } else if (wanted === 'fail') {
    rows = await getList('fail', loadFail);
  } else {
    rows = await getList('incoming', loadIncoming);
  }

  const needle = String(q).trim().toLowerCase();
  const filtered = needle
    ? rows.filter((row) => [row.style, row.matNo, row.matName, row.matLot, row.poNo]
      .some((value) => String(value ?? '').toLowerCase().includes(needle)))
    : rows;

  const size = Math.min(Math.max(Number(pageSize) || 50, 10), 200);
  const total = filtered.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(Number(page) || 1, 1), pages);
  const offset = (current - 1) * size;

  const totalAmount = wanted === 'early'
    ? round2(filtered.reduce((sum, row) => sum + (row.amountRaw ?? row.amount ?? 0), 0))
    : (wanted === 'stock' || wanted === 'aged'
      ? round2(filtered.reduce((sum, row) => sum + (row.usd ?? 0), 0))
      : 0);

  const pageRows = filtered.slice(offset, offset + size);
  if (wanted === 'early' || wanted === 'incoming') await fillNames(pageRows);

  /* Bỏ 2 khoá chỉ dùng để tính toán nội bộ khỏi dữ liệu gửi ra giao diện. */
  const stripRow = (row) => {
    const copy = { ...row };
    delete copy.amountRaw;
    delete copy.aged;
    return copy;
  };

  return {
    kind: wanted,
    total,
    pages,
    page: current,
    totalAmount,
    rows: pageRows.map(stripRow),
  };
};
