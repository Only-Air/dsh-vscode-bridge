'use strict';

const assert = require('node:assert');
const http = require('node:http');
const { test } = require('node:test');
const { McpHttpServer } = require('../lib/mcp-server');

function post(url, token, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const request = http.request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
        Authorization: 'Bearer ' + token,
      },
    }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, body: text ? JSON.parse(text) : null }));
    });
    request.on('error', reject);
    request.end(data);
  });
}

test('MCP server answers initialize, tools/list and tools/call', async () => {
  const server = new McpHttpServer({
    name: 'vscode',
    tools: [{
      name: 'echo',
      description: 'echo',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
      handler: async (args) => 'echo:' + args.text,
    }],
  });
  await server.start();
  try {
    const init = await post(server.url, server.token, {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
    });
    assert.strictEqual(init.status, 200);
    assert.strictEqual(init.body.result.protocolVersion, '2025-06-18');
    assert.deepStrictEqual(init.body.result.capabilities, { tools: { listChanged: false } });

    const list = await post(server.url, server.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.strictEqual(list.body.result.tools[0].name, 'echo');

    const call = await post(server.url, server.token, {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'echo', arguments: { text: 'hi' } },
    });
    assert.strictEqual(call.body.result.content[0].text, 'echo:hi');
    assert.strictEqual(call.body.result.isError, false);
  } finally {
    await server.close();
  }
});

test('MCP server rejects a wrong token and non-POST methods', async () => {
  const server = new McpHttpServer({ tools: [] });
  await server.start();
  try {
    const unauthorized = await post(server.url, 'wrong', { jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.strictEqual(unauthorized.status, 401);
    const status = await new Promise((resolve, reject) => {
      http.get(server.url, (response) => { response.resume(); resolve(response.statusCode); }).on('error', reject);
    });
    assert.strictEqual(status, 405);
  } finally {
    await server.close();
  }
});
