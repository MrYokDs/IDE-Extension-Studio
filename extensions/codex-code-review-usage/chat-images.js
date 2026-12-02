'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
function imageData(data) {
  if (typeof data !== 'string' || data.length > 8 * 1024 * 1024) throw Error('Images must be 5 MB or smaller.');
  const match = data.match(/^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+=*)$/);
  if (!match) throw Error('Use a PNG, JPEG, GIF or WebP image.');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) throw Error('Images must be 5 MB or smaller.');
  const actual = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'png' : bytes[0] === 255 && bytes[1] === 216 ? 'jpeg' : /^GIF8[79]a/.test(bytes.toString('ascii', 0, 6)) ? 'gif' : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null;
  if (actual !== match[1]) throw Error('The file content does not match its image type.');
  return `data:image/${actual};base64,${bytes.toString('base64')}`;
}
function messageImages(content = []) {
  return content.filter(c => ['image', 'localImage'].includes(c.type)).slice(0, 16).map(c => c.type === 'localImage'
    ? { kind: 'local', source: typeof c.path === 'string' ? c.path : '' }
    : { kind: typeof c.url === 'string' && c.url.startsWith('data:') ? 'data' : 'unavailable', source: typeof c.url === 'string' && c.url.startsWith('data:') ? c.url : '' });
}
async function readImage(source) {
  if (source?.kind === 'data') return imageData(source.source);
  if (source?.kind !== 'local') throw Error('This image is not available from this runtime.');
  const filename = source.source;
  // Only native attachment descriptors reach here, never paths/URLs from a webview.
  if (typeof filename !== 'string' || !path.isAbsolute(filename) || /^(?:\\\\|\/\/)/.test(filename) || filename.includes('\0') || /:/.test(filename.slice(2))) throw Error('This image location is not supported.');
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_IMAGE_BYTES) throw Error('Image unavailable or larger than 5 MB.');
  const file = await fs.open(filename, 'r');
  try {
    const current = await file.stat();
    if (!current.isFile() || current.size > MAX_IMAGE_BYTES) throw Error('Image unavailable or larger than 5 MB.');
    // Bounded read even if a source file grows between stat and read.
    const bytes = Buffer.alloc(MAX_IMAGE_BYTES + 1); let size = 0;
    while (size < bytes.length) { const read = await file.read(bytes, size, bytes.length - size, null); if (!read.bytesRead) break; size += read.bytesRead; }
    if (size > MAX_IMAGE_BYTES) throw Error('Image larger than 5 MB.');
    const buffer = bytes.subarray(0, size);
    const mime = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'png' : buffer[0] === 255 && buffer[1] === 216 ? 'jpeg' : /^GIF8[79]a/.test(buffer.toString('ascii', 0, 6)) ? 'gif' : buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null;
    if (!mime) throw Error('This file is not a supported image.');
    return imageData(`data:image/${mime};base64,${buffer.toString('base64')}`);
  } finally { await file.close(); }
}
module.exports = { imageData, messageImages, readImage, MAX_IMAGE_BYTES };
