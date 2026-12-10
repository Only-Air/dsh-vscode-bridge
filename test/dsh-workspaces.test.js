'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createWorkspace, renameWorkspace } = require('../lib/dsh-workspaces');

function serve(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function reply(response, message) {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify(message));
}

test('createWorkspace 发送 gateway 信封并返回创建结果', async () => {
  const seen = {};
  const server = await serve((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      seen.method = request.method;
      seen.url = request.url;
      seen.cookie = request.headers.cookie;
      seen.body = JSON.parse(body);
      reply(response, {
        type: 'server-response',
        rpcId: seen.body.rpcId,
        result: {
          ok: true,
          value: {
            workspace: {
              workspaceId: 'ws1',
              path: 'C:\\work\\demo',
              title: 'demo',
              sessionIds: [],
              createdAt: 't',
              updatedAt: 't',
            },
            created: true,
          },
        },
      });
    });
  });
  try {
    const origin = `http://127.0.0.1:${server.address().port}/`;
    const value = await createWorkspace(origin, 'dsh-auth=abc', 'C:\\work\\demo');
    assert.equal(seen.method, 'POST');
    assert.equal(seen.url, '/api/workspace/create');
    assert.equal(seen.cookie, 'dsh-auth=abc');
    assert.equal(seen.body.type, 'client-request');
    assert.equal(seen.body.method, 'workspace/create');
    assert.deepEqual(seen.body.payload, { args: { request: { path: 'C:\\work\\demo' } } });
    assert.ok(seen.body.rpcId);
    assert.equal(value.created, true);
    assert.equal(value.workspace.workspaceId, 'ws1');
  } finally {
    server.close();
  }
});

test('renameWorkspace 发送 workspace/rename', async () => {
  const payloads = [];
  const server = await serve((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      const message = JSON.parse(body);
      payloads.push(message.payload);
      reply(response, {
        type: 'server-response',
        rpcId: message.rpcId,
        result: {
          ok: true,
          value: {
            workspace: {
              workspaceId: 'ws1',
              path: 'C:\\work\\demo',
              title: 'C:\\work\\demo',
              sessionIds: [],
              createdAt: 't',
              updatedAt: 't',
            },
          },
        },
      });
    });
  });
  try {
    const origin = `http://127.0.0.1:${server.address().port}/`;
    const value = await renameWorkspace(origin, 'dsh-auth=abc', 'ws1', 'C:\\work\\demo');
    assert.deepEqual(payloads[0], { args: { request: { workspaceId: 'ws1', title: 'C:\\work\\demo' } } });
    assert.equal(value.workspace.title, 'C:\\work\\demo');
  } finally {
    server.close();
  }
});

test('错误结果抛出 DSH 返回的信息', async () => {
  const server = await serve((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      const message = JSON.parse(body);
      reply(response, {
        type: 'server-response',
        rpcId: message.rpcId,
        result: { ok: false, error: { code: 'workspace/path-missing', message: '目录不存在' } },
      });
    });
  });
  try {
    await assert.rejects(
      createWorkspace(`http://127.0.0.1:${server.address().port}/`, 'c=1', 'C:\\nope'),
      /目录不存在/,
    );
  } finally {
    server.close();
  }
});

test('非 JSON 响应给出可读错误', async () => {
  const server = await serve((request, response) => {
    request.resume();
    request.on('end', () => {
      response.writeHead(500, { 'content-type': 'text/plain' });
      response.end('boom');
    });
  });
  try {
    await assert.rejects(
      createWorkspace(`http://127.0.0.1:${server.address().port}/`, 'c=1', 'C:\\x'),
      /非 JSON 响应/,
    );
  } finally {
    server.close();
  }
});
