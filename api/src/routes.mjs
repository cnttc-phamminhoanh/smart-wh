import { Router } from 'express';

import { requireAuth, requireWrite } from './auth.mjs';
import { getPoDetail, getPoList, searchGoodsTypes } from './po-service.mjs';
import { buildPoWorkbook } from './po-export.mjs';
import {
  MIN_PASSWORD_LENGTH,
  checkStoredPassword,
  getUserGroups,
  getUserLang,
  getUserRacks,
  getUserShelf,
  hasCustomPassword,
  listStoredRacks,
  sanitizeRacks,
  setPassword,
  setUserGroups,
  setUserLang,
  setUserRacks,
  setUserShelf,
  sanitizeShelf,
} from './user-store.mjs';
import * as accounts from './users.mjs';
import { config, useBiDatabase, useDatabase } from './config.mjs';
import { sqlData } from './data-mode.mjs';
import { getWarehouse, placeEntries, placementsByKey, placementsOfUser, removeEntries, setSlotFill } from './warehouse.mjs';
import { getDashboard, getDemoKpi, getDetail } from './dashboard.mjs';
import { warmReceipts } from './dashboard-receipts.mjs';
import { warmStock } from './dashboard-stock.mjs';
import { getKpiDetail, getKpiSummary } from './kpi.mjs';

/**
 * Nhóm mã / dãy kệ: đã nối SQL Server và đã tạo bảng swh.* thì đọc từ DB,
 * chưa sẵn sàng (demo hoặc chưa chạy script) thì dùng file JSON như trước.
 */
const sqlAccounts = async () => useDatabase && (await accounts.usersReady());

const groupsOf = async (user) => ((await sqlAccounts())
  ? accounts.getGroups(user.id)
  : getUserGroups(user.username));

const saveGroupsOf = async (user, list) => ((await sqlAccounts())
  ? accounts.setGroups(user.id, list)
  : setUserGroups(user.username, list));

const racksOf = async (user) => ((await sqlAccounts())
  ? accounts.getRacks(user.id)
  : getUserRacks(user.username));

const saveRacksOf = async (user, list) => ((await sqlAccounts())
  ? accounts.setRacks(user.id, list)
  : setUserRacks(user.username, list));

/**
 * Dãy kệ đã có người khác phụ trách → trả về Map code → tên người giữ.
 * Mỗi dãy kệ chỉ thuộc một tài khoản, người khác không chọn được nữa.
 */
const racksTakenByOthers = async (user) => {
  const byCode = new Map();
  if (await sqlAccounts()) {
    const rows = await accounts.listRackOwners();
    rows.forEach((row) => {
      if (row.userId !== user.id) byCode.set(row.code, row.name || row.username);
    });
    return byCode;
  }
  listStoredRacks().forEach((row) => {
    if (String(row.username).toLowerCase() === String(user.username).toLowerCase()) return;
    row.racks.forEach((code) => byCode.set(code, row.username));
  });
  return byCode;
};

export const apiRouter = Router();

apiRouter.use(requireAuth);

apiRouter.get('/goods-types', async (req, res) => {
  const items = await searchGoodsTypes({
    q: req.query.q ?? '',
    limit: req.query.limit ?? 20,
  });
  res.json({ items });
});

/** Nhóm mã NPL mà tài khoản đang đăng nhập đã cấu hình. */
apiRouter.get('/me/groups', async (req, res, next) => {
  try {
    res.json({
      groups: await groupsOf(req.user),
      customPassword: (await sqlAccounts()) ? true : hasCustomPassword(req.user.username),
    });
  } catch (error) {
    next(error);
  }
});

/** Lưu cấu hình nhóm mã cho tài khoản đang đăng nhập. */
apiRouter.put('/me/groups', requireWrite, async (req, res, next) => {
  try {
    const groups = await saveGroupsOf(req.user, req.body?.groups ?? []);
    res.json({ groups });
  } catch (error) {
    next(error);
  }
});

/** Đổi mật khẩu của tài khoản đang đăng nhập. */
apiRouter.post('/me/password', requireWrite, async (req, res, next) => {
  const username = req.user.username;
  const current = String(req.body?.currentPassword ?? '');
  const password = String(req.body?.newPassword ?? '');

  if (password.length < MIN_PASSWORD_LENGTH) {
    res.status(400).json({
      error: { code: 'PASSWORD_TOO_SHORT', message: `Mật khẩu mới cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự` },
    });
    return;
  }

  try {
    if (await sqlAccounts()) {
      await accounts.changePassword(req.user.id, current, password);
      res.json({ ok: true, custom: true });
      return;
    }

    const stored = checkStoredPassword(username, current);
    const currentOk = stored === null
      ? current === config.auth.password
      : stored;
    if (!currentOk) {
      res.status(400).json({
        error: { code: 'WRONG_PASSWORD', message: 'Mật khẩu hiện tại không đúng' },
      });
      return;
    }

    setPassword(username, password);
    res.json({ ok: true, custom: true });
  } catch (error) {
    if (error.status === 400) {
      res.status(400).json({ error: { code: error.code, message: error.message } });
      return;
    }
    next(error);
  }
});

/**
 * Kệ PO của một tài khoản: lấy hàng thật đang nằm trên kệ (wh_placements, cột placed_by)
 * làm gốc, ghép thêm danh sách đã lưu trong file để không mất những lần lên kệ rất cũ.
 */
const shelfOfUser = async (username) => {
  const map = new Map(getUserShelf(username).map((entry) => [entry.key, entry]));
  (await placementsOfUser(username)).forEach((entry, key) => {
    if (!map.has(key)) map.set(key, entry);
  });
  return [...map.values()].sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
};

/** Kệ PO của tài khoản đang đăng nhập: khoá + thời điểm + vị trí kệ trong kho (nếu đã lên kệ). */
apiRouter.get('/me/shelf', async (req, res) => {
  const shelf = await shelfOfUser(req.user.username);
  const locs = await placementsByKey();
  res.json({
    items: shelf.map(({ key, at }) => {
      const list = locs.get(key) || [];
      return {
        key,
        at,
        loc: list[0]?.loc ?? null,
        on: list[0]?.on || '',
        slots: list,
      };
    }),
    count: shelf.length,
  });
});

/** Toàn bộ ô kệ đang chứa một dòng PO (một PO có thể nằm nhiều ô). */
apiRouter.get('/warehouse/f3/slots', async (req, res, next) => {
  try {
    const key = String(req.query?.key || '').trim();
    if (!key) {
      res.status(400).json({ error: { code: 'BAD_KEY', message: 'Thiếu khoá PO.' } });
      return;
    }
    const map = await placementsByKey();
    res.json({ key, slots: map.get(key) || [] });
  } catch (error) {
    next(error);
  }
});

/** Lên kệ thêm PO / bỏ PO khỏi kệ trong cùng một lần gọi. */
apiRouter.put('/me/shelf', requireWrite, (req, res) => {
  const rawAdd = Array.isArray(req.body?.add) ? req.body.add : [];
  const removeKeys = new Set(
    (Array.isArray(req.body?.remove) ? req.body.remove : [])
      .map((key) => String(key ?? '').trim())
      .filter(Boolean),
  );

  const current = getUserShelf(req.user.username);
  const existing = new Set(current.map((entry) => entry.key));
  const added = sanitizeShelf(rawAdd).filter((entry) => !existing.has(entry.key));
  const next = [
    ...added,
    ...current.filter((entry) => !removeKeys.has(entry.key)),
  ];

  const shelf = setUserShelf(req.user.username, next);
  res.json({
    items: shelf.map(({ key, at }) => ({ key, at })),
    count: shelf.length,
    added: shelf.length - current.length + current.filter((entry) => removeKeys.has(entry.key)).length,
    removed: current.filter((entry) => removeKeys.has(entry.key)).length,
  });
});

/** Dãy kệ tài khoản tự khai báo là mình quản lý (dùng để gợi ý ô trống). */
apiRouter.get('/me/racks', async (req, res, next) => {
  try {
    const [racks, takenMap] = await Promise.all([racksOf(req.user), racksTakenByOthers(req.user)]);
    res.json({
      racks,
      taken: [...takenMap].map(([code, by]) => ({ code, by })),
    });
  } catch (error) {
    next(error);
  }
});

/** Lưu danh sách dãy kệ mình quản lý. Dãy kệ đã có người khác giữ thì từ chối. */
apiRouter.put('/me/racks', requireWrite, async (req, res, next) => {
  try {
    const wanted = sanitizeRacks(req.body?.racks ?? []);
    const taken = await racksTakenByOthers(req.user);
    const clash = wanted.filter((code) => taken.has(code));

    if (clash.length) {
      const detail = clash.map((code) => `${code} (${taken.get(code)})`).join(', ');
      throw accounts.httpError(
        409,
        'RACK_TAKEN',
        `Dãy kệ đã có người khác phụ trách: ${detail}. Nhờ người đó bỏ chọn trước khi bạn chọn.`,
      );
    }

    const racks = await saveRacksOf(req.user, wanted);
    res.json({ racks });
  } catch (error) {
    if (error?.number === 2601 || error?.number === 2627) {
      next(accounts.httpError(409, 'RACK_TAKEN', 'Dãy kệ vừa được người khác chọn. Vui lòng tải lại và thử lại.'));
      return;
    }
    next(error);
  }
});

/**
 * Ngôn ngữ chính: lưu trong cột swh.users.lang — đi theo tài khoản, không phụ thuộc
 * trình duyệt (xoá dữ liệu trình duyệt hay đổi máy vẫn giữ nguyên).
 * Chưa có bảng/cột thì dùng file JSON như trước; giá trị cũ trong file được chuyển
 * sang bảng ngay lần đọc đầu tiên để người dùng không phải chọn lại.
 */
const langOf = async (user) => {
  if (!user?.id) return getUserLang(user?.username) || '';
  if (await sqlAccounts()) {
    try {
      const stored = await accounts.getLang(user.id);
      if (stored) return stored;
      const legacy = getUserLang(user.username);
      if (legacy) await accounts.setLang(user.id, legacy);
      return legacy || '';
    } catch {
      /* cột chưa có (chưa chạy 21-user-lang.sql) */
    }
  }
  return getUserLang(user.username) || '';
};

const saveLangOf = async (user, code) => {
  if (user?.id && (await sqlAccounts())) {
    try {
      return await accounts.setLang(user.id, code);
    } catch {
      /* cột chưa có — ghi tạm vào file JSON */
    }
  }
  return setUserLang(user.username, code);
};

/** Ngôn ngữ chính của tài khoản: '' = chưa đặt (giao diện mặc định tiếng Trung). */
apiRouter.get('/me/lang', async (req, res, next) => {
  try {
    res.json({ lang: await langOf(req.user) });
  } catch (error) {
    next(error);
  }
});

/** Đặt ngôn ngữ chính — lần đăng nhập sau (và máy khác) dùng đúng ngôn ngữ này. */
apiRouter.put('/me/lang', requireWrite, async (req, res, next) => {
  const code = String(req.body?.lang ?? '').toLowerCase();
  if (!['vi', 'en', 'zh'].includes(code)) {
    res.status(400).json({ error: { code: 'BAD_LANG', message: 'Ngôn ngữ không hợp lệ' } });
    return;
  }
  try {
    res.json({ lang: await saveLangOf(req.user, code) });
  } catch (error) {
    next(error);
  }
});

/** Kho F3: sơ đồ kệ + hàng đang nằm trên từng ô. */
apiRouter.get('/warehouse/f3', async (req, res, next) => {
  try {
    const data = await getWarehouse();
    res.json({ ...data, canEdit: true });
  } catch (err) {
    next(err);
  }
});

/** Dashboard quản lý kho: 6 thẻ số liệu + 3 biểu đồ.
    "PO nhận theo tháng" và "Chi tiết nhập hàng" lấy thẳng từ ERP, phần còn lại từ file Excel. */
apiRouter.get('/dashboard', async (req, res, next) => {
  try {
    res.json(await getDashboard());
  } catch (err) {
    next(err);
  }
});

/** Một trang của bảng chi tiết nhập hàng / tồn kho (có tìm kiếm). */
apiRouter.get('/dashboard/detail', async (req, res, next) => {
  const type = req.query.type === 'stock' ? 'stock' : 'receipts';
  try {
    res.json(await getDetail(type, {
      q: req.query.q ?? '',
      page: req.query.page,
      pageSize: req.query.pageSize,
      month: req.query.month ?? '',
      matType: req.query.matType ?? '',
      matGroup: req.query.matGroup ?? '',
    }));
  } catch (err) {
    next(err);
  }
});

/** Bốn con số KPI của dashboard, tính từ dữ liệu mua hàng thật trong ERP. */
/* Câu tính KPI phải quét toàn bộ lịch sử mua hàng (~1,4 giây/lần).
   Giữ kết quả trong bộ nhớ và tính lại ngầm: khách mở dashboard luôn nhận số có sẵn ngay,
   số liệu cũ nhất chỉ 30 giây. */
let kpiCache = { at: 0, data: null, running: false };
const refreshKpi = () => {
  if (kpiCache.running) return;
  kpiCache = { ...kpiCache, running: true };
  getKpiSummary()
    .then((data) => {
      kpiCache = { at: Date.now(), data, running: false };
    })
    .catch(() => {
      kpiCache = { ...kpiCache, running: false };
    });
};

apiRouter.get('/dashboard/kpi', async (req, res, next) => {
  /* Chế độ dữ liệu mẫu: dùng 4 con số có sẵn trong file Excel, không đụng ERP. */
  if (!sqlData()) {
    res.json(getDemoKpi());
    return;
  }
  try {
    if (!kpiCache.data) {
      kpiCache = { at: Date.now(), data: await getKpiSummary(), running: false };
    } else if (Date.now() - kpiCache.at > 30000) {
      refreshKpi();
    }
    res.json(kpiCache.data);
  } catch (err) {
    kpiCache = { at: 0, data: null, running: false };
    next(err);
  }
});

/* Hâm nóng sẵn 4 con số KPI ngay sau khi máy chủ chạy: lần mở dashboard đầu tiên
   cũng không phải chờ câu truy vấn nặng. Lỗi thì bỏ qua, lần mở sau sẽ tính lại. */
setTimeout(() => { if (sqlData()) refreshKpi(); }, 4000);

/* Nạp trước bảng "Chi tiết nhập hàng" (6 tháng, ~18 nghìn dòng) để lần mở dashboard
   đầu tiên có số ngay, không phải chờ ERP. */
setTimeout(() => { if (sqlData()) warmReceipts(); }, 6000);

/* Nạp trước "Chi tiết tồn kho" + "Giá trị tồn kho theo năm" từ máy chủ BI — chạy sau
   cùng cho khỏi tranh đường truy vấn nặng của hai việc trên lúc máy chủ vừa bật. */
setTimeout(() => { if (useBiDatabase) warmStock(); }, 8000);

/** Bảng chi tiết mở ra khi bấm một thẻ KPI (tồn kho / giao sớm / tồn > 1 tháng / sắp về). */
apiRouter.get('/dashboard/kpi/detail', async (req, res, next) => {
  /* Chế độ dữ liệu mẫu: không có bảng chi tiết (bảng này tính từ ERP thật). */
  if (!sqlData()) {
    res.json({ demo: true, kind: req.query.kind ?? 'stock', total: 0, pages: 1, page: 1, totalAmount: 0, rows: [] });
    return;
  }
  try {
    res.json(await getKpiDetail({
      kind: req.query.kind ?? 'stock',
      q: req.query.q ?? '',
      page: req.query.page,
      pageSize: req.query.pageSize,
    }));
  } catch (err) {
    next(err);
  }
});

/** Xếp một nhóm PO lên một ô kệ của kho F3 (một lần cho cả nhóm). */
apiRouter.put('/warehouse/f3/place', requireWrite, async (req, res) => {
  try {
    const result = await placeEntries(req.body?.loc, req.body?.entries, req.user.username, req.body?.on);
    // PO vừa lên kệ cũng được ghi vào "kệ của tôi" để xem lại nhanh trong danh sách PO.
    const current = getUserShelf(req.user.username);
    const known = new Set(current.map((entry) => entry.key));
    const add = (Array.isArray(req.body?.entries) ? req.body.entries : [])
      .filter((entry) => entry?.key && !known.has(entry.key));
    if (add.length) {
      setUserShelf(req.user.username, [
        ...add.map((entry) => ({ key: entry.key, row: entry })),
        ...current,
      ]);
    }
    const warehouse = await getWarehouse();
    res.json({ ...result, warehouse: warehouse.stats });
  } catch (error) {
    if (error?.code === 'ONE_SLOT_ONLY') {
      res.status(409).json({ error: { code: error.code, message: error.message } });
      return;
    }
    if (error?.code === 'BAD_LOCATION' || error?.code === 'EMPTY' || error?.code === 'BAD_DATE') {
      res.status(400).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

/** Bỏ hàng khỏi ô kệ. */
apiRouter.put('/warehouse/f3/remove', requireWrite, async (req, res, next) => {
  try {
    const result = await removeEntries(req.body?.loc, req.body?.keys);
    const warehouse = await getWarehouse();
    res.json({ ...result, warehouse: warehouse.stats });
  } catch (err) {
    next(err);
  }
});

/** Mức độ đầy (%) của một ô kệ — người quản lý tự ước lượng. */
apiRouter.put('/warehouse/f3/fill', requireWrite, async (req, res) => {
  try {
    const result = await setSlotFill(req.body?.loc, req.body?.pct, req.user.username);
    res.json(result);
  } catch (error) {
    if (error?.code === 'BAD_LOCATION' || error?.code === 'BAD_PCT') {
      res.status(400).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

/** Danh sách PO. */
apiRouter.get('/po-list', async (req, res, next) => {
  const onShelf = req.query.shelf === '1';
  try {
    const result = await getPoList({
      userGroups: await groupsOf(req.user),
      q: req.query.q ?? '',
      type: req.query.type ?? '',
      ncc: req.query.ncc ?? '',
      page: req.query.page,
      pageSize: req.query.pageSize,
      sortBy: req.query.sortBy,
      sortDir: req.query.sortDir,
      shelf: onShelf,
      userShelf: onShelf ? await shelfOfUser(req.user.username) : [],
      // Danh sách thường: bỏ các PO đã lên kệ VÀ đã về đủ; PO còn nợ hàng vẫn hiện
      // kèm nhãn ô kệ để biết hàng đã nằm trên kệ rồi.
      placedKeys: onShelf ? null : await placementsByKey(),
      // Nút "PO chưa về đủ": chỉ giữ dòng có số tạm nhập < số lượng đặt.
      shortage: req.query.short === '1',
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

/* Xuất Excel đúng bộ lọc đang xem (q / type / nhóm mã của tài khoản / kệ PO). */
apiRouter.get('/po-export', async (req, res, next) => {
  const onShelf = req.query.shelf === '1';
  try {
    const { buffer, fileName } = await buildPoWorkbook({
      userGroups: await groupsOf(req.user),
      q: req.query.q ?? '',
      type: req.query.type ?? '',
      ncc: req.query.ncc ?? '',
      lang: req.query.lang ?? 'vi',
      shelf: onShelf,
      userShelf: onShelf ? await shelfOfUser(req.user.username) : [],
      shortage: req.query.short === '1',
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  } catch (error) {
    next(error);
  }
});

apiRouter.get('/po-detail', async (req, res) => {
  const row = await getPoDetail({
    poNo: String(req.query.poNo ?? '').trim(),
    matNo: String(req.query.matNo ?? '').trim(),
    poId: req.query.poId,
  });
  if (!row) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Không tìm thấy PO' } });
    return;
  }
  res.json({ row });
});
