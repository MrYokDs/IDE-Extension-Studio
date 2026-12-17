'use strict';
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ChatService } = require('./chat-service');
const { Dictation } = require('./dictation');
const { Settings } = require('./settings');
const { imageData } = require('./chat-images');
const { ContextPicker } = require('./chat-context');
const { elicit } = require('./chat-elicitation');
const { QueueRecovery } = require('./chat-recovery');
const { probeThreadWriter } = require('./chat-ownership');
const { runtimeForIDE } = require('./runtime');
function imageAttachment(data, label = 'Image') {
  return { id: randomBytes(8).toString('hex'), kind: 'image', label: String(label).slice(0, 200), data: imageData(data) };
}
async function readLimitedFile(filename, maximum) {
  const chunks = []; let length = 0;
  for await (const chunk of fs.createReadStream(filename)) { length += chunk.length; if (length > maximum) throw Error('The selected file exceeds the attachment size limit.'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
function installCodexChat(vscode, context, options = {}) {
  let view, timer, disposed = false, attachments = [], ready = false;
  const pendingActions = []; let settings; let recoveryRecord = null, recoveryKey;
  const contextPicker = new ContextPicker(vscode);
  const folders = () => (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath);
  const service = options.service || new ChatService({
    confirmPermissionMode: async policy => await vscode.window.showWarningMessage(policy.mode === 'full-access' ? 'Enable Full access for Codex?' : 'Use permissions from config.toml?', { modal: true, detail: policy.summary + '\n\nThis applies to later tasks in this workspace for this IDE session. It does not bypass operating-system or organization restrictions.' }, 'Use this mode') === 'Use this mode',
    chatPreferences: () => settings?.preferences() || {},
    executable: () => vscode.workspace.getConfiguration('codexChat').get('executable', ''),
    workspaceFolders: folders, folders: () => vscode.workspace.getConfiguration('codexProjects').get('scope', 'all') === 'workspace' ? folders() : null,
    trusted: () => vscode.workspace.isTrusted,
    reviewInstructions: () => {
      if (!vscode.workspace.getConfiguration('codexReview').get('enabled', true)) return '';
      const helper = vscode.Uri.joinPath(context.extensionUri, 'batch.js').fsPath;
      return `For each requested code/file change, preserve an immutable before/after review batch for the IDE. Before editing any file, run node ${JSON.stringify(helper)} begin . UNIQUE_BATCH_ID "Review title" RELATIVE_FILE_PATH... from the workspace root. Include every intended added, modified or deleted text file, at most 200 per batch. Use distinct IDs. After edits and validation, run node ${JSON.stringify(helper)} publish . UNIQUE_BATCH_ID. Never invent before snapshots after editing or modify published snapshots. The IDE opens surviving files in pinned, filename-only single-column diff tabs. Do not add Accept/Reject, CodeLens or hunk controls. If Node or the helper is unavailable, explain that review snapshots could not be captured; do not pretend auto-review succeeded.`;
    },
    openLogin: url => vscode.env.openExternal(vscode.Uri.parse(url)),
    probeOwnership: id => probeThreadWriter(runtimeForIDE(vscode), id),
    elicit: params => elicit(vscode, params),
    approve: async (method, params) => {
      const changes = service.items.find(item => item.id === params.itemId)?.changes || [];
      const details = method.includes('commandExecution') ? [params.command, params.cwd, params.reason].filter(Boolean).join('\n') : [params.reason || 'Allow the file changes requested by Codex?', ...changes.map(change => change.path)].join('\n');
      const result = await vscode.window.showWarningMessage(`Codex requests ${method.includes('commandExecution') ? 'command execution' : 'file changes'}`, { modal: true, detail: String(details).slice(0, 12000) }, 'Allow once', 'Deny');
      return result === 'Allow once' ? 'accept' : 'decline';
    },
    approvePermissions: async (permissions, params) => await vscode.window.showWarningMessage('Codex requests additional permissions for this turn', { modal: true, detail: `${params.reason || ''}\nWorking folder: ${params.cwd || ''}\n${JSON.stringify(permissions, null, 2)}` }, 'Allow for this turn', 'Deny') === 'Allow for this turn',
    ask: async questions => {
      const answers = {};
      for (const q of questions.slice(0, 8)) {
        if (typeof q.id !== 'string') continue;
        const chosen = q.options?.length ? await vscode.window.showQuickPick(q.options.map(o => ({ label: o.label, description: o.description })), { title: q.header, placeHolder: q.question }) : null;
        const value = q.options?.length ? chosen?.label : await vscode.window.showInputBox({ title: q.header, prompt: q.question, password: !!q.isSecret });
        answers[q.id] = { answers: value == null ? [] : [value] };
      }
      return answers;
    }
  });
  const post = message => { if (!disposed && view) view.webview.postMessage(message); };
  settings = new Settings(vscode, context, service);
  settings.on('preferences', preferences => post({ type: 'preferences', preferences }));
  const dictation = new Dictation(vscode);
  dictation.on('state', state => post({ type: 'dictation', ...state }));
  dictation.on('transcript', text => post({ type: 'dictationTranscript', text }));
  dictation.on('failure', message => post({ type: 'error', message }));
  const postAttachments = () => post({ type: 'attachments', items: attachments.map(a => ({ id: a.id, label: a.label, kind: a.kind, ...(a.kind === 'image' ? { preview: a.data } : {}) })) });
  const addAttachment = attachment => {
    if (attachments.length >= 8) throw Error('Attach at most eight files or images.');
    if (attachment.kind === 'text' && attachments.filter(a => a.kind === 'text').reduce((n, a) => n + a.text.length, attachment.text.length) > 60000) throw Error('Text attachments exceed 60,000 characters. Attach fewer files or select smaller excerpts.');
    const images = [...attachments, attachment].filter(a => a.kind === 'image');
    if (images.length > 4 || images.reduce((n, a) => n + a.data.length, 0) > 20 * 1024 * 1024) throw Error('Attach up to four images, 15 MB total.');
    attachments.push(attachment); postAttachments();
  };
  const recovery = new QueueRecovery(context.secrets, folders);
  const update = () => { if (recoveryKey && recovery.key(service) === recoveryKey && !recoveryRecord) recovery.save(service).catch(() => post({type:'notice',message:'Queue recovery could not be saved; keep this window open.'})); if (timer) return; timer = setTimeout(() => { timer = null; post({ type: 'state', state: service.snapshot() }); }, 60); };
  service.on('update', update);
  service.on('permissionMode', mode => post({ type: 'permissionMode', mode }));
  service.on('notice', message => post({ type: 'notice', message }));
  service.on('login', async result => { post({ type: result.success ? 'notice' : 'error', message: result.success ? 'Signed in.' : 'Sign-in was not completed.' }); if (result.success) { try { await service.refresh(); } catch (e) { post({ type: 'error', message: e.message }); } } });
  const refresh = async () => {
    if (!vscode.workspace.isTrusted) throw Error('Trust the workspace to connect Codex Chat.');
    await service.refresh();
    if (service.thread && !service.busy && !service.queue?.length) await service.openThread(service.thread.id);
    const key = recovery.key(service);
    if (key !== recoveryKey) {
      recoveryKey = key;
      try { recoveryRecord = await recovery.load(service); }
      catch { recoveryRecord = null; post({type:'notice',message:'Queue recovery storage is unavailable. Chat still works; keep pending follow-ups in this window.'}); }
      post({type:'recovery',count:recoveryRecord?.queue.length || 0});
    }
    update();
  };
  const addContext = async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.scheme !== 'file') throw Error('Select an open file first.');
    const text = editor.selection.isEmpty ? editor.document.getText().slice(0, 60000) : editor.document.getText(editor.selection).slice(0, 60000);
    const label = vscode.workspace.getWorkspaceFolder(editor.document.uri) ? vscode.workspace.asRelativePath(editor.document.uri) : path.basename(editor.document.uri.fsPath);
    addAttachment({ id: randomBytes(8).toString('hex'), kind: 'text', label, text });
  };
  const attachFiles = async images => {
    const files = await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFolders: false, openLabel: images ? 'Attach images' : 'Attach text files', ...(images ? { filters: { Images: ['png', 'jpg', 'jpeg', 'gif', 'webp'] } } : {}) });
    if (!files) return;
    if (files.length + attachments.length > 8) throw Error('Attach at most eight files or images.');
    for (const file of files) {
      if (file.scheme !== 'file') throw Error('Only local file attachments are supported.');
      const bytes = await readLimitedFile(file.fsPath, images ? 5 * 1024 * 1024 : 256 * 1024);
      if (images) {
        const mime = bytes[0] === 137 ? 'png' : bytes[0] === 255 ? 'jpeg' : bytes[0] === 71 ? 'gif' : 'webp';
        addAttachment(imageAttachment(`data:image/${mime};base64,${bytes.toString('base64')}`, path.basename(file.fsPath)));
      } else {
        if (bytes.includes(0)) throw Error('Choose a UTF-8 text file, or use Attach images.');
        const decoded = new TextDecoder('utf8', { fatal: true }).decode(bytes);
        const text = decoded.slice(0, 60000);
        addAttachment({ id: randomBytes(8).toString('hex'), kind: 'text', label: path.basename(file.fsPath) + (decoded.length > text.length ? ' (excerpt)' : ''), text });
      }
    }
  };
  const threadMenu = async id => {
    if (!service.threads.has(id)) throw Error('Refresh and select a listed chat.');
    const choice = await vscode.window.showQuickPick(['Rename chat', 'Branch chat', 'Archive chat'], { title: service.threads.get(id).name });
    if (choice === 'Branch chat') await service.branch(id);
    if (choice === 'Rename chat') { const name = await vscode.window.showInputBox({ title: 'Rename chat', value: service.threads.get(id).name, validateInput: text => text.trim() && text.length <= 200 ? null : 'Enter 1–200 characters.' }); if (name) await service.rename(id, name); }
    if (choice === 'Archive chat' && await vscode.window.showWarningMessage('Archive this chat? It remains available in the runtime’s archived history.', { modal: true }, 'Archive') === 'Archive') { const current = service.thread?.id === id; await service.archive(id); if (current) post({ type: 'home' }); }
  };
  const provider = {
    resolveWebviewView(next) {
      view = next; ready = false;
      const media = vscode.Uri.joinPath(context.extensionUri, 'media');
      view.webview.options = { enableScripts: true, localResourceRoots: [media] };
      const nonce = randomBytes(24).toString('base64');
      const script = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.js'));
      const style = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.css'));
      view.webview.html = fs.readFileSync(path.join(__dirname, 'media/chat.html'), 'utf8')
        .replaceAll('{{nonce}}', nonce).replaceAll('{{cspSource}}', view.webview.cspSource)
        .replaceAll('{{style}}', String(style)).replaceAll('{{script}}', String(script));
      context.subscriptions.push(view.webview.onDidReceiveMessage(async message => {
        if (!message || typeof message.type !== 'string') return;
        try {
          switch (message.type) {
            case 'ready':
              ready = true;
              post({ type: 'preferences', preferences: settings.preferences() });
              for (const action of pendingActions.splice(0)) post({ type: 'toolbar', action });
              try { await refresh(); postAttachments(); }
              finally {
                post({ type: 'state', state: service.snapshot() });
                post({ type: 'startupComplete' });
              }
              break;
            case 'refresh': await refresh(); postAttachments(); break;
            case 'dictationStart': {
              if (!vscode.workspace.isTrusted || !service.account) throw Error('Trust the workspace and sign in to dictate.');
              if (dictation.phase !== 'idle') break;
              const answer = await vscode.window.showInformationMessage('Start microphone dictation?', { modal: true, detail: 'Codex Audio captures up to 60 seconds locally. Stop sends this audio to ChatGPT for transcription using your signed-in account. Cancel discards it. The transcript is inserted as a draft and is not sent as a chat. Service limits may apply; no separate paid API key is used.' }, 'Start recording');
              if (answer === 'Start recording') await dictation.start(); break;
            }
            case 'dictationStop': await dictation.stop(); break;
            case 'dictationCancel': await dictation.cancel(); break;
            case 'login':
              post({ type: 'loginLaunching', active: true });
              try { await service.login(); }
              finally { post({ type: 'loginLaunching', active: false }); }
              break;
            case 'new': await service.newChat(); break;
            case 'older': await service.older(); break;
            case 'open': if (typeof message.id === 'string') await service.openThread(message.id); break;
            case 'threadMenu': if (typeof message.id === 'string') await threadMenu(message.id); break;
            case 'branchChat':
              if (typeof message.threadId !== 'string' || typeof message.turnId !== 'string') throw Error('Choose a completed answer to branch.');
              await service.branch(message.threadId, message.turnId); break;
            case 'archivedChats':
              if (!Number.isSafeInteger(message.requestId)) break;
              post({ type:'archivedChats', requestId:message.requestId, rows:await service.archivedChats() }); break;
            case 'restoreArchived':
              if (typeof message.id !== 'string' || !Number.isSafeInteger(message.requestId)) break;
              await service.restoreArchived(message.id);
              post({ type:'archivedChats', requestId:message.requestId, rows:await service.archivedChats() }); break;
            case 'mentionQuery': {
              const items = await contextPicker.query(message.query);
              post({type:'mentionResults',requestId:message.requestId,items}); break;
            }
            case 'attachMention': addAttachment(await contextPicker.select(message.id)); break;
            case 'implementPlan': {
              if (!service.items.some(i=>i.id===message.itemId && i.type==='plan' && i.text?.trim()) || service.externalActive) throw Error('Choose a current proposed plan in an idle chat.');
              service.selectCollaborationMode('default');
              await service.send({text:'Implement the proposed plan.',model:message.model,effort:message.effort,mode:message.mode,collaboration:'default'}); break;
            }
            case 'setCollaborationMode': service.selectCollaborationMode(message.mode); break;
            case 'restoreQueue': {
              await recovery.restore(service,recoveryRecord); recoveryRecord=null;
              await recovery.save(service); post({type:'recovery',count:0}); break;
            }
            case 'discardRecovery': await recovery.discard(service); recoveryRecord=null; post({type:'recovery',count:0}); break;
            case 'selectPermissionMode': await service.selectPermissionMode(message.mode); break;
            case 'selectModel': if (typeof message.model === 'string') service.selectModel(message.model); break;
            case 'removeQueued': service.removeQueued(message.id); break;
            case 'resumeQueue': await service.resumeQueue(); break;
            case 'send': {
              const match = typeof message.text === 'string' && message.text.trim().match(/^\/(plan|code|compact|review|new|settings|help)(?:\s+([\s\S]*))?$/);
              if (match) {
                const command=match[1], argument=match[2]?.trim() || '';
                if(argument && !['plan','code'].includes(command)) throw Error('This slash command does not accept arguments.');
                if (command==='plan' || command==='code') { service.selectCollaborationMode(command==='plan'?'plan':'default'); message.collaboration=service.collaborationMode; if(argument)message.text=argument; }
                if (!argument || !['plan','code'].includes(command)) {
                  if (command==='compact') await service.compact();
                  else if(command==='review') { if(argument)throw Error('Use /review without arguments to review uncommitted changes.'); await service.review(); }
                  else if(command==='new') await service.newChat();
                  else if(command==='settings') settings.open();
                  else if(command==='help') post({type:'notice',message:'/plan [prompt], /code [prompt], /review, /compact, /new, /settings. Use @ to select workspace file context. Plan mode does not change sandbox permissions.'});
                  post({type:'sent',localCommand:true}); break;
                }
              }
              const selected = [...attachments];
              let ideContext = selected.filter(a => a.kind === 'text').map(a => `${a.label}\n${a.text}`).join('\n\n').slice(0, 60000);
              const editor = vscode.window.activeTextEditor;
              if (message.context === true && editor?.document.uri.scheme === 'file' && !editor.selection.isEmpty) ideContext += `\n${vscode.workspace.asRelativePath(editor.document.uri)}\n${editor.document.getText(editor.selection).slice(0, 30000)}`;
              const input = { text: message.text, model: message.model, effort: message.effort, mode: message.mode, collaboration: service.collaborationMode || 'default', context: ideContext, images: selected.filter(a => a.kind === 'image').map(a => a.data) };
              if (message.newThread === true && !service.busy) await service.newChat();
              const queued = service.busy;
              if (queued && message.followUp === 'steer') await service.steer(input); else if (queued && message.followUp === 'interrupt') await service.interruptFollowUp(input); else if (queued) service.enqueue(input); else if (input.text.trim() === '/review') await service.review(); else await service.send(input);
              const sent = new Set(selected.map(a => a.id)); attachments = attachments.filter(a => !sent.has(a.id)); postAttachments();
              post({ type: 'sent', queued: queued && message.followUp !== 'steer' }); break;
            }
            case 'stop': await service.stop(); break;
            case 'attach': await addContext(); break;
            case 'attachFiles': await attachFiles(false); break;
            case 'attachImages': await attachFiles(true); break;
            case 'loadHistoryImage': {
              if (typeof message.requestId !== 'string' || message.requestId.length > 80) break;
              try {
                const data = await service.historyImage(message.threadId, message.itemId, message.index);
                if (service.thread?.id === message.threadId) post({ type: 'historyImage', threadId: message.threadId, itemId: message.itemId, index: message.index, requestId: message.requestId, data });
              } catch { post({ type: 'historyImage', threadId: message.threadId, itemId: message.itemId, index: message.index, requestId: message.requestId, error: 'Original image unavailable on this computer, unsupported, or larger than 5 MB.' }); }
              break;
            }
            case 'pasteImage': addAttachment(imageAttachment(message.data, message.name)); break;
            case 'detach': attachments = typeof message.id === 'string' ? attachments.filter(a => a.id !== message.id) : []; postAttachments(); break;
            case 'copy': if (typeof message.text === 'string' && message.text.length <= 500000) await vscode.env.clipboard.writeText(message.text); break;
            case 'openLink': { const url = new URL(message.url); if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) await vscode.env.openExternal(vscode.Uri.parse(url.toString())); break; }
            case 'settingsAction': {
              if (message.action === 'codex') settings.open();
              if (message.action === 'workspace') await vscode.commands.executeCommand('workbench.action.openWorkspaceSettings', '@ext:code-review-tools.code-review-usage');
              if (message.action === 'shortcuts') await vscode.commands.executeCommand('workbench.action.openGlobalKeybindings', 'codexChat');
              if (message.action === 'runtimeConfig') await settings.openConfig();
              if (message.action === 'login') await service.login();
              if (message.action === 'logout' && await vscode.window.showWarningMessage('Sign out of the shared Codex runtime?', { modal: true, detail: 'Other Codex clients using this sign-in may also be signed out.' }, 'Sign out') === 'Sign out') await service.logout();
              break;
            }
          }
        } catch (error) { post({ type: 'error', message: error.message || 'Codex request failed.' }); }
      }));
    }
  };
  context.subscriptions.push(vscode.window.registerWebviewViewProvider('codexChat.sidebar', provider, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('codexChat.open', () => vscode.commands.executeCommand('codexChat.sidebar.focus')),
    ...['search', 'refresh', 'settings', 'new'].map(action => vscode.commands.registerCommand(`codexChat.${action}`, async () => {
      await vscode.commands.executeCommand('codexChat.sidebar.focus');
      if (ready) post({ type: 'toolbar', action }); else if (!pendingActions.includes(action)) pendingActions.push(action);
    })),
    vscode.commands.registerCommand('codexChat.addContext', async () => { await vscode.commands.executeCommand('codexChat.sidebar.focus'); try { await addContext(); } catch (e) { vscode.window.showErrorMessage(e.message); } }),
    vscode.commands.registerCommand('codexChat.openThread', async item => { await vscode.commands.executeCommand('codexChat.sidebar.focus'); await refresh(); await service.openThread(typeof item === 'string' ? item : item.id); }),
    { dispose() { disposed = true; clearTimeout(timer); dictation.dispose(); settings.dispose(); service.dispose(); } });
  return service;
}
module.exports = { installCodexChat, imageAttachment };
