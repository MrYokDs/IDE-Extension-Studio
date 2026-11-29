'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { CodexRPC } = require('../rpc-client');
const { ChatService, visibleItem } = require('../chat-service');
const { groupProjectThreads } = require('../desktop-projects');
const { resolveRuntime } = require('../runtime');
test('desktop membership joins both chats across different cwd without widening workspace scope', () => {
  const threads = [{ id: 'a', cwd: 'F:/main', name: 'A' }, { id: 'b', cwd: 'F:/old', name: 'B' }, { id: 'c', cwd: 'F:/other', name: 'C' }];
  const meta = { projects: [{ id: 'p', name: 'Named project', roots: ['F:/main'] }], assignments: new Map([['a', 'p'], ['b', 'p']]) };
  const groups = groupProjectThreads(threads, meta, ['F:/main']);
  assert.equal(groups.length, 1); assert.equal(groups[0].name, 'Named project'); assert.equal(groups[0].threads.length, 2);
});
test('independent runtime resolver never requires the official extension and rejects relative configuration', () => {
  assert.throws(() => resolveRuntime({ executable: './codex.exe' }), /absolute/);
  const absolute = require('node:path').resolve('runtime-test.exe');
  assert.equal(resolveRuntime({ executable: absolute, exists: x => x === absolute }), absolute);
  assert.throws(() => resolveRuntime({ searchPath: '', exists: () => false, platform: 'win32' }), /runtime not found/);
});
test('RPC handles split UTF-8, server requests and rejects outstanding calls on disconnect', async () => {
  const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => {}; const written = [];
  child.stdin = { writable: true, end() {}, write(line) {
    const m = JSON.parse(line); written.push(m);
    if (m.method === 'initialize') queueMicrotask(() => child.stdout.emit('data', Buffer.from(JSON.stringify({ id: m.id, result: {} }) + '\n')));
  } };
  const rpc = new CodexRPC('fake', { spawn: () => child }); await rpc.start();
  const p = rpc.request('thread/read'); const id = written.at(-1).id;
  const bytes = Buffer.from(JSON.stringify({ id, result: { text: 'ภาษาไทย' } }) + '\n');
  for (const byte of bytes) child.stdout.emit('data', Buffer.from([byte]));
  assert.deepEqual(await p, { text: 'ภาษาไทย' });
  child.stdout.emit('data', Buffer.from('{"id":900,"method":"unsupported","params":{}}\n'));
  assert.equal(written.at(-1).error.code, -32601);
  const waiting = rpc.request('thread/read'); rpc.close(); await assert.rejects(waiting, /closed/); assert.equal(rpc.pending.size, 0);
});
function harness(overrides = {}) {
  const calls = [], responses = []; const rpc = new EventEmitter(); rpc.start = async () => rpc; rpc.close = () => { rpc.closed = true; }; rpc.respond = (...args) => responses.push(args);
  rpc.request = async (method, params) => {
    calls.push({ method, params });
    if (method === 'account/read') return { account: { type: 'chatgpt', planType: 'edu', secret: 'never-forward' } };
    if (method === 'model/list') return { data: [{ id: 'm', model: 'model', displayName: 'Model', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'low' }] }] };
    if (method === 'thread/list') return { data: [{ id: 'chat', name: 'My chat', cwd: 'F:/project' }], nextCursor: null };
    if (method === 'thread/read' || method === 'thread/resume' || method === 'thread/start') return { thread: { id: 'chat', name: 'My chat', cwd: 'F:/project' } };
    if (method === 'thread/turns/list') return { data: [{ items: [{ id: 'old', type: 'agentMessage', text: 'Earlier response' }] }], nextCursor: null };
    if (method === 'turn/start') return { turn: { id: 'turn' } };
    return {};
  };
  const service = new ChatService({ rpcFactory: () => rpc, trusted: () => true, workspaceFolders: () => ['F:/project'], readMetadata: () => ({ projects: [], assignments: new Map() }), ...overrides });
  return { service, rpc, calls, responses };
}
test('chat refresh and paged history do not start inference or expose authentication data', async () => {
  const { service, calls } = harness();
  await service.refresh(); await service.openThread('chat');
  assert.equal(service.items[0].text, 'Earlier response');
  assert.ok(calls.every(c => !['turn/start', 'thread/start', 'thread/resume'].includes(c.method)));
  assert.ok(!JSON.stringify(service.snapshot()).includes('never-forward'));
  assert.equal(calls.find(c => c.method === 'thread/read').params.includeTurns, false);
  await assert.rejects(service.openThread('unlisted'), /choose a chat/); service.dispose();
});
test('sending preserves workspace sandbox, streams only the active thread and can interrupt', async () => {
  const { service, calls, rpc } = harness({ reviewInstructions: () => 'Capture immutable before snapshots before edits, then publish the review batch.' }); await service.refresh();
  await service.send({ text: 'Fix this', model: 'model', effort: 'low' });
  const turn = calls.find(c => c.method === 'turn/start');
  assert.deepEqual(turn.params.sandboxPolicy, { type: 'workspaceWrite', writableRoots: ['F:/project'], networkAccess: false });
  assert.equal(turn.params.approvalPolicy, 'on-request'); assert.equal(turn.params.approvalsReviewer, 'user');
  assert.match(calls.find(c => c.method === 'thread/start').params.developerInstructions, /before snapshots before edits/);
  rpc.emit('notification', { method: 'item/agentMessage/delta', params: { threadId: 'other', itemId: 'foreign', delta: 'secret' } });
  rpc.emit('notification', { method: 'item/agentMessage/delta', params: { threadId: 'chat', itemId: 'a', delta: 'Hello' } });
  assert.ok(!service.items.some(i => i.id === 'foreign')); assert.equal(service.items.at(-1).text, 'Hello');
  await service.stop(); assert.equal(calls.at(-1).method, 'turn/interrupt');
  rpc.emit('notification', { method: 'turn/completed', params: { threadId: 'chat' } }); assert.equal(service.busy, false); service.dispose();
});
test('untrusted workspace cannot infer and foreign or unknown approval requests are denied', async () => {
  const { service, calls, responses } = harness({ trusted: () => false, approve: async () => 'accept' });
  await service.refresh(); await assert.rejects(service.send({ text: 'do it' }), /Trust/);
  assert.ok(!calls.some(c => c.method === 'turn/start'));
  await service.serverRequest({ id: 1, method: 'item/fileChange/requestApproval', params: { threadId: 'foreign' } });
  assert.equal(responses[0][1].decision, 'decline');
  await service.serverRequest({ id: 2, method: 'item/permissions/requestApproval', params: {} });
  assert.equal(responses[1][2].code, -32601); service.dispose();
});
test('history item projection excludes private raw tool payloads', () => {
  assert.deepEqual(visibleItem({ id: 'x', type: 'agentMessage', text: '<script>data</script>', internalToken: 'private' }), { id: 'x', type: 'agentMessage', text: '<script>data</script>', status: '' });
});
test('native project IDs are joined through local-host desktop aliases and new chats target that project', async () => {
  const { service, rpc, calls } = harness({ readMetadata: () => ({ projects: [{ id: 'legacy', name: 'Project', roots: ['F:/project'] }], assignments: new Map([['chat', 'legacy']]), runtimeIds: new Map([['legacy', 'native']]), source: 'desktop-local-metadata' }) });
  const request = rpc.request;
  rpc.request = async (method, params) => method === 'project/list' ? { data: [{ id: 'native', name: 'Native project', roots: [{ path: 'F:/project' }], metadata: {} }] } : request(method, params);
  await service.refresh();
  assert.equal(service.groups.length, 1); assert.equal(service.groups[0].id, 'native'); assert.equal(service.groups[0].threads.length, 1);
  await service.send({ text: 'Hello', model: 'model' });
  assert.equal(calls.find(c => c.method === 'thread/start').params.projectId, 'native'); service.dispose();
});
