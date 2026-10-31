// The script surface for the type checker: tsconfig has no paths entry for 'aeb/motion' and at run time the loader removes the
// import, so the example type-checks through this ambient module (ruling P2-20). Not a module file: a top-level import
// would turn this into an augmentation of a module that does not resolve.
declare module 'aeb/motion' {
  export const motion: typeof import('../../src/motion/public.ts').motion;
  export const ease: typeof import('../../src/motion/public.ts').ease;
  export const spring: typeof import('../../src/motion/public.ts').spring;
  export const stagger: typeof import('../../src/motion/public.ts').stagger;
  export const t: typeof import('../../src/motion/public.ts').t;
  export const color: typeof import('../../src/motion/public.ts').color;
  export const path: typeof import('../../src/motion/public.ts').path;
}
