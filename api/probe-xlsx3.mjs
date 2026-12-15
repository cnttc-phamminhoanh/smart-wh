import ExcelJS from 'exceljs';

const file = 'C:/Users/germt/OneDrive/Desktop/germton-service/smart-wh/货架编码及分类摆放.xlsx';
const wb = new ExcelJS.stream.xlsx.WorkbookReader(file, { sharedStrings: 'cache', hyperlinks: 'ignore', styles: 'ignore', worksheets: 'emit' });

const re = /^GIF10-([A-Z]\d{1,2})-(\d{1,2})-(\d{1,3})$/;
const cells = new Map(); // loc -> {rack, layer, slot}

for await (const ws of wb) {
  if (ws.name !== 'F10货架编码') continue;
  for await (const row of ws) {
    row.eachCell({ includeEmpty: false }, (cell) => {
      const v = cell.value;
      let text = '';
      if (typeof v === 'string') text = v.trim();
      else if (v && typeof v === 'object') {
        if (v.richText) text = v.richText.map((t) => t.text).join('').trim();
        else if (typeof v.text === 'string') text = v.text.trim();
        else if (typeof v.result === 'string') text = v.result.trim();
      }
      const m = re.exec(text);
      if (m) cells.set(text, { rack: m[1], layer: Number(m[2]), slot: Number(m[3]) });
    });
  }
}

const byRack = new Map();
for (const [loc, info] of cells) {
  if (!byRack.has(info.rack)) byRack.set(info.rack, { layers: new Set(), slots: new Set(), locs: [] });
  const r = byRack.get(info.rack);
  r.layers.add(info.layer);
  r.slots.add(info.slot);
  r.locs.push(loc);
}

const racks = [...byRack.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
console.log('total cells:', cells.size, 'racks:', racks.length);
for (const rack of racks) {
  const r = byRack.get(rack);
  const layers = [...r.layers].sort((a, b) => a - b);
  const slots = [...r.slots].sort((a, b) => a - b);
  console.log(`${rack}: layers=${layers.join(',')} slots=${slots.length} (${slots[0]}..${slots[slots.length - 1]}) cells=${r.locs.length}`);
}
const zones = {};
for (const rack of racks) {
  const z = rack.replace(/\d+$/, '');
  zones[z] = (zones[z] || 0) + 1;
}
console.log('zones:', JSON.stringify(zones));
