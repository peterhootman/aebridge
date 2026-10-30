// Which build of a family Figma's server-side renderer uses, one row per family that was measured. A family can change
// its outlines and spacing between releases while keeping its name, so a face that matches by name can still lay text
// out differently from Figma, and After Effects follows the installed face. `aeb fonts doctor` and FONT_METRICS_DIFFER
// read this table to name the fix. A new row needs a measurement: lay the text of a capture out with the candidate
// builds and compare with Figma's absoluteRenderBounds, as probes/figma-inter-build/measure.ts does for Inter.
import { normalizeFamily } from './names.ts';

export interface KnownBuild {
  /** the family as Figma names it */
  family: string;
  /** the release Figma's layout matches, as its project names it */
  build: string;
  /** the major version in that release's name ID 5 string: a face of another major version is another build */
  major: number;
  /** the release, short form for prose */
  release: string;
  releaseUrl: string;
  /** the measurement that identified the build, one sentence */
  measurement: string;
  /** where the measurement is recorded */
  record: string;
}

export const KNOWN_BUILDS: readonly KnownBuild[] = [
  {
    family: 'Inter',
    build: '3.19',
    major: 3,
    release: 'rsms/inter v3.19',
    releaseUrl: 'https://github.com/rsms/inter/releases/tag/v3.19',
    measurement: "21 text nodes laid out against Figma's own ink width: Inter 3.19 within 0.04 px (mean 0.013), Inter 4.0 and 4.1 up to 1.65 px off (mean 0.56 and 0.57)",
    record: 'docs/research/figma-inter-build.md',
  },
];

export interface BuildMismatch {
  family: string;
  /** the build Figma uses */
  build: string;
  release: string;
  releaseUrl: string;
  measurement: string;
  /** the installed face's version number, for example 4.001 */
  installed: string;
  /** the fix, one clause: which build Figma uses and where to get it */
  fix: string;
}

/** The table's row for a family (the variable form of a family counts as the family), null when it has none. */
export function knownBuild(family: string | null | undefined, table: readonly KnownBuild[] = KNOWN_BUILDS): KnownBuild | null {
  const key = normalizeFamily(family);
  return table.find((b) => normalizeFamily(b.family) === key) ?? null;
}

/** The fix for a family of the table: which build Figma uses and where to get it. */
export function buildFix(known: KnownBuild): string {
  return `Figma's ${known.family} is ${known.build}, install it from ${known.release} (${known.releaseUrl})`;
}

/** The version number of a name ID 5 string ("Version 3.019;git-0a5106e0b" gives major 3, text 3.019), null when it has none. */
export function parseFontVersion(version: string | null | undefined): { major: number; text: string } | null {
  const m = /(\d+)\.(\d+)/.exec(version ?? '');
  return m ? { major: Number(m[1]), text: `${m[1]}.${m[2]}` } : null;
}

/**
 * Non-null when a face of `family` with the name ID 5 string `version` is not the build Figma uses. Null for a family the
 * table does not know, for the right build, and for an unreadable version: nothing is claimed without a reading.
 */
export function buildMismatch(family: string | null | undefined, version: string | null | undefined, table: readonly KnownBuild[] = KNOWN_BUILDS): BuildMismatch | null {
  const known = knownBuild(family, table);
  const parsed = parseFontVersion(version);
  if (!known || !parsed || parsed.major === known.major) return null;
  return { family: known.family, build: known.build, release: known.release, releaseUrl: known.releaseUrl, measurement: known.measurement, installed: parsed.text, fix: buildFix(known) };
}

/** True when a face of `family` with the name ID 5 string `version` is the build Figma uses; false without a reading. */
export function isFigmaBuild(family: string | null | undefined, version: string | null | undefined, table: readonly KnownBuild[] = KNOWN_BUILDS): boolean {
  const known = knownBuild(family, table);
  const parsed = parseFontVersion(version);
  return !!known && !!parsed && parsed.major === known.major;
}
