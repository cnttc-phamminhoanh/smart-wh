import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from './api.js';
import { shelfKeyOf } from './lib/shelf.js';
import { useI18n } from './lib/i18n.jsx';
import useAutoRefresh from './lib/useAutoRefresh.js';
import AppHeader from './components/AppHeader.jsx';
import FilterBar from './components/FilterBar.jsx';
import StatsBar from './components/StatsBar.jsx';
import PoTable from './components/PoTable.jsx';
import PoDetailDrawer from './components/PoDetailDrawer.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import ChangePasswordModal from './components/ChangePasswordModal.jsx';
import ShelfPlaceModal from './components/ShelfPlaceModal.jsx';
import WarehousePage from './components/WarehousePage.jsx';
import DashboardPage from './components/DashboardPage.jsx';
import UsersPage from './components/UsersPage.jsx';

export default function PoListPage({ user, mode, onModeChange, onLogout }) {
  const { t } = useI18n();
  const [groups, setGroups] = useState([]);
  /* Cấu hình nhóm mã + dãy kệ dùng chung một hộp thoại: settings = null | 'groups' | 'racks' */
  const [settings, setSettings] = useState(null);
  const [myRacks, setMyRacks] = useState([]);
  // Không tự mở hộp thoại đổi mật khẩu khi vừa đăng nhập — người dùng tự vào menu tài khoản để đổi.
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [typeText, setTypeText] = useState('');
  const [keyword, setKeyword] = useState('');
  const [applied, setApplied] = useState({
    q: '',
    type: '',
    ncc: 'all',
    page: 1,
    pageSize: 50,
    sortBy: 'mat_no',
    sortDir: 'asc',
    shelf: false,
  });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [forceAll, setForceAll] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  /* Lần làm mới ngầm riêng của bảng PO: không kéo theo trang kho / dashboard đang ẩn */
  const [softToken, setSoftToken] = useState(0);
  const requestId = useRef(0);
  /* Làm mới ngầm (tự động / quay lại tab) không bật trạng thái "đang tải" để bảng không nhấp nháy */
  const silentRef = useRef(false);

  // Kệ PO: danh sách khoá PO người dùng tự chọn + các dòng đang tick trên bảng.
  // Chọn dòng lưu kèm dữ liệu dòng (Map khoá → dòng) để tick ở nhiều trang vẫn lên kệ đủ.
  const [shelfKeys, setShelfKeys] = useState([]);
  const [shelfLocs, setShelfLocs] = useState(() => new Map());
  const [selected, setSelected] = useState(() => new Map());
  const [shelfBusy, setShelfBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [dataModeBusy, setDataModeBusy] = useState(false);
  const [dataModeError, setDataModeError] = useState('');
  const [placeItems, setPlaceItems] = useState(null);
  const [view, setView] = useState('list');
  /* Tab đã mở thì giữ luôn trong DOM (chỉ ẩn đi) để chuyển qua lại không phải tải lại dữ liệu → hết giật */
  const [openedViews, setOpenedViews] = useState(() => new Set(['list']));
  const shelfKeyLookup = useMemo(() => new Set(shelfKeys), [shelfKeys]);

  useEffect(() => {
    setOpenedViews((prev) => (prev.has(view) ? prev : new Set(prev).add(view)));
  }, [view]);

  // Nhóm mã đã cấu hình cho tài khoản này (quyết định phạm vi danh sách PO).
  useEffect(() => {
    const controller = new AbortController();
    api.myGroups(controller.signal)
      .then((result) => setGroups(result.groups ?? []))
      .catch(() => setGroups([]));
    return () => controller.abort();
  }, [reloadToken]);

  // Kệ PO đã lưu của tài khoản (kèm vị trí kệ trong kho F3 nếu đã lên kệ).
  useEffect(() => {
    const controller = new AbortController();
    api.myShelf(controller.signal)
      .then((result) => {
        const items = result.items ?? [];
        setShelfKeys(items.map((item) => item.key));
        setShelfLocs(new Map(items.filter((item) => item.loc).map((item) => [item.key, { loc: item.loc, on: item.on || '', slots: item.slots || [] }])));
      })
      .catch(() => {
        setShelfKeys([]);
        setShelfLocs(new Map());
      });
    return () => controller.abort();
  }, [reloadToken]);

  // Dãy kệ tài khoản tự khai báo là mình quản lý (dùng cho gợi ý ô trống).
  useEffect(() => {
    const controller = new AbortController();
    api.myRacks(controller.signal)
      .then((result) => setMyRacks(result.racks ?? []))
      .catch(() => setMyRacks([]));
    return () => controller.abort();
  }, [reloadToken]);

  // Thông báo nhỏ sau khi lên kệ / bỏ khỏi kệ, tự tắt sau vài giây.
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const controller = new AbortController();
    const current = ++requestId.current;
    const silent = silentRef.current;
    silentRef.current = false;

    if (!silent) setLoading(true);
    setError('');

    api.poList(applied, controller.signal)
      .then((result) => {
        if (current !== requestId.current) return;
        setData(result);
      })
      .catch((err) => {
        if (controller.signal.aborted || err.name === 'AbortError') return;
        if (err.status === 401) {
          onLogout();
          return;
        }
        if (current === requestId.current) setError(err.message);
      })
      .finally(() => {
        if (current === requestId.current && !silent) setLoading(false);
      });

    return () => controller.abort();
  }, [applied, reloadToken, softToken, onLogout]);

  /* Dữ liệu ERP có thêm dòng mới thì tự hiện, không phải bấm "Tải lại":
     quay lại tab/cửa sổ là làm mới ngay, đang xem thì 30 giây làm mới một lần. */
  const softReload = useCallback(() => {
    silentRef.current = true;
    setSoftToken((value) => value + 1);
  }, []);
  useAutoRefresh(softReload, { intervalMs: 30000, enabled: view === 'list' });

  // Ô trên cùng: lọc theo Loại NPL, xét toàn bộ dữ liệu (không giới hạn 30 ngày).
  const searchType = useCallback((value) => {
    setTypeText(value);
    setApplied((current) => ({ ...current, type: value, page: 1 }));
  }, []);

  const clearType = useCallback(() => {
    setTypeText('');
    setApplied((current) => ({ ...current, type: '', page: 1 }));
  }, []);

  // Ô trong bảng: tìm PO / mã hàng / Item Type / nhóm mã, chỉ trong 30 ngày gần nhất.
  const searchKeyword = useCallback((value) => {
    setKeyword(value);
    setApplied((current) => ({ ...current, q: value, page: 1 }));
  }, []);

  const clearKeyword = useCallback(() => {
    setKeyword('');
    setApplied((current) => ({ ...current, q: '', page: 1 }));
  }, []);

  // Chip cạnh tiêu đề: lọc theo ngày NCC trả lời (Hôm nay / Ngày mai / Trễ 1–2 tuần / Sắp tới 1–2 tuần).
  const changeNcc = useCallback((ncc) => {
    setApplied((current) => ({ ...current, ncc: ncc || 'all', page: 1 }));
  }, []);

  const saveGroups = (next) => {
    setGroups(next);
    setSettings(null);
    setApplied((current) => ({ ...current, page: 1 }));
    setReloadToken((value) => value + 1);
  };

  const saveRacks = (next) => {
    setMyRacks(next);
    setSettings(null);
  };

  const sort = (key) => {
    setApplied((current) => ({
      ...current,
      page: 1,
      sortBy: key,
      sortDir: current.sortBy === key && current.sortDir === 'asc' ? 'desc' : 'asc',
    }));
  };

  const changePage = (page) => {
    setApplied((current) => ({ ...current, page: Math.max(1, page) }));
  };

  const changePageSize = (pageSize) => {
    setApplied((current) => ({ ...current, pageSize, page: 1 }));
  };

  /* ------------------------------ Kệ PO ------------------------------ */

  const toggleSelect = useCallback((key, row) => {
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(key)) next.delete(key);
      else next.set(key, row);
      return next;
    });
  }, []);

  const toggleSelectPage = useCallback((rows, allPicked) => {
    setSelected((current) => {
      const next = new Map(current);
      rows.forEach((row) => {
        const key = shelfKeyOf(row);
        if (allPicked) next.delete(key);
        else next.set(key, row);
      });
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelected(new Map()), []);

  const toggleShelfMode = useCallback(() => {
    setSelected(new Map());
    setApplied((current) => ({ ...current, shelf: !current.shelf, page: 1 }));
  }, []);

  /** Mở hộp thoại chọn ô kệ kho F3 cho các PO đang tick. */
  const addToShelf = () => {
    const rows = [...selected.values()].filter(Boolean);
    if (!rows.length || shelfBusy) return;
    setPlaceItems(rows);
  };

  /** Xếp xong: cập nhật lại kệ + danh sách, hiện thông báo. */
  const placed = (result) => {
    setPlaceItems(null);
    setSelected(new Map());
    setNotice(t('wh.done', { n: result.added, loc: result.loc }));
    setReloadToken((value) => value + 1);
  };

  const removeFromShelf = async () => {
    const keys = [...selected.keys()];
    if (!keys.length || shelfBusy) return;
    setShelfBusy(true);
    try {
      await api.removeFromShelfSlot('', keys);
      const result = await api.saveShelf({ remove: keys });
      setShelfKeys((result.items ?? []).map((item) => item.key));
      setSelected(new Map());
      setNotice(t('shelf.removed', { n: result.removed ?? keys.length }));
      setReloadToken((value) => value + 1);
    } catch {
      setNotice(t('shelf.saveFailed'));
    } finally {
      setShelfBusy(false);
    }
  };

  /* Bật/tắt dữ liệu mẫu: đổi tại chỗ, giữ nguyên tab và bộ lọc đang xem — không tải lại cả trang */
  const toggleDataMode = async () => {
    if (dataModeBusy) return;
    const next = mode === 'demo' ? 'db' : 'demo';
    setDataModeBusy(true);
    setDataModeError('');
    try {
      const result = await api.adminSetDataMode(next);
      onModeChange?.(result?.mode ?? next);
      // Nạp lại bảng PO từ nguồn mới ở chế độ ngầm: bảng cũ giữ nguyên cho tới khi có dữ liệu mới
      setDetail(null);
      setSelected(new Map());
      setApplied((current) => (current.page === 1 ? current : { ...current, page: 1 }));
      silentRef.current = true;
      setSoftToken((value) => value + 1);
    } catch (error) {
      setDataModeError(error?.message || t('data.failed'));
    } finally {
      setDataModeBusy(false);
    }
  };

  return (
    <div className="shell">
      <div className="page">
        <AppHeader
          user={user}
          mode={mode}
          section={{
            wh: 'warehouse',
            db: 'dashboard',
            users: 'users',
          }[view] ?? 'list'}
          groupCount={groups.length}
          shelfCount={shelfLocs.size}
          rackCount={myRacks.length}
          onOpenWarehouse={() => setView('wh')}
          onOpenList={() => setView('list')}
          onOpenDashboard={() => setView('db')}
          onOpenUsers={() => setView('users')}
          onOpenGroups={() => setSettings('groups')}
          onOpenRacks={() => setSettings('racks')}
          onChangePassword={() => setPasswordOpen(true)}
          onToggleDataMode={toggleDataMode}
          dataModeBusy={dataModeBusy}
          dataModeError={dataModeError}
          onLogout={onLogout}
        />

        <div className="app-view" hidden={view !== 'list'}>
          <FilterBar
            value={typeText}
            onSearch={searchType}
            onClear={clearType}
            groups={groups}
            busy={loading && Boolean(data)}
          />

          <StatsBar stats={data?.stats} loading={loading && !data} />

          <PoTable
            data={data}
            loading={loading}
            error={error}
            applied={applied}
            groups={groups}
            forceAll={forceAll}
            keyword={keyword}
            onSearchKeyword={searchKeyword}
            onClearKeyword={clearKeyword}
            onNcc={changeNcc}
            onToggleAll={() => setForceAll((value) => !value)}
            onSort={sort}
            onRow={setDetail}
            onPage={changePage}
            onPageSize={changePageSize}
            onRetry={() => setReloadToken((value) => value + 1)}
            onClearSearch={clearKeyword}
            mode={data?.mode ?? mode}
            selected={selected}
            shelfKeys={shelfKeyLookup}
            shelfLocs={shelfLocs}
            shelfCount={shelfKeys.length}
            shelfMode={Boolean(applied.shelf)}
            shelfBusy={shelfBusy}
            notice={notice}
            onToggleSelect={toggleSelect}
            onToggleSelectPage={toggleSelectPage}
            onShelfAdd={addToShelf}
            onShelfRemove={removeFromShelf}
            onClearSelection={clearSelection}
            onToggleShelfMode={toggleShelfMode}
          />
        </div>

        {openedViews.has('wh') && (
          <div className="app-view" hidden={view !== 'wh'}>
            <WarehousePage reloadKey={reloadToken} active={view === 'wh'} dataMode={mode} />
          </div>
        )}

        {openedViews.has('db') && (
          <div className="app-view" hidden={view !== 'db'}>
            <DashboardPage onOpenWarehouse={() => setView('wh')} active={view === 'db'} dataMode={mode} />
          </div>
        )}

        {user?.role === 'admin' && openedViews.has('users') && (
          <div className="app-view" hidden={view !== 'users'}>
            <UsersPage user={user} active={view === 'users'} />
          </div>
        )}
      </div>

      {placeItems && (
        <ShelfPlaceModal
          items={placeItems}
          onClose={() => setPlaceItems(null)}
          onDone={placed}
        />
      )}

      {detail && (
        <PoDetailDrawer
          row={detail}
          onClose={() => setDetail(null)}
          onPutaway={(row) => {
            /* Đóng chi tiết rồi mở hộp chọn ô kệ kho F3, giống nút "Lên kệ" ngoài danh sách */
            setDetail(null);
            setPlaceItems([row]);
          }}
        />
      )}
      {settings && (
        <SettingsModal
          tab={settings}
          groups={groups}
          racks={myRacks}
          onSaveGroups={saveGroups}
          onSaveRacks={saveRacks}
          onClose={() => setSettings(null)}
        />
      )}
      {passwordOpen && <ChangePasswordModal onClose={() => setPasswordOpen(false)} />}
    </div>
  );
}
