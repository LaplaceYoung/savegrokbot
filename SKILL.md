---
name: savegrokbot
description: Export all data from a Grok Bot desktop installation — full bot transcripts, attachments, automation configs, account metadata, and local persistence — before a subscription lapses or for backup/migration. Use when the user asks to export, back up, archive, or migrate their Grok Bot / grokbot data, or their subscription is ending.
---

# savegrokbot — full Grok Bot data export

You are helping the user export **everything** out of the Grok Bot desktop app.
There is no official export feature; this skill drives the app's own internal RPC
over the Chrome DevTools Protocol (CDP). It is read-only and does not modify any
data in the app or in the cloud.

Scripts referenced below live in `scripts/` in this repository. They are
zero-dependency Node scripts (Node >= 18) and work on macOS, Linux, Windows.

## Facts you must know before improvising

1. Grok Bot is an **Electron app**. Your chat data is not on disk — it lives on
   cloud machines ("boxes") and is fetched live by the app through an internal
   RPC layer.
2. The renderer web page talks to a **coordinator** process over a `MessagePort`
   that must be *claimed* at page startup. Only one claimant per page. The app
   claims it for itself, so you must beat it to the claim — see step 2.
3. Once claimed, `window.__xrpc(method, args)` (installed by `scripts/lib/harness.js`)
   gives you the full internal RPC surface: roster, transcripts, automations,
   attachment reads, and more.
4. Separately, `window.desktop.main.*` is a permanently available bridge with
   hundreds of read-only account-metadata methods. It needs no claiming.
5. **away-park**: if the app window stays unfocused for ~10 minutes, the client
   *pauses its own gateway* and box RPCs fail with
   `gateway-unreachable: gateway paused by this client`. Mitigations below.
6. Attachments live on the box at paths like
   `/home/box/agent-data/agents/<agentId>/attachments/<hash>.<ext>`.
   Small ones inline as data URLs via `resolveAttachmentMedia`; large ones must
   be pulled with paginated `readAttachmentChunk` RPCs.

## Procedure

### Step 0 — ask before touching the user's app

The user must fully quit Grok Bot and relaunch it with a debug port. Tell them
exactly what will happen: the app restarts once, looks and behaves identically,
and they can keep using it while you export. Get confirmation before killing
any process — **never kill a process you have not positively identified** as the
one you started (check `ps` command lines).

### Step 1 — relaunch with CDP

```bash
# user quits Grok Bot first (Cmd+Q / tray -> Quit), then:
./scripts/launch-with-cdp.sh 9222
# or manually on macOS:
"/Applications/Grok Bot.app/Contents/MacOS/Grok Bot" --remote-debugging-port=9222
```

Verify: `curl http://127.0.0.1:9222/json/version` returns JSON.

### Step 2 — export everything

```bash
node scripts/export-all.mjs          # everything, including media
node scripts/export-all.mjs --skip-media   # fast pass without attachments
```

This runs, in order:
- `export-transcripts.mjs` — roster + full paginated transcripts + per-agent metadata
- `export-media.mjs` — every attachment (inline first, chunked fallback)
- `export-desktop-metadata.mjs` — account/org/vault/MCP/plugin metadata sweep
- `harvest-persistence.mjs` — local persistence blobs (no CDP needed)
- `render-markdown.mjs` — human-readable `readable/*.md` + `INDEX.md`

Output lands in `grokbot-export-data/` (override with `EXPORT_DIR`).

### Step 3 — verify completeness

- Compare per-agent entry counts in `transcripts/` with what the UI shows.
- `attachments/_failures.json` should ideally be empty; re-run
  `export-media.mjs` to retry transient failures (it skips files already saved).
- Rendered markdown in `readable/` should display real conversations with media links.

## Troubleshooting (read when anything fails)

### `gateway-unreachable: gateway paused by this client` or empty roster
away-park fired. Quick fixes in order:
1. **Click/focus the Grok Bot window** (ask the user), wait ~20s (the presence
   poller ticks every ~15s), retry.
2. Keep export traffic continuous — active RPC flow tends to keep the gateway live.
3. Nuclear option (advanced): patch the asar to neuter the park timer. The park
   logic lives in `main-app.cjs` (`isSuspended || isScreenLocked || unfocusedSinceMs >= 10*60*1000`).
   After editing you must update `ElectronAsarIntegrity` in Info.plist
   (SHA-256 of the asar region starting at byte 16 with length = header JSON length)
   and re-sign ad-hoc: `codesign --force --deep --sign - App.app`. Only patch a
   **copy** of the app, never the user's installed one.

### `window.__xrpc` is not a function / harness lost
The page reloaded and wiped the injection. `openSession()` auto re-injects via
`Page.addScriptToEvaluateOnNewDocument` + reload — just re-run the script.

### `null-result` or `non-inline-src` failures in media export
- `null-result` on `resolveAttachmentMedia` is normal for large files — the
  chunked fallback handles them.
- Files that return null even from `readAttachmentChunk` are gone from the box
  (deleted or never synced) — record them and move on.

### Network errors to `*.cursorvm.com` while api2.cursor.sh works
The box data plane is a different host family from the control plane. In censored
or proxied networks the two can diverge. If box RPCs fail with ECONNRESET/timeouts
while the rest of the app works, the user needs a network path that reaches
`*.cursorvm.com` (e.g. a different proxy exit). Test with:
`curl -k https://<pod-host>.cursorvm.com/` — any HTTP response (even 404) means TCP+TLS works.

### Multiple "Grok Bot" pages in /json/list
Don't hardcode an index — pick the first `type=page` target; scripts already do this.

## What gets exported (checklist for the final report)

- `data/transcripts/*.json` — every message, every bot, full history
- `data/agents/*.json` — per-agent automations, workflows, channels, skills, plugins
- `data/automations-all.json` — global automation configs with full prompts
- `data/attachments/` — media files organized by agent
- `data/desktop/*.json` — account metadata sweep
- `data/client-persistence/` — local cache blobs decoded (transcript replicas etc.)
- `data/readable/` + `INDEX.md` — human-readable markdown render

Also worth backing up outside this skill: the user's `~/.grok` CLI directory
(plain rsync) if they use the Grok CLI.
