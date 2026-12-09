/**
 * Câu SQL nghiệp vụ để chung trong code — deploy không phải chép file .sql lên server.
 *
 * Trước đây hai câu này nằm ở api/sql/*.sql (không đưa lên git). Nay để ngay trong code
 * cho gọn khâu triển khai; sửa câu SQL thì sửa tại đây rồi chạy lại API.
 */

/**
 * Câu SQL danh sách PO — 30 ngày trước và 30 ngày sau hôm nay.
 *
 * Bản 12/2026 (theo câu SQL điều chỉnh của khách):
 * - Gộp theo dòng PO (po_no + po_id + mat_no): mỗi PO chỉ còn 1 dòng dù có nhiều phiếu
 *   báo giao. Số nhận / số FOC / số lỗi / tiền USD đều là tổng (sum) của các phiếu đó,
 *   nên cột số không còn bị nhân đôi như bản cũ (bản cũ không gộp, mỗi phiếu 1 dòng).
 * - Ngày hẹn trả NCC lấy `o.su_del_date` (bản cũ lấy `o.del_date`); cửa sổ 30 ngày
 *   vẫn tính theo `o.del_date` trong WHERE.
 * - `gap_pmc_day` giữ nguyên tên gốc; API đổi sang `gap_pmc_date` cho trùng cột trên UI.
 * - Đã bỏ ORDER BY ở cuối: API tự sắp xếp và phân trang.
 */
export const PO_LIST_SQL = `
select
  o1.check_date as po_date, o.sheet_no as po_no, o.sheet_id as po_id,
  o.goods_no as mat_no, g.goods_name as mat_name, gt.goods_type as mat_type, gt.goods_type_desc as mat_type_desc,
  o.sheet_qty as po_qty, sum(n.sheet_qty) as temp_rcv_qty, sum(n.sheet_qty1) as temp_foc_qty,
  max(n1.sheet_date) as temp_rcv_date,
  o.su_del_date as su_reply_date,
  datediff(day, o.su_del_date, isnull(max(n1.sheet_date), getdate())) as late_date,
  p.req_date as pmc_date,
  datediff(day, p.req_date, max(n1.sheet_date)) as gap_pmc_day,
  sum(n.return_qty) as fail_qty,
  sum(n.return_qty1) as fail_foc_qty,
  sum(n.return_qty) + sum(n.return_qty1) as total_fail_qty,
  case when sum(n.sheet_qty) > 0 then (sum(n.return_qty) / sum(n.sheet_qty)) * 100 else 0 end as r_fail_qty,
  case when sum(n.sheet_qty1) > 0 then (sum(n.return_qty) / sum(n.sheet_qty1)) * 100 else 0 end as r_fail_foc_qty,
  case when (sum(n.sheet_qty) + sum(n.sheet_qty1)) > 0
       then ((sum(n.return_qty) + sum(n.return_qty1)) / (sum(n.sheet_qty) + sum(n.sheet_qty1))) * 100
       else 0 end as r_total_fail_qty,
  case
    when max(n.sheet_no) is not null then N'Kiểm IQC'
    when max(n.sheet_no) is null then 'Hang chua ve nha may'
    when datediff(day, o.su_del_date, getdate()) > 0 then 'Lo hang tre hen'
    when datediff(day, o.su_del_date, getdate()) between -3 and -1 then 'Lo hang du kien sap ve'
    when datediff(day, o.su_del_date, getdate()) = 0 then 'Lo hang du kien ve hom nay'
  else 'Lo hang chua giao' end as status_po,
  (avg(n.sheet_pri) * sum(n.sheet_qty) * c.cur_rate) / c2.cur_rate as temp_rcv_usd,
  o.unit_no as po_unit_no, n.unit_no as temp_rcv_unit_no
from pur_order2 o with (nolock)
inner join pur_order1 o1 with(nolock) on o.sheet_no = o1.sheet_no
inner join bas_goods g with(nolock) on g.goods_no = o.goods_no
inner join bas_goods_type gt with(nolock) on gt.goods_type = g.goods_type
left join pur_notice2 n with(nolock) on n.pur_no = o.sheet_no and n.pur_id = o.sheet_id
left join pur_notice1 n1 with(nolock) on n1.sheet_no = n.sheet_no
left join pur_in2 i with(nolock) on i.notice_no = n.sheet_no and i.notice_id = n.sheet_id
left join pur_in1 i1 with(nolock) on i.sheet_no = i1.sheet_no
left join pur_plan2 p with(nolock) on p.sheet_no = o.plan_no and p.sheet_id = o.plan_id
left join pur_plan1 p1 with(nolock) on p1.sheet_no = p.sheet_no
left join bas_cur_acc c with(nolock) on c.cur_code = o1.cur_no and c.acc_period = FORMAT(CAST(o1.sheet_date AS DATE), 'yyyyMM')
left join bas_cur_acc c2 with(nolock) on c2.cur_code = 'USD' and c2.acc_period = FORMAT(CAST(o1.sheet_date AS DATE), 'yyyyMM')
where
  i.sheet_no is null
  and o.close_sw = 0
  and datediff(day, o.del_date, getdate()) between -30 and 30
  and o.sheet_sta = 1
  and (n.adj_result <> 2 or n.adj_result is null)
  and o1.close_sw = 0
  and p.close_sw = 0
  and p1.close_sw = 0
  and left (o.goods_no, 1) <> 'N'
group by
  o1.check_date, o.sheet_no, o.sheet_id, o.goods_no, g.goods_name,
  gt.goods_type, gt.goods_type_desc, o.sheet_qty, o.su_del_date, p.req_date,
  c.cur_rate, c2.cur_rate, o.unit_no, n.unit_no
`.trim();

/**
 * Câu SQL "Chi tiết nhập hàng" cho dashboard — 6 tháng gần nhất (tính theo ngày nhập),
 * chỉ các mã hàng M1–M6, chỉ phiếu báo giao còn mở.
 *
 * Ghi chú khi tích hợp:
 * - Thêm cột `po_no` (o.sheet_no) mà câu gốc không có: bảng chi tiết trên UI có cột PO,
 *   và biểu đồ "PO nhận theo tháng" cần đếm số PO khác nhau nên phải giữ lại khoá này.
 * - Không đổi điều kiện lọc nào khác so với câu gốc của khách.
 */
export const RECEIPT_DETAIL_SQL = `
select
  n.def02 as style,
  gt.goods_type_desc as mat_type,
  o.goods_no as mat_no,
  g.goods_name as mat_name,
  p.req_date as pmc_date,
  o.del_date as supply_date,
  n1.sheet_date as rcv_date,
  n.sheet_qty as qty,
  n.unit_no as unit,
  case when datediff(day, o.del_date, isnull(n1.sheet_date, getdate())) <= -7 then N'PO sớm'
       when datediff(day, o.del_date, isnull(n1.sheet_date, getdate())) > 0   then N'Trễ'
       else N'Bình thường' end as status,
  datediff(day, p.req_date, n1.sheet_date) as gap_days,
  o.sheet_no as po_no
from pur_notice2 n with (nolock)
inner join pur_notice1 n1 with (nolock) on n1.sheet_no = n.sheet_no
inner join pur_order2 o with (nolock) on n.pur_no = o.sheet_no and n.pur_id = o.sheet_id
inner join pur_order1 o1 with (nolock) on o.sheet_no = o1.sheet_no
inner join pur_plan2 p with (nolock) on p.sheet_no = o.plan_no and p.sheet_id = o.plan_id
inner join pur_plan1 p1 with (nolock) on p1.sheet_no = p.sheet_no
inner join bas_goods g with (nolock) on g.goods_no = o.goods_no
inner join bas_goods_type gt with (nolock) on gt.goods_type = g.goods_type
where p.close_sw = 0 and p1.close_sw = 0
  and n1.sheet_date >= DATEADD(MONTH, DATEDIFF(MONTH, 0, GETDATE()) - 5, 0)
  and n1.sheet_date <  DATEADD(MONTH, DATEDIFF(MONTH, 0, GETDATE()) + 1, 0)
  and left(o.goods_no, 2) in ('M1', 'M2', 'M3', 'M4', 'M5', 'M6')
  and n.sheet_no is not null
`.trim();

/**
 * Chi tiết tồn kho + biểu đồ tồn theo năm + tổng quan tồn theo tháng — một câu duy nhất,
 * chạy trên máy chủ BI (nơi có bảng bi_stock và linked server [rds] trỏ về ERP).
 *
 * Ngày nhập kho dùng để chia năm/tháng là `wh_date`, không phải stock_in_date:
 * - Nếu lô đã từng chuyển kho 122 → 101 thì lấy ngày phiếu chuyển kho gần nhất
 *   (scm_db1/scm_db2, st_no = 122, st_no1 = 101, phiếu đã xác nhận).
 * - Chưa chuyển kho lần nào thì lấy stock_in_date.
 * Nhờ vậy một lô nhập kho 101 từ lâu nhưng mới chuyển từ 122 sang sẽ rơi đúng tháng/năm
 * chuyển kho, giống hệt câu SQL gốc của khách.
 *
 * Cột thêm so với câu gốc: end_usd (cộng tiền cho biểu đồ), mat_group + wh_year
 * (2 ký tự đầu mã hàng và năm của wh_date). Không ORDER BY — Node sắp xếp sau khi nạp.
 */
const stockLotsSql = (matGroupsOnly) => `
SET NOCOUNT ON;
WITH tf AS (
  SELECT d.goods_no, d.made_lot, MAX(h.sheet_date) AS tf_date
  FROM [rds].[erp_t8_gi].dbo.scm_db1 h WITH (NOLOCK)
  JOIN [rds].[erp_t8_gi].dbo.scm_db2 d WITH (NOLOCK) ON d.sheet_no = h.sheet_no
  WHERE d.st_no = '122' AND d.st_no1 = '101' AND h.sheet_sta = '1'
  GROUP BY d.goods_no, d.made_lot
), src AS (
  SELECT st.cust_style, st.made_lot, st.goods_type_desc, st.goods_no, st.goods_name,
         COALESCE(tf.tf_date, st.stock_in_date) AS wh_date, st.end_qty, st.end_usd
  FROM bi_stock st WITH (NOLOCK)
  LEFT JOIN tf ON tf.goods_no = st.goods_no AND tf.made_lot = st.made_lot
  WHERE st.st_no = '101' AND st.end_qty > 0${matGroupsOnly ? `
    AND LEFT(st.goods_no, 2) IN ('M1', 'M2', 'M3', 'M4', 'M5', 'M6')` : ''}
)
SELECT
  made_lot           AS mat_lot,
  goods_type_desc    AS mat_type,
  goods_no           AS mat_no,
  goods_name         AS mat_name,
  cust_style         AS style,
  wh_date            AS po_wh_date,
  DATEDIFF(DAY, wh_date, GETDATE()) AS stock_days,
  CASE WHEN wh_date < DATEADD(DAY, -30, GETDATE()) THEN 1 ELSE 0 END AS is_aged,
  end_qty            AS stock_qty,
  end_usd            AS stock_usd,
  LEFT(goods_no, 2)  AS mat_group,
  YEAR(wh_date)      AS wh_year
FROM src
WHERE wh_date >= DATEFROMPARTS(YEAR(GETDATE()) - 3, 1, 1)
`.trim();

/**
 * Như STOCK_DETAIL_SQL nhưng KHÔNG lọc M1–M6 — dùng cho bảng chi tiết của 2 thẻ
 * "tổng giá trị tồn kho" và "tồn kho hơn 1 tháng", để tổng bảng bằng đúng số trên thẻ
 * (câu SQL tổng hợp của khách cũng không lọc nhóm hàng).
 */
export const STOCK_ALL_LOTS_SQL = stockLotsSql(false);

/** Bản có lọc M1–M6 — dùng cho bảng chi tiết tồn kho trên dashboard. */
export const STOCK_DETAIL_SQL = stockLotsSql(true);

/**
 * Sáu con số thẻ KPI — đúng câu SQL tổng hợp của khách, chạy một lần trên máy chủ BI.
 *
 * 1. empty_slots        : 1.750 ô kệ − số ô kệ đang có hàng (wh_placements, qty > 0)
 * 2. stock_usd          : tổng giá trị tồn 101 (mọi nhóm hàng, 4 năm gần nhất)
 * 3. early_usd          : giá trị lô về sớm ≥ 7 ngày trong 6 tháng gần nhất (quy USD)
 * 4. stock_usd_over_1m  : phần tồn đã nằm kho > 30 ngày
 * 5. fail_lot_count     : số lô IQC FAIL (kho 154 hiện tại + snapshot tháng trước)
 * 6. due_week_lot_count : số lô dự kiến về trong 7 ngày tới, chưa có phiếu nhận
 */
export const KPI_SUMMARY_SQL = `
SET NOCOUNT ON;
DROP TABLE IF EXISTS #tf;

DECLARE @total_slots    int = 1750;
DECLARE @occupied_slots int;
DECLARE @empty_slots    int;

SELECT @occupied_slots = COUNT(DISTINCT loc)
FROM [rds].[erp_t8_gi].swh.wh_placements WITH (NOLOCK)
WHERE qty > 0;
SET @empty_slots = @total_slots - ISNULL(@occupied_slots, 0);

SELECT CAST(d.goods_no AS varchar(50))  AS goods_no,
       CAST(d.made_lot AS varchar(100)) AS made_lot,
       MAX(h.sheet_date)                AS tf_date
INTO #tf
FROM [rds].[erp_t8_gi].dbo.scm_db1 h WITH (NOLOCK)
JOIN [rds].[erp_t8_gi].dbo.scm_db2 d WITH (NOLOCK) ON d.sheet_no = h.sheet_no
WHERE d.st_no = '122' AND d.st_no1 = '101' AND h.sheet_sta = '1' AND d.goods_no LIKE 'M[1-6]%'
GROUP BY d.goods_no, d.made_lot;

DECLARE @stock_usd decimal(18,2), @stock_usd_over_1m decimal(18,2);
SELECT @stock_usd         = SUM(st.end_usd),
       @stock_usd_over_1m = SUM(CASE WHEN x.wh_date < DATEADD(DAY, -30, GETDATE()) THEN st.end_usd ELSE 0 END)
FROM bi_stock st WITH (NOLOCK)
LEFT JOIN #tf tf ON tf.goods_no = st.goods_no AND tf.made_lot = st.made_lot
CROSS APPLY (SELECT COALESCE(tf.tf_date, st.stock_in_date) AS wh_date) x
WHERE st.st_no = '101' AND st.end_qty > 0
  AND x.wh_date >= DATEFROMPARTS(YEAR(GETDATE()) - 3, 1, 1);

DECLARE @early_usd decimal(18,2);
SELECT @early_usd = early_usd FROM OPENQUERY([rds], '
  SELECT SUM(n.sheet_qty * n.sheet_pri * c.cur_rate / NULLIF(c2.cur_rate, 0)) AS early_usd
  FROM erp_t8_gi.dbo.pur_notice1 n1 WITH (NOLOCK)
  JOIN erp_t8_gi.dbo.pur_notice2 n  WITH (NOLOCK) ON n.sheet_no = n1.sheet_no
  JOIN erp_t8_gi.dbo.pur_order2  o  WITH (NOLOCK) ON n.pur_no = o.sheet_no AND n.pur_id = o.sheet_id
  JOIN erp_t8_gi.dbo.pur_order1  o1 WITH (NOLOCK) ON o.sheet_no = o1.sheet_no
  JOIN erp_t8_gi.dbo.pur_plan2   p  WITH (NOLOCK) ON p.sheet_no = o.plan_no AND p.sheet_id = o.plan_id
  JOIN erp_t8_gi.dbo.pur_plan1   p1 WITH (NOLOCK) ON p1.sheet_no = p.sheet_no
  LEFT JOIN erp_t8_gi.dbo.bas_cur_acc c  WITH (NOLOCK) ON c.cur_code = o1.cur_no AND c.acc_period = CONVERT(CHAR(6), o1.sheet_date, 112)
  LEFT JOIN erp_t8_gi.dbo.bas_cur_acc c2 WITH (NOLOCK) ON c2.cur_code = ''USD'' AND c2.acc_period = CONVERT(CHAR(6), o1.sheet_date, 112)
  WHERE p.close_sw = 0 AND p1.close_sw = 0 AND o.goods_no LIKE ''M[1-6]%''
    AND n1.sheet_sta = ''1'' AND n.sheet_sta = ''1'' AND (n.adj_result <> 2 OR n.adj_result IS NULL)
    AND n1.sheet_date >= DATEADD(MONTH, DATEDIFF(MONTH, 0, GETDATE()) - 5, 0)
    AND n1.sheet_date <  DATEADD(MONTH, DATEDIFF(MONTH, 0, GETDATE()) + 1, 0)
    AND DATEDIFF(DAY, o.del_date, n1.sheet_date) <= -7');

DECLARE @fail_lot_count int;
DECLARE @period char(6) = CONVERT(CHAR(6), DATEADD(MONTH, -1, GETDATE()), 112);
SELECT @fail_lot_count = COUNT(*)
FROM (
  SELECT st.goods_no, st.made_lot
  FROM bi_stock st WITH (NOLOCK)
  WHERE st.st_no = '154' AND st.end_qty > 0
    AND EXISTS (SELECT 1
                FROM [rds].[erp_t8_gi].dbo.pur_in2 b WITH (NOLOCK)
                JOIN [rds].[erp_t8_gi].dbo.pur_in1 a WITH (NOLOCK) ON a.sheet_no = b.sheet_no
                WHERE b.st_no = '154' AND a.sheet_sta = '1'
                  AND b.goods_no = st.goods_no AND b.made_lot = st.made_lot)
  UNION
  SELECT v.item_code, v.lot_no
  FROM [rds].[erp_t8_gi].dbo.v_cutoff_four_in_one_snapshot v WITH (NOLOCK)
  WHERE v.period_key = @period AND v.source_code = 'T8_WH' AND v.category_code = 'IQC_FAIL' AND v.balance_qty > 0
) t;

DECLARE @due_week_lot_count int;
SELECT @due_week_lot_count = COUNT(*)
FROM [rds].[erp_t8_gi].dbo.pur_order2 o WITH (NOLOCK)
JOIN [rds].[erp_t8_gi].dbo.pur_order1 o1 WITH (NOLOCK) ON o.sheet_no = o1.sheet_no
JOIN [rds].[erp_t8_gi].dbo.pur_plan2  p  WITH (NOLOCK) ON p.sheet_no = o.plan_no AND p.sheet_id = o.plan_id
JOIN [rds].[erp_t8_gi].dbo.pur_plan1  p1 WITH (NOLOCK) ON p1.sheet_no = p.sheet_no
WHERE o.close_sw = 0 AND o1.close_sw = 0 AND o.sheet_sta = 1 AND p.close_sw = 0 AND p1.close_sw = 0
  AND o.goods_no LIKE 'M[1-6]%'
  AND o.del_date >= CAST(GETDATE() AS date)
  AND o.del_date <  DATEADD(DAY, 7, CAST(GETDATE() AS date))
  AND NOT EXISTS (SELECT 1 FROM [rds].[erp_t8_gi].dbo.pur_notice2 n WITH (NOLOCK)
                  WHERE n.pur_no = o.sheet_no AND n.pur_id = o.sheet_id);

SELECT ISNULL(@empty_slots, 0)        AS empty_slots,
       ISNULL(@stock_usd, 0)          AS stock_usd,
       ISNULL(@early_usd, 0)          AS early_usd,
       ISNULL(@stock_usd_over_1m, 0)  AS stock_usd_over_1m,
       ISNULL(@fail_lot_count, 0)     AS fail_lot_count,
       ISNULL(@due_week_lot_count, 0) AS due_week_lot_count;

DROP TABLE IF EXISTS #tf;
`.trim();

/**
 * Danh sách lô về sớm ≥ 7 ngày trong 6 tháng gần nhất — cùng điều kiện và cùng công thức
 * tiền với KPI_SUMMARY_SQL, nên cộng cột amount của bảng này ra đúng số trên thẻ "giao sớm".
 *
 * Không join bas_goods để lấy tên hàng: gần 9.400 dòng × tên hàng dài làm câu truy vấn
 * chậm gấp 3–4 lần; tên hàng của 50 dòng đang hiện được tra riêng (goodsNameSql).
 */
export const EARLY_LOTS_SQL = `
select n1.sheet_date as rcv_date,
       o.sheet_no as po_no,
       o.goods_no as mat_no,
       n.def02 as style,
       o.del_date as due_date,
       n.sheet_qty as qty,
       isnull(n.unit_no, o.unit_no) as unit_no,
       (n.sheet_qty * n.sheet_pri * c.cur_rate / NULLIF(c2.cur_rate, 0)) as amount,
       datediff(day, o.del_date, n1.sheet_date) as gap_days
from pur_notice1 n1 with (nolock)
join pur_notice2 n with (nolock) on n.sheet_no = n1.sheet_no
join pur_order2 o with (nolock) on n.pur_no = o.sheet_no and n.pur_id = o.sheet_id
join pur_order1 o1 with (nolock) on o.sheet_no = o1.sheet_no
join pur_plan2 p with (nolock) on p.sheet_no = o.plan_no and p.sheet_id = o.plan_id
join pur_plan1 p1 with (nolock) on p1.sheet_no = p.sheet_no
left join bas_cur_acc c with (nolock) on c.cur_code = o1.cur_no
  and c.acc_period = convert(char(6), o1.sheet_date, 112)
left join bas_cur_acc c2 with (nolock) on c2.cur_code = 'USD'
  and c2.acc_period = convert(char(6), o1.sheet_date, 112)
where p.close_sw = 0 and p1.close_sw = 0 and o.goods_no like 'M[1-6]%'
  and n1.sheet_sta = '1' and n.sheet_sta = '1'
  and (n.adj_result <> 2 or n.adj_result is null)
  and n1.sheet_date >= dateadd(month, datediff(month, 0, getdate()) - 5, 0)
  and n1.sheet_date <  dateadd(month, datediff(month, 0, getdate()) + 1, 0)
  and datediff(day, o.del_date, n1.sheet_date) <= -7
`.trim();

/** Danh sách lô dự kiến về trong 7 ngày tới, chưa có phiếu nhận — cùng điều kiện với KPI_SUMMARY_SQL. */
export const DUE_WEEK_LOTS_SQL = `
select o.sheet_no as po_no,
       o.goods_no as mat_no,
       o.del_date as due_date,
       o.sheet_qty as qty,
       o.unit_no as unit_no
from pur_order2 o with (nolock)
join pur_order1 o1 with (nolock) on o.sheet_no = o1.sheet_no
join pur_plan2 p with (nolock) on p.sheet_no = o.plan_no and p.sheet_id = o.plan_id
join pur_plan1 p1 with (nolock) on p1.sheet_no = p.sheet_no
where o.close_sw = 0 and o1.close_sw = 0 and o.sheet_sta = 1 and p.close_sw = 0 and p1.close_sw = 0
  and o.goods_no like 'M[1-6]%'
  and o.del_date >= cast(getdate() as date)
  and o.del_date < dateadd(day, 7, cast(getdate() as date))
  and not exists (select 1 from pur_notice2 n with (nolock)
                  where n.pur_no = o.sheet_no and n.pur_id = o.sheet_id)
`.trim();

/** Lô IQC FAIL đang còn hàng ở kho 154 (đã có phiếu nhập 154) — chạy trên máy chủ BI. */
export const FAIL_154_LOTS_SQL = `
select st.goods_no as mat_no, st.made_lot as mat_lot, st.end_qty as qty
from bi_stock st with (nolock)
where st.st_no = '154' and st.end_qty > 0
  and exists (select 1
              from [rds].[erp_t8_gi].dbo.pur_in2 b with (nolock)
              join [rds].[erp_t8_gi].dbo.pur_in1 a with (nolock) on a.sheet_no = b.sheet_no
              where b.st_no = '154' and a.sheet_sta = '1'
                and b.goods_no = st.goods_no and b.made_lot = st.made_lot)
`.trim();

/** Lô IQC FAIL còn tồn trong snapshot tháng trước — chạy trên máy chủ BI (linked server [rds]). */
export const FAIL_SNAPSHOT_LOTS_SQL = `
declare @period char(6) = convert(char(6), dateadd(month, -1, getdate()), 112);
select v.item_code as mat_no, v.lot_no as mat_lot, v.balance_qty as qty, v.item_name as mat_name
from [rds].[erp_t8_gi].dbo.v_cutoff_four_in_one_snapshot v with (nolock)
where v.period_key = @period and v.source_code = 'T8_WH' and v.category_code = 'IQC_FAIL'
  and v.balance_qty > 0
`.trim();

/** Tên hàng cho danh sách lô fail (bi_stock ở kho 154 không có tên hàng). */
export const goodsNameSql = (matNos) => `
select g.goods_no as mat_no, g.goods_name as mat_name
from bas_goods g with (nolock)
where g.goods_no in (${matNos.map((code) => `'${String(code).replace(/'/g, "''")}'`).join(', ') || "''"})
`.trim();


/**
 * Cau SQL tim nhom ma nguyen phu lieu trong bas_goods_type.
 *
 * Tra ve 2 cot: code (goods_type) va name (goods_type_desc).
 * Tim theo ca ma va ten; ma bat dau bang tu khoa duoc uu tien len truoc.
 */
export const GOODS_TYPE_SQL = `
SELECT TOP (@limit)
    t.goods_type      AS code,
    t.goods_type_desc AS name
FROM bas_goods_type t WITH (NOLOCK)
WHERE (@q = N''
   OR t.goods_type LIKE N'%' + @q + N'%'
   OR t.goods_type_desc LIKE N'%' + @q + N'%')
ORDER BY
    CASE WHEN t.goods_type LIKE @q + N'%' THEN 0 ELSE 1 END,
    LEN(t.goods_type),
    t.goods_type
`.trim();
