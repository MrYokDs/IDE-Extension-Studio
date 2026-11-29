'use strict';
const { EventEmitter } = require('node:events');
const path = require('node:path');
const { CodexRPC } = require('./rpc-client');
const { resolveRuntime } = require('./runtime');
const { readDesktopProjects, groupProjectThreads } = require('./desktop-projects');
function visibleItem(item) {
  if (!item || typeof item.id !== 'string') return null;
  const type = item.type;
  const text = type === 'userMessage' ? (item.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n')
    : type === 'agentMessage' || type === 'plan' ? item.text || ''
      : type === 'commandExecution' ? `${item.command || ''}\n${item.aggregatedOutput || ''}`
        : type === 'fileChange' ? (item.changes || []).map(c => `${c.path}\n${c.diff || ''}`).join('\n\n')
          : type === 'reasoning' ? (item.summary || []).map(x => typeof x === 'string' ? x : x.text || '').join('\n')
            : item.status || '';
  return { id: item.id, type, text: String(text).slice(0, 500000), status: item.status || '' };
}
class ChatService extends EventEmitter {
  constructor(options = {}) { super(); this.options = options; this.disposed = false; this.thread = null; this.items = []; this.activeTurn = null; this.busy = false; this.models = []; this.account = null; this.groups = []; this.threads = new Map(); }
  async connect() {
    if (this.disposed) throw Error('Chat is closed.');
    if (this.connecting) return this.connecting;
    if (this.rpc && !this.rpc.closed) return this.rpc;
    this.connecting = (async () => {
      const rpc = this.rpc = this.options.rpcFactory ? this.options.rpcFactory() : new CodexRPC(resolveRuntime({ executable: this.options.executable?.() }));
      rpc.on('notification', message => this.notification(message));
      rpc.on('request', request => this.serverRequest(request));
      rpc.on('disconnect', () => { this.busy = false; this.activeTurn = null; this.emit('update'); });
      await rpc.start(); return rpc;
    })().catch(error => { this.rpc?.close(); throw error; }).finally(() => { this.connecting = null; });
    return this.connecting;
  }
  async call(method, params) { return (await this.connect()).request(method, params); }
  snapshot() { return { account: this.account, groups: this.groups, recents: [...this.threads.values()].sort((a, b) => b.updatedAt - a.updatedAt), models: this.models, thread: this.thread && { id: this.thread.id, name: this.thread.name || 'Chat', cwd: this.thread.cwd }, items: this.items, hasOlder: !!this.historyCursor, busy: this.busy, activeTurn: this.activeTurn, metadataSource: this.metadataSource }; }
  async refresh() {
    const account = await this.call('account/read', { refreshToken: false });
    // Only display account kind/plan; never forward access tokens or raw authentication responses.
    this.account = account.account ? { type: account.account.type, plan: account.account.planType || '' } : null;
    const models = await this.call('model/list', { limit: 100, includeHidden: false });
    this.models = (models.data || []).map(m => ({ id: m.id, model: m.model || m.id, name: m.displayName || m.model || m.id, isDefault: !!m.isDefault, efforts: (m.supportedReasoningEfforts || []).map(e => e.reasoningEffort), defaultEffort: m.defaultReasoningEffort }));
    await this.refreshThreads();
  }
  async refreshThreads() {
    const aliases = new Map();
    this.runtimeProjects = [];
    try {
      let cursor;
      for (let page = 0; page < 10; page++) {
        const result = await this.call('project/list', { limit: 100, ...(cursor ? { cursor } : {}) });
        for (const project of result.data || []) {
          this.runtimeProjects.push({ id: project.id, name: project.name, roots: (project.roots || []).map(root => root.path).filter(root => typeof root === 'string') });
          const legacy = project.metadata?.['codex.localProjectId'];
          if (typeof legacy === 'string') aliases.set(legacy, project.id);
        }
        if (!result.nextCursor || result.nextCursor === cursor) break;
        cursor = result.nextCursor;
      }
    } catch { /* Older runtimes can still use observed desktop membership metadata. */ }
    const threads = []; let cursor;
    for (let page = 0; page < 10; page++) {
      const result = await this.call('thread/list', { limit: 100, archived: false, sortKey: 'updated_at', useStateDbOnly: true, ...(cursor ? { cursor } : {}) });
      for (const t of result.data || []) threads.push({ id: t.id, name: t.name || 'Untitled chat', cwd: t.cwd || '', updatedAt: t.updatedAt || 0, projectId: t.projectId });
      if (!result.nextCursor || cursor === result.nextCursor) break;
      cursor = result.nextCursor;
    }
    this.threads = new Map(threads.map(t => [t.id, t]));
    let metadata = this.options.readMetadata ? this.options.readMetadata() : readDesktopProjects();
    for (const [legacy, id] of metadata.runtimeIds || []) if (!aliases.has(legacy)) aliases.set(legacy, id);
    if (this.runtimeProjects.length) metadata = { projects: this.runtimeProjects, assignments: new Map([...metadata.assignments].map(([id, projectId]) => [id, aliases.get(projectId) || projectId])), source: 'codex-app-server-projects+desktop-membership' };
    this.metadataSource = metadata.source;
    this.groups = groupProjectThreads(threads, metadata, this.options.folders?.());
    if (metadata.source !== 'unavailable' && metadata.projects.length) this.groups = this.groups.filter(group => !group.inferred);
    this.emit('update');
  }
  async openThread(id) {
    if (this.busy) throw Error('Stop the current task before switching chats.');
    if (!this.threads.has(id)) throw Error('Refresh and choose a chat from the list.');
    const result = await this.call('thread/read', { threadId: id, includeTurns: false });
    const history = await this.call('thread/turns/list', { threadId: id, limit: 10, sortDirection: 'desc', itemsView: 'full' });
    this.thread = result.thread; this.historyCursor = history.nextCursor;
    this.items = [...(history.data || [])].reverse().flatMap(t => t.items || []).map(visibleItem).filter(Boolean); this.emit('update');
  }
  async older() {
    if (!this.thread || !this.historyCursor || this.busy) return;
    const id = this.thread.id;
    const result = await this.call('thread/turns/list', { threadId: id, cursor: this.historyCursor, limit: 10, sortDirection: 'desc', itemsView: 'full' });
    if (this.thread?.id !== id) return;
    this.historyCursor = result.nextCursor;
    const known = new Set(this.items.map(item => item.id));
    this.items.unshift(...[...(result.data || [])].reverse().flatMap(t => t.items || []).map(visibleItem).filter(item => item && !known.has(item.id)));
    this.emit('update');
  }
  async newChat() { if (this.busy) throw Error('Stop the current task before starting another chat.'); this.thread = null; this.historyCursor = null; this.items = []; this.emit('update'); }
  async login() {
    if (this.busy) throw Error('Stop the current task before signing in.');
    const result = await this.call('account/login/start', { type: 'chatgpt' });
    if (typeof result.authUrl !== 'string') throw Error('This runtime did not provide a browser sign-in URL.');
    const url = new URL(result.authUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com') throw Error('Unsupported sign-in destination.');
    await this.options.openLogin(url.toString());
  }
  async send({ text, model, effort, mode = 'workspace-write', context = '' }) {
    if (this.busy) throw Error('Wait for the current task or stop it first.');
    if (!this.options.trusted?.()) throw Error('Trust this workspace before running Codex.');
    if (typeof text !== 'string' || !text.trim() || text.length > 200000) throw Error('Enter a message under 200,000 characters.');
    const folders = this.options.workspaceFolders?.() || [];
    const cwd = this.thread?.cwd || folders[0];
    const same = (a, b) => process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
    if (!cwd || !folders.some(folder => same(folder, cwd))) throw Error('Open this chat’s working folder in the IDE before sending.');
    const selected = this.models.find(m => m.model === model || m.id === model) || this.models.find(m => m.isDefault) || this.models[0];
    if (!selected) throw Error('Refresh the model list before sending.');
    if (!['read-only', 'workspace-write'].includes(mode)) throw Error('Unsupported permission mode.');
    const reviewInstructions = this.options.reviewInstructions?.();
    const sandbox = mode, policy = { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox, cwd, model: selected.model, ...(reviewInstructions ? { developerInstructions: reviewInstructions } : {}) };
    this.busy = true; this.emit('update');
    try {
      const project = this.runtimeProjects?.find(project => project.roots.some(root => same(root, cwd)));
      const response = this.thread ? await this.call('thread/resume', { threadId: this.thread.id, ...policy, excludeTurns: true }) : await this.call('thread/start', { ...policy, ...(project ? { projectId: project.id } : {}) });
      this.thread = { ...response.thread, name: response.thread.name || text.slice(0, 70) };
      const input = [{ type: 'text', text: text.trim() + (context ? `\n\nIDE context supplied by the user:\n${context.slice(0, 60000)}` : '') }];
      this.items.push({ id: `local-${Date.now()}`, type: 'userMessage', text: text.trim() });
      const turn = await this.call('turn/start', { threadId: this.thread.id, input, cwd, model: selected.model, ...(selected.efforts.includes(effort) ? { effort } : {}), approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: mode === 'read-only' ? { type: 'readOnly' } : { type: 'workspaceWrite', writableRoots: folders, networkAccess: false } });
      if (this.busy) this.activeTurn = turn.turn?.id || this.activeTurn;
      this.emit('update');
    } catch (error) {
      if (this.activeTurn && this.thread && !this.rpc?.closed) {
        try { await this.rpc.request('turn/interrupt', { threadId: this.thread.id, turnId: this.activeTurn }); } catch {}
      }
      this.busy = false; this.activeTurn = null; this.emit('update'); throw error;
    }
  }
  async stop() { if (this.thread && this.activeTurn) await this.call('turn/interrupt', { threadId: this.thread.id, turnId: this.activeTurn }); }
  notification({ method, params: p = {} }) {
    if (method === 'account/login/completed') { this.emit('login', { success: p.success === true }); return; }
    if (!this.thread || p.threadId !== this.thread.id) return;
    if (method === 'turn/started') { this.activeTurn = p.turn?.id; this.busy = true; }
    if (method === 'turn/completed') { this.busy = false; this.activeTurn = null; }
    if (method === 'item/started' || method === 'item/completed') {
      const item = visibleItem(p.item);
      if (item && item.type !== 'userMessage') { const index = this.items.findIndex(x => x.id === item.id); if (index < 0) this.items.push(item); else this.items[index] = item; }
    }
    if (['item/agentMessage/delta', 'item/commandExecution/outputDelta', 'item/reasoning/summaryTextDelta', 'item/plan/delta'].includes(method)) {
      let item = this.items.find(x => x.id === p.itemId);
      if (!item) { item = { id: p.itemId, type: method.includes('commandExecution') ? 'commandExecution' : method.includes('reasoning') ? 'reasoning' : 'agentMessage', text: '' }; this.items.push(item); }
      item.text = (item.text + (p.delta || '')).slice(-500000);
    }
    if (method === 'error') this.emit('notice', 'Codex reported a task error. Check the runtime connection and retry.');
    this.emit('update');
  }
  async serverRequest(request) {
    const rpc = this.rpc;
    try {
      const p = request.params || {};
      if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(request.method)) {
        const decision = this.thread && p.threadId === this.thread.id && this.busy ? await this.options.approve?.(request.method, p) : 'decline';
        rpc.respond(request.id, { decision: decision === 'accept' ? 'accept' : 'decline' });
      } else if (request.method === 'item/tool/requestUserInput' && this.thread && p.threadId === this.thread.id) {
        rpc.respond(request.id, { answers: await this.options.ask?.(p.questions || []) || {} });
      } else {
        this.emit('notice', `A runtime request (${request.method}) is not supported by this preview and was denied.`);
        rpc.respond(request.id, null, { code: -32601, message: 'This client cannot safely handle this request.' });
      }
    } catch { try { rpc.respond(request.id, null, { code: -32603, message: 'Client request was cancelled.' }); } catch {} }
  }
  dispose() { this.disposed = true; this.rpc?.close(); this.removeAllListeners(); }
}
module.exports = { ChatService, visibleItem };
