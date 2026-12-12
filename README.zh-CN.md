<div align="center">

# savegrokbot

**把 Grok Bot 里的一切全部导出来——对话记录、附件、自动化配置、账号数据——在它们消失之前。**

[English](README.md) · [简体中文](README.zh-CN.md)

![platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)
![node](https://img.shields.io/badge/node-%3E%3D18-green)
![dependencies](https://img.shields.io/badge/dependencies-zero-blue)
![license](https://img.shields.io/badge/license-MIT-orange)

</div>

Grok Bot 没有官方导出功能。订阅到期之后——或者你只是想要回自己的数据——你的
bot 全部对话历史、它们生成过的每一个文件、你写过的每一条自动化 prompt，全都锁在
app 里拿不出来。

**savegrokbot** 是一个零依赖工具包 + agent skill，通过 Chrome DevTools Protocol
驱动 Grok Bot 自己的内部 RPC 层，把**所有数据**拉取到本地文件：

- 💬 **全量对话记录**——每个 bot 的完整消息历史，不只是本地缓存
- 📎 **附件**——bot 收发过的图片、视频、文档
- ⚙️ **自动化配置**——每条自动化任务的完整 prompt、计划和参数
- 🤖 **Agent 元数据**——每个 bot 的 skills、插件、频道、工作流
- 🗂 **账号数据**——用量、vault 元数据、MCP 服务、已连接应用
- 📖 **可读 Markdown**——把所有对话渲染成按日期组织、可浏览的存档
- 💾 **本地 persistence**——解码后的磁盘缓存 blob（transcript 副本、cloud agent 状态）

## 快速开始

```bash
git clone https://github.com/LaplaceYoung/savegrokbot.git
cd savegrokbot

# 1. 完全退出 Grok Bot（Cmd+Q / 托盘 → 退出），然后用调试端口重启：
./scripts/launch-with-cdp.sh

# 2. 导出全部数据：
node scripts/export-all.mjs
```

就这样。存档输出在 `grokbot-export-data/`——原始 JSON 在 `transcripts/`、媒体文件在
`attachments/`、可浏览的存档在 `readable/`。

> 不需要安装任何依赖。唯一要求是 Node ≥ 18。

## 作为 agent skill 使用

本仓库本身就是一个现成的 **agent skill**（`SKILL.md`）。把它交给你的 AI agent——
Claude Code、Devin、Codex、Cursor 或任何支持 skill 文件的工具——然后说：

> "用 savegrokbot 这个 skill 把我的 Grok Bot 数据全部导出来。"

skill 里既写了完整的操作步骤，也写透了底层原理，所以环境有差异时（自定义安装路径、
代理、away-park 定时器、多实例并存）agent 能自己适配解决。

## 原理

Grok Bot 是个 Electron 应用，但你的数据不在本地文件里——它在云端机器（"**box**"）上。
app 通过一条内部 RPC 链路实时拉取数据：

```
渲染进程页面 ⇄ MessagePort ⇄ coordinator 进程 ⇄ box（云端机器）
```

savegrokbot 搭的正是这条通道的便车：

1. **CDP 接入。** 用 `--remote-debugging-port` 重启 app 就会暴露 Chrome DevTools
   Protocol——这是 Electron 的标准机制，不修改二进制，不注入任何东西。
2. **抢先 claim RPC 端口。** 渲染进程启动时会 claim 一条通往 coordinator 的
   `MessagePort`。我们通过 `Page.addScriptToEvaluateOnNewDocument` 在 **app 自己的
   代码运行之前**注入一个小 harness，抢先把端口 claim 下来，暴露
   `window.__xrpc(method, args)`。
3. **走真实 API 分页拉取。** transcript 来自 `getAgentTranscriptTail` 配合
   `beforeSeq` 分页参数——和你在 app 里向上滚动时它发的请求一模一样。不碰 DOM 抓取。
4. **附件双通道拉取。** 小文件走 `resolveAttachmentMedia` 直接内联成 data URL；
   大文件用 `readAttachmentChunk` 按 512 KB 分块拉取。
5. **本地 persistence blob**（app 的磁盘缓存）是 base32 文件名 + 明文 JSON——
   轻松解码一并导出。

整个导出过程**完全只读**：不会调用任何修改状态的 RPC。

深入细节——协议帧格式、away-park 状态机、`api2.cursor.sh` 与 `*.cursorvm.com` 的
网络分裂——见 [**docs/HOW-IT-WORKS.md**](docs/HOW-IT-WORKS.md)。

**捕捉最后一刻的消息:** 随时重跑 `node scripts/incremental-transcripts.mjs`——它只把新条目合并进已有 transcript。

## 导出物结构

```
grokbot-export-data/
├── transcripts/          # 每个 bot 的完整消息历史（原始 JSON）
├── agents/               # 每个 bot 的自动化、skills、插件、频道
├── attachments/          # 全部媒体文件，按 bot 分目录
├── desktop/              # 账号/团队/vault/MCP 元数据
├── client-persistence/   # 解码后的本地缓存 blob
├── readable/             # 📖 可浏览的 Markdown 存档
│   └── INDEX.md          #    从这里开始看
├── roster.json           # 你的全部 bot 名单
└── automations-all.json  # 全部自动化配置（含完整 prompt）
```

## 常见问题

**安全吗？会改动或删除东西吗？**
它只读不写。用的 RPC 面就是 app 自己渲染对话时用的那套。云端一个字节都不会被修改。

**会导致封号吗？**
它是在你自己的机器上、用 app 自带的调试接口、读你自己的数据。脚本对请求做了限速，
不会冲击服务器。像平时用 app 一样用它就好。

**报 `gateway paused by this client` 是什么鬼？**
Grok Bot 在窗口失焦约 10 分钟后会主动休眠自己的云端连接（"away-park"）。点一下窗口
让它聚焦再重跑即可；细节和永久解决方案见
[docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md)。

**Windows/Linux 能用吗？**
脚本本身跨平台；`launch-with-cdp.sh` 覆盖 macOS/Linux——Windows 下手动执行
`"Grok Bot.exe" --remote-debugging-port=9222` 即可。

**我的订阅已经到期了，还能导出吗？**
只要 app 还能打开、还能看到你的历史记录，就能导——数据通路才是关键。如果 app 本身
都拒绝加载你的数据了，那这个工具也帮不了，什么都帮不了。

## License

MIT。本项目与 xAI 无任何关联。Grok 是 xAI 的商标；本项目是独立的数据可携带性工具。
