// Harvest the local sand-client-persistence blobs (no CDP needed — plain files).
// These contain transcript replicas (newest cached messages), automation configs,
// cloud-agent task info, sidebar layout, roster cache etc.
// Usage: node scripts/harvest-persistence.mjs [path-to-userData]
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, platform } from 'node:os';

const EXPORT_DIR = process.env.EXPORT_DIR || join(process.cwd(), 'grokbot-export-data');
const OUT = join(EXPORT_DIR, 'client-persistence');
mkdirSync(OUT, { recursive: true });

function defaultUserData() {
  if (platform() === 'darwin') return join(homedir(), 'Library/Application Support/Grok Bot/sand-client-persistence');
  if (platform() === 'win32') return join(process.env.APPDATA || '', 'Grok Bot/sand-client-persistence');
  return join(homedir(), '.config/Grok Bot/sand-client-persistence');
}
const SRC = process.argv[2] || defaultUserData();
if (!existsSync(SRC)) { console.error('persistence dir not found:', SRC); process.exit(1); }

// blob filename = unpadded lowercase base32 of the persistence key
function b32decode(s) {
  const alpha = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0, val = 0; const out = [];
  for (const ch of s.toLowerCase()) {
    const i = alpha.indexOf(ch);
    if (i < 0) return null;
    val = (val << 5) | i; bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out).toString('utf8');
}

let count = 0;
const index = [];
for (const f of readdirSync(SRC)) {
  if (!f.endsWith('.blob')) continue;
  try {
    const key = b32decode(f.replace(/\.blob$/, '')) || f;
    const raw = readFileSync(join(SRC, f), 'utf8');
    const parsed = JSON.parse(raw);
    const safeKey = key.replace(/[^\w.|-]+/g, '_').slice(0, 180);
    writeFileSync(join(OUT, safeKey + '.json'), JSON.stringify({ key, ...parsed }, null, 1));
    index.push({ key, blob: f, bytes: raw.length });
    count++;
  } catch (e) {
    // undecodable blob — copy raw just in case
    writeFileSync(join(OUT, 'raw-' + f), readFileSync(join(SRC, f)));
  }
}
writeFileSync(join(OUT, '_index.json'), JSON.stringify(index, null, 1));
console.log(`harvested ${count} persistence blobs -> ${OUT}`);
