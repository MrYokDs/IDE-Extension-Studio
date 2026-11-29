'use strict';
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

async function resolveWindowsProxy(url, options = {}) {
  if ((options.platform || process.platform) !== 'win32') return null;
  // Delegate PAC/WPAD to Windows/.NET; never evaluate downloaded PAC in Node.
  // Base64 is data only, so a URL cannot inject PowerShell syntax.
  const encoded = Buffer.from(url.href).toString('base64');
  const script = `$ErrorActionPreference='Stop'; $target=[uri][Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')); $proxy=[Net.WebRequest]::GetSystemWebProxy(); $selected=$proxy.GetProxy($target); if ($null -eq $selected) { throw 'No proxy result' }; if ($selected.AbsoluteUri -eq $target.AbsoluteUri) { 'DIRECT' } else { $selected.AbsoluteUri }`;
  try {
    const { stdout } = await (options.run || run)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', windowsHide: true, timeout: 8000, maxBuffer: 16384, signal: options.signal
    });
    const result = stdout.trim();
    if (result === 'DIRECT') return null;
    const proxy = resolveProxy(url, { proxy: result }, {});
    if (!proxy || proxy.username || proxy.password) throw Error();
    return proxy;
  } catch { throw new Error('Windows proxy resolution failed. Check network/PAC availability or configure http.proxy.'); }
}

function bypassProxy(url, entries) {
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return String(entries || '').split(/[\s,]+/).filter(Boolean).some(entry => {
    if (entry === '*') return true;
    const match = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(entry.toLowerCase());
    if (!match || (match[2] && match[2] !== (url.port || '443'))) return false;
    const host = match[1].replace(/^\[|\]$/g, '').replace(/^\*?\./, '');
    return hostname === host || hostname.endsWith(`.${host}`);
  });
}

function resolveProxy(url, config = {}, env = process.env) {
  if (config.support === 'off') return null;
  if (bypassProxy(url, config.noProxy ?? env.no_proxy ?? env.NO_PROXY)) return null;
  const value = config.proxy || env.https_proxy || env.HTTPS_PROXY || env.http_proxy || env.HTTP_PROXY;
  if (!value) return null;
  try {
    const proxy = new URL(value);
    if (!['http:', 'https:'].includes(proxy.protocol) || proxy.hash || proxy.search || proxy.pathname !== '/') throw Error();
    return proxy;
  } catch { throw new Error('Invalid usage proxy: configure an HTTP or HTTPS proxy URL'); }
}

// A fresh agent per request keeps credentials and tunnel lifetime scoped to one read.
function proxyFetch(url, options, proxy, authorization) {
  return new Promise((resolve, reject) => {
    const method = options.method || 'GET';
    if (method !== 'GET' && !(method === 'POST' && url.pathname === '/backend-api/transcribe' && Buffer.isBuffer(options.body) && options.body.length <= 5 * 1024 * 1024)) return reject(new Error('Backend method not allowed'));
    const agent = new https.Agent({ keepAlive: false });
    let tunnel, proxySocket, secure, request, settled = false;
    const signal = options.signal;
    const cleanup = () => {
      signal?.removeEventListener('abort', abort);
      request?.destroy();
      secure?.destroy();
      tunnel?.destroy();
      proxySocket?.destroy();
      agent.destroy();
    };
    const fail = error => {
      if (settled) return;
      settled = true;
      cleanup();
      // Never expose a proxy URL, password or provider authorization in errors.
      reject(new Error(error?.name === 'AbortError' ? 'Backend request aborted' : 'Usage proxy connection failed'));
    };
    const abort = () => fail({ name: 'AbortError' });
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    agent.createConnection = (_options, callback) => {
      const headers = { Host: `${url.hostname}:${url.port || 443}` };
      if (authorization) headers['Proxy-Authorization'] = authorization;
      else if (proxy.username || proxy.password) headers['Proxy-Authorization'] = `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}`;
      const endpoint = new URL(proxy);
      endpoint.username = '';
      endpoint.password = '';
      tunnel = (proxy.protocol === 'https:' ? https : http).request(endpoint, {
        method: 'CONNECT', path: headers.Host, headers, agent: false
      });
      tunnel.on('error', fail);
      tunnel.on('socket', socket => { proxySocket = socket; if (settled) socket.destroy(); });
      tunnel.on('connect', (response, socket, head) => {
        if (settled || response.statusCode !== 200) { socket.destroy(); return fail(); }
        if (head.length) socket.unshift(head);
        secure = tls.connect({ socket, servername: url.hostname, rejectUnauthorized: true });
        secure.once('error', fail);
        secure.once('secureConnect', () => callback(null, secure));
      });
      tunnel.end();
    };
    try {
      request = https.request(url, { method, headers: options.headers, agent }, response => {
        const chunks = [];
        let size = 0;
        response.on('error', fail);
        response.on('aborted', fail);
        response.on('data', chunk => {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) return fail();
          chunks.push(chunk);
        });
        response.on('end', () => {
          if (settled) return;
          settled = true;
          const body = Buffer.concat(chunks).toString('utf8');
          cleanup();
          resolve({ ok: response.statusCode >= 200 && response.statusCode < 300, status: response.statusCode, json: async () => JSON.parse(body) });
        });
      });
      request.on('error', fail);
      request.end(options.body);
    } catch (error) { fail(error); }
  });
}

function createUsageFetch(config = {}, env = process.env, directFetch = globalThis.fetch, systemResolver = resolveWindowsProxy) {
  const systemLookups = new Map();
  return (input, options = {}) => {
    const url = new URL(input);
    if (url.origin !== 'https://chatgpt.com' || !url.pathname.startsWith('/backend-api/')) throw new Error('Backend endpoint not allowed');
    const proxy = resolveProxy(url, config, env);
    if (proxy) return proxyFetch(url, options, proxy, config.authorization);
    const bypass = config.support === 'off' || bypassProxy(url, config.noProxy ?? env.no_proxy ?? env.NO_PROXY);
    if (bypass || config.useWindowsProxy === false) return directFetch(url, options);
    return (async () => {
      if (options.signal?.aborted) throw new Error('Backend request aborted');
      let lookup = systemLookups.get(url.origin);
      if (!lookup) {
        lookup = Promise.resolve()
          .then(() => systemResolver(url, { signal: options.signal }))
          .catch(error => { systemLookups.delete(url.origin); throw error; });
        systemLookups.set(url.origin, lookup);
      }
      const systemProxy = await lookup;
      if (options.signal?.aborted) throw new Error('Backend request aborted');
      return systemProxy ? proxyFetch(url, options, systemProxy, config.authorization) : directFetch(url, options);
    })();
  };
}

function usageFetchForIDE(vscode) {
  // Read fresh on each refresh. Do not persist settings or credentials.
  const config = vscode.workspace.getConfiguration('http');
  const noProxy = config.get('noProxy');
  return createUsageFetch({
    proxy: config.get('proxy', ''), support: config.get('proxySupport', 'override'),
    authorization: config.get('proxyAuthorization', ''),
    useWindowsProxy: vscode.workspace.getConfiguration('codexUsage').get('useWindowsProxy', true),
    noProxy: Array.isArray(noProxy) && noProxy.length ? noProxy.join(',') : undefined
  });
}

module.exports = { bypassProxy, resolveProxy, resolveWindowsProxy, createUsageFetch, usageFetchForIDE };
