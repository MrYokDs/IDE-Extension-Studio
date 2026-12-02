'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { imageData, readImage, messageImages, MAX_IMAGE_BYTES } = require('../chat-images');
const { ChatService, visibleItem } = require('../chat-service');
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWZkAAAAASUVORK5CYII=';
test('image reader validates data and bounded local raster files, never fetching remote sources', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-chat-images-'));
  const image = path.join(directory, 'image.png'), large = path.join(directory, 'large.png');
  try {
    await fs.writeFile(image, Buffer.from(png.split(',')[1], 'base64'));
    assert.equal(await readImage({ kind: 'local', source: image }), png);
    assert.equal(await readImage({ kind: 'data', source: png }), png);
    await assert.rejects(readImage({ kind: 'local', source: path.join(directory, 'missing.png') }));
    await fs.writeFile(large, ''); await fs.truncate(large, MAX_IMAGE_BYTES + 1);
    await assert.rejects(readImage({ kind: 'local', source: large }), /5 MB/);
    await fs.writeFile(image, '<svg onload="alert(1)"></svg>');
    await assert.rejects(readImage({ kind: 'local', source: image }), /supported image/);
    for (const source of ['relative.png', '\\\\server\\share\\image.png', 'https://tracking.invalid/image.png']) await assert.rejects(readImage({ kind: 'local', source }), /not supported/);
    await assert.rejects(readImage({ kind: 'unavailable', source: 'https://tracking.invalid/' }), /not available/);
    assert.throws(() => imageData('data:image/png;base64,PHN2Zz4='), /does not match/);
    assert.throws(() => imageData('data:image/svg+xml;base64,PHN2Zz4='), /PNG/);
  } finally { await fs.rm(image, { force: true }); await fs.rm(large, { force: true }); await fs.rmdir(directory); }
});
test('history image access is bound to current native item IDs and snapshots omit file paths and encoded data', async () => {
  let trusted = true;
  const service = new ChatService({ trusted: () => trusted });
  try {
    service.thread = { id: 'thread' };
    service.items = [visibleItem({ id: 'user', type: 'userMessage', content: [{ type: 'text', text: 'Look' }, { type: 'image', url: png }, { type: 'localImage', path: 'C:/private/image.png' }, { type: 'image', fileId: 'private-file-id' }] })];
    const snapshot = service.snapshot();
    assert.equal(snapshot.items[0].images.length, 3); assert.equal(snapshot.items[0].images[2].available, false);
    assert.ok(!JSON.stringify(snapshot).includes('C:/private')); assert.ok(!JSON.stringify(snapshot).includes('base64')); assert.ok(!JSON.stringify(snapshot).includes('private-file-id'));
    assert.equal(await service.historyImage('thread', 'user', 0), png);
    for (const params of [['other', 'user', 0], ['thread', 'unknown', 0], ['thread', 'user', -1], ['thread', 'user', '0'], ['thread', 'user', 99]]) await assert.rejects(service.historyImage(...params));
    trusted = false; await assert.rejects(service.historyImage('thread', 'user', 0), /trusted/);
    assert.deepEqual(messageImages([{ type: 'text', text: '<image path="C:/private.png">' }]), []);
    assert.equal(messageImages([{ type: 'image', url: 'https://tracking.invalid/private?token=secret' }])[0].source, '');
  } finally { service.dispose(); }
});
