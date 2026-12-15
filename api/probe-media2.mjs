import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const file = 'C:/Users/germt/OneDrive/Desktop/germton-service/smart-wh/货架编码及分类摆放.xlsx';
const outDir = 'C:/Users/germt/AppData/Local/Temp/swh-shot/xlsx-media';
fs.mkdirSync(outDir, { recursive: true });
const zip = await JSZip.loadAsync(fs.readFileSync(file));
const xml = (name) => zip.file(name)?.async('string');

for (const [sheetName, sheetPath] of [['F3', 'xl/worksheets/sheet3.xml'], ['F10', 'xl/worksheets/sheet5.xml']]) {
  const relsPath = `xl/worksheets/_rels/${path.posix.basename(sheetPath)}.rels`;
  const relsXml = await xml(relsPath);
  if (!relsXml) { console.log(sheetName, 'no rels'); continue; }
  const targets = [...relsXml.matchAll(/Target="([^"]+)"/g)].map((m) => m[1]);
  for (const target of targets) {
    if (!/drawings\//.test(target)) continue;
    const drawingPath = path.posix.normalize(path.posix.join('xl/worksheets', target));
    const drawingXml = await xml(drawingPath);
    const drawingRels = await xml(path.posix.join(path.posix.dirname(drawingPath), '_rels', `${path.posix.basename(drawingPath)}.rels`));
    const media = [...(drawingRels ?? '').matchAll(/Id="([^"]+)"[^>]*Target="([^"]+\.(?:png|jpe?g))"/g)]
      .map((m) => m[2]);
    for (const mediaTarget of media) {
      const name = path.posix.normalize(path.posix.join('xl/drawings', mediaTarget));
      const data = await zip.file(name)?.async('nodebuffer');
      if (!data) { console.log('missing', name); continue; }
      const out = `${outDir}/${sheetName}-${path.posix.basename(name)}`;
      fs.writeFileSync(out, data);
      console.log(sheetName, '->', out, data.length);
    }
    const anchors = [...drawingXml.matchAll(/r:embed="([^"]+)"/g)].length;
    console.log(sheetName, 'anchors:', anchors);
  }
}
