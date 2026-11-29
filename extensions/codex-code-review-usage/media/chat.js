'use strict';
const api = acquireVsCodeApi();
const $ = id => document.getElementById(id);
let state = {}, sending = false, modelKey = '', groupsKey = '', conversationKey, orderKey = '';
const messageNodes = new Map();
const saved = api.getState() || {}; $('input').value = saved.draft || '';
function saveDraft() { api.setState({ draft: $('input').value, model: $('model').value, effort: $('effort').value, mode: $('permissions').value }); }
if (['read-only', 'workspace-write'].includes(saved.mode)) $('permissions').value = saved.mode;
const emit = (type, data = {}) => api.postMessage({ type, ...data });
function markdown(parent, source) {
  const pieces = source.split(/```([^\n]*)\n([\s\S]*?)```/g);
  for (let i = 0; i < pieces.length; i++) {
    if (i % 3 === 1) {
      const label = document.createElement('div'); label.className = 'role'; label.textContent = pieces[i]; parent.append(label);
    } else if (i % 3 === 2) {
      const pre = document.createElement('pre'); const code = document.createElement('code'); code.textContent = pieces[i]; pre.append(code); parent.append(pre);
    } else {
      const text = document.createElement('div');
      const tokens = pieces[i].split(/(\*\*[^*]+\*\*|`[^`\n]+`)/g);
      for (const token of tokens) {
        if (token.startsWith('**') && token.endsWith('**')) { const strong = document.createElement('strong'); strong.textContent = token.slice(2, -2); text.append(strong); }
        else if (token.startsWith('`') && token.endsWith('`')) { const code = document.createElement('code'); code.textContent = token.slice(1, -1); text.append(code); }
        else text.append(document.createTextNode(token));
      }
      parent.append(text);
    }
  }
}
function notice(message, error = false) { $('notice').textContent = message; $('notice').className = error ? 'error' : ''; }
for (const type of ['refresh', 'login', 'new', 'settings', 'attach', 'stop']) $(type).addEventListener('click', () => emit(type));
$('history').addEventListener('click', () => { $('projects').hidden = !$('projects').hidden; });
$('attachment').addEventListener('click', () => emit('detach'));
$('input').addEventListener('input', saveDraft);
$('permissions').addEventListener('change', saveDraft);
$('effort').addEventListener('change', saveDraft);
function efforts() {
  const model = state.models?.find(m => m.model === $('model').value); const old = $('effort').value;
  $('effort').replaceChildren(...(model?.efforts || []).map(e => { const o = document.createElement('option'); o.value = e; o.textContent = e; return o; }));
  if (model?.efforts.includes(old)) $('effort').value = old; else if (model?.defaultEffort) $('effort').value = model.defaultEffort;
}
$('model').addEventListener('change', () => { efforts(); saveDraft(); });
function send() {
  if (state.busy || sending || !$('input').value.trim()) return;
  sending = true; $('send').disabled = true; notice('');
  emit('send', { text: $('input').value, model: $('model').value, effort: $('effort').value, mode: $('permissions').value, context: $('context').checked });
}
$('send').addEventListener('click', send);
$('input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
function render(next) {
  state = next;
  $('plan').textContent = next.account ? `ChatGPT · ${next.account.plan || next.account.type}` : 'Not signed in';
  $('login').hidden = !!next.account;
  $('folder').textContent = next.thread?.cwd || '';
  const nextGroupsKey = JSON.stringify([next.groups, next.recents, next.thread?.id, next.busy]);
  if (nextGroupsKey !== groupsKey) {
  groupsKey = nextGroupsKey;
  $('groups').replaceChildren();
  for (const group of next.groups || []) {
    const details = document.createElement('details'); details.open = true;
    const summary = document.createElement('summary'); summary.textContent = `${group.name} · ${group.threads.length}`; summary.title = group.inferred ? 'Grouped by folder; desktop project metadata unavailable for these chats.' : 'Desktop project membership'; details.append(summary);
    for (const chat of group.threads) { const button = document.createElement('button'); button.className = 'chat-row' + (chat.id === next.thread?.id ? ' active' : ''); button.textContent = chat.name; button.title = chat.name; button.disabled = next.busy; button.addEventListener('click', () => emit('open', { id: chat.id })); details.append(button); }
    $('groups').append(details);
  }
  if (next.recents?.length) {
    const details = document.createElement('details'); details.open = !next.thread;
    const summary = document.createElement('summary'); summary.textContent = `Recents · ${next.recents.length}`; details.append(summary);
    for (const chat of next.recents) { const button = document.createElement('button'); button.className = 'chat-row'; button.textContent = chat.name; button.disabled = next.busy; button.addEventListener('click', () => emit('open', { id: chat.id })); details.append(button); }
    $('groups').append(details);
  }
  }
  const key = JSON.stringify(next.models);
  if (key !== modelKey) {
    modelKey = key; const old = $('model').value || saved.model;
    $('model').replaceChildren(...(next.models || []).map(m => { const o = document.createElement('option'); o.value = m.model; o.textContent = m.name; return o; }));
    if (next.models?.some(m => m.model === old)) $('model').value = old; else { const defaultModel = next.models?.find(m => m.isDefault); if (defaultModel) $('model').value = defaultModel.model; }
    efforts();
    if (!saved.restored && next.models?.find(m => m.model === $('model').value)?.efforts.includes(saved.effort)) $('effort').value = saved.effort;
    saved.restored = true;
  }
  const messages = $('messages'); const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 70;
  if (conversationKey !== next.thread?.id) { conversationKey = next.thread?.id; orderKey = ''; messageNodes.clear(); messages.replaceChildren(); }
  if (next.items?.length) $('welcome')?.remove();
  if (!next.items?.length && !$('welcome')) { const welcome = document.createElement('div'); welcome.id = 'welcome'; welcome.textContent = 'What shall we work on?'; messages.append(welcome); }
  let earlier = $('earlier');
  if (next.hasOlder && !earlier) { earlier = document.createElement('button'); earlier.id = 'earlier'; earlier.textContent = 'Load earlier messages'; earlier.addEventListener('click', () => emit('older')); messages.prepend(earlier); }
  if (earlier) { earlier.hidden = !next.hasOlder; earlier.disabled = next.busy; }
  const nextOrderKey = (next.items || []).map(item => item.id).join('|');
  for (const item of next.items || []) {
    const tool = ['commandExecution', 'fileChange', 'reasoning'].includes(item.type);
    let node = messageNodes.get(item.id);
    if (!node) { const row = document.createElement(tool ? 'details' : 'article'); row.className = `message ${item.type}`; const label = document.createElement(tool ? 'summary' : 'div'); label.className = 'role'; const text = document.createElement(tool ? 'pre' : 'div'); row.append(label, text); node = { row, label, text }; messageNodes.set(item.id, node); }
    node.label.textContent = item.type === 'userMessage' ? 'You' : item.type === 'agentMessage' ? 'Codex' : `${item.type} ${item.status || ''}`;
    if (node.value !== item.text) { node.value = item.text; node.text.replaceChildren(); if (item.type === 'agentMessage') markdown(node.text, item.text); else node.text.textContent = item.text; }
    if (orderKey !== nextOrderKey) messages.append(node.row);
  }
  orderKey = nextOrderKey;
  if (nearBottom) messages.scrollTop = messages.scrollHeight;
  $('send').hidden = !!next.busy; $('stop').hidden = !next.busy; $('send').disabled = sending || !!next.busy;
  $('new').disabled = !!next.busy;
}
window.addEventListener('message', ({ data }) => {
  if (data.type === 'state') render(data.state);
  if (data.type === 'error') { sending = false; $('send').disabled = !!state.busy; notice(data.message, true); }
  if (data.type === 'notice') notice(data.message);
  if (data.type === 'sent') { sending = false; $('input').value = ''; saveDraft(); $('attachment').hidden = true; $('send').disabled = !!state.busy; }
  if (data.type === 'attachment') { $('attachment').textContent = data.label ? `${data.label} ×` : ''; $('attachment').hidden = !data.label; }
});
emit('ready');
