// Test helper (not a test file): a tiny big-endian RIFX writer that builds .aep-shaped projects holding the
// folder-name evidence channel of ARCHITECTURE 6.8, so evidence and probe ingest can be tested without After
// Effects. Layout per folder item, as the committed probe projects store it: LIST(Item){ idta, Utf8 <name> }.
export function chunk(id: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, 4, 'latin1');
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload, payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

export function list(type: string, children: Buffer[]): Buffer {
  return chunk('LIST', Buffer.concat([Buffer.from(type, 'latin1'), ...children]));
}

export function rifx(form: string, children: Buffer[]): Buffer {
  const body = Buffer.concat([Buffer.from(form, 'latin1'), ...children]);
  const header = Buffer.alloc(8);
  header.write('RIFX', 0, 4, 'latin1');
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}

export function folderItem(name: string): Buffer {
  return list('Item', [chunk('idta', Buffer.alloc(16)), chunk('Utf8', Buffer.from(name, 'utf8'))]);
}

/** The runtime's chunker: at most `size` characters, never split next to a space (AE trims item names). */
export function chunkText(text: string, size = 200): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(i + size, text.length);
    while (end < text.length && end > i + 1 && (text.charAt(end - 1) === ' ' || text.charAt(end) === ' ')) end--;
    out.push(text.substring(i, end));
    i = end;
  }
  return out;
}

/** Folder names for one payload: <prefix>:<name>:<index 3+ digits>:<chunk> plus the END marker. */
export function channelNames(name: string, text: string, opts: { prefix?: 'AEB' | 'PROBE'; size?: number; digits?: number } = {}): string[] {
  const prefix = opts.prefix ?? 'AEB';
  const parts = chunkText(text, opts.size ?? 200);
  const names = parts.map((c, i) => `${prefix}:${name}:${String(i).padStart(opts.digits ?? 3, '0')}:${c}`);
  names.push(`${prefix}:${name}:END:${parts.length}`);
  return names;
}

/** A project holding the given folder names (plus a decoy folder), optionally in reversed order. */
export function projectWithFolders(names: string[], opts: { reverse?: boolean } = {}): Buffer {
  const ordered = opts.reverse ? [...names].reverse() : names;
  return rifx('Egg!', [chunk('head', Buffer.alloc(20)), list('Fold', [folderItem('AEB evidence (safe to delete)'), ...ordered.map(folderItem)])]);
}
