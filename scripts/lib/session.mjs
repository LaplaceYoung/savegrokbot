// Shared session helper: connect to the Grok Bot page via CDP and make sure the
// RPC harness (window.__xrpc) is injected. Zero dependencies.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { connect, findPage } from './cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const CDP_PORT = +(process.env.CDP_PORT || 9222);
export const EXPORT_DIR = process.env.EXPORT_DIR || join(process.cwd(), 'grokbot-export-data');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Connects and returns { c, xr, dm } where:
//   xr(method, args) -> coordinator RPC (transcripts, automations, attachments, ...)
//   dm(method, args) -> desktop.main bridge (account metadata, plugin lists, ...)
export async function openSession({ reinject = true } = {}) {
  const page = await findPage(CDP_PORT);
  if (!page) {
    throw new Error(
      `No Grok Bot page found on CDP port ${CDP_PORT}.\n` +
      `Relaunch Grok Bot with remote debugging enabled, e.g. on macOS:\n` +
      `  "/Applications/Grok Bot.app/Contents/MacOS/Grok Bot" --remote-debugging-port=${CDP_PORT}\n` +
      `(quit the app first if it is already running)`
    );
  }
  const c = await connect(page.webSocketDebuggerUrl);

  const hasHarness = await c.eval('typeof window.__xrpc').catch(() => 'err');
  if (hasHarness !== 'function') {
    if (!reinject) throw new Error('window.__xrpc harness missing and reinject=false');
    const harness = readFileSync(join(here, 'harness.js'), 'utf8');
    await c.call('Page.enable');
    await c.call('Page.addScriptToEvaluateOnNewDocument', { source: harness });
    await c.call('Page.reload');
    // wait for reload + harness + coordinator handshake
    for (let i = 0; i < 20; i++) {
      await sleep(1000);
      const ok = await c.eval('typeof window.__xrpc').catch(() => 'gone');
      if (ok === 'function') {
        const ready = await c.eval('window.__xr && window.__xr.hasPort').catch(() => false);
        if (ready) break;
      }
      if (i === 19) throw new Error('harness injected but coordinator port never arrived');
    }
  }

  const xr = (method, args = {}, timeoutMs = 30000) =>
    c.eval(`window.__xrpc(${JSON.stringify(method)}, ${JSON.stringify(args)}, ${timeoutMs})`);
  const dm = (method, args = []) =>
    c.eval(`window.desktop.main[${JSON.stringify(method)}](...${JSON.stringify(args)})`);
  return { c, xr, dm, page };
}
