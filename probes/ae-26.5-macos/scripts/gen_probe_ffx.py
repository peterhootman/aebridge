"""Generate the gradient .ffx matrix for p02 using followup-1/tools/gen_ffx.py (build, gradient_xml)."""
import sys, os, struct, re
TOOLS = '/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/research/followup-1/tools'
TPL = '/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/research/followup-1/out/template_grad2.ffx'
sys.path.insert(0, TOOLS)
from gen_ffx import build, gradient_xml
OUT = sys.argv[1]
ROOT = (-1, 'ADBE Root Vectors Group'); VG = 'ADBE Vector Group'; CONT = (-1, 'ADBE Vectors Group')
GF = 'ADBE Vector Graphic - G-Fill'; GS = 'ADBE Vector Graphic - G-Stroke'; GC = (-1, 'ADBE Vector Grad Colors')
def stops2(k): return [dict(pos=0.0, r=k/20, g=0.0, b=0.0, a=1.0), dict(pos=1.0, r=0.0, g=k/20, b=1.0, a=0.5)]
def stops7(k): return [dict(pos=i/6, r=k/20, g=i/6, b=1-i/6, a=(1.0 if i % 2 == 0 else 0.5)) for i in range(7)]
def path(gi, kind, fi): return [ROOT, (gi, VG), CONT, (fi, kind), GC]
cases = {
  'a2': (1, stops2, path(0, GF, 1)), 'a7': (2, stops7, path(0, GF, 1)),
  'b2': (3, stops2, path(0, GF, 2)), 'b7': (4, stops7, path(0, GF, 2)),
  'c2': (5, stops2, path(1, GF, 1)), 'c7': (6, stops7, path(1, GF, 1)),
  'd2': (7, stops2, path(0, GS, 1)), 'd7': (8, stops7, path(0, GS, 1)),
  'e2_wrongidx': (9, stops2, path(0, GF, 0)),
  'e7_wrongall': (10, stops7, [ROOT, (3, VG), CONT, (7, 'ADBE Vector Graphic - Fill'), GC]),
  'g2_startend': (12, stops2, path(0, GF, 1)),
  'h2_nosel': (13, stops2, path(0, GF, 1)),
  'i2_notviewer': (14, stops2, path(0, GF, 1)),
  'j2_selcolors': (15, stops2, path(0, GF, 1)),
  'k2_gfillpath_on_gstroke': (16, stops2, path(0, GF, 2)),
  'l2_unsorted': (17, (lambda k: [dict(pos=1.0, r=k/20, g=0.0, b=0.0, a=1.0), dict(pos=0.0, r=0.0, g=k/20, b=1.0, a=1.0)]), path(0, GF, 1)),
}
for name, (k, fn, p) in cases.items():
    open(os.path.join(OUT, name + '.ffx'), 'wb').write(build(gradient_xml(fn(k)), p))
# unequal alpha/color stop count (3 alpha stops, 2 color stops), like AEUX template_grad5
def xml_unequal(k):
    x = gradient_xml(stops2(k)).decode()
    return x.encode()
# (f) AEUX template: raw bytes (RIFX body only, placeholders intact) and runtime-substituted (what AEUX does)
t = open(TPL, 'rb').read()
riff_end = struct.unpack('>I', t[4:8])[0] + 8
open(os.path.join(OUT, 'f0_template_raw.ffx'), 'wb').write(t[:riff_end])
k = 11
pts = [dict(rampPoint=0.0, midPoint=0.5, opacity=1.0, color=[k/20, 0.0, 0.0]), dict(rampPoint=1.0, midPoint=0.5, opacity=0.5, color=[0.0, k/20, 1.0])]
s = t[:riff_end]
def fl(v): return ('<float>%.8f</float>' % v).encode()
for i, p in enumerate(pts):
    s = s.replace(('points[%d].rampPoint' % i).encode(), fl(p['rampPoint']))
    s = s.replace(('points[%d].midPoint' % i).encode(), fl(p['midPoint']))
    s = s.replace(('points[%d].opacity' % i).encode(), fl(p['opacity']))
    for c in range(3): s = s.replace(('points[%d].color[%d]' % (i, c)).encode(), fl(p['color'][c]))
# AEUX pre-sized the Utf8 chunk for 25-byte floats; verify the substituted chunk length equals its size field
i = s.find(b'Utf8'); n = struct.unpack('>I', s[i+4:i+8])[0]
xml = s[i+8:]
print('template substituted: declared Utf8 size', n, 'actual bytes after header', len(xml), 'placeholders left', s.count(b'points['))
open(os.path.join(OUT, 'f1_template_subst.ffx'), 'wb').write(s)
print('wrote', len(cases) + 2, 'ffx files to', OUT)
