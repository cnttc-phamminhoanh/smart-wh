import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  FlaskConical,
  KeyRound,
  LayoutDashboard,
  LogOut,
  SlidersHorizontal,
  Table2,
  Users,
  Warehouse,
} from 'lucide-react';

import LangSwitch from './LangSwitch.jsx';
import { useI18n } from '../lib/i18n.jsx';
import initialsOf from '../lib/initials.js';

export default function AppHeader({
  user,
  mode,
  section = 'list',
  groupCount = 0,
  rackCount = 0,
  onOpenWarehouse,
  onOpenList,
  onOpenDashboard,
  onOpenUsers,
  onOpenGroups,
  onOpenRacks,
  onChangePassword,
  onToggleDataMode,
  dataModeBusy = false,
  dataModeError = '',
  onLogout,
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  /* Hiện tên nhân viên (lấy từ emp_name), thiếu thì mới dùng mã đăng nhập */
  const label = user?.displayName?.trim() || user?.username || '?';
  /* Avatar lấy chữ cái của tên, không lấy số đầu của mã nhân viên */
  const initial = initialsOf(label);
  const isDemo = mode === 'demo';
  const inWarehouse = section === 'warehouse';
  const inDashboard = section === 'dashboard';
  const badge = inWarehouse
    ? t('header.badgeWh')
    : inDashboard
      ? t('db.badge')
      : section === 'users'
        ? t('users.badge')
        : t('header.badge');

  // Thanh chuyển trang: hiện ở mọi trang để khỏi phải mở menu tài khoản.
  // Quản lý tài khoản không còn là tab riêng — nằm trong menu tài khoản (chỉ admin).
  const tabs = [
    { id: 'list', label: t('user.poList'), Icon: Table2, go: onOpenList },
    { id: 'warehouse', label: t('user.warehouse'), Icon: Warehouse, go: onOpenWarehouse },
    { id: 'dashboard', label: t('db.tab'), Icon: LayoutDashboard, go: onOpenDashboard },
  ];

  // Bấm ra ngoài hoặc Esc thì đóng menu tài khoản.
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => {
      if (!wrapRef.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choose = (action) => () => {
    setOpen(false);
    action?.();
  };

  return (
    <header className="app-header">
      <div className="brand">
        <div className="brand-mark" aria-hidden="true">
          <img src="/mascot.png" alt="" />
        </div>
        <div className="brand-text">
          <h1 className="brand-title">
            Warehouse Management
            <span data-section={section}>{badge}</span>
          </h1>
          <p className="brand-sub">{t('header.sub')}</p>
        </div>
      </div>

      <nav className="app-tabs" role="tablist" aria-label={t('tabs.title')}>
        {tabs.map(({ id, label, Icon, go }) => {
          const on = section === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={on}
              className="app-tab"
              data-on={on}
              onClick={on ? undefined : go}
            >
              <Icon size={13} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <div className="header-right">
        {/* Chỉ hiện nhãn "Dữ liệu mẫu" khi chạy demo; chạy dữ liệu thật thì không
            để lộ thông tin hệ thống phía sau cho người dùng lạ. */}
        {isDemo && (
          <span className="mode-badge" data-mode="demo" title={t('header.demoTitle')}>
            <FlaskConical size={12} />
            <span className="dot" />
            {t('header.demo')}
          </span>
        )}

        <span className="header-slot" id="swh-header-slot" />

        <LangSwitch />

        <div className="user-menu-wrap" ref={wrapRef}>
          <button
            type="button"
            className="user-chip"
            data-open={open}
            onClick={() => setOpen((value) => !value)}
            title={t('user.menuTitle')}
            aria-haspopup="menu"
            aria-expanded={open}
          >
            <span className="avatar" data-two={initial.length > 1}>{initial}</span>
            <span className="user-chip-label">{label}</span>
            <ChevronDown size={13} className="user-caret" />
          </button>

          {open && (
            <div className="user-menu" role="menu">
              <div className="user-menu-head">
                <span className="avatar" data-two={initial.length > 1}>{initial}</span>
                <div>
                  <strong>{label}</strong>
                  <small>
                    {user?.displayName && user?.username && user.displayName !== user.username
                      ? user.username
                      : isDemo
                        ? t('header.demo')
                        : t('header.sub')}
                  </small>
                </div>
              </div>

              {/* Chuyển trang đã có thanh tab ở giữa header, nên menu tài khoản chỉ còn
                  các mục thiết lập: quản lý tài khoản (admin), cấu hình nhóm, đổi mật khẩu, đăng xuất. */}

              {user?.role === 'admin' && (
                <button type="button" role="menuitem" className="user-menu-item" onClick={choose(onOpenUsers)}>
                  <Users size={15} />
                  <span className="user-menu-label">{t('users.menu')}</span>
                </button>
              )}

              {/* Công tắc nguồn dữ liệu PO: ERP thật ⇄ dữ liệu mẫu (chỉ admin) */}
              {user?.role === 'admin' && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={isDemo}
                  className="user-menu-item is-switch"
                  onClick={onToggleDataMode}
                  disabled={dataModeBusy}
                  title={t('data.demoHint')}
                >
                  <FlaskConical size={15} />
                  <span className="user-menu-label">{t('data.demo')}</span>
                  <span className="switch" data-on={isDemo} aria-hidden="true">
                    <span className="switch-dot" />
                  </span>
                </button>
              )}
              {user?.role === 'admin' && dataModeError && (
                <p className="user-menu-error">{dataModeError}</p>
              )}

              {/* Cấu hình nhóm mã và dãy kệ nay nằm chung một hộp thoại, một mục menu là đủ.
                  Giữ đúng một hàng icon + chữ như mục Đổi mật khẩu cho đồng bộ; số lượng
                  nhóm/dãy hiện trong hộp thoại và ở tooltip. */}
              <button
                type="button"
                role="menuitem"
                className="user-menu-item"
                onClick={choose(onOpenGroups)}
                title={t('settings.summary', { g: groupCount, r: rackCount })}
              >
                <SlidersHorizontal size={15} />
                <span className="user-menu-label">{t('settings.title')}</span>
              </button>

              <button type="button" role="menuitem" className="user-menu-item" onClick={choose(onChangePassword)}>
                <KeyRound size={15} />
                <span className="user-menu-label">{t('user.password')}</span>
              </button>

              <div className="user-menu-sep" />

              <button type="button" role="menuitem" className="user-menu-item is-danger" onClick={choose(onLogout)}>
                <LogOut size={15} />
                <span className="user-menu-label">{t('header.logout')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
