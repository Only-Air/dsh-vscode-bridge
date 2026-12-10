'use strict';

// Minimal MCP (Model Context Protocol) server over Streamable HTTP.
// Runs inside the VS Code extension host so tools can call the VS Code API.
// Only the tools surface is implemented: initialize, tools/list, tools/call,
// ping. Server-initiated messages and sessions are not used, so GET/DELETE
// answer 405 as the MCP spec allows.

const http = require('node:http');
const crypto = require('node:crypto');

class McpHttpServer {
  constructor({ name = 'vscode', version = '0.1.0', tools = [], instructions = '', log = () => {}, port = 0, token = '' }) {
    this.name = name;
    this.version = version;
    this.tools = tools;
    this.instructions = instructions;
    this.token = token || crypto.randomBytes(24).toString('hex');
    this.log = log;
    this.server = null;
    this.port = port;
  }

  get url() {
    return `http://127.0.0.1:${this.port}/mcp`;
  }

  get headers() {
    return [{ name: 'Authorization', value: `Bearer ${this.token}` }];
  }

  async start() {
    if (this.server) return this;
    this.server = http.createServer((req, res) => this.onRequest(req, res));
    await new Promise((resolve, reject) => {
      this.server.once('error', (error) => {
        if (this.port && error.code === 'EADDRINUSE') {
          this.log(`[mcp] 端口 ${this.port} 被占用，改用随机端口`);
          this.port = 0;
          this.server.listen(0, '127.0.0.1', resolve);
          return;
        }
        reject(error);
      });
      this.server.listen(this.port, '127.0.0.1', resolve);
    });
    this.port = this.server.address().port;
    this.log(`[mcp] 监听 ${this.url}`);
    return this;
  }

  async close() {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise((resolve) => server.close(resolve));
  }

  onRequest(req, res) {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const send = (status, body, headers = {}) => {
      const payload = body === undefined ? '' : JSON.stringify(body);
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(payload);
    };
    if (pathname !== '/mcp') return send(404, { error: 'not found' });
    if (req.method !== 'POST') return send(405, { error: 'method not allowed' }, { Allow: 'POST' });
    if (req.headers.authorization !== `Bearer ${this.token}`) return send(401, { error: 'unauthorized' });

    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        return send(400, { error: 'invalid json' });
      }
      // Notifications (no id) need no response; MCP uses 202 for them.
      if (message.id === undefined) return send(202);
      try {
        const result = await this.handle(message);
        send(200, { jsonrpc: '2.0', id: message.id, result });
      } catch (error) {
        send(200, {
          jsonrpc: '2.0',
          id: message.id,
          error: { code: error.code || -32603, message: error.message },
        });
      }
    });
  }

  async handle(message) {
    const params = message.params || {};
    switch (message.method) {
      case 'initialize':
        return {
          // Echo the client's revision: every revision in use here shares the
          // same tools surface. shortcut: no capability negotiation beyond tools.
          protocolVersion: params.protocolVersion || '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: this.name, version: this.version },
          ...(this.instructions ? { instructions: this.instructions } : {}),
        };
      case 'ping':
        return {};
      case 'logging/setLevel':
        return {};
      case 'tools/list':
        return {
          tools: this.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema || { type: 'object', properties: {} },
          })),
        };
      case 'tools/call': {
        const tool = this.tools.find((candidate) => candidate.name === params.name);
        if (!tool) {
          const error = new Error(`unknown tool: ${params.name}`);
          error.code = -32602;
          throw error;
        }
        try {
          const text = await tool.handler(params.arguments || {});
          return { content: [{ type: 'text', text: String(text) }], isError: false };
        } catch (error) {
          return { content: [{ type: 'text', text: error.message }], isError: true };
        }
      }
      default: {
        const error = new Error(`unsupported method: ${message.method}`);
        error.code = -32601;
        throw error;
      }
    }
  }
}

module.exports = { McpHttpServer };
