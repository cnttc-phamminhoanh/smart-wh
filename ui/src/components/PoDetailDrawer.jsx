import { useEffect, useState } from 'react';
import { X, Copy, ClipboardCheck, Boxes, CalendarDays } from 'lucide-react';

import StatusBadge from './StatusBadge.jsx';
import { api } from '../api.js';
import { shelfKeyOf } from '../lib/shelf.js';
import MatCode from './MatCode.jsx';
import {
  formatNumber,
  formatDate,
  formatDateTime,
  formatPercent,
  formatUsd,
  gapLabel,
  gapTone,
  gapNote,
} from '../lib/format.js';
import { useI18n } from '../lib/i18n.jsx';

/** Số lượng kèm đơn vị tính ngay sau số (PCS, M, KG…), đơn vị nhỏ và nhạt hơn. */
const formatQty = (qty, unit) => (
  <>
    {formatNumber(qty)}
    {unit ? <i className="qty-unit">{unit}</i> : null}
  </>
);

function Field({ label, value, mono = false, strong = false }) {
  const empty = value === null || value === undefined || value === '' || value === '–';
  return (
    <div className="field-item">
      <div className="field-key">{label}</div>
      <div
        className={[
          'field-val',
          mono ? 'mono' : '',
          strong ? 'strong' : '',
          empty ? 'dim' : '',
        ].filter(Boolean).join(' ')}
      >
        {empty ? '–' : value}
      </div>
    </div>
  );
}

export default function PoDetailDrawer({ row, onClose, onPutaway }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [putawayHint, setPutawayHint] = useState(false);
  /* null = đang tải, [] = chưa lên kệ */
  const [slots, setSlots] = useState(null);
  const slotKey = row ? shelfKeyOf(row) : '';

  useEffect(() => {
    if (!slotKey) return undefined;
    let alive = true;
    setSlots(null);
    api
      .slotsOf(slotKey)
      .then((result) => {
        if (alive) setSlots(Array.isArray(result?.slots) ? result.slots : []);
      })
      .catch(() => {
        if (alive) setSlots([]);
      });
    return () => {
      alive = false;
    };
  }, [slotKey]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  useEffect(() => {
    setCopied(false);
    setPutawayHint(false);
  }, [row]);

  if (!row) return null;

  const poQty = Number(row.po_qty ?? 0);
  const received = Number(row.temp_rcv_qty ?? 0);
  const percent = poQty > 0 ? Math.min(Math.round((received / poQty) * 100), 100) : 0;
  const failValue = Number(row.r_total_fail_qty ?? 0);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(row.po_no);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="po-modal-root" role="dialog" aria-modal="true" aria-label={t('drawer.aria', { po: row.po_no })}>
      <div className="po-modal-backdrop" onClick={onClose} aria-hidden="true" />

      <div className="po-modal">
        <header className="po-modal-head">
          <div style={{ minWidth: 0 }}>
            <div className="drawer-eyebrow">{t('drawer.eyebrow')}</div>
            <h3 className="po-modal-title">{row.po_no}</h3>
            <div className="po-modal-sub">
              <span>ID #{row.po_id}</span>
              <span aria-hidden="true">·</span>
              <StatusBadge status={row.status_po} />
            </div>
          </div>
          <button type="button" className="btn-icon po-modal-close" onClick={onClose} aria-label={t('drawer.closeAria')}>
            <X size={17} />
          </button>
        </header>

        <div className="po-modal-body">
          <div className="hero-card">
            <h4 className="hero-item">{row.mat_name || '—'}</h4>
            <div className="hero-meta">
              <MatCode code={row.mat_no} />
              <span className="mat-type">{row.mat_type || '—'}</span>
              <span className="type-desc">{row.mat_type_desc}</span>
            </div>
          </div>

          {/* 4 con số chính gom vào 1 dải, chỉ ngăn bằng đường kẻ mảnh cho gọn mắt */}
          <div className="po-stats">
            <div className="po-stat">
              <span className="po-stat-key">{t('col.qty')}</span>
              <b className="po-stat-val">{formatQty(row.po_qty, row.po_unit_no)}</b>
            </div>
            <div className="po-stat">
              <span className="po-stat-key">{t('col.tempRcvQty')}</span>
              <b className="po-stat-val">{formatQty(row.temp_rcv_qty, row.temp_rcv_unit_no)}</b>
              <span className="po-stat-sub">{percent}% {t('drawer.ofPo')}</span>
            </div>
            <div className="po-stat" data-tone={failValue > 0 ? 'bad' : 'ok'}>
              <span className="po-stat-key">{t('col.failQty')}</span>
              <b className="po-stat-val">{formatNumber(row.total_fail_qty)}</b>
              <span className="po-stat-sub">{t('col.failPct')} {formatPercent(row.r_total_fail_qty)}</span>
            </div>
            <div className="po-stat">
              <span className="po-stat-key">{t('col.tempRcvUsdShort')}</span>
              <b className="po-stat-val">{formatUsd(row.temp_rcv_usd)}</b>
            </div>
          </div>

          <div className="po-modal-grid">
            <section className="detail-section">
              <h5>{t('drawer.dates')}</h5>
              <div className="field-grid">
                <Field label={t('col.poDate')} value={formatDate(row.po_date)} />
                <Field label={t('col.tempRcvDate')} value={formatDateTime(row.temp_rcv_date)} />
                <Field label={t('col.supplierDate')} value={formatDate(row.su_reply_date)} />
                <Field label={t('col.pmcDate')} value={formatDate(row.pmc_date)} />
              </div>
            </section>

            <section className="detail-section">
              <h5>{t('drawer.gapTitle')}</h5>
              <div className="po-gap-list">
                {[
                  { id: 'su', label: t('col.gap'), value: row.late_date, kind: 'su', received: Boolean(row.temp_rcv_date) },
                  { id: 'pmc', label: t('col.pmcGap'), value: row.gap_pmc_date, kind: 'pmc', received: true },
                ].map((gap) => (
                  <div className="po-gap-row" key={gap.id}>
                    <span className="po-gap-key">{gap.label}</span>
                    <span className="pill-gap" data-tone={gapTone(gap.value)}>{gapLabel(gap.value)}</span>
                    <span className="po-gap-note">{gapNote(gap.value, { kind: gap.kind, received: gap.received }) || '—'}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Ô kệ thực tế: một PO có thể nằm nhiều ô, mỗi ô một ngày lên kệ */}
          <section className="detail-section slot-section">
            <h5>
              {t('wh.slotsTitle')}
              {slots && slots.length > 1 ? ` · ${slots.length} ${t('wh.slotUnit')}` : ''}
            </h5>
            {slots === null ? (
              <span className="slot-empty">{t('data.loading')}</span>
            ) : slots.length === 0 ? (
              <span className="slot-empty">{t('wh.noSlot')}</span>
            ) : (
              <div className="slot-list">
                {[...slots]
                  .sort((a, b) => ((a.on || '') <= (b.on || '') ? -1 : 1))
                  .map((slot) => {
                  const future = slot.on > new Date().toISOString().slice(0, 10);
                  return (
                    <div className="slot-item" key={slot.loc}>
                      <span className="slot-loc">{slot.loc}</span>
                      <CalendarDays size={12} className="slot-icon" />
                      <span className="slot-text">{t('wh.placedOnAt', { date: formatDate(slot.on) })}</span>
                      {future && <span className="slot-note">{t('wh.reservedNote')}</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Các chỉ số phụ gom thành một hàng chip cho gọn, không chiếm nguyên một khối */}
          <div className="po-chips">
            <span className="po-chip"><em>{t('col.focQty')}</em>{formatNumber(row.temp_foc_qty)}</span>
            <span className="po-chip"><em>{t('col.failFocQty')}</em>{formatNumber(row.fail_foc_qty)}</span>
            <span className="po-chip"><em>{t('col.failPctRcv')}</em>{formatPercent(row.r_fail_qty)}</span>
            <span className="po-chip"><em>{t('col.failPctFoc')}</em>{formatPercent(row.r_fail_foc_qty)}</span>
            <span className="po-chip is-id"><em>{t('drawer.poId')}</em>{row.po_id ?? '—'}</span>
          </div>
        </div>

        <footer className="po-modal-foot">
          <button type="button" className="btn btn-ghost copy-btn" onClick={copy}>
            {copied ? <ClipboardCheck size={15} /> : <Copy size={15} />}
            {copied ? t('drawer.copied') : t('drawer.copy')}
          </button>
          <span className="foot-spacer" />
          {putawayHint && <span className="foot-hint">{t('putaway.pending')}</span>}
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t('drawer.close')}</button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (onPutaway) {
                onPutaway(row);
                return;
              }
              setPutawayHint(true);
              setTimeout(() => setPutawayHint(false), 2600);
            }}
          >
            <Boxes size={15} />
            {t('putaway.button')}
          </button>
        </footer>
      </div>
    </div>
  );
}
