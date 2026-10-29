// Types for the parts of fontkit 2.0.4 the fonts module (and, through `openFace`, the lottie glyph generator)
// uses. fontkit ships no declarations. Only interfaces and function declarations live here, so another module
// that declares 'fontkit' too merges with this block instead of colliding with it.
declare module 'fontkit' {
  export interface FontkitBBox {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
  }

  export interface FontkitPathCommand {
    command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath';
    args: number[];
  }

  export interface FontkitPath {
    commands: FontkitPathCommand[];
    bbox: FontkitBBox;
    cbox: FontkitBBox;
    toSVG(): string;
  }

  export interface FontkitGlyph {
    id: number;
    codePoints: number[];
    name: string | null;
    advanceWidth: number;
    bbox: FontkitBBox;
    cbox: FontkitBBox;
    path: FontkitPath;
  }

  export interface FontkitGlyphPosition {
    xAdvance: number;
    yAdvance: number;
    xOffset: number;
    yOffset: number;
  }

  export interface FontkitGlyphRun {
    glyphs: FontkitGlyph[];
    positions: FontkitGlyphPosition[];
    advanceWidth: number;
    advanceHeight: number;
    bbox: FontkitBBox;
  }

  export interface FontkitAxis {
    name: string;
    min: number;
    default: number;
    max: number;
  }

  export interface FontkitFvarInstance {
    nameID: number;
    name?: Record<string, string>;
    coord: number[];
    postscriptNameID?: number;
  }

  export interface FontkitFvarAxis {
    axisTag: string;
    minValue: number;
    defaultValue: number;
    maxValue: number;
    flags: number;
    axisNameID: number;
  }

  export interface FontkitNameTable {
    // keyed by fontkit's name keys ('fontFamily', 'preferredFamily', ...) or by the raw nameID for ids fontkit does
    // not name (25 and up below 256); ids from 256 sit under fontFeatures. Each value maps a language tag to text.
    records: Record<string | number, Record<string, string | Uint8Array> | undefined> & {
      fontFeatures?: Record<number, Record<string, string | Uint8Array> | undefined>;
    };
  }

  export interface FontkitOS2 {
    version: number;
    usWeightClass: number;
    usWidthClass: number;
    fsSelection: {
      italic: boolean;
      bold: boolean;
      regular: boolean;
      useTypoMetrics: boolean;
      oblique: boolean;
      [k: string]: boolean;
    };
    typoAscender: number;
    typoDescender: number;
    typoLineGap: number;
    winAscent: number;
    winDescent: number;
    xHeight?: number;
    capHeight?: number;
  }

  export interface FontkitHhea {
    ascent: number;
    descent: number;
    lineGap: number;
  }

  export interface FontkitHead {
    unitsPerEm: number;
    macStyle: { bold: boolean; italic: boolean; [k: string]: boolean };
  }

  export interface FontkitFont {
    type: 'TTF' | 'WOFF' | 'WOFF2';
    postscriptName: string | Uint8Array | null;
    fullName: string | null;
    familyName: string | null;
    subfamilyName: string | null;
    unitsPerEm: number;
    ascent: number;
    descent: number;
    lineGap: number;
    capHeight: number;
    xHeight: number;
    italicAngle: number;
    numGlyphs: number;
    bbox: FontkitBBox;
    characterSet: number[];
    directory: { tables: Record<string, { offset: number; length: number } | undefined> };
    name: FontkitNameTable;
    hhea: FontkitHhea;
    head: FontkitHead;
    'OS/2'?: FontkitOS2;
    fvar?: { axis: FontkitFvarAxis[]; instance: FontkitFvarInstance[] };
    variationAxes: Record<string, FontkitAxis>;
    namedVariations: Record<string, Record<string, number>>;
    getName(key: string | number, lang?: string): string | null;
    getVariation(settings: string | Record<string, number>): FontkitFont;
    glyphForCodePoint(codePoint: number): FontkitGlyph;
    hasGlyphForCodePoint(codePoint: number): boolean;
    layout(text: string, features?: string[] | Record<string, boolean>): FontkitGlyphRun;
  }

  export interface FontkitCollection {
    type: 'TTC' | 'DFont';
    fonts: FontkitFont[];
    getFont(postscriptName: string): FontkitFont | null;
  }

  export function create(buffer: Uint8Array, postscriptName?: string): FontkitFont | FontkitCollection;
}
