import ExcelJS from 'exceljs';

const file = 'C:/Users/germt/OneDrive/Desktop/germton-service/smart-wh/货架编码及分类摆放.xlsx';
const wb = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'ignore', worksheets: 'emit' });

const textOf = (v) => {
  if (typeof v === 'string') return v.trim();
  if (v == null) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('').trim();
    if (typeof v.text === 'string') return v.text.trim();
    if (typeof v.result === 'string') return v.result.trim();
  }
  return String(v).trim();
};

const re = /^GIF10-([A-F]\d{1,2})-(\d{1,2})-(\d{1,3})$/;

for await (const ws of wb) {
  if (ws.name !== 'F10货架编码') continue;
  for await (const row of ws) {
    const byCol = new Map();
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const text = textOf(cell.value);
      if (text) byCol.set(col, text);
    });
    if (!byCol.size) continue;
    const codes = [...byCol.values()].filter((t) => re.test(t));
    if (!codes.length) continue;
    /* Nhóm theo dãy: liệt kê mã dãy + số ô trên dòng này */
    const racks = new Map();
    codes.forEach((t) => {
      const m = re.exec(t);
      racks.set(m[1], (racks.get(m[1]) || 0) + 1);
    });
    const tail = [...byCol.entries()]
      .filter(([col]) => col >= 37)
      .map(([col, text]) => `${col}:${text}`)
      .join(' ');
    const first = [...byCol.entries()].filter(([col]) => col < 37).slice(0, 1).map(([col, t]) => `${col}:${t}`)[0] ?? '';
    const last = [...byCol.entries()].filter(([col]) => col < 37).slice(-1).map(([col, t]) => `${col}:${t}`)[0] ?? '';
    console.log(`r${row.number} | ${[...racks.entries()].map(([r, n]) => `${r}x${n}`).join(',')} | ${first} .. ${last} | tail ${tail}`);
  }
}
