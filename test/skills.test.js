'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { syncSkills, importSkills } = require('../lib/skills');

function skill(root, name, body) {
  fs.mkdirSync(path.join(root, name), { recursive: true });
  fs.writeFileSync(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: demo\n---\n${body}`);
}

test('syncSkills copies both ways and never overwrites conflicts', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-skills-'));
  const copilot = path.join(tmp, '.github', 'skills');
  const dsh = path.join(tmp, '.dsh', 'skills');
  skill(copilot, 'from-copilot', 'copilot body');
  skill(dsh, 'from-dsh', 'dsh body');

  const first = syncSkills({ copilotRoot: copilot, dshRoot: dsh });
  assert.strictEqual(fs.readFileSync(path.join(dsh, 'from-copilot', 'SKILL.md'), 'utf8').includes('copilot body'), true);
  assert.strictEqual(fs.readFileSync(path.join(copilot, 'from-dsh', 'SKILL.md'), 'utf8').includes('dsh body'), true);
  assert.strictEqual(first.filter((item) => item.kind === 'copied').length, 2);

  fs.writeFileSync(path.join(copilot, 'from-dsh', 'SKILL.md'), '---\nname: from-dsh\ndescription: changed\n---\n');
  const second = syncSkills({ copilotRoot: copilot, dshRoot: dsh });
  assert.ok(second.some((item) => item.kind === 'conflict' && item.skill === 'from-dsh'));
  assert.strictEqual(fs.readFileSync(path.join(dsh, 'from-dsh', 'SKILL.md'), 'utf8').includes('dsh body'), true);
});

test('importSkills copies user DSH skills into the workspace once', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-import-'));
  const user = path.join(tmp, 'user');
  const copilot = path.join(tmp, 'copilot');
  skill(user, 'ponytail', 'user skill');

  importSkills({ fromRoot: user, toRoot: copilot, direction: 'DSH 用户技能 → Copilot' });
  assert.strictEqual(fs.existsSync(path.join(copilot, 'ponytail', 'SKILL.md')), true);
  const again = importSkills({ fromRoot: user, toRoot: copilot, direction: 'DSH 用户技能 → Copilot' });
  assert.deepStrictEqual(again, []);
});
