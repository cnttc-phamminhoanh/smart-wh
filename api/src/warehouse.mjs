import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { useDatabase } from './config.mjs';
import { currentDataMode } from './data-mode.mjs';
import { query } from './db.mjs';

/**
 * Kho F3 — sơ đồ kệ + hàng đang nằm trên từng ô kệ.
 *
 * Sơ đồ (dãy nào, mấy tầng, mỗi tầng mấy ô, dãy đó để nhóm hàng gì) sinh từ file
 * Excel "货架编码及分类摆放.xlsx" bằng `python tools/build-warehouse-f3.py`
 * → `api/data/warehouse-f3.json`. File đó chỉ đọc, vì đây là cấu trúc kho thật.
 *
 * Hàng đang nằm trên kệ và mức đầy từng ô lưu trong SQL Server (bảng
 * `swh.wh_placements` và `swh.wh_slot_fill`, tạo bằng `api/sql/setup/13-warehouse-tables.sql`).
 * Chưa tạo bảng (hoặc chạy không có DB) thì tạm ghi ra `api/data/warehouse-placements.json`
 * để app vẫn dùng được ngay.
 *
 * Mỗi ô kệ là một mã, ví dụ `GIF3-A1-1-05` = kho F3, dãy A1, tầng 1, ô 5.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const LAYOUT_FILE = path.join(here, '..', 'data', 'warehouse-f3.json');
const PLACE_FILE = path.join(here, '..', 'data', 'warehouse-placements.json');

export const WAREHOUSE = 'F3';
export const LOC_PATTERN = /^GIF3-[A-G]\d{1,2}-\d{1,2}-\d{1,3}$/;
const MAX_ENTRIES_PER_SLOT = 40;
const MAX_KEYS_PER_CALL = 300;

let layoutCache = { at: 0, data: null };

/** Sơ đồ kệ F3 (đọc lại khi file cấu hình đổi). */
export const getLayout = () => {
  const stat = fs.statSync(LAYOUT_FILE);
  if (layoutCache.data && layoutCache.at === stat.mtimeMs) return layoutCache.data;
  const data = JSON.parse(fs.readFileSync(LAYOUT_FILE, 'utf8'));
  layoutCache = { at: stat.mtimeMs, data };
  return data;
};

/** Tập hợp mọi mã ô kệ hợp lệ, dùng để chặn mã bịa. */
export const allLocCodes = () => {
  if (codeCache) return codeCache;
  const layout = getLayout();
  const codes = new Set();
  // Sơ đồ vẽ theo toạ độ (map.cells) là nguồn đúng: vài dãy khuyết ô so với số tầng × số ô.
  if (Array.isArray(layout?.map?.cells) && layout.map.cells.length) {
    layout.map.cells.forEach((cell) => {
      if (cell?.loc) codes.add(String(cell.loc).toUpperCase());
    });
    codeCache = codes;
    return codes;
  }
  layout.zones.forEach((zone) => {
    zone.racks.forEach((rack) => {
      for (let layer = 1; layer <= rack.layers; layer += 1) {
        for (let slot = 1; slot <= rack.slots; slot += 1) {
          codes.add(`GIF3-${rack.code}-${layer}-${slot}`);
        }
      }
    });
  });
  codeCache = codes;
  return codes;
};
let codeCache = null;

/* --------------------------- Lưu bằng SQL Server --------------------------- */

/** Bảng đã được tạo chưa. Chưa có thì dùng file JSON; mỗi phút kiểm tra lại. */
let sqlReady = false;
let checkedAt = 0;
const tablesReady = async () => {
  /* Chế độ dữ liệu mẫu: luôn đọc file mẫu, không đọc bảng thật. */
  if (currentDataMode() !== 'db') return false;
  if (!useDatabase) return false;
  if (sqlReady) return true;
  if (Date.now() - checkedAt < 60000) return false;
  checkedAt = Date.now();
  try {
    const rows = await query(`
      SELECT OBJECT_ID(N'swh.wh_placements', N'U') AS placements,
             OBJECT_ID(N'swh.wh_slot_fill', N'U') AS fill`);
    sqlReady = Boolean(rows[0]?.placements && rows[0]?.fill);
  } catch {
    sqlReady = false;
  }
  return sqlReady;
};

/**
 * Cot "placed_on" (ngay len ke thuc te) moi duoc them bang sql/setup/14-placement-date.sql.
 * Chua chay script thi app van chay binh thuong, chi la khong ghi/khong doc duoc ngay nay.
 */
let dateCol = null;
let dateCheckedAt = 0;
const dateColReady = async () => {
  /* Có cột rồi thì nhớ luôn; chưa có thì mỗi phút hỏi lại — chạy script 14 xong
     không phải khởi động lại máy chủ. */
  if (dateCol === true) return true;
  if (dateCol === false && Date.now() - dateCheckedAt < 60000) return false;
  dateCheckedAt = Date.now();
  try {
    const rows = await query(`SELECT COL_LENGTH(N'swh.wh_placements', N'placed_on') AS len`);
    dateCol = Number(rows[0]?.len ?? 0) > 0;
  } catch {
    dateCol = false;
  }
  return dateCol;
};

/**
 * 4 cột chi tiết (số cuộn, số thùng, màu sắc, ghi chú) được thêm bằng
 * api/sql/setup/16-placement-details.sql. Chưa chạy script thì app vẫn chạy,
 * chỉ là không lưu / không đọc được mấy trường này.
 */
let detailCols = null;
let detailCheckedAt = 0;
const detailColsReady = async () => {
  if (detailCols === true) return true;
  if (detailCols === false && Date.now() - detailCheckedAt < 60000) return false;
  detailCheckedAt = Date.now();
  try {
    const rows = await query(`SELECT COL_LENGTH(N'swh.wh_placements', N'roll_qty') AS len`);
    detailCols = Number(rows[0]?.len ?? 0) > 0;
  } catch {
    detailCols = false;
  }
  return detailCols;
};

const DETAIL_COLS = 'roll_qty, box_qty, color, note';

const isoDay = (value) => {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '';
};

/** Ngay len ke: client gui 'yyyy-mm-dd'; bo trong thi lay hom nay (gio may chu). */
const normalizeDay = (value) => {
  const text = String(value ?? '').trim();
  if (!text) {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }
  const bad = () => {
    const error = new Error('Ngay len ke khong hop le (dinh dang yyyy-mm-dd)');
    error.code = 'BAD_DATE';
    return error;
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw bad();
  const date = new Date(text + 'T00:00:00');
  if (Number.isNaN(date.getTime())) throw bad();
  const year = Number(text.slice(0, 4));
  if (year < 2000 || year > 2100) throw bad();
  return text;
};

const rowToEntry = (row) => ({
  key: row.entry_key,
  po_no: row.po_no ?? '',
  po_id: row.po_id ?? null,
  mat_no: row.mat_no ?? '',
  mat_name: row.mat_name ?? '',
  qty: row.qty === null || row.qty === undefined ? null : Number(row.qty),
  unit: row.unit ?? '',
  rolls: row.roll_qty === null || row.roll_qty === undefined ? null : Number(row.roll_qty),
  boxes: row.box_qty === null || row.box_qty === undefined ? null : Number(row.box_qty),
  color: row.color ?? '',
  note: row.note ?? '',
  at: row.placed_at instanceof Date ? row.placed_at.toISOString() : row.placed_at,
  on: isoDay(row.placed_on) || isoDay(row.placed_at),
  by: row.placed_by ?? '',
});

const sqlSlots = async () => {
  const onCol = (await dateColReady()) ? 'placed_on' : 'CAST(NULL AS date)';
  const detail = (await detailColsReady()) ? `, ${DETAIL_COLS}` : '';
  const rows = await query(`
    SELECT loc, entry_key, po_no, po_id, mat_no, mat_name, qty, unit, placed_at, ${onCol} AS placed_on, placed_by${detail}
    FROM swh.wh_placements
    WHERE warehouse = @w
    ORDER BY loc, placed_at DESC`, { w: WAREHOUSE });
  const slots = {};
  rows.forEach((row) => {
    if (!slots[row.loc]) slots[row.loc] = [];
    slots[row.loc].push(rowToEntry(row));
  });
  return slots;
};

const sqlFill = async () => {
  const rows = await query(
    'SELECT loc, pct FROM swh.wh_slot_fill WHERE warehouse = @w AND pct > 0',
    { w: WAREHOUSE },
  );
  return Object.fromEntries(rows.map((row) => [row.loc, Number(row.pct)]));
};

/** Bỏ mức đầy của những ô không còn hàng (tránh hiện "ô đầy" mà trống). */
const sqlDropEmptyFill = () => query(`
  DELETE f FROM swh.wh_slot_fill f
  WHERE f.warehouse = @w
    AND NOT EXISTS (
      SELECT 1 FROM swh.wh_placements p
      WHERE p.warehouse = f.warehouse AND p.loc = f.loc)`, { w: WAREHOUSE });

/* ------------------------------ Lưu bằng file ------------------------------ */

/**
 * Đọc file dự phòng: `{ F3: { <mã ô>: [hàng…] }, fill: { F3: { <mã ô>: phần trăm } } }`.
 */
const readStore = () => {
  try {
    const parsed = JSON.parse(fs.readFileSync(PLACE_FILE, 'utf8'));
    const store = parsed && typeof parsed === 'object' ? parsed : {};
    const f3 = store[WAREHOUSE];
    const fillAll = store.fill && typeof store.fill === 'object' ? store.fill : {};
    const fill = fillAll[WAREHOUSE] && typeof fillAll[WAREHOUSE] === 'object' ? fillAll[WAREHOUSE] : {};
    return {
      f3: f3 && typeof f3 === 'object' && !Array.isArray(f3) ? f3 : {},
      fill,
    };
  } catch {
    return { f3: {}, fill: {} };
  }
};

const writeStore = ({ f3, fill }) => {
  fs.mkdirSync(path.dirname(PLACE_FILE), { recursive: true });
  const tmp = `${PLACE_FILE}.tmp`;
  const payload = {
    [WAREHOUSE]: f3 ?? {},
    fill: { [WAREHOUSE]: fill ?? {} },
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, PLACE_FILE);
};

/* --------------------------------- Dùng chung -------------------------------- */

const cleanText = (value, max = 160) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Số lượng nhập tay (cuộn / thùng): bỏ trống thì null, có nhập thì phải là số không âm. */
const asQty = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

const assertLoc = (rawLoc) => {
  const code = cleanText(rawLoc, 40).toUpperCase();
  if (!allLocCodes().has(code)) {
    const error = new Error('Mã ô kệ không có trong sơ đồ kho F3');
    error.code = 'BAD_LOCATION';
    throw error;
  }
  return code;
};

const asKeys = (rawKeys) => (Array.isArray(rawKeys) ? rawKeys : [])
  .slice(0, MAX_KEYS_PER_CALL)
  .map((key) => cleanText(key, 200))
  .filter(Boolean);

/** Một dòng hàng nằm trong ô kệ. */
const sanitizeEntry = (raw, username, placedOn = '') => {
  const entry = raw && typeof raw === 'object' ? raw : {};
  const key = cleanText(entry.key, 200);
  const poNo = cleanText(entry.po_no, 80);
  if (!key || !poNo) return null;
  return {
    key,
    po_no: poNo,
    po_id: Number.isFinite(Number(entry.po_id)) ? Number(entry.po_id) : null,
    mat_no: cleanText(entry.mat_no, 120),
    mat_name: cleanText(entry.mat_name, 300),
    qty: Number.isFinite(Number(entry.qty)) ? Number(entry.qty) : null,
    unit: cleanText(entry.unit, 20),
    rolls: asQty(entry.rolls),
    boxes: asQty(entry.boxes),
    color: cleanText(entry.color, 50),
    note: cleanText(entry.note, 200),
    at: new Date().toISOString(),
    on: placedOn || '',
    by: cleanText(username, 60),
  };
};

/** Toàn bộ hàng đang nằm trên kệ, kèm thống kê nhanh cho đầu trang. */
export const getWarehouse = async () => {
  const layout = getLayout();
  const useSql = await tablesReady();

  let slots;
  let fill;
  if (useSql) {
    slots = await sqlSlots();
    fill = await sqlFill();
  } else {
    const store = readStore();
    slots = {};
    Object.entries(store.f3).forEach(([loc, list]) => {
      if (Array.isArray(list) && list.length) slots[loc] = list;
    });
    fill = store.fill;
  }

  let used = 0;
  let entries = 0;
  Object.values(slots).forEach((list) => {
    used += 1;
    entries += list.length;
  });

  const totalSlots = Array.isArray(layout?.map?.cells) && layout.map.cells.length
    ? layout.map.cells.length
    : layout.slots;

  return {
    layout,
    slots,
    // Bật được ô "ngày lên kệ" chưa: bản SQL cần chạy sql/setup/14-placement-date.sql trước.
    dateReady: useSql ? await dateColReady() : true,
    // Chỉ trả về ô đang có phần trăm > 0 cho nhẹ payload.
    fill: Object.fromEntries(Object.entries(fill).filter(([, pct]) => Number(pct) > 0)),
    stats: {
      slots: totalSlots,
      used,
      free: totalSlots - used,
      entries,
    },
  };
};

/** Đặt mức độ đầy (%) cho một ô kệ. 0 = xoá đánh dấu. */
export const setSlotFill = async (rawLoc, rawPct, username = '') => {
  const code = assertLoc(rawLoc);
  const pct = Math.round(Number(rawPct));
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    const error = new Error('Phần trăm phải trong khoảng 0–100');
    error.code = 'BAD_PCT';
    throw error;
  }

  if (await tablesReady()) {
    await query(
      'DELETE FROM swh.wh_slot_fill WHERE warehouse = @w AND loc = @loc',
      { w: WAREHOUSE, loc: code },
    );
    if (pct > 0) {
      await query(`
        INSERT INTO swh.wh_slot_fill (warehouse, loc, pct, updated_by, updated_at)
        VALUES (@w, @loc, @pct, @by, sysutcdatetime())`,
      { w: WAREHOUSE, loc: code, pct, by: cleanText(username, 60) });
    }
  } else {
    const store = readStore();
    const fill = { ...store.fill };
    if (pct > 0) fill[code] = pct;
    else delete fill[code];
    writeStore({ f3: store.f3, fill });
  }

  return { loc: code, pct: pct > 0 ? pct : 0 };
};

/** Xếp một nhóm PO vào một ô kệ. Trả về ô kệ sau khi xếp. */
export const placeEntries = async (rawLoc, rawEntries, username = '', placedOn = '') => {
  const code = assertLoc(rawLoc);
  const on = normalizeDay(placedOn);
  const incoming = (Array.isArray(rawEntries) ? rawEntries : [])
    .slice(0, MAX_KEYS_PER_CALL)
    .map((entry) => sanitizeEntry(entry, username, on))
    .filter(Boolean);
  if (!incoming.length) {
    const error = new Error('Chưa chọn PO nào để lên kệ');
    error.code = 'EMPTY';
    throw error;
  }

  if (await tablesReady()) {
    const onCol = (await dateColReady()) ? 'placed_on' : 'CAST(NULL AS date)';
    const before = await query(
      'SELECT entry_key FROM swh.wh_placements WHERE warehouse = @w AND loc = @loc',
      { w: WAREHOUSE, loc: code },
    );
    const known = new Set(before.map((row) => row.entry_key));
    const added = incoming.filter((entry) => !known.has(entry.key)).length;

    const keysJson = JSON.stringify(incoming.map((entry) => entry.key));
    const rowsJson = JSON.stringify(incoming);
    // Chỉ dọn đúng ô đang xếp: một PO có thể nằm nhiều ô (hàng về nhiều đợt).
    // Việc rút khỏi ô cũ do màn hình "Lên kệ" tự gọi /remove trước khi xếp ô mới.
    await query(`
      DELETE FROM swh.wh_placements
      WHERE warehouse = @w AND loc = @loc
        AND entry_key IN (SELECT value FROM OPENJSON(@keys))`,
    { w: WAREHOUSE, loc: code, keys: keysJson });

    const hasDate = await dateColReady();
    const hasDetail = await detailColsReady();
    const detailInsert = hasDetail ? `, ${DETAIL_COLS}` : '';
    const detailSelect = hasDetail ? ', j.roll_qty, j.box_qty, j.color, j.note' : '';
    const detailJson = hasDetail
      ? `,
        roll_qty  decimal(18,3) '$.rolls',
        box_qty   decimal(18,3) '$.boxes',
        color     varchar(50)  '$.color',
        note      nvarchar(200) '$.note'`
      : '';
    try {
      await query(`
      INSERT INTO swh.wh_placements
        (warehouse, loc, entry_key, po_no, po_id, mat_no, mat_name, qty, unit, placed_by, placed_at${hasDate ? ', placed_on' : ''}${detailInsert})
      SELECT @w, @loc, j.entry_key, j.po_no, j.po_id, j.mat_no, j.mat_name, j.qty, j.unit, @by, sysutcdatetime()${hasDate ? ', j.placed_on' : ''}${detailSelect}
      FROM OPENJSON(@rows) WITH (
        entry_key varchar(200) '$.key',
        po_no     varchar(80)  '$.po_no',
        po_id     int          '$.po_id',
        mat_no    varchar(120) '$.mat_no',
        mat_name  nvarchar(300) '$.mat_name',
        qty       decimal(18,3) '$.qty',
        unit      varchar(20)  '$.unit',
        placed_on date         '$.on'${detailJson}
      ) j`,
      { w: WAREHOUSE, loc: code, rows: rowsJson, by: cleanText(username, 60) });
    } catch (error) {
      /* 2601/2627 = trùng khoá: chỉ mục ux_wh_placements_key vẫn còn, mỗi PO chỉ 1 ô. */
      if (error?.number === 2601 || error?.number === 2627) {
        const conflict = new Error('PO này đang nằm ở ô khác. Chạy api/sql/setup/15-multi-slot.sql để cho phép một PO nằm nhiều ô.');
        conflict.code = 'ONE_SLOT_ONLY';
        throw conflict;
      }
      throw error;
    }

    // Giữ tối đa 40 dòng mới nhất mỗi ô.
    await query(`
      ;WITH extra AS (
        SELECT warehouse, loc, entry_key
        FROM swh.wh_placements
        WHERE warehouse = @w AND loc = @loc
        ORDER BY placed_at DESC
        OFFSET @max ROWS
      )
      DELETE p FROM swh.wh_placements p
      INNER JOIN extra e
        ON e.warehouse = p.warehouse AND e.loc = p.loc AND e.entry_key = p.entry_key`,
    { w: WAREHOUSE, loc: code, max: MAX_ENTRIES_PER_SLOT });

    const rows = await query(`
      SELECT loc, entry_key, po_no, po_id, mat_no, mat_name, qty, unit, placed_at, ${onCol} AS placed_on, placed_by${hasDetail ? `, ${DETAIL_COLS}` : ''}
      FROM swh.wh_placements
      WHERE warehouse = @w AND loc = @loc
      ORDER BY placed_at DESC`, { w: WAREHOUSE, loc: code });
    return {
      loc: code,
      items: rows.map(rowToEntry),
      added,
      skipped: incoming.length - added,
    };
  }

  const store = readStore();
  const current = Array.isArray(store.f3[code]) ? store.f3[code] : [];
  const known = new Set(current.map((entry) => entry.key));
  const added = incoming.filter((entry) => !known.has(entry.key));
  const next = [...added, ...current].slice(0, MAX_ENTRIES_PER_SLOT);
  store.f3[code] = next;
  writeStore(store);
  return { loc: code, items: next, added: added.length, skipped: incoming.length - added.length };
};

/**
 * Bỏ hàng khỏi ô kệ (theo khoá PO).
 * - Có `loc`: chỉ bỏ trong ô đó.
 * - Không có `loc`: bỏ ở mọi ô (dùng khi bấm "Bỏ khỏi kệ" trên danh sách PO
 *   mà không biết hàng đang nằm ở ô nào).
 */
export const removeEntries = async (rawLoc, rawKeys) => {
  const code = cleanText(rawLoc, 40).toUpperCase();
  const keys = asKeys(rawKeys);
  if (!keys.length) return { loc: code, items: [], removed: 0 };

  if (await tablesReady()) {
    const keysJson = JSON.stringify(keys);
    const result = await query(`
      DELETE FROM swh.wh_placements
      WHERE warehouse = @w
        AND (@loc = '' OR loc = @loc)
        AND entry_key IN (SELECT value FROM OPENJSON(@keys));
      SELECT @@ROWCOUNT AS removed;`,
    { w: WAREHOUSE, loc: code, keys: keysJson });
    const removed = Number(result?.[0]?.removed ?? 0);

    await sqlDropEmptyFill();

    let items = [];
    if (code) {
      const onCol = (await dateColReady()) ? 'placed_on' : 'CAST(NULL AS date)';
      const detail = (await detailColsReady()) ? `, ${DETAIL_COLS}` : '';
      const rows = await query(`
        SELECT loc, entry_key, po_no, po_id, mat_no, mat_name, qty, unit, placed_at, ${onCol} AS placed_on, placed_by${detail}
        FROM swh.wh_placements
        WHERE warehouse = @w AND loc = @loc
        ORDER BY placed_at DESC`, { w: WAREHOUSE, loc: code });
      items = rows.map(rowToEntry);
    }
    return { loc: code, items, removed };
  }

  const store = readStore();
  const slots = store.f3;

  if (!code) {
    let removed = 0;
    Object.entries(slots).forEach(([slotCode, list]) => {
      if (!Array.isArray(list)) return;
      const next = list.filter((entry) => !keys.includes(entry.key));
      removed += list.length - next.length;
      if (next.length) slots[slotCode] = next;
      else {
        delete slots[slotCode];
        delete store.fill[slotCode];
      }
    });
    if (removed) writeStore(store);
    return { loc: '', items: [], removed };
  }

  const current = Array.isArray(slots[code]) ? slots[code] : [];
  const next = current.filter((entry) => !keys.includes(entry.key));
  const removed = current.length - next.length;
  if (next.length) slots[code] = next;
  else {
    delete slots[code];
    // Ô hết hàng thì mức đầy cũng về 0 cho khỏi hiểu nhầm.
    delete store.fill[code];
  }
  if (removed) writeStore(store);
  return { loc: code, items: next, removed };
};

/** Vị trí kệ của từng PO, dùng để hiện cạnh số PO trong bảng. */
/* key -> danh sách mọi ô kệ mà PO đang nằm (một PO có thể chia nhiều ô),
   sắp theo lần lên kệ sớm nhất. Dùng cho popup chi tiết PO. */
export const placementsByKey = async () => {
  const map = new Map();

  if (await tablesReady()) {
    const onCol = (await dateColReady()) ? 'placed_on' : 'CAST(NULL AS date) AS placed_on';
    const rows = await query(
      `SELECT loc, entry_key, placed_at, placed_by, ${onCol}
         FROM swh.wh_placements WHERE warehouse = @w ORDER BY placed_at ASC`,
      { w: WAREHOUSE },
    );
    rows.forEach((row) => {
      if (!row.entry_key) return;
      const list = map.get(row.entry_key) || [];
      list.push({
        loc: row.loc,
        on: isoDay(row.placed_on) || isoDay(row.placed_at) || '',
        by: row.placed_by || '',
      });
      map.set(row.entry_key, list);
    });
    return map;
  }

  const { f3 } = readStore();
  Object.entries(f3).forEach(([loc, list]) => {
    if (!Array.isArray(list)) return;
    list.forEach((entry) => {
      if (!entry?.key) return;
      const items = map.get(entry.key) || [];
      items.push({ loc, on: entry.on || '', by: entry.by || '' });
      map.set(entry.key, items);
    });
  });
  return map;
};

/**
 * Các PO một tài khoản đã tự xếp lên kệ — đọc thẳng cột `placed_by` trong wh_placements.
 *
 * Danh sách "PO đã lên kệ" trước đây chỉ dựa vào file user-settings.json, nên hễ file đó
 * không được ghi (đổi máy, deploy lại, hoặc lên kệ bằng tài khoản khác) là kệ hiện trống
 * dù hàng vẫn nằm trên kệ trong bảng thật. Nay lấy bảng thật làm gốc.
 */
export const placementsOfUser = async (username) => {
  const who = cleanText(username, 60);
  const map = new Map();
  if (!who) return map;

  if (await tablesReady()) {
    const onCol = (await dateColReady()) ? 'placed_on' : 'CAST(NULL AS date)';
    const detail = (await detailColsReady()) ? `, ${DETAIL_COLS}` : '';
    const rows = await query(`
      SELECT loc, entry_key, po_no, po_id, mat_no, mat_name, qty, unit, placed_at,
             ${onCol} AS placed_on, placed_by${detail}
      FROM swh.wh_placements
      WHERE warehouse = @w AND placed_by = @by
      ORDER BY placed_at ASC`, { w: WAREHOUSE, by: who });
    rows.forEach((row) => {
      if (!row.entry_key || map.has(row.entry_key)) return;
      const entry = rowToEntry(row);
      map.set(row.entry_key, { key: row.entry_key, at: entry.on || entry.at || '', row: entry });
    });
    return map;
  }

  const { f3 } = readStore();
  Object.entries(f3).forEach(([loc, list]) => {
    if (!Array.isArray(list)) return;
    list.forEach((entry) => {
      if (!entry?.key || map.has(entry.key)) return;
      if (cleanText(entry.by, 60) !== who) return;
      map.set(entry.key, { key: entry.key, at: entry.on || entry.at || '', row: { ...entry, loc } });
    });
  });
  return map;
};

export const locMapByKey = async () => {
  /* key -> { loc, on }: cho danh sach PO biet ca o ke lan ngay len ke thuc te,
     khong phai mo so do kho roi bam vao tung o moi xem duoc ngay. */
  const map = new Map();

  if (await tablesReady()) {
    const onCol = (await dateColReady()) ? 'placed_on' : 'CAST(NULL AS date) AS placed_on';
    const rows = await query(
      `SELECT loc, entry_key, placed_at, ${onCol} FROM swh.wh_placements WHERE warehouse = @w ORDER BY placed_at ASC`,
      { w: WAREHOUSE },
    );
    rows.forEach((row) => {
      if (!row.entry_key || map.has(row.entry_key)) return;
      map.set(row.entry_key, { loc: row.loc, on: isoDay(row.placed_on) || isoDay(row.placed_at) || '' });
    });
    return map;
  }

  const { f3 } = readStore();
  Object.entries(f3).forEach(([loc, list]) => {
    if (!Array.isArray(list)) return;
    list.forEach((entry) => {
      if (!entry?.key || map.has(entry.key)) return;
      map.set(entry.key, { loc, on: entry.on || '' });
    });
  });
  return map;
};
