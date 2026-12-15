import ExcelJS from 'exceljs';

const file = 'C:/Users/germt/OneDrive/Desktop/germton-service/smart-wh/货架编码及分类摆放.xlsx';
const target = process.argv[2] ?? 'F10货架区域图';
const wb = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'ignore', worksheets: 'emit' });

const textOf = (v) => {
  if (typeof v === 'string') return v.trim();
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('').trim();
    if (typeof v.text === 'string') return v.text.trim();
    if (typeof v.result === 'string') return v.result.trim();
    if (typeof v.formula === 'string') return `=${v.formula}`;
    if (v.error) return String(v.error);
  }
  return String(v).trim();
};

let cols = 0;
let rows = 0;
for await (const ws of wb) {
  if (ws.name !== target) continue;
  const lines = [];
  for await (const row of ws) {
    const parts = [];
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const text = textOf(cell.value);
      if (!text) return;
      cols = Math.max(cols, col);
      parts.push(`${cell.address || `${row.number}:${col}`}=${text.slice(0, 28).replace(/\s+/g, '_')}`);
    });
    rows = Math.max(rows, row.number);
    if (parts.length) lines.push(`r${row.number} | ${parts.join(' | ')}`);
  }
  console.log(`== ${ws.name}: ${lines.length} dòng có chữ, tối đa ${rows} dòng, ${cols} cột`);
  lines.slice(0, 200).forEach((line) => console.log(line));
}
