// 注入到 document-start：抢在应用前 claim coordinatorPort，建立 RPC harness
// 协议：claim(claimant) → handle.request() → main 通过 IPC 投递 port → claimant.onPort(adapter)
(() => {
  if (window.__xr) return;
  const st = window.__xr = { claimed: false, ready: false, hasPort: false, port: null, pend: new Map(), seq: 0, events: [] };
  try {
    const bindPort = (port) => {
      st.port = port;
      st.hasPort = true;
      port.addEventListener('message', ev => {
        const m = ev.data;
        if (!m || typeof m !== 'object') return;
        if (m.kind === 'reply' && m.requestId) {
          const p = st.pend.get(m.requestId);
          if (p) { st.pend.delete(m.requestId); p(m); }
        } else if (m.kind === 'lifecycle' && m.phase === 'ready') {
          st.ready = true;
        } else if (m.kind === 'event' || m.kind === 'event-batch') {
          st.events.push(m);
          if (st.events.length > 200) st.events.shift();
        }
      });
      port.start();
      port.postMessage({ kind: 'lifecycle', phase: 'hello', protocolVersion: 3, supportsEventBatch: true });
    };
    const handle = window.coordinatorPort.claim({ onPort: bindPort });
    if (!handle) { st.claimed = false; return; }
    st.claimed = true;
    st.handle = handle;
    window.__xrpc = (method, args = {}, timeoutMs = 30000) => new Promise((resolve, reject) => {
      if (!st.port) return reject(new Error('port not delivered yet'));
      const requestId = 'xr-' + (++st.seq);
      const timer = setTimeout(() => { st.pend.delete(requestId); reject(new Error('xrpc timeout: ' + method)); }, timeoutMs);
      st.pend.set(requestId, m => {
        clearTimeout(timer);
        const o = m.outcome || {};
        if (o.status === 'success' || o.status === 'ok' || 'value' in o) resolve(o.value);
        else reject(new Error(typeof o.failure === 'string' ? o.failure : JSON.stringify(o.failure || o)));
      });
      st.port.postMessage({ kind: 'request', requestId, method, args });
    });
    handle.request();
  } catch (e) {
    st.error = String(e);
  }
})();
