import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const file = 'C:/Users/germt/OneDrive/Desktop/germton-service/smart-wh/货架编码及分类摆放.xlsx';
const outDir = 'C:/Users/germt/AppData/Local/Temp/swh-shot/xlsx-media';
fs.mkdirSync(outDir, { recursive: true });
const zip = await JSZip.loadAsync(fs.readFileSync(file));
const xml = (name) => zip.file(name)?.async('string');

const sheetPath = 'xl/worksheets/sheet5.xml';
const sheet = await xml(sheetPath);
console.log('sheet5 length:', sheet.length);
const relPath = 'xl/worksheets/_rels/sheet5.xml.rels';
const sheetRels = await xml(relPath);
console.log('sheet rels:', sheetRels);

const drawingRels = [...(sheetRels ?? '').matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => ({ id: m[1], target: m[2] }));
console.log('parsed rels:', JSON.stringify(drawingRels));

for (const rel of drawingRels) {
  const name = path.posix.normalize(path.posix.join('xl/worksheets', rel.target));
  const body = await xml(name);
  if (!body) { console.log('missing', name); continue; }
  console.log(`--- ${name} (${body.length} bytes)`);
  const anchors = [...body.matchAll(/<xdr:(oneCellAnchor|twoCellAnchor)[\s\S]*?<\/xdr:\1>/g)].map((m) => m[0]);
  console.log('anchors:', anchors.length);
  anchors.slice(0, 12).forEach((a, i) => {
    const from = /<xdr:from><xdr:col>(\d+)<\/xdr:col>.*?<xdr:row>(\d+)<\/xdr:row>/s.exec(a);
    const to = /<xdr:to><xdr:col>(\d+)<\/xdr:col>.*?<xdr:row>(\d+)<\/xdr:row>/s.exec(a);
    const embed = /r:embed="([^"]+)"/.exec(a);
    const size = /<a:ext cx="(\d+)" cy="(\d+)"/.exec(a);
    console.log(i, 'from', from && `${from[1]},${from[2]}`, 'to', to && `${to[1]},${to[2]}`, 'embed', embed?.[1], 'size', size && `${size[1]}x${size[2]}`);
  });
  const relsName = path.posix.join(path.posix.dirname(name), '_rels', `${path.posix.basename(name)}.rels`);
  const drawingRelXml = await xml(relsName);
  console.log('drawing rels xml:', drawingRelXml?.slice(0, 1200));
}
