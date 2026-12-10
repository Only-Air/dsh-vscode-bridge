'use strict';

// Reads files dropped from the VS Code explorer into the embedded web UI.
// Only files inside a workspace root are shared, so the proxy route cannot be
// used to read arbitrary local files.

const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');

const MIME = {
  '.txt': 'text/plain', '.md': 'text/markdown', '.json': 'application/json',
  '.js': 'text/javascript', '.ts': 'text/typescript', '.py': 'text/x-python',
  '.lua': 'text/x-lua', '.html': 'text/html', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf',
  '.zip': 'application/zip',
};

function inside(root, file) {
  const rel = path.relative(path.resolve(root), file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function readSharedFiles(roots, paths, { maxBytes = 10 * 1024 * 1024 } = {}) {
  const out = [];
  for (const input of paths.slice(0, 10)) {
    let file;
    try {
      file = path.resolve(input.startsWith('file://') ? fileURLToPath(input) : input);
    } catch {
      continue;
    }
    if (!roots.some((root) => inside(root, file))) continue;
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > maxBytes) continue;
      out.push({
        name: path.basename(file),
        type: MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        data: fs.readFileSync(file).toString('base64'),
      });
    } catch {
      // Unreadable files are skipped instead of failing the whole drop.
    }
  }
  return out;
}

module.exports = { readSharedFiles, inside };
