import fs from 'node:fs';

const FILE = 'C:/Users/germt/OneDrive/Desktop/germton-service/smart-wh/api/data/warehouse-f3.json';
const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
console.log('top slots:', data.slots, '| map.rows:', data.map.rows, '| racks:', data.map.racks.length, '| cells:', data.map.cells.length);
const zoneC = data.zones.find((z) => z.code === 'C');
console.log('zone C:', JSON.stringify({ ...zoneC, racks: zoneC.racks.map((r) => r.code) }));
const c1 = data.map.racks.find((r) => r.code === 'C1');
console.log('rack C1:', JSON.stringify(c1));
console.log('cell C1-4-16:', JSON.stringify(data.map.cells.find((c) => c.loc === 'GIF3-C1-4-16')));
console.log('cells cột của C1:', [...new Set(data.map.cells.filter((c) => c.rack === 'C1').map((c) => c.c))].join(','));
