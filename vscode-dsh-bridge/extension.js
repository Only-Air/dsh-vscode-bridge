'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const vscode = require('vscode');
const { McpHttpServer } = require('./lib/mcp-server');
const { upsert } = require('./lib/mcp-config');
const { readSharedFiles } = require('./lib/share');
const { syncSkills, importSkills } = require('./lib/skills');
const { createTools, createDiffRegistry, workspaceRoot } = require('./lib/workspace-tools');
const { WebHost, attachDesktop } = require('./lib/web-host');
const { createWorkspace, renameWorkspace } = require('./lib/dsh-workspaces');
const { WebProxy } = require('./lib/web-proxy');

const OUTPUT = vscode.window.createOutputChannel('DeepSeek Harness');

let mcpServer = null;
let webHost = null;
let webProxy = null;
let webStart = null;
let webView = null;
let extensionContext = null;

// Injected into the proxied DSH Web UI: turns an explorer drag (which arrives
// as text/uri-list with no File objects) into a real File drop the UI accepts.
const SHARE_SCRIPT = `
(() => {
  if (window.__dshShareDrop) return;
  window.__dshShareDrop = true;
  const pathsFrom = (dt) => {
    let raw = '';
    try { raw = dt.getData('text/uri-list') || ''; } catch {}
    if (!raw) { try { raw = dt.getData('text/plain') || ''; } catch {} }
    return raw.split(/\\r?\\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  };
  const share = (paths, point) => {
    if (!paths.length) return;
    fetch('/__dsh_share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths }) })
      .then((response) => response.json())
      .then((files) => {
        if (!Array.isArray(files) || !files.length) return;
        const transfer = new DataTransfer();
        for (const file of files) {
          const binary = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
          transfer.items.add(new File([binary], file.name, { type: file.type }));
        }
        const x = point ? point.x : Math.round(window.innerWidth / 2);
        const y = point ? point.y : Math.round(window.innerHeight - 90);
        const target = (point && point.target instanceof Element && point.target) || document.elementFromPoint(x, y) || document.body;
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: x, clientY: y }));
      })
      .catch((error) => console.warn('[dsh-share]', error));
  };
  window.addEventListener('drop', (event) => {
    const dt = event.dataTransfer;
    if (!dt || (dt.files && dt.files.length)) return;
    const paths = pathsFrom(dt);
    if (!paths.length) return;
    event.preventDefault();
    event.stopPropagation();
    share(paths, { x: event.clientX, y: event.clientY, target: event.target });
  }, true);
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.type !== 'dsh-share' || !Array.isArray(data.paths)) return;
    share(data.paths.filter((entry) => typeof entry === 'string' && entry));
  }, true);
})();
`;

function shareFiles(paths) {
  const roots = (vscode.workspace.workspaceFolders || []).map((folder) => folder.uri.fsPath);
  const files = readSharedFiles(roots, paths);
  OUTPUT.appendLine(`[share] ${paths.length} 个路径 → ${files.length} 个文件`);
  return files;
}

function writeDesktopMcp(mcp) {
  const file = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
  try {
    if (!fs.existsSync(file)) return OUTPUT.appendLine('[dsh-mcp] 未找到 desktop profile，跳过 MCP 配置');
    const old = fs.readFileSync(file, 'utf8');
    const next = upsert(old, mcp.url, mcp.token);
    if (!next.changed) return;
    if (!fs.existsSync(file + '.dsh-bridge-backup')) fs.copyFileSync(file, file + '.dsh-bridge-backup');
    fs.writeFileSync(file, next.text, 'utf8');
    OUTPUT.appendLine('[dsh-mcp] 已把工作区 MCP 写入 desktop profile（重启 DSH Tauri 后生效）');
  } catch (error) {
    OUTPUT.appendLine('[dsh-mcp] 写入失败：' + error.message);
  }
}

function config() {
  return vscode.workspace.getConfiguration('dshBridge');
}

async function startWeb() {
  if (webProxy) return webProxy.url;
  if (webStart) return webStart;
  webStart = (async () => {
    const host = new WebHost({
      command: config().get('dshPath') || 'dsh',
      cwd: workspaceRoot() || os.homedir(),
      log: (line) => OUTPUT.appendLine(line),
    });
    try {
      const info = await host.start();
      const proxy = new WebProxy({
        hostPort: info.port,
        cookie: info.cookie,
        script: SHARE_SCRIPT,
        onShare: shareFiles,
        log: (line) => OUTPUT.appendLine(line),
      });
      const url = await proxy.start();
      webHost = host;
      webProxy = proxy;
      OUTPUT.appendLine('[bridge] 官方 Web UI: ' + url + (info.attached ? '（已接入 DSH Tauri，使用桌面插件）' : '（内置 web 宿主）'));
      ensureDshWorkspace();
      return url;
    } catch (error) {
      host.stop();
      throw error;
    }
  })();
  try {
    return await webStart;
  } finally {
    webStart = null;
  }
}

async function stopWeb() {
  const proxy = webProxy;
  webProxy = null;
  const host = webHost;
  webHost = null;
  if (proxy) await proxy.close();
  if (host) host.stop();
  OUTPUT.appendLine('[bridge] 官方 Web UI 已停止');
}

// Register the open VS Code folder as a DSH Workspace on the running Tauri
// host; title = absolute path for newly created workspaces.
async function ensureDshWorkspace() {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) return;
  const host = await attachDesktop((line) => OUTPUT.appendLine(line));
  if (!host) return;
  for (const folder of folders) {
    const dir = folder.uri.fsPath;
    try {
      const value = await createWorkspace(host.url, host.cookie, dir);
      if (value.created || value.workspace.title === path.basename(dir)) {
        await renameWorkspace(host.url, host.cookie, value.workspace.workspaceId, dir);
        OUTPUT.appendLine('[dsh-workspace] 已同步工作区：' + dir);
      } else {
        OUTPUT.appendLine('[dsh-workspace] 工作区已存在：' + value.workspace.title);
      }
    } catch (error) {
      OUTPUT.appendLine('[dsh-workspace] 同步“' + dir + '”失败：' + error.message);
    }
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

function loadingHtml() {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
body{margin:0;height:100vh;display:flex;flex-direction:column;gap:6px;align-items:center;justify-content:center;
background:var(--vscode-sideBar-background);color:var(--vscode-descriptionForeground);font-family:var(--vscode-font-family);font-size:12px;text-align:center;padding:20px;box-sizing:border-box}
</style></head><body><div>正在启动 DSH Web 界面…</div><div>首次启动需要几秒</div></body></html>`;
}

function iframeHtml(url) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src http://127.0.0.1:*; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>html,body{height:100%;margin:0;padding:0;overflow:hidden;background:var(--vscode-sideBar-background,#252526)}
#wrap{position:relative;height:100%}
iframe{display:block;width:100%;height:100%;border:0}
#drop{position:absolute;inset:0;display:none;align-items:center;justify-content:center;text-align:center;
background:rgba(0,0,0,.45);color:#fff;font:13px var(--vscode-font-family);pointer-events:auto;z-index:9;padding:16px;box-sizing:border-box}
#drop.on{display:flex}</style>
</head><body><div id="wrap"><iframe id="frame" src="${escapeHtml(url)}" allow="clipboard-read; clipboard-write"></iframe><div id="drop">松手分享到官方界面</div></div>
<script>
(() => {
  const frame = document.getElementById('frame');
  const drop = document.getElementById('drop');
  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
  const hasUris = (event) => Boolean(event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('text/uri-list'));
  let active = false;
  window.addEventListener('dragenter', (event) => {
    if (!hasUris(event)) return;
    active = true;
    drop.classList.add('on');
    if (vscode) vscode.postMessage({ type: 'dropLog', text: 'dragenter' });
  });
  window.addEventListener('dragover', (event) => {
    if (!active) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (event) => {
    if (event.relatedTarget) return;
    active = false;
    drop.classList.remove('on');
  });
  window.addEventListener('drop', (event) => {
    active = false;
    drop.classList.remove('on');
    if (!hasUris(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const paths = event.dataTransfer.getData('text/uri-list').split(/\\r?\\n/).map((line) => line.trim()).filter(Boolean);
    if (vscode) vscode.postMessage({ type: 'dropLog', text: 'drop ' + paths.length });
    if (paths.length && frame.contentWindow) frame.contentWindow.postMessage({ type: 'dsh-share', paths }, '*');
  }, true);
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (!data || data.type !== 'dsh-share' || !Array.isArray(data.paths) || !frame.contentWindow) return;
    frame.contentWindow.postMessage({ type: 'dsh-share', paths: data.paths }, '*');
  });
})();
</script></body></html>`;
}

function errorHtml(message) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
body{margin:0;height:100vh;display:flex;flex-direction:column;gap:8px;align-items:center;justify-content:center;
background:var(--vscode-sideBar-background);color:var(--vscode-errorForeground);font-family:var(--vscode-font-family);font-size:12px;text-align:center;padding:20px;box-sizing:border-box}
</style></head><body><div>DSH Web 启动失败</div><div style="color:var(--vscode-descriptionForeground)">${escapeHtml(message)}</div>
<div style="color:var(--vscode-descriptionForeground)">运行命令 “DSH: 重启官方 Web 界面” 重试</div></body></html>`;
}

function stoppedHtml() {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;
background:var(--vscode-sideBar-background);color:var(--vscode-descriptionForeground);font-family:var(--vscode-font-family);font-size:12px;text-align:center;padding:20px;box-sizing:border-box}
</style></head><body>DSH Web 界面已停止。运行 “DSH: 重启官方 Web 界面” 重新启动。</body></html>`;
}

class WebViewProvider {
  constructor() {
    this.view = null;
  }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = loadingHtml();
    view.webview.onDidReceiveMessage((message) => {
      if (message.type === 'dropLog') OUTPUT.appendLine('[dsh-web] ' + message.text);
    });
    view.onDidDispose(() => {
      this.view = null;
    });
    this.load();
  }

  async load() {
    try {
      const url = await startWeb();
      if (this.view) {
        this.view.webview.html = iframeHtml(url);
        OUTPUT.appendLine('[bridge] 官方界面 iframe 已设置');
      }
    } catch (error) {
      OUTPUT.appendLine('[bridge] 官方 Web UI 启动失败: ' + ((error && error.stack) || error.message));
      if (this.view) this.view.webview.html = errorHtml(error.message || String(error));
    }
  }

  reload() {
    if (!this.view) return;
    this.view.webview.html = loadingHtml();
    this.load();
  }

  stopped() {
    if (this.view) this.view.webview.html = stoppedHtml();
  }

  sharePaths(paths) {
    if (!this.view || !paths.length) return false;
    this.view.webview.postMessage({ type: 'dsh-share', paths });
    OUTPUT.appendLine('[dsh-web] 分享 ' + paths.length + ' 个文件');
    return true;
  }
}

// Explorer right-click / command palette fallback for when VS Code blocks the
// drag into a webview.
async function shareFileCommand(uri) {
  if (!webView || !webView.view) {
    vscode.window.showWarningMessage('请先打开“官方界面”，再分享文件。');
    return;
  }
  if (uri && uri.fsPath) {
    webView.sharePaths([uri.fsPath]);
    return;
  }
  const files = await vscode.workspace.findFiles('**/*', '**/{node_modules,.git}/**', 200);
  if (!files.length) {
    vscode.window.showWarningMessage('当前工作区没有可分享的文件。');
    return;
  }
  const picks = await vscode.window.showQuickPick(
    files.map((file) => ({ label: vscode.workspace.asRelativePath(file), description: file.fsPath })),
    { canPickMany: true, placeHolder: '选择要分享到 DSH 官方界面的文件' },
  );
  if (picks && picks.length) webView.sharePaths(picks.map((pick) => pick.description));
}

async function ensureMcp(diff) {
  if (mcpServer) return mcpServer;
  const port = config().get('mcpPort') || 34567;
  let token = extensionContext ? extensionContext.globalState.get('dshMcpToken') : '';
  if (!token) {
    token = crypto.randomBytes(24).toString('hex');
    if (extensionContext) await extensionContext.globalState.update('dshMcpToken', token);
  }
  mcpServer = new McpHttpServer({
    name: 'vscode',
    version: '0.2.0',
    tools: createTools(diff),
    port,
    token,
    instructions: [
      "You are connected to the user's VS Code workspace through this MCP server.",
      'Call mcp__vscode__get_editor_context before guessing what "this file", "my selection", or the current workspace means.',
      'Use mcp__vscode__open_file to show a file at a line, mcp__vscode__show_diff to present a whole-file change for review, and mcp__vscode__get_diagnostics for current errors and warnings.',
      'Use mcp__vscode__run_in_terminal to run builds/tests/git commands in the integrated terminal and read their output, and mcp__vscode__start_debugging to launch a launch.json configuration.',
      'Prefer editing files on disk with your own tools; the user sees changes live in the editor.',
    ].join(' '),
    log: (line) => OUTPUT.appendLine(line),
  });
  await mcpServer.start();
  writeDesktopMcp(mcpServer);
  return mcpServer;
}

async function syncSkillsCommand() {
  const folder = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
  if (!folder) {
    vscode.window.showWarningMessage('请先打开一个文件夹，技能的同步目标是项目内的 .dsh/skills 与 .github/skills。');
    return;
  }
  const root = folder.uri.fsPath;
  const copilotRoot = path.join(root, '.github', 'skills');
  const dshRoot = path.join(root, '.dsh', 'skills');
  const userDshRoot = path.join(os.homedir(), '.dsh', 'skills');

  const report = syncSkills({ copilotRoot, dshRoot }).concat(
    importSkills({ fromRoot: userDshRoot, toRoot: copilotRoot, direction: 'DSH 用户技能 → Copilot' }),
  );
  const copied = (direction) => report.filter((item) => item.kind === 'copied' && item.direction === direction).length;
  const conflicts = report.filter((item) => item.kind === 'conflict');
  const parts = [
    `Copilot: +${copied('DSH → Copilot') + copied('DSH 用户技能 → Copilot')}`,
    `DSH: +${copied('Copilot → DSH')}`,
  ];
  if (conflicts.length) parts.push(`冲突跳过 ${conflicts.length}`);
  OUTPUT.appendLine(`[skills] ${parts.join('，')}`);
  for (const item of report) OUTPUT.appendLine(`[skills] ${item.kind}\t${item.direction}\t${item.skill}`);
  const action = await vscode.window.showInformationMessage(`技能同步完成（${parts.join('，')}）`, '查看详情');
  if (action) OUTPUT.show();
}

function activate(context) {
  extensionContext = context;
  context.subscriptions.push(OUTPUT);
  OUTPUT.appendLine('[bridge] 激活 DeepSeek Harness 面板');

  const diff = createDiffRegistry(context);
  ensureMcp(diff).catch((error) => {
    OUTPUT.appendLine('[bridge] MCP 服务启动失败：' + error.message);
  });

  const web = new WebViewProvider();
  webView = web;
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('dsh-web', web, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );

  const focus = () => vscode.commands.executeCommand('workbench.view.extension.dsh-bridge');
  context.subscriptions.push(
    vscode.commands.registerCommand('dsh-bridge.openWeb', async () => {
      try {
        await vscode.commands.executeCommand('dsh-web.focus');
      } catch {
        await focus();
      }
    }),
    vscode.commands.registerCommand('dsh-bridge.restartWeb', async () => {
      await stopWeb();
      web.reload();
    }),
    vscode.commands.registerCommand('dsh-bridge.stopWeb', async () => {
      await stopWeb();
      web.stopped();
    }),
    vscode.commands.registerCommand('dsh-bridge.syncSkills', syncSkillsCommand),
    vscode.commands.registerCommand('dsh-bridge.shareFile', shareFileCommand),
    vscode.commands.registerCommand('dsh-bridge.showOutput', () => OUTPUT.show()),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      ensureDshWorkspace().catch((error) => OUTPUT.appendLine('[dsh-workspace] ' + error.message));
    }),
  );
  ensureDshWorkspace().catch((error) => OUTPUT.appendLine('[dsh-workspace] ' + error.message));
  OUTPUT.appendLine('[bridge] 面板已注册，等待打开');
}

async function deactivate() {
  await stopWeb();
  if (mcpServer) await mcpServer.close();
  mcpServer = null;
}

module.exports = { activate, deactivate };
