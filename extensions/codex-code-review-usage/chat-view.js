'use strict';
const { randomBytes } = require('node:crypto');
const { ChatService } = require('./chat-service');
function installCodexChat(vscode, context, options = {}) {
  let view, timer, disposed = false, attached = '';
  const folders = () => (vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath);
  const service = options.service || new ChatService({
    executable: () => vscode.workspace.getConfiguration('codexChat').get('executable', ''),
    workspaceFolders: folders, folders: () => vscode.workspace.getConfiguration('codexProjects').get('scope', 'all') === 'workspace' ? folders() : null,
    trusted: () => vscode.workspace.isTrusted,
    reviewInstructions: () => {
      if (!vscode.workspace.getConfiguration('codexReview').get('enabled', true)) return '';
      const helper = vscode.Uri.joinPath(context.extensionUri, 'batch.js').fsPath;
      return `For each requested code/file change, preserve an immutable before/after review batch for the IDE. Before editing any file, run node ${JSON.stringify(helper)} begin . UNIQUE_BATCH_ID "Review title" RELATIVE_FILE_PATH... from the workspace root. Include every intended added, modified or deleted text file, at most 200 per batch. Use distinct IDs. After edits and validation, run node ${JSON.stringify(helper)} publish . UNIQUE_BATCH_ID. Never invent before snapshots after editing or modify published snapshots. The IDE opens surviving files in pinned, filename-only single-column diff tabs. Do not add Accept/Reject, CodeLens or hunk controls. If Node or the helper is unavailable, explain that review snapshots could not be captured; do not pretend auto-review succeeded.`;
    },
    openLogin: url => vscode.env.openExternal(vscode.Uri.parse(url)),
    approve: async (method, params) => {
      const details = method.includes('commandExecution') ? [params.command, params.cwd, params.reason].filter(Boolean).join('\n') : (params.reason || 'Allow the file changes requested by Codex?');
      const result = await vscode.window.showWarningMessage(`Codex requests ${method.includes('commandExecution') ? 'command execution' : 'file changes'}`, { modal: true, detail: String(details).slice(0, 12000) }, 'Allow once', 'Deny');
      return result === 'Allow once' ? 'accept' : 'decline';
    },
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
  const update = () => { if (timer) return; timer = setTimeout(() => { timer = null; post({ type: 'state', state: service.snapshot() }); }, 60); };
  service.on('update', update);
  service.on('notice', message => post({ type: 'error', message }));
  service.on('login', async result => { post({ type: result.success ? 'notice' : 'error', message: result.success ? 'Signed in.' : 'Sign-in was not completed.' }); if (result.success) { try { await service.refresh(); } catch (e) { post({ type: 'error', message: e.message }); } } });
  const refresh = async () => { if (!vscode.workspace.isTrusted) throw Error('Trust the workspace to connect Codex Chat.'); await service.refresh(); update(); };
  const addContext = async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.scheme !== 'file') throw Error('Select an open file first.');
    const text = editor.selection.isEmpty ? editor.document.getText().slice(0, 60000) : editor.document.getText(editor.selection).slice(0, 60000);
    attached = `${vscode.workspace.asRelativePath(editor.document.uri)}\n${text}`;
    post({ type: 'attachment', label: vscode.workspace.asRelativePath(editor.document.uri) });
  };
  const provider = {
    resolveWebviewView(next) {
      view = next;
      const media = vscode.Uri.joinPath(context.extensionUri, 'media');
      view.webview.options = { enableScripts: true, localResourceRoots: [media] };
      const nonce = randomBytes(24).toString('base64');
      const script = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.js'));
      const style = view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'chat.css'));
      view.webview.html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${view.webview.cspSource}; img-src ${view.webview.cspSource};"><link href="${style}" rel="stylesheet"></head><body><header><strong>Codex Chat</strong><nav><button id="history" title="Projects & chats">☰</button><button id="refresh" title="Refresh">↻</button><button id="settings" title="Settings">⚙</button><button id="new" title="New chat">＋</button></nav></header><section id="account"><span id="plan">Not connected</span><button id="login">Sign in with ChatGPT</button></section><div id="notice" role="status"></div><section id="projects"><h3>Projects</h3><div id="groups"></div></section><main id="messages" aria-live="polite"><div id="welcome">What shall we work on?</div></main><section id="composer"><div id="working">Work locally <span id="folder"></span></div><div id="attachment" hidden></div><textarea id="input" aria-label="Message Codex" placeholder="Ask Codex to work on this project…"></textarea><footer><button id="attach" title="Add selected code or active file">＋</button><select id="permissions" aria-label="Permissions"><option value="workspace-write">Ask for approval</option value="read-only">Read only</option></select><select id="model" aria-label="Model"></select><select id="effort" aria-label="Reasoning effort"></select><label><input type="checkbox" id="context"> IDE context</label><button id="send" title="Send message">↑</button><button id="stop" hidden title="Stop task">■</button></footer><small>Sending messages uses your account’s model quota. Commands may require approval.</small></section><script nonce="${nonce}" src="${script}"></script></body></html>`;
      context.subscriptions.push(view.webview.onDidReceiveMessage(async message => {
        if (!message || typeof message.type !== 'string') return;
        try {
          switch (message.type) {
            case 'ready': case 'refresh': await refresh(); break;
            case 'login': await service.login(); break;
            case 'new': await service.newChat(); break;
            case 'older': await service.older(); break;
            case 'open': if (typeof message.id === 'string') await service.openThread(message.id); break;
            case 'send': {
              let ideContext = attached;
              const editor = vscode.window.activeTextEditor;
              if (message.context === true && editor?.document.uri.scheme === 'file' && !editor.selection.isEmpty) ideContext += `\n${vscode.workspace.asRelativePath(editor.document.uri)}\n${editor.document.getText(editor.selection).slice(0, 30000)}`;
              await service.send({ text: message.text, model: message.model, effort: message.effort, mode: message.mode, context: ideContext });
              attached = ''; post({ type: 'sent' }); break;
            }
            case 'stop': await service.stop(); break;
            case 'attach': await addContext(); break;
            case 'detach': attached = ''; post({ type: 'attachment', label: '' }); break;
            case 'settings': await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:code-review-tools.code-review-usage'); break;
          }
        } catch (error) { post({ type: 'error', message: error.message || 'Codex request failed.' }); }
      }));
    }
  };
  context.subscriptions.push(vscode.window.registerWebviewViewProvider('codexChat.sidebar', provider, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand('codexChat.open', () => vscode.commands.executeCommand('codexChat.sidebar.focus')),
    vscode.commands.registerCommand('codexChat.new', async () => { await service.newChat(); await vscode.commands.executeCommand('codexChat.sidebar.focus'); }),
    vscode.commands.registerCommand('codexChat.addContext', async () => { await vscode.commands.executeCommand('codexChat.sidebar.focus'); try { await addContext(); } catch (e) { vscode.window.showErrorMessage(e.message); } }),
    vscode.commands.registerCommand('codexChat.openThread', async item => { await vscode.commands.executeCommand('codexChat.sidebar.focus'); await refresh(); await service.openThread(typeof item === 'string' ? item : item.id); }),
    { dispose() { disposed = true; clearTimeout(timer); service.dispose(); } });
  return service;
}
module.exports = { installCodexChat };
