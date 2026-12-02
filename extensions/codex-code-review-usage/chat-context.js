'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const excluded = label => /(?:^|\/)(?:\.git|node_modules|\.env(?:\..*)?|\.aws|\.ssh|\.codex|diagnostics|archive|releases|graphify-out)(?:\/|$)/i.test(label) || /(?:^|\/)(?:auth|credentials|secrets)\.json$/i.test(label) || /\.(?:pem|key|pfx|p12)$/i.test(label);
class ContextPicker {
  constructor(vscode) { this.vscode = vscode; this.candidates = new Map(); this.serial = 0; }
  async query(text) {
    const serial = ++this.serial;
    if (!this.vscode.workspace.isTrusted || typeof text !== 'string' || text.length > 120) return [];
    const scope = (this.vscode.workspace.workspaceFolders || []).map(f => f.uri.fsPath).join('|');
    if (!this.fileCache || scope !== this.cacheScope || Date.now() - this.cacheAt > 5000) {
      this.cacheScope = scope; this.cacheAt = Date.now(); this.fileCache = this.vscode.workspace.findFiles('**/*', '**/{.git,node_modules,.tools,diagnostics,archive,releases,graphify-out}/**', 5000);
    }
    let files; try { files = await this.fileCache; } catch (error) { this.fileCache = null; throw error; }
    if (serial !== this.serial) return [];
    const query = text.toLowerCase(); this.candidates.clear(); const result = [];
    for (const uri of files) {
      const folder = this.vscode.workspace.getWorkspaceFolder(uri); if (!folder || uri.scheme !== 'file') continue;
      const label = path.relative(folder.uri.fsPath, uri.fsPath).replaceAll('\\', '/');
      if (!label || label.startsWith('../') || excluded(label) || !label.toLowerCase().includes(query)) continue;
      const id = randomUUID(); this.candidates.set(id, { uri, folder }); result.push({ id, label }); if (result.length === 40) break;
    }
    return result;
  }
  async select(id) {
    const candidate = this.candidates.get(id);
    if (!candidate || !this.vscode.workspace.isTrusted) throw Error('Choose a current workspace file suggestion.');
    const current = this.vscode.workspace.getWorkspaceFolder(candidate.uri);
    if (!current) throw Error('The selected workspace folder is no longer open.');
    const root = await fs.realpath(current.uri.fsPath), filename = await fs.realpath(candidate.uri.fsPath);
    const relative = path.relative(root, filename);
    if (!relative || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) || excluded(relative.replaceAll('\\','/'))) throw Error('The selected file resolves outside the allowed workspace context.');
    const file = await fs.open(filename, 'r');
    try {
      const stat = await file.stat(); if (!stat.isFile() || stat.size > 256 * 1024) throw Error('Select a UTF-8 text file smaller than 256 KB.');
      const bytes = Buffer.alloc(256 * 1024 + 1); const { bytesRead } = await file.read(bytes, 0, bytes.length, 0); const content = bytes.subarray(0, bytesRead);
      if (bytesRead > 256 * 1024 || content.includes(0)) throw Error('Select a UTF-8 text file smaller than 256 KB.');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(content);
      return { id: randomUUID(), kind: 'text', label: relative.replaceAll('\\','/'), text: text.slice(0,60000) };
    } finally { await file.close(); }
  }
}
module.exports = { ContextPicker };
