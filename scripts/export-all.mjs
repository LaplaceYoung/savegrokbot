// One-command orchestrator: transcripts -> media -> desktop metadata -> persistence -> markdown.
// Usage: node scripts/export-all.mjs [--skip-media]
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const skipMedia = process.argv.includes('--skip-media');
const env = { ...process.env };

const steps = [
  ['transcripts', 'export-transcripts.mjs'],
  ...(skipMedia ? [] : [['media', 'export-media.mjs']]),
  ['desktop metadata', 'export-desktop-metadata.mjs'],
  ['persistence', 'harvest-persistence.mjs'],
  ['readable markdown', 'render-markdown.mjs'],
];
for (const [label, script] of steps) {
  console.log(`\n=== ${label} ===`);
  try {
    execFileSync(process.execPath, [join(here, script)], { stdio: 'inherit', env });
  } catch (e) {
    console.error(`step ${label} failed — continuing with the rest`);
  }
}
console.log('\nALL STEPS DONE. See', env.EXPORT_DIR || './grokbot-export-data');
