'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { imageAttachment } = require('../chat-view');
function harness(saved = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '../media/chat.html'), 'utf8'), { runScripts: 'outside-only', url: 'https://local-extension.invalid/' });
  const { window } = dom, posted = []; let persisted;
  window.acquireVsCodeApi = () => ({ getState: () => saved, setState: state => { persisted = state; }, postMessage: message => posted.push(message) });
  window.eval(fs.readFileSync(path.join(__dirname, '../media/chat.js'), 'utf8'));
  const state = { account: { type: 'chatgpt', plan: 'edu' }, models: [{ id: 'a', model: 'a', name: 'Model A', isDefault: true, efforts: ['low', 'high'], defaultEffort: 'low' }], groups: [{ id: 'p', name: 'Project', threads: [{ id: 'one', name: 'First chat', updatedAt: 1 }] }], recents: [{ id: 'one', name: 'First chat', updatedAt: 1 }, { id: 'two', name: 'Second chat', updatedAt: 2 }], thread: null, items: [], busy: false, queue: [] };
  const dispatch = data => window.dispatchEvent(new window.MessageEvent('message', { data }));
  return { window, posted, state, dispatch, persisted: () => persisted, $: id => window.document.getElementById(id), render: patch => { Object.assign(state, patch); dispatch({ type: 'state', state: structuredClone(state) }); }, close: () => window.close() };
}
test('consecutive tools are summarized between narration and preserve expansion during updates', () => {
  const h = harness(); try {
    const items = [
      { id: 'u', type: 'userMessage', text: 'Task', turnId: 't' },
      { id: 'c1', type: 'agentMessage', phase: 'commentary', text: 'Checking', turnId: 't' },
      { id: 'cmd', type: 'commandExecution', text: 'test', status: 'completed', turnId: 't' },
      { id: 'think', type: 'reasoning', text: 'Reasoning', turnId: 't' },
      { id: 'c2', type: 'agentMessage', phase: 'commentary', text: 'Editing', turnId: 't' },
      { id: 'file', type: 'fileChange', text: 'diff', turnId: 't' },
      { id: 'a', type: 'agentMessage', phase: 'final_answer', text: 'Done', turnId: 't' }
    ];
    h.render({ thread: { id: 'one' }, items });
    const runs = h.window.document.querySelectorAll('.tool-run');
    assert.equal(runs.length, 2);
    assert.equal(runs[0].querySelector('summary').textContent, 'Ran commands');
    assert.equal(runs[0].querySelectorAll('.tool-row').length, 2);
    assert.equal(runs[1].querySelector('summary').textContent, 'Edited files');
    runs[0].open = true; h.render({ items: [...items] });
    assert.equal(h.window.document.querySelector('.tool-run'), runs[0]);
    assert.equal(runs[0].open, true);
    assert.equal(h.window.document.querySelector('.activity > .commentary').textContent.includes('Checking'), true);
  } finally { h.close(); }
});
test('pending prompt appears immediately, confirms once, and failed sends preserve newer drafts', () => {
 const h=harness(); try {
  h.render({thread:{id:'one'},items:[{id:'old',type:'userMessage',text:'Repeat'}]});
  h.$('input').value='Repeat'; h.$('send').click();
  assert.equal(h.window.document.querySelectorAll('.pending-send').length,1);
  h.render({busy:true}); assert.equal(h.window.document.querySelectorAll('.pending-send').length,1);
  h.render({items:[{id:'old',type:'userMessage',text:'Repeat'},{id:'new',type:'userMessage',text:'Repeat'}]});
  assert.equal(h.window.document.querySelectorAll('.pending-send').length,0);
  h.dispatch({type:'sent'}); h.render({busy:false});
  h.$('input').value='Fails'; h.$('send').click(); h.$('input').value='New draft';
  h.dispatch({type:'error',message:'Unavailable'});
  assert.equal(h.window.document.querySelector('.pending-send'),null);
  assert.equal(h.$('input').value,'New draft');
 }finally{h.close();}
});
test('native new-chat admission label and follow-up placeholder reflect current state', () => {
 const h=harness();try{
  h.render({thread:{id:'one'},busy:true,startingChat:true});
  assert.equal(h.$('turn-progress-label').textContent,'Starting chat');
  h.render({startingChat:false});assert.equal(h.$('turn-progress-label').textContent,'Working');
  h.render({busy:false,items:[{id:'a',type:'agentMessage',text:'Done'}]});
  assert.equal(h.$('input').placeholder,'Ask for follow-up changes');
  h.render({thread:null,items:[]});assert.equal(h.$('input').placeholder,'Do anything');
 }finally{h.close();}
});
test('streaming updates preserve unchanged paragraph/code blocks and stop animation on completion', () => {
 const h=harness();try{
  const user={id:'u',type:'userMessage',text:'Question',turnId:'t'};
  const answer={id:'a',type:'agentMessage',phase:'final_answer',turnId:'t',text:'First paragraph.\n\n```js\nconst a = 1;\n```\n\nGrowing'};
  h.render({thread:{id:'one'},activeTurn:'t',busy:true,items:[user,answer]});
  const row=h.window.document.querySelector('.agentMessage'),first=row.querySelector('p'),code=row.querySelector('pre');
  const tail=row.querySelector('p:last-child'),streamText=tail.firstChild;
  assert.equal(h.$('turn-progress').hidden,true,'waiting indicator yields to streamed content');
  h.render({items:[user,{...answer,text:answer.text+' answer'}]});
  assert.equal(row.querySelector('p'),first);assert.equal(row.querySelector('pre'),code);
  assert.equal(row.querySelector('p:last-child').firstChild,streamText);
  assert.equal(streamText.data,'Growing answer');
  assert.equal(row.classList.contains('streaming-answer'),true);
  h.render({busy:false,items:[user,{...answer,text:answer.text+' answer',turnStatus:'completed'}]});
  assert.equal(row.classList.contains('streaming-answer'),false);
 }finally{h.close();}
});
test('Markdown list numbering survives blank lines and restarts at a new list marker', () => {
 const h = harness(); try {
  const answer = { id: 'a', type: 'agentMessage', text: '3. **First**\n\n4. Second\n\n+ Bullet\n\n+ Another\n\n7) Third\n\n8) Fourth\n\nSeparate paragraph.\n\n1. New list' };
  h.render({ thread: { id: 'one' }, items: [answer] });
  const markdown = h.window.document.querySelector('.agentMessage .markdown');
  assert.deepEqual([...markdown.children].map(block => [
    block.tagName, block.getAttribute('start'), [...block.children].map(item => item.textContent)
  ]), [
    ['OL', '3', ['First', 'Second']],
    ['UL', null, ['Bullet', 'Another']],
    ['OL', '7', ['Third', 'Fourth']],
    ['P', null, []],
    ['OL', null, ['New list']]
  ]);
  assert.equal(markdown.querySelector('li strong').textContent, 'First');
 } finally { h.close(); }
});
test('Markdown nests mixed lists and renders checklist state without editable controls', () => {
 const h = harness(); try {
  const answer = { id: 'a', type: 'agentMessage', text: [
    '3. Parent A', '   - Child alpha', '   - [X] **Child done**',
    '     7) Grandchild', '   - [ ] Child pending', '4. Parent B', '',
    'Checklist', '', '- [x] Top done', '- [ ] Top pending', '- Plain bullet',
    '', '```md', '- [x] Literal', '```'
  ].join('\n') };
  h.render({ thread: { id: 'one' }, items: [answer] });
  const markdown = h.window.document.querySelector('.agentMessage .markdown');
  const root = markdown.querySelector(':scope > ol');
  assert.equal(root.start, 3);
  assert.equal(root.children.length, 2);
  const children = root.firstElementChild.querySelector(':scope > ul');
  assert.equal(children.children.length, 3);
  assert.equal(children.children[1].querySelector(':scope > ol').start, 7);
  assert.equal(children.children[1].querySelector('label strong').textContent, 'Child done');
  assert.equal(root.lastElementChild.textContent, 'Parent B');
  const boxes = [...markdown.querySelectorAll('input[type=checkbox]')];
  assert.deepEqual(boxes.map(box => [box.checked, box.disabled]), [[true, true], [false, true], [true, true], [false, true]]);
  assert.equal(markdown.querySelector(':scope > ul > li:last-child').className, '');
  assert.match(markdown.querySelector('pre').textContent, /\[x\] Literal/);
 } finally { h.close(); }
});
test('saved Markdown escapes render as text and preserve literal inline and fenced code', () => {
 const h = harness(); try {
  const code = '3\\. Literal\\\n&#x20; \\- [x] stays escaped\n';
  const answer = { id: 'a', type: 'agentMessage', text: [
    '3\\. Parent A\\',
    '&#x20; \\- Child alpha\\',
    '&#32; \\- [x] Child done\\',
    '4\\. Parent B',
    '',
    'A Windows path C:\\Users and **escaped \\* emphasis**.',
    'Inline `&#x20; \\- [x]` and \\<img src=x\\>.',
    '',
    '````md',
    code + '```\n' + '````',
    '~~~txt',
    code + '~~~'
  ].join('\n') };
  h.render({ thread: { id: 'one' }, items: [answer] });
  const markdown = h.window.document.querySelector('.agentMessage .markdown');
  const paragraph = markdown.querySelector('p');
  assert.equal(paragraph.textContent, '3. Parent A  - Child alpha  - [x] Child done4. Parent B');
  assert.equal(paragraph.querySelectorAll('br').length, 3);
  assert.equal(markdown.querySelector('ol, ul, img, input'), null);
  assert.match(markdown.textContent, /C:\\Users/);
  assert.equal(markdown.querySelector('strong').textContent, 'escaped * emphasis');
  assert.equal(markdown.querySelector('p code').textContent, '&#x20; \\- [x]');
  assert.deepEqual([...markdown.querySelectorAll('pre code')].map(el => el.textContent), [code + '```\n', code]);
  markdown.querySelector('.code-block button').click();
  assert.equal(h.posted.at(-1).text, code + '```\n');
 } finally { h.close(); }
});
test('archived dialog escapes names, filters, restores listed rows and rejects stale replies', () => {
 const h=harness();try{
  h.render({});h.$('archived-open').click();const requestId=h.posted.at(-1).requestId;
  h.dispatch({type:'archivedChats',requestId,rows:[{id:'one',name:'<img onerror=evil>'},{id:'two',name:'Second'}]});
  assert.equal(h.$('archived-list').querySelector('img'),null);
  h.$('archived-search').value='second';h.$('archived-search').dispatchEvent(new h.window.Event('input'));
  assert.equal(h.$('archived-list').children.length,1);h.$('archived-list').querySelector('button').click();
  assert.equal(h.posted.at(-1).type,'restoreArchived');assert.equal(h.posted.at(-1).id,'two');
  h.$('archived-close').click();h.dispatch({type:'archivedChats',requestId,rows:[{id:'stale',name:'Stale'}]});
  assert.equal(h.$('archived-dialog').hidden,true);assert.ok(!h.$('archived-list').textContent.includes('Stale'));
 }finally{h.close();}
});
test('branch answer action only becomes available for settled native turns', () => {
 const h=harness();try{
  const answer={id:'answer',type:'agentMessage',text:'Done',turnId:'t',turnStatus:'inProgress'};
  h.render({thread:{id:'one'},items:[answer],busy:true});const branch=h.window.document.querySelector('.branch-message');assert.equal(branch.disabled,true);
  h.render({busy:false,items:[{...answer,turnStatus:'completed'}]});assert.equal(branch.disabled,false);branch.click();
  assert.equal(h.posted.at(-1).type,'branchChat');assert.equal(h.posted.at(-1).turnId,'t');
 }finally{h.close();}
});
test('startup, sign-in launch and turn progress follow the host lifecycle', () => {
  const h = harness(); try {
    assert.equal(h.$('startup').hidden, false);
    h.dispatch({ type: 'preferences', preferences: {} });
    assert.equal(h.$('startup').hidden, false);
    h.render({ account: null });
    h.dispatch({ type: 'startupComplete' });
    assert.equal(h.$('startup').hidden, true);
    h.dispatch({ type: 'loginLaunching', active: true });
    assert.equal(h.$('login').disabled, true);
    h.dispatch({ type: 'loginLaunching', active: false });
    assert.equal(h.$('login').disabled, false);
    assert.match(h.$('notice').textContent, /Complete sign-in/);
    h.$('input').value = 'Test';
    h.$('send').click();
    assert.equal(h.$('turn-progress-label').textContent, 'Working');
    h.render({ busy: true });
    h.dispatch({ type: 'sent' });
    assert.equal(h.$('turn-progress-label').textContent, 'Working');
    h.render({ busy: false });
    assert.equal(h.$('turn-progress').hidden, true);
    h.$('send').click();
    h.dispatch({ type: 'error', message: 'Send failed' });
    assert.equal(h.$('turn-progress').hidden, true);
  } finally { h.close(); }
});
test('running activity has one stable shimmer, elapsed time, waiting and interrupted states', () => {
  const h = harness(); try {
    h.window.Date.now = () => 100000;
    const items = [{ id: 'u', type: 'userMessage', text: 'Task', turnId: 't', turnStartedAt: 90 },
      { id: 'r', type: 'reasoning', text: 'Progress', turnId: 't', turnStartedAt: 90, turnStatus: 'inProgress' }];
    h.render({ thread: { id: 'one' }, busy: true, activeTurn: 't', items });
    const label = h.window.document.querySelector('.activity summary span');
    assert.equal(label.textContent, 'Working for 10s');
    assert.equal(label.classList.contains('status-pulse'), true);
    assert.equal(h.$('turn-progress').hidden, true, 'no duplicate status below transcript');
    h.render({ waitingForInput: true });
    assert.equal(label.textContent, 'Waiting for your response');
    assert.equal(label.classList.contains('status-pulse'), false);
    h.render({ waitingForInput: false, stopping: true });
    assert.equal(label.textContent, 'Stopping');
    h.render({ busy: false, stopping: false, items: items.map(item => ({ ...item, turnStatus: 'interrupted', turnDurationMs: 12000 })) });
    assert.equal(label.textContent, 'You stopped after 12s');
    assert.equal(label.classList.contains('status-pulse'), false);
    h.render({ thread: { id: 'two' }, items: [], busy: true });
    assert.equal(h.$('turn-progress').parentElement, h.$('messages'));
    assert.equal(h.$('turn-progress').hidden, false, 'progress survives switching chats');
    h.render({ externalActive: true });
    assert.equal(h.$('turn-progress').hidden, true);
  } finally { h.close(); }
});
test('selecting a chat replaces the list with a full conversation; Back restores the list and home composer starts a new chat', () => {
  const h = harness(); try {
    h.render({}); assert.equal(h.$('messages').hidden, true); assert.equal(h.$('projects').hidden, false);
    h.window.document.querySelector('.project .chat-row').click(); assert.equal(h.posted.at(-1).id, 'one');
    h.render({ thread: { id: 'one', name: 'First chat', cwd: 'F:/project' }, items: [{ id: 'u', type: 'userMessage', text: 'Hello' }] });
    assert.equal(h.$('projects').hidden, true); assert.equal(h.$('messages').hidden, false); assert.equal(h.$('heading').textContent, 'First chat'); assert.equal(h.$('back').hidden, false);
    h.$('back').click(); assert.equal(h.$('projects').hidden, false); assert.equal(h.$('messages').hidden, true); assert.equal(h.$('chat-header').hidden, true);
    h.$('input').value = 'Start separately'; h.$('send').click(); assert.equal(h.posted.at(-1).type, 'send'); assert.equal(h.posted.at(-1).newThread, true);
  } finally { h.close(); }
});
test('streaming preserves DOM nodes, renders safe Markdown, and collapses tool activity instead of filling the transcript', () => {
  const h = harness(); try {
    const items = [{ id: 'u', type: 'userMessage', text: 'Question' }, { id: 'tool', type: 'commandExecution', text: 'npm test', status: 'completed' }, { id: 'tool2', type: 'mcpToolCall', text: 'server.tool', status: 'completed' }, { id: 'a', type: 'agentMessage', text: '**Answer**\n\n- Item\n\n```js\nconst x = 1;\n```\n<img src=x onerror=alert(1)>' }];
    h.render({ thread: { id: 'one', name: 'First chat' }, items });
    assert.equal(h.window.document.querySelectorAll('.activity').length, 1); assert.equal(h.window.document.querySelector('.activity').open, false); assert.equal(h.window.document.querySelectorAll('.tool-row').length, 2);
    assert.equal(h.window.document.querySelector('.agentMessage strong').textContent, 'Answer'); assert.equal(h.window.document.querySelectorAll('.agentMessage img').length, 0); assert.equal(h.window.document.querySelectorAll('.agentMessage ul li').length, 1);
    const row = h.window.document.querySelector('.agentMessage'); items[3] = { ...items[3], text: items[3].text + '\nMore' }; h.render({ items }); assert.equal(h.window.document.querySelector('.agentMessage'), row);
    h.window.document.querySelector('.code-heading button').click(); assert.equal(h.posted.at(-1).type, 'copy'); assert.match(h.posted.at(-1).text, /const x/);
    h.render({ items: [{ id: 'safe', type: 'agentMessage', text: '['.repeat(30000) }] }); assert.equal(h.window.document.querySelectorAll('.agentMessage a').length, 0);
  } finally { h.close(); }
});
test('busy composer queues follow-ups, preserves a newly typed draft on acknowledgement and shows removable queued messages', () => {
  const h = harness(); try {
    h.render({ thread: { id: 'one', name: 'Chat' }, busy: true }); assert.equal(h.$('send').hidden, false); assert.equal(h.$('send').title, 'Queue follow-up'); assert.equal(h.$('stop').hidden, false);
    h.$('input').value = 'Next task'; h.$('send').click(); assert.equal(h.posted.at(-1).text, 'Next task');
    h.$('input').value = 'New draft'; h.dispatch({ type: 'sent', queued: true }); assert.equal(h.$('input').value, 'New draft');
    h.render({ queue: [{ id: 'q', text: 'Next task' }], queuePaused: true }); assert.equal(h.$('queued').hidden, false);
    h.$('queued').querySelector('[aria-label="Remove queued message"]').click(); assert.equal(h.posted.at(-1).type, 'removeQueued'); assert.equal(h.posted.at(-1).id, 'q');
  } finally { h.close(); }
});
test('model popover, external ownership notice and live search are functional', () => {
  const h = harness(); try {
    h.render({}); h.$('model-button').click(); assert.equal(h.$('model-menu').hidden, false); h.$('effort').value = 'high'; h.$('effort').dispatchEvent(new h.window.Event('change')); assert.match(h.$('model-label').textContent, /high/i);
    h.dispatch({ type: 'toolbar', action: 'search' }); h.$('search').value = 'Second'; h.$('search').dispatchEvent(new h.window.Event('input')); assert.equal(h.window.document.querySelectorAll('.chat-row').length, 1);
    h.window.document.querySelector('.chat-row').click();
    h.render({ thread: { id: 'one', name: 'First chat' }, externalActive: true }); assert.equal(h.$('locked').hidden, false); assert.equal(h.$('send').disabled, true);
    h.$('retry').click(); assert.equal(h.posted.at(-1).type, 'open'); assert.equal(h.posted.at(-1).id, 'one');
  } finally { h.close(); }
});
test('image attachments validate MIME signatures, reject executable/SVG data and display removable previews', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Zl8AAAAASUVORK5CYII=';
  const image = imageAttachment(png, 'pixel.png'); assert.equal(image.kind, 'image');
  assert.throws(() => imageAttachment('data:image/svg+xml;base64,PHN2Zy8+'), /PNG/);
  assert.throws(() => imageAttachment('data:image/png;base64,ZXhlY3V0YWJsZQ=='), /does not match/);
  const h = harness(); try { h.render({}); h.dispatch({ type: 'attachments', items: [{ id: image.id, label: image.label, kind: image.kind, preview: png }] }); assert.equal(h.$('attachments').hidden, false); assert.equal(h.$('attachments').querySelectorAll('img').length, 1); h.$('attachments').querySelector('button').click(); assert.equal(h.posted.at(-1).type, 'detach'); } finally { h.close(); }
});
test('conversation becomes visible before scrolling to its latest message', () => {
  const h = harness(); try {
    Object.defineProperty(h.$('messages'), 'scrollHeight', { get: () => h.$('messages').hidden ? 0 : 2000 });
    Object.defineProperty(h.$('messages'), 'clientHeight', { get: () => 600 });
    h.render({}); h.render({ thread: { id: 'one', name: 'Chat' }, items: [{ id: 'a', type: 'agentMessage', text: 'Latest' }] });
    assert.equal(h.$('messages').hidden, false); assert.equal(h.$('messages').scrollTop, 2000);
  } finally { h.close(); }
});


test('IDE title actions replace the duplicate toolbar and preserve navigation and busy guards', () => {
  const h = harness(); try {
    h.render({});
    assert.equal(h.$('chat-header').hidden, true);
    for (const id of ['search-toggle', 'refresh', 'settings', 'new']) assert.equal(h.$(id), null);
    h.dispatch({ type: 'toolbar', action: 'settings' }); assert.equal(h.$('settings-menu').hidden, false); h.$('close-settings').click();
    h.dispatch({ type: 'toolbar', action: 'refresh' }); assert.equal(h.posted.at(-1).type, 'refresh');
    h.dispatch({ type: 'toolbar', action: 'new' }); assert.equal(h.posted.at(-1).type, 'new'); assert.equal(h.$('chat-header').hidden, false);
    h.render({ thread: { id: 'one', name: 'First chat' } });
    h.dispatch({ type: 'toolbar', action: 'refresh' }); assert.equal(h.posted.at(-1).type, 'open'); assert.equal(h.posted.at(-1).id, 'one');
    h.dispatch({ type: 'toolbar', action: 'search' }); assert.equal(h.$('projects').hidden, false); assert.equal(h.$('search').hidden, false); assert.equal(h.window.document.activeElement, h.$('search'));
    h.render({ busy: true }); const count = h.posted.length;
    h.dispatch({ type: 'toolbar', action: 'new' }); assert.equal(h.posted.length, count);
  } finally { h.close(); }
});

test('native title commands focus the view and deliver actions after its webview becomes ready', async () => {
  const { EventEmitter } = require('node:events');
  const { installCodexChat } = require('../chat-view');
  const service = new EventEmitter(); service.refresh = async () => {}; service.dispose = () => {}; service.snapshot = () => ({}); service.call = async () => ({ layers: [{ name: { type: 'user', file: path.resolve('config-test.toml') } }] });
  const commands = new Map(), posted = [], focused = []; let provider, receive;
  const disposable = () => ({ dispose() {} });
  const vscode = {
    workspace: { isTrusted: true },
    Uri: { file: filename => ({ fsPath: filename }), joinPath: (_, ...parts) => ({ fsPath: parts.join('/'), toString: () => parts.join('/') }) },
    window: { registerWebviewViewProvider: (_, value) => { provider = value; return disposable(); } },
    commands: { registerCommand: (name, fn) => { commands.set(name, fn); return disposable(); }, executeCommand: async name => { focused.push(name); } }
  };
  const context = { extensionUri: {}, subscriptions: [] };
  installCodexChat(vscode, context, { service });
  try {
    await commands.get('codexChat.search')(); assert.equal(posted.length, 0);
    provider.resolveWebviewView({ webview: { asWebviewUri: x => x, cspSource: 'local', postMessage: m => posted.push(m), onDidReceiveMessage: fn => { receive = fn; return disposable(); } } });
    await receive({ type: 'ready' });
    assert.deepEqual(posted.find(m => m.type === 'toolbar'), { type: 'toolbar', action: 'search' });
    for (const action of ['refresh', 'settings', 'new']) { await commands.get('codexChat.' + action)(); assert.deepEqual(posted.at(-1), { type: 'toolbar', action }); }
    assert.ok(focused.every(name => name === 'codexChat.sidebar.focus'));
    for (const [action, command] of [['workspace', 'workbench.action.openWorkspaceSettings'], ['shortcuts', 'workbench.action.openGlobalKeybindings'], ['runtimeConfig', 'vscode.open']]) { await receive({ type: 'settingsAction', action }); assert.equal(focused.at(-1), command); }
    const manifest = require('../package.json');
    const menu = manifest.contributes.menus['view/title'].filter(x => x.when === 'view == codexChat.sidebar');
    assert.deepEqual(menu.map(x => x.command), ['codexChat.search', 'codexChat.refresh', 'codexChat.settings', 'codexChat.new']);
    assert.ok(menu.every(x => manifest.contributes.commands.some(c => c.command === x.command && c.icon)));
  } finally { for (const subscription of context.subscriptions) subscription.dispose(); }
});


test('account menu exposes settings, workspace, shortcuts and sign-in without rendering account HTML', () => {
  const h = harness(); try {
    h.render({ account: { type: 'chatgpt', plan: 'edu', email: '<img src=x>', workspaceName: 'Test workspace' } });
    h.dispatch({ type: 'toolbar', action: 'settings' });
    assert.equal(h.$('account-email').textContent, '<img src=x>'); assert.equal(h.$('settings-menu').querySelectorAll('img').length, 0);
    assert.equal(h.$('account-workspace').textContent, 'Test workspace');
    for (const action of ['codex', 'workspace', 'shortcuts', 'logout']) { h.$('settings-menu').querySelector(`[data-settings="${action}"]`).click(); assert.equal(h.posted.at(-1).type, 'settingsAction'); assert.equal(h.posted.at(-1).action, action); }
    h.render({ account: null }); h.$('account-action').click(); assert.equal(h.posted.at(-1).action, 'login');
  } finally { h.close(); }
});

test('dictation only inserts a draft, preserves existing input, and blocks send until capture ends', () => {
  const h = harness(); try {
    h.render({}); h.$('input').value = 'Existing'; h.$('microphone').click(); assert.equal(h.posted.at(-1).type, 'dictationStart');
    h.dispatch({ type: 'dictation', phase: 'recording' }); const count = h.posted.length; h.$('send').click(); assert.equal(h.posted.length, count);
    h.$('microphone').click(); assert.equal(h.posted.at(-1).type, 'dictationStop');
    h.dispatch({ type: 'dictationTranscript', text: 'new words' }); assert.equal(h.$('input').value, 'Existing new words'); assert.notEqual(h.posted.at(-1).type, 'send');
    h.$('dictation-cancel').click(); assert.equal(h.posted.at(-1).type, 'dictationCancel');
  } finally { h.close(); }
});


test('reference Enter modes handle multiline, modifiers, IME and opposite follow-up without dropping drafts', () => {
 for (const [mode, text, ctrlKey, shiftKey, isComposing, expected] of [
  ['cmdIfMultiline','one',false,false,false,true],
  ['cmdIfMultiline','one\ntwo',false,false,false,false],
  ['cmdIfMultiline','one\ntwo',true,false,false,true],
  ['cmdAlways','one',false,false,false,false],
  ['cmdAlways','one',true,false,false,true],
  ['enter','one',false,true,false,false],
  ['enter','one',false,false,true,false]
 ]) {
  const h = harness(); try {
   h.render({ thread: { id:'one' } }); h.dispatch({type:'preferences',preferences:{sendShortcut:mode}}); h.$('input').value=text;
   h.$('input').dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey,shiftKey,isComposing,bubbles:true,cancelable:true}));
   assert.equal(h.posted.some(m=>m.type==='send'),expected,mode+' '+JSON.stringify(text));
  } finally { h.close(); }
 }
 const h=harness(); try {
  h.render({thread:{id:'one'},busy:true}); h.$('input').value='Follow up';
  h.$('input').dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));
  assert.equal(h.posted.at(-1).followUp,'steer');
 } finally { h.close(); }
});
test('failed turns appear as visible inert alerts outside work details', () => {
 const h=harness(); try {
  h.render({thread:{id:'one'},items:[{id:'err',turnId:'t',type:'turnError',text:'Usage limit <img onerror=evil>',turnStatus:'failed'}]});
  const alert=h.window.document.querySelector('[role="alert"]');
  assert.equal(alert.textContent,'Usage limit <img onerror=evil>');
  assert.equal(alert.closest('details'),null); assert.equal(alert.querySelector('img'),null);
 } finally {h.close();}
});
test('saved composer preferences control send keys, follow-up steering and runtime context display', () => {
 const h = harness(); try {
  h.render({ thread: { id: 'one', name: 'Chat' }, busy: true, contextUsage: { used: 25, limit: 100 } });
  h.dispatch({ type: 'preferences', preferences: { sendShortcut: 'ctrl-enter', followUp: 'steer', showContextUsage: true } });
  assert.equal(h.$('context-usage').hidden, false); assert.equal(h.$('context-usage').textContent, '25% context used');
  h.$('input').value = 'Adjust'; const before = h.posted.length;
  h.$('input').dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); assert.equal(h.posted.length, before);
  h.$('send').click(); assert.equal(h.posted.at(-1).followUp, 'steer');
 } finally { h.close(); }
});


test('custom approval and reasoning menus preserve supported values, model defaults and outside dismissal', () => {
 const h = harness(); try {
  h.render({}); h.$('permissions-button').click(); assert.equal(h.$('permissions-menu').hidden, false);
  h.$('permissions-menu').querySelector('[data-mode="auto-review"]').click(); assert.equal(h.posted.at(-1).type, 'selectPermissionMode'); h.dispatch({ type: 'permissionMode', mode: 'auto-review' }); assert.equal(h.$('permissions').value, 'auto-review'); assert.equal(h.$('permissions-button').textContent, 'Approve for me');
  assert.equal(h.$('permissions-menu').querySelector('[data-mode="full-access"]').disabled, false); h.$('permissions-menu').querySelector('[data-mode="full-access"]').click(); assert.equal(h.posted.at(-1).mode, 'full-access'); assert.equal(h.$('permissions').value, 'auto-review');
  h.$('model-button').click(); h.$('effort-slider').value = '1'; h.$('effort-slider').dispatchEvent(new h.window.Event('input')); assert.equal(h.$('effort').value, 'high'); assert.equal(h.$('effort-label').textContent, 'High');
  h.$('effort-reset').click(); assert.equal(h.$('effort').value, 'low'); assert.equal(h.$('effort-label').textContent, 'Light');
  h.$('model-picker').click(); assert.equal(h.$('model-choices').hidden, false); h.$('model-choices').querySelector('button').click(); assert.equal(h.$('model-choices').hidden, true);
  h.$('input').dispatchEvent(new h.window.Event('pointerdown', { bubbles: true })); assert.equal(h.$('model-menu').hidden, true);
 } finally { h.close(); }
});

test('completed native turns fold progress, preserve final answers and show recorded file cards', () => {
 const h=harness(); try {
 const items=[
 {id:'u',type:'userMessage',text:'Question',turnId:'t'},
 {id:'p',type:'agentMessage',phase:'commentary',text:'Progress update',turnId:'t',turnDurationMs:199000},
 {id:'control',type:'agentMessage',phase:'commentary',text:'::browser-complete{title="Verified sample state"}',turnId:'t'},
 {id:'f',type:'fileChange',text:'recorded diff',turnId:'t',changes:[{path:'src/app.js',diff:'--- a/src/app.js\n+++ b/src/app.js\n@@ -1 +1,2 @@\n-old\n+new\n+++literal'}]},
 {id:'a',type:'agentMessage',phase:'final_answer',text:'**Finished**\n\n| Feature | State |\n| --- | --- |\n| Custom | Ready |',turnId:'t'},
 {id:'u2',type:'userMessage',text:'Next question',turnId:'next'},
 {id:'a2',type:'agentMessage',phase:'final_answer',text:'Next answer',turnId:'next'}];
 h.render({thread:{id:'one',name:'Chat'},items});
 const doc=h.window.document, turns=doc.querySelectorAll('.conversation-turn');assert.equal(turns.length,2);
 const work=turns[0].querySelector('.activity');assert.equal(work.open,false);assert.equal(work.querySelector('summary').textContent,'Worked for 3m 19s');assert.match(work.textContent,/Progress update/);
 assert.ok(!h.$('messages').textContent.includes('::browser-complete'));assert.equal(turns[0].querySelector(':scope > .agentMessage strong').textContent,'Finished');
 assert.equal(turns[0].querySelectorAll('tbody td').length,2);assert.equal(turns[0].querySelector('.change-card-heading strong').textContent,'Edited 1 file');
 assert.equal(turns[0].querySelector('.change-card-heading .diff-added').textContent,'+2');assert.equal(turns[0].querySelector('.change-card-heading .diff-removed').textContent,'−1');
 turns[0].querySelector('.view-changes').click();assert.equal(turns[0].querySelector('.change-file').open,true);assert.match(turns[0].querySelector('.change-file pre').textContent,/old/);
 work.open=true;h.render({items});assert.equal(doc.querySelector('.activity'),work);assert.equal(work.open,true);assert.equal(doc.querySelector('.change-file').open,true);
 }finally{h.close();}
});

test('unknown phases and fenced control examples remain visible while streaming node identity survives finalization', () => {
 const h=harness();try{
 const items=[{id:'u',type:'userMessage',text:'Question',turnId:'t'},{id:'p',type:'agentMessage',phase:'commentary',text:'Working',turnId:'t'}];
 h.render({thread:{id:'one'},activeTurn:'t',busy:true,items});const progress=h.window.document.querySelector('.commentary');
 items.push({id:'a',type:'agentMessage',phase:'final_answer',text:'```text\n::browser-complete{title="Example"}\n```',turnId:'t'});
 h.render({busy:false,items});assert.equal(h.window.document.querySelector('.commentary'),progress);assert.match(h.window.document.querySelector('.code-block').textContent,/::browser-complete/);
 h.render({items:[{id:'legacy',type:'agentMessage',text:'Unknown phase answer'}]});assert.match(h.$('messages').textContent,/Unknown phase answer/);
 h.render({externalActive:true,busy:false,activeTurn:null,items:[{id:'old',type:'agentMessage',phase:'commentary',text:'Earlier update',turnId:'live'},{id:'latest',type:'agentMessage',phase:'commentary',text:'Latest update',turnId:'live'}]});
 assert.match(h.window.document.querySelector('.activity').textContent,/Earlier update/);assert.equal(h.window.document.querySelector('.conversation-turn > .commentary').textContent.includes('Latest update'),true);
 assert.equal(h.$('composer').hidden,true);assert.equal(h.$('locked').hidden,false);
 }finally{h.close();}
});

test('history thumbnails load via item IDs, open a zoomable keyboard gallery and ignore stale cross-chat results', () => {
 const h=harness();try{
 const images=[{index:0,label:'Image 1',available:true},{index:1,label:'Image 2',available:true}];
 h.render({thread:{id:'one'},items:[{id:'u',type:'userMessage',text:'Look',images}]});
 const requests=h.posted.filter(m=>m.type==='loadHistoryImage');assert.equal(requests.length,2);assert.equal(requests[0].itemId,'u');assert.ok(!Object.hasOwn(requests[0],'path'));
 const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=';
 for(const request of requests)h.dispatch({...request,type:'historyImage',data:png});
 const thumbnail=h.window.document.querySelector('.history-image img');assert.equal(thumbnail.hidden,false);assert.equal(thumbnail.src,png);
 h.window.document.querySelector('.history-image').click();assert.equal(h.$('image-viewer').hidden,false);assert.equal(h.$('image-full').src,png);
 h.$('image-in').click();assert.equal(h.$('image-fit').textContent,'150%');
 h.window.document.dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));assert.match(h.$('image-caption').textContent,/2 \/ 2/);
 h.window.document.dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(h.$('image-viewer').hidden,true);
 const posted=h.posted.length;h.render({items:[{id:'u',type:'userMessage',text:'Look',images}]});assert.equal(h.posted.length,posted);assert.equal(h.window.document.querySelector('.history-image img'),thumbnail);
 h.render({thread:{id:'two'},items:[{id:'u',type:'userMessage',text:'Other',images}]});h.dispatch({...requests[0],type:'historyImage',data:png});assert.equal(h.window.document.querySelector('.history-image img').hasAttribute('src'),false);
 }finally{h.close();}
});

test('missing historical images remain explicit placeholders and never load external URLs in the webview', () => {
 const h=harness();try{
 h.render({thread:{id:'one'},items:[{id:'u',type:'userMessage',text:'Photo',images:[{index:0,label:'Image 1',available:true},{index:1,label:'Image 2',available:false}]}]});
 const request=h.posted.find(m=>m.type==='loadHistoryImage');assert.ok(request);h.dispatch({...request,type:'historyImage',error:'File not found'});
 assert.match(h.window.document.querySelector('.history-image').textContent,/unavailable/);
 assert.equal(h.posted.filter(m=>m.type==='loadHistoryImage').length,1);
 h.window.document.querySelectorAll('.history-image')[1].click();assert.match(h.$('image-state').textContent,/unavailable/);assert.equal(h.$('image-full').hasAttribute('src'),false);
 h.dispatch({...request,type:'historyImage',data:'https://tracking.invalid/image.png'});assert.equal(h.window.document.querySelector('.history-image img').hasAttribute('src'),false);
 }finally{h.close();}
});

test('composer command and mention suggestions use keyboard selection without silently starting a turn', () => {
 const h=harness();try{
 h.render({collaborationModes:['default','plan'],collaborationMode:'default'});h.$('input').value='/pl';h.$('input').setSelectionRange(3,3);h.$('input').dispatchEvent(new h.window.Event('input'));
 assert.equal(h.$('completions').hidden,false);assert.match(h.$('completions').textContent,/plan/);
 h.$('input').dispatchEvent(new h.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));assert.equal(h.$('input').value,'/plan ');assert.ok(!h.posted.some(m=>m.type==='send'));
 h.$('input').value='Inspect @app';h.$('input').setSelectionRange(12,12);h.$('input').dispatchEvent(new h.window.Event('input'));
 const request=h.posted.at(-1);assert.equal(request.type,'mentionQuery');assert.equal(request.query,'app');
 h.dispatch({type:'mentionResults',requestId:request.requestId,items:[{id:'candidate',label:'src/app.js'}]});h.$('completions').querySelector('button').click();assert.equal(h.posted.at(-1).type,'attachMention');assert.equal(h.posted.at(-1).id,'candidate');assert.equal(h.$('input').value,'Inspect @src/app.js ');
 h.$('collaboration-button').click();assert.equal(h.posted.at(-1).mode,'plan');h.render({collaborationMode:'plan'});assert.equal(h.$('collaboration-button').textContent,'Plan');
 h.dispatch({type:'recovery',count:2});assert.equal(h.$('recovery').hidden,false);h.$('recovery-restore').click();assert.equal(h.posted.at(-1).type,'restoreQueue');
 }finally{h.close();}
});

test('native proposed plans render as visible Markdown cards with an explicit implementation action', () => {
 const h=harness();try{h.render({thread:{id:'one'},items:[{id:'progress',type:'agentMessage',phase:'commentary',text:'Planning',turnId:'t'},{id:'plan',type:'plan',text:'## Plan\n\n1. Inspect\n2. Test',turnId:'t'}]});
 const card=h.window.document.querySelector('.message.plan');assert.ok(card);assert.equal(card.parentElement.className,'conversation-turn');assert.equal(card.querySelectorAll('ol li').length,2);assert.match(card.textContent,/Proposed plan/);
 card.querySelector('.implement-plan').click();assert.equal(h.posted.at(-1).type,'implementPlan');assert.equal(h.posted.at(-1).itemId,'plan');assert.equal(h.window.document.querySelector('.activity').open,false);
 }finally{h.close();}
});

test('request pictures are separate from the text bubble and writer-block states hide and disable composition',()=>{
 const h=harness();try{
 h.render({thread:{id:'one',cwd:'F:/project'},items:[{id:'u',type:'userMessage',text:'Compare images',images:[{index:0,available:false}]},{id:'f',type:'fileChange',text:'diff',changes:[{path:'F:\\project\\src\\file.js',diff:'@@ -1 +1 @@\n-old\n+new'}]}],externalActive:true});
 const article=h.window.document.querySelector('.userMessage');assert.equal(article.querySelector('.message-images').parentElement,article);assert.equal(article.querySelector('.markdown img'),null);
 assert.equal(h.window.document.querySelector('.change-path').textContent,'src/file.js');assert.equal(h.$('composer').hidden,true);assert.equal(h.$('input').disabled,true);assert.equal(h.$('locked-title').textContent,'This is open in another app');
 const fileSummary = h.window.document.querySelector('.change-file > summary');
 assert.match(fileSummary.title, /\+1 \/ −1\n\n@@ -1 \+1 @@\n-old\n\+new/);
 assert.equal(fileSummary.parentElement.open, false);
 h.$('retry').click();assert.equal(h.posted.at(-1).type,'open');h.render({externalActive:false,availabilityUnknown:true});assert.match(h.$('locked-title').textContent,/could not be verified/);assert.equal(h.$('input').disabled,true);
 h.render({availabilityUnknown:false});assert.equal(h.$('locked').hidden,true);assert.equal(h.$('input').disabled,false);
 }finally{h.close();}
});

test('an idle foreign writer lock does not relabel completed work as running',()=>{
 const h=harness();try{h.render({thread:{id:'one'},externalActive:true,items:[{id:'tool',type:'commandExecution',text:'Recorded action',turnId:'t',turnStatus:'completed',turnDurationMs:497000},{id:'answer',type:'agentMessage',phase:'final_answer',text:'Finished',turnId:'t',turnStatus:'completed',turnDurationMs:497000}]});assert.equal(h.window.document.querySelector('.activity > summary').textContent,'Worked for 8m 17s');assert.equal(h.$('locked').hidden,false);}finally{h.close();}
});
