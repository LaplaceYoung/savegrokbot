// Export full transcripts + per-agent metadata for every Grok Bot agent.
// Usage: node scripts/export-transcripts.mjs
// Env:   CDP_PORT (default 9222), EXPORT_DIR (default ./grokbot-export-data)
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { openSession, EXPORT_DIR } from './lib/session.mjs';

const OUT = EXPORT_DIR;
mkdirSync(join(OUT, 'transcripts'), { recursive: true });
mkdirSync(join(OUT, 'agents'), { recursive: true });

const { xr, dm } = await openSession();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- roster ----
const roster = await xr('getServerAgentRoster', {});
const agents = roster.agents || roster.value?.agents || [];
console.log(`roster: ${agents.length} agents`);
writeFileSync(join(OUT, 'roster.json'), JSON.stringify(roster, null, 2));

if (!agents.length) {
  console.error(
    'Empty roster. If the app shows your agents in the UI, the gateway is probably ' +
    'paused (away-park) or unreachable — click the Grok Bot window once and retry, ' +
    'or see docs/HOW-IT-WORKS.md §away-park.'
  );
  process.exit(1);
}

// ---- global data ----
const globalJobs = [
  ['memories', () => dm('listGrokBotUserBotMemories', [])],
  ['user-skills', () => dm('getGrokBotUserSkills', [{}])],
  ['skills-catalog', () => xr('skillsCatalog', {})],
  ['list-agents', () => xr('listAgents', {})],
  ['trays', () => xr('getTrays', {})],
  ['automations-all', () => xr('listAllAutomations', {})],
  ['listener-integrations', () => xr('getListenerIntegrations', {})],
  ['box-secrets-status', () => xr('getBoxSecretsStatus', {})],
];
for (const [name, fn] of globalJobs) {
  try {
    const r = await fn();
    writeFileSync(join(OUT, `${name}.json`), JSON.stringify(r, null, 2));
    console.log(`ok ${name}`);
  } catch (e) {
    console.log(`fail ${name}: ${e.message.slice(0, 120)}`);
  }
}

// ---- per-agent transcripts (paginated) + metadata ----
for (const a of agents) {
  const id = a.id;
  const safe = (a.name || id).replace(/[^\w一-鿿-]+/g, '_').slice(0, 60);
  const file = join(OUT, 'transcripts', `${safe}__${id}.json`);
  const metaFile = join(OUT, 'agents', `${safe}__${id}.json`);
  if (existsSync(file)) { console.log(`skip ${safe} (exists)`); continue; }
  const all = [];
  let beforeSeq;
  let pages = 0;
  try {
    while (true) {
      const args = { id, limit: 500 };
      if (beforeSeq !== undefined) args.beforeSeq = beforeSeq;
      const p = await xr('getAgentTranscriptTail', args);
      const entries = p.entries || [];
      all.push(...entries);
      pages++;
      if (!p.nextBeforeSeq || entries.length === 0 || pages > 400) break;
      beforeSeq = p.nextBeforeSeq;
      await sleep(80);
    }
    const seen = new Set();
    const dedup = all.filter(e => { const k = e.id ?? e.seq; if (seen.has(k)) return false; seen.add(k); return true; });
    dedup.sort((x, y) => (x.seq ?? 0) - (y.seq ?? 0));
    writeFileSync(file, JSON.stringify({
      agent: { id, name: a.name, description: a.description, createdAt: a.createdAt, isGroup: a.isGroup, memberIds: a.memberIds, origin: a.origin },
      entryCount: dedup.length,
      exportedAt: Date.now(),
      entries: dedup,
    }, null, 1));
    console.log(`ok ${safe}: ${dedup.length} entries (${pages} pages)`);
  } catch (e) {
    console.log(`FAIL transcript ${safe}: ${e.message.slice(0, 140)}`);
  }
  // per-agent extras (best-effort)
  const extras = {};
  const extraJobs = [
    ['outline', () => xr('getConversationOutline', { id })],
    ['automations', () => xr('getAgentAutomations', { id })],
    ['workflows', () => xr('getAgentWorkflows', { id })],
    ['channels', () => xr('getAgentChannels', { id })],
    ['subagents', () => xr('getSubagents', { id })],
    ['bot-skills', () => dm('getGrokBotAgentBotSkills', [{ agentId: id }])],
    ['plugins', () => dm('getGrokBotAgentPlugins', [{ agentId: id }])],
  ];
  for (const [k, fn] of extraJobs) {
    try { extras[k] = await fn(); } catch (e) { extras[k] = { error: e.message.slice(0, 200) }; }
  }
  writeFileSync(metaFile, JSON.stringify({ agent: a, ...extras }, null, 2));
  await sleep(50);
}
console.log('TRANSCRIPTS DONE');
process.exit(0);
