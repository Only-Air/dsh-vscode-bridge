'use strict';

// Same-origin reverse proxy for the embedded DSH Web UI. It adds the host's
// auth cookie (the browser cookie is SameSite=Strict and would not travel in
// a VS Code webview iframe), rewrites Host/Origin, and can inject CSS.

const http = require('node:http');
const net = require('node:net');

class WebProxy {
  constructor({ hostPort, cookie, inject = '', script = '', onShare = null, log = () => {} }) {
    this.hostPort = hostPort;
    this.cookie = cookie;
    this.inject = inject;
    this.script = script;
    this.onShare = onShare;
    this.log = log;
    this.server = null;
    this.port = 0;
    this.sockets = new Set();
  }

  get url() {
    return `http://127.0.0.1:${this.port}/`;
  }

  start() {
    if (this.server) return Promise.resolve(this.url);
    this.server = http.createServer((req, res) => this.onRequest(req, res));
    this.server.on('upgrade', (req, socket, head) => this.onUpgrade(req, socket, head));
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve(this.url);
      });
    });
  }

  close() {
    const server = this.server;
    this.server = null;
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    if (!server) return Promise.resolve();
    return new Promise((resolve) => server.close(resolve));
  }

  onRequest(req, res) {
    if (req.method === 'POST' && req.url === '/__dsh_share') return this.share(req, res);
    const headers = {
      ...req.headers,
      host: '127.0.0.1:' + this.hostPort,
      origin: 'http://127.0.0.1:' + this.hostPort,
      cookie: this.cookie,
      'accept-encoding': 'identity',
    };
    delete headers['x-forwarded-for'];
    const upstream = http.request({
      host: '127.0.0.1',
      port: this.hostPort,
      path: req.url,
      method: req.method,
      headers,
    }, (response) => {
      const outgoing = { ...response.headers };
      delete outgoing['set-cookie'];
      const type = response.headers['content-type'] || '';
      if ((this.inject || this.script) && type.includes('text/html')) {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => { body += chunk; });
        response.on('end', () => {
          if (this.inject) {
            body = body.replace('</head>', '<style id="dsh-web-inject">' + this.inject + '</style></head>');
          }
          if (this.script) {
            body = body.replace('</body>', '<script id="dsh-web-script">' + this.script + '</script></body>');
          }
          delete outgoing['content-length'];
          delete outgoing['content-encoding'];
          res.writeHead(response.statusCode, outgoing);
          res.end(body);
        });
        return;
      }
      res.writeHead(response.statusCode, outgoing);
      response.pipe(res);
    });
    upstream.on('error', (error) => {
      this.log('[proxy] ' + error.message);
      if (!res.headersSent) res.writeHead(502);
      res.end('DSH proxy error');
    });
    req.pipe(upstream);
  }

  share(req, res) {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) req.destroy();
      else chunks.push(chunk);
    });
    req.on('end', () => {
      let paths = [];
      try {
        paths = JSON.parse(Buffer.concat(chunks).toString('utf8')).paths;
      } catch {
        // malformed body falls through to an empty list
      }
      let files = [];
      if (Array.isArray(paths) && this.onShare) {
        try {
          files = this.onShare(paths);
        } catch (error) {
          this.log('[proxy] share: ' + error.message);
        }
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(files));
    });
    req.on('error', () => {});
  }

  onUpgrade(req, socket, head) {
    const target = net.connect(this.hostPort, '127.0.0.1');
    let raw = req.method + ' ' + req.url + ' HTTP/1.1\r\n';
    for (const [key, value] of Object.entries(req.headers)) {
      if (key === 'host' || key === 'origin' || key === 'cookie') continue;
      raw += key + ': ' + value + '\r\n';
    }
    raw += 'host: 127.0.0.1:' + this.hostPort + '\r\n';
    raw += 'origin: http://127.0.0.1:' + this.hostPort + '\r\n';
    raw += 'cookie: ' + this.cookie + '\r\n\r\n';
    target.write(raw);
    if (head && head.length) target.write(head);
    target.pipe(socket);
    socket.pipe(target);
    target.on('error', () => socket.destroy());
    socket.on('error', () => target.destroy());
  }
}

module.exports = { WebProxy };
