import fs from 'node:fs';
import { walkRifx } from './extract.mjs';
const buf = fs.readFileSync(process.argv[2]);
const chunks = walkRifx(buf);
let lastLayer = null;
for (let i = 0; i < chunks.length; i++) {
  const c = chunks[i];
  if (c.id === 'LIST' && c.ltype === 'Layr') lastLayer = null;
  if (c.id === 'Utf8' && c.parent === 'Layr' && lastLayer === null) lastLayer = c.data.toString('utf8');
  if (c.id === 'tdmn' && c.data.toString('latin1').replace(/\0+$/, '') === 'ADBE Vector Grad Colors') {
    const next = chunks.slice(i + 1, i + 12).map(x => x.id === 'LIST' ? `LIST(${x.ltype})` : `${x.id}[${x.size}]`).join(' ');
    const u = chunks.slice(i + 1, i + 12).find(x => x.id === 'Utf8');
    const want = process.argv.slice(3);
    if (!want.length || want.includes(lastLayer)) console.log(lastLayer, '::', next, u ? '\n   XML head: ' + JSON.stringify(u.data.toString('utf8').slice(0, 120)) + ' ... Stops Color sample: ' + JSON.stringify((u.data.toString('utf8').split('Stops Color</key>')[1] || '').slice(0, 160)) : '');
  }
}
