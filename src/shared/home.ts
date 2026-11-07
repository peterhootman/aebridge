// The one home folder every ~/.aeb file lives under (the Figma token and ledger, the font index, the After Effects pin of
// `aeb ae pin`; the launcher lock reads its old copy here but lives in the account's own home, src/ae/launch.ts):
// AEB_HOME when set, else the OS home the way os.homedir() picks it (HOME on macOS and Linux, USERPROFILE on Windows,
// so a HOME that Git for Windows or a roaming profile sets does not split ~/.aeb in two). `env` is injectable for tests.
import os from 'node:os';

export function aebHome(env: Record<string, string | undefined> = process.env, platform: NodeJS.Platform = process.platform): string {
  const own = env['AEB_HOME'];
  if (own) return own;
  const pick = platform === 'win32' ? env['USERPROFILE'] : env['HOME'];
  return pick || os.homedir();
}
