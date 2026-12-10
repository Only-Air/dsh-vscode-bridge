'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { attachDesktop, desktopUrls, parseLaunchUrl } = require('../lib/web-host');

function mockHost() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const token = url.searchParams.get('token');
    if (token) {
      response.statusCode = token === 'good' ? 302 : 401;
      if (token === 'good') {
        response.setHeader('set-cookie', 'dsh-auth-test=good; HttpOnly; SameSite=Strict');
        response.setHeader('location', '/');
        response.end();
      } else {
        response.end('dsh web authentication required');
      }
      return;
    }
    if (String(request.headers.cookie || '').includes('dsh-auth-test=good')) {
      response.end('<html>ok</html>');
      return;
    }
    response.statusCode = 401;
    response.end('dsh web authentication required');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

test('parse launch url', () => {
  assert.equal(parseLaunchUrl('INFO dsh: dsh web: http://127.0.0.1:3080/?token=abc-def'), 'http://127.0.0.1:3080/?token=abc-def');
  assert.equal(parseLaunchUrl('nothing'), null);
});

test('find desktop tokens newest first', () => {
  const file = path.join(os.tmpdir(), 'dsh-web-host-' + process.pid + '.log');
  fs.writeFileSync(
    file,
    [
      '2026-01-01T00:00:00Z INFO dsh: dsh web: http://127.0.0.1:3080/?token=bad',
      '2026-01-02T00:00:00Z INFO dsh: dsh web: http://127.0.0.1:3080/?token=good',
    ].join('\n'),
  );
  try {
    const urls = desktopUrls([file]);
    assert.equal(urls.length, 2);
    assert.match(urls[0], /token=good$/);
    assert.match(urls[1], /token=bad$/);
  } finally {
    fs.unlinkSync(file);
  }
});

test('attach to the first desktop host token that authenticates', async () => {
  const { server, port } = await mockHost();
  const file = path.join(os.tmpdir(), 'dsh-web-host-' + process.pid + '.log');
  fs.writeFileSync(
    file,
    [
      '2026-01-01T00:00:00Z INFO dsh: dsh web: http://127.0.0.1:' + port + '/?token=bad',
      '2026-01-02T00:00:00Z INFO dsh: dsh web: http://127.0.0.1:' + port + '/?token=good',
    ].join('\n'),
  );
  try {
    const info = await attachDesktop(() => {}, [file]);
    assert.equal(info.attached, true);
    assert.equal(info.port, port);
    assert.match(info.cookie, /dsh-auth-test=good/);
  } finally {
    fs.unlinkSync(file);
    server.close();
  }
});

test('return null when no token authenticates', async () => {
  const { server, port } = await mockHost();
  const file = path.join(os.tmpdir(), 'dsh-web-host-' + process.pid + '.log');
  fs.writeFileSync(file, '2026-01-01T00:00:00Z INFO dsh: dsh web: http://127.0.0.1:' + port + '/?token=bad\n');
  try {
    assert.equal(await attachDesktop(() => {}, [file]), null);
  } finally {
    fs.unlinkSync(file);
    server.close();
  }
});
