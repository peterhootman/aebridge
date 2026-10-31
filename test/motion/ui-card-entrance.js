// UI Card entrance, about 2 seconds, written the way Claude uses workflow 2: read `aeb ls`, write this, look at the sheet.
// The banner lands, the identity follows, the stats and tiles stagger in, the progress bar fills while its number counts
// up, and the Follow button takes its accent colour. Every line stays inside the frames that clip it (Header, Stats Bar):
// the first draft overshot them and `aeb render` listed each one under "Cut by a comp edge" in fidelity.md.
//
// The scene is the committed UI Card fixture, imported first. From a clean clone, at the repo root:
//   node bin/aeb.js import figma test/fixtures/figma/mcp/ui-card --source mcp -o work/ui-card.aeir.json
//   node bin/aeb.js motion run test/motion/ui-card-entrance.js --scene work/ui-card.aeir.json -o work/ui-card-entrance.aeir.json
//   node bin/aeb.js render work/ui-card-entrance.aeir.json -o work/ui-card-entrance --every 5 --sheet --gif
// -o may name another folder: aeb motion run copies the avatar image to <output>.assets/, so aeb build ae takes it from there too.
import { motion, ease, spring, stagger } from 'aeb/motion';

export default motion('UI Card', ({ comp, sel, selAll, cue }) => {
  comp.fps(30).duration('2s');

  // the heart turns into a star where it stands. Written first: a morph reads the parent chain as it is at this line
  sel('Icon Heart Curves').path(0).morphTo(sel('Icon Star').path(0), { at: 38, dur: 14, ease: ease.inOutCubic, inPlace: true });

  // banner and what sits on it
  const banner = sel('Banner Linear Gradient');
  banner.position.from([0, -24], { relative: true }).to({ at: 0, dur: 16, ease: ease.outQuint });
  banner.opacity.keys([[0, 0], [10, 100]], { ease: ease.outCubic });
  sel('Radial Blob').opacity.keys([[4, 0], [18, 100]], { ease: ease.outCubic });
  sel('Back Arrow Flipped H').position.from([-20, 0], { relative: true }).to({ at: 6, dur: 14, ease: ease.outCubic });
  sel('Back Arrow Flipped H').opacity.keys([[6, 0], [14, 100]]);
  const badge = sel('Badge New Rotated 15');
  badge.scale.from([0, 0]).to([100, 100], { at: 10, dur: 14, ease: ease.outBack });
  badge.rotation.from(-30, { relative: true }).to({ at: 10, dur: 14, ease: ease.outBack });
  const chip = sel('Glass Chip Background Blur');
  chip.opacity.keys([[12, 0], [22, 100]]);
  chip.position.from([12, 0], { relative: true }).to({ at: 12, dur: 14, ease: ease.outCubic });

  // who this is: the name tracks in and stays inside its clipped frame
  const avatar = sel('Header/Avatar');
  avatar.scale.from([70, 70]).to([100, 100], { at: 8, dur: 16, ease: ease.outCubic });
  avatar.opacity.keys([[8, 0], [16, 100]]);
  const name = sel('Name Stack/Name');
  name.text.tracking.keys([[10, 6], [30, 0]], { ease: ease.outCubic });
  name.text.opacity.keys([[10, 0], [22, 100]]);
  sel('Name Stack/Subtitle Two Runs').opacity.keys([[16, 0], [28, 100]]);

  sel('Stats Bar Top Border/» Stats Bar Top Border border').opacity.keys([[14, 0], [24, 100]]);

  // the stats drop in one after another, inside the bar's clip
  selAll('Stats Bar Top Border/Stat *').each((s, i) => {
    s.position.from([0, -6], { relative: true }).to({ at: 16 + stagger(i, 4), dur: 14, ease: ease.outCubic });
    s.opacity.keys([[16 + stagger(i, 4), 0], [26 + stagger(i, 4), 100]]);
  });

  // the tiles spring up left to right
  selAll('Icon Row/Tile *').sort('x').each((tile, i) => {
    tile.scale.from([0, 0]).to([100, 100], { at: stagger(i, 4, { start: 20 }), ease: spring({ stiffness: 260, damping: 16 }) });
  });

  // progress fills while its number counts up
  sel('Progress Header/Progress Label').opacity.keys([[26, 0], [36, 100]]);
  sel('Progress Track Round Caps').opacity.keys([[26, 0], [36, 100]]);
  sel('Progress Fill Round Caps').trim.end.keys([[28, 0], [54, 100]], { ease: ease.inOutCubic });
  const value = sel('Progress Header/Progress Value');
  value.opacity.keys([[26, 0], [36, 100]]);
  value.text.doc.keys([[0, { text: '0%' }], [32, { text: '12%' }], [36, { text: '26%' }], [40, { text: '41%' }], [44, { text: '55%' }], [48, { text: '66%' }], [52, { text: '72%' }]]);

  // the buttons come up last and Follow takes its accent
  const actions = sel('Actions');
  actions.position.from([0, 32], { relative: true }).to({ at: 30, dur: 18, ease: ease.outBack });
  actions.opacity.keys([[30, 0], [38, 100]]);
  sel('Button Glow Layer Blur').opacity.keys([[34, 0], [50, 100]]);
  sel('Actions/Button Follow').fill(0).color.keys([[36, '#6C4DFF'], [54, '#14B8A6']], { ease: ease.inOutCubic });
  sel('Button Glow Layer Blur').fill(0).color.keys([[36, '#6C4DFF'], [54, '#14B8A6']], { ease: ease.inOutCubic });

  cue('entrance', 0, 60);
});
