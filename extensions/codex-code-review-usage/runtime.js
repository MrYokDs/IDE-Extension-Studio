'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
let cached;
function resolveRuntime(options = {}) {
  const exists = options.exists || fs.existsSync;
  if (options.executable) {
    if (!path.isAbsolute(options.executable) || !exists(options.executable)) throw Error('Configure an existing absolute Codex executable path.');
    return options.executable;
  }
  if (!options.exists && cached && exists(cached)) return cached;
  const platform = options.platform || process.platform;
  const candidates = [];
  if (platform === 'win32' && !options.exists) {
    try {
      const shell = path.join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
      const install = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', '(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation)'], { encoding: 'utf8', timeout: 8000, windowsHide: true }).trim();
      if (install) candidates.push(path.join(install, 'app/resources/codex.exe'));
    } catch { /* An independently installed CLI is also supported. */ }
  }
  if (platform === 'darwin') candidates.push('/Applications/Codex.app/Contents/Resources/codex');
  for (const dir of (options.searchPath ?? process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    if (!path.isAbsolute(dir)) continue;
    candidates.push(path.join(dir, platform === 'win32' ? 'codex.exe' : 'codex'));
    candidates.push(path.join(dir, 'node_modules/@openai/codex/vendor', `${platform === 'win32' ? 'x86_64-pc-windows-msvc' : platform === 'darwin' ? 'aarch64-apple-darwin' : 'x86_64-unknown-linux-musl'}/codex/${platform === 'win32' ? 'codex.exe' : 'codex'}`));
  }
  const result = candidates.find(exists);
  if (!result) throw Error('Codex runtime not found. Install the Codex desktop app or configure Codex Chat: Executable with a standalone Codex CLI binary.');
  if (!options.exists) cached = result;
  return result;
}
function runtimeForIDE(vscode) {
  return resolveRuntime({ executable: vscode.workspace.getConfiguration('codexChat').get('executable', '') });
}
function codexHome() { return process.env.CODEX_HOME || path.join(os.homedir(), '.codex'); }
module.exports = { resolveRuntime, runtimeForIDE, codexHome };
