'use strict';

// Pure line-buffer helpers used by the terminal tools (kept free of the vscode
// API so they can be unit-tested).

function pushLines(lines, text, max) {
  for (const line of String(text).split(/\r?\n/)) {
    if (line) lines.push(line);
  }
  if (lines.length > max) lines.splice(0, lines.length - max);
  return lines;
}

function tailLines(lines, max) {
  return lines.slice(-max);
}

function tailText(text, max) {
  return text.length > max ? `…（已截断 ${text.length - max} 字符）\n` + text.slice(-max) : text;
}

module.exports = { pushLines, tailLines, tailText };
