// The literal tables of the blind flips (P3-43), shared by blind.test.ts and the full gate, blind-full.ts. Nothing here is imported from the code: the enum lists are AE's and the IR's own names,
// the off values are one step from what src/ae/export-defaults.ts says, which blind.test.ts holds equal to this table by key, and each exempt entry says why it owes no account.
import type { CorpusEntry } from './corpus.ts';
import { readEntry, CORPUS_DIR } from './corpus.ts';
import type { Flip, Rules } from './blind.ts';
import path from 'node:path';

/** The groups AE makes and a human cannot rename or switch: a name on one of these is AE's. */
const FIXED = new Set(['ADBE Mask Parade', 'ADBE Effect Parade', 'ADBE Transform Group', 'ADBE Vectors Group', 'ADBE Vector Transform Group', 'ADBE Root Vectors Group', 'ADBE Text Properties', 'ADBE Text Animators', 'ADBE Text Range Advanced', 'ADBE Vector Stroke Dashes', 'ADBE Vector Stroke Taper', 'ADBE Vector Stroke Wave', 'ADBE Text Selectors', 'ADBE Text Animator Properties', 'ADBE Vector Repeater Transform', 'ADBE Layer Styles']);

const BLEND = ['NORMAL', 'MULTIPLY', 'SCREEN', 'ADD', 'DARKEN'];
const INTERP = ['LINEAR', 'BEZIER', 'HOLD'];

export const RULES: Rules = {
  enums: {
    'flags.blend': BLEND,
    'flags.matte.type': ['ALPHA', 'ALPHA_INVERTED', 'LUMA', 'LUMA_INVERTED'],
    'leaf.keys.ae.interpIn': INTERP,
    'leaf.keys.ae.interpOut': INTERP,
    'group.attrs.maskMode': ['ADD', 'SUBTRACT', 'INTERSECT', 'LIGHTEN', 'DARKEN', 'DIFFERENCE', 'NONE'],
    'leaf.value.caps': ['NORMAL', 'ALL', 'SMALL'],
    'leaf.keys.v.caps': ['NORMAL', 'ALL', 'SMALL'],
    'leaf.value.box.vAlign': ['TOP', 'CENTER', 'BOTTOM'],
    'leaf.keys.v.box.vAlign': ['TOP', 'CENTER', 'BOTTOM'],
    'leaf.value.box.autoFit': ['NONE', 'HEIGHT', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE'],
    'leaf.keys.v.box.autoFit': ['NONE', 'HEIGHT', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE'],
    'source.kind': ['solid', 'adjustment', 'footage', 'shape', 'text', 'precomp', 'null'],
    'flags.quality': ['BEST', 'DRAFT', 'WIREFRAME'],
    'flags.samplingQuality': ['BILINEAR', 'BICUBIC'],
    'flags.autoOrient': ['NO_AUTO_ORIENT', 'ALONG_PATH'],
    'flags.frameBlendingType': ['NO_FRAME_BLEND', 'FRAME_MIX', 'PIXEL_MOTION'],
  },
  off: {
    layer: { threeDLayer: true, threeDPerChar: true, autoOrient: 'ALONG_PATH', quality: 'DRAFT', samplingQuality: 'BICUBIC', frameBlendingType: 'FRAME_MIX', preserveTransparency: true, effectsActive: false, audioEnabled: false, timeRemapEnabled: true },
    comp: {
      motionBlur: true, frameBlending: true, pixelAspect: 2, shutterAngle: 90, shutterPhase: -45, displayStartTime: 1, dropFrame: true, resolutionFactor: [1, 2], preserveNestedFrameRate: true, preserveNestedResolution: true,
      renderer: 'ADBE Calder', motionBlurSamplesPerFrame: 8, motionBlurAdaptiveSampleLimit: 64,
    },
    marker: { chapter: 'a chapter', cuePointName: 'a cue', eventCuePoint: false, url: 'https://example.com', frameTarget: '_blank' },
    mask: { rotoBezier: true, maskFeatherFalloff: 'FFO_LINEAR', maskMotionBlur: 'ON' },
    document: {
      fauxBold: true, fauxItalic: true, horizontalScale: 0.5, verticalScale: 0.5, superscript: true, subscript: true, allCaps: true, smallCaps: true, tsume: 0.5, ligature: true, kerning: 40, digitSet: 'ARABIC_DIGITS',
      fontBaselineOption: 'FONT_FAUXED_SUPERSCRIPT', autoKernType: 'NO_AUTO_KERN', lineJoinType: 'LINE_JOIN_ROUND', baselineDirection: 'BASELINE_VERTICAL_ROTATED', noBreak: true, lineOrientation: 'VERTICAL_RIGHT_TO_LEFT', firstLineIndent: 8,
      startIndent: 8, endIndent: 8, direction: 'DIRECTION_RIGHT_TO_LEFT', leadingType: 'JAPANESE_LEADING_TYPE', autoHyphenate: false, everyLineComposer: true, hangingRoman: true,
    },
    run: {
      fauxBold: true, fauxItalic: true, horizontalScale: 0.5, verticalScale: 0.5, baselineShift: 6, tsume: 0.5, leading: 99, autoLeading: false, ligature: true, kerning: 40, digitSet: 'ARABIC_DIGITS', fontCapsOption: 'FONT_ALL_CAPS',
      fontBaselineOption: 'FONT_FAUXED_SUPERSCRIPT', autoKernType: 'NO_AUTO_KERN', applyFill: false, applyStroke: true, strokeWidth: 3, strokeOverFill: false, lineJoinType: 'LINE_JOIN_ROUND', baselineDirection: 'BASELINE_VERTICAL_ROTATED', noBreak: true,
    },
  },
  whole: ['leaf.value.runs.start', 'leaf.value.runs.end', 'leaf.keys.v.runs.start', 'leaf.keys.v.runs.end'],
  pointers: {
    'identity.name': ['/name'],
    'identity.comment': ['/ae/comment'],
    'flags.enabled': ['/ae/enabled'],
    'flags.shy': ['/ae/shy'],
    'flags.guide': ['/ae/guide'],
    'flags.locked': ['/ae/locked'],
    'flags.solo': ['/ae/solo'],
    'flags.motionBlur': ['/ae/motionBlur'],
    'flags.label': ['/ae/label'],
    'flags.blend': ['/blend'],
    'flags.collapse': ['/ae/collapse'],
    'flags.parent': ['/parent'],
    'flags.matte.source': ['/matte'],
    'flags.matte.type': ['/matte'],
    'flags.inPoint': ['/inPoint'],
    'flags.outPoint': ['/outPoint'],
    'flags.startTime': ['/startTime'],
    'flags.stretch': ['/stretch'],
    'flags.dimensionsSeparated': ['/transform/position'],
    'flags.threeDLayer': ['flags/threeDLayer'],
    'flags.threeDPerChar': ['flags/threeDPerChar'],
    'flags.autoOrient': ['flags/autoOrient'],
    'flags.quality': ['flags/quality'],
    'flags.samplingQuality': ['flags/samplingQuality'],
    'flags.frameBlendingType': ['flags/frameBlendingType'],
    'flags.preserveTransparency': ['flags/preserveTransparency'],
    'flags.effectsActive': ['flags/effectsActive'],
    'flags.audioEnabled': ['flags/audioEnabled'],
    'flags.timeRemapEnabled': ['flags/timeRemapEnabled'],
    'source.kind': ['/source', '/footage', '/comp'],
    'source.name': ['/source', '/footage', '/comp'],
    'source.width': ['/source', '/footage', '/comp'],
    'source.height': ['/source', '/footage', '/comp'],
    'source.color': ['/source', '/footage', '/comp'],
    'source.comp': ['/source', '/footage', '/comp'],
    'comp.name': ['/name'],
    'comp.comment': ['/comment'],
    'comp.label': ['/label'],
    'settings.width': ['/width'],
    'settings.height': ['/height'],
    'settings.fps': ['/fps'],
    'settings.duration': ['/durationFrames'],
    'settings.bgColor': ['/bgColor'],
    'settings.workArea': ['/workArea'],
    'settings.hideShyLayers': ['/hideShyLayers'],
  },
};

/** The fields a walk leaves out on purpose, by exact name, each with its reason in one line. */
export const EXEMPT: Readonly<Record<string, string>> = {
  'doc.aebExport': 'the export format\'s version, which names no layer',
  'doc.app.version': 'which After Effects wrote it, which names no layer',
  'doc.app.os': 'which machine wrote it, which names no layer',
  'doc.app.engine': 'which engine ran the exporter, which names no layer',
  'doc.buildId': 'the ingest joins on it, and a wrong one is BUILD_ID_MISMATCH before any read (ae-ingest.test.ts)',
  'doc.scope': 'always full (P3-20), and nothing reads it',
  'doc.channel': 'how the export travelled, which names no layer',
  'doc.roots': 'what was walked, not what a human did: EXPORT_PARTIAL and identity.test.ts hold it',
  'doc.rootsBy': 'how the roots were found: EXPORT_PARTIAL and identity.test.ts hold it',
  'doc.projectComps.itemId': 'identity: reads.test.ts and identity.test.ts hold COMP_NOT_WALKED',
  'doc.projectComps.name': 'a list for the COMP_NOT_WALKED sentence, which names no leaf',
  'doc.filtered.layer': 'a count of what the exporter leaves out, said in AE_FILTERED, and no leaf',
  'doc.filtered.transform': 'a count of what the exporter leaves out, said in AE_FILTERED, and no leaf',
  'doc.filtered.materials': 'a count of what the exporter leaves out, said in AE_FILTERED, and no leaf',
  'doc.filtered.compositing': 'a count of what the exporter leaves out, said in AE_FILTERED, and no leaf',
  'doc.filtered.text': 'a count of what the exporter leaves out, said in AE_FILTERED, and no leaf',
  'doc.filtered.styles': 'a count of what the exporter leaves out, said in AE_FILTERED, and no leaf',
  'doc.filtered.modified': 'a count of what the exporter leaves out, said in AE_FILTERED, and no leaf',
  'doc.timing.startedAt': 'when the export ran',
  'doc.timing.walkMs': 'how long the export took',
  'doc.timing.stringifyMs': 'how long the export took',
  'doc.timing.slowLayer.name': 'how long the export took',
  'doc.timing.slowLayer.ms': 'how long the export took',
  'comp.id': 'the token on a comp\'s comment: identity, held by identity.test.ts and the fuzz, and a record reads through it',
  'comp.itemId': 'AE\'s own id: identity, and a flip is a renumbered project, IDENTITY_IDS_RENUMBERED',
  'identity.token': 'the token on a layer\'s comment: identity, held by identity.test.ts and the fuzz, and a Layer.id on record reads through it',
  'identity.layerId': 'AE\'s own id: identity, and a flip is a renumbered project, IDENTITY_IDS_RENUMBERED',
  'leaf.mn': 'AE\'s own name for the property: another name is another property, which the insert and delete moves of mutate.ts hold',
  'leaf.type': 'AE fixes a property\'s value type, and no edit moves it',
  'leaf.value.ae.composedLineCount': 'read off the layout, a result of what is compared and nothing a human sets',
  'leaf.value.ae.baselineLocs': 'read off the layout, a result of what is compared and nothing a human sets',
  'leaf.value.ae.pointText': 'follows box, which is compared',
  'leaf.played.at': 'what AE plays, read by the exporter for aeb motion verify: a result of the keys, and the document drops it (P3-4)',
  'leaf.played.every': 'what AE plays, read by the exporter for aeb motion verify: a result of the keys, and the document drops it (P3-4)',
  'leaf.played.rows': 'what AE plays, read by the exporter for aeb motion verify: a result of the keys, and the document drops it (P3-4)',
  'leaf.played.rows.v': 'what AE plays, read by the exporter for aeb motion verify: a result of the keys, and the document drops it (P3-4)',
  'leaf.played.rows.i': 'what AE plays, read by the exporter for aeb motion verify: a result of the keys, and the document drops it (P3-4)',
  'leaf.played.rows.o': 'what AE plays, read by the exporter for aeb motion verify: a result of the keys, and the document drops it (P3-4)',
  'leaf.played.rows.closed': 'what AE plays, read by the exporter for aeb motion verify: a result of the keys, and the document drops it (P3-4)',
  'leaf.value.runs.start': 'AE\'s partition is its own and one style over two runs is no change: a style that moves is what the size, font, fill and tracking flips and the run moves of mutate.ts hold',
  'leaf.value.runs.end': 'AE\'s partition is its own and one style over two runs is no change: a style that moves is what the size, font, fill and tracking flips and the run moves of mutate.ts hold',
  'leaf.value.ae.fontObject.postScriptName': 'follows font, which is compared',
  'leaf.value.ae.allCaps': 'follows fontCapsOption, which is compared, and is read-only (p49)',
  'leaf.value.ae.smallCaps': 'follows fontCapsOption, which is compared, and is read-only (p49)',
  'leaf.value.ae.superscript': 'follows fontBaselineOption, which is compared, and is read-only (p49)',
  'leaf.value.ae.subscript': 'follows fontBaselineOption, which is compared, and is read-only (p49)',
  'leaf.value.ae.fontObject.familyName': 'follows font, which is compared',
  'leaf.value.ae.fontObject.styleName': 'follows font, which is compared',
  'leaf.value.ae.fontObject.name': 'follows font, which is compared',
  'leaf.value.ae.fontObject.location': 'where this machine keeps the font, which no human set',
  'leaf.value.ae.fontObject.isSubstitute': 'a fact of this machine, said at the build as FONT_SUBSTITUTED',
  'leaf.value.ae.justification': 'AE\'s name of justification, which is compared',
  'leaf.value.ae.fontCapsOption': 'AE\'s name of caps, which is compared',
  'leaf.value.ae.boxVerticalAlignment': 'AE\'s name of box.vAlign, which is compared',
  'leaf.value.ae.boxAutoFitPolicy': 'AE\'s name of box.autoFit, which holds every policy by the IR\'s name (HEIGHT for HEIGHT_CURSOR, HEIGHT_PRECISE_BOUNDS, HEIGHT_BASELINE, NONE) and is compared, so the policy is flipped there',
  'off.document.superscript': 'follows fontBaselineOption, which is compared, and is read-only (p49)',
  'off.document.subscript': 'follows fontBaselineOption, which is compared, and is read-only (p49)',
  'off.document.allCaps': 'follows fontCapsOption, which is compared, and is read-only (p49)',
  'off.document.smallCaps': 'follows fontCapsOption, which is compared, and is read-only (p49)',
};

/** What a field means on one key or one layer: a reason, or undefined where the flip owes an account. */
export function exemptOf(f: Flip): string | undefined {
  const named = EXEMPT[f.field] ?? EXEMPT[f.field.replace('leaf.keys.v.', 'leaf.value.')];
  if (named !== undefined) return named;
  if (f.context.root === true && (f.field === 'group.name' || f.field === 'group.enabled')) return 'the root group repeats identity.name and flags.enabled, which are flipped';
  if (f.context.group !== undefined && (FIXED.has(f.context.group) || f.context.group.endsWith('/enabled')) && f.field === 'group.name') return 'a group AE makes, which no human renames';
  const key = f.context.leaf?.keys?.[f.context.key ?? 0];
  const n = f.context.leaf?.keys?.length ?? 0;
  const at = f.context.key ?? 0;
  if (f.field.startsWith('marker.') && (f.where.includes('.params') || f.field === 'marker.comment' || f.field === 'marker.t' || f.field === 'marker.protected')) {
    const list = (f.context.leaf?.value ?? f.comp?.markers ?? []) as { comment: string }[];
    const own = list[at]?.comment;
    if (own !== undefined && /^(aeb$|aeb conflict:|needs-human:|AEB FAILED AT|spring k=)/.test(own)) return 'a marker the pipeline wrote, which holds identity and no human\'s work (P3-18, P3-34)';
  }
  if (f.field === 'source.kind' && f.context.shared === true) return 'two layers hold this token, and with a record a holder of another kind is no such layer (P3-34): the flip says who is who, which identity.test.ts holds';
  if (f.field === 'flags.collapse' && (f.layer?.source?.kind === 'shape' || f.layer?.source?.kind === 'text')) return 'reads true on every shape and text layer whatever a build wrote (P3-5)';
  // a text of several runs: AE reads a document member from the first character, and what stands per run is read from the runs
  const doc = (f.context.leaf?.value ?? key?.v) as { runs?: { start: number }[]; box?: { autoFit?: string } } | null | undefined;
  const split = (doc?.runs?.length ?? 0) > 0;
  if (split && /^off\.document\./.test(f.field) && f.field.slice('off.document.'.length) in RULES.off.run) return 'on a text of several runs this member stands per run, and off.run moves each of them';
  if (split && /^leaf\.(value|keys\.v)\.(font|size|fill|tracking)/.test(f.field)) return 'a run at the first character stands over this: the character is compared, and the run\'s own flip moves it (nativeTextDoc)';
  if (doc?.box?.autoFit !== undefined && ['HEIGHT', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE'].includes(doc.box.autoFit) && /\.box\.size\[1\]$/.test(f.where)) return 'a box AE fits to its text, under any policy but NONE, keeps the width alone (tolerance.ts sameBox)';
  if (key?.ae !== undefined && /^leaf\.keys\.ae\.(easeIn|easeOut)\./.test(f.field)) {
    const inSide = f.field.startsWith('leaf.keys.ae.easeIn');
    if ((inSide ? key.ae.interpIn : key.ae.interpOut) !== 'BEZIER') return 'a side that is not BEZIER reads a chord AE works out (P3-5)';
    if (key.ae.roving === true) return 'a roving key\'s ease is AE\'s (6.5 step 8)';
    if (f.field.endsWith('.speed') && (inSide ? at === 0 : at === n - 1)) return 'a side past the end reads speed 0 (p19)';
  }
  if (f.field === 'leaf.keys.t' && key?.ae?.roving === true) return 'AE gives a roving key its time (6.5 step 8)';
  if (f.field === 'leaf.value' && f.context.leaf?.type === 'Custom') return 'a Custom value has no readable form (AE_UNCOMPARED)';
  return undefined;
}

/** The entries the flips run over. */
export const BLIND_ENTRIES = ['live-kitchen', 'live-section7', 'live-ui-card', 'edited/live-kitchen', 'edited/live-section7', 'edited/live-ui-card'];

export function blindEntries(): CorpusEntry[] {
  return BLIND_ENTRIES.map((n) => readEntry(path.join(CORPUS_DIR, `${n}.json.gz`)));
}
