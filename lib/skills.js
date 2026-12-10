'use strict';

// Copies SKILL.md bundles between Copilot's workspace skill root and DSH's
// project skill root. Never overwrites: an existing target with different
// content is reported as a conflict and left alone.

const fs = require('node:fs');
const path = require('node:path');

const SKILL_FILE = 'SKILL.md';

function hasSkill(dir) {
  return fs.existsSync(path.join(dir, SKILL_FILE));
}

function listSkills(root) {
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && hasSkill(path.join(root, entry.name)))
    .map((entry) => entry.name)
    .sort();
}

function sameSkill(a, b) {
  try {
    return fs.readFileSync(path.join(a, SKILL_FILE), 'utf8') === fs.readFileSync(path.join(b, SKILL_FILE), 'utf8');
  } catch {
    return false;
  }
}

function syncSkills({ copilotRoot, dshRoot }) {
  const report = [];
  if (!copilotRoot || !dshRoot) throw new Error('缺少技能目录');
  fs.mkdirSync(copilotRoot, { recursive: true });
  fs.mkdirSync(dshRoot, { recursive: true });
  copyMissing(dshRoot, copilotRoot, 'DSH → Copilot', report);
  copyMissing(copilotRoot, dshRoot, 'Copilot → DSH', report);
  return report;
}

function copyMissing(fromRoot, toRoot, direction, report) {
  for (const name of listSkills(fromRoot)) {
    const source = path.join(fromRoot, name);
    const target = path.join(toRoot, name);
    if (!fs.existsSync(target)) {
      fs.cpSync(source, target, { recursive: true });
      report.push({ direction, skill: name, kind: 'copied' });
    } else if (!sameSkill(source, target)) {
      report.push({ direction, skill: name, kind: 'conflict' });
    }
  }
}

function importSkills({ fromRoot, toRoot, direction = 'import' }) {
  const report = [];
  if (!fromRoot || !toRoot) throw new Error('缺少技能目录');
  fs.mkdirSync(toRoot, { recursive: true });
  copyMissing(fromRoot, toRoot, direction, report);
  return report;
}

module.exports = { syncSkills, importSkills, listSkills };
