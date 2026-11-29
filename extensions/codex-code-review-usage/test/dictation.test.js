'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dictation, wav, transcribe } = require('../dictation');
const tick = () => new Promise(resolve => setImmediate(resolve));
function microphone(options = {}) {
  let finish, reads = 0; const calls = [];
  const vscode = { commands: { executeCommand: async (name, id) => {
    calls.push([name, id]);
    if (name.endsWith('available')) return 1;
    if (name.endsWith('start')) return { status: 'started', sampleRate: 16000 };
    if (name.endsWith('read')) { if (!reads++) return { status: 'audio', pcm: Buffer.alloc(3200).toString('base64') }; return new Promise(resolve => { finish = resolve; }); }
    if (name.endsWith('stop') || name.endsWith('cancel')) finish?.({ status: 'stopped' });
  } } };
  let submitted = 0;
  const recorder = new Dictation(vscode, { credentials: async () => ({ token: 'memory-only', accountId: 'a' }), fetch: () => {}, transcribe: async () => { submitted++; return 'spoken words'; }, ...options });
  return { recorder, calls, submitted: () => submitted };
}
test('PCM encoder produces bounded mono 16-bit WAV with actual sample rate', () => {
  const audio = wav(Buffer.alloc(320), 16000); assert.equal(audio.toString('ascii', 0, 4), 'RIFF'); assert.equal(audio.readUInt32LE(24), 16000); assert.equal(audio.readUInt16LE(22), 1); assert.equal(audio.readUInt32LE(40), 320);
  assert.throws(() => wav(Buffer.alloc(3), 16000)); assert.throws(() => wav(Buffer.alloc(10), 0));
});
test('dictation uploads only to fixed ChatGPT route, forbids redirects, uses memory credentials and validates transcript', async () => {
  let request;
  const text = await transcribe(wav(Buffer.alloc(320), 16000), { token: 'token', accountId: 'account' }, { fetch: async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ text: 'Hello' }) }; } });
  assert.equal(text, 'Hello'); assert.equal(request.url.href, 'https://chatgpt.com/backend-api/transcribe'); assert.equal(request.options.redirect, 'error'); assert.equal(request.options.method, 'POST'); assert.ok(request.options.body.includes(Buffer.from('RIFF')));
  const jwt = 'x.' + Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'other' } })).toString('base64url') + '.x';
  await assert.rejects(transcribe(Buffer.alloc(1), { token: jwt, accountId: 'account' }, { fetch: () => assert.fail('must not transmit') }), /routing/);
  await assert.rejects(transcribe(Buffer.alloc(1), { token: 't', accountId: 'a' }, { fetch: async () => ({ ok: true, json: async () => ({ token: 'secret' }) }) }), /Invalid dictation transcript/);
});
test('capture start alone never uploads; cancellation discards audio and Stop transcribes once into a draft event', async () => {
  const h = microphone(); const transcripts = []; h.recorder.on('transcript', text => transcripts.push(text));
  await h.recorder.start(); await tick(); assert.equal(h.submitted(), 0); await h.recorder.cancel(); assert.equal(h.submitted(), 0); assert.equal(h.recorder.phase, 'idle');
  const next = microphone(); next.recorder.on('transcript', text => transcripts.push(text)); await next.recorder.start(); await tick(); await next.recorder.stop(); assert.equal(next.submitted(), 1); assert.deepEqual(transcripts, ['spoken words']); assert.equal(next.recorder.phase, 'idle');
});
test('account switch during capture discards audio without an upload', async () => {
  let reads = 0; const h = microphone({ credentials: async () => ({ token: 'memory', accountId: reads++ ? 'b' : 'a' }) }); const failures = []; h.recorder.on('failure', e => failures.push(e));
  await h.recorder.start(); await tick(); await h.recorder.stop(); assert.equal(h.submitted(), 0); assert.match(failures[0], /account changed/);
});


test('cancelling a pending start cannot cancel a later recording', async () => {
  let release, reads = 0;
  const h = microphone({ credentials: () => ++reads === 1 ? new Promise(resolve => { release = resolve; }) : Promise.resolve({ token: 'memory', accountId: 'a' }) });
  const first = h.recorder.start(); await h.recorder.cancel(); await h.recorder.start(); await tick();
  release({ token: 'old', accountId: 'a' }); await first;
  assert.equal(h.recorder.phase, 'recording'); await h.recorder.cancel();
});

test('transcription POST survives the proxy transport with method and audio body intact', async t => {
  const { EventEmitter } = require('node:events'); const https = require('node:https');
  const { createUsageFetch } = require('../proxy-transport'); let seen;
  t.mock.method(https, 'request', (_url, options, callback) => {
    const request = new EventEmitter(); request.destroy = () => {};
    request.end = body => { seen = { options, body }; const response = new EventEmitter(); response.statusCode = 200; queueMicrotask(() => { callback(response); response.emit('data', Buffer.from('{"text":"draft"}')); response.emit('end'); }); };
    return request;
  });
  const body = Buffer.from('synthetic-audio'); const result = await createUsageFetch({ proxy: 'http://proxy.invalid:8080' }, {})('https://chatgpt.com/backend-api/transcribe', { method: 'POST', body });
  assert.equal((await result.json()).text, 'draft'); assert.equal(seen.options.method, 'POST'); assert.equal(seen.body, body);
  await assert.rejects(createUsageFetch({ proxy: 'http://proxy.invalid:8080' }, {})('https://chatgpt.com/backend-api/other', { method: 'POST', body }), /method not allowed/);
});
