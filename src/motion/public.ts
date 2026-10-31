// What `import ... from 'aeb/motion'` names (section 7.1 step 2), for the type checker only: test/motion/aeb-motion.d.ts points here,
// nothing imports this file at run time (index.ts does not), and the loader passes the real objects as arguments. The four
// helpers below have no body behind them: bindHelpers makes them per run.
import type { MotionHelpers } from './helpers.ts';

export { motion } from './api.ts';
export { ease } from './ease.ts';
export { spring } from './spring.ts';

declare const helpers: MotionHelpers;
export const stagger: MotionHelpers['stagger'] = (...a) => helpers.stagger(...a);
export const t: MotionHelpers['t'] = (...a) => helpers.t(...a);
export const color: MotionHelpers['color'] = (...a) => helpers.color(...a);
export const path: MotionHelpers['path'] = (...a) => helpers.path(...a);
