'use strict';
const api = acquireVsCodeApi();
const $ = id => document.getElementById(id);
const saved = api.getState() || {};
let state = {}, screen = 'home', wantHome = false, sending = false, pendingText = '', openingId = null;
let modelKey = '', groupsKey = '', conversationKey, orderKey = '', viewAll = false, restored = false;
let attachments = [], dictationPhase = 'idle', preferences = { sendShortcut: 'enter', followUp: 'queue', showContextUsage: false };
const messageNodes = new Map(), activities = new Map(), turnNodes = new Map();
const emit = (type, data = {}) => api.postMessage({ type, ...data });
$('input').value = saved.draft || '';
if (['workspace-write', 'read-only', 'auto-review', 'full-access', 'custom'].includes(saved.mode)) $('permissions').value = saved.mode;
function save() { api.setState({ draft: $('input').value, model: $('model').value, effort: $('effort').value, mode: $('permissions').value, threadId: state.thread?.id, screen }); }
function notice(message, error = false) { $('notice').textContent = message; $('notice').className = error ? 'error' : ''; }
function button(text, callback, className = '') { const b = document.createElement('button'); b.textContent = text; b.className = className; b.addEventListener('click', callback); return b; }
function resize() { $('input').style.height = 'auto'; $('input').style.height = Math.min(200, Math.max(44, $('input').scrollHeight)) + 'px'; }
function editingBlocked(value = state) { return !!(value.externalActive || value.availabilityUnknown); }
let progressTimer;
const progressElement = $('turn-progress');
let pendingEcho = null;
function clearPendingEcho() { pendingEcho?.row.remove(); pendingEcho = null; }
function mountPendingEcho(next = state) {
  if (!pendingEcho) return;
  const confirmed = (next.items || []).some(item => item.type === 'userMessage' && !pendingEcho.previousIds.has(item.id) && item.text === pendingEcho.text);
  if (confirmed || editingBlocked(next)) return clearPendingEcho();
  $('messages').insertBefore(pendingEcho.row, progressElement.parentElement === $('messages') ? progressElement : null);
}
function runningLabel(items = []) {
  if (state.stopping) return 'Stopping';
  if (state.waitingForInput) return 'Waiting for your response';
  if (state.startingChat) return 'Starting chat';
  const started = items.find(item => Number.isFinite(item.turnStartedAt))?.turnStartedAt ?? state.turnStartedAt;
  const elapsed = Number.isFinite(started) ? Math.max(0, Date.now() - started * 1000) : null;
  return elapsed != null && elapsed >= 1000 ? 'Working for ' + formatElapsed(elapsed) : 'Working';
}
function renderTurnProgress() {
  const running = state.busy && !editingBlocked();
  const label = running ? runningLabel() : sending ? 'Working' : '';
  const active = [...activities.values()].find(activity => activity.working);
  const streaming = running && !!$('messages').querySelector('.streaming-answer');
  const waiting = !streaming && !state.waitingForInput && !state.stopping;
  progressElement.hidden = !label || !!active || screen !== 'chat' || (streaming && !state.waitingForInput && !state.stopping);
  const indicator = $('turn-progress-label');
  if (indicator.textContent !== label) indicator.textContent = label;
  indicator.classList.toggle('status-pulse', !progressElement.hidden && waiting);
  for (const activity of activities.values()) if (activity.working) {
    const activityLabel = runningLabel(activity.items);
    if (activity.label.textContent !== activityLabel) activity.label.textContent = activityLabel;
    activity.label.classList.toggle('status-pulse', waiting);
  }
  const ticking = running && !document.hidden;
  if (ticking && !progressTimer) progressTimer = setInterval(renderTurnProgress, 1000);
  if (!ticking && progressTimer) { clearInterval(progressTimer); progressTimer = null; }
}
document.addEventListener('visibilitychange', () => { document.body.classList.toggle('motion-paused', document.hidden); renderTurnProgress(); });
window.addEventListener('pagehide', () => { clearInterval(progressTimer); progressTimer = null; });
function setScreen(next) { screen = next; document.body.classList.toggle('conversation', screen === 'chat'); $('projects').hidden = screen !== 'home'; $('messages').hidden = screen !== 'chat'; $('back').hidden = screen !== 'chat'; $('thread-menu').hidden = screen !== 'chat' || !state.thread; $('heading').textContent = screen === 'chat' ? state.thread?.name || 'New chat' : ''; $('chat-header').hidden = screen !== 'chat'; $('locked').hidden = screen !== 'chat' || !editingBlocked(); $('composer').hidden = screen === 'chat' && editingBlocked(); $('input').disabled = screen === 'chat' && editingBlocked(); save(); }
function openChat(id) { clearPendingEcho(); wantHome = false; openingId = id; if (state.thread?.id === id) setScreen('chat'); notice('Opening chat…'); emit('open', { id }); }
$('back').addEventListener('click', () => { wantHome = true; openingId = null; notice(''); setScreen('home'); });
function toolbarAction(action) {
  if (action === 'new') { if (state.busy || state.queue?.length || sending) return; clearPendingEcho(); wantHome = false; setScreen('chat'); emit('new'); }
  if (action === 'refresh') { if (screen === 'chat' && state.thread && !state.busy) openChat(state.thread.id); else emit('refresh'); }
  if (action === 'settings') { $('settings-menu').hidden = !$('settings-menu').hidden; if (!$('settings-menu').hidden) $('settings-menu').querySelector('button').focus(); }
  if (action === 'search') { wantHome = true; openingId = null; setScreen('home'); $('search').hidden = false; $('search').focus(); }
}
$('retry').addEventListener('click', () => { if (state.thread) openChat(state.thread.id); });
$('thread-menu').addEventListener('click', () => { if (state.thread) emit('threadMenu', { id: state.thread.id }); });
let archivedRequest = 0, archivedRows = [], archivedRestoring = false;
function renderArchived() {
  const query = $('archived-search').value.toLocaleLowerCase();
  const rows = archivedRows.filter(row => row.name.toLocaleLowerCase().includes(query));
  $('archived-list').replaceChildren(...rows.map(row => {
    const line = document.createElement('div'), label = document.createElement('span'); label.textContent = row.name;
    const restore = button('Restore', () => { archivedRestoring = true; $('archived-status').textContent = 'Restoring…'; renderArchived(); emit('restoreArchived', {id:row.id,requestId:++archivedRequest}); });
    restore.disabled = archivedRestoring; line.append(label, restore); return line;
  }));
  if (!archivedRestoring) $('archived-status').textContent = rows.length ? '' : 'No archived chats found.';
}
$('archived-open').addEventListener('click', () => {
  $('settings-menu').hidden=true; $('archived-dialog').hidden=false; archivedRows=[]; archivedRestoring=false;
  $('archived-list').replaceChildren(); $('archived-status').textContent='Loading…'; $('archived-search').value=''; $('archived-search').focus();
  emit('archivedChats',{requestId:++archivedRequest});
});
function closeArchived() { $('archived-dialog').hidden=true; archivedRequest++; if (!$('composer').hidden) $('input').focus(); else if (!$('back').hidden) $('back').focus(); }
$('archived-close').addEventListener('click',closeArchived);
$('archived-search').addEventListener('input',renderArchived);
$('archived-dialog').addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();closeArchived();}
  if(event.key==='Tab'){
    const controls=[...$('archived-dialog').querySelectorAll('button:not(:disabled), input')];
    const first=controls[0],last=controls.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  }
});
for (const type of ['login', 'stop']) $(type).addEventListener('click', () => emit(type));
$('search').addEventListener('input', () => { groupsKey = ''; renderGroups(); });
$('attach').addEventListener('click', () => { $('attach-menu').hidden = !$('attach-menu').hidden; $('model-menu').hidden = true; $('permissions-menu').hidden = true; });
for (const [id, type] of [['attach-code', 'attach'], ['attach-files', 'attachFiles'], ['attach-images', 'attachImages']]) $(id).addEventListener('click', () => { $('attach-menu').hidden = true; emit(type); });
$('model-button').addEventListener('click', () => { $('model-menu').hidden = !$('model-menu').hidden; $('model-button').setAttribute('aria-expanded', String(!$('model-menu').hidden)); $('attach-menu').hidden = true; $('permissions-menu').hidden = true; $('model-choices').hidden = true; $('effort-view').hidden = false; });
$('model-done').addEventListener('click', () => { $('model-menu').hidden = true; });
$('close-settings').addEventListener('click', () => { $('settings-menu').hidden = true; });
for (const item of document.querySelectorAll('[data-settings]')) item.addEventListener('click', () => { $('settings-menu').hidden = true; emit('settingsAction', { action: item.dataset.settings }); });
document.addEventListener('pointerdown', e => { if (!$('settings-menu').hidden && !$('settings-menu').contains(e.target)) $('settings-menu').hidden = true; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('settings-menu').hidden = true; $('attach-menu').hidden = true; $('model-menu').hidden = true; $('permissions-menu').hidden = true; $('permissions-button').setAttribute('aria-expanded', 'false'); } });
function displayModelName(name) { return String(name || 'Choose model').replace(/^(GPT-\d+(?:\.\d+)?)-/, '$1 '); }
function updateModelLabel() { const name = state.models?.find(m => m.model === $('model').value)?.name || 'Choose model'; $('model-label').textContent = displayModelName(name) + ($('effort').value ? ` ${effortNames[$('effort').value] || $('effort').value}` : ''); syncModelMenu(); save(); if ($('model').value) emit('selectModel', { model: $('model').value }); }
function efforts() { const model = state.models?.find(m => m.model === $('model').value); const old = $('effort').value; $('effort').replaceChildren(...(model?.efforts || []).map(e => { const o = document.createElement('option'); o.value = e; o.textContent = e; return o; })); if (model?.efforts.includes(old)) $('effort').value = old; else if (model?.defaultEffort) $('effort').value = model.defaultEffort; updateModelLabel(); }
const effortNames = { minimal: 'Minimal', low: 'Light', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum' };
function syncModelMenu() {
  const values = [...$('effort').options].map(o => o.value), index = Math.max(0, values.indexOf($('effort').value));
  $('effort-label').textContent = effortNames[$('effort').value] || $('effort').value || 'Default';
  $('picker-model-label').textContent = displayModelName(state.models?.find(m => m.model === $('model').value)?.name);
  $('effort-slider').max = String(Math.max(0, values.length - 1)); $('effort-slider').value = String(index); $('effort-slider').disabled = values.length < 2; $('effort-slider').setAttribute('aria-valuetext', $('effort-label').textContent);
  $('effort-ticks').replaceChildren(...values.map(() => document.createElement('span')));
}
$('model-picker').addEventListener('click', () => {
  $('effort-view').hidden = true; $('model-choices').hidden = false; $('model-picker').setAttribute('aria-expanded', 'true');
  const choose = model => { $('model').value = model.model; efforts(); $('model-choices').hidden = true; $('effort-view').hidden = false; $('model-picker').setAttribute('aria-expanded', 'false'); };
  const heading = document.createElement('div'); heading.className = 'model-list-heading'; heading.textContent = 'Select model';
  const recommended = state.models?.find(m => m.isDefault) || state.models?.[0];
  const def = button('Default', () => { if (recommended) choose(recommended); }, 'default-model'); def.disabled = !recommended; const desc = document.createElement('small'); desc.textContent = 'Recommended set of models'; def.append(desc);
  $('model-choices').replaceChildren(heading, def, ...(state.models || []).map(model => {
    const b = button('', () => choose(model)); const name = document.createElement('span'); name.textContent = displayModelName(model.name); const check = document.createElement('span'); check.className = 'model-check'; check.textContent = model.model === $('model').value ? '✓' : ''; b.append(name, check); b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(model.model === $('model').value)); return b;
  }));
});
$('effort-slider').addEventListener('input', () => { const value = $('effort').options[Number($('effort-slider').value)]?.value; if (value) { $('effort').value = value; updateModelLabel(); } });
$('effort-reset').addEventListener('click', () => { const model = state.models?.find(m => m.model === $('model').value); if (model?.efforts.includes(model.defaultEffort)) $('effort').value = model.defaultEffort; updateModelLabel(); });
function syncPermissions() { const labels = { 'workspace-write': 'Ask for approval', 'auto-review': 'Approve for me', 'read-only': 'Read only', 'full-access': 'Full access', custom: 'Custom (config.toml)' }; $('permissions-button').textContent = labels[$('permissions').value] || labels['workspace-write']; for (const b of document.querySelectorAll('[data-mode]')) { const checked = b.dataset.mode === $('permissions').value; b.setAttribute('aria-checked', String(checked)); const check = b.querySelector('.mode-check'); if (check) check.textContent = checked ? '✓' : ''; } }
$('approval-help').addEventListener('click', e => { e.preventDefault(); emit('openLink', { url: $('approval-help').href }); });
$('permissions-button').addEventListener('click', () => { $('permissions-menu').hidden = !$('permissions-menu').hidden; $('permissions-button').setAttribute('aria-expanded', String(!$('permissions-menu').hidden)); $('model-menu').hidden = true; $('attach-menu').hidden = true; syncPermissions(); });
for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => { emit('selectPermissionMode', { mode: b.dataset.mode }); $('permissions-menu').hidden = true; $('permissions-button').setAttribute('aria-expanded', 'false'); });
document.addEventListener('pointerdown', e => { for (const [menu, trigger] of [['model-menu', 'model-button'], ['permissions-menu', 'permissions-button']]) if (!$(menu).hidden && !$(menu).contains(e.target) && !$(trigger).contains(e.target)) { $(menu).hidden = true; $(trigger).setAttribute('aria-expanded', 'false'); } });
document.addEventListener('keydown', e => {
  const target = e.target;
  const menu = !document.getElementById('permissions-menu').hidden && target.closest('#permissions-menu') ? $('permissions-menu') : !document.getElementById('model-choices').hidden && target.closest('#model-choices') ? $('model-choices') : null;
  if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) { const choices = [...menu.querySelectorAll('button:not(:disabled):not([hidden])')], index = choices.indexOf(document.activeElement); const next = e.key === 'Home' ? 0 : e.key === 'End' ? choices.length - 1 : (index + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length; e.preventDefault(); choices[next]?.focus(); }
});
$('model').addEventListener('change', efforts); $('effort').addEventListener('change', updateModelLabel);
$('permissions').addEventListener('change', () => { syncPermissions(); save(); });
syncPermissions();
$('microphone').addEventListener('click', () => emit(dictationPhase === 'recording' ? 'dictationStop' : 'dictationStart'));
$('dictation-cancel').addEventListener('click', () => emit('dictationCancel'));
$('input').addEventListener('input', () => { resize(); save(); });
function send(opposite = false) {
  if (dictationPhase !== 'idle' || sending || (screen === 'chat' && editingBlocked()) || (!$('input').value.trim() && !attachments.some(a => a.kind === 'image')) || (screen === 'home' && state.busy)) return;
  pendingText = $('input').value; sending = true; $('send').disabled = true; notice('');
  const newThread = screen === 'home'; wantHome = false;
  if (!state.busy && !pendingText.trimStart().startsWith('/')) {
    clearPendingEcho();
    const row = document.createElement('article'), text = document.createElement('div'); row.className = 'message userMessage pending-send'; text.className = 'markdown'; text.textContent = pendingText; row.append(text); row.setAttribute('aria-label', 'Sending message');
    pendingEcho = { row, text: pendingText, previousIds: new Set((state.items || []).map(item => item.id)) };
    setScreen('chat'); mountPendingEcho(); $('messages').scrollTop = $('messages').scrollHeight;
  }
  renderTurnProgress();
  emit('send', { text: pendingText, model: $('model').value, effort: $('effort').value, mode: $('permissions').value, collaboration: state.collaborationMode || 'default', context: $('context').checked, newThread, followUp: opposite ? preferences.followUp === 'steer' ? 'queue' : 'steer' : preferences.followUp });
}
$('send').addEventListener('click', () => send());
$('input').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.altKey || e.isComposing) return;
  const modified = e.ctrlKey || e.metaKey;
  const requireModifier = ['ctrl-enter', 'cmdAlways'].includes(preferences.sendShortcut) || preferences.sendShortcut === 'cmdIfMultiline' && /\r?\n/.test($('input').value);
  const opposite = !!state.busy && modified && e.shiftKey;
  if (opposite || !e.shiftKey && (!requireModifier || modified)) { e.preventDefault(); send(opposite); }
});
$('input').addEventListener('paste', e => {
  const file = [...(e.clipboardData?.items || [])].find(item => item.kind === 'file' && /^image\/(png|jpeg|gif|webp)$/.test(item.type))?.getAsFile();
  if (!file) return;
  e.preventDefault(); if (file.size > 5 * 1024 * 1024) return notice('Images must be 5 MB or smaller.', true);
  const reader = new FileReader(); reader.onload = () => emit('pasteImage', { data: reader.result, name: file.name || 'Pasted image' }); reader.readAsDataURL(file);
});
const slashCommands = [
  ['plan','Switch to Plan mode (optional prompt)'], ['code','Switch to Code mode (optional prompt)'],
  ['review','Review uncommitted changes'], ['compact','Compact the current chat context'],
  ['new','Start a new chat'], ['settings','Open Codex settings'], ['help','Show available commands']
];
let completionOptions = [], completionRange, completionRequest = 0, completionCursor = 0, completionKind;
function closeCompletions() { $('completions').hidden = true; completionOptions = []; $('input').removeAttribute('aria-activedescendant'); $('input').setAttribute('aria-expanded','false'); }
function renderCompletions(options, kind) {
  completionOptions = options; completionKind = kind; completionCursor = 0; const list = $('completions'); list.replaceChildren(); list.hidden = !options.length;
  $('input').setAttribute('aria-expanded', String(!!options.length));
  options.forEach((option,index) => {
    const row = button('', () => selectCompletion(index)); row.id = `completion-${index}`; row.setAttribute('role','option'); row.disabled = !!option.disabled;
    const label = document.createElement('strong'), description = document.createElement('span'); label.textContent = option.label; description.textContent = option.description || '';
    row.append(label,description); list.append(row);
  });
  completionCursor = Math.max(0,options.findIndex(o => !o.disabled)); highlightCompletion();
}
function highlightCompletion() { [...$('completions').children].forEach((row,index) => row.setAttribute('aria-selected',String(index === completionCursor))); if (completionOptions.length) $('input').setAttribute('aria-activedescendant',`completion-${completionCursor}`); }
function updateCompletions() {
  const input = $('input'), cursor = input.selectionStart ?? input.value.length, left = input.value.slice(0,cursor); const slash = left.match(/^\/([a-z]*)$/i);
  completionRequest++;
  if (slash) {
    completionRange = {start:0,end:cursor};
    return renderCompletions(slashCommands.filter(([name]) => name.startsWith(slash[1].toLowerCase())).map(([name,description]) => ({label:'/'+name,description,command:name,disabled:name==='plan' && !(state.collaborationModes || []).includes('plan')})),'slash');
  }
  const mention = left.match(/(?:^|\s)@([^\s@]*)$/);
  if (mention) { completionRange = {start:cursor-mention[1].length-1,end:cursor}; completionKind = 'mention'; closeCompletions(); emit('mentionQuery',{query:mention[1],requestId:completionRequest}); return; }
  closeCompletions();
}
function selectCompletion(index) {
  const item = completionOptions[index]; if (!item || item.disabled || !completionRange) return;
  const replacement = completionKind === 'slash' ? item.label+' ' : '@'+item.label+' ';
  $('input').setRangeText(replacement,completionRange.start,completionRange.end,'end');
  if (completionKind === 'mention') emit('attachMention',{id:item.id});
  closeCompletions(); resize(); save(); $('input').focus();
}
$('input').addEventListener('input',updateCompletions);
$('input').setAttribute('aria-controls','completions'); $('input').setAttribute('aria-autocomplete','list');
$('input').addEventListener('keydown', event => {
  if ($('completions').hidden || event.isComposing) return;
  if (['ArrowDown','ArrowUp','Enter','Tab','Escape'].includes(event.key)) { event.preventDefault(); event.stopImmediatePropagation(); }
  if (event.key==='Escape') { closeCompletions(); return; }
  if (event.key==='Enter'||event.key==='Tab') return selectCompletion(completionCursor);
  if (event.key==='ArrowDown'||event.key==='ArrowUp') {
    const available = completionOptions.map((o,i) => o.disabled ? -1 : i).filter(i => i>=0); if (!available.length) return;
    const current=available.indexOf(completionCursor); completionCursor=available[(current+(event.key==='ArrowDown'?1:-1)+available.length)%available.length]; highlightCompletion();
  }
},true);
$('collaboration-button').addEventListener('click', () => emit('setCollaborationMode',{mode:state.collaborationMode==='plan'?'default':'plan'}));
$('recovery-restore').addEventListener('click', () => emit('restoreQueue')); $('recovery-discard').addEventListener('click', () => emit('discardRecovery'));
function age(timestamp) { const seconds = Math.max(0, Date.now() / 1000 - Number(timestamp)); if (!Number.isFinite(seconds)) return ''; if (seconds < 3600) return `${Math.max(1, Math.floor(seconds / 60))}m`; if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`; if (seconds < 604800) return `${Math.floor(seconds / 86400)}d`; return `${Math.floor(seconds / 604800)}w`; }
function chatRow(chat, project = false) {
  const row = document.createElement('div'); row.className = 'chat-entry';
  const entry = button('', () => openChat(chat.id), 'chat-row'); entry.disabled = !!state.busy; entry.title = chat.name;
  const name = document.createElement('span'); name.className = 'chat-name'; name.textContent = chat.name;
  const time = document.createElement('span'); time.className = 'chat-age'; time.textContent = age(chat.updatedAt); entry.append(name, time);
  const more = button('⋯', () => emit('threadMenu', { id: chat.id }), 'chat-more'); more.setAttribute('aria-label', `Actions for ${chat.name}`); more.disabled = !!state.busy;
  row.append(entry, more); return row;
}
function renderGroups() {
  const query = $('search').value.toLocaleLowerCase().trim();
  const key = JSON.stringify([state.groups, state.recents, state.busy, query, viewAll]); if (groupsKey === key) return; groupsKey = key;
  const target = $('groups'); target.replaceChildren();
  const heading = text => { const h = document.createElement('div'); h.className = 'section-title'; h.textContent = text; target.append(h); };
  if (state.groups?.length) heading('Projects');
  for (const group of state.groups || []) {
    const chats = group.threads.filter(chat => !query || chat.name.toLocaleLowerCase().includes(query) || group.name.toLocaleLowerCase().includes(query)); if (!chats.length) continue;
    const details = document.createElement('details'); details.className = 'project'; details.open = true;
    const summary = document.createElement('summary'); summary.textContent = group.name; summary.title = group.inferred ? 'Grouped by working folder' : 'Desktop project'; details.append(summary, ...chats.map(chat => chatRow(chat, true))); target.append(details);
  }
  const recents = (state.recents || []).filter(chat => !query || chat.name.toLocaleLowerCase().includes(query));
  if (recents.length) { heading('Recents'); for (const chat of (viewAll || query ? recents : recents.slice(0, 3))) target.append(chatRow(chat)); if (!viewAll && !query && recents.length > 3) target.append(button(`View all (${recents.length})`, () => { viewAll = true; groupsKey = ''; renderGroups(); }, 'view-all')); }
  if (!state.groups?.length && !recents.length) heading(query ? 'No matching chats' : 'No chats yet');
}
function inline(parent, source) {
  let position = 0;
  const markers = /\\(?:\r?\n|[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e])|&#(?:0*32|[xX]0*20);|\*\*|`+|\[/g;
  while (position < source.length) {
    markers.lastIndex = position;
    const found = markers.exec(source);
    if (!found) { parent.append(document.createTextNode(source.slice(position))); break; }
    if (found.index > position) parent.append(document.createTextNode(source.slice(position, found.index)));
    const marker = found[0], start = found.index;
    position = markers.lastIndex;
    if (marker.startsWith('\\')) {
      if (marker.endsWith('\n')) parent.append(document.createElement('br'));
      else parent.append(document.createTextNode(marker.slice(1)));
      continue;
    }
    if (marker.startsWith('&')) {
      parent.append(document.createTextNode(' '));
      continue;
    }
    if (marker === '[') {
      const link = source.slice(position).match(/^([^\]\r\n]*)\]\(([^)\r\n]*)\)/);
      if (!link) { parent.append(document.createTextNode(marker)); continue; }
      const [, caption, url] = link;
      position += link[0].length;
      if (/^https?:\/\/[^\s]+$/.test(url)) { const anchor = document.createElement('a'); anchor.href = url; anchor.title = url; anchor.textContent = caption; anchor.addEventListener('click', event => { event.preventDefault(); emit('openLink', { url }); }); parent.append(anchor); }
      else parent.append(document.createTextNode(source.slice(start, position)));
    } else {
      const code = marker.startsWith('`');
      const closers = code ? /`+/g : /\\.|\*\*/g;
      closers.lastIndex = position;
      let end;
      while ((end = closers.exec(source)) && end[0] !== marker) {}
      if (!end) { parent.append(document.createTextNode(marker)); continue; }
      const element = document.createElement(code ? 'code' : 'strong');
      const content = source.slice(position, end.index);
      if (code) element.textContent = content;
      else inline(element, content);
      parent.append(element);
      position = closers.lastIndex;
    }
  }
}
function listColumn(whitespace, column = 0) {
  for (const char of whitespace) column += char === '\t' ? 4 - column % 4 : 1;
  return column;
}
function appendListItem(parent, levels, match) {
  const [, indentation, number, delimiter, bullet, spacing, content] = match;
  const marker = delimiter || bullet;
  const column = listColumn(indentation);
  while (levels.length > 1 && column < levels.at(-2).contentColumn) levels.pop();
  let level = levels.at(-1);
  const nested = level && column >= level.contentColumn && levels.length < 24;
  if (!level || nested || level.marker !== marker) {
    if (level && !nested) levels.pop();
    const list = document.createElement(number === undefined ? 'ul' : 'ol');
    if (number !== undefined && Number(number) !== 1) list.start = Number(number);
    (levels.at(-1)?.item || parent).append(list);
    level = { list, marker };
    levels.push(level);
  }
  const item = document.createElement('li');
  const task = content.match(/^\[([ xX])\](?:[ \t]+(.*)|$)/);
  if (task) {
    item.className = 'markdown-task-item';
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.disabled = true;
    checkbox.defaultChecked = task[1] !== ' ';
    const text = document.createElement('span');
    inline(text, task[2] || '');
    label.append(checkbox, text);
    item.append(label);
  } else {
    inline(item, content);
  }
  level.list.append(item);
  level.item = item;
  level.contentColumn = listColumn(spacing, column + (number?.length || 0) + 1);
}
function markdown(parent, source) {
  const pieces = [];
  const openings = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?\n/gm;
  let cursor = 0;
  for (let opening; (opening = openings.exec(source));) {
    const [, fence, info] = opening;
    if (fence[0] === '`' && info.includes('`')) continue;
    const closing = new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}[ \\t]*\\r?$', 'gm');
    closing.lastIndex = openings.lastIndex;
    const end = closing.exec(source);
    pieces.push(source.slice(cursor, opening.index), info.trim(), source.slice(openings.lastIndex, end?.index ?? source.length));
    cursor = end ? closing.lastIndex : source.length;
    openings.lastIndex = cursor;
  }
  pieces.push(source.slice(cursor));
  for (let i = 0; i < pieces.length; i++) {
    if (i % 3 === 1) continue;
    if (i % 3 === 2) {
      const block = document.createElement('div'); block.className = 'code-block'; const head = document.createElement('div'); head.className = 'code-heading';
      const lang = document.createElement('span'); lang.textContent = pieces[i - 1]; head.append(lang, button('Copy', () => emit('copy', { text: pieces[i] })));
      const pre = document.createElement('pre'); const code = document.createElement('code'); code.textContent = pieces[i]; pre.append(code); block.append(head, pre); parent.append(block); continue;
    }
    let paragraph = [];
    const lists = [];
    const flush = () => { if (paragraph.length) { const p = document.createElement('p'); inline(p, paragraph.join('\n')); parent.append(p); paragraph = []; } };
    const lines = pieces[i].split('\n');
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const line = lines[lineIndex];
      const cells = value => value.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
      const separators = lines[lineIndex + 1] && cells(lines[lineIndex + 1]);
      if (line.includes('|') && separators?.length > 1 && separators.every(cell => /^:?-{3,}:?$/.test(cell))) {
        flush(); lists.length = 0;
        const wrap = document.createElement('div'); wrap.className = 'markdown-table'; const table = document.createElement('table'), head = document.createElement('thead'), body = document.createElement('tbody');
        const addRow = (target, values, tag) => { const row = document.createElement('tr'); for (const value of values) { const cell = document.createElement(tag); inline(cell, value); row.append(cell); } target.append(row); };
        addRow(head, cells(line), 'th'); lineIndex++;
        while (lineIndex + 1 < lines.length && lines[lineIndex + 1].trim() && lines[lineIndex + 1].includes('|')) addRow(body, cells(lines[++lineIndex]), 'td');
        table.append(head, body); wrap.append(table); parent.append(wrap); continue;
      }
      const h = line.match(/^(#{1,3})\s+(.+)$/), li = line.match(/^([ \t]*)(?:(\d{1,9})([.)])|([-*+]))([ \t]+)(.+)$/);
      if (h) { flush(); lists.length = 0; const el = document.createElement(`h${h[1].length}`); inline(el, h[2]); parent.append(el); }
      else if (li) {
        flush();
        appendListItem(parent, lists, li);
      } else if (!line.trim()) {
        // A blank line can separate items in the same Markdown list.
        flush();
      } else {
        lists.length = 0;
        paragraph.push(line);
      }
    }
    flush();
  }
}
// Remove only standalone transport UI directives, never examples in fenced code.
function transcriptText(source) {
  let fence = null;
  return String(source || '').split('\n').filter(line => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) { if (!fence) fence = marker[1]; else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null; return true; }
    return fence || !/^\s*::browser-complete\{title="[^"\r\n]*"\}\s*$/.test(line);
  }).join('\n').trim();
}
function reconcile(parent, children) {
  children.forEach((child, index) => { if (parent.children[index] !== child) parent.insertBefore(child, parent.children[index] || null); });
  const wanted = new Set(children); for (const child of [...parent.children]) if (!wanted.has(child)) child.remove();
}
function updateMarkdown(node, source) {
  const next = document.createElement('div'); markdown(next, source);
  // Keep unchanged leading blocks (including code and interactive controls).
  // Only the evolving suffix is replaced; no synthetic characters are added.
  const old = [...node.children], fresh = [...next.children];
  let stable = 0;
  while (stable < old.length && stable < fresh.length && old[stable].outerHTML === fresh[stable].outerHTML) stable++;
  const tail = old[stable], nextTail = fresh[stable];
  if (tail?.tagName === 'P' && nextTail?.tagName === 'P' && tail.childNodes.length === 1 &&
      nextTail.childNodes.length === 1 && tail.firstChild.nodeType === 3 && nextTail.firstChild.nodeType === 3 &&
      nextTail.textContent.startsWith(tail.textContent)) {
    tail.firstChild.appendData(nextTail.textContent.slice(tail.textContent.length));
    stable++;
  }
  reconcile(node, [...old.slice(0, stable), ...fresh.slice(stable)]);
}
function formatElapsed(duration) {
  const seconds = Math.floor(duration / 1000), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}
function workLabel(items, working) {
  if (working) return runningLabel(items);
  const time = items.find(i => Number.isFinite(i.turnDurationMs));
  const duration = time?.turnDurationMs;
  if (duration != null) {
    return (items.some(item => item.turnStatus === 'interrupted') ? 'You stopped after ' : 'Worked for ') + formatElapsed(duration);
  }
  return items.some(item => item.turnStatus === 'interrupted') ? 'You stopped' : 'Work details';
}
function fileSummary(items) {
  const files = new Map();
  for (const item of items) for (const change of item.changes || []) {
    let entry = files.get(change.path);
    if (!entry) { entry = { path: change.path, added: 0, removed: 0, diffs: [] }; files.set(change.path, entry); }
    entry.diffs.push(change.diff);
    let hunk = false;
    for (const line of change.diff.split('\n')) {
      if (line.startsWith('diff --git ')) hunk = false;
      if (line.startsWith('@@')) hunk = true;
      if (!hunk && /^(?:\+\+\+|---)(?:\s|$)/.test(line)) continue;
      if (line.startsWith('+')) entry.added++;
      if (line.startsWith('-')) entry.removed++;
    }
  }
  return [...files.values()];
}
function displayFilePath(filename) {
  const value = filename.replaceAll('\\','/'), root = (state.thread?.cwd || '').replaceAll('\\','/').replace(/\/$/,'');
  const windows = /^[a-z]:\//i.test(root), prefix = root + '/';
  if (root && (windows ? value.toLowerCase().startsWith(prefix.toLowerCase()) : value.startsWith(prefix))) return value.slice(prefix.length);
  return value;
}
function changeCard(group, items) {
  const files = fileSummary(items), key = JSON.stringify([state.thread?.cwd, files]);
  if (!files.length) { group.card?.remove(); group.card = null; group.filesKey = ''; return null; }
  if (group.filesKey === key) return group.card;
  const card = document.createElement('section'); card.className = 'change-card'; card.setAttribute('aria-label', 'Edited files');
  const head = document.createElement('div'); head.className = 'change-card-heading';
  const icon = document.createElement('span'); icon.className = 'change-card-icon'; icon.setAttribute('aria-hidden', 'true'); const glyph = document.createElementNS('http://www.w3.org/2000/svg','svg'); glyph.setAttribute('viewBox','0 0 24 24'); const line = document.createElementNS('http://www.w3.org/2000/svg','path'); line.setAttribute('d','M5 3h14v18H5ZM9 12h6m-3-3v6'); glyph.append(line); icon.append(glyph);
  const title = document.createElement('div'), label = document.createElement('strong'); label.textContent = `Edited ${files.length} file${files.length === 1 ? '' : 's'}`;
  const counts = document.createElement('div'); counts.className = 'change-counts';
  const stats = (parent, added, removed) => { const plus = document.createElement('span'), minus = document.createElement('span'); plus.className = 'diff-added'; minus.className = 'diff-removed'; plus.textContent = `+${added}`; minus.textContent = `−${removed}`; parent.append(plus, minus); };
  stats(counts, files.reduce((n,f) => n + f.added, 0), files.reduce((n,f) => n + f.removed, 0)); title.append(label, counts);
  const rows = document.createElement('div'); rows.className = 'change-files';
  const view = button('View changes', () => { const open = view.getAttribute('aria-expanded') !== 'true'; view.setAttribute('aria-expanded', String(open)); for (const detail of rows.children) detail.open = open; }, 'view-changes'); view.setAttribute('aria-expanded','false');
  head.append(icon, title, view); card.append(head, rows);
  for (const file of files) {
    const detail = document.createElement('details'); detail.className = 'change-file'; const summary = document.createElement('summary');
    const name = document.createElement('span'); name.className = 'change-path'; name.textContent = displayFilePath(file.path);
    const count = document.createElement('span'); count.className = 'change-counts'; stats(count, file.added, file.removed); summary.append(name, count);
    const pre = document.createElement('pre'); pre.textContent = file.diffs.join('\n\n') || 'No recorded diff available.';
    const excerpt = pre.textContent.split('\n', 7).slice(0, 6).map(line => line.length > 90 ? line.slice(0, 89) + '…' : line).join('\n');
    summary.title = `${file.path}\n+${file.added} / −${file.removed}\n\n${excerpt}\n\nSelect to view the full recorded diff.`;
    detail.append(summary, pre); rows.append(detail);
  }
  group.card?.replaceWith(card); group.card = card; group.filesKey = key; return card;
}
const historyImages = new Map(); let imageSequence = 0, imageMemory = 0, gallery = null, galleryFocus;
const imageKey = (itemId, index) => `${state.thread?.id || ''}:${itemId}:${index}`;
const imageObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
  for (const item of entries) if (item.isIntersecting) { const entry = historyImages.get(item.target.dataset.imageKey); if (entry) requestHistoryImage(entry); imageObserver.unobserve(item.target); }
}, { root: $('messages'), rootMargin: '160px' }) : null;
function requestHistoryImage(entry, retry = false) {
  if (entry.data || entry.pending || !entry.available || (entry.error && !retry)) return;
  entry.pending = `image-${++imageSequence}`; entry.error = ''; entry.status.textContent = 'Loading image…';
  emit('loadHistoryImage', { threadId: state.thread.id, itemId: entry.itemId, index: entry.index, requestId: entry.pending });
}
function releaseHistoryImages() {
  imageObserver?.disconnect(); historyImages.clear(); imageMemory = 0; closeImageViewer();
}
function removeNodeImages(node) {
  for (const key of node.imageKeys || []) {
    const entry = historyImages.get(key);
    if (entry) { imageMemory -= entry.data?.length || 0; imageObserver?.unobserve(entry.button); historyImages.delete(key); }
    if (gallery?.keys.includes(key)) closeImageViewer();
  }
}
function mountHistoryImages(node, item) {
  const key = JSON.stringify(item.images || []);
  if (node.imagesKey === key) return;
  node.imagesKey = key;
  removeNodeImages(node);
  node.imageKeys = []; node.imageGrid?.remove();
  if (!item.images?.length) return;
  const grid = document.createElement('div'); grid.className = 'message-images'; node.imageGrid = grid; node.row.prepend(grid);
  for (const descriptor of item.images) {
    const id = imageKey(item.id, descriptor.index), image = document.createElement('img'), status = document.createElement('span');
    image.alt = descriptor.label || 'Uploaded image'; image.decoding = 'async'; image.hidden = true;
    const target = button('', () => openImageViewer(node.imageKeys, id), 'history-image'); target.setAttribute('aria-label', `Open ${image.alt}`); target.dataset.imageKey = id;
    status.textContent = descriptor.available === false ? 'Image unavailable from this runtime' : 'Load image'; target.append(image, status); grid.append(target);
    const entry = { key: id, itemId: item.id, index: descriptor.index, available: descriptor.available !== false, button: target, image, status, label: image.alt };
    image.addEventListener('error', () => {
      imageMemory -= entry.data?.length || 0; entry.data = null; entry.error = 'Image could not be decoded';
      image.removeAttribute('src'); image.hidden = true; status.hidden = false; status.textContent = entry.error; updateImageViewer();
    });
    historyImages.set(id, entry); node.imageKeys.push(id);
    if (imageObserver) imageObserver.observe(target); else requestHistoryImage(entry);
  }
}
function openImageViewer(keys, id) {
  if (!gallery) galleryFocus = document.activeElement;
  gallery = { keys: [...keys], index: Math.max(0, keys.indexOf(id)), zoom: 1 };
  $('image-viewer').hidden = false; $('image-close').focus(); const entry = historyImages.get(id); if (entry) requestHistoryImage(entry, true); updateImageViewer();
}
function closeImageViewer() {
  gallery = null; $('image-viewer').hidden = true; $('image-full').removeAttribute('src');
  if (galleryFocus?.isConnected) galleryFocus.focus(); galleryFocus = null;
}
function updateImageViewer() {
  if (!gallery) return;
  const entry = historyImages.get(gallery.keys[gallery.index]);
  $('image-caption').textContent = `${entry?.label || 'Image'} · ${gallery.index + 1} / ${gallery.keys.length}`;
  $('image-prev').disabled = gallery.index === 0; $('image-next').disabled = gallery.index >= gallery.keys.length - 1;
  $('image-full').hidden = !entry?.data; $('image-state').hidden = !!entry?.data;
  $('image-state').textContent = entry?.error || (entry?.available === false ? 'Original image unavailable from this runtime.' : 'Loading image…');
  $('image-retry').hidden = !entry?.error || entry.available === false;
  if (entry?.data) { $('image-full').src = entry.data; $('image-full').alt = entry.label; } else $('image-full').removeAttribute('src');
  $('image-fit').textContent = gallery.zoom === 1 ? 'Fit' : `${Math.round(gallery.zoom * 100)}%`;
  $('image-stage').classList.toggle('zoomed', gallery.zoom > 1); $('image-full').style.width = gallery.zoom > 1 ? `${gallery.zoom * 100}%` : '';
}
function stepImage(delta) {
  if (!gallery) return;
  gallery.index = Math.max(0, Math.min(gallery.keys.length - 1, gallery.index + delta)); gallery.zoom = 1;
  const entry = historyImages.get(gallery.keys[gallery.index]); if (entry) requestHistoryImage(entry); updateImageViewer();
}
function zoomImage(delta) { if (gallery) { gallery.zoom = Math.max(1, Math.min(4, gallery.zoom + delta)); updateImageViewer(); } }
$('image-close').addEventListener('click', closeImageViewer); $('image-prev').addEventListener('click', () => stepImage(-1)); $('image-next').addEventListener('click', () => stepImage(1));
$('image-in').addEventListener('click', () => zoomImage(.5)); $('image-out').addEventListener('click', () => zoomImage(-.5)); $('image-fit').addEventListener('click', () => { if (gallery) { gallery.zoom = 1; updateImageViewer(); } });
$('image-retry').addEventListener('click', () => { const entry = gallery && historyImages.get(gallery.keys[gallery.index]); if (entry) requestHistoryImage(entry, true); updateImageViewer(); });
document.addEventListener('keydown', event => {
  if (!gallery) return;
  if (['Escape','ArrowLeft','ArrowRight','+','-','0','Tab'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); }
  if (event.key === 'Escape') closeImageViewer();
  if (event.key === 'ArrowLeft') stepImage(-1); if (event.key === 'ArrowRight') stepImage(1);
  if (event.key === '+') zoomImage(.5); if (event.key === '-') zoomImage(-.5); if (event.key === '0') { gallery.zoom = 1; updateImageViewer(); }
  if (event.key === 'Tab') { const buttons = [...$('image-viewer').querySelectorAll('button')].filter(b => !b.disabled && !b.hidden); const index = buttons.indexOf(document.activeElement); buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus(); }
});
function receiveHistoryImage(data) {
  if (data.threadId !== state.thread?.id) return;
  const entry = historyImages.get(imageKey(data.itemId, data.index));
  if (!entry || !entry.pending || entry.pending !== data.requestId) return;
  entry.pending = null;
  if (typeof data.data === 'string' && data.data.length <= 8 * 1024 * 1024 && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(data.data)) {
    const pinned = gallery && gallery.keys[gallery.index];
    for (const candidate of historyImages.values()) if (imageMemory + data.data.length > 32 * 1024 * 1024 && candidate.data && candidate !== entry && candidate.key !== pinned) {
      imageMemory -= candidate.data.length; candidate.data = null; candidate.image.removeAttribute('src'); candidate.image.hidden = true; candidate.status.hidden = false; candidate.status.textContent = 'Click to reload image';
    }
    imageMemory += data.data.length; entry.data = data.data; entry.image.src = data.data; entry.image.hidden = false; entry.status.hidden = true;
  } else { entry.error = 'Original image unavailable on this computer, unsupported, or larger than 5 MB.'; entry.status.textContent = entry.error; }
  updateImageViewer();
}
function renderMessages(next) {
  const messages = $('messages'), switched = conversationKey !== next.thread?.id;
  const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
  const previousHeight = messages.scrollHeight, previousTop = messages.scrollTop;
  if (switched) { releaseHistoryImages(); conversationKey = next.thread?.id; orderKey = ''; messageNodes.clear(); activities.clear(); turnNodes.clear(); messages.replaceChildren(); }
  let earlier = $('earlier');
  if (next.hasOlder && !earlier) { earlier = button('Load earlier messages', () => emit('older')); earlier.id = 'earlier'; }
  if (earlier) { earlier.hidden = !next.hasOlder; earlier.disabled = !!next.busy; }
  const items = (next.items || []).map(item => ({ ...item, text: item.type === 'agentMessage' ? transcriptText(item.text) : item.text })).filter(item => item.type !== 'agentMessage' || item.text);
  const nextOrder = items.map(item => item.id).join('|'), groups = new Map(); let fallback = 'legacy';
  for (const item of items) {
    if (item.type === 'userMessage') fallback = item.id;
    const key = item.turnId || fallback;
    if (!groups.has(key)) groups.set(key, []); groups.get(key).push(item);
  }
  const validIds = new Set(items.map(item => item.id));
  for (const [id, node] of messageNodes) if (!validIds.has(id)) { removeNodeImages(node); node.row.remove(); messageNodes.delete(id); }
  const top = earlier ? [earlier] : []; let previousDate;
  for (const [id, entries] of groups) {
    let group = turnNodes.get(id);
    if (!group) { const row = document.createElement('section'); row.className = 'conversation-turn'; row.dataset.turnId = id; group = { row }; turnNodes.set(id, group); }
    const hasAnswer = entries.some(item => item.type === 'plan' || item.type === 'agentMessage' && item.phase !== 'commentary');
    const settled = entries.some(item => ['completed','failed','interrupted'].includes(item.turnStatus));
    const running = next.busy || next.externalActive && (entries.some(item => item.turnStatus === 'inProgress') || !hasAnswer);
    const working = !settled && !!running && (next.activeTurn ? id === next.activeTurn : id === [...groups.keys()].at(-1));
    const latestProgress = working && !hasAnswer ? entries.filter(item => item.type === 'agentMessage' && item.phase === 'commentary').at(-1) : null;
    const before = [], work = [], answers = [];
    for (const item of entries) {
      const tool = !['userMessage', 'agentMessage', 'plan', 'turnError'].includes(item.type);
      let node = messageNodes.get(item.id);
      if (!node) {
        const row = document.createElement(tool ? 'details' : 'article'); row.className = tool ? 'tool-row' : `message ${item.type}`;
        const label = tool ? document.createElement('summary') : null, text = document.createElement(tool ? 'pre' : 'div'); text.className = tool ? '' : 'markdown';
        if (item.type === 'plan') { const heading = document.createElement('strong'); heading.className = 'proposed-plan-heading'; heading.textContent = 'Proposed plan'; row.append(heading); }
        if (label) row.append(label); row.append(text); node = { row, label, text }; messageNodes.set(item.id, node);
        if (item.type === 'turnError') row.setAttribute('role', 'alert');
        if (['agentMessage','plan'].includes(item.type)) { const actions = document.createElement('div'); actions.className = 'message-actions'; actions.append(button('Copy', () => emit('copy', { text: node.value || '' }))); if (item.type === 'plan') actions.append(button('Implement plan', () => emit('implementPlan',{itemId:item.id,model:$('model').value,effort:$('effort').value,mode:$('permissions').value}),'implement-plan')); row.append(actions); }
      }
      if (item.type === 'userMessage') mountHistoryImages(node, item);
      if (item.type === 'agentMessage') {
        if (!node.branch) {
          node.branch=button('⑂',()=>emit('branchChat',{threadId:state.thread?.id,turnId:node.turnId}),'branch-message');
          node.branch.title='Branch in new chat'; node.branch.setAttribute('aria-label','Branch in new chat');
          node.row.querySelector('.message-actions').append(node.branch);
        }
        node.turnId=item.turnId;
        node.branch.disabled=!!next.busy || !!next.queue?.length || !item.turnId || !['completed','failed','interrupted'].includes(item.turnStatus);
      }
      if (node.label) node.label.textContent = `${({ commandExecution: 'Command', fileChange: 'Edited files', reasoning: 'Thinking', mcpToolCall: 'Tool', plan: 'Plan' })[item.type] || 'Activity'}${item.status ? ' · ' + item.status : ''}`;
      if (tool) node.row.dataset.toolType = item.type;
      if (node.value !== item.text) { node.value = item.text; if (['agentMessage','plan'].includes(item.type)) updateMarkdown(node.text, item.text); else node.text.textContent = item.text; }
      node.row.classList.toggle('streaming-answer', working && item.type === 'agentMessage' && item.phase !== 'commentary');
      const commentary = item.type === 'agentMessage' && item.phase === 'commentary';
      node.row.classList.toggle('commentary', commentary);
      if (item.type === 'userMessage') before.push(node.row);
      else if (tool || (commentary && (hasAnswer || (working && item.id !== latestProgress?.id)))) work.push(node.row);
      else answers.push(node.row); // Unknown/partial phases remain visible; never discard legacy answers.
    }
    let activity = activities.get(id);
    if (work.length) {
      if (!activity) { const row = document.createElement('details'), summary = document.createElement('summary'), label = document.createElement('span'); summary.append(label); row.className = 'activity'; activity = { row, summary, label }; activities.set(id, activity); }
      activity.working = working; activity.items = entries;
      const label = workLabel(entries, working);
      if (activity.label.textContent !== label) activity.label.textContent = label;
      if (!working) activity.label.classList.remove('status-pulse');
      // Summarize consecutive tool events between narration blocks. Keep the
      // underlying recorded rows accessible on expansion, with stable nodes.
      activity.runs ||= new Map();
      const timeline = []; const usedRuns = new Set();
      for (let index = 0; index < work.length;) {
        if (!work[index].classList.contains('tool-row')) { timeline.push(work[index++]); continue; }
        const rows = [];
        while (index < work.length && work[index].classList.contains('tool-row')) rows.push(work[index++]);
        const key = rows[0]; usedRuns.add(key);
        let run = activity.runs.get(key);
        if (!run) { const row = document.createElement('details'), summary = document.createElement('summary'); row.className = 'tool-run'; run = { row, summary }; activity.runs.set(key, run); }
        const types = new Set(rows.map(row => row.dataset.toolType));
        const labels = [];
        if (types.has('fileChange')) labels.push('Edited files');
        if (types.has('commandExecution')) labels.push(labels.length ? 'ran commands' : 'Ran commands');
        if (types.has('mcpToolCall')) labels.push(labels.length ? 'used tools' : 'Used tools');
        if (!labels.length) labels.push(types.has('reasoning') ? 'Thought' : 'Activity');
        const title = labels.join(', ');
        if (run.summary.textContent !== title) run.summary.textContent = title;
        reconcile(run.row, [run.summary, ...rows]); timeline.push(run.row);
      }
      for (const key of activity.runs.keys()) if (!usedRuns.has(key)) activity.runs.delete(key);
      reconcile(activity.row, [activity.summary, ...timeline]);
    }
    const card = changeCard(group, entries);
    const timestamp = entries.find(item => Number.isFinite(item.turnStartedAt))?.turnStartedAt;
    const date = timestamp == null ? null : new Date(timestamp * 1000), day = date?.toDateString();
    const divider = [];
    if (date && previousDate && previousDate !== day) {
      if (!group.date) { group.date = document.createElement('div'); group.date.className = 'turn-date'; }
      const today = new Date().toDateString() === day;
      group.date.textContent = `${today ? 'Today' : date.toLocaleDateString('en-US',{month:'short',day:'numeric'})} ${date.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})}`;
      divider.push(group.date);
    }
    if (day) previousDate = day;
    reconcile(group.row, [...divider, ...before, ...(work.length ? [activity.row] : []), ...answers, ...(card ? [card] : [])]); top.push(group.row);
  }
  for (const [id, group] of turnNodes) if (!groups.has(id)) { group.row.remove(); turnNodes.delete(id); activities.delete(id); }
  top.push(progressElement);
  reconcile(messages, top);
  mountPendingEcho(next);
  const prepended = !switched && orderKey && nextOrder.endsWith(orderKey) && orderKey !== nextOrder;
  orderKey = nextOrder;
  if (prepended) messages.scrollTop = previousTop + messages.scrollHeight - previousHeight;
  else if (switched || nearBottom) messages.scrollTop = messages.scrollHeight;
}
function renderQueue() {
  const target = $('queued'); target.hidden = !state.queue?.length; target.replaceChildren(); if (target.hidden) return;
  const title = document.createElement('strong'); title.textContent = state.queuePaused ? 'Follow-ups paused' : 'Queued follow-ups'; target.append(title);
  if (state.queuePaused) target.append(button('Resume', () => emit('resumeQueue')));
  for (const queued of state.queue) { const row = document.createElement('div'); row.className = 'queued-row'; const text = document.createElement('span'); text.textContent = queued.text; const remove = button('×', () => emit('removeQueued', { id: queued.id })); remove.setAttribute('aria-label', 'Remove queued message'); row.append(text, remove); target.append(row); }
}
function render(next) {
  const previousId = state.thread?.id; state = next;
  if (next.thread && ((!wantHome && previousId !== next.thread.id) || openingId === next.thread.id)) { screen = 'chat'; openingId = null; notice(''); }
  if (next.thread == null && previousId != null && !wantHome) screen = 'chat';
  $('collaboration-button').textContent = next.collaborationMode === 'plan' ? 'Plan' : 'Code'; $('collaboration-button').classList.toggle('plan-active',next.collaborationMode==='plan'); $('collaboration-button').disabled = !!next.busy || !!next.queue?.length || !(next.collaborationModes || []).includes('plan');
  $('account-email').textContent = next.account?.email || (next.account ? 'Signed in to Codex' : 'Not signed in');
  $('account-workspace').textContent = next.account?.workspaceName || ({ edu: 'ChatGPT Education (Edu)', plus: 'ChatGPT Plus', pro: 'ChatGPT Pro' })[next.account?.plan] || next.account?.plan || '';
  $('account-action').dataset.settings = next.account ? 'logout' : 'login'; $('account-action-label').textContent = next.account ? 'Log out' : 'Sign in with ChatGPT';
  $('account').hidden = !!next.account; $('plan').textContent = next.account ? `ChatGPT · ${({ edu: 'Education (Edu)' })[next.account.plan] || next.account.plan || next.account.type}` : 'Not signed in';
  $('locked-title').textContent = next.availabilityUnknown && !next.externalActive ? 'Editing availability could not be verified' : 'This is open in another app'; $('locked-message').textContent = next.availabilityUnknown && !next.externalActive ? 'Retry to check before continuing here.' : 'Close it there to continue here.';
  $('folder').textContent = ''; $('working').title = next.thread?.cwd || 'Work locally';
  $('input').placeholder = next.thread && (next.items || []).some(item => item.type === 'agentMessage') ? 'Ask for follow-up changes' : 'Do anything';
  $('context-usage').hidden = !preferences.showContextUsage || !next.contextUsage; $('context-usage').textContent = next.contextUsage ? Math.min(100, Math.round(next.contextUsage.used / next.contextUsage.limit * 100)) + '% context used' : '';
  renderGroups();
  const key = JSON.stringify(next.models);
  if (key !== modelKey) { modelKey = key; const old = $('model').value || saved.model; $('model').replaceChildren(...(next.models || []).map(m => { const o = document.createElement('option'); o.value = m.model; o.textContent = m.name; return o; })); if (next.models?.some(m => m.model === old)) $('model').value = old; else { const def = next.models?.find(m => m.isDefault); if (def) $('model').value = def.model; } efforts(); if (!restored && next.models?.find(m => m.model === $('model').value)?.efforts.includes(saved.effort)) $('effort').value = saved.effort; updateModelLabel(); }
  setScreen(screen); renderMessages(next); renderTurnProgress(); renderQueue();
  $('stop').hidden = !next.busy; $('send').disabled = dictationPhase !== 'idle' || sending || (screen === 'chat' && editingBlocked(next)) || (screen === 'home' && !!next.busy); $('send').title = next.busy ? preferences.followUp === 'steer' ? 'Steer current run' : preferences.followUp === 'interrupt' ? 'Interrupt and send follow-up' : 'Queue follow-up' : 'Send message'; $('send').setAttribute('aria-label', $('send').title); $('send').classList.toggle('queue-send', !!next.busy);
  if (!restored && next.recents?.length) { restored = true; if (saved.screen === 'chat' && saved.threadId && next.recents.some(chat => chat.id === saved.threadId)) openChat(saved.threadId); }
}
function renderAttachments(items) {
  attachments = items; const target = $('attachments'); target.hidden = !items.length; target.replaceChildren();
  for (const item of items) { const row = document.createElement('div'); row.className = 'attachment'; if (item.kind === 'image' && /^data:image\/(png|jpeg|gif|webp);base64,/.test(item.preview || '')) { const image = document.createElement('img'); image.src = item.preview; image.alt = item.label; row.append(image); } const label = document.createElement('span'); label.textContent = item.label; row.append(label, button('×', () => emit('detach', { id: item.id }))); target.append(row); }
}
window.addEventListener('message', ({ data }) => {
  if(data.type==='archivedChats' && data.requestId===archivedRequest && !$('archived-dialog').hidden){archivedRows=(data.rows||[]).filter(row=>typeof row.id==='string'&&typeof row.name==='string');archivedRestoring=false;renderArchived();}
  if (data.type === 'startupComplete') $('startup').hidden = true;
  if (data.type === 'loginLaunching') {
    $('login').disabled = data.active;
    $('account-action').disabled = data.active;
    $('login').classList.toggle('launching', data.active);
    $('login').textContent = data.active ? 'Opening sign-in…' : 'Sign in with ChatGPT';
    if (data.active) notice('Opening browser sign-in…');
    else if ($('notice').textContent === 'Opening browser sign-in…') notice('Complete sign-in in your browser.');
  }
  if (data.type === 'permissionMode' && ['workspace-write', 'auto-review', 'read-only', 'full-access', 'custom'].includes(data.mode)) { $('permissions').value = data.mode; syncPermissions(); save(); }
  if (data.type === 'preferences') { preferences = { ...preferences, ...data.preferences }; render(state); }
  if (data.type === 'dictation') {
    dictationPhase = data.phase;
    $('send').disabled = data.phase !== 'idle' || sending || (screen === 'chat' && editingBlocked()) || (screen === 'home' && !!state.busy);
    $('dictation-status').hidden = data.phase === 'idle';
    $('dictation-label').textContent = ({ starting: 'Starting microphone…', recording: 'Recording · Stop to transcribe with ChatGPT', transcribing: 'Transcribing with ChatGPT…' })[data.phase] || '';
    $('microphone').classList.toggle('recording', data.phase === 'recording');
    $('microphone').disabled = ['starting', 'transcribing'].includes(data.phase);
    $('microphone').setAttribute('aria-label', data.phase === 'recording' ? 'Stop dictation and transcribe' : 'Start dictation');
    $('microphone').setAttribute('aria-pressed', String(data.phase === 'recording'));
  }
  if (data.type === 'dictationTranscript' && typeof data.text === 'string') { $('input').value += ($('input').value && !/\s$/.test($('input').value) ? ' ' : '') + data.text; resize(); save(); $('input').focus(); }
  if (data.type === 'toolbar') toolbarAction(data.action);
  if (data.type === 'state') render(data.state);
  if (data.type === 'mentionResults' && data.requestId === completionRequest) renderCompletions(data.items || [],'mention');
  if (data.type === 'recovery') { $('recovery').hidden = !data.count; $('recovery-label').textContent = `${data.count || 0} queued messages can be recovered. Restored messages stay paused.`; }
  if (data.type === 'historyImage') receiveHistoryImage(data);
  if (data.type === 'error') { if(!$('archived-dialog').hidden){archivedRestoring=false;renderArchived();$('archived-status').textContent=data.message;} clearPendingEcho(); sending = false; renderTurnProgress(); openingId = null; $('send').disabled = screen === 'chat' && editingBlocked(); notice(data.message, true); }
  if (data.type === 'notice') notice(data.message);
  if (data.type === 'home') { wantHome = true; setScreen('home'); }
  if (data.type === 'sent') { if (data.queued || data.localCommand) clearPendingEcho(); sending = false; renderTurnProgress(); if ($('input').value === pendingText) $('input').value = ''; pendingText = ''; if (data.queued) notice('Follow-up queued.'); else if (!data.localCommand) setScreen('chat'); closeCompletions(); resize(); save(); $('send').disabled = screen === 'chat' && editingBlocked(); }
  if (data.type === 'attachments') renderAttachments(data.items || []);
});
resize(); emit('ready');
