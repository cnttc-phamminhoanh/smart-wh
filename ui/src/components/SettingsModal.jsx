import { useEffect, useMemo, useState } from 'react';
import { Check, Layers, Plus, Search, SlidersHorizontal, X } from 'lucide-react';

import { api } from '../api.js';
import { useI18n } from '../lib/i18n.jsx';
import { warehouseLabel } from '../lib/warehouse.js';

/**
 * Một chỗ duy nhất cho 2 cấu hình của tài khoản: nhóm mã NPL và dãy kệ phụ trách.
 * Mỗi tab giữ thay đổi riêng; bấm Lưu chỉ gửi tab nào có thay đổi, tránh ghi đè nhầm.
 */
export default function SettingsModal({
  tab: initialTab = 'groups',
  groups: currentGroups,
  racks: currentRacks,
  onSaveGroups,
  onSaveRacks,
  onClose,
}) {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState(initialTab);

  // --- Nhóm mã hàng ---
  const [text, setText] = useState('');
  const [items, setItems] = useState([]);
  const [searching, setSearching] = useState(false);
  const [groupSel, setGroupSel] = useState(() => [...currentGroups]);
  const [groupDirty, setGroupDirty] = useState(false);

  // --- Dãy kệ ---
  const [f3, setF3] = useState(null);
  const [rackSel, setRackSel] = useState(() => [...currentRacks]);
  const [rackDirty, setRackDirty] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const result = await api.goodsTypes(text.trim(), controller.signal);
        setItems(result.items ?? []);
      } catch (err) {
        if (err.name !== 'AbortError') setItems([]);
      } finally {
        setSearching(false);
      }
    }, 240);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text]);

  useEffect(() => {
    const controller = new AbortController();
    api.warehouseF3(controller.signal)
      .then((result) => setF3(result))
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const racks = useMemo(() => f3?.layout?.map?.racks ?? [], [f3]);
  const zones = f3?.layout?.zones ?? [];

  /** Nhóm dãy theo khu, giữ đúng thứ tự dãy trong sơ đồ kho. */
  const rackGroups = useMemo(() => {
    const out = [];
    racks.forEach((rack) => {
      let group = out.find((item) => item.code === rack.zone);
      if (!group) {
        group = { code: rack.zone, list: [] };
        out.push(group);
      }
      group.list.push(rack);
    });
    out.forEach((group) => {
      group.list.sort((a, b) => (a.label.r - b.label.r) || (a.label.c - b.label.c));
      const zone = zones.find((item) => item.code === group.code);
      group.label = zone ? warehouseLabel(zone, lang) : group.code;
    });
    return out;
  }, [racks, zones, lang]);

  const hasGroup = (code) => groupSel.includes(code);
  const hasRack = (code) => rackSel.includes(code);

  const toggleGroup = (code) => {
    setGroupDirty(true);
    setGroupSel((list) => (list.includes(code)
      ? list.filter((item) => item !== code)
      : [...list, code]));
  };

  const toggleRack = (code) => {
    setRackDirty(true);
    setRackSel((list) => (list.includes(code)
      ? list.filter((item) => item !== code)
      : [...list, code]));
  };

  const dirty = groupDirty || rackDirty;

  const submit = async () => {
    if (!dirty) {
      onClose();
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (groupDirty) {
        const result = await api.saveMyGroups(groupSel);
        onSaveGroups(result.groups ?? []);
      }
      if (rackDirty) {
        const result = await api.saveMyRacks(rackSel);
        onSaveRacks(result.racks ?? []);
      }
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const isGroups = tab === 'groups';
  const picked = isGroups ? groupSel : rackSel;

  return (
    <div className="po-modal-root" role="presentation">
      <div className="po-modal-backdrop" onClick={onClose} />
      <div className="group-modal set-modal" role="dialog" aria-modal="true" aria-label={t('settings.title')}>
        <div className="group-head">
          <div>
            <h2>{t('settings.title')}</h2>
            <p>{isGroups ? t('groups.sub') : t('racks.sub')}</p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label={t('groups.close')} title={t('groups.close')}>
            <X size={16} />
          </button>
        </div>

        <div className="set-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            className="set-tab"
            data-on={isGroups}
            aria-selected={isGroups}
            onClick={() => setTab('groups')}
          >
            <SlidersHorizontal size={13} />
            {t('settings.tabGroups')}
            <em>{groupSel.length || t('settings.emptyShort')}</em>
          </button>
          <button
            type="button"
            role="tab"
            className="set-tab"
            data-on={!isGroups}
            aria-selected={!isGroups}
            onClick={() => setTab('racks')}
          >
            <Layers size={13} />
            {t('settings.tabRacks')}
            <em>{rackSel.length || t('settings.emptyShort')}</em>
          </button>
        </div>

        {isGroups && (
          <>
            <div className="group-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                value={text}
                placeholder={t('groups.searchPh')}
                aria-label={t('groups.searchPh')}
                onChange={(event) => setText(event.target.value)}
              />
            </div>

            <div className="group-list">
              {searching && items.length === 0 && <div className="group-empty">{t('filter.searching')}</div>}
              {!searching && items.length === 0 && <div className="group-empty">{t('groups.empty')}</div>}
              {items.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  className="group-item"
                  data-on={hasGroup(item.code)}
                  onClick={() => toggleGroup(item.code)}
                >
                  <span className="group-code">{item.code}</span>
                  <span className="group-name">{item.name || '—'}</span>
                  {item.poCount > 0 && <span className="group-count">{item.poCount} PO</span>}
                  <span className="group-toggle" aria-hidden="true">
                    {hasGroup(item.code) ? <Check size={12} /> : <Plus size={12} />}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        {!isGroups && (
          <div className="rack-scroll">
            {!f3 && !error && <div className="group-empty">{t('wh.loading')}</div>}
            {rackGroups.map((group) => (
              <section className="rack-group" key={group.code}>
                <div className="rack-group-head">
                  <b>{group.code}</b>
                  <span>{group.label}</span>
                  <button
                    type="button"
                    className="rack-group-all"
                    onClick={() => {
                      const codes = group.list.map((rack) => rack.code);
                      const allOn = codes.every((code) => hasRack(code));
                      setRackDirty(true);
                      setRackSel((list) => (allOn
                        ? list.filter((code) => !codes.includes(code))
                        : [...list, ...codes.filter((code) => !list.includes(code))]));
                    }}
                  >
                    {group.list.every((rack) => hasRack(rack.code)) ? t('racks.unAll') : t('racks.selectAll')}
                  </button>
                </div>
                <div className="rack-grid">
                  {group.list.map((rack) => (
                    <button
                      key={rack.code}
                      type="button"
                      className="rack-tile"
                      data-on={hasRack(rack.code)}
                      onClick={() => toggleRack(rack.code)}
                    >
                      {hasRack(rack.code) && <Check size={11} />}
                      {rack.code}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        <div className="group-picked">
          <span className="group-picked-label">
            {isGroups
              ? t('groups.selected', { n: picked.length })
              : t('racks.selected', { n: picked.length })}
          </span>
          <div className="group-chips">
            {picked.length === 0 && (
              <span className="group-chip-empty">
                {isGroups ? t('groups.noneSelected') : t('racks.noneSelected')}
              </span>
            )}
            {picked.map((code) => (
              <span className="chip" key={code}>
                <span className="chip-code">{code}</span>
                <button
                  type="button"
                  className="chip-remove"
                  onClick={() => (isGroups ? toggleGroup(code) : toggleRack(code))}
                  aria-label={t(isGroups ? 'groups.removeAria' : 'racks.removeAria', { code })}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        </div>

        {error && <div className="group-error">{error}</div>}

        <div className="group-foot">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (isGroups) {
                setGroupDirty(true);
                setGroupSel([]);
              } else {
                setRackDirty(true);
                setRackSel([]);
              }
            }}
            disabled={picked.length === 0 || saving}
          >
            {isGroups ? t('groups.clear') : t('racks.clear')}
          </button>
          <div className="group-foot-right">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
              {isGroups ? t('groups.cancel') : t('racks.cancel')}
            </button>
            <button type="button" className="btn btn-primary" onClick={submit} disabled={saving}>
              {saving ? t('settings.saving') : t('settings.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
