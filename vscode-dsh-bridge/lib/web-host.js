'use strict';

// Embedded official UI: attach to the running DSH Tauri host when possible.
// That host runs the desktop profile with the user's installed plugins, and
// prints its tokenized URL into the desktop app's logs. Fall back to spawning
// `dsh --profile web` (no plugins) when no desktop host is reachable.

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const LOG_CURRENT = path.join(APPDATA, 'dsh-tauri', 'logs', 'desktop', 'dsh-web.log');
const LOG_HISTORY = path.join(APPDATA, 'dsh-tauri', 'logs', 'desktop.log');

function quote(part) {
  return /^[\w./:\\-]+$/.test(part) ? part : '"' + part.replace(/"/g, '\\"') + '"';
}

function parseLaunchUrl(text) {
  const match = /dsh web:\s*(http:\/\/\S+)/.exec(text);
  return match ? match[1] : null;
}

// Latest tokens last in desktop.log, so try that file newest-first.
function desktopUrls(files = [LOG_CURRENT, LOG_HISTORY]) {
  const urls = [];
  for (const file of files) {
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const found = Array.from(
      text.matchAll(/dsh web:\s*(http:\/\/127\.0\.0\.1:\d+\/?\?token=[\w-]+)/g),
      (match) => match[1],
    );
    if (file === LOG_CURRENT) urls.push(...found);
    else urls.push(...found.reverse());
  }
  return Array.from(new Set(urls));
}

function requestGet(url, cookie, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { headers: cookie ? { cookie } : {} }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        resolve({ status: response.statusCode, body, setCookie: response.headers['set-cookie'] || [] });
      });
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error('DSH 宿主响应超时')));
    request.on('error', reject);
  });
}

async function exchange(url) {
  const { setCookie } = await requestGet(url);
  const cookie = setCookie.map((value) => value.split(';')[0]).join('; ');
  if (!cookie) throw new Error('DSH 宿主没有返回登录 cookie');
  return cookie;
}

async function verify(url, cookie) {
  const base = new URL(url);
  base.search = '';
  const { status, body } = await requestGet(base.toString(), cookie);
  return status === 200 && !/dsh web authentication required/.test(body);
}

async function attachDesktop(log = () => {}, files) {
  for (const url of desktopUrls(files)) {
    const masked = url.replace(/token=[^&]+/, 'token=***');
    try {
      const cookie = await exchange(url);
      if (await verify(url, cookie)) {
        const port = Number(new URL(url).port);
        log('[dsh-host] 已接入 DSH Tauri（desktop profile）: http://127.0.0.1:' + port);
        return { url: 'http://127.0.0.1:' + port + '/', port, cookie, attached: true };
      }
      log('[dsh-host] 宿主鉴权未通过: ' + masked);
    } catch (error) {
      log('[dsh-host] 候选失效 ' + masked + ': ' + error.message);
    }
  }
  return null;
}

class WebHost {
  constructor({ command = 'dsh', args = ['--profile', 'web', '--no-open', '--port', '0'], cwd, log = () => {}, logFiles } = {}) {
    this.command = command;
    this.args = args;
    this.cwd = cwd;
    this.log = log;
    this.logFiles = logFiles;
    this.child = null;
    this.attached = false;
  }

  async start() {
    if (this.child) throw new Error('DSH Web 已在运行');
    const info = await attachDesktop(this.log, this.logFiles);
    if (info) {
      this.attached = true;
      return info;
    }
    this.log('[dsh-host] 未找到可用的 DSH Tauri 宿主，回退到内置 web 宿主（无桌面插件）');
    return this.spawnHost();
  }

  spawnHost() {
    return new Promise((resolve, reject) => {
      const isWin = process.platform === 'win32';
      const child = isWin
        ? spawn([quote(this.command), ...this.args.map(quote)].join(' '), {
            cwd: this.cwd,
            shell: true,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          })
        : spawn(this.command, this.args, { cwd: this.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
      this.child = child;
      let buffer = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(new Error('DSH Web 启动超时'));
      }, 45000);

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        const text = String(chunk).trimEnd();
        if (text) this.log('[dsh-web] ' + text);
      });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        const url = parseLaunchUrl(buffer);
        if (url && !settled) {
          settled = true;
          clearTimeout(timer);
          this.exchange(url).then(resolve, reject);
        }
      });
      child.on('error', (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      });
      child.on('exit', (code) => {
        this.child = null;
        if (settled) {
          this.log('[dsh-web] 退出 code=' + code);
          return;
        }
        settled = true;
        clearTimeout(timer);
        reject(new Error('DSH Web 退出（code ' + code + '）'));
      });
    });
  }

  exchange(url) {
    return new Promise((resolve, reject) => {
      const request = http.get(url, { headers: { accept: 'text/html' } }, (response) => {
        const cookies = response.headers['set-cookie'] || [];
        response.resume();
        const cookie = cookies.map((value) => value.split(';')[0]).join('; ');
        if (!cookie) {
          reject(new Error('DSH Web 没有返回登录 cookie'));
          return;
        }
        const parsed = new URL(url);
        resolve({ url, port: Number(parsed.port), cookie });
      });
      request.on('error', reject);
    });
  }

  stop() {
    const child = this.child;
    this.child = null;
    if (this.attached) {
      this.attached = false;
      this.log('[dsh-host] 保留 DSH Tauri 宿主运行');
      return;
    }
    if (!child) return;
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  }
}

module.exports = { WebHost, parseLaunchUrl, desktopUrls, attachDesktop };
