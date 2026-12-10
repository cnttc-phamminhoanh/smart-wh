import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown, Expand, RefreshCw, Search, Shrink, Trash2, X,
} from 'lucide-react';

import { api } from '../api.js';
import { useI18n } from '../lib/i18n.jsx';
import useAutoRefresh from '../lib/useAutoRefresh.js';
import { formatDate, formatNumber } from '../lib/format.js';
import { colorHex, colorLabel, materialsText, warehouseLabel } from '../lib/warehouse.js';

/** Màu cho các vạch chia phần PO khi hàng chưa được gắn màu — xoay vòng cho dễ phân biệt. */
const SHARE_COLORS = ['#9a6ce0', '#4a86d8', '#48a96a', '#e5c02f', '#ef8f3c', '#ec7fa9', '#8a5a3b', '#b9bec6'];

/** Cột nhãn dãy nằm bên trái (<= cột này) là làn trái, bên phải là làn phải. */
const LANE_SPLIT = 16;
/** Khu G xếp mấy kệ một hàng trong làn — để cả sơ đồ vừa một màn hình, không sinh thanh cuộn. */
const G_ROW = 5;
/** Khu G xếp mấy kệ một hàng — phải khớp với grid-template-columns của .wp-g-grid. */
const G_COLS = 5;
/** Mức đầy: xanh lá → vàng → cam → đỏ. */
const fillLevel = (pct) => {
  if (pct >= 85) return 'full';
  if (pct >= 65) return 'high';
  if (pct >= 40) return 'mid';
  return 'low';
};

/** Bỏ dấu cách / gạch nối: gõ "a5313" hay "a5 3 13" vẫn ra "GIF3-A5-3-13". */
const squashText = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Thân một kệ: tách riêng và memo hoá để khi mở/đóng kệ (hoặc mở tất cả)
 * React không phải tạo lại hàng nghìn nút ô — đây là chỗ gây giật trước đây.
 */
const RackBody = memo(function RackBody({
  rack, own, rtl, slots, fill, matchedLocs, openLoc, onPick, lang,
}) {
  const { t } = useI18n();
  const layers = useMemo(
    () => [...new Set(own.map((cell) => cell.layer))].sort((a, b) => a - b),
    [own],
  );
  const perLayer = useMemo(() => layers.reduce((max, layer) => (
    Math.max(max, own.filter((cell) => cell.layer === layer).length)
  ), 1), [layers, own]);
  return (
    <>
      {layers.map((layer) => (
        <div className="wp-row" key={layer} data-rtl={rtl}>
          <span className="wp-lv">{t('wh.layerShort', { n: layer })}</span>
          <div className="wp-slots" style={{ '--n': perLayer }}>
            {own.filter((cell) => cell.layer === layer).slice().sort((a, b) => (
              rtl ? b.slot - a.slot : a.slot - b.slot
            )).map((cell) => {
              const bag = slots[cell.loc] ?? [];
              const hasGoods = bag.length > 0;
              // Ô trống thì luôn xám; chỉ ô có hàng mới hiện % đầy.
              const pct = hasGoods ? (fill[cell.loc] ?? 0) : 0;
              return (
                <button
                  key={cell.loc}
                  type="button"
                  className="wp-slot"
                  data-used={hasGoods}
                  data-hit={matchedLocs.has(cell.loc)}
                  data-loc={cell.loc}
                  data-open={cell.loc === openLoc}
                  data-fill={pct > 0}
                  data-level={fillLevel(pct)}
                  title={pct > 0 ? `${cell.loc} · ${pct}%` : cell.loc}
                  onClick={() => onPick(cell.loc)}
                >
                  <b className="wp-n">{cell.slot}</b>
                  {/* Mức đầy kiểu "pin": thanh nhỏ ở đáy ô, đầy dần theo % đã đo */}
                  {pct > 0 && <span className="wp-gauge" style={{ '--pct': pct }} aria-hidden="true" />}
                  {bag.length > 1 && <i>{bag.length}</i>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="wp-rack-foot">
        {materialsText(rack, lang)}
      </div>
    </>
  );
}, (a, b) => (
  a.rack === b.rack
  && a.own === b.own
  && a.rtl === b.rtl
  && a.slots === b.slots
  && a.fill === b.fill
  && a.matchedLocs === b.matchedLocs
  && a.openLoc === b.openLoc
  && a.lang === b.lang
));

const EMPTY_CELLS = [];

/**
 * Trang kho F3 — bản "card" vẽ theo đúng sơ đồ ngoài kho: hai làn kệ đối diện nhau,
 * khu G (kệ sắt dự phòng) nằm dưới. Mỗi dãy là một thẻ, bấm để mở ra xem từng ô,
 * bấm lần nữa để thu gọn cho gọn trang. Không phóng to / thu nhỏ.
 */
export default function WarehousePage({ reloadKey = 0, active = true, dataMode = 'db', focus = null }) {
  /* Hom nay (theo may nguoi dung) de biet o nao chi dang giu truoc cho hang chua ve. */
  const todayIso = (() => {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  })();
  const { t, lang } = useI18n();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [openLoc, setOpenLoc] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [openRacks, setOpenRacks] = useState(() => new Set());
  /** Khu đang lọc ('' = xem tất cả). Bấm lại vào chip để bỏ lọc. */
  const [zoneFilter, setZoneFilter] = useState('');
  /** Mức đầy đang sửa trong ngăn kéo (null = chưa mở ô nào). */
  const [fillDraft, setFillDraft] = useState(null);
  const fillTimer = useRef(null);
  const planRef = useRef(null);
  /* Tự làm mới ngầm thì không bật lớp "đang tải" để sơ đồ không chớp */
  const silentRef = useRef(false);
  // Chỗ trống trên thanh tiêu đề (cạnh nút ngôn ngữ) để gắn nút "Tải lại".
  const [actionSlot, setActionSlot] = useState(null);
  useEffect(() => {
    setActionSlot(document.getElementById('swh-header-slot'));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const silent = silentRef.current;
    silentRef.current = false;
    if (!silent) setLoading(true);
    api.warehouseF3(controller.signal)
      .then((result) => setData(result))
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err.message);
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
    return () => controller.abort();
  }, [tick, reloadKey, dataMode]);

  /* Ai đó xếp/gỡ hàng ở máy khác thì sơ đồ tự cập nhật; chỉ chạy khi đang mở trang kho. */
  useAutoRefresh(() => {
    silentRef.current = true;
    setTick((value) => value + 1);
  }, { intervalMs: 60000, enabled: active });

  useEffect(() => {
    if (!openLoc) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setOpenLoc('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openLoc]);

  /**
   * Sau khi xếp hàng xong, trang chủ chuyển sang đây kèm `focus = { loc, n }`:
   * mở đúng dãy kệ, mở ngăn kéo của ô đó để người dùng đặt luôn mức đầy.
   * `n` tăng mỗi lần xếp nên xếp lại cùng một ô vẫn mở lại được.
   */
  const handledFocus = useRef('');
  useEffect(() => {
    if (!focus?.loc || !data) return;
    const token = `${focus.loc}#${focus.n ?? 0}`;
    if (handledFocus.current === token) return;
    handledFocus.current = token;
    const cell = (data.layout?.map?.cells ?? []).find((item) => item.loc === focus.loc);
    if (cell) setOpenRacks((current) => new Set([...current, cell.rack]));
    setOpenLoc(focus.loc);
    requestAnimationFrame(() => {
      if (cell) document.getElementById(`wp-rack-${cell.rack}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }, [focus, data]);

  const slots = useMemo(() => data?.slots ?? {}, [data]);
  const fill = useMemo(() => data?.fill ?? {}, [data]);
  const map = useMemo(() => data?.layout?.map ?? null, [data]);
  const cells = useMemo(() => map?.cells ?? [], [map]);
  const zones = useMemo(() => data?.layout?.zones ?? [], [data]);

  /** Mở ô nào thì nạp lại mức đầy của ô đó vào thanh trượt. */
  useEffect(() => {
    setFillDraft(openLoc ? (fill[openLoc] ?? 0) : null);
  }, [openLoc, fill]);

  /** Ô của từng dãy, xếp sẵn theo tầng rồi theo số ô. */
  const byRack = useMemo(() => {
    const bag = new Map();
    cells.forEach((cell) => {
      const list = bag.get(cell.rack);
      if (list) list.push(cell);
      else bag.set(cell.rack, [cell]);
    });
    bag.forEach((list) => list.sort((a, b) => (a.layer - b.layer) || (a.slot - b.slot)));
    return bag;
  }, [cells]);

  /** Chia dãy về hai làn như ngoài kho — khu G nằm luôn trong làn theo đúng cột của nó. */
  const layout = useMemo(() => {
    const racks = (map?.racks ?? []).filter((rack) => !zoneFilter || rack.zone === zoneFilter);
    const lane = (rack) => (rack.label.c <= LANE_SPLIT ? 'left' : 'right');
    const gLeft = racks.filter((rack) => rack.zone === 'G' && lane(rack) === 'left')
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    const gRight = racks.filter((rack) => rack.zone === 'G' && lane(rack) === 'right')
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
    const left = [
      ...racks.filter((rack) => rack.zone !== 'G' && lane(rack) === 'left').sort((a, b) => a.label.r - b.label.r),
      ...gLeft,
    ];
    const right = [
      ...racks.filter((rack) => rack.zone !== 'G' && lane(rack) === 'right').sort((a, b) => a.label.r - b.label.r),
      ...gRight,
    ];
    return { left, right, g: [] };
  }, [map, zoneFilter]);

  /** Khu G xếp 5 kệ một hàng: mở/đóng 1 kệ là mở/đóng cả hàng cho đều. */
  const gRows = useMemo(() => {
    const rows = [];
    for (let i = 0; i < layout.g.length; i += G_COLS) rows.push(layout.g.slice(i, i + G_COLS));
    const byCode = new Map();
    rows.forEach((row) => row.forEach((rack) => byCode.set(rack.code, row.map((item) => item.code))));
    return byCode;
  }, [layout.g]);

  const cellByLoc = useMemo(() => {
    const index = new Map();
    cells.forEach((cell) => index.set(cell.loc, cell));
    return index;
  }, [cells]);

  const usedCount = useMemo(
    () => cells.reduce((total, cell) => (slots[cell.loc]?.length ? total + 1 : total), 0),
    [cells, slots],
  );

  const needle = query.trim().toLowerCase();
  const flat = squashText(needle);
  /** Gõ kèm tiền tố kho ("gif3-…") thì bỏ đi, còn lại so với mã ô rút gọn. */
  const needleBare = needle.replace(/^gif3[\s-]*/, '');
  const matches = useMemo(() => {
    if (!needle) return [];
    /** So khớp: ưu tiên chuỗi nguyên văn, sau đó tới bản bỏ dấu cách / gạch nối. */
    const flatOk = (text, full = text) => {
      const raw = String(text ?? '').toLowerCase();
      const whole = String(full ?? '').toLowerCase();
      if (raw.includes(needleBare) || whole.includes(needleBare)) return true;
      return flat.length >= 2 && (squashText(raw).includes(flat) || squashText(whole).includes(flat));
    };
    const hits = new Map();
    // 1) Theo mã ô — tìm được cả ô trống. Gõ "A3-3-12", "a3 3 12" hay "gif3a3312" đều ra.
    // So với mã rút gọn (bỏ "GIF3-") để gõ "g" chỉ ra khu G, không phải mọi ô.
    cells.forEach((cell) => {
      const short = cell.loc.replace(/^gif3-/i, '');
      if (flatOk(short)) {
        hits.set(cell.loc, { loc: cell.loc, list: slots[cell.loc] ?? [], hit: null });
      }
    });
    // 2) Theo số PO / mã NPL / tên NPL.
    Object.entries(slots).forEach(([loc, list]) => {
      const found = list.find((entry) => [entry.po_no, entry.mat_no, entry.mat_name]
        .some((value) => flatOk(String(value ?? ''))));
      if (!found) return;
      hits.set(loc, { loc, list, hit: found });
    });
    return [...hits.values()].sort((a, b) => a.loc.localeCompare(b.loc));
  }, [needle, needleBare, flat, slots, cells]);
  const matchedLocs = useMemo(() => new Set(matches.map((hit) => hit.loc)), [matches]);

  // Tìm ra ô nào thì tự mở dãy kệ chứa ô đó (khu G mở cả hàng).
  useEffect(() => {
    if (!matchedLocs.size) return;
    setOpenRacks((current) => {
      const next = new Set(current);
      matchedLocs.forEach((loc) => {
        const cell = cellByLoc.get(loc);
        if (cell) (gRows.get(cell.rack) ?? [cell.rack]).forEach((code) => next.add(code));
      });
      return next.size === current.size ? current : next;
    });
  }, [matchedLocs, cellByLoc, gRows]);

  // Tìm ra ô thì cuộn tới ô đầu tiên để thấy ngay ô nháy vàng (chờ kệ mở xong mới cuộn).
  useEffect(() => {
    const first = matches[0]?.loc;
    if (!needle || !first) return undefined;
    const timer = setTimeout(() => {
      const el = planRef.current?.querySelector(`[data-loc="${first}"]`);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 320);
    return () => clearTimeout(timer);
  }, [needle, matches]);

  // Mỗi lần gõ thêm một chữ: nháy lại viền các ô vừa tìm được (CSS chỉ chạy khi ô mới xuất hiện).
  useEffect(() => {
    const root = planRef.current;
    if (!needle || !root) return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setTimeout(() => {
      root.querySelectorAll('.wp-slot[data-hit="true"]').forEach((el) => {
        el.animate(
          [
            { boxShadow: '0 0 0 2px rgba(240, 165, 30, 0.9)', backgroundColor: '#fff1cd' },
            { boxShadow: '0 0 0 8px rgba(240, 165, 30, 0.08)', backgroundColor: '#fffbf2' },
            { boxShadow: '0 0 0 2px rgba(240, 165, 30, 0.9)', backgroundColor: '#fff1cd' },
          ],
          { duration: 820, iterations: 3, easing: 'ease-in-out' },
        );
      });
    }, 70);
    return () => clearTimeout(timer);
  }, [needle, matches]);

  const animTimer = useRef(0);
  /** Chỉ kệ vừa bấm tay mới chạy hiệu ứng mở; mở hàng loạt thì bỏ qua để khỏi nhấp nháy. */
  const [animRack, setAnimRack] = useState('');

  const toggleRack = (code) => {
    const group = gRows.get(code) ?? [code];
    const willOpen = !group.every((item) => openRacks.has(item));
    setOpenRacks((current) => {
      const next = new Set(current);
      group.forEach((item) => (willOpen ? next.add(item) : next.delete(item)));
      return next;
    });
    clearTimeout(animTimer.current);
    setAnimRack(willOpen ? code : '');
    if (willOpen) animTimer.current = setTimeout(() => setAnimRack(''), 240);
  };

  /** Mở/đóng tất cả: bấm lại khi đã đúng trạng thái thì không làm gì (tránh giật). */
  const bulkOpen = (codes, open) => {
    const target = open ? codes : [];
    const same = openRacks.size === target.length && target.every((code) => openRacks.has(code));
    if (same) return;
    clearTimeout(animTimer.current);
    setAnimRack('');
    setOpenRacks(new Set(target));
  };

  const expandAll = () => bulkOpen((map?.racks ?? []).map((rack) => rack.code), true);
  const collapseAll = () => bulkOpen([], false);

  const openItems = useMemo(
    () => (openLoc ? (slots[openLoc] ?? []) : []),
    [openLoc, slots],
  );
  const openCell = openLoc ? cellByLoc.get(openLoc) : null;

  /**
   * Mỗi PO chiếm bao nhiêu phần của ô kệ.
   *
   * Cả ô chỉ có một con số "mức đầy" do người quản lý tự ước lượng; muốn biết phần của
   * từng PO thì chia con số đó theo lượng hàng từng PO đang chiếm. Cùng một đơn vị thì
   * chia theo số cuộn / số thùng / số lượng; đơn vị lẫn lộn hoặc chưa nhập gì thì chia đều
   * — thà chia đều còn hơn bịa ra một tỉ lệ sai.
   */
  const openShare = useMemo(() => {
    const shares = new Map();
    if (!openItems.length) return shares;
    const pick = (key) => {
      const values = openItems.map((entry) => Number(entry[key]));
      const usable = values.filter((value) => Number.isFinite(value) && value > 0);
      return usable.length === openItems.length ? values : null;
    };
    const weights = pick('rolls') ?? pick('boxes') ?? pick('qty');
    const total = weights ? weights.reduce((sum, value) => sum + value, 0) : 0;
    openItems.forEach((entry, index) => {
      shares.set(entry.key, weights && total > 0 ? weights[index] / total : 1 / openItems.length);
    });
    return shares;
  }, [openItems]);

  const slotPct = fillDraft ?? 0;

  const removeOne = async (loc, key) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api.removeFromShelfSlot(loc, [key]);
      setData((current) => {
        if (!current) return current;
        const next = { ...current.slots };
        const nextFill = { ...(current.fill ?? {}) };
        if ((result.items ?? []).length) next[loc] = result.items;
        else {
          delete next[loc];
          // Ô hết hàng thì bỏ luôn phần trăm đầy (backend cũng xoá).
          delete nextFill[loc];
        }
        return { ...current, slots: next, fill: nextFill, stats: result.warehouse ?? current.stats };
      });
      if (!(result.items ?? []).length) setOpenLoc('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const pickSlot = useCallback((loc) => setOpenLoc(loc), []);

  /** Lưu mức đầy của ô đang mở (chờ 500ms sau lần kéo cuối). */
  const saveFill = async (loc, pct) => {
    if (!loc) return;
    try {
      await api.setSlotFill(loc, pct);
      setData((current) => {
        if (!current) return current;
        const next = { ...(current.fill ?? {}) };
        if (pct > 0) next[loc] = pct;
        else delete next[loc];
        return { ...current, fill: next };
      });
    } catch (err) {
      setError(err.message);
    }
  };

  const changeFill = (pct) => {
    const value = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    setFillDraft(value);
    if (!openLoc) return;
    clearTimeout(fillTimer.current);
    fillTimer.current = setTimeout(() => saveFill(openLoc, value), 500);
  };

  useEffect(() => () => clearTimeout(fillTimer.current), []);

  const renderRack = (rack, showChev = true) => {
    const own = byRack.get(rack.code) ?? EMPTY_CELLS;
    const isOpen = openRacks.has(rack.code);
    /** Làn phải (C, D1→D14) đánh số ô từ phải sang trái như ngoài kho. */
    const rtl = rack.label.c > LANE_SPLIT;
    const used = own.filter((cell) => (slots[cell.loc]?.length ?? 0) > 0).length;
    const pct = own.length ? Math.round((used / own.length) * 100) : 0;
    return (
      <section
        key={rack.code}
        className="wp-rack"
        data-zone={rack.zone}
        data-open={isOpen}
        data-chev={showChev}
        data-anim={animRack === rack.code ? 'true' : undefined}
        id={`wp-rack-${rack.code}`}
      >
        <button
          type="button"
          className="wp-rack-head"
          data-rtl={rtl}
          aria-expanded={isOpen}
          onClick={() => toggleRack(rack.code)}
          title={materialsText(rack, lang)}
        >
          <span className="wp-bar" />
          <b className="wp-code">{rack.code}</b>
          <span className="wp-meta">{t('wh.rackSlots', { n: own.length })}</span>
          <span className="wp-track" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
          <span className="wp-count" data-full={used === own.length && used > 0}>{used}/{own.length}</span>
          {showChev && <ChevronDown size={13} className="wp-chev" />}
        </button>

        {/* Luôn render sẵn phần thân để đóng/mở chỉ là chuyển chiều cao → mượt, không giật */}
        <div className="wp-rack-body is-anim" data-open={isOpen} inert={!isOpen || undefined}>
          <div className="wp-rack-body-in">
            <RackBody
              rack={rack}
              own={own}
              rtl={rtl}
              slots={slots}
              fill={fill}
              matchedLocs={matchedLocs}
              openLoc={openLoc}
              onPick={pickSlot}
              lang={lang}
            />
          </div>
        </div>
      </section>
    );
  };

  const zoneLabel = (code) => {
    const zone = zones.find((item) => item.code === code);
    return zone ? warehouseLabel(zone, lang) : code;
  };

  /**
   * Một làn kệ: cột nút tròn bên cạnh (1 nút mỗi kệ) nối với nhau bằng đường mảnh.
   * Nhãn khu: làn trái "A Khu vải thường" (mã trước), làn phải soi gương "Khu vải FR C".
   */
  const renderLane = (racks, side) => {
    const out = [];
    const mirrored = side === 'right';
    let lastZone = '';
    const pushGroupHead = (zone) => {
      out.push(<span className="wp-rail-slot" key={`rs-${zone}`} />);
      out.push(
        <div className="wp-group" key={`group-${zone}`} data-zone={zone} data-mirror={mirrored}>
          {mirrored ? (
            <>
              <span>{zoneLabel(zone)}</span>
              <b>{zone}</b>
            </>
          ) : (
            <>
              <b>{zone}</b>
              <span>{zoneLabel(zone)}</span>
            </>
          )}
        </div>,
      );
    };
    let i = 0;
    while (i < racks.length) {
      const rack = racks[i];
      if (rack.zone !== lastZone) {
        lastZone = rack.zone;
        pushGroupHead(rack.zone);
      }
      /** Khu G: 3 kệ một hàng cho gọn (không sinh thanh cuộn), vẫn nằm trên đường ray. */
      if (rack.zone === 'G') {
        const chunk = [];
        while (i < racks.length && racks[i].zone === 'G' && chunk.length < G_ROW) {
          chunk.push(racks[i]);
          i += 1;
        }
        const codes = chunk.map((item) => item.code);
        const rowOpen = codes.every((code) => openRacks.has(code));
        out.push(
          <span className="wp-rail-slot" key={`rail-${codes[0]}`}>
            <button
              type="button"
              className="wp-rail-btn"
              data-open={rowOpen}
              title={`${codes[0]}–${codes[codes.length - 1]} · ${t(rowOpen ? 'wh.collapseAll' : 'wh.expandAll')}`}
              aria-label={`${codes[0]}–${codes[codes.length - 1]}`}
              aria-expanded={rowOpen}
              onClick={() => toggleRack(codes[0])}
            >
              <ChevronDown size={11} />
            </button>
          </span>,
        );
        out.push(
          <div className="wp-g-row" key={`grow-${codes[0]}`}>
            {chunk.map((item) => renderRack(item, false))}
          </div>,
        );
        continue;
      }
      const isOpen = openRacks.has(rack.code);
      out.push(
        <span className="wp-rail-slot" key={`rail-${rack.code}`}>
          <button
            type="button"
            className="wp-rail-btn"
            data-open={isOpen}
            title={`${rack.code} · ${t(isOpen ? 'wh.collapseAll' : 'wh.expandAll')}`}
            aria-label={`${rack.code} · ${t(isOpen ? 'wh.collapseAll' : 'wh.expandAll')}`}
            aria-expanded={isOpen}
            onClick={() => toggleRack(rack.code)}
          >
            <ChevronDown size={11} />
          </button>
        </span>,
      );
      out.push(renderRack(rack, false));
      i += 1;
    }
    return out;
  };

  return (
    <div className="wh-page wh-page-cards">
      {active && actionSlot && createPortal(
        <div className="db-head-actions">
          <button
            type="button"
            className="wh-zbtn is-text"
            title={t('wh.refreshHint')}
            data-spin={loading}
            onClick={() => setTick((value) => value + 1)}
            disabled={loading}
          >
            <RefreshCw size={13} />
            {t('wh.refresh')}
          </button>
        </div>,
        actionSlot,
      )}
      <div className="wh-toolbar">
        <div className="wh-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={query}
            placeholder={t('wh.searchPh')}
            aria-label={t('wh.searchPh')}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button type="button" className="wh-search-x" onClick={() => setQuery('')} aria-label={t('wh.clearSearch')}>
              <X size={12} />
            </button>
          )}
        </div>
        <div className="wh-zones">
          {zones.map((item) => (
            <button
              key={item.code}
              type="button"
              className="wh-zone"
              data-zone={item.code}
              data-on={zoneFilter === item.code}
              aria-pressed={zoneFilter === item.code}
              title={zoneFilter === item.code ? t('wh.zoneClear') : t('wh.zonePick')}
              onClick={() => {
                // Bấm lần nữa vào khu đang chọn = xem lại tất cả.
                setZoneFilter(zoneFilter === item.code ? '' : item.code);
              }}
            >
              <b>{item.code}</b>
              <span>{warehouseLabel(item, lang)}</span>
            </button>
          ))}
        </div>
      </div>

      {error && <div className="wh-error">{error}</div>}

      {/* Thống kê + chú giải màu + nút mở/đóng tất cả + tải lại, gọn trong một hàng */}
      <div className="wp-hint">
        <div className="wh-stats is-inline">
          <span className="wh-stat"><b>{formatNumber(data?.stats?.slots ?? 0)}</b> {t('wh.statSlots')}</span>
          <span className="wh-stat is-used"><b>{formatNumber(usedCount)}</b> {t('wh.statUsed')}</span>
          <span className="wh-stat is-free"><b>{formatNumber((data?.stats?.slots ?? 0) - usedCount)}</b> {t('wh.statFree')}</span>
        </div>
        <span className="wh-legend">
          <span><i data-kind="free" />{t('wh.free')}</span>
          <span><i data-kind="used" />{t('wh.usedLegend')}</span>
          <span><i data-kind="hit" />{t('wh.hitLegend')}</span>
          <span className="wh-legend-fill">
            <em>{t('wh.fillLegend')}</em>
            <i data-fill="low" title={t('wh.fillLow')} />
            <i data-fill="mid" title={t('wh.fillMid')} />
            <i data-fill="high" title={t('wh.fillHigh')} />
            <i data-fill="full" title={t('wh.fillFull')} />
          </span>
        </span>
        <span className="wp-hint-actions">
          <button type="button" className="wh-zbtn is-text" onClick={expandAll}>
            <Expand size={13} />
            {t('wh.expandAll')}
          </button>
          <button type="button" className="wh-zbtn is-text" onClick={collapseAll}>
            <Shrink size={13} />
            {t('wh.collapseAll')}
          </button>
        </span>
      </div>

      {needle && (
        <div className="wh-results">
          <div className="wh-results-head">{t('wh.resultCount', { n: matches.length })}</div>
          <div className="wh-results-list">
            {matches.slice(0, 40).map(({ loc, list, hit }) => (
              <button
                key={loc}
                type="button"
                className="wh-result"
                onClick={() => {
                  setOpenLoc(loc);
                  const cell = cellByLoc.get(loc);
                  if (cell) {
                    const codes = gRows.get(cell.rack) ?? [cell.rack];
                    setOpenRacks((current) => {
                      const next = new Set(current);
                      codes.forEach((code) => next.add(code));
                      return next;
                    });
                    document.getElementById(`wp-rack-${cell.rack}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                  }
                }}
              >
                <code>{loc}</code>
                <span className="wh-result-po">{hit?.po_no ?? t('wh.slotEmptyShort')}</span>
                <span className="wh-result-name">{hit?.mat_name ?? ''}</span>
                <span className="wh-result-count">{list.length > 0 ? `${list.length} PO` : ''}</span>
              </button>
            ))}
            {matches.length === 0 && <div className="wh-empty">{t('wh.noResult')}</div>}
          </div>
        </div>
      )}

      <div className="wp-plan" role="region" aria-label={t('wh.pageTitle')} ref={planRef}>
        {!map && <div className="wh-empty">{loading ? t('wh.loading') : t('wh.noResult')}</div>}

        {map && (
          <>
            <div className="wp-lanes" data-single={!layout.left.length || !layout.right.length}>
              {layout.left.length > 0 && (
                <div className="wp-lane">
                  <div className="wp-lane-list">{renderLane(layout.left, 'left')}</div>
                </div>
              )}
              {layout.left.length > 0 && layout.right.length > 0 && (
                <div className="wp-aisle" aria-hidden="true">
                  <span />
                </div>
              )}
              {layout.right.length > 0 && (
                <div className="wp-lane" data-side="right">
                  <div className="wp-lane-list">{renderLane(layout.right, 'right')}</div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {openLoc && (
        <aside className="wh-drawer">
          <div className="wh-drawer-head">
            <div>
              <span className="wh-drawer-label">{t('wh.locTitle')}</span>
              {/* key theo ô: đổi ô là nháy lại tên, khớp nhịp với ô sáng trên sơ đồ */}
              <code key={openLoc}>{openLoc}</code>
              {openCell && <span className="wh-drawer-sub">{openCell.rack} · {t('wh.layerShort', { n: openCell.layer })}</span>}
            </div>
            <button type="button" className="btn-icon" onClick={() => setOpenLoc('')}
                    aria-label={t('wh.close')} title={t('wh.close')}>
              <X size={15} />
            </button>
          </div>

          {/* Mức độ đầy: chỉ ô đang có hàng mới cần đo. Kéo là lưu luôn. */}
          {openItems.length > 0 && (
            <div className="wh-fill" data-level={fillLevel(fillDraft ?? 0)}>
              <div className="wh-fill-head">
                <span>{t('wh.fillTitle')}</span>
                <b>{fillDraft ?? 0}%</b>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={fillDraft ?? 0}
                aria-label={t('wh.fillTitle')}
                onChange={(event) => changeFill(event.target.value)}
              />
              <div className="wh-fill-ticks">
                {[0, 25, 50, 75, 100].map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="wh-fill-tick"
                    data-on={(fillDraft ?? 0) === value}
                    onClick={() => changeFill(value)}
                  >
                    {value}%
                  </button>
                ))}
              </div>
            </div>
          )}
          {/* Phần của từng PO trong ô: cột chia theo tỉ lệ, chỉ tô trong phần ô đang đầy. */}
          {openItems.length > 1 && (
            <div className="wh-split">
              <div className="wh-split-head">
                <span>{t('wh.shareTitle')}</span>
                <b>{slotPct > 0 ? `${slotPct}%` : t('wh.shareEmpty')}</b>
              </div>
              <div className="wh-split-track" aria-hidden="true">
                <div className="wh-split-fill" style={{ width: `${slotPct}%` }}>
                  {openItems.map((entry, index) => {
                    const share = openShare.get(entry.key) ?? 0;
                    const color = colorHex(entry.color) || SHARE_COLORS[index % SHARE_COLORS.length];
                    return (
                      <i key={entry.key} data-entry={entry.key}
                         style={{ width: `${share * 100}%`, background: color }}
                         className="wh-split-seg" />
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          <div className="wh-drawer-list">
            {openItems.length === 0 && <div className="wh-empty">{t('wh.slotEmpty')}</div>}
            {openItems.map((entry) => (
              <div
                className="wh-drawer-item"
                key={entry.key}
                style={entry.color && colorHex(entry.color) ? { '--sw': colorHex(entry.color) } : undefined}
              >
                {/* Dòng 1: số PO + phần chiếm của PO này + nút bỏ */}
                <div className="wh-item-head">
                  <span className="wh-item-po">{entry.po_no}</span>
                  <span className="wh-item-share" title={t('wh.shareHint')}>
                    {slotPct > 0
                      ? t('wh.shareOfSlot', { pct: Math.round((openShare.get(entry.key) ?? 0) * slotPct) })
                      : '–'}
                  </span>
                  <button
                    type="button"
                    className="wh-item-remove"
                    onClick={() => removeOne(openLoc, entry.key)}
                    disabled={busy}
                    title={t('wh.removeOne')}
                    aria-label={t('wh.removeOne')}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                <div className="wh-item-mat">{entry.mat_no}</div>
                <div className="wh-item-name" title={entry.mat_name}>{entry.mat_name}</div>
                <div className="wh-item-meta">
                  {entry.on && (
                    <span className="wh-item-date" data-future={entry.on > todayIso}>
                      {formatDate(entry.on)}
                    </span>
                  )}
                  {entry.qty != null && <span className="wh-item-qty">{formatNumber(entry.qty)} {entry.unit}</span>}
                  <span className="wh-item-detail">
                    {[
                      entry.rolls != null ? `${formatNumber(entry.rolls)} ${t('wh.unitRollShort')}` : null,
                      entry.boxes != null ? `${formatNumber(entry.boxes)} ${t('wh.unitBoxShort')}` : null,
                      colorLabel(entry.color, t) || null,
                      entry.note || null,
                    ].filter(Boolean).join(' · ') || t('wh.detailDash')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}
