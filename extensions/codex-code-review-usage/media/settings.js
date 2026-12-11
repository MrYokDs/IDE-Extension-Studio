'use strict';
const api = acquireVsCodeApi(), $ = id => document.getElementById(id);
let current = 'general', data = {}, version = '', busy = false;
const sections = { general: ['General', 'Set your app language and other preferences'], voice: ['Voice', 'Set up voice chat and dictation'], configuration: ['Configuration', 'Configure approval policy and sandbox settings'], personalization: ['Personalization', 'Choose what the assistant remembers and how it responds'], usage: ['Usage & billing', 'Track your usage and check your limits'], mcp: ['MCP servers', 'Manage your Model Context Protocol servers'], hooks: ['Hooks', 'View the hooks configured on this computer'], plugins: ['Plugins', 'View plugins from local marketplaces'], account: ['Account', 'Manage your ChatGPT account'] };
const paths = { general: '<circle cx="12" cy="12" r="3"/><path d="m9 3-1 3-3 1 1 3-2 2 2 2-1 3 3 1 1 3h6l1-3 3-1-1-3 2-2-2-2 1-3-3-1-1-3Z"/>', voice: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3"/>', configuration: '<path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6Z"/><path d="m8 10 3 2-3 2m5 0h3"/>', personalization: '<circle cx="12" cy="12" r="9"/><path d="M13 6a5 5 0 0 0-5 7 5 5 0 0 0 7-5"/>', usage: '<path d="M4 18a9 9 0 1 1 16 0M12 14l5-7"/>', mcp: '<path d="m8 16 8-8a3 3 0 0 0-4-4L4 12a5 5 0 0 0 7 7l8-8a2 2 0 0 0-3-3l-8 8"/>', hooks: '<path d="M12 7v14M3 13v3a9 9 0 0 0 18 0v-3M8 10h8"/><circle cx="12" cy="4" r="3"/>', plugins: '<circle cx="12" cy="12" r="9"/><path d="m7 13 3-6 3 6h-6Zm6 0 3 4 3-4"/>' };
const emit = (type, rest = {}) => api.postMessage({ type, ...rest });
function el(tag, text, cls) { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }
function button(text, fn) { const b = el('button', text); b.addEventListener('click', fn); return b; }
function action(text, name) { return button(text, () => emit('action', { action: name })); }
function row(title, description, control) { const r = el('div', null, 'row'), copy = el('div'); copy.append(el('div', title, 'label')); if (description) copy.append(el('div', description, 'description')); r.append(copy); if (control) { const c = el('div', null, 'control'); c.append(control); r.append(c); } $('content').append(r); return r; }
function heading(text) { $('content').append(el('h2', text)); }
function select(label, choices, value, fn) { const e = el('select'); e.setAttribute('aria-label', label); for (const [v, text] of choices) { const o = el('option', text); o.value = v; e.append(o); } e.value = value; e.addEventListener('change', () => fn(e.value)); return e; }
function toggle(label, value, fn) { const b = button('', () => fn(!value)); b.className = 'switch'; b.setAttribute('role', 'switch'); b.setAttribute('aria-label', label); b.setAttribute('aria-checked', String(value)); return b; }
function segmented(choices, value, fn, disabled = false) { const group = el('div', null, 'segmented'); for (const [v, text] of choices) { const b = button(text, () => fn(v)); b.classList.toggle('selected', v === value); b.disabled = disabled; group.append(b); } return group; }
function pref(key, value) { emit('preference', { key, value }); }
function runtime(key, value) { emit('runtimeSetting', { key, value }); }
function disabled(control, reason) { control.disabled = true; control.title = reason; return control; }
for (const [key, [title]] of Object.entries(sections)) { const b = button('', () => emit('page', { section: key })); b.dataset.section = key; b.title = title; if (key === 'account') b.append($('account-logo').content.cloneNode(true)); else { const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); icon.setAttribute('viewBox', '0 0 24 24'); icon.innerHTML = paths[key]; b.append(icon); } b.append(el('span', title)); $('navigation').append(b); }
$('collapse').addEventListener('click', () => document.body.classList.toggle('collapsed'));
function render(section, next) {
 current = section; data = next; $('title').textContent = sections[section][0]; $('subtitle').textContent = sections[section][1]; $('content').replaceChildren(); $('status').textContent = '';
 for (const b of $('navigation').children) b.classList.toggle('active', b.dataset.section === section);
 const p = data.preferences || {};
 if (section === 'general') {
  row('App language', 'Choose the language for menus and controls. Full client localization is not available yet.', disabled(select('App language', [['auto', 'Auto detect']], 'auto', () => {}), 'Full client localization is not implemented.'));
  row('Review delivery', 'Start /review in the current chat when possible or launch a separate review chat.', segmented([['inline','Inline'],['detached','Detached']], p.reviewDelivery || 'inline', v => pref('reviewDelivery', v)));
  row('Speed', 'Choose how quickly Codex runs. Fast availability and usage depend on your account.', select('Speed', [['default','Standard'],['fast','Fast']], p.speed || 'default', v => runtime('service_tier', v)));
  heading('Composer');
  row('Show context usage', 'See how close the current chat is to its context limit when the runtime reports it.', toggle('Show context usage', !!p.showContextUsage, v => pref('showContextUsage', v)));
  row('Send shortcut', 'Choose when Enter sends a prompt or inserts a new line.', select('Send shortcut', [['enter','Enter'],['cmdIfMultiline','Ctrl+Enter for multiline'],['cmdAlways','Ctrl+Enter'], ...(p.sendShortcut === 'ctrl-enter' ? [['ctrl-enter','Ctrl+Enter (saved)']] : [])], p.sendShortcut || 'enter', v => pref('sendShortcut', v)));
  row('Follow-up behavior', 'Queue follow-ups, steer the current run, or interrupt then send. Ctrl+Shift+Enter does the opposite for one message.', segmented([['queue','Queue'],['steer','Steer'],['interrupt','Interrupt']], p.followUp || 'queue', v => pref('followUp', v)));
 }
 if (section === 'voice') {
  row('Voice dictionary', 'Words or phrases dictation should recognize. Shared dictionary integration is not available in this client yet.', disabled(button('Manage', () => {}), 'The native shared dictionary contract has not been verified.'));
  row('Microphone', 'Local microphone capture is provided by the separate Codex Audio companion.', action('Manage Codex Audio', 'audioSetup'));
 }
 if (section === 'configuration') { heading('Custom config.toml settings'); row('config.toml', 'Edit your config to customize agent behavior. Restart the runtime after changes that require it.', action('Open config.toml', 'config')); }
 if (section === 'personalization') {
  version = data.instructions?.version || '';
  const save = button('Save', () => { emit('saveInstructions', { text: $('instructions').value, version }); save.disabled = true; }); save.disabled = true; save.id = 'save-instructions';
  row('Codex instructions', 'Applies on this computer. Edit its AGENTS.md file to set instructions for Codex. Repository instructions may also apply.', save);
  const text = el('textarea', null, 'instructions'); text.id = 'instructions'; text.setAttribute('aria-label', 'Codex instructions'); text.value = data.instructions?.text || ''; text.addEventListener('input', () => { save.disabled = text.value === (data.instructions?.text || ''); }); $('content').append(text);
  heading('Codex memory'); row('Enable Codex memories', 'Create memories from chats on Local and use them to personalize future chats on Local.', toggle('Enable Codex memories', !!data.memories?.enabled, v => runtime('memories.generate_memories', v)));
  row('Allow memories from tool-assisted chats', 'Generate memories from chats that used MCP tools or web search.', toggle('Allow memories from tool-assisted chats', !!data.memories?.allowTools, v => runtime('memories.no_memories_if_mcp_or_web_search', !v)));
  const reset = action('Delete', 'memoryReset'); reset.className = 'danger'; row('Delete Codex memories', 'Delete all Codex memories for Local.', reset);
 }
 if (section === 'usage') {
  heading('General usage limits'); const u = data.usage;
  function usageRow(title, description, remaining) { const c = el('div', null, 'control'), bar = el('progress'); bar.max = 100; bar.value = Math.max(0, Math.min(100, remaining)); bar.setAttribute('aria-label', title); c.append(bar, el('span', Math.round(remaining) + (title.startsWith('Monthly') ? '% remaining' : '% left'), 'usage-value')); row(title, description, c); }
  if (u?.monthly && Number.isFinite(u.monthly.used) && Number.isFinite(u.monthly.limit)) { const m = u.monthly; const f = new Intl.NumberFormat('en-US', { maximumFractionDigits: m.balanceUnit === 'usd' ? 2 : 0 }); usageRow('Monthly usage limit', f.format(m.used) + ' of ' + f.format(m.limit) + (m.balanceUnit === 'usd' ? ' USD used' : ' credits used'), m.remainingPercent); }
  else row('Monthly usage limit', 'Not provided by this account response.');
  for (const w of u?.windows || []) { const date = w.resetsAt ? new Date(w.resetsAt * 1000) : null; usageRow(w.label === 'Weekly' ? 'Weekly usage limit' : w.label + ' usage limit', date && Number.isFinite(date.getTime()) ? 'Resets ' + date.toLocaleString('en-GB', { hour12: false }) : 'Reset time unavailable', w.remainingPercent); }
  if (u?.error) $('content').append(el('p', u.error, 'empty')); row('Manage usage', 'Open your account to manage plan and usage options.', action('Open account', 'account'));
 }
 if (['mcp','hooks','plugins'].includes(section)) { row('Configuration', 'Read from this runtime. Open config.toml to edit configuration that this client does not yet manage.', action('Open config.toml', 'config')); for (const item of data.rows || []) row(item.name || 'Unnamed', item.detail, el('span', item.status)); if (!data.rows?.length) $('content').append(el('div', 'No entries returned by the current runtime.', 'empty')); }
 if (section === 'account') { row(data.account?.email || 'ChatGPT account', data.account?.workspaceName || data.account?.plan || 'Not signed in', action('Open account ↗', 'account')); }
}
window.addEventListener('message', ({ data: m }) => { if (m.type === 'settings' && sections[m.section]) render(m.section, m.data); if (m.type === 'loading' && sections[m.section]) { $('title').textContent = sections[m.section][0]; $('subtitle').textContent = sections[m.section][1]; $('status').textContent = 'Loading…'; $('content').replaceChildren(); } if (m.type === 'notice') $('status').textContent = m.message; if (m.type === 'failure') $('status').textContent = m.message; if (m.type === 'instructionsSaved') { version = m.version; if (data.instructions) data.instructions = { version, text: $('instructions').value }; $('status').textContent = 'Instructions saved.'; } });
emit('ready');
