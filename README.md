<div align="center">

# savegrokbot

**Export everything from Grok Bot — transcripts, attachments, automations, and account data — before it's gone.**

[English](README.md) · [简体中文](README.zh-CN.md)

![platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)
![node](https://img.shields.io/badge/node-%3E%3D18-green)
![dependencies](https://img.shields.io/badge/dependencies-zero-blue)
![license](https://img.shields.io/badge/license-MIT-orange)

</div>

Grok Bot has no official data export. If your subscription lapses — or you simply
want your own data — your bots' entire conversation history, every file they
generated, and every automation you wrote is locked inside the app.

**savegrokbot** is a zero-dependency toolkit + agent skill that drives Grok Bot's
own internal RPC layer over the Chrome DevTools Protocol and pulls *everything*
out to local files:

- 💬 **Full transcripts** for every bot — complete message history, not just what's cached
- 📎 **Attachments** — images, videos, documents your bots sent or received
- ⚙️ **Automations** — full prompts, schedules, and configs for every automated task
- 🤖 **Agent metadata** — skills, plugins, channels, workflows per bot
- 🗂 **Account data** — usage, vault metadata, MCP servers, connected apps
- 📖 **Readable Markdown** — renders everything into browsable, dated conversation archives
- 💾 **Local persistence** — decoded on-disk cache blobs (transcript replicas, cloud-agent state)

## Quickstart

```bash
git clone https://github.com/LaplaceYoung/savegrokbot.git
cd savegrokbot

# 1. Fully quit Grok Bot (Cmd+Q / tray → Quit), then relaunch it with a debug port:
./scripts/launch-with-cdp.sh

# 2. Export everything:
node scripts/export-all.mjs
```

That's it. Your archive lands in `grokbot-export-data/` — raw JSON in
`transcripts/`, media in `attachments/`, browsable archives in `readable/`.

> No dependencies to install. Node ≥ 18 is the only requirement.

## Using it as an agent skill

This repo is also a ready-made **agent skill** (`SKILL.md`). Point your AI agent
at it — Claude Code, Devin, Codex, Cursor, or anything that reads skill files —
and ask:

> "Use the savegrokbot skill to export all my Grok Bot data."

The skill teaches the agent the full procedure *and* the underlying mechanics,
so it can adapt when your environment differs (custom install paths, proxies,
the away-park timer, multi-instance setups).

## How it works

Grok Bot is an Electron app, but your data isn't in local files — it lives on
cloud machines ("**boxes**"). The app fetches it live through an internal RPC
layer:

```
renderer page ⇄ MessagePort ⇄ coordinator process ⇄ box (cloud machine)
```

savegrokbot piggybacks that exact channel:

1. **CDP access.** Relaunching the app with `--remote-debugging-port` exposes
   the Chrome DevTools Protocol — standard Electron, no modification, nothing injected
   into the binary.
2. **Pre-claiming the RPC port.** The renderer claims a `MessagePort` to the
   coordinator at startup. Via `Page.addScriptToEvaluateOnNewDocument` we install
   a tiny harness *before the app's own code runs*, claim the port first, and expose
   `window.__xrpc(method, args)`.
3. **Pagination through the real API.** Transcripts come from
   `getAgentTranscriptTail` with `beforeSeq` pagination — the same calls the app
   itself makes when you scroll up. Nothing is scraped from the DOM.
4. **Attachments** are pulled two ways: small files inline as data URLs
   (`resolveAttachmentMedia`), large files in 512 KB chunks via `readAttachmentChunk`.
5. **Local persistence blobs** (the app's on-disk cache) are plain JSON behind
   base32-encoded filenames — trivially decoded and exported too.

The export is **fully read-only**: no RPC that mutates state is ever called.

For the deep dive — protocol frames, the away-park state machine, network
split-horizon between `api2.cursor.sh` and `*.cursorvm.com` — see
[**docs/HOW-IT-WORKS.md**](docs/HOW-IT-WORKS.md).

**Catching last-minute messages:** re-run `node scripts/incremental-transcripts.mjs` any time — it merges only new entries into existing transcripts.

## What you get

```
grokbot-export-data/
├── transcripts/          # full message history per bot (raw JSON)
├── agents/               # per-bot automations, skills, plugins, channels
├── attachments/          # all media files, organized by bot
├── desktop/              # account/team/vault/MCP metadata
├── client-persistence/   # decoded local cache blobs
├── readable/             # 📖 browsable Markdown archives
│   └── INDEX.md          #    start here
├── roster.json           # every bot in your roster
└── automations-all.json  # every automation, full prompts
```

## FAQ

**Is this safe? Will it modify or delete anything?**
It only ever reads. The RPC surface it uses is the same one the app itself uses
to render your chats. Nothing is written to the cloud.

**Will this get my account banned?**
It uses the app's own debugging interface on your own machine, reading your own
data. No servers are hammered — export scripts pace their requests. Use it like
you'd use the app.

**The export fails with `gateway paused by this client` — what's that?**
Grok Bot suspends its own cloud connection when the window is unfocused for
~10 minutes ("away-park"). Click the window once and re-run; details and the
advanced permanent fix are in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

**Does it work on Windows/Linux?**
The scripts are platform-independent; `launch-with-cdp.sh` covers macOS/Linux —
on Windows launch `"Grok Bot.exe" --remote-debugging-port=9222` manually.

**My subscription already ended. Can I still export?**
If the app still opens and shows your history, yes — the data path is what matters.
If the app itself refuses to load your data, this can't help; nothing can.

## License

MIT. Not affiliated with xAI. Grok is a trademark of xAI; this project is an
independent data-portability tool.
