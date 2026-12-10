'use strict';

// Writes the VS Code workspace MCP endpoint into the DSH Tauri desktop
// profile as a marked, idempotent patch block. The desktop host loads
// cordis.patch.yml on startup, so a DSH Tauri restart is required.

const START = '# dsh-bridge-mcp-start';
const END = '# dsh-bridge-mcp-end';

function block(url, token) {
  return [
    START,
    '# 由 vscode-dsh-bridge 扩展维护，删除本块即可撤销；重启 DSH Tauri 后生效。',
    '- insert:',
    '    - id: vscode-workspace-mcp',
    "      name: '@deepseek-ai/dsh-mcp-client'",
    '      config:',
    '        serverName: vscode',
    '        transport: streamable-http',
    '        url: ' + JSON.stringify(url),
    '        headers:',
    "          Authorization: 'Bearer " + token + "'",
    '        failOnStartupError: false',
    END,
  ].join('\n');
}

function upsert(text, url, token) {
  const start = text.indexOf(START);
  const end = start >= 0 ? text.indexOf(END, start) : -1;
  if (start >= 0 && end > start) {
    const next = text.slice(0, start) + block(url, token) + text.slice(end + END.length);
    const normalized = next.endsWith('\n') ? next : next + '\n';
    return { text: normalized, changed: normalized !== text };
  }
  const sep = text.length && !text.endsWith('\n') ? '\n' : '';
  return { text: text + sep + block(url, token) + '\n', changed: true };
}

module.exports = { upsert, block, START, END };
