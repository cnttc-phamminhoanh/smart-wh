import ExcelJS from 'exceljs';

const file = 'C:/Users/germt/OneDrive/Desktop/germton-service/smart-wh/货架编码及分类摆放.xlsx';
const wb = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'ignore', worksheets: 'emit' });

let sheetNo = 0;
for await (const ws of wb) {
  sheetNo += 1;
  console.log(`\n===== SHEET ${sheetNo}: ${ws.name} =====`);
  let n = 0;
  for await (const row of ws) {
    n += 1;
    if (n > 22) { break; }
    const vals = [];
    row.eachCell({ includeEmpty: false }, (cell) => {
      const v = cell.value;
      let text = '';
      if (v === null || v === undefined) text = '';
      else if (typeof v === 'object') {
        if (v.text) text = v.text;
        else if (v.result !== undefined) text = String(v.result);
        else if (v.richText) text = v.richText.map((t) => t.text).join('');
        else if (v.hyperlink) text = v.text ?? v.hyperlink;
        else text = JSON.stringify(v).slice(0, 60);
      } else text = String(v);
      vals.push(`${cell.address}=${text.replace(/\s+/g, ' ').slice(0, 60)}`);
    });
    if (vals.length) console.log(`r${n}: ` + vals.join(' | '));
  }
}
console.log('\nDONE', sheetNo);
