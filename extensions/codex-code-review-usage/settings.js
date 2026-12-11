'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { requestCodexUsage, resolveCodexRuntime } = require('./usage');
const { usageFetchForIDE } = require('./proxy-transport');
const SECTIONS = ['general', 'voice', 'configuration', 'personalization', 'usage', 'mcp', 'hooks', 'plugins', 'account'];
const digest = text => createHash('sha256').update(text).digest('hex');
const clipped = value => typeof value === 'string' ? value.slice(0, 250) : '';
class Settings extends EventEmitter {
  constructor(vscode, context, service) { super(); this.vscode = vscode; this.context = context; this.service = service; this.panel = null; this.current = 'general'; this.config = null; this.memory = null; this.serial = 0; }
  preferences() { return { sendShortcut: 'enter', followUp: 'queue', showContextUsage: false, ...(this.context.globalState?.get('codexChat.preferences', {}) || {}), ...(this.config ? { speed: this.config.config?.service_tier === 'fast' ? 'fast' : 'default' } : {}) }; }
  async savePreference(key, value) {
    if (!(key === 'reviewDelivery' && ['inline', 'detached'].includes(value) || key === 'sendShortcut' && ['enter', 'ctrl-enter', 'cmdAlways', 'cmdIfMultiline'].includes(value) || key === 'followUp' && ['queue', 'steer', 'interrupt'].includes(value) || key === 'showContextUsage' && typeof value === 'boolean')) throw Error('Unsupported preference.');
    const next = { ...this.preferences(), [key]: value }; delete next.speed;
    if (!this.context.globalState?.update) throw Error('Preference storage unavailable.');
    await this.context.globalState.update('codexChat.preferences', next); this.emit('preferences', this.preferences());
  }
  post(message) { this.panel?.webview.postMessage(message); }
  async readConfig() {
    const raw = await this.service.call('config/read', { includeLayers: true });
    this.config = { config: { service_tier: raw.config?.service_tier, memories: { generate_memories: raw.config?.memories?.generate_memories, use_memories: raw.config?.memories?.use_memories, no_memories_if_mcp_or_web_search: raw.config?.memories?.no_memories_if_mcp_or_web_search } }, layers: (raw.layers || []).filter(layer => layer.name?.type === 'user').map(layer => ({ name: { type: 'user', file: layer.name.file }, version: layer.version })) };
    return this.config;
  }
  userLayer() { return this.config?.layers?.find(layer => layer.name?.type === 'user'); }
  async openConfig() { await this.readConfig(); const file = this.userLayer()?.name?.file; if (typeof file !== 'string' || !path.isAbsolute(file)) throw Error('Runtime user configuration is unavailable.'); await this.vscode.commands.executeCommand('vscode.open', this.vscode.Uri.file(file)); }
  async writeConfig(key, value) {
    const valid = key === 'service_tier' ? ['fast', 'default'].includes(value) : ['memories.generate_memories', 'memories.no_memories_if_mcp_or_web_search'].includes(key) && typeof value === 'boolean';
    if (!valid) throw Error('Unsupported runtime setting.');
    await this.readConfig(); const layer = this.userLayer(); if (!layer?.version || !layer.name?.file) throw Error('Runtime config version unavailable; open config.toml instead.');
    const edits = [{ keyPath: key, value, mergeStrategy: 'upsert' }];
    if (key === 'memories.generate_memories') edits.push({ keyPath: 'memories.use_memories', value, mergeStrategy: 'upsert' }, { keyPath: 'features.memories', value, mergeStrategy: 'upsert' });
    await this.service.call('config/batchWrite', { edits, expectedVersion: layer.version, filePath: layer.name.file, reloadUserConfig: true });
    let restartRequired = false;
    if (key === 'memories.generate_memories') { try { await this.service.call('experimentalFeature/enablement/set', { enablement: { memories: value } }); } catch { restartRequired = true; } }
    await this.readConfig(); this.emit('preferences', this.preferences()); return restartRequired;
  }
  async instructionsFile() { await this.readConfig(); const file = this.userLayer()?.name?.file; if (typeof file !== 'string' || !path.isAbsolute(file)) throw Error('Runtime user configuration is unavailable.'); return path.join(path.dirname(file), 'AGENTS.md'); }
  async readInstructions() {
    const file = await this.instructionsFile(); let text = '';
    try { const stat = await fs.lstat(file); if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 512 * 1024) throw Error('Instructions must be a regular file under 512 KB.'); text = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    this.memory = { file, hash: digest(text) }; return { text, version: this.memory.hash };
  }
  async saveInstructions(text, version) {
    if (typeof text !== 'string' || Buffer.byteLength(text) > 512 * 1024 || !this.memory || version !== this.memory.hash) throw Error('Reload instructions before saving.');
    const file = await this.instructionsFile(); if (file !== this.memory.file) throw Error('Runtime configuration changed. Reload instructions.');
    let before = ''; try { const stat = await fs.lstat(file); if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 512 * 1024) throw Error('Unsupported instructions file.'); before = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (digest(before) !== version) throw Error('Instructions changed elsewhere. Reload before saving.');
    if (before) await fs.writeFile(file + '.backup-' + Date.now() + '-' + randomBytes(4).toString('hex'), before, { flag: 'wx', mode: 0o600 });
    await fs.writeFile(file, text, { mode: 0o600 }); this.memory.hash = digest(text); return this.memory.hash;
  }
  async data(section) {
    if (!SECTIONS.includes(section)) throw Error('Unknown settings page.');
    const base = { preferences: this.preferences(), account: this.service.account };
    if (['general', 'configuration', 'personalization'].includes(section)) {
      await this.readConfig(); base.preferences = this.preferences();
      base.memories = { enabled: this.config.config?.memories?.generate_memories === true && this.config.config?.memories?.use_memories === true, allowTools: this.config.config?.memories?.no_memories_if_mcp_or_web_search !== true };
    }
    if (section === 'personalization') base.instructions = await this.readInstructions();
    if (section === 'usage') {
      const usage = await requestCodexUsage(resolveCodexRuntime({ executable: this.vscode.workspace.getConfiguration('codexChat').get('executable', '') }), { fetch: usageFetchForIDE(this.vscode) });
      base.usage = { windows: usage.windows.filter(w => w.model === 'codex').map(w => ({ label: w.label, remainingPercent: w.remainingPercent, resetsAt: w.resetsAt })), monthly: usage.usage, error: usage.quotaError || usage.monthlyError };
    }
    if (section === 'mcp') {
      const rows = []; let cursor;
      for (let page = 0; page < 10; page++) { const result = await this.service.call('mcpServerStatus/list', { limit: 100, ...(cursor ? { cursor } : {}) }); rows.push(...(result.data || []).map(r => ({ name: clipped(r.name), status: clipped(r.runtimeStatus?.type || r.authStatus), detail: String(Object.keys(r.tools || {}).length) + ' tools' }))); if (!result.nextCursor || result.nextCursor === cursor) break; cursor = result.nextCursor; }
      base.rows = rows;
    }
    if (section === 'hooks') { const result = await this.service.call('hooks/list', { cwds: (this.vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath) }); base.rows = (result.data || []).flatMap(entry => (entry.hooks || []).map(h => ({ name: clipped(h.name || h.id || h.eventName || h.event), status: h.enabled === false ? 'Disabled' : 'Configured', detail: clipped(h.eventName || h.event) }))); }
    if (section === 'plugins') { const result = await this.service.call('plugin/list', { forceRefetch: false, marketplaceKinds: ['local'] }); base.rows = (result.marketplaces || []).flatMap(m => (m.plugins || []).map(p => ({ name: clipped(p.name), status: p.installed ? p.enabled ? 'Enabled' : 'Disabled' : 'Available', detail: clipped(m.name) }))); }
    return base;
  }
  async load(section) { this.current = section; const serial = ++this.serial; this.post({ type: 'loading', section }); try { const data = await this.data(section); if (serial === this.serial) this.post({ type: 'settings', section, data }); } catch { if (serial === this.serial) this.post({ type: 'failure', section, message: 'This settings page is unavailable from the current runtime. Refresh or open config.toml.' }); } }
  async handle(message) {
    try {
      if (message.type === 'ready') return this.load(this.current);
      if (message.type === 'page') return this.load(message.section);
      if (message.type === 'preference') { await this.savePreference(message.key, message.value); return this.load(this.current); }
      if (message.type === 'runtimeSetting') { const restart = await this.writeConfig(message.key, message.value); await this.load(this.current); if (restart) this.post({ type: 'notice', message: 'Configuration saved. Restart the Codex runtime to apply the memory feature change.' }); return; }
      if (message.type === 'saveInstructions') { const version = await this.saveInstructions(message.text, message.version); this.post({ type: 'instructionsSaved', version }); return; }
      if (message.type === 'action') {
        if (message.action === 'config') await this.openConfig();
        if (message.action === 'extensionSettings') await this.vscode.commands.executeCommand('workbench.action.openSettings', '@ext:code-review-tools.code-review-usage');
        if (message.action === 'audioSetup') await this.vscode.commands.executeCommand('workbench.extensions.search', '@id:openai.codex-audio');
        if (message.action === 'account') await this.vscode.env.openExternal(this.vscode.Uri.parse('https://chatgpt.com/#settings/Account'));
        if (message.action === 'memoryReset' && await this.vscode.window.showWarningMessage('Permanently delete all Codex memories on this computer?', { modal: true, detail: 'This uses the runtime memory/reset operation and cannot be undone here.' }, 'Delete memories') === 'Delete memories') { await this.service.call('memory/reset'); await this.load('personalization'); }
      }
    } catch { this.post({ type: 'failure', section: this.current, message: 'Could not complete the setting operation. It may have changed elsewhere or be restricted by your runtime. Reload its current value before retrying.' }); }
  }
  open(section = 'general') {
    if (!SECTIONS.includes(section)) section = 'general'; this.current = section;
    if (this.panel) { this.panel.reveal(this.panel.viewColumn); this.load(section); return; }
    const vscode = this.vscode, media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const panel = this.panel = vscode.window.createWebviewPanel('codexChat.settings', 'Codex Settings', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [media] });
    const nonce = randomBytes(24).toString('base64');
    require('node:fs').readFile(path.join(__dirname, 'media/settings.html'), 'utf8', (error, html) => { if (error || this.panel !== panel) return; panel.webview.html = html.replaceAll('{{nonce}}', nonce).replaceAll('{{cspSource}}', panel.webview.cspSource).replaceAll('{{script}}', String(panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'settings.js')))).replaceAll('{{logo}}', String(panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chatgpt.svg')))).replaceAll('{{style}}', String(panel.webview.asWebviewUri(vscode.Uri.joinPath(media, 'settings.css')))); });
    panel.webview.onDidReceiveMessage(message => this.handle(message || {})); panel.onDidDispose(() => { if (this.panel === panel) this.panel = null; this.serial++; this.memory = null; });
  }
  dispose() { this.panel?.dispose(); }
}
module.exports = { Settings, SECTIONS };
