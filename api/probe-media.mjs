import fs from 'node:fs';
import JSZip from 'jszip';

const file = 'C:/Users/germt/OneDrive/Desktop/germton-service/smart-wh/货架编码及分类摆放.xlsx';
const outDir = 'C:/Users/germt/AppData/Local/Temp/swh-shot/xlsx-media';
fs.mkdirSync(outDir, { recursive: true });
const zip = await JSZip.loadAsync(fs.readFileSync(file));
const names = Object.keys(zip.files).filter((n) => /^xl\/media\//.test(n));
console.log('media files:', names.length);
for (const name of ['xl/media/image8.png']) {
  const data = await zip.file(name).async('nodebuffer');
  const out = `${outDir}/${name.split('/').pop()}`;
  fs.writeFileSync(out, data);
  console.log(out, data.length);
}
