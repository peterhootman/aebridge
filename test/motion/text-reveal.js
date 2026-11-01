// A per-character reveal on the section 7 scene: each text in the card fades in left to right, the second a little after the first.
// The animator's opacity stays at 0 with no key, and only the selector's Start moves, which is how an animator builds this by hand.
import { motion, ease, stagger } from 'aeb/motion';

export default motion('Home', ({ comp, sel, selAll }) => {
  comp.fps(30).duration('2s');
  selAll(':text', { within: sel('Card') }).each((tx, i) => {
    const at = stagger(i, 8);
    tx.text.opacity.set(0);
    tx.text.range.start.keys([[at, 0], [at + 30, 100]], { ease: ease.outCubic });
  });
});
