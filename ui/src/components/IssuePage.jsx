import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check, ChevronLeft, ChevronRight, ClipboardList, Inbox, Loader2, RefreshCw, Search, X,
} from 'lucide-react';

import { api } from '../api.js';
import { formatDate, formatNumber } from '../lib/format.js';
import { useI18n } from '../lib/i18n.jsx';

/**
 * Phiếu phát liệu: PMC ra lệnh phát liệu bên ERP (WLAGI), thông báo hiện ở đây
 * cho quản kho xem và duyệt. Ứng dụng chỉ đọc ERP, trạng thái duyệt lưu ở swh.issue_notice.
 */
const FILTERS = ['new', 'seen', 'approved', ''];

/* rem của ERP dạng "已下达 - 2026-12-15 11:22:56": chỉ lấy phần thời điểm. */
const releaseAt = (rem) => {
  const text = String(rem ?? '');
  const cut = text.indexOf('-');
  return (cut >= 0 ? text.slice(cut + 1) : text).trim();
};

export default function IssuePage({ active = true }) {
  const { t } = useI18n();
  const [status, setStatus] = useState('new');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [openNo, setOpenNo] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  /* Nút "Tải lại" gắn lên thanh tiêu đề, cạnh nút đổi ngôn ngữ — giống tab Dashboard. */
  const [actionSlot, setActionSlot] = useState(null);

  useEffect(() => {
    setActionSlot(document.getElementById('swh-header-slot'));
  }, []);

  const load = useCallback(async (signal) => {
    setLoading(true);
    try {
      const result = await api.issues({ q: term, status, page, pageSize: 20 }, signal);
      setData(result);
      setError('');
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err?.message || t('issue.loadFail'));
    } finally {
      setLoading(false);
    }
  }, [term, status, page, t]);

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [active, load]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  const openDetail = async (sheetNo) => {
    setOpenNo(sheetNo);
    setDetail(null);
    setNote('');
    setDetailLoading(true);
    try {
      const result = await api.issueDetail(sheetNo);
      setDetail(result);
      if (result?.notice?.status === 'new') {
        await api.issueSeen(sheetNo).catch(() => null);
        setDetail((current) => (current
          ? { ...current, notice: { ...current.notice, status: 'seen' } }
          : current));
        load();
      }
    } catch (err) {
      setError(err?.message || t('issue.loadFail'));
      setOpenNo('');
    } finally {
      setDetailLoading(false);
    }
  };

  const closeDetail = () => {
    setOpenNo('');
    setDetail(null);
  };

  const approve = async () => {
    if (busy || !openNo) return;
    setBusy(true);
    try {
      await api.approveIssue(openNo, note);
      setNotice(t('issue.approved', { no: openNo }));
      closeDetail();
      load();
    } catch (err) {
      setError(err?.message || t('issue.approveFail'));
    } finally {
      setBusy(false);
    }
  };

  const submitSearch = (event) => {
    event?.preventDefault();
    setTerm(q.trim());
    setPage(1);
  };

  const clearSearch = () => {
    setQ('');
    setTerm('');
    setPage(1);
  };

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const pageSize = data?.pageSize ?? 20;
  const pages = Math.max(Math.ceil(total / pageSize), 1);
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  const statusLabel = useMemo(() => ({
    new: t('issue.status.new'),
    seen: t('issue.status.seen'),
    approved: t('issue.status.approved'),
    rejected: t('issue.status.rejected'),
  }), [t]);

  const summary = data?.summary ?? {};
  const allCount = (summary.new ?? 0) + (summary.seen ?? 0)
    + (summary.approved ?? 0) + (summary.rejected ?? 0);
  const countOf = { '': allCount, new: summary.new, seen: summary.seen, approved: summary.approved };

  return (
    <div className="issue-page">
      {active && actionSlot && createPortal(
        <button
          type="button"
          className="wh-zbtn is-text"
          onClick={() => load()}
          disabled={loading}
          data-spin={loading}
        >
          <RefreshCw size={13} />
          <span className="wh-zbtn-label">{t('issue.reload')}</span>
        </button>,
        actionSlot,
      )}

      <section className="card table-card">
        <div className="table-head">
          <h3 className="table-title">
            <ClipboardList size={15} />
            {' '}
            {t('issue.title')}
          </h3>

          <div className="table-head-right">
            <form className="tb-search issue-search" onSubmit={submitSearch} role="search">
              <Search size={13} className="tb-search-icon" aria-hidden="true" />
              <input
                className="tb-search-input"
                type="search"
                value={q}
                placeholder={t('issue.searchPh')}
                aria-label={t('issue.searchPh')}
                autoComplete="off"
                onChange={(event) => setQ(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    if (q) clearSearch();
                    event.currentTarget.blur();
                  }
                }}
              />
              {q && (
                <button type="button" className="tb-search-x" onClick={clearSearch} aria-label={t('issue.search')} title={t('issue.search')}>
                  <X size={11} />
                </button>
              )}
            </form>

            <div className="issue-seg" role="group" aria-label={t('issue.col.status')}>
              {FILTERS.map((key) => (
                <button
                  key={key || 'all'}
                  type="button"
                  className="issue-seg-btn"
                  data-on={status === key}
                  aria-pressed={status === key}
                  onClick={() => { setStatus(key); setPage(1); }}
                >
                  {key ? statusLabel[key] : t('issue.status.all')}
                  {data && countOf[key] ? <b>{formatNumber(countOf[key])}</b> : null}
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && (
          <div className="table-error">
            <X size={15} />
            <span>{error}</span>
            <button type="button" className="page-btn" onClick={() => load()}>
              <RefreshCw size={13} />
              {' '}
              {t('issue.reload')}
            </button>
          </div>
        )}

        {notice && (
          <div className="issue-toast">
            <Check size={14} />
            {notice}
          </div>
        )}

        <div className="table-scroll">
          <table className="po-table issue-table">
            <thead>
              <tr>
                <th>{t('issue.col.sheet')}</th>
                <th>{t('issue.col.date')}</th>
                <th>{t('issue.col.mat')}</th>
                <th className="num">{t('issue.col.lots')}</th>
                <th className="num">{t('issue.col.qty')}</th>
                <th>{t('issue.col.status')}</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data && (
                <tr>
                  <td colSpan={6} className="table-empty">
                    <Loader2 size={16} className="spin" />
                    {' '}
                    {t('issue.loading')}
                  </td>
                </tr>
              )}
              {!loading && rows.length === 0 && (
                <tr>
                  <td colSpan={6}>
                    <div className="issue-empty">
                      <Inbox size={26} />
                      <span>{t('issue.empty')}</span>
                    </div>
                  </td>
                </tr>
              )}
              {rows.map((row) => (
                <tr key={row.sheet_no} data-state={row.status} onClick={() => openDetail(row.sheet_no)}>
                  <td>
                    <span className="issue-no">
                      {row.sheet_no}
                      <ChevronRight size={13} className="issue-go" />
                    </span>
                  </td>
                  <td>{row.sheet_date ? formatDate(String(row.sheet_date).slice(0, 10)) : '—'}</td>
                  <td>
                    {row.mat_first ? (
                      <span className="issue-mat" title={row.mat_count > 1 ? t('issue.matCount', { n: row.mat_count }) : row.mat_first}>
                        {row.mat_first}
                        {row.mat_count > 1 && <i>+{row.mat_count - 1}</i>}
                      </span>
                    ) : <span className="db-muted">—</span>}
                  </td>
                  <td className="num">
                    {row.lot_count
                      ? <span className="issue-lots" title={row.lot_first || ''}>{formatNumber(row.lot_count)}</span>
                      : <span className="db-muted">—</span>}
                  </td>
                  <td className="num">
                    {row.qty_sum == null
                      ? '—'
                      : row.unit_count > 1
                        ? t('issue.multiUnit', { n: formatNumber(row.unit_count) })
                        : `${formatNumber(row.qty_sum)} ${row.unit_first || ''}`}
                  </td>
                  <td>
                    <span className="issue-state" data-state={row.status}>
                      {statusLabel[row.status] ?? row.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="table-foot">
          <div className="foot-info">
            {t('issue.foot', {
              start: formatNumber(start),
              end: formatNumber(end),
              total: formatNumber(total),
            })}
          </div>
          <div className="foot-right">
            <button type="button" className="page-btn" onClick={() => setPage((v) => Math.max(v - 1, 1))} disabled={page <= 1}>
              <ChevronLeft size={14} />
            </button>
            <span className="foot-page">{t('issue.page', { p: page, n: pages })}</span>
            <button type="button" className="page-btn" onClick={() => setPage((v) => Math.min(v + 1, pages))} disabled={page >= pages}>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </section>

      {openNo && (
        <div className="po-modal-root" role="presentation">
          <div className="po-modal-backdrop" onClick={closeDetail} />
          <div className="place-modal is-issue" role="dialog" aria-modal="true" aria-label={t('issue.detailTitle')}>
            <div className="issue-head">
              <div className="issue-head-main">
                <span className="issue-head-icon">
                  <ClipboardList size={20} />
                </span>
                <div className="issue-head-text">
                  <div className="issue-head-no">{openNo}</div>
                  <div className="issue-head-sub">{t('issue.detailTitle')}</div>
                </div>
              </div>
              <div className="issue-head-right">
                {detail?.notice && (
                  <span className="issue-state" data-state={detail.notice.status}>
                    {statusLabel[detail.notice.status] ?? detail.notice.status}
                  </span>
                )}
                <button type="button" className="btn-icon" onClick={closeDetail} aria-label={t('wh.cancel')} title={t('wh.cancel')}>
                  <X size={16} />
                </button>
              </div>
            </div>

            {detailLoading && (
              <div className="issue-detail-loading">
                <Loader2 size={16} className="spin" />
                {' '}
                {t('issue.loading')}
              </div>
            )}

            {detail && (
              <div className="issue-detail">
                <div className="issue-facts">
                  <div className="issue-fact">
                    <em>{t('issue.col.date')}</em>
                    <b>{detail.header?.sheet_date ? formatDate(String(detail.header.sheet_date).slice(0, 10)) : '—'}</b>
                  </div>
                  <div className="issue-fact">
                    <em>{t('issue.createdBy')}</em>
                    <b title={detail.header?.created_by_name || detail.header?.create_user || ''}>
                      {detail.header?.created_by_name || detail.header?.create_user || '—'}
                    </b>
                  </div>
                  <div className="issue-fact">
                    <em>{t('issue.releasedAt')}</em>
                    <b>{releaseAt(detail.header?.rem) || '—'}</b>
                  </div>
                  <div className="issue-fact">
                    <em>{t('issue.moNo')}</em>
                    <b title={detail.header?.def04 || ''}>{detail.header?.def04 || '—'}</b>
                  </div>
                </div>

                <div className="issue-lines">
                  <table className="po-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>{t('issue.line.mat')}</th>
                        <th>{t('issue.line.name')}</th>
                        <th className="num">{t('issue.line.qty')}</th>
                        <th>{t('issue.line.unit')}</th>
                        <th>{t('issue.line.lot')}</th>
                        <th>{t('issue.line.store')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.lines.map((line, index) => (
                        <tr key={`${line.sheet_id}-${line.goods_no}`}>
                          <td>{index + 1}</td>
                          <td><span className="issue-mat">{line.goods_no}</span></td>
                          <td className="issue-name" title={line.goods_name}>{line.goods_name || '—'}</td>
                          <td className="num">{line.qty == null ? '—' : formatNumber(line.qty)}</td>
                          <td>{line.unit_no || '—'}</td>
                          <td>{line.made_lot || '—'}</td>
                          <td>{line.st_no || line.def03 || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="issue-detail-foot" data-done={detail.notice?.status === 'approved'}>
                  {detail.notice?.status === 'approved' ? (
                    <em className="issue-done">
                      <Check size={14} />
                      {t('issue.approvedAt', {
                        by: detail.notice.acted_by || '—',
                        at: detail.notice.acted_at ? formatDate(String(detail.notice.acted_at).slice(0, 10)) : '—',
                      })}
                    </em>
                  ) : (
                    <>
                      <input
                        className="issue-note"
                        type="text"
                        maxLength={200}
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        placeholder={t('issue.notePh')}
                      />
                      <button type="button" className="btn btn-primary issue-approve" onClick={approve} disabled={busy}>
                        <Check size={15} />
                        {' '}
                        {busy ? t('wh.saving') : t('issue.approve')}
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
