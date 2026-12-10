'use strict';

// The running DSH Tauri host owns the Workspace registry, so VS Code folders
// are registered over its gateway API rather than in a separate host.

const http = require('node:http');
const { randomUUID } = require('node:crypto');

function rpc(origin, cookie, method, payload, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const url = new URL('/api/' + method, origin);
    const body = JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload: { args: payload } });
    const request = http.request(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          cookie,
        },
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          text += chunk;
        });
        response.on('end', () => {
          let message = null;
          try {
            message = JSON.parse(text);
          } catch {
            reject(new Error('DSH 返回了非 JSON 响应（HTTP ' + response.statusCode + '）'));
            return;
          }
          const result = message && message.result;
          if (result && result.ok) {
            resolve(result.value);
            return;
          }
          const error = (result && result.error) || {};
          reject(new Error('DSH 工作区调用失败：' + (error.message || error.code || 'HTTP ' + response.statusCode)));
        });
      },
    );
    request.setTimeout(timeoutMs, () => request.destroy(new Error('DSH 响应超时')));
    request.on('error', reject);
    request.end(body);
  });
}

async function createWorkspace(origin, cookie, dir) {
  return rpc(origin, cookie, 'workspace/create', { request: { path: dir } });
}

async function renameWorkspace(origin, cookie, workspaceId, title) {
  return rpc(origin, cookie, 'workspace/rename', { request: { workspaceId, title } });
}

module.exports = { rpc, createWorkspace, renameWorkspace };
