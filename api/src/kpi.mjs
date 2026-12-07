import { query } from './db.mjs';

/**
 * Bảng chi tiết mở ra khi bấm vào thẻ KPI trên dashboard quản lý kho.
 *
 * Nguồn: dữ liệu mua hàng thật trong ERP (PO → phiếu tạm nhập → kế hoạch PMC → đơn bán
 * để lấy Khách hàng / Style / CRD), tính bằng USD theo tỉ giá của kỳ kế toán.
 *
 * 4 kiểu bảng:
 *  - stock    : các lô đang nằm kho tạm (đã tạm nhập, chưa nhập kho chính thức) 13 tháng gần nhất
 *  - early    : trong số đó, lô về sớm hơn ngày giao hàng của PO
 *  - aged     : trong số đó, lô đã nằm kho hơn 30 ngày
 *  - incoming : lô chưa về, dự kiến về trong 7 ngày tới (giống danh sách PO)
 */

const JOINS = `
  from pur_order2 o with(nolock)
  inner join pur_order1 o1 with(nolock) on o1.sheet_no = o.sheet_no
  inner join bas_goods g with(nolock) on g.goods_no = o.goods_no
  left join pur_notice2 n with(nolock) on n.pur_no = o.sheet_no and n.pur_id = o.sheet_id
  left join pur_notice1 n1 with(nolock) on n1.sheet_no = n.sheet_no
  left join pur_in2 i with(nolock) on i.notice_no = n.sheet_no and i.notice_id = n.sheet_id
  left join pur_plan2 p with(nolock) on p.sheet_no = o.plan_no and p.sheet_id = o.plan_id
  left join so_inf s with(nolock) on s.ord_no = o.ord_no and s.ord_id = o.ord_id
  left join bas_cur_acc c with(nolock) on c.cur_code = o1.cur_no
    and c.acc_period = FORMAT(CAST(o1.sheet_date AS DATE), 'yyyyMM')
  left join bas_cur_acc c2 with(nolock) on c2.cur_code = 'USD'
    and c2.acc_period = FORMAT(CAST(o1.sheet_date AS DATE), 'yyyyMM')
`;

const PRI = `isnull(n.sheet_pri, o.sheet_pri)`;
const QTY = `isnull(n.sheet_qty, o.sheet_qty)`;
const AMOUNT = `(${PRI} * ${QTY} * isnull(c.cur_rate, 1)) / isnull(nullif(c2.cur_rate, 0), 1)`;
const LATE_DAYS = `datediff(day, o.del_date, n1.sheet_date)`;
const STOCK_DAYS = `datediff(day, n1.sheet_date, getdate())`;

const COMMON_WHERE = `
  o.close_sw = 0 and o.sheet_sta = 1 and o1.close_sw = 0
  and i.sheet_no is null
  and n.sheet_no is not null and n.sheet_qty > 0
  and (n.adj_result <> 2 or n.adj_result is null)
`;

/** Lô đang nằm kho tạm: đã tạm nhập, chưa nhập kho chính thức. */
const STOCK_WHERE = `${COMMON_WHERE}
  and n1.sheet_date is not null
  and n1.sheet_date >= dateadd(month, -13, getdate())`;

const WHERE = {
  stock: STOCK_WHERE,
  early: `${STOCK_WHERE} and ${LATE_DAYS} < 0`,
  aged: `${STOCK_WHERE} and ${STOCK_DAYS} > 30`,
  /* Chưa về: chưa có phiếu tạm nhập, ngày giao hàng nằm trong 7 ngày tới.
     Lô chưa về thường chưa có phiếu báo hàng (n) nên không đòi n.sheet_no. */
  incoming: `
    o.close_sw = 0 and o.sheet_sta = 1 and o1.close_sw = 0
    and i.sheet_no is null
    and n1.sheet_date is null
    and (n.sheet_no is null or n.adj_result <> 2 or n.adj_result is null)
    and o.del_date >= cast(getdate() as date)
    and o.del_date < dateadd(day, 8, cast(getdate() as date))`,
};

export const KPI_KINDS = Object.keys(WHERE);

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

const isoDate = (value) => {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
};

/** Bốn con số trên thẻ KPI, tính cùng nguồn với bảng chi tiết để bấm vào là khớp. */
export const getKpiSummary = async () => {
  const stock = await query(`
    select count(*) as lots,
           sum(${AMOUNT}) as total,
           sum(case when ${LATE_DAYS} < 0 then ${AMOUNT} else 0 end) as early,
           sum(case when ${STOCK_DAYS} > 30 then ${AMOUNT} else 0 end) as aged
    ${JOINS}
    where ${STOCK_WHERE}`);

  const incoming = await query(`
    select count(*) as lots
    ${JOINS}
    where ${WHERE.incoming}`);

  const row = stock[0] ?? {};
  return {
    stock: round2(row.total),
    stockLots: Number(row.lots ?? 0),
    early: round2(row.early),
    aged: round2(row.aged),
    incoming: Number(incoming[0]?.lots ?? 0),
  };
};

export const getKpiDetail = async ({ kind = 'stock', q = '', page = 1, pageSize = 50 } = {}) => {
  const condition = WHERE[kind] ?? WHERE.stock;
  const needle = String(q).trim().toLowerCase();

  const filter = needle
    ? ` and (lower(o.sheet_no) like '%${needle.replace(/'/g, "''")}%'
        or lower(o.goods_no) like '%${needle.replace(/'/g, "''")}%'
        or lower(g.goods_name) like '%${needle.replace(/'/g, "''")}%'
        or lower(isnull(s.buyer, '')) like '%${needle.replace(/'/g, "''")}%'
        or lower(isnull(s.style, '')) like '%${needle.replace(/'/g, "''")}%')`
    : '';

  const size = Math.min(Math.max(Number(pageSize) || 50, 10), 200);
  const wantPage = Math.max(Number(page) || 1, 1);
  let offset = (wantPage - 1) * size;

  /* Một câu truy vấn duy nhất: vừa lấy dòng của trang, vừa lấy tổng số dòng + tổng tiền
     (count(*) over() / sum() over()). Trước đây phải chạy 2 lần nên bấm thẻ rất chậm. */
  const build = (off) => `
    select * from (
      select s.buyer as customer, s.style as style, s.crd as crd,
             o.goods_no as mat_no, g.goods_name as mat_name,
             o.sheet_no as po_no, o.del_date as due_date,
             ${AMOUNT} as amount,
             ${QTY} as qty, isnull(n.unit_no, o.unit_no) as unit_no,
             n1.sheet_date as rcv_date, p.req_date as pmc_date, o.su_del_date as su_date,
             case when n.sheet_qty > 0 then (n.return_qty / n.sheet_qty) * 100 else 0 end as fail_pct,
             ${LATE_DAYS} as late_days, ${STOCK_DAYS} as stock_days,
             count(*) over() as total_rows,
             sum(${AMOUNT}) over() as total_amount
      ${JOINS}
      where ${condition}${filter}
    ) t
    order by ${kind === 'incoming' ? 'due_date asc, po_no' : 'stock_days desc, amount desc, po_no'}
    offset ${off} rows fetch next ${size} rows only`;

  let rows = await query(build(offset));
  let total = Number(rows[0]?.total_rows ?? 0);

  /* Trang yêu cầu vượt quá số trang (hiếm): lấy lại ở trang cuối */
  if (rows.length === 0 && wantPage > 1) {
    const last = await query(`
      select count(*) as total
      ${JOINS}
      where ${condition}${filter}`);
    total = Number(last[0]?.total ?? 0);
    offset = Math.max(0, Math.ceil(total / size) - 1) * size;
    rows = total > 0 ? await query(build(offset)) : [];
  }

  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(wantPage, pages);

  return {
    kind,
    total,
    pages,
    page: current,
    totalAmount: round2(rows[0]?.total_amount),
    rows: rows.map((row) => ({
      customer: row.customer ?? '',
      style: row.style ?? '',
      crd: isoDate(row.crd),
      matNo: row.mat_no ?? '',
      matName: row.mat_name ?? '',
      poNo: row.po_no ?? '',
      dueDate: isoDate(row.due_date),
      amount: round2(row.amount),
      qty: Math.round(Number(row.qty ?? 0) * 100) / 100,
      unit: row.unit_no ?? '',
      rcvDate: isoDate(row.rcv_date),
      pmcDate: isoDate(row.pmc_date),
      suDate: isoDate(row.su_date),
      failPct: Math.round(Number(row.fail_pct ?? 0) * 10) / 10,
      earlyDays: row.late_days === null || row.late_days === undefined ? null : Math.max(0, -Number(row.late_days)),
      stockDays: row.stock_days === null || row.stock_days === undefined ? null : Number(row.stock_days),
    })),
  };
};
