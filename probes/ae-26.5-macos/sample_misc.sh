#!/bin/zsh
# pixel evidence for p10 and p12
cd "$(dirname "$0")"
echo "== p10 track matte (B_via_A 100,100 | C_via_A 200,100 | outsideA 300,100 | outsideA_top 100,20)"
for t in ALPHA LUMA ALPHA_INVERTED LUMA_INVERTED; do node png.mjs results/p10_$t.png 100,100 200,100 300,100 100,20 2>&1 | tr '\n' ' '; echo; done
echo "== p12a inside stroke: ref band [35,45] & [155,165]; inside expected [240,250] & [350,360]"
node png.mjs results/p12_a_inside.png 30,100 40,100 50,100 100,100 160,100 170,100 237,100 245,100 255,100 300,100 345,100 355,100 363,100 300,55 300,65 300,75
node png.mjs results/p12_a_inside_alt.png 237,100 245,100 255,100 300,100 355,100 363,100
echo "== p12b dash rows: scan x=20..380 at y=40 (off 0), 80 (+5), 120 (-5), 160 (0 no addProperty), 200 (solid ref)"
node -e '
import("./png.mjs").then(({decodePng})=>{ const fs=require("fs"); const img=decodePng(fs.readFileSync("results/p12_b_dash.png"));
 for (const y of [40,80,120,160,200]) { let runs=[], cur=null; for (let x=15;x<=385;x++){ const p=img.px(x,y); const ink=p[0]<128; if(ink&&cur===null)cur=x; if(!ink&&cur!==null){runs.push([cur,x-1]);cur=null;} } if(cur!==null)runs.push([cur,385]); console.log("y="+y+" ink runs:", JSON.stringify(runs.slice(0,6)), "count", runs.length); } });'
echo "== p12d bpc: gray50 at (15,20), color at (45,20)"
for b in 8 16 32; do node png.mjs results/p12_d_${b}bpc.png 15,20 45,20 2>&1 | tr '\n' ' '; echo; done
