---
name: factory
description: Run a feature through a small "software factory" in the current repo - spec-writer, builder, four parallel reviewers (security, ux, ui, code), and an approver, with durable state in factory/board.json and a live dashboard. Use for "/factory <feature>", "/factory next", "/factory approve <job-id>", "/factory rework <job-id> <note>", "/factory learn", "/factory holdout", "/factory mutate".
---

# Factory

The session running this skill is the **orchestrator**. It runs the loop below, starts every
agent, and is the **only writer of `factory/board.json`**. Agents get their context from files,
never from the conversation, and each writes only its own file.

Role definitions live in `~/.claude/agents/` (`factory-spec-writer`, `factory-builder`,
`factory-review-security`, `factory-review-ux`, `factory-review-ui`, `factory-review-code`,
`factory-approver`). A role definition is not an agent type in this harness: every agent you
start must be told to read its role file first.

## The loop (edit this to change the factory)

```
                   ┌──────────────────┐
                   │     feature      │
                   └─────────┬────────┘
                             ▼
                   ┌──────────────────┐
                   │   spec-writer    │
                   └─────────┬────────┘
                             ▼
                   ┌──────────────────┐
                   │     builder      │◄────────────────────┐
                   └─────────┬────────┘                     │
                             ▼                              │
                   ┌──────────────────┐   FAIL: resume      │
                   │ gate (orchestr.) ├─────────────────────┤
                   │ repo.md ## Verify│   builder (max 2)   │
                   └─────────┬────────┘                     │
                             ▼ PASS                         │
        ┌─────────────┬──────┴──────┬─────────────┐         │
        ▼             ▼             ▼             ▼         │
  ┌───────────┐ ┌───────────┐ ┌───────────┐ ┌───────────┐   │
  │  security │ │     ux    │ │ ui design │ │    code   │   │
  └─────┬─────┘ └─────┬─────┘ └─────┬─────┘ └─────┬─────┘   │
        └─────────────┴──────┬──────┴─────────────┘         │
                             ▼                              │
                   ┌──────────────────┐   any CHANGES:      │
                   │   WAIT FOR ALL   ├─────────────────────┘
                   │   4 reviews in   │   resume builder
                   └─────────┬────────┘   (max 2 rounds)
                             ▼ all PASS
                   ┌──────────────────┐
                   │     approver     │
                   └─┬───────────────┬┘
             APPROVE │               │ ESCALATE
                     ▼               ▼
              ┌─────────────┐ ┌─────────────┐
              │merge to main│ │ needs-human │ ◄── /factory approve
              └─────────────┘ └─────────────┘
```

Roles (global, in `~/.claude/agents/`):

| Stage | Role file | Writes |
|---|---|---|
| spec | `factory-spec-writer` | `jobs/<id>/spec.md` |
| build | `factory-builder` | code on `factory/<id>` + `jobs/<id>/build.md` |
| review | `factory-review-security` | `round-N/review-security.md` |
| review | `factory-review-ux` | `round-N/review-ux.md` |
| review | `factory-review-ui` | `round-N/review-ui.md` |
| review | `factory-review-code` | `round-N/review-code.md` |
| approve | `factory-approver` | `jobs/<id>/decision.md` |

The gate is not an agent: the orchestrator runs the `## Verify` commands itself and writes
`round-N/gate.md`. Reviewers only ever see a branch that passed the gate, and the verdict on
"does it work" never rests on the builder's own report.

When the repo has holdout scenarios (see **Holdout**), a fifth check runs next to the four
reviews: `factory-holdout-verifier`, which checks the branch against acceptance scenarios the
builder and reviewers never see. `HOLDOUT: FAIL` counts as `CHANGES`.

The gate is only as good as the tests behind it. `/factory mutate` (see **Mutation check**)
measures that by planting known bugs and counting how many the gate misses.

Each role file's `model:` front matter applies; the caller may override it per child. Start each
stage with the role file and a self-contained prompt.

## File system (in the target repo)

```
factory/
  repo.md                          # repo profile written at bootstrap; every agent reads it
  lessons.md                       # rules learned from past reviews; every agent reads it
  lessons-proposed.md              # candidate rules waiting for the user's yes (/factory learn)
  mutations.json                   # planted defects the gate must catch (/factory mutate)
  mutations-report.md              # last mutation run: caught / escaped / not injected
  board.json                       # durable state, drives the dashboard
  dashboard.html                   # visual board, polls board.json
  backlog.md                       # queue of features for /factory next
  jobs/003-rate-limiting/          # one folder per job
    spec.md
    build.md
    round-1/                       # one folder per review round, one file per reviewer
      gate.md                      # orchestrator's run of repo.md ## Verify (before reviews)
      holdout.md                   # holdout verdicts (ids, titles, what a user sees; no steps)
      review-security.md
      review-ux.md
      review-ui.md
      review-code.md
    decision.md
```

## Bootstrap (first run in a repo, or whenever `factory/` is missing pieces)

1. Confirm the cwd is a git repo. Find the default branch (`main` or `master`; prefer
   `git symbolic-ref refs/remotes/origin/HEAD`, else whichever exists).
2. Add `factory/` to `.git/info/exclude` so factory state never moves with branch switches and
   never dirties the tree. Do not edit `.gitignore`.
3. **Inspect the repo** and write `factory/repo.md`: language(s) and framework, package manager,
   how to install, build, lint and **test** (exact commands, verified by running the test command
   once if cheap), whether it has a UI (and how to run it), source layout, conventions from
   `CLAUDE.md` / `AGENTS.md` / `CONTRIBUTING.md`, and the default branch. Keep it under ~60 lines.
   End it with a `## Verify` section: the exact deterministic commands the gate runs, in order
   (tests, then lint/typecheck/build where the repo has them), one per line in backticks, and
   where test files live (globs). Verify each command once at bootstrap. Prefer the fast
   commands; the gate runs every round. If the repo has no tests, say so there: the gate then
   runs build/lint only and the approver must ESCALATE (no deterministic check of behaviour).
   Refresh it only when asked or clearly stale. An existing `repo.md` without `## Verify` counts
   as a missing piece: add the section (and verify its commands) before the next job.
4. Create if missing:
   - `factory/board.json` → `{ "jobs": [] }`
   - `factory/backlog.md` → a `# Backlog` heading and a one-line hint: `- [ ] feature description`
     items, first unchecked runs next.
   - `factory/dashboard.html` → copy `~/.claude/skills/factory/dashboard.html` verbatim.
   - `factory/lessons.md` → the heading and intro from **Lessons** below, no rules yet.
5. Tell the user once how to view it: `cd factory && python -m http.server 8000` (use `python3`
   where that is the binary), then open http://localhost:8000/dashboard.html.

## board.json

```json
{ "jobs": [ {
  "id": "003-rate-limiting", "title": "Rate limit the login endpoint",
  "branch": "factory/003-rate-limiting",
  "stage": "review", "round": 2,
  "gate": "PASS",
  "reviews": { "security": "CHANGES", "ux": "PASS", "ui": "pending", "code": "PASS" },
  "builder": "builder-003-rate-limiting",
  "decision": null, "note": "", "updated": "2026-10-20T14:03:00Z"
} ] }
```

- `stage` ∈ `spec`, `build`, `review`, `approve`, `needs-human`, `merged`, `failed`.
- `reviews` always holds the **current** round; reset all four to `pending` when a round starts.
- `gate` ∈ `pending`, `PASS`, `FAIL` for the current round. While the gate runs or the builder
  fixes a gate failure, `stage` stays `build` and `note` says `gate attempt K: FAIL ...`.
- `holdout` ∈ `null` (repo has no scenarios), `pending`, `PASS`, `FAIL` for the current round.
- `decision` ∈ `null`, `APPROVE`, `ESCALATE`. `note` is a one-line human-readable status (e.g. the
  escalation reason).
- Rewrite the whole file on every transition (read → modify → write), and update `updated`. Write
  it at **every** stage change and every verdict landing so the dashboard moves live.

## Starting agents

- **Durable roles** (the builder across rounds) → `spawn_teammate` with a kebab-case name; it
  keeps its session, so `send_message` can resume it later. Only the Team Lead can spawn
  teammates; if this session is not the Lead, use a `subagent` child and record its id.
- **One-shot roles** (spec-writer, reviewers, approver) → `subagent`, one call per role. The
  child sees only its prompt, so every prompt names the role file to read first, the job folder,
  the branch, and the files to read.
- **Parallel reviews**: put all four `subagent` calls in a single block so they run concurrently.
  Their completion notices arrive as they finish; do not wait on them one at a time.

Every prompt must say: read `factory/repo.md` and `factory/lessons.md`, read
`~/.claude/agents/<role>.md`, read the listed artifacts, write only your own file, and do not
switch branches. Lessons are binding: a reviewer treats breaking one as a `must`.

## Running a job

Before starting: the working tree must be clean (ignoring `factory/`). If it is not, stop and ask
the user — never stash or discard their changes.

1. **Create the job.** Id = next 3-digit number (max existing + 1, from `factory/jobs/`) + `-` +
   short kebab slug of the feature. Make `factory/jobs/<id>/`. Add the job to the board with
   `stage: "spec"`, `round: 0`, reviews all `pending`.
2. **Spec.** Start `factory-spec-writer` as a `subagent` (wait for it). Prompt: the feature text
   verbatim, the job folder path, the role file, and "read `factory/repo.md`". When `spec.md`
   exists, continue.
3. **Build.** Create branch `factory/<id>` from the default branch
   (`git switch -c factory/<id> <default>`). Set `stage: "build"`, `round: 1`. Start
   `factory-builder` with `spawn_teammate` named `builder-<id>` (or a `subagent`, recording its
   id) and wait for it to finish and for `build.md` to exist. Prompt: job folder, branch, round
   1, role file, "read spec.md and factory/repo.md".
4. **Gate round N.** Create `jobs/<id>/round-N/`, set `gate: "pending"`. Run each `## Verify`
   command from `repo.md` yourself, in order, on `factory/<id>`, stopping at the first failure.
   Write `round-N/gate.md` (overwrite on each attempt):

   ```
   GATE: PASS            (or GATE: FAIL)
   attempt: K
   - `command` → exit code, one-line summary (pass/fail counts)
   ## Failure            (FAIL only)
   The first ~40 relevant lines of output of the failing command.
   ```

   Also check that `build.md` has a `## Red then green` entry naming at least one new test, or
   a stated reason the change cannot be tested that way (a missing entry is a FAIL with that
   reason; a stated reason passes the gate and the approver judges it). On FAIL, set `gate: "FAIL"` and resume the
   builder: "The gate failed. Read `round-N/gate.md`, fix the cause on `factory/<id>` (not the
   test), commit, update build.md." Then re-run the gate. After 2 failed fix attempts in one
   round set `stage: "needs-human"`, `note: "gate still failing: <command>"` and stop. A gate
   retry does not use up a review round. On PASS set `gate: "PASS"` and continue.
5. **Review round N.** Set `stage: "review"`, reviews all `pending`.
   Start the four reviewers **in parallel in one block** as `subagent` calls. Each prompt: job
   folder, round folder, branch, default branch, role file, "read spec.md, build.md, gate.md,
   factory/repo.md and factory/lessons.md; review `git diff <default>...factory/<id>`". As each
   finishes, read the first line of its file and set its verdict on the board.
   If the holdout file (see **Holdout**) exists and has at least one `## H-` scenario, start
   `factory-holdout-verifier` **in the same block**, with `subagent_type:
   "factory-holdout-verifier"` (the fence lets only that agent type read the folder). Prompt:
   the holdout file path, job folder, round folder, branch, default branch. Set
   `holdout: "pending"`, and set it from the first line of `round-N/holdout.md` when it lands.
   Never put the holdout path in any other agent's prompt.
6. **WAIT FOR ALL.** The round is done only when **all four** `review-*.md` files exist in
   `round-N/`, plus `holdout.md` when the holdout check ran. Never resume the builder mid-round,
   even if one check already said CHANGES. `HOLDOUT: FAIL` counts as `CHANGES` below.
7. **Branch on verdicts.**
   - Any `CHANGES` and N < 2: set `stage: "build"`, `round: N+1`, then **resume the same builder**
     with `send_message` to `builder-<id>`: "Round N had changes requested. Read every file in
     `jobs/<id>/round-N/`, fix what they ask on branch `factory/<id>`, re-run the tests, update
     build.md, commit." Then go to step 4 (gate) with N+1.
   - Any `CHANGES` and N = 2: set `stage: "needs-human"`,
     `note: "reviews still requesting changes after 2 rounds"`. Stop.
   - All `PASS`: continue.
8. **Approve.** Set `stage: "approve"`. Start `factory-approver` as a `subagent` (wait for it)
   with the job folder, branch, default branch, role file, and the latest round number. Read the
   first line of `decision.md`, set `decision`.
   - `APPROVE` → merge (below). Do not merge on `APPROVE` if the latest `gate.md` is not
     `GATE: PASS`; set `needs-human` instead.
   - `ESCALATE` → `stage: "needs-human"`, `note` = the approver's one-line reason. Stop and tell
     the user `/factory approve <id>` or `/factory rework <id> <note>`.
9. **Merge.** `git switch <default>` then `git merge --no-ff factory/<id> -m "factory: merge <id>"`.
   On a conflict: `git merge --abort`, set `stage: "needs-human"` with the reason, stop. On success
   set `stage: "merged"`. Merge **locally only** — never push. Leave the feature branch in place.
   Then run the `## Verify` commands once more on the default branch; if one fails, say so in the
   report and set `note: "merged; verify fails on <default>: <command>"`.
10. **Report** to the user: job id, final stage, rounds used, gate attempts, and anything that
   needs them. Every 5th merged job, suggest `/factory learn` and `/factory mutate` in one line.

Agent failures: if an agent finishes without writing its file, re-run it once with the same
prompt. If it fails again, set `stage: "failed"` with the reason in `note` and stop.

## Commands

- `/factory <feature>` — bootstrap if needed, then run a new job through the loop.
- `/factory next` — run the first unchecked `- [ ]` item in `factory/backlog.md`; tick it
  (`- [x]`, append ` → <id>`) when the job is created. If none, say the backlog is empty.
- `/factory approve <job-id>` — only for a `needs-human` job: merge it (step 9) without re-review.
  Append `Human approved on <date>.` to `decision.md` (create it starting with `APPROVE` if
  missing).
- `/factory rework <job-id> <note>` — write the note to
  `jobs/<id>/round-<N+1>/human-note.md` where N is the job's current round, switch to
  `factory/<id>`, resume `builder-<id>` with `send_message` (or start a fresh `factory-builder`
  named `builder-<id>` if it is gone, pointing it at the job folder) telling it to read the note
  and the previous round, then continue from step 4 with round N+1. A human rework grants one
  extra round beyond the 2-round cap. If the note reads as a general rule (it rejects a kind of
  shortcut or approach, not just this job's detail), also add it to `lessons-proposed.md` as a
  candidate and mention that in one line.
- `/factory learn` — run the memory loop (see **Lessons**). No code changes, no jobs started.
- `/factory holdout [product description]` — set up or extend the holdout (see **Holdout**).
- `/factory mutate [init]` — measure the gate (see **Mutation check**). `init` writes the
  defect set first.
- `/factory` with no arguments — show a short status table from `board.json` and the dashboard
  command.

## Lessons (the memory loop)

Review findings are only useful once if nobody keeps them. `factory/lessons.md` keeps them:

```
# Lessons

Rules every factory agent follows in this repo. Added only with the user's yes; agents never
edit this file. Breaking a rule is a `must` finding.

- L-001 (2026-11-30; from 004 r1 review-code, 007 r2 review-code) Rule in one sentence.
  Enforced by: lessons | CLAUDE.md | lint | test (name it)
```

`/factory learn`:
1. Start one `subagent` (no role file needed; give it this section) to read every
   `jobs/*/round-*/review-*.md` `## Findings`, every `human-note.md`, every `ESCALATE`
   `decision.md`, `lessons-proposed.md` and `lessons.md`. It groups findings that recur in **two
   or more jobs** (or come from a human note) into candidate rules not already covered, and
   writes `factory/lessons-proposed.md`: per candidate, `P-nnn`, the rule in one sentence, the
   evidence (job, round, file, finding number), and the strongest enforcement that fits (prefer a
   test or lint over prose; a CLAUDE.md line when it applies beyond the factory).
2. Show the user the candidates as a short numbered list and ask which to accept (and edits).
3. Accepted ones: append to `lessons.md` with the next `L-nnn`. A candidate whose enforcement is
   a lint, test or CLAUDE.md line becomes a backlog item (`- [ ] enforce L-nnn: ...`) or, for
   CLAUDE.md, an edit made only on the user's yes. Remove accepted and rejected ones from
   `lessons-proposed.md`; keep rejected ones out of future proposals by listing them under a
   `## Rejected` heading there.

Never add to `lessons.md` without the user's yes.

## Holdout (checks the builder never sees)

Scenarios live **outside the repo**, in `~/.claude/factory-holdout/<repo-folder-name>/HOLDOUT.md`,
so no search inside the repo can reach them. A PreToolUse hook,
`~/.claude/skills/factory/holdout_fence.mjs`, refuses any tool call that names that folder unless
it comes from `factory-holdout-writer` or `factory-holdout-verifier`. That includes this
orchestrator: you only ever see verdicts. The fence is a guard against accidents and drift, not a
security boundary.

`/factory holdout [description]`:
1. Ask the user once before the first setup in a repo, because it adds a hook to the repo's
   `.claude/settings.local.json` (personal, normally git-ignored; if it is tracked, say so and
   ask). Merge this entry into `hooks.PreToolUse`, keeping what is there:
   `{"matcher": "Read|Grep|Glob|Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit|Agent|Task",
   "hooks": [{"type": "command", "command": "node \"<HOME>/.claude/skills/factory/holdout_fence.mjs\"", "timeout": 10}]}`,
   with `<HOME>` replaced by this machine's absolute home folder, forward slashes (for example
   `C:/Users/<name>`). Hook commands do not expand `~`.
   Hooks load at session start: tell the user the fence is active from their next session in
   this repo, and do not run holdout checks in this one until then.
2. Start `factory-holdout-writer` with `subagent_type: "factory-holdout-writer"`, giving the repo
   path, the holdout file path and the user's description verbatim if any. Report the ids and
   titles it returns, nothing more.
3. The user can read and edit the file by hand at any time; they alone may loosen a scenario.

## Mutation check (how good is the gate?)

`factory/mutations.json` holds defects planted into real source; each must turn the gate red.
One that escapes is a class of bug that can merge with every check green. Only the user and this
orchestrator write the file; the builder must never edit it.

```json
{ "defects": [
  { "id": "expiry-check-inverted", "file": "src/auth/session.ts",
    "find": "if (now > expires)", "replace": "if (now < expires)",
    "why": "expired sessions would be accepted" } ] }
```

`/factory mutate init`: start a `subagent` that reads `factory/repo.md`, the source, and the
specs in `factory/jobs/`, and writes 6–8 defects aimed at the seams, not syntax: an inverted
comparison, a counter that never changes, an output made constant, an error path that returns
success, a dropped persistence write, an off-by-one at a boundary, plus (for a product with a
screen) a hidden element, a wrong label, a broken handler. Each `find` is a short snippet that
occurs exactly once in its file. `why` is written before knowing whether it escapes. Then run the
check.

`/factory mutate`: needs a clean tree on the default branch (stop and ask otherwise). Run
`node ~/.claude/skills/factory/mutate.mjs <repo>` (on this machine `fnm exec --using default node ...`).
It runs the gate once on the untouched tree (it must be green), then once per defect, restores
every file, and writes `factory/mutations-report.md`. Report caught / escaped / not injected. For
each escaped defect, add `- [ ] add a test that catches mutant <id>: <why>` to
`factory/backlog.md`; for each not-injected one, fix its `find` anchor in `mutations.json`.

## Rules

- Agents get context from files, not the conversation, and write only their own file. The builder
  additionally edits source code on its branch.
- Every review file starts with `VERDICT: PASS` or `VERDICT: CHANGES`; `decision.md` starts with
  `APPROVE` or `ESCALATE`. Treat anything else as `CHANGES` / `ESCALATE`.
- The builder works and commits on `factory/<job-id>` and tests against the spec's acceptance
  criteria. Every job adds at least one test that fails on the default branch and passes on the
  job branch (red then green). Changing or deleting an existing test's assertion needs a reason
  in build.md; an unexplained weakened test is a `must` finding.
- Only the orchestrator's gate decides whether the checks pass; a builder's or reviewer's
  report of a test run is supporting evidence, not the verdict.
- Only the orchestrator writes `board.json`, switches branches for merges, and merges.
- Run one job at a time per repo.
- The holdout path goes only to the two holdout agents. The builder never edits
  `factory/mutations.json` or anything in `factory/` except its own `build.md`.
