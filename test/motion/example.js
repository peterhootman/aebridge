import { motion, ease, spring, stagger, t } from 'aeb/motion';

export default motion('Home', ({ comp, sel, selAll, cue }) => {
  comp.fps(30).duration('2s');                       // time strings convert at comp fps; rounding above 1/4 frame is reported

  const card  = sel('Card');                         // unique Figma name in this comp, else an error listing matches
  const items = selAll('Card/List/Item *');          // glob over the layer path; a set in Figma child order
  const hero  = sel('#12:50');                       // Figma node id
  const texts = selAll(':text', { within: card });   // role filters: :text :image :group :shape :precomp

  card.position.from([0, 40], { relative: true }).to({ at: 0, dur: 18, ease: ease.outQuint });
  card.opacity.keys([[0, 0], [18, 100]], { ease: ease.outCubic });
  items.each((it, i) => it.scale.from([80, 80]).to([100, 100], { at: stagger(i, 3), ease: spring({ stiffness: 180, damping: 14 }) }));
  hero.scale.keys([[0, [108, 108]], [60, [100, 100]]], { ease: ease.linear });
  card.fill(0).color.keys([[0, '#2E5BFF'], [30, '#1B3FCC']]);
  card.stroke(0).width.hold(10, 4);                  // hold key
  texts.each(tx => tx.text.tracking.keys([[0, 200], [20, 0]]));   // adds a text animator with a full range selector

  // AE-native ease when you want exactly what an animator would type in the Keyframe Velocity dialog
  hero.rotation.keys([[0, -6], [24, 0]], { ease: ease.ae(0, 33.33, 0, 75) });

  // springs bake automatically; provenance is kept so `aeb motion unbake` can re-tune from parameters
  const settled = sel('Fab').position.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12 });   // returns the settle frame
  sel('Fab').opacity.keys([[settled, 100], [settled + 10, 0]]);

  // path morph between two imported icons
  sel('Menu').path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12, ease: ease.inOutCubic });

  // precomp time remap on a component precomp
  sel('Spinner:precomp').timeRemap.keys([[0, 0], [60, 30]], { ease: ease.inOutSine });

  // a group handle that fades: promoted to a precomp (CT off) at build time, reported as ISOLATE_AUTO
  sel('Header').opacity.keys([[0, 100], [30, 0]]);

  // new layers
  const ctrl = comp.add.null('List ctrl', { above: sel('Card/List/Item 1') });
  items.each(it => it.parentTo(ctrl));
  const dim = comp.add.solid('Dim', '#000000', { size: 'comp', below: card });
  dim.opacity.keys([[0, 0], [12, 60]]);

  cue('intro', 0, 30);                               // comp marker with duration
});
