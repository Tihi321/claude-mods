#!/usr/bin/env node
// Factory mutation check: inject each defect from factory/mutations.json into the real source,
// run the repo.md `## Verify` commands, and expect them to fail. A defect the gate does not catch
// ("escaped") is a class of bug that can merge with every check green.
//
// Usage: node mutate.mjs [repo-dir] [--timeout <seconds per command>] [--only <id,id>]
// Writes factory/mutations-report.md. Restores every file it touched, also on Ctrl+C.
// Needs a clean working tree (factory/ is ignored via .git/info/exclude).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  if (i === -1) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const timeoutSec = Number(opt('--timeout', '600'));
const only = opt('--only', null)?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;
const repo = resolve(args[0] ?? '.');
const factory = join(repo, 'factory');

function die(msg) { console.error(`mutate: ${msg}`); process.exit(2); }

// ---- inputs ---------------------------------------------------------------------------------
function verifyCommands(repoMd) {
  const lines = repoMd.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Verify\b/i.test(l));
  if (start === -1) return [];
  const cmds = [];
  for (const l of lines.slice(start + 1)) {
    if (/^##\s/.test(l)) break;
    const m = /^\s*(?:[-*]|\d+\.)\s+`([^`]+)`/.exec(l);
    if (m) cmds.push(m[1]);
  }
  return cmds;
}

if (!existsSync(join(factory, 'repo.md'))) die('factory/repo.md not found; run /factory bootstrap first');
const commands = verifyCommands(readFileSync(join(factory, 'repo.md'), 'utf8'));
if (!commands.length) die('factory/repo.md has no `## Verify` list of `command` lines');
if (!existsSync(join(factory, 'mutations.json'))) die('factory/mutations.json not found; run /factory mutate init');
let defects;
try { defects = JSON.parse(readFileSync(join(factory, 'mutations.json'), 'utf8')).defects; }
catch (e) { die(`factory/mutations.json: ${e.message}`); }
if (!Array.isArray(defects) || !defects.length) die('factory/mutations.json has no "defects" array');
if (only) defects = defects.filter((d) => only.includes(d.id));

const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
const dirty = git('status', '--porcelain', '--untracked-files=no').stdout.trim();
if (dirty) die(`working tree is not clean:\n${dirty}`);

// ---- restore on interrupt ---------------------------------------------------------------------
const touched = new Map(); // abs path -> original bytes
function restoreAll() {
  for (const [file, bytes] of touched) writeFileSync(file, bytes);
  touched.clear();
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { restoreAll(); process.exit(130); });
process.on('exit', restoreAll);

function runGate() {
  for (const cmd of commands) {
    const r = spawnSync(cmd, { cwd: repo, shell: true, encoding: 'utf8', timeout: timeoutSec * 1000, maxBuffer: 64 * 1024 * 1024 });
    if (r.error?.code === 'ETIMEDOUT') return { red: true, by: `${cmd} (timed out)` };
    if (r.status !== 0) return { red: true, by: `${cmd} (exit ${r.status})` };
  }
  return { red: false, by: null };
}

// ---- baseline: the gate must be green on the untouched tree --------------------------------------
console.log(`baseline: ${commands.join(' && ')}`);
const base = runGate();
if (base.red) die(`baseline is red (${base.by}); fix the gate before measuring it`);

// ---- each defect ----------------------------------------------------------------------------------
const results = [];
for (const d of defects) {
  const file = join(repo, d.file ?? '');
  let status, by = null;
  if (!d.id || !d.file || typeof d.find !== 'string' || typeof d.replace !== 'string') status = 'NOT_INJECTED';
  else if (!existsSync(file)) status = 'NOT_INJECTED';
  else {
    const original = readFileSync(file);
    const text = original.toString('utf8');
    const hits = text.split(d.find).length - 1;
    if (hits !== 1) status = 'NOT_INJECTED';
    else {
      touched.set(file, original);
      writeFileSync(file, text.replace(d.find, () => d.replace));
      try {
        const r = runGate();
        status = r.red ? 'CAUGHT' : 'ESCAPED';
        by = r.by;
      } finally { restoreAll(); }
    }
  }
  results.push({ ...d, status, by });
  console.log(`${status.padEnd(12)} ${d.id ?? '(no id)'}${by ? `  <- ${by}` : ''}`);
}

const still = git('status', '--porcelain', '--untracked-files=no').stdout.trim();
if (still) die(`tree not clean after run, check by hand:\n${still}`);

// ---- report ------------------------------------------------------------------------------------
const n = (s) => results.filter((r) => r.status === s).length;
const lines = [
  '# Mutation report', '',
  `at: ${new Date().toISOString()}`,
  `caught: ${n('CAUGHT')}`,
  `escaped: ${n('ESCAPED')}`,
  `not-injected: ${n('NOT_INJECTED')}`,
  `gate: ${commands.join(' && ')}`, '',
  '## Escaped', '',
  ...(n('ESCAPED') ? results.filter((r) => r.status === 'ESCAPED').map((r) => `- ${r.id} (${r.file}) - ${r.why ?? ''}`) : ['none']),
  '', '## Not injected (anchor not found exactly once; fix the defect entry)', '',
  ...(n('NOT_INJECTED') ? results.filter((r) => r.status === 'NOT_INJECTED').map((r) => `- ${r.id ?? '(no id)'} (${r.file ?? '?'})`) : ['none']),
  '', '## Caught', '',
  ...(n('CAUGHT') ? results.filter((r) => r.status === 'CAUGHT').map((r) => `- ${r.id} <- ${r.by}`) : ['none']),
  '',
];
if (!only) writeFileSync(join(factory, 'mutations-report.md'), lines.join('\n'));
console.log(`\ncaught ${n('CAUGHT')}, escaped ${n('ESCAPED')}, not injected ${n('NOT_INJECTED')}${only ? ' (--only: report not written)' : ''}`);
process.exit(n('ESCAPED') ? 1 : 0);
