'use strict';
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { readCodexCredentials } = require('./codex-auth');
const { resolveRuntime } = require('./runtime');
const { usageFetchForIDE } = require('./proxy-transport');
const MICROPHONE = '_codex.microphone.';
function wav(pcm, rate) {
  if (!Buffer.isBuffer(pcm) || pcm.length < 2 || pcm.length % 2 || pcm.length > 4 * 1024 * 1024 || !Number.isInteger(rate) || rate < 8000 || rate > 96000) throw Error('Invalid or oversized microphone audio.');
  const header = Buffer.alloc(44); header.write('RIFF'); header.writeUInt32LE(pcm.length + 36, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(pcm.length, 40); return Buffer.concat([header, pcm]);
}
async function transcribe(audio, credentials, options = {}) {
  const { token, accountId } = credentials || {};
  if (typeof token !== 'string' || !token || typeof accountId !== 'string' || !accountId) throw Error('Sign in with ChatGPT before dictating.');
  let claim; try { claim = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'))['https://api.openai.com/auth']?.chatgpt_account_id; } catch {}
  if (claim && claim !== accountId) throw Error('Codex workspace routing changed. Sign in again.');
  const boundary = '----review-usage-' + randomUUID();
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="dictation.wav"\r\nContent-Type: audio/wav\r\n\r\n`), audio, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  let response;
  try { response = await (options.fetch || globalThis.fetch)(new URL('https://chatgpt.com/backend-api/transcribe'), { method: 'POST', redirect: 'error', signal: options.signal || AbortSignal.timeout(60000), headers: { Authorization: `Bearer ${token}`, 'ChatGPT-Account-ID': accountId, 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': String(body.length), Accept: 'application/json' }, body }); }
  catch { throw Error('Dictation request failed or was cancelled.'); }
  if (!response.ok) throw Error(`Dictation unavailable (HTTP ${response.status}).`);
  let data; try { data = await response.json(); } catch { throw Error('Invalid dictation response.'); }
  if (typeof data?.text !== 'string' || data.text.length > 60000) throw Error('Invalid dictation transcript.');
  return data.text;
}
class Dictation extends EventEmitter {
  constructor(vscode, options = {}) { super(); this.vscode = vscode; this.options = options; this.phase = 'idle'; }
  update(phase) { this.phase = phase; this.emit('state', { phase }); }
  credentials() { return (this.options.credentials || (() => readCodexCredentials(resolveRuntime({ executable: this.vscode.workspace.getConfiguration('codexChat').get('executable', '') }))))(); }
  async start() {
    if (this.phase !== 'idle') return;
    this.update('starting'); const id = this.id = randomUUID(); this.parts = []; this.bytes = 0; this.controller = new AbortController();
    try {
      const credentials = await this.credentials(); if (this.id !== id) return; this.accountId = credentials.accountId;
      const available = await this.vscode.commands.executeCommand(MICROPHONE + 'available');
      if (!available) throw Error('Install or enable Codex Audio for local microphone capture.');
      const result = await this.vscode.commands.executeCommand(MICROPHONE + 'start', id);
      if (this.id !== id) { await this.vscode.commands.executeCommand(MICROPHONE + 'cancel', id); return; }
      if (result?.status !== 'started' || !Number.isInteger(result.sampleRate) || result.sampleRate < 8000 || result.sampleRate > 96000) throw Error('Microphone unavailable or already in use.');
      this.rate = result.sampleRate; this.update('recording');
      this.timer = setTimeout(() => this.stop().catch(() => {}), 60000); this.timer.unref?.();
      this.reading = this.read(id);
    } catch (e) { if (this.id !== id) return; await this.cancel(); throw Error(e.message?.includes('Codex Audio') ? e.message : 'Microphone could not start. Check Codex Audio and microphone permissions.'); }
  }
  async read(id) {
    try {
      while (this.id === id) {
        const result = await this.vscode.commands.executeCommand(MICROPHONE + 'read', id);
        if (this.id !== id || result?.status === 'stopped') break;
        if (result?.status !== 'audio' || typeof result.pcm !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(result.pcm) || result.pcm.length > 6 * 1024 * 1024) throw Error('Microphone capture failed.');
        const bytes = Buffer.from(result.pcm, 'base64'); this.bytes += bytes.length;
        if (this.bytes > Math.min(4 * 1024 * 1024, this.rate * 2 * 61)) throw Error('Microphone recording exceeded the limit.');
        this.parts.push(bytes);
        if (!bytes.length) await new Promise(resolve => setTimeout(resolve, 20));
      }
    } catch { if (this.id === id) { await this.cancel(); this.emit('failure', 'Microphone capture failed. Audio was discarded.'); } }
  }
  async stop() {
    if (this.phase !== 'recording') return;
    const id = this.id; clearTimeout(this.timer); this.update('transcribing');
    try {
      await this.vscode.commands.executeCommand(MICROPHONE + 'stop', id);
      let deadline; try { await Promise.race([this.reading, new Promise((_, reject) => { deadline = setTimeout(() => reject(Error('Microphone did not stop in time.')), 5000); })]); } finally { clearTimeout(deadline); }
      if (this.id !== id) return;
      const audio = wav(Buffer.concat(this.parts), this.rate); this.parts = [];
      const credentials = await this.credentials();
      if (credentials.accountId !== this.accountId) throw Error('Codex account changed. Recorded audio was discarded.');
      if (this.id !== id) return;
      const text = await (this.options.transcribe || transcribe)(audio, credentials, { fetch: this.options.fetch || usageFetchForIDE(this.vscode), signal: this.controller.signal });
      if (this.id === id) this.emit('transcript', text);
    } catch (e) { if (this.id === id) this.emit('failure', e.message || 'Dictation failed.'); }
    finally { if (this.id === id) await this.cancel(); }
  }
  async cancel() { const id = this.id; this.id = null; clearTimeout(this.timer); this.controller?.abort(); this.parts = []; this.bytes = 0; this.accountId = null; this.update('idle'); if (id) { try { await this.vscode.commands.executeCommand(MICROPHONE + 'cancel', id); } catch {} } }
  dispose() { this.cancel().catch(() => {}); }
}
module.exports = { Dictation, transcribe, wav };
