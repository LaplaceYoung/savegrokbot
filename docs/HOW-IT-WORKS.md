# How savegrokbot works — the deep dive

[English](#english) · [中文](#中文)

---

## English

### 1. The architecture you're exporting from

Grok Bot is an Electron application with three layers relevant to export:

```
┌─────────────────────────────────────────────────┐
│  renderer (Chromium web page)                   │
│    window.coordinatorPort  window.desktop.main  │
└───────┬──────────────────────┬──────────────────┘
        │ MessagePort          │ IPC bridge (always on)
┌───────▼──────────────────────▼──────────────────┐
│  main process / node-agent-coordinator          │
│    136-method RPC surface                       │
└───────┬─────────────────────────────────────────┘
        │ TLS/WebSocket
┌───────▼─────────────────────────────────────────┐
│  cloud: api2.cursor.sh (control plane)          │
│         *.cursorvm.com  (box data plane)        │
└─────────────────────────────────────────────────┘
```

Your conversation data does **not** live in local files. It lives on cloud
machines ("boxes"). The local app is essentially a thin client: even scrolling
through your own chat history triggers live RPC calls to the box.

This is why no amount of rummaging in `~/Library/Application Support` will ever
recover your data — and why the export must drive the app's own RPC layer while
your subscription is still active.

### 2. The coordinator MessagePort

At page startup the renderer calls `window.coordinatorPort.claim(adapter)` and
then `handle.request()`. The main process delivers a `MessagePort` to exactly
**one** claimant per page. The protocol on that port is simple JSON frames:

```jsonc
// client -> coordinator
{ "kind": "request", "requestId": "xr-1", "method": "getAgentTranscriptTail", "args": { "id": "...", "limit": 500 } }
// coordinator -> client
{ "kind": "reply", "requestId": "xr-1", "outcome": { "status": "success", "value": { "entries": [ /* ... */ ], "nextBeforeSeq": 12345 } } }
// handshake
{ "kind": "lifecycle", "phase": "hello", "protocolVersion": 3, "supportsEventBatch": true }
```

Because only one claimant wins, the harness must be installed **before the app's
own boot code runs**. That's what CDP's `Page.addScriptToEvaluateOnNewDocument`
is for: it evaluates a script at document-start, guaranteeing first-mover position.
`scripts/lib/harness.js` claims the port, multiplexes requests by `requestId`,
and exposes the one-function API everything else builds on:

```js
await window.__xrpc('getAgentTranscriptTail', { id, limit: 500, beforeSeq })
```

One caveat: a page reload wipes `window.__xrpc`. Every script therefore
re-registers the document-start script and reloads the page itself when the
harness is missing — you never need to do this by hand.

### 3. The RPC surface

Methods used by the exporter, all discovered from the coordinator's own tables:

| method | purpose |
|---|---|
| `getServerAgentRoster` | every bot in your account |
| `getAgentTranscriptTail` | paginated message history (`beforeSeq` cursor, newest-first) |
| `listAllAutomations` / `getAgentAutomations` | automation configs incl. full prompts |
| `getConversationOutline`, `getAgentWorkflows`, `getAgentChannels`, `getSubagents` | per-agent structure |
| `resolveAttachmentMedia` | resolve an attachment path (optionally inline as data URL) |
| `readAttachmentChunk` | raw file bytes, `offset`/`length` paginated, base64 |

Separately, `window.desktop.main.*` is a permanently available IPC bridge with
400+ methods (`getCursorUsageSummary`, `listGrokBotVaultCredentials`,
`getMcpState`, ...). No claiming required — it is always bound. The exporter
sweeps the read-only subset into `desktop/*.json`. Methods that initiate flows
(sign-in URLs, QR minting, dialing) are deliberately excluded.

### 4. Attachments

Transcript entries reference files on the box filesystem:

```
/home/box/agent-data/agents/<agentId>/attachments/<hash>.<ext>
```

Two transfer mechanisms exist:

1. `resolveAttachmentMedia({ source, inline: true })` — small files come back as
   a base64 `data:` URL in one shot. Large files come back as a `sand-media://`
   URL instead — useless outside the app, hence:
2. `readAttachmentChunk({ agentId, path, offset, length })` — raw bytes in
   base64, paginated in 512 KB chunks until a short read signals EOF.

The media exporter tries (1) first and falls back to (2), using a small worker
pool so high-latency links still saturate. Files already on disk are skipped,
so re-running the script is a resume, not a restart.

### 5. away-park — the self-inflicted gate

Grok Bot deliberately suspends its own cloud connection when it decides you're
not using it. The state machine (in `main-app.cjs`):

```
parked when:  isSuspended || isScreenLocked || (unfocusedSinceMs !== null && now - unfocusedSinceMs >= 10 * 60 * 1000)
polled every ~15 seconds
```

While parked, box RPCs fail with `gateway-unreachable: gateway paused by this
client` — note this is a **client-side** pause, the network is fine. Re-focusing
the window un-parks it on the next poll tick (up to ~15 s).

Practical mitigations, in order of intrusiveness:

1. Click the app window before/during export (the simplest).
2. Keep export traffic flowing — sustained RPC activity keeps the state machine live.
3. Patch a **copy** of the app: neuter the park condition, fix the
   `ElectronAsarIntegrity` hash in `Info.plist` (SHA-256 over the asar region
   starting at byte 16, length = the asar header JSON length), re-sign ad-hoc
   (`codesign --force --deep --sign -`). Never patch the user's installed copy —
   duplicate the `.app` first.

### 6. The network split — api2 vs cursorvm

A non-obvious failure mode: the control plane (`api2.cursor.sh`) and the box
data plane (`*.cursorvm.com`) are different host families, often behind different
network paths. You can be logged in, synced, and "online" while every box RPC
fails with `ECONNRESET`.

The app itself ships the diagnostic: `window.desktop.main.runNetworkDiagnostics()`
reports per-test targets. `computer-tls` is the decisive one — it dials your
actual pod host, something like
`<pod-id>.gb-use2-xx3j.cursorvm.com`. If that fails while `api-unary` passes,
the problem is your network path to cursorvm, not the app or your account.
Any HTTP response at all (even a 404) to `https://<pod-host>/` proves TCP+TLS works.

In censored/proxied environments, route traffic through an exit that reaches
cursorvm. The export scripts don't care how the packets get there — system VPN,
local forwarder (`export HTTPS_PROXY=...` before launching the app helps for the
Chromium net stack), anything.

### 7. Local persistence blobs

`~/Library/Application Support/Grok Bot/sand-client-persistence/*.blob` (or the
platform equivalent) are **plain JSON** — no encryption — behind filenames that
are unpadded lowercase base32 of the persistence key:

```
base32decode("onqw4zbomnwgszlooqxhg3djmnss45ljfvwgc6lpov2a") -> "sand.client.slice.ui-layout"
```

Notable contents:

| key pattern | what it holds |
|---|---|
| `transcript.replicas.<agentId>` | newest cached transcript entries — useful for incremental top-ups after a full export |
| `cloud-agents.infos` | cloud agent tasks: status, branches, PR URLs |
| `roster.last-roster` | bot metadata cache |
| `send-journal`, `weekly-usage`, sidebar layout | assorted client state |

`harvest-persistence.mjs` decodes them all into `client-persistence/`.

### 8. Why read-only is guaranteed

The exporter only ever invokes methods whose effect is a read: transcripts,
roster, chunk reads, metadata getters. It never calls lifecycle or mutation
methods (send, update, delete, park control). The worst thing a failed export
can do is fail — the cloud state is untouched. The only deliberate client-side
intervention is the optional away-park patch, and that affects a *copy* of the
app binary on your own disk, nothing remote.

---

## 中文

### 1. 你要从中导出的架构

Grok Bot 是一个 Electron 应用，和导出相关的有三层：

```
┌─────────────────────────────────────────────────┐
│  渲染进程（Chromium 页面）                         │
│    window.coordinatorPort  window.desktop.main  │
└───────┬──────────────────────┬──────────────────┘
        │ MessagePort          │ IPC 桥（始终在线）
┌───────▼──────────────────────▼──────────────────┐
│  主进程 / node-agent-coordinator                  │
│    136 个方法的 RPC 面                            │
└───────┬─────────────────────────────────────────┘
        │ TLS/WebSocket
┌───────▼─────────────────────────────────────────┐
│  云端: api2.cursor.sh（控制面）                    │
│        *.cursorvm.com （box 数据面）              │
└─────────────────────────────────────────────────┘
```

你的对话数据**不在本地文件里**。它在云端机器（"box"）上。本地 app 本质上是个瘦
客户端：你翻自己的聊天记录都会实时触发到 box 的 RPC 调用。

这就是为什么在 `~/Library/Application Support` 里翻箱倒柜永远找不回你的数据——
也是为什么导出必须趁订阅还有效时驱动 app 自己的 RPC 层。

### 2. coordinator 的 MessagePort

页面启动时，渲染进程调用 `window.coordinatorPort.claim(adapter)` 再调用
`handle.request()`。主进程只把 `MessagePort` 投递给**每页一个** claim 者。
端口上的协议是简单的 JSON 帧：

```jsonc
// 客户端 -> coordinator
{ "kind": "request", "requestId": "xr-1", "method": "getAgentTranscriptTail", "args": { "id": "...", "limit": 500 } }
// coordinator -> 客户端
{ "kind": "reply", "requestId": "xr-1", "outcome": { "status": "success", "value": { "entries": [ /* ... */ ], "nextBeforeSeq": 12345 } } }
// 握手
{ "kind": "lifecycle", "phase": "hello", "protocolVersion": 3, "supportsEventBatch": true }
```

因为只有一个 claim 者能赢，harness 必须**在 app 自己的启动代码运行之前**装好。
这正是 CDP 的 `Page.addScriptToEvaluateOnNewDocument` 的用途：它在 document-start
执行脚本，保证先手位置。`scripts/lib/harness.js` claim 端口、按 `requestId` 多路复用
请求，暴露出其他一切赖以构建的单函数 API：

```js
await window.__xrpc('getAgentTranscriptTail', { id, limit: 500, beforeSeq })
```

一个注意点：页面 reload 会抹掉 `window.__xrpc`。所以每个脚本在 harness 缺失时都会
自己重新注册 document-start 脚本并 reload 页面——不需要手工干预。

### 3. RPC 面

导出器用到的方法，全部来自 coordinator 自己的方法表：

| 方法 | 用途 |
|---|---|
| `getServerAgentRoster` | 账号里全部 bot |
| `getAgentTranscriptTail` | 分页消息历史（`beforeSeq` 游标，新到旧） |
| `listAllAutomations` / `getAgentAutomations` | 自动化配置（含完整 prompt） |
| `getConversationOutline`、`getAgentWorkflows`、`getAgentChannels`、`getSubagents` | 每个 agent 的结构 |
| `resolveAttachmentMedia` | 解析附件路径（可内联为 data URL） |
| `readAttachmentChunk` | 原始文件字节，`offset`/`length` 分页，base64 |

另外，`window.desktop.main.*` 是一条始终在线的 IPC 桥，有 400+ 方法
（`getCursorUsageSummary`、`listGrokBotVaultCredentials`、`getMcpState`……）。
不需要 claim——它始终绑定着。导出器把只读子集扫进 `desktop/*.json`。会发起流程的
方法（登录 URL、二维码 mint、拨号）被刻意排除。

### 4. 附件

transcript 条目引用 box 文件系统上的文件：

```
/home/box/agent-data/agents/<agentId>/attachments/<hash>.<ext>
```

有两种传输机制：

1. `resolveAttachmentMedia({ source, inline: true })`——小文件一次性返回 base64
   `data:` URL。大文件则返回 `sand-media://` URL——在 app 外没用，所以：
2. `readAttachmentChunk({ agentId, path, offset, length })`——base64 原始字节，
   按 512 KB 分块分页，读到短块即为 EOF。

媒体导出器先试 (1) 再回退 (2)，用小型 worker 池让高延迟链路也能跑满。已在磁盘上的
文件会跳过，所以重跑脚本等于断点续传，不是从头再来。

### 5. away-park——自我施加的闸

Grok Bot 会在它判定你没在使用时**主动休眠自己的云端连接**。状态机
（在 `main-app.cjs` 里）：

```
parked 条件:  isSuspended || isScreenLocked || (unfocusedSinceMs !== null && now - unfocusedSinceMs >= 10 * 60 * 1000)
每约 15 秒轮询一次
```

park 期间，box RPC 报 `gateway-unreachable: gateway paused by this client`——
注意这是**客户端自我**暂停，网络本身没问题。重新聚焦窗口后下一个轮询周期
（最多约 15 秒）就会解除。

实用的缓解手段，按侵入程度排序：

1. 导出前/中点一下 app 窗口（最简单）。
2. 保持导出流量持续——持续的 RPC 活动会让状态机保持 live。
3. 给 app 的**副本**打补丁：让 park 条件失效，修正 `Info.plist` 里的
   `ElectronAsarIntegrity` 哈希（对 asar 从第 16 字节起、长度为 asar 头 JSON 长度
   的区域算 SHA-256），再 ad-hoc 重签（`codesign --force --deep --sign -`）。
   绝不要补丁用户安装的原版——先复制 `.app`。

### 6. 网络分裂——api2 与 cursorvm

一个不直观的故障模式：控制面（`api2.cursor.sh`）和 box 数据面（`*.cursorvm.com`）
是不同的主机族，走的网络路径往往不同。你可能登录正常、同步正常、"在线"正常，
但每条 box RPC 都 `ECONNRESET`。

app 自带诊断：`window.desktop.main.runNetworkDiagnostics()` 报告每个测试的目标。
`computer-tls` 是决定性的那个——它直连你真实的 pod 主机，形如
`<pod-id>.gb-use2-xx3j.cursorvm.com`。如果它失败而 `api-unary` 通过，问题出在
你到 cursorvm 的网络路径上，不是 app 也不是账号。
`https://<pod-host>/` 有任何 HTTP 响应（哪怕 404）就证明 TCP+TLS 是通的。

在被审查/代理的网络环境里，把流量路由到能到达 cursorvm 的出口。导出脚本不关心
报文怎么到——系统 VPN、本地转发器（启动 app 前 `export HTTPS_PROXY=...` 对
Chromium 网络栈有帮助）都行。

### 7. 本地 persistence blob

`~/Library/Application Support/Grok Bot/sand-client-persistence/*.blob`（或平台
对应路径）是**明文 JSON**——没有加密——文件名是 persistence key 的无填充小写
base32：

```
base32decode("onqw4zbomnwgszlooqxhg3djmnss45ljfvwgc6lpov2a") -> "sand.client.slice.ui-layout"
```

值得注意的内容：

| key 模式 | 内容 |
|---|---|
| `transcript.replicas.<agentId>` | 最新缓存的 transcript 条目——全量导出后做增量补充用 |
| `cloud-agents.infos` | cloud agent 任务：状态、分支、PR URL |
| `roster.last-roster` | bot 元数据缓存 |
| `send-journal`、`weekly-usage`、sidebar 布局 | 各类客户端状态 |

`harvest-persistence.mjs` 把它们全部解码到 `client-persistence/`。

### 8. 为什么只读是有保证的

导出器只调用效果是读取的方法：transcript、roster、分块读、元数据 getter。
从不调用生命周期或变更方法（发送、更新、删除、park 控制）。失败的导出最坏的结果
就是失败——云端状态分毫不动。唯一刻意的客户端干预是可选的 away-park 补丁，
而它影响的是你自己磁盘上 app 二进制的一个**副本**，不涉及任何远端。
