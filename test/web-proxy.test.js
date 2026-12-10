'use strict';

const assert = require('node:assert');
const http = require('node:http');
const { test } = require('node:test');
const { WebProxy } = require('../lib/web-proxy');

function request(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }).on('error', reject);
  });
}

test('WebProxy adds the auth cookie and injects styles into HTML', async () => {
  let seenHeaders = null;
  const upstream = http.createServer((req, res) => {
    seenHeaders = req.headers;
    if (req.url === '/json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['upstream=1'] });
    res.end('<!doctype html><html><head></head><body>ok</body></html>');
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const hostPort = upstream.address().port;
  const proxy = new WebProxy({
    hostPort,
    cookie: 'dsh-auth=secret',
    inject: '[data-sidebar]{display:none}',
    script: 'window.__injected=1;',
  });
  const url = await proxy.start();
  try {
    const page = await request(url);
    assert.strictEqual(page.status, 200);
    assert.match(page.body, /id="dsh-web-inject"/);
    assert.match(page.body, /\[data-sidebar\]/);
    assert.match(page.body, /id="dsh-web-script"/);
    assert.match(page.body, /__injected/);
    assert.strictEqual(page.headers['set-cookie'], undefined);
    assert.strictEqual(seenHeaders.cookie, 'dsh-auth=secret');
    assert.strictEqual(seenHeaders.host, '127.0.0.1:' + hostPort);

    const json = await request(url.replace(/\/$/, '/json'));
    assert.strictEqual(json.body, '{"ok":true}');
    assert.doesNotMatch(json.body, /dsh-web-inject/);
  } finally {
    await proxy.close();
    await new Promise((resolve) => upstream.close(resolve));
  }
});
