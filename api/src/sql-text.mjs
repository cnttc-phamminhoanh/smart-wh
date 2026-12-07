/**
 * Câu SQL nghiệp vụ để chung trong code — deploy không phải chép file .sql lên server.
 *
 * Trước đây hai câu này nằm ở api/sql/*.sql (không đưa lên git). Nay để ngay trong code
 * cho gọn khâu triển khai; sửa câu SQL thì sửa tại đây rồi chạy lại API.
 */

/**
 * Câu SQL danh sách PO — 30 ngày trước và 30 ngày sau hôm nay.
 *
 * Lấy nguyên từ câu SQL nghiệp vụ của khách:
 * - Bộ lọc 30 ngày đã nằm trong câu này (tính theo o.del_date), nên API KHÔNG thêm
 * điều kiện ngày lần nữa; các bộ lọc khác (nhóm mã, Loại NPL, từ khóa, NCC trả lời)
 * vẫn được bọc thêm bên ngoài.
 * - Đã bỏ ORDER BY ở cuối: API tự sắp xếp (mặc định theo Mã & tên NPL) và phân trang.
 * - `gap_pmc_day` trong câu gốc được đặt lại tên `gap_pmc_date` cho trùng tên cột trên UI.
 *
 * Cột trả về nhiều hơn file Excel cũ: fail_foc_qty, r_fail_qty, r_fail_foc_qty,
 * temp_rcv_usd, po_unit_no, temp_rcv_unit_no — UI đã có cột cho các trường này.
 */
export const PO_LIST_SQL = `
select
  o1.check_date as po_date, o.sheet_no as po_no, o.sheet_id as po_id,
  o.goods_no as mat_no, g.goods_name as mat_name, gt.goods_type as mat_type, gt.goods_type_desc as mat_type_desc,
  o.sheet_qty as po_qty, n.sheet_qty as temp_rcv_qty, n.sheet_qty1 as temp_foc_qty,
  n1.sheet_date as temp_rcv_date, o.del_date as su_reply_date, datediff(day, o.del_date, isnull(n1.sheet_date, getdate())) as late_date,
  p.req_date as pmc_date, datediff(day, p.req_date, n1.sheet_date) as gap_pmc_date,
  n.return_qty as fail_qty, n.return_qty1 as fail_foc_qty, n.return_qty + n.return_qty1 as total_fail_qty,
  case when n.sheet_qty > 0 then (n.return_qty/ n.sheet_qty) * 100 else 0 end as r_fail_qty,
  case when n.sheet_qty1 > 0 then (n.return_qty/ n.sheet_qty1) * 100 else 0 end as r_fail_foc_qty,
  case when (n.sheet_qty + n.sheet_qty) > 0 then ((n.return_qty + n.return_qty1) / (n.sheet_qty + n.sheet_qty1)) * 100 else 0 end as r_total_fail_qty,
  case
    when i.sheet_no is not null and i.sheet_sta = 1 then N'Da nhap kho chinh thuc'
    when i.sheet_no is not null and i.sheet_sta <> 1 then N'Da gui yeu cau nhap kho chinh thuc'
    when n.sheet_no is not null and n.sheet_sta1 = 1 then 'Da kiem IQC'
    when n.sheet_no is not null and n.sheet_sta1 <> 1 then 'Dang doi kiem IQC'
    when n.sheet_no is null then 'Hang chua ve nha may'
    when datediff(day, o.del_date, getdate()) > 0 then 'Lo hang tre hen'
    when datediff(day, o.del_date, getdate()) between -3 and -1 then 'Lo hang du kien sap ve'
    when datediff(day, o.del_date, getdate()) = 0 then 'Lo hang du kien ve hom nay'
  else 'Lo hang chua giao' end as status_po,
  (n.sheet_pri * n.sheet_qty * c.cur_rate) / c2.cur_rate as temp_rcv_usd,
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
