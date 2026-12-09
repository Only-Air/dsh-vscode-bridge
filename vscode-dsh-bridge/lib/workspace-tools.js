'use strict';

// The VS Code half of the bridge: MCP tools the DSH agent can call, plus the
// snapshot injected into prompts. Everything here runs in the extension host.

const path = require('node:path');
const vscode = require('vscode');
const { pushLines, tailLines, tailText } = require('./terminal-log');

const MAX_SELECTION = 8000;
const MAX_DIAGNOSTICS = 8;
const MAX_TERMINAL_LINES = 400;
const MAX_EXECUTION_CHARS = 200000;
const MAX_RUN_OUTPUT = 50000;

function workspaceRoot() {
  const folders = vscode.workspace.workspaceFolders;
  return folders && folders.length ? folders[0].uri.fsPath : undefined;
}

function relative(file) {
  try {
    return vscode.workspace.asRelativePath(file, false) || file;
  } catch {
    return file;
  }
}

function activeSelection() {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) return undefined;
  const { start, end } = editor.selection;
  return {
    text: editor.document.getText(editor.selection).slice(0, MAX_SELECTION),
    startLine: start.line + 1,
    endLine: end.line + 1,
  };
}

function diagnosticsFor(file) {
  const all = vscode.languages.getDiagnostics();
  const entries = [];
  for (const [uri, list] of all) {
    if (file && uri.fsPath !== file) continue;
    for (const diagnostic of list) {
      if (diagnostic.severity > vscode.DiagnosticSeverity.Warning) continue;
      entries.push({
        file: relative(uri.fsPath),
        line: diagnostic.range.start.line + 1,
        severity: diagnostic.severity === vscode.DiagnosticSeverity.Error ? 'error' : 'warning',
        message: diagnostic.message.slice(0, 200),
      });
      if (entries.length >= MAX_DIAGNOSTICS) break;
    }
    if (entries.length >= MAX_DIAGNOSTICS) break;
  }
  return entries;
}

function contextSnapshot() {
  const editor = vscode.window.activeTextEditor;
  const file = editor ? editor.document.uri.fsPath : undefined;
  return {
    workspace: workspaceRoot(),
    file: file ? relative(file) : undefined,
    language: editor ? editor.document.languageId : undefined,
    selection: activeSelection(),
    diagnostics: diagnosticsFor(file).map((item) => `${item.file}:${item.line} ${item.severity}: ${item.message}`),
  };
}

function resolvePath(input) {
  if (!input) throw new Error('缺少 path');
  if (path.isAbsolute(input)) return input;
  const root = workspaceRoot();
  if (!root) throw new Error('没有打开的工作区');
  return path.join(root, input);
}

function openFile(args) {
  const file = resolvePath(args.path);
  const uri = vscode.Uri.file(file);
  const line = Math.max(1, Number(args.line) || 1);
  return vscode.workspace
    .openTextDocument(uri)
    .then((document) =>
      vscode.window.showTextDocument(document, {
        preview: false,
        selection: new vscode.Range(line - 1, 0, line - 1, 0),
      }),
    )
    .then(() => `已在 VS Code 打开 ${relative(file)}:${line}`);
}

function createDiffRegistry(context) {
  const contents = new Map();
  const emitter = new vscode.EventEmitter();
  const provider = {
    onDidChange: emitter.event,
    provideTextDocumentContent(uri) {
      return contents.get(uri.toString()) || '';
    },
  };
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider('dsh-diff', provider),
    emitter,
  );
  return (original, proposed, title) => {
    const right = vscode.Uri.from({ scheme: 'dsh-diff', path: original.fsPath, query: String(Date.now()) });
    contents.set(right.toString(), proposed);
    return vscode.commands.executeCommand('vscode.diff', original, right, title);
  };
}

// Shell-integration capture: every command that runs in an integrated terminal
// after activation is buffered, so run_in_terminal can return its output and
// get_terminal_output can show the user's recent commands too.
const terminalLog = new Map();
const executions = new Map();
let tracking = false;

function trackTerminals() {
  if (tracking) return;
  tracking = true;
  vscode.window.onDidStartTerminalShellExecution((event) => {
    const record = { output: '', done: false, exitCode: undefined, resolve: null, wait: null };
    record.wait = new Promise((resolve) => {
      record.resolve = resolve;
    });
    executions.set(event.execution, record);
    const finish = () => {
      if (record.done) return;
      record.done = true;
      const entry = terminalLog.get(event.terminal) || { name: event.terminal.name, lines: [] };
      pushLines(entry.lines, record.output, MAX_TERMINAL_LINES);
      terminalLog.set(event.terminal, entry);
      record.resolve(record);
    };
    (async () => {
      try {
        for await (const chunk of event.execution.read()) {
          record.output += chunk;
          if (record.output.length > MAX_EXECUTION_CHARS) record.output = record.output.slice(-MAX_EXECUTION_CHARS);
        }
      } catch {}
      finish();
    })();
  });
  vscode.window.onDidEndTerminalShellExecution((event) => {
    const record = executions.get(event.execution);
    if (!record) return;
    record.exitCode = event.exitCode;
    record.done = true;
    record.resolve(record);
    if (executions.size > 50) executions.delete(executions.keys().next().value);
  });
  vscode.window.onDidCloseTerminal((terminal) => terminalLog.delete(terminal));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function terminal() {
  return vscode.window.terminals.find((entry) => entry.name === 'DSH') || vscode.window.createTerminal({ name: 'DSH', cwd: workspaceRoot() });
}

function waitShell(term, timeoutMs = 8000) {
  if (term.shellIntegration) return Promise.resolve(term.shellIntegration);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sub.dispose();
      reject(new Error('shell integration 未就绪'));
    }, timeoutMs);
    const sub = vscode.window.onDidChangeTerminalShellIntegration((event) => {
      if (event.terminal !== term) return;
      clearTimeout(timer);
      sub.dispose();
      resolve(event.shellIntegration);
    });
  });
}

async function runInTerminal(args) {
  const command = String(args.command || '').trim();
  if (!command) throw new Error('缺少 command');
  const term = terminal();
  term.show(true);
  let execution;
  try {
    const shell = await waitShell(term);
    execution = shell.executeCommand(command);
  } catch {
    term.sendText(command, true);
    return '命令已发送到 VS Code 终端（该终端没有 shell integration，无法读取输出）。';
  }
  for (let i = 0; i < 30 && !executions.get(execution); i += 1) await sleep(100);
  let record = executions.get(execution);
  if (!record) {
    record = { output: '', done: false, exitCode: undefined };
    try {
      for await (const chunk of execution.read()) record.output += chunk;
    } catch {}
    record.done = true;
  }
  // shortcut: VS Code API cannot cancel a running command; on timeout we stop
  // waiting and report the partial output, the command keeps running.
  const timeout = Math.max(1000, Math.min(300000, Number(args.timeoutMs) || 60000));
  if (record.wait) await Promise.race([record.wait, sleep(timeout)]);
  const status = record.exitCode === undefined ? (record.done ? '已完成' : '仍在运行') : '退出码 ' + record.exitCode;
  return `命令：${command}\n状态：${status}\n输出：\n${tailText(record.output, MAX_RUN_OUTPUT) || '(无输出)'}`;
}

function getTerminalOutput(args) {
  trackTerminals();
  const want = String(args.name || '');
  const max = Math.max(1, Math.min(MAX_TERMINAL_LINES, Number(args.maxLines) || 120));
  const parts = [];
  for (const [, entry] of terminalLog) {
    if (want && entry.name !== want) continue;
    parts.push(`# ${entry.name}\n${tailLines(entry.lines, max).join('\n')}`);
  }
  return parts.length ? parts.join('\n\n') : '还没有捕获到终端输出（需要终端启用 shell integration，且命令在扩展激活后执行）。';
}

async function startDebugging(args) {
  const folder = (vscode.workspace.workspaceFolders || [])[0];
  const name = String(args.configName || '').trim();
  let started;
  if (name) {
    started = await vscode.debug.startDebugging(folder, name);
  } else {
    await vscode.commands.executeCommand('workbench.action.debug.start');
    started = Boolean(vscode.debug.activeDebugSession);
  }
  await sleep(500);
  const session = vscode.debug.activeDebugSession;
  return JSON.stringify({ started: Boolean(started), session: session ? session.name : '' }, null, 2);
}

function createTools(openDiff) {
  trackTerminals();
  return [
    {
      name: 'get_editor_context',
      description:
        'Returns the VS Code editor context: workspace root, active file, language, selected text, diagnostics, and open editors. Call it before answering questions about "this file" or "my selection".',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const open = vscode.window.tabGroups.all
          .flatMap((group) => group.tabs)
          .map((tab) => (tab.input && tab.input.uri ? relative(tab.input.uri.fsPath) : undefined))
          .filter(Boolean)
          .slice(0, 20);
        return JSON.stringify({ ...contextSnapshot(), openEditors: open }, null, 2);
      },
    },
    {
      name: 'get_diagnostics',
      description: 'Returns current VS Code errors and warnings, optionally filtered to one file path.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (args) => {
        const file = args.path ? resolvePath(args.path) : undefined;
        const entries = diagnosticsFor(file);
        return entries.length
          ? entries.map((item) => `${item.file}:${item.line} ${item.severity}: ${item.message}`).join('\n')
          : '没有错误或警告。';
      },
    },
    {
      name: 'open_file',
      description: 'Opens a file in the VS Code editor at an optional 1-based line. Use it to show the user the code you are working on.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' }, line: { type: 'number' } },
        required: ['path'],
      },
      handler: openFile,
    },
    {
      name: 'show_diff',
      description:
        'Shows a side-by-side diff in VS Code between a file on disk and proposed new content. Use it to present a change for review before or after writing it.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path, absolute or workspace-relative.' },
          content: { type: 'string', description: 'Proposed new content of the whole file.' },
          title: { type: 'string' },
        },
        required: ['path', 'content'],
      },
      handler: async (args) => {
        const file = resolvePath(args.path);
        const uri = vscode.Uri.file(file);
        const proposed = String(args.content);
        if (proposed.length > 400000) throw new Error('内容太大，超过 400KB');
        await openDiff(uri, proposed, args.title || `DSH 建议修改 ${relative(file)}`);
        return `已打开 diff：${relative(file)}`;
      },
    },
    {
      name: 'get_selection',
      description: 'Returns the exact text currently selected in the active VS Code editor.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor || editor.selection.isEmpty) return '当前没有选中文本。';
        return editor.document.getText(editor.selection);
      },
    },
    {
      name: 'run_in_terminal',
      description:
        'Runs a command in the "DSH" VS Code integrated terminal and returns its output and exit code. Use it for builds, tests and git commands so the user sees them in the terminal.',
      inputSchema: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          timeoutMs: { type: 'number', description: 'Max wait in ms (default 60000, max 300000).' },
        },
        required: ['command'],
      },
      handler: runInTerminal,
    },
    {
      name: 'get_terminal_output',
      description:
        'Returns recent VS Code terminal output captured via shell integration since the extension started, including commands run with run_in_terminal. Optionally filter by terminal name.',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string' }, maxLines: { type: 'number' } },
      },
      handler: async (args) => getTerminalOutput(args || {}),
    },
    {
      name: 'start_debugging',
      description:
        'Starts a VS Code debug session. Pass configName to launch a specific launch.json configuration; omit it to start the currently selected configuration.',
      inputSchema: {
        type: 'object',
        properties: { configName: { type: 'string' } },
      },
      handler: async (args) => startDebugging(args || {}),
    },
  ];
}

module.exports = { createTools, createDiffRegistry, contextSnapshot, workspaceRoot };
