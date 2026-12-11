'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Settings } = require('../settings');
const { JSDOM } = require('jsdom');
function harness(folder) {
 const calls = [], state = new Map();
 const config = { config: { service_tier: 'fast', memories: { generate_memories: true, use_memories: true } }, layers: [{ name: { type: 'user', file: path.join(folder, 'config.toml') }, version: 'v1' }] };
 const service = { account: { email: 'test@example.invalid' }, call: async (method, params) => { calls.push({ method, params }); if (method === 'config/read') return config; if (method === 'mcpServerStatus/list') return { data: [{ name: '<unsafe>', authStatus: 'oAuth', tools: { a: {} }, secrets: 'never-render' }] }; return {}; } };
 const vscode = { workspace: {}, commands: { executeCommand: async () => {} }, window: { showWarningMessage: async () => undefined } };
 const controller = new Settings(vscode, { globalState: { get: (k, fallback) => state.get(k) ?? fallback, update: async (k, v) => state.set(k, v) } }, service);
 return { controller, calls, config };
}
test('client preferences persist independently while shared runtime edits use a bounded whitelist and expected version', async () => {
 const h = harness(path.resolve('fake-home')); await h.controller.savePreference('sendShortcut', 'ctrl-enter'); assert.equal(h.controller.preferences().sendShortcut, 'ctrl-enter');
 for (const mode of ['enter','cmdIfMultiline','cmdAlways']) { await h.controller.savePreference('sendShortcut', mode); assert.equal(h.controller.preferences().sendShortcut, mode); }
 await assert.rejects(h.controller.savePreference('arbitraryKey', 'x'));
 await h.controller.writeConfig('memories.generate_memories', false); const write = h.calls.find(x => x.method === 'config/batchWrite');
 assert.equal(write.params.expectedVersion, 'v1'); assert.deepEqual(write.params.edits.map(x => x.keyPath), ['memories.generate_memories', 'memories.use_memories', 'features.memories']);
 await assert.rejects(h.controller.writeConfig('approval_policy', 'never')); assert.ok(!h.calls.some(x => x.method === 'turn/start'));
});
test('personalization reads only the runtime-selected AGENTS file, backs up saves and rejects external modifications', async () => {
 const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-settings-')); const h = harness(folder);
 try {
  await fs.writeFile(path.join(folder, 'AGENTS.md'), 'Original'); const first = await h.controller.readInstructions(); assert.equal(first.text, 'Original');
  const version = await h.controller.saveInstructions('Changed', first.version); assert.equal(await fs.readFile(path.join(folder, 'AGENTS.md'), 'utf8'), 'Changed');
  assert.ok((await fs.readdir(folder)).some(x => x.startsWith('AGENTS.md.backup-')));
  await fs.writeFile(path.join(folder, 'AGENTS.md'), 'Other editor'); await assert.rejects(h.controller.saveInstructions('Overwrite', version), /changed elsewhere/);
  assert.equal(await fs.readFile(path.join(folder, 'AGENTS.md'), 'utf8'), 'Other editor');
 } finally { await fs.rm(folder, { recursive: true, force: true }); }
});
test('management pages project display fields and memory deletion requires native confirmation', async () => {
 const h = harness(path.resolve('fake-home')); const data = await h.controller.data('mcp'); assert.equal(data.rows[0].name, '<unsafe>'); assert.equal(JSON.stringify(data).includes('never-render'), false);
 await h.controller.handle({ type: 'action', action: 'memoryReset' }); assert.ok(!h.calls.some(x => x.method === 'memory/reset'));
});
function domHarness() {
 const source = require('node:fs'); const dom = new JSDOM(source.readFileSync(path.join(__dirname, '../media/settings.html'), 'utf8'), { runScripts: 'outside-only' }); const messages = [];
 dom.window.acquireVsCodeApi = () => ({ postMessage: m => messages.push(m) }); dom.window.eval(source.readFileSync(path.join(__dirname, '../media/settings.js'), 'utf8'));
 return { dom, messages, render: (section, data) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'settings', section, data } })) };
}
test('settings navigation and real controls dispatch typed actions without evaluating instruction or account HTML', () => {
 const h = domHarness(); try {
  assert.equal(h.dom.window.document.querySelectorAll('nav button').length, 9); h.render('general', { preferences: { sendShortcut: 'enter' } });
  const shortcut = h.dom.window.document.querySelector('[aria-label="Send shortcut"]'); shortcut.value = 'ctrl-enter'; shortcut.dispatchEvent(new h.dom.window.Event('change')); assert.equal(h.messages.at(-1).key, 'sendShortcut');
  h.render('personalization', { preferences: {}, instructions: { text: '<script>secret()</script>', version: 'v1' }, memories: { enabled: true } });
  assert.equal(h.dom.window.document.getElementById('instructions').value, '<script>secret()</script>'); assert.equal(h.dom.window.document.querySelectorAll('#content script').length, 0);
  h.dom.window.document.querySelector('[aria-label="Enable Codex memories"]').click(); assert.equal(h.messages.at(-1).key, 'memories.generate_memories'); assert.equal(h.messages.at(-1).value, false);
 } finally { h.dom.window.close(); }
});
