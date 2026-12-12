// 把 transcripts/*.json 渲染成可读 Markdown
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const EXPORT_DIR = process.env.EXPORT_DIR || join(process.cwd(), 'grokbot-export-data');
const IN = join(EXPORT_DIR, 'transcripts');
const OUT = join(EXPORT_DIR, 'readable');
const ATT = join(EXPORT_DIR, 'attachments');
mkdirSync(OUT, { recursive: true });

const TZ = 'Asia/Shanghai';
const fmtDay = ms => new Date(ms).toLocaleDateString('zh-CN', { timeZone: TZ });
const fmtTime = ms => new Date(ms).toLocaleTimeString('zh-CN', { hour12: false, timeZone: TZ });

function extractRich(jsonStr) {
  try {
    const doc = JSON.parse(jsonStr);
    const lines = [];
    const buf = [];
    const walk = node => {
      if (node.type === 'text') buf.push(node.text || '');
      if (node.content) for (const ch of node.content) walk(ch);
      if (['paragraph', 'heading', 'codeBlock', 'blockquote', 'listItem'].includes(node.type) && buf.length) {
        lines.push(buf.join('')); buf.length = 0;
      }
    };
    walk(doc);
    if (buf.length) lines.push(buf.join(''));
    return lines.join('\n').trim();
  } catch { return null; }
}

// 附件索引: hash → 本地相对路径
const attIndex = new Map();
if (existsSync(ATT)) {
  for (const agentDir of readdirSync(ATT)) {
    if (agentDir.startsWith('_')) continue;
    const dir = join(ATT, agentDir);
    try {
      for (const f of readdirSync(dir)) {
        attIndex.set(f.split('__')[0], `../attachments/${agentDir}/${f}`);
      }
    } catch {}
  }
}

function hashOf(p) { return p?.split('/').pop()?.split('.')[0]; }
function attLink(anyPath, label) {
  const local = hashOf(anyPath) && attIndex.get(hashOf(anyPath));
  const name = label || anyPath?.split('/').pop() || 'attachment';
  return local ? `[${name}](${local})` : `${name} *(未导出的 box 文件)*`;
}

const files = readdirSync(IN).filter(f => f.endsWith('.json'));
let totalEntries = 0;
const index = [];

for (const file of files) {
  const data = JSON.parse(readFileSync(join(IN, file), 'utf8'));
  const name = data.agent?.name || file.replace(/__.*/, '');
  const entries = (data.entries || []).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const lines = [];
  lines.push(`# ${name} — Grok Bot 对话存档`, '');
  lines.push(`- Agent ID: \`${data.agent?.id}\``);
  lines.push(`- 条目数: ${entries.length}`);
  lines.push(`- 导出时间: ${fmtDay(Date.now())} ${fmtTime(Date.now())}`, '', '---', '');

  let lastDay = '';
  for (const e of entries) {
    const day = e.timestampMs ? fmtDay(e.timestampMs) : '';
    if (day && day !== lastDay) { lines.push('', `## ${day}`, ''); lastDay = day; }
    const t = e.timestampMs ? fmtTime(e.timestampMs) : '';

    if (e.kind === 'message') {
      let body = e.content || (e.richText && extractRich(e.richText)) || '';
      if (e.role === 'user') {
        lines.push(`**🧑 用户** \`${t}\``, '');
      } else {
        const to = e.toAgent ? ` → **${e.toAgent.name}**` : '';
        lines.push(`**🤖 Bot${to}** \`${t}\``, '');
      }
      if (body.trim()) lines.push(body, '');
    } else if (e.kind === 'send-message') {
      const m = e.message || {};
      if (m.type === 'text') {
        lines.push(`**🤖 Bot** \`${t}\``, '', m.content || '', '');
      } else if (m.type === 'attachment') {
        lines.push(`**🤖 Bot** \`${t}\` 📎 ${attLink(m.url || m.file_path, m.file_name)}${m.alt ? ' — ' + m.alt : ''}`, '');
        if (m.content) lines.push(m.content, '');
      } else if (m.type === 'widget') {
        const w = m.widget || {};
        lines.push(`**🤖 Bot** \`${t}\` ❓ **${w.prompt || '交互组件'}**`, '');
        if (w.helpText) lines.push(`> ${w.helpText}`, '');
        for (const op of w.options || []) lines.push(`- ${op.label}`);
        lines.push('');
      } else if (m.type === 'connector') {
        lines.push(`**🤖 Bot** \`${t}\` 🔌 *[连接器: ${m.connector?.type || m.connectorType || 'connector'}]*`, '');
      } else if (m.type === 'cursor-agent') {
        lines.push(`**🤖 Bot** \`${t}\` 💻 *[调用了编程助手]*`, '');
      } else if (m.type === 'user-form') {
        lines.push(`**🤖 Bot** \`${t}\` 📋 *[表单请求]*`, '');
      } else {
        lines.push(`**🤖 Bot** \`${t}\` *[${m.type || 'message'}]*`, '');
        if (m.content) lines.push(m.content, '');
      }
    } else if (e.kind === 'user-attachment') {
      lines.push(`**🧑 用户** \`${t}\` 📎 ${attLink(e.file_path, e.file_name)}`, '');
    } else if (e.kind === 'event') {
      const ev = e.event || {};
      const desc = [ev.type, ev.action, ev.automationName || ev.name || ''].filter(Boolean).join(' · ');
      lines.push(`*⚙️ ${t} — ${desc}*`, '');
    } else if (e.kind === 'notice') {
      const txt = e.notice?.message || e.notice?.text || e.text || JSON.stringify(e.notice || '').slice(0, 150);
      lines.push(`*ℹ️ ${t} — ${txt}*`, '');
    } else if (e.kind === 'feedback') {
      lines.push(`*💬 ${t} — 反馈 (${e.state})*`, '');
    } else {
      lines.push(`*[${e.kind}] ${t}*`, '```json', JSON.stringify(e).slice(0, 300), '```', '');
    }
  }

  const safe = name.replace(/[^\w一-鿿-]+/g, '_').slice(0, 60);
  writeFileSync(join(OUT, `${safe}.md`), lines.join('\n'));
  totalEntries += entries.length;
  index.push({ name, file: `${safe}.md`, entries: entries.length, id: data.agent?.id });
}

index.sort((a, b) => b.entries - a.entries);
const idxLines = ['# Grok Bot 数据导出 — 总索引', '', `- 导出时间: ${fmtDay(Date.now())}`, `- Agent 数: ${index.length}`, `- 总条目: ${totalEntries}`, '', '| Agent | 条目数 | 文件 |', '|---|---|---|'];
for (const it of index) idxLines.push(`| ${it.name} | ${it.entries} | [打开](${it.file}) |`);
writeFileSync(join(OUT, 'INDEX.md'), idxLines.join('\n'));
console.log(`rendered ${index.length} agents, ${totalEntries} entries`);
