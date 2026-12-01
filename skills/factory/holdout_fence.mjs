#!/usr/bin/env node
// Holdout fence (PreToolUse hook). Holdout scenarios live outside the repo, in
// ~/.claude/factory-holdout/<repo>/HOLDOUT.md. Only the factory-holdout-writer and
// factory-holdout-verifier subagents may touch that folder. Every other caller (builder,
// reviewers, the orchestrator itself) is refused with exit 2 when its tool call names it.
//
// It also refuses any agent edit of this hook. Installed per repo by `/factory holdout` into
// .claude/settings.local.json; read the factory skill for the exact entry.
//
// It is a fence against accidents and drift, not a security boundary: a determined caller
// could build the path at run time. Exposure is reduced further because the folder is
// outside the repo, so no in-repo search can reach it.
import { readFileSync } from 'node:fs';

const ALLOWED = new Set(['factory-holdout-writer', 'factory-holdout-verifier']);
const NAMED = /factory-holdout(?![-\w]*(?:writer|verifier)\b)/i; // the folder, not the agent names
const FENCE = /holdout_fence\.mjs/i;
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const MUTATES = /(>|\btee\b|\bsed\s+-\w*i|\b(rm|mv|cp)\b|Set-Content|Out-File|Remove-Item|Move-Item|Copy-Item)/i;

function refuse(reason) {
  process.stderr.write(`Blocked by the holdout fence: ${reason}. Holdout scenarios are only for the `
    + 'factory-holdout-writer and factory-holdout-verifier subagents.\n');
  process.exit(2);
}

let raw = '';
try { raw = readFileSync(0, 'utf8'); } catch { process.exit(0); }
let event;
try { event = JSON.parse(raw); } catch {
  // Unparseable input: refuse only if it could be about the holdout, never block unrelated work.
  if (NAMED.test(raw)) refuse('the fence could not read this call');
  process.exit(0);
}

const tool = event.tool_name ?? '';
const input = event.tool_input ?? {};
const text = JSON.stringify(input).replace(/\\\\/g, '/');

if (FENCE.test(text) && (WRITE_TOOLS.has(tool) || (/^(Bash|PowerShell)$/.test(tool) && MUTATES.test(input.command ?? '')))) {
  refuse('the fence itself only changes by hand');
}
if (ALLOWED.has(event.agent_type)) process.exit(0);
if ((tool === 'Agent' || tool === 'Task') && ALLOWED.has(input.subagent_type)) process.exit(0);
if (NAMED.test(text)) refuse('the call names the holdout folder');
process.exit(0);
