// Incremental top-up: fetch only the newest transcript page per agent and merge
// entries newer than what a previous full export captured.
// Run this right before your subscription ends to catch last-minute messages.
// Usage: node scripts/incremental-transcripts.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openSession, EXPORT_DIR } from './lib/session.mjs';

const TS_DIR = join(EXPORT_DIR, 'transcripts');
const { c } = await openSession();
const sleep = ms => new Promise(r => setTimeout(r, ms));

let totalNew = 0;
for (const f of readdirSync(TS_DIR).filter(f => f.endsWith('.json'))) {
  const agentId = f.match(/__([0-9a-f-]{36})\.json$/)?.[1];
  if (!agentId) continue;
  const d = JSON.parse(readFileSync(join(TS_DIR, f), 'utf8'));
  const have = new Set(d.entries.map(e => e.id ?? `${e.seq}`));
  const maxSeq = Math.max(0, ...d.entries.map(e => e.seq || 0));
  try {
    const tail = await c.eval(`window.__xrpc("getAgentTranscriptTail", {id: ${JSON.stringify(agentId)}, limit: 500})`);
    const entries = tail?.entries || [];
    const fresh = entries.filter(e => (e.seq || 0) > maxSeq && !have.has(e.id ?? `${e.seq}`));
    if (fresh.length) {
      d.entries.push(...fresh);
      const seen = new Set();
      d.entries = d.entries.filter(e => { const k = e.id ?? e.seq; if (seen.has(k)) return false; seen.add(k); return true; });
      d.entries.sort((a, b) => (a.seq || 0) - (b.seq || 0));
      d.entryCount = d.entries.length;
      writeFileSync(join(TS_DIR, f), JSON.stringify(d, null, 1));
      totalNew += fresh.length;
      console.log(`${f.slice(0, 40)}: +${fresh.length}`);
    }
  } catch (e) {
    console.log(`${f.slice(0, 40)}: err ${e.message.slice(0, 60)}`);
  }
  await sleep(200);
}
console.log('total new entries:', totalNew);
console.log('re-run render-markdown.mjs to refresh the readable archives');
process.exit(0);
