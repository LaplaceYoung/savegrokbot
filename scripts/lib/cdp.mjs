// Minimal CDP (Chrome DevTools Protocol) client — zero dependencies, Node >= 18.
export async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
    } else if (msg.method) {
      for (const l of listeners) l(msg.method, msg.params);
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  return {
    call: (method, params = {}) => new Promise((res, rej) => {
      const mid = ++id;
      pending.set(mid, { res, rej });
      ws.send(JSON.stringify({ id: mid, method, params }));
    }),
    onEvent: (fn) => listeners.push(fn),
    eval: async (expr, awaitP = true) => {
      const r = await new Promise((res, rej) => {
        const mid = ++id;
        pending.set(mid, { res, rej });
        ws.send(JSON.stringify({ id: mid, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: awaitP, returnByValue: true } }));
      });
      if (r.exceptionDetails) throw new Error('eval exception: ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
      return r.result?.value;
    },
  };
}

export async function targets(port = 9222) {
  return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json());
}

// Find the Grok Bot main page target. If several, prefer the focused/visible one.
export async function findPage(port = 9222) {
  const ts = await targets(port);
  const pages = ts.filter(x => x.type === 'page' && (x.title === 'Grok Bot' || x.url?.includes('grok')));
  return pages[0] || null;
}
