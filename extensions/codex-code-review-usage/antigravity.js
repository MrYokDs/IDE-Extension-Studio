'use strict';
const { execFile } = require('node:child_process');
const https = require('node:https');
const http = require('node:http');
const { promisify } = require('node:util');
const run = promisify(execFile);
const SERVICE = '/exa.language_server_pb.LanguageServerService/';
let cached = null;
function fraction(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : null;
}
function isoTime(value) {
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object' && value.seconds != null) {
    const ms = Number(value.seconds) * 1000 + Math.round(Number(value.nanos || 0) / 1e6);
    const date = Number.isFinite(ms) ? new Date(ms) : null;
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  return null;
}
function quota(value) {
  const raw = value?.remaining?.case === 'remainingFraction' ? value.remaining.value : value?.remainingFraction;
  const remaining = fraction(raw);
  return remaining == null ? null : { remainingPercent: Math.round(remaining * 100), resetsAt: isoTime(value?.resetTime) };
}
function normalizeAntigravity(summary, status) {
  const user = status?.userStatus;
  const groups = (Array.isArray(summary?.response?.groups) ? summary.response.groups : []).map((group, index) => ({
    family: (Array.isArray(group.buckets) ? group.buckets : []).some(bucket => String(bucket.bucketId || '').startsWith('gemini-')) ? 'gemini' : (Array.isArray(group.buckets) ? group.buckets : []).some(bucket => String(bucket.bucketId || '').startsWith('3p-')) ? 'third-party' : null,
    name: typeof group.displayName === 'string' ? group.displayName : `Group ${index + 1}`,
    windows: (Array.isArray(group.buckets) ? group.buckets : []).flatMap(bucket => {
      const value = quota(bucket);
      return value ? [{ ...value, label: bucket.window === '5h' ? '5 hour' : bucket.window === 'weekly' ? 'Weekly' : String(bucket.window || 'Usage') }] : [];
    })
  })).filter(group => group.windows.length);
  const models = (Array.isArray(user?.cascadeModelConfigData?.clientModelConfigs) ? user.cascadeModelConfigData.clientModelConfigs : []).filter(model => typeof model.label === 'string').map(model => ({
    name: model.label, id: typeof model.modelId === 'string' ? model.modelId : model.label, quota: quota(model.quotaInfo)
  }));
  const tier = user?.planStatus?.planInfo?.teamsTier;
  const plan = {
    TEAMS_TIER_PRO: 'Google AI Pro',
    2: 'Google AI Pro',
    TEAMS_TIER_ULTRA: 'Google AI Ultra',
    TEAMS_TIER_PRO_ULTIMATE: 'Google AI Ultra',
    8: 'Google AI Ultra',
    TEAMS_TIER_FREE: 'Free'
  }[tier] || (typeof tier === 'string' && tier ? tier : null) || (typeof user?.userTier?.name === 'string' && user.userTier.name ? user.userTier.name : null);
  if (!groups.length && !models.some(model => model.quota)) throw new Error('Antigravity returned no quota data. Confirm the IDE is signed in.');
  return { groups, models, plan, source: 'antigravity-ide-local', tokenUsage: null };
}
async function discoverExtension(extensions) {
  const extension = extensions?.getExtension?.('google.google-antigravity');
  if (!extension) return { present: false, endpoints: [], getRpcClient: null };
  let api;
  try { api = extension.isActive ? extension.exports : await extension.activate(); }
  catch { return { present: true, endpoints: [], getRpcClient: null }; }
  const token = [api?.csrfToken, api?.client?.csrfToken].find(v => typeof v === 'string' && v.length > 0) || null;
  const endpoints = [];
  const rawUrl = api?.client?.serverUrl;
  if (token && typeof rawUrl === 'string' && rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const port = Number(parsed.port);
      if (['http:', 'https:'].includes(parsed.protocol)
        && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname.toLowerCase())
        && !parsed.username && !parsed.password && !parsed.search && !parsed.hash && parsed.pathname === '/'
        && parsed.port !== '' && Number.isInteger(port) && port > 0 && port <= 65535) {
        endpoints.push({ port, token, ...(parsed.protocol === 'http:' ? { protocol: 'http:' } : {}) });
      }
    } catch {}
  }
  const directPort = Number(api?.port ?? api?.client?.port);
  if (token && Number.isInteger(directPort) && directPort > 0 && directPort <= 65535
    && !endpoints.some(ep => ep.port === directPort && (ep.protocol || 'https:') === 'http:')) {
    endpoints.push({ port: directPort, token, protocol: 'http:' });
  }
  const getRpcClient = typeof api?.getRpcClient === 'function' ? () => api.getRpcClient()
    : typeof api?.client?.getRpcClient === 'function' ? () => api.client.getRpcClient() : null;
  return { present: true, endpoints, getRpcClient };
}
async function discoverIDE(options = {}) {
  if ((options.platform || process.platform) !== 'win32') throw new Error('Antigravity IDE discovery currently supports Windows only.');
  const script = String.raw`Get-CimInstance Win32_Process -Filter "Name = 'language_server_windows_x64.exe' OR Name = 'agy.exe'" | ForEach-Object {
    $p = $_; $runtime = 'legacy'; $ancestors = @(); $ideAncestor = $false
    if ($p.Name -eq 'agy.exe') {
      if ($p.ExecutablePath -notmatch '[\\/]\.gemini[\\/]bin[\\/]agy.exe$' -or $p.CommandLine -notmatch '--hub(?:\s|$)') { return }
      $runtime = 'hub'; $parent = $p.ParentProcessId
      for ($depth = 0; $depth -lt 8 -and $parent -gt 0; $depth++) {
        if ($parent -in $ancestors) { break }
        $ancestors += $parent
        $ancestor = Get-CimInstance Win32_Process -Filter "ProcessId = $parent" -ErrorAction SilentlyContinue
        if (-not $ancestor) { break }
        if ($ancestor.ExecutablePath -match '[\\/]Antigravity IDE[\\/]Antigravity IDE.exe$') { $ideAncestor = $true }
        $parent = $ancestor.ParentProcessId
      }
      if (-not $ideAncestor) { return }
    } elseif ($p.ExecutablePath -notmatch '[\\/]Antigravity IDE[\\/]resources[\\/]app[\\/]extensions[\\/]antigravity[\\/]bin[\\/]language_server_windows_x64.exe$') { return }
    $ports = @(Get-NetTCPConnection -OwningProcess $p.ProcessId -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -in @('127.0.0.1','0.0.0.0','::1','::') } | Select-Object -ExpandProperty LocalPort -Unique)
    [pscustomobject]@{ pid=$p.ProcessId; parentPid=$p.ParentProcessId; runtime=$runtime; ideAncestor=$ideAncestor; ancestors=$ancestors; command=$p.CommandLine; ports=$ports }
  } | ConvertTo-Json -Depth 4 -Compress`;
  let stdout;
  try { ({ stdout } = await (options.run || run)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 })); }
  catch { throw new Error('Antigravity IDE process discovery failed. Check Windows process access.'); }
  let values;
  try { values = stdout.trim() ? JSON.parse(stdout) : []; } catch { throw new Error('Antigravity IDE discovery returned invalid data.'); }
  const servers = (Array.isArray(values) ? values : [values]).filter(value => value?.runtime === 'hub'
    ? value.ideAncestor === true && /--hub(?:\s|$)/.test(value.command || '')
    : /--subclient_type(?:=|\s+)ide\b/.test(value?.command || ''));
  const hostPid = options.hostPid || process.pid;
  const selected = options.serverProcessId ? servers.filter(value => value.pid === options.serverProcessId) : servers.filter(value => value.parentPid === hostPid || (Array.isArray(value.ancestors) && value.ancestors.includes(hostPid)));
  if (options.serverProcessId && !selected.length) throw new Error('Selected Antigravity IDE server is no longer running. Update Server Process Id or set it to 0.');
  if (!selected.length && servers.length > 1) throw new Error('Multiple Antigravity IDE servers found. Set Antigravity Usage: Server Process Id to the intended IDE server.');
  return (selected.length ? selected : servers).flatMap(value => {
    const command = value.command || '';
    const token = /--csrf_token(?:=|\s+)["']?([^\s"']+)/.exec(command)?.[1];
    return token ? (Array.isArray(value.ports) ? value.ports : []).filter(port => Number.isInteger(port) && port > 0 && port <= 65535).map(port => ({ port, token, ...(value.runtime === 'hub' ? { protocol: 'http:' } : {}) })) : [];
  });
}
function localRead(endpoint, method, options = {}) {
  if (!['RetrieveUserQuotaSummary', 'GetUserStatus'].includes(method)) return Promise.reject(new Error('Unsupported Antigravity read method'));
  if (!Number.isInteger(endpoint?.port) || endpoint.port < 1 || endpoint.port > 65535 || typeof endpoint.token !== 'string' || !endpoint.token || !['http:', 'https:'].includes(endpoint.protocol || 'https:')) return Promise.resolve(null);
  return new Promise(resolve => {
    if (options.signal?.aborted) return resolve(null);
    const body = JSON.stringify(method === 'RetrieveUserQuotaSummary' ? { request: {}, forceRefresh: false } : {});
    // The IDE uses a self-signed certificate on its process-owned loopback port.
    // This exception is local to this request: no remote host, redirects or global TLS changes.
    // Never send local CSRF credentials through an IDE/global proxy agent.
    const transport = endpoint.protocol === 'http:' ? http : https;
    const request = transport.request({ hostname: '127.0.0.1', port: endpoint.port, path: SERVICE + method, method: 'POST', agent: false, rejectUnauthorized: false,
      headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'X-Codeium-Csrf-Token': endpoint.token }, signal: options.signal }, response => {
      let data = '';
      response.on('data', chunk => { data += chunk; if (data.length > 2 * 1024 * 1024) request.destroy(); });
      response.on('error', () => resolve(null));
      response.on('end', () => { try { resolve(response.statusCode === 200 ? JSON.parse(data) : null); } catch { resolve(null); } });
    });
    request.setTimeout(options.requestTimeout || 1200, () => request.destroy());
    request.on('error', () => resolve(null)); request.end(body);
  });
}
async function tryReadEndpoints(endpoints, read, options, signal, requestTimeout) {
  const ordered = cached ? [...endpoints].sort((a, b) => Number(b.port === cached.port && b.token === cached.token && b.protocol === cached.protocol) - Number(a.port === cached.port && a.token === cached.token && a.protocol === cached.protocol)) : endpoints;
  for (const endpoint of ordered) {
    if (signal.aborted) break;
    const readOptions = { requestTimeout, ...options, signal };
    const summary = await read(endpoint, 'RetrieveUserQuotaSummary', readOptions);
    const status = summary ? await read(endpoint, 'GetUserStatus', readOptions) : null;
    if (!summary) continue;
    try { const value = normalizeAntigravity(summary, status); cached = endpoint; return value; } catch {}
  }
  return null;
}
async function requestAntigravityUsage(options = {}) {
  const read = options.read || localRead;
  const signal = options.signal || AbortSignal.timeout(15000);
  let ext = null;
  if (!options.discover && !options.serverProcessId && options.extensions) {
    ext = await discoverExtension(options.extensions);
    const fromExt = await tryReadEndpoints(ext.endpoints, read, options, signal, 6000);
    if (fromExt) return fromExt;
    if (!options.read && ext.getRpcClient && !signal.aborted) {
      try {
        const rpc = await ext.getRpcClient();
        const summary = await rpc.retrieveUserQuotaSummary({ request: {}, forceRefresh: false }, { signal });
        const status = summary ? await rpc.getUserStatus({}, { signal }).catch(() => null) : null;
        const value = normalizeAntigravity(summary, status);
        cached = null;
        return value;
      } catch {}
    }
  }
  const candidates = await (options.discover || discoverIDE)(options);
  if (!candidates.length) {
    cached = null;
    if (ext?.present) throw new Error('Antigravity IDE quota service is not ready or unavailable. Open the built-in Antigravity Agent panel, confirm you are signed in, and refresh.');
    throw new Error('No supported Antigravity IDE local service found (language server or IDE-owned agy hub). Open the built-in Antigravity Agent panel (separate from Codex), sign in if needed, then refresh. This reads a local service; proxy settings cannot start it. The white-icon app is not required.');
  }
  const value = await tryReadEndpoints(candidates, read, options, signal, candidates.length === 1 ? 6000 : 2500);
  if (value) return value;
  cached = null;
  throw new Error('Antigravity IDE quota service is not ready or unavailable. Open the app and refresh.');
}
module.exports = { requestAntigravityUsage, normalizeAntigravity, discoverIDE, discoverExtension, localRead };
