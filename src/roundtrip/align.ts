// Pairing what a build expected with what AE holds, within one parent (P3-9, amending 3.2's ordinals). Shape items, effects and masks have no id in
// AE, only a matchName, a name and a place: one human-added fill shifts every later ':n', so a pairing by index would read each sibling as changed.
// The pairing goes by matchName and name in order, then what is left by matchName in order, which is a renamed item. What is left of AE's side
// is a human's, and what is left of the build's is gone.

export interface Named {
  mn: string;
  name?: string;
}

export interface Alignment {
  pairs: [number, number][]; // [expected index, actual index], in expected order
  added: number[]; // actual indices nothing expected holds
  removed: number[]; // expected indices AE no longer holds
}

export function align(expected: readonly Named[], actual: readonly Named[]): Alignment {
  const taken = new Set<number>();
  const partner = new Map<number, number>();
  const seek = (i: number, same: (a: Named) => boolean): void => {
    for (let j = 0; j < actual.length; j++) {
      if (taken.has(j) || !same(actual[j] as Named)) continue;
      taken.add(j);
      partner.set(i, j);
      return;
    }
  };
  expected.forEach((e, i) => seek(i, (a) => a.mn === e.mn && (e.name === undefined || a.name === e.name)));
  expected.forEach((e, i) => {
    if (!partner.has(i)) seek(i, (a) => a.mn === e.mn);
  });
  const pairs: [number, number][] = [];
  const removed: number[] = [];
  expected.forEach((_, i) => {
    const j = partner.get(i);
    if (j === undefined) removed.push(i);
    else pairs.push([i, j]);
  });
  return { pairs, added: actual.map((_, j) => j).filter((j) => !taken.has(j)), removed };
}
