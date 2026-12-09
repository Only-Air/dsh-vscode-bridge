'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { upsert, START, END } = require('../lib/mcp-config');

test('inserts the MCP block into an existing patch file', () => {
  const old = '- id: ui-chat\n  name: "@deepseek-ai/dsh-client-ui-chat"\n';
  const result = upsert(old, 'http://127.0.0.1:34567/mcp', 'tok');
  assert.equal(result.changed, true);
  assert.ok(result.text.startsWith(old));
  assert.ok(result.text.includes(START));
  assert.ok(result.text.includes(END));
  assert.ok(result.text.includes('http://127.0.0.1:34567/mcp'));
  assert.ok(result.text.includes("'Bearer tok'"));
});

test('replaces the marked block instead of appending twice', () => {
  const first = upsert('- id: a\n', 'http://127.0.0.1:34567/mcp', 'one');
  const second = upsert(first.text, 'http://127.0.0.1:34567/mcp', 'two');
  assert.equal(second.changed, true);
  assert.equal((second.text.match(new RegExp(START, 'g')) || []).length, 1);
  assert.ok(second.text.includes("'Bearer two'"));
  assert.ok(!second.text.includes("'Bearer one'"));
});

test('is idempotent for the same URL and token', () => {
  const first = upsert('- id: a\n', 'http://127.0.0.1:34567/mcp', 'tok');
  const second = upsert(first.text, 'http://127.0.0.1:34567/mcp', 'tok');
  assert.equal(second.changed, false);
  assert.equal(second.text, first.text);
});
