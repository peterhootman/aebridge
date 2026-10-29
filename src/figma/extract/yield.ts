// Cooperative yielding so a large walk does not hit the sandbox's time slice. Ported in our own words from
// penpot-exporter-figma-plugin (MPL-2.0): common/sleep.ts lines 3-22 (yield every 32 ms) and
// plugin-src/transformers/partials/transformChildren.ts lines 38-81 (children below depth 5 are processed in a
// fresh macrotask so the promise chain is broken and the host can collect garbage).

const YIELD_MS = 32;
let last = 0;

export function macrotask(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setTimeout === 'function') setTimeout(resolve, 0);
    else resolve();
  });
}

/** Yields to the host when 32 ms have passed since the last yield. */
export async function yieldByTime(): Promise<void> {
  const now = Date.now();
  if (now - last < YIELD_MS) return;
  last = now;
  await macrotask();
}

/** The depth below which a parent's children are expanded in a new macrotask. */
export const DEFER_DEPTH = 5;
