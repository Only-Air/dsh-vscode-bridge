'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { readSharedFiles } = require('../lib/share');

test('shares only files inside the workspace root', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-share-'));
  const inside = path.join(root, 'inside.txt');
  const outside = path.join(os.tmpdir(), 'dsh-share-outside-' + process.pid + '.txt');
  fs.writeFileSync(inside, 'hello');
  fs.writeFileSync(outside, 'secret');
  try {
    const files = readSharedFiles([root], [pathToFileURL(inside).href, pathToFileURL(outside).href]);
    assert.equal(files.length, 1);
    assert.equal(files[0].name, 'inside.txt');
    assert.equal(Buffer.from(files[0].data, 'base64').toString('utf8'), 'hello');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { force: true });
  }
});

test('skips files over the size limit', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-share-'));
  const big = path.join(root, 'big.txt');
  fs.writeFileSync(big, 'x'.repeat(32));
  try {
    assert.equal(readSharedFiles([root], [big], { maxBytes: 8 }).length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
