import 'dotenv/config';
import { query } from './src/db.mjs';

const rows = await query(`
  SELECT
    n.status,
    COUNT(*) AS tong,
    SUM(CASE WHEN ISNULL(h.def03,'') = N'未打印' THEN 1 ELSE 0 END) AS chua_in,
    SUM(CASE WHEN ISNULL(h.def03,'') = N'已打印' THEN 1 ELSE 0 END) AS da_in,
    SUM(CASE WHEN h.sheet_no IS NULL THEN 1 ELSE 0 END) AS khong_con_erp,
    SUM(CASE WHEN ISNULL(h.sheet_sta,'') = '1' THEN 1 ELSE 0 END) AS erp_da_duyet
  FROM swh.issue_notice n WITH (NOLOCK)
  LEFT JOIN dbo.scm_out1 h WITH (NOLOCK) ON h.sheet_no = n.sheet_no
  GROUP BY n.status`);
console.log('THEO TRANG THAI:', JSON.stringify(rows, null, 0));

const detail = await query(`
  SELECT COUNT(*) AS tong,
    SUM(CASE WHEN ISNULL(h.def03,'') = N'未打印' AND ISNULL(h.sheet_sta,'') <> '1' THEN 1 ELSE 0 END) AS hop_le
  FROM swh.issue_notice n WITH (NOLOCK)
  LEFT JOIN dbo.scm_out1 h WITH (NOLOCK) ON h.sheet_no = n.sheet_no`);
console.log('TONG / CON HOP LE:', JSON.stringify(detail));

process.exit(0);
