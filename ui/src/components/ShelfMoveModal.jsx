import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Search, X } from 'lucide-react';

import { api } from '../api.js';
import { useI18n } from '../lib/i18n.jsx';
import { formatDate, formatNumber } from '../lib/format.js';
import { WAREHOUSES, warehouseOfLoc } from '../lib/warehouse.js';

/** "GIF3-D4-2-7" → "D4-2-7": trong hộp thoại chỉ cần phần đọc được. */
const shortLoc = (loc) => String(loc ?? '').replace(/^GIF(?:3|10)-/, '');
/** Bỏ dấu cách / gạch nối khi so mã ô: gõ "d427" vẫn ra "D4-2-7". */
const squash = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** Chỉ dựng chừng này dòng một lúc — sơ đồ có cả nghìn ô, dựng hết thì hộp thoại ì. */
const PAGE = 80;

/**
 * Hộp thoại "Chuyển ô kệ" — MỚI CÓ GIAO DIỆN.
 * Người dùng chọn kho, tìm và chọn ô đích; nút "Chuyển" còn khoá để chờ nối với
 * phần xử lý ở máy chủ (bỏ khỏi ô cũ + xếp vào ô mới, giữ nguyên số lượng/ghi chú).
 */
export default function ShelfMoveModal({ entry, fromLoc, onClose }) {
  const { t } = useI18n();
  const [wh, setWh] = useState(() => warehouseOfLoc(fromLoc) || 'F3');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [pick, setPick] = useState('');
  const [limit, setLimit] = useState(PAGE);

  /* Đổi kho thì tải sơ đồ kho đó; ô đang chọn và ô tìm kiếm đặt lại từ đầu. */
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    setPick('');
    setQuery('');
    setLimit(PAGE);
    api.warehouse(wh, controller.signal)
      .then((result) => setData(result))
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message);
      });
    return () => controller.abort();
  }, [wh]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const cells = useMemo(() => data?.layout?.map?.cells ?? [], [data]);
  const slots = useMemo(() => data?.slots ?? {}, [data]);
  const fill = useMemo(() => data?.fill ?? {}, [data]);

  /* Ô đích hợp lệ: chưa có PO nào và chưa bị đánh dấu kín 100%. */
  const freeCells = useMemo(
    () => cells.filter((cell) => !(slots[cell.loc]?.length) && Number(fill[cell.loc] ?? 0) < 100),
    [cells, slots, fill],
  );

  const list = useMemo(() => {
    const needle = squash(query);
    const base = needle
      ? freeCells.filter((cell) => squash(cell.loc).includes(needle))
      : freeCells;
    return base
      .slice()
      .sort((a, b) => a.rack.localeCompare(b.rack, undefined, { numeric: true })
        || (a.layer - b.layer)
        || (a.slot - b.slot));
  }, [freeCells, query]);

  const shown = list.slice(0, limit);

  return (
    <div className="po-modal-root" role="presentation">
      <div className="po-modal-backdrop" onClick={onClose} />
      <div className="place-modal mv-modal" role="dialog" aria-modal="true" aria-label={t('wh.moveTitle')}>
        <div className="group-head">
          <div>
            <span className="pk-step-badge">{t('wh.moveBadge')}</span>
            <h2>{t('wh.moveTitle')}</h2>
            <em className="pk-step-sub">{entry?.po_no} · {entry?.mat_no}</em>
          </div>
          <div className="pk-whs" role="group" aria-label={t('wh.whPick')} title={t('wh.whPick')}>
            {WAREHOUSES.map((code) => (
              <button
                key={code}
                type="button"
                className="pk-wh"
                data-on={wh === code}
                aria-pressed={wh === code}
                onClick={() => setWh(code)}
              >
                {t('wh.whName', { wh: code })}
              </button>
            ))}
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label={t('wh.close')} title={t('wh.close')}>
            <X size={16} />
          </button>
        </div>

        <div className="mv-body">
          {/* Ô đang giữ PO này + thông tin hàng, để không chuyển nhầm mã. */}
          <div className="mv-from">
            <span className="mv-label">{t('wh.moveFrom')}</span>
            <code title={fromLoc}>{shortLoc(fromLoc)}</code>
            <span className="mv-mat">{entry?.mat_name}</span>
            {entry?.on && <span className="mv-on">{formatDate(entry.on)}</span>}
            {entry?.qty != null && (
              <span className="mv-qty">{formatNumber(entry.qty)} {entry.unit}</span>
            )}
          </div>

          <div className="mv-pick-head">
            <span className="mv-label">{t('wh.moveTo')}</span>
            <span className="mv-free">{t('wh.moveFree', { n: formatNumber(freeCells.length) })}</span>
            {pick && <code className="mv-picked" data-on="true">{shortLoc(pick)}</code>}
          </div>

          <label className="mv-search">
            <Search size={13} />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setLimit(PAGE);
              }}
              placeholder={t('wh.moveSearch')}
              aria-label={t('wh.moveSearch')}
            />
          </label>

          {error && <div className="mv-error">{error}</div>}
          {!data && !error && <div className="wh-empty">{t('wh.loading')}</div>}
          {data && list.length === 0 && <div className="wh-empty">{t('wh.moveEmptyList')}</div>}

          {data && list.length > 0 && (
            <div className="mv-list" role="listbox" aria-label={t('wh.moveTo')}>
              {shown.map((cell) => {
                const pct = Number(fill[cell.loc] ?? 0) || 0;
                return (
                  <button
                    key={cell.loc}
                    type="button"
                    role="option"
                    aria-selected={pick === cell.loc}
                    className="mv-opt"
                    data-on={pick === cell.loc}
                    onClick={() => setPick(cell.loc)}
                  >
                    <b>{shortLoc(cell.loc)}</b>
                    <span className="mv-opt-tags">
                      {pct > 0 && <em>{pct}%</em>}
                      <i>{t('wh.free')}</i>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {list.length > shown.length && (
            <button type="button" className="mv-more" onClick={() => setLimit((n) => n + PAGE)}>
              {t('wh.moveMore', { n: formatNumber(list.length - shown.length) })}
            </button>
          )}
        </div>

        <div className="place-foot">
          <div className="place-foot-btns">
            <em className="mv-pending">{t('wh.movePending')}</em>
            <button type="button" className="btn btn-ghost" onClick={onClose}>{t('wh.cancel')}</button>
            <button type="button" className="btn btn-primary" disabled title={t('wh.movePending')}>
              <ArrowRightLeft size={14} />
              {t('wh.moveConfirm')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
