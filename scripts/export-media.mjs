// Export every attachment referenced in the transcripts.
// Two-pass strategy:
//   1. resolveAttachmentMedia({inline:true}) -> data: URL for small files
//   2. readAttachmentChunk RPC (offset/length pagination) for everything else
// Usage: node scripts/export-media.mjs
import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join, basename } from 'node:path';
import { openSession, EXPORT_DIR } from './lib/session.mjs';

const OUT = join(EXPORT_DIR, 'attachments');
const TS_DIR = join(EXPORT_DIR, 'transcripts');
mkdirSync(OUT, { recursive: true });

// ---- 1. collect file refs from transcripts ----
const refs = new Map(); // box path -> meta
const pathRe = /\/home\/box\/agent-data\/agents\/([0-9a-f-]{36})\/(attachments|assets)\/([0-9a-zA-Z._-]+)/g;
for (const f of readdirSync(TS_DIR).filter(f => f.endsWith('.json'))) {
  const d = JSON.parse(readFileSync(join(TS_DIR, f), 'utf8'));
  for (const e of d.entries || []) {
    if (e.kind === 'user-attachment' && e.file_path) {
    }
    const s = JSON.stringify(e);
    let m;
    const re = new RegExp(pathRe.source, 'g');
    while ((m = re.exec(s)) !== null) {
      const full = `/home/box/agent-data/agents/${m[1]}/${m[2]}/${m[3]}`;
      if (!refs.has(full)) {
        refs.set(full, {
          agentId: m[1],
          fileName: e.kind === 'user-attachment' ? (e.file_name || null) : null,
          byteSize: e.byteSize || null,
        });
      }
    }
  }
}
console.log(`collected ${refs.size} unique file refs`);
if (!refs.size) { console.log('nothing to do — run export-transcripts.mjs first'); process.exit(0); }

const { c, xr, dm } = await openSession();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// viewSlot: some app versions require it for resolveAttachmentMedia; tolerate absence.
let SLOT = null;
try { SLOT = await c.eval('window.desktop.main.getViewSlot ? await window.desktop.main.getViewSlot() : null'); } catch {}

async function resolveInline(source, agentId) {
  return c.eval(`(async()=>{ try {
    const v = await window.desktop.main.resolveAttachmentMedia({source:${JSON.stringify(source)}, inline:true, agentId:${JSON.stringify(agentId)}, viewSlot:${JSON.stringify(SLOT)}});
    if (!v) return {err:'null-result'};
    return {ok: v};
  } catch(e){ return {err:(e.message||String(e)).slice(0,200)} } })()`);
}

const CHUNK = 512 * 1024;
async function readChunked(agentId, path) {
  const parts = [];
  let offset = 0;
  for (let guard = 0; guard < 2000; guard++) {
    const v = await xr('readAttachmentChunk', { agentId, path, offset, length: CHUNK });
    const b64 = v?.bytesBase64 || v?.bytes || v?.data || '';
    if (!b64) break;
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length) break;
    parts.push(buf);
    offset += buf.length;
    if (buf.length < CHUNK) break;
  }
  return parts.length ? Buffer.concat(parts) : null;
}

const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md' };

async function downloadOne([path, meta]) {
  const hash = basename(path);
  const agentDir = join(OUT, meta.agentId || 'unknown');
  mkdirSync(agentDir, { recursive: true });
  const safeName = (meta.fileName ? `${hash.slice(0, 12)}__${meta.fileName}` : hash).replace(/[\/\\?%*:|"<>]/g, '_');
  const outFile = join(agentDir, safeName);
  if (existsSync(outFile)) return 'skip';
  // pass 1: inline data URL
  try {
    const r = await resolveInline(path, meta.agentId);
    if (!r.err && r.ok) {
      const src = r.ok.src || '';
      if (src.startsWith('data:')) {
        const b64 = src.slice(src.indexOf(',') + 1);
        writeFileSync(outFile, Buffer.from(b64, 'base64'));
        if (!/\.[a-z0-9]{2,5}$/i.test(safeName)) {
          const mime = src.slice(5, src.indexOf(';'));
          const ext = MIME_EXT[mime];
          if (ext) { try { renameSync(outFile, outFile + '.' + ext); } catch {} }
        }
        return 'ok';
      }
    }
  } catch {}
  // pass 2: chunked RPC read
  try {
    const buf = await readChunked(meta.agentId, path);
    if (buf && buf.length) {
      writeFileSync(outFile, buf);
      return 'ok';
    }
    return 'fail:null-bytes';
  } catch (e) {
    return 'fail:' + e.message.slice(0, 100);
  }
}

// worker pool
let ok = 0, fail = 0, skip = 0;
const failures = [];
const queue = [...refs.entries()];
const CONC = +(process.env.MEDIA_CONCURRENCY || 6);
await Promise.all(Array.from({ length: CONC }, async () => {
  while (queue.length) {
    const item = queue.shift();
    if (!item) break;
    const r = await downloadOne(item);
    if (r === 'ok') ok++;
    else if (r === 'skip') skip++;
    else { fail++; failures.push({ path: item[0], ...item[1], error: r }); }
    const done = ok + fail + skip;
    if (done % 100 === 0) console.log(`progress ${done}/${refs.size} ok=${ok} fail=${fail} skip=${skip}`);
  }
}));
writeFileSync(join(OUT, '_failures.json'), JSON.stringify(failures, null, 1));
console.log(`MEDIA DONE ok=${ok} fail=${fail} skip=${skip} total=${refs.size}`);
if (failures.length) console.log('failures written to attachments/_failures.json — re-run this script to retry them');
process.exit(0);
