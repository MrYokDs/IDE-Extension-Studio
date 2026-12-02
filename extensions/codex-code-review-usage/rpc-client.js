'use strict';
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
class CodexRPC extends EventEmitter {
  constructor(executable, options = {}) { super(); this.executable = executable; this.options = options; this.pending = new Map(); this.serverRequests = new Set(); this.sequence = 0; this.closed = false; }
  async start() {
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const child = this.child = (this.options.spawn || spawn)(this.executable, ['app-server'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      const decoder = new StringDecoder('utf8'); let buffer = '';
      child.stderr.on('data', () => {}); // Runtime stderr can contain private state: never forward to webviews/logs.
      child.on('error', () => this.close(new Error('Codex runtime could not start.')));
      child.on('close', () => this.close(new Error('Codex runtime disconnected.')));
      child.stdout.on('data', bytes => {
        buffer += decoder.write(bytes);
        if (Buffer.byteLength(buffer) > 32 * 1024 * 1024) return this.close(new Error('Codex response exceeded the size limit.'));
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
          let message; try { message = JSON.parse(line); } catch { continue; }
          if (message.method) {
            if (message.id != null) {
              this.serverRequests.add(message.id);
              if (this.listenerCount('request')) this.emit('request', message);
              else this.respond(message.id, null, { code: -32601, message: 'Client does not support this request.' });
            } else this.emit('notification', message);
          } else if (message.id != null) {
            const request = this.pending.get(message.id); if (!request) continue;
            this.pending.delete(message.id); clearTimeout(request.timer);
            if (message.error) {
              const ownership = /another app|another client|already.*(?:running|owned|active writer)|ownership|lease.*held/i.test(String(message.error.message || ''));
              const error = new Error(ownership ? 'This chat is open in another app. Stop or close it there, then retry here. It was not taken over.' : `Codex ${request.method} failed (${message.error.code ?? 'runtime error'}).`);
              error.code = message.error.code; if (ownership) error.kind = 'externalOwner'; request.reject(error);
            }
            else request.resolve(message.result);
          }
        }
      });
      await this.request('initialize', { clientInfo: { name: 'code_review_usage_chat', title: 'Codex Code Review & Usage', version: require('./package.json').version }, capabilities: { experimentalApi: true } });
      this.write({ method: 'initialized' });
      return this;
    })();
    return this.starting;
  }
  write(message) { if (this.closed || !this.child?.stdin?.writable) throw Error('Codex runtime is not connected.'); this.child.stdin.write(JSON.stringify(message) + '\n'); }
  request(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(Error('Codex runtime is not connected.'));
      const id = ++this.sequence;
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error(`Codex ${method} timed out.`)); }, this.options.timeoutMs || 30000);
      this.pending.set(id, { method, resolve, reject, timer });
      try { this.write({ id, method, params }); } catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  respond(id, result, error) { if (!this.serverRequests.delete(id)) return false; this.write(error ? { id, error } : { id, result }); return true; }
  close(error = new Error('Codex connection closed.')) {
    if (this.closed) return;
    this.closed = true;
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(error); }
    this.pending.clear(); this.serverRequests.clear();
    this.child?.stdin?.end(); this.child?.kill(); this.emit('disconnect');
  }
}
module.exports = { CodexRPC };
