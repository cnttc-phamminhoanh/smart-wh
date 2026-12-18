import { biQuery, biQueryAll, query } from './db.mjs';
import {
  DUE_WEEK_LOTS_SQL, EARLY_LOTS_SQL, FAIL_PANEL_SQL, KPI_SUMMARY_SQL, goodsNameSql,
} from './sql-text.mjs';
import { getAllStockRows } from './dashboard-stock.mjs';
import { WAREHOUSES, allLocCodes } from './warehouse.mjs';

/**
 * Sáu con số thẻ KPI trên dashboard quản lý kho.
 *
 * Tính bằng đúng câu SQL tổng hợp của khách (KPI_SUMMARY_SQL) — chạy một lần trên máy chủ
 * BI vì ở đó có bảng bi_stock và linked server [rds] trỏ về ERP:
 *  - empty    : ô kệ trống (tổng ô kệ theo sơ đồ F3 + F10 − số ô đang có hàng)
 *  - stock    : tổng giá trị tồn kho 101 (USD, mọi nhóm hàng, 4 năm gần nhất)
 *  - early    : giá trị lô về sớm ≥ 3 ngày trong 6 tháng gần nhất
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

/** Tổng số ô kệ đếm theo sơ đồ kho thật (F3 + F10) — sơ đồ là nguồn đúng, không dùng số cứng. */
const totalSlots = () => WAREHOUSES.reduce((sum, wh) => sum + allLocCodes(wh).size, 0);

/** Số ô kệ đang có hàng của từng kho (wh_placements). Lỗi thì coi như chưa ghi nhận. */
const usedSlotsByWarehouse = async () => {
  try {
    const rows = await query(`
      SELECT warehouse, COUNT(DISTINCT loc) AS used
      FROM swh.wh_placements WITH (NOLOCK)
      WHERE qty > 0
      GROUP BY warehouse`);
    const map = new Map();
    rows.forEach((row) => map.set(String(row.warehouse ?? '').toUpperCase(), Number(row.used) || 0));
    return map;
  } catch {
    return new Map();
  }
};

/** Sáu con số trên thẻ KPI, lấy từ câu SQL tổng hợp của khách. */
export const getKpiSummary = async () => {
  const [rows, used] = await Promise.all([biQuery(KPI_SUMMARY_SQL), usedSlotsByWarehouse()]);
  const row = rows[0] ?? {};
  const occupied = Number(row.occupied_slots ?? 0);
  return {
    empty: Math.max(0, totalSlots() - occupied),
    /* Từng kho: tổng ô kệ theo sơ đồ + số ô đang có hàng, để thẻ theo dõi được riêng F3 / F10. */
    slots: WAREHOUSES.map((code) => ({
      code,
      total: allLocCodes(code).size,
      used: used.get(String(code).toUpperCase()) ?? 0,
    })),
    occupied,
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

/* Thứ tự nhóm tuổi tồn kho của hàng lỗi — dùng khoá dịch ở giao diện. */
const AGE_KEYS = { 1: 'over3m', 2: 'm1to3', 3: 'over15d', 4: 'under15d', 5: 'total' };

/*
 * 6 nhóm giải pháp xử lý hàng lỗi: giao diện dịch theo khoá nên mỗi ngôn ngữ hiện đúng
 * tên của mình, không phải đọc chuỗi "Anh / Trung" gộp sẵn trong database.
 * Thứ tự này khớp đúng VALUES trong FAIL_PANEL_SQL.
 */
const PLAN_KEYS = { 1: 'aod', 2: 'rework', 3: 'replaced', 4: 'return', 5: 'scrap', 6: 'none' };

/* Từ khoá nhận diện nhóm giải pháp của từng lô — giữ y như điều kiện LIKE trong SQL. */
const SOLUTION_MATCHERS = [
  ['aod', /aod/i],
  ['rework', /rework/i],
  ['replaced', /replaced/i],
  ['return', /return to vendor/i],
  ['scrap', /scrap/i],
  ['none', /not yet/i],
];
const solutionKeyOf = (text) => {
  const value = String(text ?? '').trim();
  if (!value) return 'none';
  const hit = SOLUTION_MATCHERS.find(([, pattern]) => pattern.test(value));
  return hit ? hit[0] : '';
};

/**
 * Bảng + biểu đồ của thẻ "Số lô hàng lỗi chưa xử lý" — đúng câu SQL mới của khách (kho 154):
 * kế hoạch xử lý theo từng giải pháp, cảnh báo tuổi tồn kho, và danh sách chi tiết từng lô.
 * Một câu SQL trả 4 bảng nên phần nặng (đọc phiếu nhận bên ERP) chỉ chạy một lần.
 */
const loadFailPanel = async () => {
  const [planSet, ageSet, detailSet, countSet] = await biQueryAll(FAIL_PANEL_SQL);
  return {
    /* Tổng số lô lấy từ chính câu SQL này để thẻ, biểu đồ và bảng luôn bằng nhau. */
    total: Number(countSet?.[0]?.lots ?? 0),
    noSolution: Number(countSet?.[0]?.no_solution ?? 0),
    plan: (planSet ?? []).map((row) => ({
      sortNo: Number(row.sort_no) || 0,
      key: PLAN_KEYS[Number(row.sort_no)] ?? '',
      solution: String(row.solution ?? ''),
      lots: Number(row.so_lo) || 0,
    })),
    age: (ageSet ?? []).map((row) => ({
      sortNo: Number(row.sort_no) || 0,
      key: AGE_KEYS[Number(row.sort_no)] ?? '',
      lots: Number(row.so_lo) || 0,
    })),
    rows: (detailSet ?? []).map((row) => ({
      item: String(row.goods_name ?? ''),
      matNo: String(row.goods_no ?? ''),
      matLot: String(row.made_lot ?? ''),
      date: isoDate(row.stock_date),
      age: row.age === null || row.age === undefined ? null : Number(row.age),
      qty: num(row.qty),
      unit: String(row.unit_no ?? ''),
      usd: round2(row.end_usd),
      solution: String(row.solution ?? ''),
      solutionKey: solutionKeyOf(row.solution),
      style: String(row.cust_style ?? ''),
      buyer: String(row.cust_name ?? ''),
      category: String(row.effect_no ?? ''),
    })),
  };
};

/** Bảng lô lỗi giữ 5 phút trong bộ nhớ, bấm mở/đóng liên tục không phải chờ máy chủ. */
export const getFailPanel = () => getList('fail-panel', loadFailPanel);

const loadStockLots = async () => {
  const rows = await getAllStockRows();
  return rows.map((row) => ({
    style: row.style,
    matLot: row.matLot,
    matType: row.matType,
    matNo: row.matNo,
    matName: row.matName,
    whDate: row.poWhDate,
    noPin: Boolean(row.noPin),
    days: row.days,
    aged: row.aged,
    qty: row.qty,
    usd: row.usd,
    unit: row.unit ?? '',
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
    /* Thẻ lô lỗi có khung riêng (biểu đồ + 2 bảng); ở đây chỉ trả danh sách để không vỡ
       nếu còn chỗ gọi đường cũ. */
    rows = (await getFailPanel()).rows;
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
