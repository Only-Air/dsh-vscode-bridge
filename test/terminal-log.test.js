'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pushLines, tailLines, tailText } = require('../lib/terminal-log');

test('pushLines caps the buffer to the last max lines', () => {
  const lines = [];
  pushLines(lines, 'a\r\nb\nc', 2);
  assert.deepEqual(lines, ['b', 'c']);
  pushLines(lines, 'd', 2);
  assert.deepEqual(lines, ['c', 'd']);
});

test('tailLines keeps the end of the buffer', () => {
  assert.deepEqual(tailLines([1, 2, 3, 4], 2), [3, 4]);
});

test('tailText marks a truncated output', () => {
  assert.equal(tailText('abcdef', 3), '…（已截断 3 字符）\ndef');
  assert.equal(tailText('abc', 10), 'abc');
});
