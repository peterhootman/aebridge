// Where fonts live without admin rights (docs/research/research-summary.md followup-4, ARCHITECTURE section 4
// fonts row). Directory scans are authoritative; on Windows the registry is read only for HKCU values that are
// absolute paths (per-user installs outside the scanned folders), through `powershell -NoProfile` with the
// console switched to UTF-8 so non-ASCII file names survive (reg.exe prints in the OEM code page).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

export interface FontDir {
  dir: string;
  source: 'system' | 'user' | 'network' | 'adobe' | 'adobe-fonts' | 'custom';
  recursive: boolean;
  // Adobe Fonts caches hide every file behind a leading dot
  dotfiles: boolean;
}

export interface DirOptions {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  home?: string;
}

/** The font folders for a platform, in scan order. Folders that do not exist are kept; the scan skips them. */
export function fontDirs(opts: DirOptions = {}): FontDir[] {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const home = opts.home ?? env.HOME ?? env.USERPROFILE ?? '';
  const out: FontDir[] = [];
  const add = (dir: string | undefined, source: FontDir['source'], recursive = true, dotfiles = false): void => {
    if (!dir) return;
    if (out.some((d) => d.dir === dir)) return;
    out.push({ dir, source, recursive, dotfiles });
  };
  if (platform === 'darwin') {
    const p = path.posix;
    add('/System/Library/Fonts', 'system');
    add('/Library/Fonts', 'system');
    if (home) add(p.join(home, 'Library/Fonts'), 'user');
    add('/Network/Library/Fonts', 'network');
    add('/Library/Application Support/Adobe/Fonts', 'adobe');
    for (const asset of macAssetFontDirs()) add(asset, 'system');
    if (home) add(p.join(home, 'Library/Application Support/Adobe/CoreSync/plugins/livetype/.r'), 'adobe-fonts', false, true);
  } else if (platform === 'win32') {
    const w = path.win32;
    const windir = env.WINDIR ?? env.SystemRoot ?? 'C:\\Windows';
    add(w.join(windir, 'Fonts'), 'system');
    if (env.LOCALAPPDATA) add(w.join(env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'), 'user');
    if (env.APPDATA) add(w.join(env.APPDATA, 'Microsoft', 'Windows', 'Fonts'), 'user');
    const common = env.CommonProgramFiles ?? (env.ProgramFiles ? w.join(env.ProgramFiles, 'Common Files') : undefined);
    if (common) add(w.join(common, 'Adobe', 'Fonts'), 'adobe');
    if (env['CommonProgramFiles(x86)']) add(w.join(env['CommonProgramFiles(x86)'] as string, 'Adobe', 'Fonts'), 'adobe');
    if (env.APPDATA) {
      add(w.join(env.APPDATA, 'Adobe', 'CoreSync', 'plugins', 'livetype', 'r'), 'adobe-fonts', false, true);
      add(w.join(env.APPDATA, 'Adobe', 'CoreSync', 'plugins', 'livetype', '.r'), 'adobe-fonts', false, true);
    }
  } else {
    // Linux and the rest: not a target for After Effects, scanned so the preview and the tests work in CI
    const p = path.posix;
    add('/usr/share/fonts', 'system');
    add('/usr/local/share/fonts', 'system');
    if (home) {
      add(p.join(home, '.fonts'), 'user');
      add(p.join(home, '.local/share/fonts'), 'user');
    }
  }
  return out;
}

/** macOS downloadable system fonts: /System/Library/AssetsV2/com_apple_MobileAsset_Font<n>/. */
function macAssetFontDirs(): string[] {
  const root = '/System/Library/AssetsV2';
  try {
    if (!existsSync(root)) return [];
    return readdirSync(root)
      .filter((n) => n.startsWith('com_apple_MobileAsset_Font'))
      .sort()
      .map((n) => path.posix.join(root, n));
  } catch {
    return [];
  }
}

// Each value is printed as its UTF-16 code units joined by commas: that needs no [Console]::OutputEncoding (setting a
// static property is refused under AppLocker or WDAC Constrained Language Mode) and survives any console code page.
const PS_SCRIPT = [
  "$p = 'HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'",
  'if (Test-Path $p) { (Get-ItemProperty -Path $p).PSObject.Properties | Where-Object { $_.Name -notlike \'PS*\' } | ForEach-Object { ([int[]][char[]][string]$_.Value) -join \',\' } }',
].join('; ');

/** Absolute font paths registered per user in HKCU (Windows only); [] elsewhere or on any failure. */
export function windowsRegistryFonts(run: (cmd: string, args: string[]) => string = defaultRun): string[] {
  // AEB_NO_REGISTRY=1 skips the PowerShell start entirely (EDR or AMSI can make every start take seconds)
  if (process.env.AEB_NO_REGISTRY === '1') return [];
  let text = '';
  try {
    text = run('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS_SCRIPT]);
  } catch {
    return [];
  }
  return parseRegistryOutput(text);
}

/** Keeps the lines that are absolute Windows paths (drive or UNC); HKLM-style bare file names are skipped. */
export function parseRegistryOutput(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    let line = raw.trim();
    // the code-unit form the script prints: '67,58,92,...'
    if (/^\d+(,\d+)*$/.test(line)) line = String.fromCharCode(...line.split(',').map(Number)).trim();
    if (!line) continue;
    if (/^[A-Za-z]:[\\/]/.test(line) || /^\\\\/.test(line)) if (!out.includes(line)) out.push(line);
  }
  return out;
}

function defaultRun(cmd: string, args: string[]): string {
  return execFileSync(cmd, args, { encoding: 'utf8', timeout: 15000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
}
