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
 * Chi tiet ton kho (tung lo) — nguon duy nhat cho ca bang "Chi tiet ton kho"
 * lan bieu do tron "Gia tri ton kho theo nam".
 *
 * Vi sao gop lam mot cau:
 * - Chi tiet va bieu do cung mot tap dong, nen tong USD tren bieu do luon bang
 *   tong cua bang chi tiet dang loc (truoc day la 2 cau rieng, de lech nhau).
 * - Chi phai quet bi_stock mot lan moi lan nap; bieu do duoc cong don trong Node
 *   tu chinh danh sach dong nay, khong ton them luot SQL nao.
 * - Khong ORDER BY o SQL: sap xep tang chi phi tren ERP, de Node sap sau khi nap.
 *
 * Cot thua so voi cau goc cua nguoi dung: end_usd (de cong USD cho bieu do),
 * mat_group + wh_year (2 ky tu dau ma hang va nam nhap kho).
 * Chi lay kho 101, lo con hang (end_qty > 0), nhom M1–M6, 4 nam gan nhat.
 */
export const STOCK_DETAIL_SQL = `
SET NOCOUNT ON;
select
  st.made_lot          as mat_lot,
  st.goods_type_desc   as mat_type,
  st.goods_no          as mat_no,
  st.goods_name        as mat_name,
  st.stock_in_date     as po_wh_date,
  datediff(day, st.stock_in_date, getdate()) as stock_days,
  st.end_qty           as stock_qty,
  st.end_usd           as stock_usd,
  left(st.goods_no, 2) as mat_group,
  year(st.stock_in_date) as wh_year
from bi_stock st with (nolock)
where st.st_no = '101'
  and st.end_qty > 0
  and left(st.goods_no, 2) in ('M1', 'M2', 'M3', 'M4', 'M5', 'M6')
  and st.stock_in_date >= datefromparts(year(getdate()) - 3, 1, 1)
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
