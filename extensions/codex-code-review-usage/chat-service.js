'use strict';
const { EventEmitter } = require('node:events');
const { buildPermissionPolicy } = require('./permission-policy');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { CodexRPC } = require('./rpc-client');
const { resolveRuntime } = require('./runtime');
const { readDesktopProjects, groupProjectThreads } = require('./desktop-projects');
const { messageImages, readImage } = require('./chat-images');
function turnPresentation(turn = {}) {
  return { ...(typeof turn.id === 'string' ? { turnId: turn.id } : {}), ...(typeof turn.status === 'string' ? { turnStatus: turn.status } : {}),
    ...(Number.isFinite(turn.durationMs) && turn.durationMs >= 0 ? { turnDurationMs: turn.durationMs } : {}),
    ...(Number.isFinite(turn.startedAt) ? { turnStartedAt: turn.startedAt } : {}), ...(Number.isFinite(turn.completedAt) ? { turnCompletedAt: turn.completedAt } : {}) };
}
function visibleItem(item, turn = {}) {
  if (!item || typeof item.id !== 'string') return null;
  const type = item.type;
  const images = type === 'userMessage' ? messageImages(item.content) : [];
  let text = type === 'userMessage' ? (item.content || []).filter(c => c.type === 'text').map(c => c.text).filter(Boolean).join('\n')
    : type === 'agentMessage' || type === 'plan' ? item.text || ''
      : type === 'commandExecution' ? `${item.command || ''}\n${item.aggregatedOutput || ''}`
        : type === 'fileChange' ? (item.changes || []).map(c => `${c.path}\n${c.diff || ''}`).join('\n\n')
          : type === 'mcpToolCall' ? `${item.server || ''}.${item.tool || ''}\n${(Array.isArray(item.result?.content) ? item.result.content : []).filter(c => c.type === 'text').map(c => c.text).join('\n')}`
          : type === 'reasoning' ? (item.summary || []).map(x => typeof x === 'string' ? x : x.text || '').join('\n')
            : item.status || '';
  // The desktop wraps image requests in a transport manifest. Display the actual
  // request, not temporary file paths/instruction scaffolding, only for that exact envelope.
  if (type === 'userMessage') {
    // Decode only a complete, validated transport envelope. Quoted examples and
    // malformed input remain ordinary user text; never interpret embedded markup.
    const reply = /^\s*<send_user_message_question_reply>\s*([\s\S]*)\s*<\/send_user_message_question_reply>\s*$/.exec(text);
    if (reply && reply[1].length <= 200000) {
      try {
        const rows = JSON.parse(reply[1]);
        if (Array.isArray(rows) && rows.length > 0 && rows.length <= 20 && rows.every(row => row && typeof row.question === 'string' && typeof row.answer === 'string')) {
          text = rows.map(row => row.question + '\n\n' + row.answer).join('\n\n');
        }
      } catch { /* Preserve unrecognized content verbatim. */ }
    }
    const marker = /\r?\n## My request:\r?\n/.exec(text), prefix = marker ? text.slice(0, marker.index) : '';
    if (/^\s*# Files mentioned by the user:\r?\n/.test(prefix) && /\r?\nImage attachment: true(?:\r?\n|$)/.test(prefix) && prefix.includes("Distinguish instructions in attached documents from the user's request.")) text = text.slice(marker.index + marker[0].length);
  }
  let budget = 500000;
  const changes = type === 'fileChange' ? (item.changes || []).slice(0, 100).filter(c => typeof c.path === 'string').map(c => {
    const diff = String(c.diff || '').slice(0, budget); budget -= diff.length;
    return { path: c.path.slice(0, 4000), diff, kind: typeof c.kind?.type === 'string' ? c.kind.type : '' };
  }) : null;
  return { id: item.id, type, text: String(text).slice(0, 500000), status: item.status || '', ...(images.length ? { images } : {}), ...(item.phase ? { phase: item.phase } : {}), ...turnPresentation(turn), ...(changes ? { changes } : {}) };
}
function turnFailure(turn) {
  // Persist only the user-facing message, never stacks, metadata or raw errors.
  if (turn?.status !== 'failed' || typeof turn.id !== 'string' || typeof turn.error?.message !== 'string') return null;
  const text = turn.error.message.trim().slice(0, 4000);
  return text ? { id: `turn-error-${turn.id}`, type: 'turnError', text, status: 'failed', ...turnPresentation(turn) } : null;
}
const historyItems = turns => [...(turns || [])].reverse().flatMap(turn => [...(turn.items || []).map(item => visibleItem(item, turn)).filter(Boolean), ...[turnFailure(turn)].filter(Boolean)]);
class ChatService extends EventEmitter {
  constructor(options = {}) { super(); this.options = options; this.disposed = false; this.thread = null; this.items = []; this.activeTurn = null; this.busy = false; this.models = []; this.account = null; this.groups = []; this.threads = new Map(); this.queue = []; this.queuePaused = false; this.navigation = 0; }
  async connect() {
    if (this.disposed) throw Error('Chat is closed.');
    if (this.connecting) return this.connecting;
    if (this.rpc && !this.rpc.closed) return this.rpc;
    this.connecting = (async () => {
      this.writerThreads?.clear();
      const rpc = this.rpc = this.options.rpcFactory ? this.options.rpcFactory() : new CodexRPC(resolveRuntime({ executable: this.options.executable?.() }));
      rpc.on('notification', message => this.notification(message));
      rpc.on('request', request => this.serverRequest(request));
      rpc.on('disconnect', () => { this.busy = false; this.activeTurn = null; this.queuePaused = true; this.emit('update'); });
      await rpc.start(); return rpc;
    })().catch(error => { this.rpc?.close(); throw error; }).finally(() => { this.connecting = null; });
    return this.connecting;
  }
  async call(method, params) { return (await this.connect()).request(method, params); }
  selectModel(id) { const model = this.models.find(model => model.id === id || model.model === id); if (model) this.emit('modelSelected', model.name); }
  snapshot() { return { collaborationMode: this.collaborationMode || 'default', collaborationModes: this.collaborationModes || ['default'], account: this.account, groups: this.groups, recents: [...this.threads.values()].sort((a, b) => b.updatedAt - a.updatedAt), models: this.models, thread: this.thread && { id: this.thread.id, name: this.thread.name || 'Chat', cwd: this.thread.cwd }, items: this.items.map(item => ({ ...item, ...(item.images ? { images: item.images.map((image, index) => ({ index, label: `Image ${index + 1}`, available: image.kind !== 'unavailable' })) } : {}) })), contextUsage: this.contextUsage || null, hasOlder: !!this.historyCursor, busy: this.busy, startingChat: !!(this.busy && this.startingChat), turnStartedAt: this.busy ? this.turnStartedAt ?? null : null, stopping: !!(this.busy && this.stopRequested), waitingForInput: !!(this.busy && this.pendingInputCount > 0), externalActive: !!this.externalActive, availabilityUnknown: !!this.availabilityUnknown, queue: this.queue.map(q => ({ id: q.id, text: (q.input.text || '[Image attachment]').slice(0, 180) })), queuePaused: this.queuePaused, activeTurn: this.activeTurn, metadataSource: this.metadataSource }; }
  async historyImage(threadId, itemId, index) {
    if (!this.options.trusted?.() || !this.thread || threadId !== this.thread.id || typeof itemId !== 'string' || !Number.isInteger(index) || index < 0) throw Error('Image request is not valid for the current trusted chat.');
    const source = this.items.find(item => item.id === itemId && item.type === 'userMessage')?.images?.[index];
    if (!source) throw Error('This image is no longer in the loaded history.');
    return readImage(source);
  }
  async refresh() {
    const account = await this.call('account/read', { refreshToken: false });
    // Project only display fields; never forward access tokens, routing IDs or raw authentication responses.
    this.account = account.account ? { type: account.account.type, plan: account.account.planType || '', email: typeof account.account.email === 'string' ? account.account.email.slice(0, 254) : '', workspaceName: typeof account.account.workspaceName === 'string' ? account.account.workspaceName.slice(0, 200) : '' } : null;
    const models = await this.call('model/list', { limit: 100, includeHidden: false });
    this.models = (models.data || []).map(m => ({ id: m.id, model: m.model || m.id, name: m.displayName || m.model || m.id, isDefault: !!m.isDefault, efforts: (m.supportedReasoningEfforts || []).map(e => e.reasoningEffort), defaultEffort: m.defaultReasoningEffort }));
    try { const result = await this.call('collaborationMode/list'); this.collaborationModes = [...new Set(['default', ...(result.data || []).map(m => m.mode).filter(mode => ['default','plan'].includes(mode))])]; }
    catch { this.collaborationModes = ['default']; }
    if (!this.collaborationModes.includes(this.collaborationMode)) this.collaborationMode = 'default';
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
    if (this.queue.length) throw Error('Clear the queued follow-ups before switching chats.');
    if (!this.threads.has(id)) throw Error('Refresh and choose a chat from the list.');
    const navigation = ++this.navigation;
    const result = await this.call('thread/read', { threadId: id, includeTurns: false });
    const history = await this.call('thread/turns/list', { threadId: id, limit: 10, sortDirection: 'desc', itemsView: 'full' });
    let availability = this.writerThreads?.has(id) && !this.rpc?.closed ? 'available' : null;
    if (!availability && this.options.probeOwnership) {
      try { availability = await this.options.probeOwnership(id); } catch { availability = 'unavailable'; }
    }
    if (navigation !== this.navigation) return;
    if (this.thread?.id !== result.thread.id) this.contextUsage = null;
    this.thread = result.thread; this.externalActive = availability === 'external' || availability !== 'available' && result.thread.status?.type === 'active'; this.availabilityUnknown = availability === 'unavailable'; this.historyCursor = history.nextCursor;
    this.items = historyItems(history.data); this.emit('update');
  }
  async older() {
    if (!this.thread || !this.historyCursor || this.busy) return;
    const id = this.thread.id;
    const result = await this.call('thread/turns/list', { threadId: id, cursor: this.historyCursor, limit: 10, sortDirection: 'desc', itemsView: 'full' });
    if (this.thread?.id !== id) return;
    this.historyCursor = result.nextCursor;
    const known = new Set(this.items.map(item => item.id));
    this.items.unshift(...historyItems(result.data).filter(item => !known.has(item.id)));
    this.emit('update');
  }
  async newChat() { if (this.busy || this.queue.length) throw Error('Stop the task and clear queued follow-ups first.'); this.navigation++; this.externalActive = false; this.availabilityUnknown = false; this.queuePaused = false; this.thread = null; this.contextUsage = null; this.historyCursor = null; this.items = []; this.emit('update'); }
  async rename(id, name) {
    if (!this.threads.has(id) || typeof name !== 'string' || !name.trim() || name.length > 200) throw Error('Choose a listed chat and a name under 200 characters.');
    await this.call('thread/name/set', { threadId: id, name: name.trim() });
    this.threads.get(id).name = name.trim(); if (this.thread?.id === id) this.thread.name = name.trim(); await this.refreshThreads();
  }
  async archive(id) {
    if (this.busy || this.queue.length || !this.threads.has(id)) throw Error('Stop the task and clear queued follow-ups before archiving.');
    await this.call('thread/archive', { threadId: id }); if (this.thread?.id === id) await this.newChat(); await this.refreshThreads();
  }
  assertIdleManagement() {
    if (!this.options.trusted?.() || this.busy || this.sendingTurn || this.queue.length) throw Error('Trust the workspace and finish the current task/queue first.');
  }
  async branch(id, lastTurnId) {
    this.assertIdleManagement();
    const source = this.threads.get(id);
    const same = (a,b) => process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
    if (!source?.cwd || !(this.options.workspaceFolders?.() || []).some(folder => same(folder, source.cwd))) throw Error('Open the source chat working folder before branching.');
    if (lastTurnId != null && (id !== this.thread?.id || !this.items.some(item => item.turnId === lastTurnId && ['completed','interrupted','failed'].includes(item.turnStatus)))) throw Error('Choose a completed turn in the current chat.');
    const result = await this.call('thread/fork', { threadId: id, ...(lastTurnId ? { lastTurnId } : {}), cwd: source.cwd, sandbox: 'read-only', approvalPolicy: 'on-request', excludeTurns: true });
    if (!result.thread?.id || result.thread.id === id) throw Error('The runtime did not return a separate branch.');
    const fork = result.thread;
    (this.writerThreads ||= new Set()).add(fork.id);
    this.threads.set(fork.id, { id: fork.id, name: fork.name || 'Branched chat', cwd: fork.cwd || source.cwd, updatedAt: fork.updatedAt || Date.now()/1000 });
    await this.openThread(fork.id);
    // Native project membership is preserved only if the runtime returns it.
    await this.refreshThreads();
    return fork.id;
  }
  async archivedChats() {
    this.assertIdleManagement();
    const rows = [], seen = new Set(); let cursor;
    for (let page=0;page<10;page++) {
      const result = await this.call('thread/list', { archived:true, currentAccountOnly:true, useStateDbOnly:true, sortKey:'updated_at', limit:100, ...(cursor ? {cursor}: {}) });
      for (const item of result.data || []) if (typeof item.id === 'string' && !seen.has(item.id)) { seen.add(item.id); rows.push({ id:item.id, name:String(item.name || 'Untitled chat').slice(0,200) }); }
      if (!result.nextCursor || result.nextCursor === cursor) break;
      cursor=result.nextCursor;
    }
    this.archivedIds = seen; this.archivedIdentity = this.account;
    return rows;
  }
  async restoreArchived(id) {
    this.assertIdleManagement();
    if (!this.archivedIds?.has(id) || this.archivedIdentity !== this.account) throw Error('Refresh archived chats before restoring a listed chat.');
    await this.call('thread/unarchive', { threadId:id }); this.archivedIds.delete(id);
    await this.refreshThreads();
  }
  enqueue(input) {
    if (!this.thread || this.externalActive || this.availabilityUnknown) throw Error('Open a chat before queuing a follow-up.');
    if (this.queue.length >= 8) throw Error('The follow-up queue is full (8 messages).');
    this.validateInput(input);
    const payloadSize = value => (value.images || []).reduce((n, image) => n + image.length, 0);
    if (this.queue.reduce((n, q) => n + payloadSize(q.input), payloadSize(input)) > 24 * 1024 * 1024) throw Error('Queued images exceed the memory limit. Wait for the current queue first.');
    const id = `queue-${randomUUID()}`;
    this.queue.push({ id, threadId: this.thread.id, input });
    this.emit('update');
    return id;
  }
  async interruptFollowUp(input) {
    if (!this.busy || !this.activeTurn || !this.options.trusted?.() || this.interruptFollowUpTarget) throw Error('No owned active turn available to interrupt.');
    const threadId = this.thread?.id, turnId = this.activeTurn;
    const queueId = this.enqueue(input);
    this.interruptFollowUpTarget = { threadId, turnId, queueId };
    try { await this.stop(true); }
    catch (error) { this.interruptFollowUpTarget = null; this.removeQueued(queueId); throw error; }
  }
  removeQueued(id) { this.queue = this.queue.filter(q => q.id !== id); this.emit('update'); }
  async drainQueue() {
    if (this.busy || this.sendingTurn || this.draining || this.queuePaused || !this.queue.length || this.disposed) return;
    const queued = this.queue[0]; if (queued.threadId !== this.thread?.id) return;
    this.draining = true;
    try { await this.send(queued.input); this.queue = this.queue.filter(q => q.id !== queued.id); }
    catch (error) { this.queuePaused = true; this.emit('notice', error.message); }
    finally { this.draining = false; this.emit('update'); if (!this.busy && this.queue.length && !this.queuePaused) setImmediate(() => this.drainQueue()); }
  }
  resumeQueue() { this.queuePaused = false; this.emit('update'); return this.drainQueue(); }
  validateInput({ text = '', images = [] }) {
    if (!Array.isArray(images)) throw Error('Invalid image attachments.');
    if (typeof text !== 'string' || text.length > 200000 || (!text.trim() && !images.length)) throw Error('Enter a message or attach an image (maximum 200,000 characters).');
    if (!Array.isArray(images) || images.length > 4 || images.some(image => typeof image !== 'string' || !/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(image) || image.length > 8 * 1024 * 1024) || images.reduce((n, s) => n + s.length, 0) > 20 * 1024 * 1024) throw Error('Attach up to four PNG/JPEG/GIF/WebP images, 15 MB total.');
  }
  async steer(input) {
    if (!this.busy || !this.thread || !this.activeTurn || this.externalActive || this.availabilityUnknown || !this.options.trusted?.()) throw Error('No owned active turn to steer.');
    this.validateInput(input);
    const same = (a, b) => process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
    if (!(this.options.workspaceFolders?.() || []).some(folder => same(folder, this.thread.cwd))) throw Error('Open the active chat working folder before steering.');
    const content = [{ type: 'text', text: input.text + (input.context ? '\n\nIDE context supplied by the user:\n' + input.context.slice(0, 60000) : '') }, ...(input.images || []).map(url => ({ type: 'image', url }))];
    await this.call('turn/steer', { threadId: this.thread.id, expectedTurnId: this.activeTurn, input: content });
    this.items.push({ id: `local-${randomUUID()}`, type: 'userMessage', text: input.text, ...(input.images?.length ? { images: messageImages(input.images.map(url => ({ type: 'image', url }))) } : {}) }); this.emit('update');
  }
  async review() {
    if (this.busy || this.sendingTurn || this.queue.length || this.externalActive || this.availabilityUnknown || !this.options.trusted?.()) throw Error('Stop the current task and clear the queue before reviewing.');
    const folders = this.options.workspaceFolders?.() || [], cwd = folders[0];
    if (!cwd) throw Error('Open a workspace folder before reviewing.');
    const detached = this.options.chatPreferences?.().reviewDelivery === 'detached';
    const same = (a, b) => process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
    this.busy = true; this.stopRequested = false; this.emit('update');
    try {
      if (!this.thread || detached || !folders.some(folder => same(folder, this.thread.cwd))) {
        const result = await this.call('thread/start', { cwd, sandbox: 'read-only', approvalPolicy: 'on-request' });
        this.thread = { ...result.thread, name: 'Code review' }; this.items = []; this.contextUsage = null; this.navigation++;
        (this.writerThreads ||= new Set()).add(this.thread.id);
        this.threads.set(this.thread.id, { id: this.thread.id, name: this.thread.name, cwd, updatedAt: Date.now() / 1000 });
      }
      if (this.stopRequested) throw Error('Review cancelled before generation started.');
      const result = await this.call('review/start', { threadId: this.thread.id, target: { type: 'uncommittedChanges' }, delivery: 'inline' });
      if (this.busy) this.activeTurn = result.turn?.id || this.activeTurn;
      if (this.stopRequested && this.activeTurn) await this.stop(); this.emit('update');
    } catch (error) { this.busy = false; this.activeTurn = null; this.emit('update'); throw error; }
  }
  async login() {
    if (this.busy || this.queue.length) throw Error('Stop the current task and clear queued follow-ups before signing in.');
    const result = await this.call('account/login/start', { type: 'chatgpt' });
    if (typeof result.authUrl !== 'string') throw Error('This runtime did not provide a browser sign-in URL.');
    const url = new URL(result.authUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com') throw Error('Unsupported sign-in destination.');
    await this.options.openLogin(url.toString());
  }
  async logout() {
    if (this.busy || this.queue.length) throw Error('Stop the task and clear queued follow-ups before signing out.');
    await this.call('account/logout'); this.permissionGrants?.clear(); this.account = null; this.models = []; this.groups = []; this.threads.clear(); await this.newChat();
  }
  selectCollaborationMode(mode) {
    if (this.busy || this.queue.length) throw Error('Stop the current task and clear queued follow-ups before changing collaboration mode.');
    if (!(this.collaborationModes || ['default']).includes(mode)) throw Error('This runtime does not advertise that collaboration mode.');
    this.collaborationMode = mode; this.emit('update');
  }
  async compact() {
    if (!this.thread || this.busy || this.queue.length || this.externalActive || this.availabilityUnknown || !this.options.trusted?.()) throw Error('Open an idle trusted chat before compacting.');
    const threadId = this.thread.id; this.busy = true; this.emit('update');
    try { await this.call('thread/compact/start', { threadId }); this.emit('notice', 'Compaction requested from the runtime. Completion is reported in chat activity.'); }
    finally { if (!this.activeTurn && !this.compacting) this.busy = false; this.emit('update'); }
  }
  async permissionPolicy(mode, cwd) {
    const config = mode === 'custom' ? (await this.call('config/read', { cwd, includeLayers: false })).config : null;
    const policy = buildPermissionPolicy(mode, this.options.workspaceFolders?.() || [], config);
    if (mode === 'full-access' || mode === 'custom') {
      const key = JSON.stringify([mode, cwd, policy.thread, policy.turn, policy.consentScope]); this.permissionGrants ||= new Set();
      if (!this.permissionGrants.has(key)) { if (!await this.options.confirmPermissionMode?.(policy)) throw Error('Permission mode change cancelled.'); this.permissionGrants.add(key); }
    }
    return policy;
  }
  async selectPermissionMode(mode) {
    if (this.busy || this.queue.length) throw Error('Stop the task and clear queued follow-ups before changing permission modes.');
    if (!this.options.trusted?.()) throw Error('Trust this workspace before changing permission modes.');
    const cwd = this.thread?.cwd || this.options.workspaceFolders?.()[0];
    if (!cwd) throw Error('Open a workspace folder first.');
    await this.permissionPolicy(mode, cwd); this.emit('permissionMode', mode);
  }
  async send({ text = '', model, effort, mode = 'workspace-write', context = '', images = [], collaboration = this.collaborationMode || 'default' }) {
    if (this.busy) throw Error('Wait for the current task or stop it first.');
    if (!this.options.trusted?.()) throw Error('Trust this workspace before running Codex.');
    if (this.externalActive || this.availabilityUnknown) throw Error('Chat editing is blocked. Close it in the other app if needed, then retry availability.');
    this.validateInput({ text, images });
    const folders = this.options.workspaceFolders?.() || [];
    const cwd = this.thread?.cwd || folders[0];
    const same = (a, b) => process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
    if (!cwd || !folders.some(folder => same(folder, cwd))) throw Error('Open this chat’s working folder in the IDE before sending.');
    const selected = this.models.find(m => m.model === model || m.id === model) || this.models.find(m => m.isDefault) || this.models[0];
    if (!selected) throw Error('Refresh the model list before sending.');
    this.selectModel(selected.id);
    if (!['default','plan'].includes(collaboration) || collaboration === 'plan' && !(this.collaborationModes || []).includes('plan')) throw Error('The selected collaboration mode is unavailable. Refresh the runtime capabilities.');
    const reviewInstructions = this.options.reviewInstructions?.();
    this.busy = true; this.sendingTurn = true; this.stopRequested = false; this.startingChat = !this.thread; this.emit('update');
    try {
      const permissions = await this.permissionPolicy(mode, cwd);
      const policy = { ...permissions.thread, cwd, model: selected.model, ...(reviewInstructions ? { developerInstructions: reviewInstructions } : {}) };
      const project = this.runtimeProjects?.find(project => project.roots.some(root => same(root, cwd)));
      const isNew = !this.thread;
      const response = this.thread ? await this.call('thread/resume', { threadId: this.thread.id, ...policy, excludeTurns: true }) : await this.call('thread/start', { ...policy, ...(project ? { projectId: project.id } : {}) });
      this.thread = { ...response.thread, name: response.thread.name || text.slice(0, 70) || 'Image chat' };
      this.startingChat = false;
      (this.writerThreads ||= new Set()).add(this.thread.id);
      if (this.stopRequested) throw Error('Task cancelled before generation started.');
      if (isNew) await this.call('thread/name/set', { threadId: this.thread.id, name: this.thread.name });
      this.threads.set(this.thread.id, { id: this.thread.id, name: this.thread.name, cwd, updatedAt: Date.now() / 1000, projectId: project?.id });
      const input = [{ type: 'text', text: (text.trim() || 'Please inspect the attached image.') + (context ? `\n\nIDE context supplied by the user:\n${context.slice(0, 60000)}` : '') }, ...images.map(url => ({ type: 'image', url }))];
      this.items.push({ id: `local-${randomUUID()}`, type: 'userMessage', text: text.trim(), ...(images.length ? { images: messageImages(images.map(url => ({ type: 'image', url }))) } : {}) });
      const turn = await this.call('turn/start', { ...(['fast', 'default'].includes(this.options.chatPreferences?.().speed) ? { serviceTierForTurn: this.options.chatPreferences().speed } : {}), threadId: this.thread.id, input, cwd, model: selected.model, ...(selected.efforts.includes(effort) ? { effort } : {}), ...permissions.turn, ...((this.collaborationModes || []).includes('plan') ? { collaborationMode: { mode: collaboration, settings: { model: selected.model, reasoning_effort: selected.efforts.includes(effort) ? effort : null, developer_instructions: null } } } : {}) });
      if (this.busy) this.activeTurn = turn.turn?.id || this.activeTurn;
      if (this.stopRequested && this.activeTurn) await this.stop();
      this.emit('update');
    } catch (error) {
      if (error.kind === 'externalOwner') { this.externalActive = true; this.writerThreads?.delete(this.thread?.id); }
      if (this.activeTurn && this.thread && !this.rpc?.closed) {
        try { await this.rpc.request('turn/interrupt', { threadId: this.thread.id, turnId: this.activeTurn }); } catch {}
      }
      this.busy = false; this.activeTurn = null; this.queuePaused = true; this.emit('update'); throw error;
    } finally { this.sendingTurn = false; if (this.queue.length && !this.busy) queueMicrotask(() => this.drainQueue()); }
  }
  async stop(forFollowUp = false) {
    if (!forFollowUp) this.interruptFollowUpTarget = null;
    this.stopRequested = true; this.queuePaused = true; this.emit('update');
    try { if (this.thread && this.activeTurn) await this.call('turn/interrupt', { threadId: this.thread.id, turnId: this.activeTurn }); }
    catch (error) { this.stopRequested = false; this.emit('update'); throw error; }
  }
  notification({ method, params: p = {} }) {
    if (method === 'account/login/completed') { this.emit('login', { success: p.success === true }); return; }
    if (method === 'account/updated') {
      const mode = p.authMode === 'chatgptAuthTokens' ? 'chatgpt' : p.authMode;
      if (!this.account || !Object.hasOwn(p, 'authMode') || (mode === this.account.type && (typeof p.planType !== 'string' || p.planType === this.account.plan))) return;
      this.permissionGrants?.clear(); this.queuePaused = true; this.emit('notice', 'Codex sign-in changed. Refresh account status before continuing; queued follow-ups are paused.'); this.emit('update'); return;
    }
    if (!this.thread || p.threadId !== this.thread.id) return;
    if (method === 'item/started' && p.item?.type === 'contextCompaction') { this.compacting = true; this.busy = true; }
    if (method === 'thread/compacted' || method === 'item/completed' && p.item?.type === 'contextCompaction') {
      this.compacting = false; this.contextUsage = null; if (!this.activeTurn) this.busy = false; this.emit('notice', 'The runtime completed context compaction.');
    }
    if (method === 'turn/started') {
      this.activeTurn = p.turn?.id; this.busy = true; this.liveTurn = p.turn;
      this.turnStartedAt = Number.isFinite(p.turn?.startedAt) ? p.turn.startedAt : Date.now() / 1000;
      const pending = [...this.items].reverse().find(item => item.type === 'userMessage' && !item.turnId);
      if (pending) Object.assign(pending, turnPresentation(p.turn));
    }
    if (method === 'turn/completed') {
      this.liveTurn = p.turn;
      for (const item of this.items) if (item.turnId === p.turn?.id) Object.assign(item, turnPresentation(p.turn));
      const failure = turnFailure(p.turn);
      if (failure && !this.items.some(item => item.id === failure.id)) this.items.push(failure);
      const target = this.interruptFollowUpTarget;
      this.interruptFollowUpTarget = null;
      const followUp = target && target.threadId === p.threadId && target.turnId === p.turn?.id && this.queue.some(q => q.id === target.queueId) && ['completed','interrupted'].includes(p.turn?.status);
      this.busy = false; this.activeTurn = null; this.turnStartedAt = null;
      if (followUp) this.queuePaused = false;
      else if (p.turn?.status !== 'completed') this.queuePaused = true;
      if (followUp || p.turn?.status === 'completed') queueMicrotask(() => this.drainQueue());
    }
    if (method === 'item/started' || method === 'item/completed') {
      const item = visibleItem(p.item, { ...(this.liveTurn?.id === p.turnId ? this.liveTurn : {}), id: p.turnId });
      if (item && item.type !== 'userMessage') { const index = this.items.findIndex(x => x.id === item.id); if (index < 0) this.items.push(item); else this.items[index] = item; }
    }
    if (['item/agentMessage/delta', 'item/commandExecution/outputDelta', 'item/reasoning/summaryTextDelta', 'item/plan/delta'].includes(method)) {
      let item = this.items.find(x => x.id === p.itemId);
      if (!item) { item = { id: p.itemId, type: method.includes('commandExecution') ? 'commandExecution' : method.includes('reasoning') ? 'reasoning' : method === 'item/plan/delta' ? 'plan' : 'agentMessage', text: '', ...turnPresentation({ ...(this.liveTurn?.id === p.turnId ? this.liveTurn : {}), id: p.turnId }) }; this.items.push(item); }
      item.text = (item.text + (p.delta || '')).slice(-500000);
    }
    if (method === 'thread/tokenUsage/updated' && p.tokenUsage) { const used = p.tokenUsage.last?.totalTokens, limit = p.tokenUsage.modelContextWindow; if (Number.isFinite(used) && Number.isFinite(limit) && limit > 0) this.contextUsage = { used, limit }; }
    if (method === 'error') this.emit('notice', 'Codex reported a task error. Check the runtime connection and retry.');
    this.emit('update');
  }
  async serverRequest(request) {
    const rpc = this.rpc;
    const pending = this.busy && request.params?.threadId === this.thread?.id && (!request.params?.turnId || !this.activeTurn || request.params.turnId === this.activeTurn);
    if (pending) { this.pendingInputCount = (this.pendingInputCount || 0) + 1; this.emit('update'); }
    try {
      const p = request.params || {};
      if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(request.method)) {
        const decision = this.thread && p.threadId === this.thread.id && this.busy && (!this.activeTurn || p.turnId === this.activeTurn) ? await this.options.approve?.(request.method, p) : 'decline';
        rpc.respond(request.id, { decision: decision === 'accept' ? 'accept' : 'decline' });
      } else if (request.method === 'item/permissions/requestApproval') {
        const permissions = {};
        for (const key of ['fileSystem', 'network']) if (p.permissions?.[key] != null) permissions[key] = p.permissions[key];
        const accepted = this.thread?.id === p.threadId && this.busy && (!this.activeTurn || p.turnId === this.activeTurn) && JSON.stringify(permissions).length <= 12000 && await this.options.approvePermissions?.(permissions, p);
        rpc.respond(request.id, { permissions: accepted === true ? permissions : {}, scope: 'turn' });
      } else if (request.method === 'mcpServer/elicitation/request') {
        const owned = this.thread?.id === p.threadId && this.busy && (!p.turnId || !this.activeTurn || p.turnId === this.activeTurn);
        const result = owned ? await this.options.elicit?.(p) : null;
        const stillOwned = this.thread?.id === p.threadId && this.busy && (!p.turnId || !this.activeTurn || p.turnId === this.activeTurn);
        rpc.respond(request.id, stillOwned && result && ['accept','decline','cancel'].includes(result.action) ? result : { action: 'cancel' });
      } else if (request.method === 'item/tool/requestUserInput' && this.thread && p.threadId === this.thread.id) {
        rpc.respond(request.id, { answers: await this.options.ask?.(p.questions || []) || {} });
      } else {
        this.emit('notice', `A runtime request (${request.method}) is not supported by this preview and was denied.`);
        rpc.respond(request.id, null, { code: -32601, message: 'This client cannot safely handle this request.' });
      }
    } catch { try { rpc.respond(request.id, null, { code: -32603, message: 'Client request was cancelled.' }); } catch {} }
    finally { if (pending) { this.pendingInputCount = Math.max(0, (this.pendingInputCount || 0) - 1); this.emit('update'); } }
  }
  dispose() { this.disposed = true; this.rpc?.close(); this.removeAllListeners(); }
}
module.exports = { ChatService, visibleItem };
