// render_tables.mjs : p06_matchnames.json -> results/matchname-tables.md (checked-in reference table)
import fs from 'node:fs';
const r = JSON.parse(fs.readFileSync('results/p06_matchnames.json', 'utf8'));
const out = [];
out.push('# AE 26.5 matchname tables (measured by p06_matchnames.jsx)', '', `app.version ${r.app_version}. Columns: matchName | display name | propertyValueType | default value | min | max. "cs" = typeof canSetValue readback. Groups are shown as **bold** rows with their children indented.`, '');
function fmt(v) { return v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)); }
function rows(items, depth, acc) {
  for (const it of items) {
    const ind = ' '.repeat(depth * 4);
    if (it.kids) { acc.push(`| ${ind}**${it.mn}** | ${it.nm} | group(${it.grp}) | | | |`); rows(it.kids, depth + 1, acc); }
    else acc.push(`| ${ind}\`${it.mn}\` | ${it.nm} | ${it.t}${it.el ? ' (elided)' : ''} | ${fmt(it.v)} | ${fmt(it.min)} | ${fmt(it.max)} |`);
  }
}
const keys = Object.keys(r).filter(k => k.startsWith('T_'));
for (const k of keys) {
  const t = r[k];
  const title = k.slice(2);
  out.push(`## ${title}${t && t.name ? ` ("${t.name}")` : ''}`, '');
  if (Array.isArray(t) && t.length && t[0].can !== undefined) {
    out.push('| matchName | canAddProperty | display name | type | default | min | max |', '|---|---|---|---|---|---|---|');
    for (const row of t) out.push(`| \`${row.mn}\` | ${row.can} | ${fmt(row.nm)} | ${fmt(row.t)} | ${fmt(row.v)} | ${fmt(row.min)} | ${fmt(row.max)} |`);
  } else {
    out.push('| matchName | display name | type | default | min | max |', '|---|---|---|---|---|---|');
    const acc = []; rows(Array.isArray(t) ? t : t.children, 0, acc); out.push(...acc);
  }
  out.push('');
}
out.push('## Misc listings', '');
for (const k of ['effects_canAddProperty', 'dropShadow_opacity_scale', 'stroke_dashes_info', 'vectorGroup_children', 'rootVectors_children', 'shapeLayer_topLevel', 'textProperties_children', 'textAnimator_children', 'selectors_canAdd']) out.push(`- **${k}**: \`${JSON.stringify(r[k])}\``);
for (const k of Object.keys(r).filter(k => k.startsWith('ERROR'))) out.push(`- **${k}**: ${r[k]}`);
fs.writeFileSync('results/matchname-tables.md', out.join('\n'));
console.log('wrote results/matchname-tables.md', out.length, 'lines; tables:', keys.length);
