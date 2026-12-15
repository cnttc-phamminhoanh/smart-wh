import ExcelJS from 'exceljs';

const file = 'C:/Users/germt/OneDrive/Desktop/germton-service/smart-wh/货架编码及分类摆放.xlsx';
const wb = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'ignore', worksheets: 'emit' });

const want = new Set(['F10货架编码', '货架总清单', 'F10货架区域图', 'F3货架区域图']);
for await (const ws of wb) {
  if (!want.has(ws.name)) continue;
  console.log(`\n##### ${ws.name} #####`);
  let n = 0;
  for await (const row of ws) {
    n += 1;
    const get = (col) => {
      const v = row.getCell(col).value;
      if (v === null || v === undefined) return '';
      if (typeof v === 'object') {
        if (v.richText) return v.richText.map((t) => t.text).join('');
        if (v.text) return v.text;
        if (v.result !== undefined) return String(v.result);
        return '';
      }
      return String(v);
    };
    if (ws.name === 'F10货架编码') {
      if (n <= 2) { console.log(`r${n} RAW: ` + ['A','B','AL','AM','AN','AO','AP'].map((c) => `${c}=${get(c)}`).join(' | ')); continue; }
      const rack = get('AM'); const layer = get('AL'); const cnt = get('AN'); const first = get('B'); const last = get('AK');
      if (rack || layer || cnt) console.log(`r${n}: rack=${rack} layer=${layer} count=${cnt} slotHi=${first} slotLo=${last}`);
      else if (get('A') || get('B')) console.log(`r${n}: (other) A=${get('A')} B=${get('B')}`);
      continue;
    }
    const vals = ['A','B','C','D','E','F','H','L'].map((c) => get(c)).filter(Boolean);
    if (vals.length) console.log(`r${n}: ` + vals.join(' | '));
  }
  console.log(`rows seen: ${n}`);
}
console.log('\nDONE');
