// Pairing what a build expected with what AE holds, within one parent (P3-9, amending 3.2's ordinals). Shape items, effects and masks have no id in
// AE, only a matchName, a name and a place: one human-added fill shifts every later ':n', so a pairing by index would read each sibling as changed.
// The pairing goes by matchName and name, then what is left by matchName, which is a renamed item, and each of those passes assigns the least `apart`, the leaves differing, over all
// its pairs, in order on a tie (P3-42): an unnamed item has only its values to go by, or a same-kind item added above it takes its place (P3-29). What is left of AE's side
// is a human's, and what is left of the build's is gone. Pairs say nothing of order, and the caller compares it.

export interface Named {
  mn: string;
  name?: string;
}

export interface Alignment {
  pairs: [number, number][]; // [expected index, actual index], in expected order
  added: number[]; // actual indices nothing expected holds
  removed: number[]; // expected indices AE no longer holds
}

export function align(expected: readonly Named[], actual: readonly Named[], apart?: (i: number, j: number) => number): Alignment {
  const taken = new Set<number>();
  const partner = new Map<number, number>();
  // the least distance over every pair still free, in order on a tie (P3-42): the first of two like items gone reads as that, and not as an edit to it and the second gone
  const pass = (same: (e: Named, a: Named) => boolean): void => {
    const pairs: { i: number; j: number; d: number }[] = [];
    expected.forEach((e, i) => {
      if (partner.has(i)) return;
      actual.forEach((a, j) => {
        if (!taken.has(j) && same(e, a)) pairs.push({ i, j, d: apart?.(i, j) ?? 0 });
      });
    });
    pairs.sort((x, y) => x.d - y.d || x.i - y.i || x.j - y.j);
    for (const { i, j } of pairs) {
      if (partner.has(i) || taken.has(j)) continue;
      partner.set(i, j);
      taken.add(j);
    }
  };
  pass((e, a) => a.mn === e.mn && (e.name === undefined || a.name === e.name));
  pass((e, a) => a.mn === e.mn);
  // two pairs that cross and cost no less in order are in order: of two items that read the same, the one a human changed is the one where it stood, and no change of order is read (kitchen twins)
  if (apart !== undefined) {
    for (let moved = true; moved; ) {
      moved = false;
      const order = [...partner].sort((x, y) => x[0] - y[0]);
      for (let a = 0; a < order.length && !moved; a++) {
        for (let b = a + 1; b < order.length && !moved; b++) {
          const [i1, j1] = order[a] as [number, number], [i2, j2] = order[b] as [number, number];
          if (j1 < j2 || (expected[i1] as Named).mn !== (expected[i2] as Named).mn) continue;
          if ((expected[i1] as Named).name !== (expected[i2] as Named).name) continue;
          if (apart(i1, j2) + apart(i2, j1) > apart(i1, j1) + apart(i2, j2)) continue;
          partner.set(i1, j2);
          partner.set(i2, j1);
          moved = true;
        }
      }
    }
  }
  const pairs: [number, number][] = [];
  const removed: number[] = [];
  expected.forEach((_, i) => {
    const j = partner.get(i);
    if (j === undefined) removed.push(i);
    else pairs.push([i, j]);
  });
  return { pairs, added: actual.map((_, j) => j).filter((j) => !taken.has(j)), removed };
}
