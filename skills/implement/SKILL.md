---
name: implement
description: Execute an existing, already-approved plan — resolve and check the plan, cut a ticket branch, delegate bounded implementation slices to implementer children, verify the diff, and write the changelog. Invoke after planning, optionally with a plan file path.
---

# Implement

Run an existing plan through implementation and verification. The orchestrator keeps plan
authority, review and verification; one or more **`implementer`** children do the editing. The
role definition they must read first is `~/.claude/agents/implementer.md`.

## Orchestrator model

Use the model and effort the plan or the caller gives for each child; if none is given, the child
inherits the session's. Do not ask the user to switch models.

## State files

Write workflow state in the ticket folder so the dashboard can read it. Canonical definitions:
`C:/projects/Personal/software-factory/docs/conventions.md`; the summary below is only a reminder.

- `plan.md` front matter (first lines, `---` fenced, flat keys): `status: draft|approved|in-progress|blocked|done|dropped`,
  `request: REQ-nnnn|<repo-folder>/REQ-nnnn|none`, `repos: [<folder>, ...]`, `branch: <name>|none`,
  `updated: YYYY-MM-DD`. When touching front matter, edit only this block (the checklist updates elsewhere still apply); an old plan without one gets a block added on top. Every write to the block sets `updated` to today's local date; write the front matter first, then append the event.
- `events.jsonl`: append with `>>`; each event is one line; several lines may be appended in one write when
  they happened together; never rewrite or reorder earlier lines:
  `{"ts":"<UTC ISO>","actor":"implement","type":"<type>","request":"<plan front matter request, null only if none>","ticket":"<folder>","detail":"short text"}`.
  `ts` is when the event happened: append each event when it happens, not in a batch at the end; a writer without a clock uses the time its brief gives.
  `detail` is one line, at most ~80 characters; counts and lists go in the optional `data` object.
  Actors: `planner`, `director`, `director-scribe`, `implement`, `implementer`, `director-checker`, `user`.
  Types used here: `implement.started`, `slice.started`, `slice.done`, `slice.failed`,
  `verify.passed`, `verify.failed`, `attention.opened`, `attention.answered` (standalone, when implement relays the answer), `changelog.written`, `note`, and `ticket.done` (standalone only).
  Ownership: under a director the scribe writes until `plan.approved`; implement owns the ticket from
  `implement.started` until `changelog.written` or `blocked`; then the scribe again. After `blocked`
  the scribe records the answer, then implement sets `in-progress` and owns the ticket until
  `changelog.written`. While implement owns the ticket the scribe writes none of its state files.
- `attention.md`: `## A-<nnn> <what>` then `- key: value` lines `status: open`, `asked: YYYY-MM-DD HH:MM` (local time; event `ts` is UTC),
  `by: implement` (the actor that asks), `why:`, `options:` (nested `  - ` lines), `recommendation:`, `default:`, `answer:` (empty).
  Never delete items.
- `discoveries.md`: `- YYYY-MM-DD <actor>: <finding> (<path>[:line]) - suggested: <action>` (one parenthesised group only).

## Check the plan

1. Respect the collaboration mode. In plan mode, writes are forbidden: inspect the plan, state
   what would change, and tell the user to approve the plan and leave plan mode before you
   execute. This skill cannot change modes itself.
2. Resolve the plan in this order: an explicitly supplied path or reference; the latest clearly
   applicable plan in the current conversation; `.claude/tickets/<ticket-name>/plan.md`; or an
   applicable legacy project plan such as `IMPLEMENTATION_PLAN.md`. Read the full selected plan
   and the relevant project instructions. Do not select a file solely because it is newest.
3. Invoking this skill after an unambiguous plan, or with an explicit plan path, authorizes
   implementing that plan. Do not ask for approval again. A discovered unrelated or ambiguous
   plan is not authorization: ask one focused question if no applicable plan exists or several
   candidates remain. Do not invent a replacement plan and implement it.
4. Check that the plan identifies the intended result, scope, actionable steps, and acceptance or
   verification criteria. Inspect the project enough to detect stale assumptions, completed
   steps, or conflicts with user changes. Resolve routine implementation details from the
   repository. Ask only about gaps or contradictions that materially change the result or scope.
5. If the plan exists only in chat, save a faithful Markdown plan before implementation at
   `.claude/tickets/<ticket-name>/plan.md`. Infer `<ticket-name>` from the task or ticket
   context, preserving unrelated ticket folders by choosing a distinct name when needed. Include
   the agreed goal, constraints, implementation checklist, and acceptance/verification criteria;
   distinguish newly inferred details from agreed decisions. For an existing usable plan file,
   reuse it. Announce the authoritative plan path.
6. Keep all durable artifacts for the task, including the plan, handoff, and related notes, in
   the same `.claude/tickets/<ticket-name>/` folder. Put every temporary, scratch, staging, or
   intermediate file under the current project's `.claude/temp/` directory.

## Prepare the branch

Always start implementation on a dedicated branch. The orchestrator does this before delegating,
in every git repository the plan touches.

1. **Explicit instructions win.** If the user or the plan names a branch, a base branch, a
   worktree, or says to stay on the current branch, follow that and skip the defaults below.
2. **Reuse a matching branch.** If the current branch already belongs to this ticket (its name
   equals the ticket folder name or contains the ticket id), stay on it. If a local branch for this ticket already exists, switch
   to it instead of creating a duplicate.
3. **Otherwise create one from the default branch:**
   - Base: `main` if it exists, else `master`. If neither exists, use the branch `origin/HEAD`
     points to; if that is also unclear, ask.
   - Name: `<TICKET-ID>_<short-kebab-description>`, for example `LAU-188_add-login-retry`. Take
     the ticket id from the plan or the `.claude/tickets/<ticket-name>/` folder name, and keep
     the description to a few words. A director request id (`REQ-nnnn`) is not a ticket id. Without a ticket id,
     use the ticket folder name as the branch name; do not invent an id.
   - Update the base first when a remote exists: `git fetch origin <base>`, then
     `git switch --no-track -c <name> origin/<base>`. Without a remote,
     `git switch -c <name> <base>`.
4. **Protect uncommitted work.** Check `git status` before switching. If there are uncommitted
   changes to tracked files, or untracked files outside `.claude/`, do not stash, reset, discard,
   or carry them over silently. Ask the user whether to bring them onto the new branch, commit
   them first, or stop.
5. Announce the branch and its base. In `plan.md` front matter set `status: in-progress`, `branch: <name>`
   and `updated`, adding the block if the plan has none (write `request: none`, standalone, unless the caller's brief names a REQ id), then append `implement.started`. Creating a local
   branch is authorized by this skill; committing, pushing, or opening a PR is not, unless the
   user asks.

## Delegate implementation

Give each `implementer` child one concrete, bounded assignment in a single `subagent` call. The
child does not see this conversation, so the prompt must stand alone. Include:

- The instruction to read `~/.claude/agents/implementer.md` first and follow that role.
- The absolute project and plan paths, the relevant plan steps, and any user corrections made
  after the plan.
- The working branch, with an instruction not to switch, create, reset, or delete branches.
- Relevant repository instructions, known user changes, allowed file ownership, dependencies, and
  acceptance criteria.
- Instructions to read the plan before editing, implement the assigned steps, run appropriate
  verification, and update the plan checklist with results and deviations.
- Instructions to place temporary, scratch, staging, and intermediate files under the project's
  `.claude/temp/` directory, keeping durable task artifacts in
  `.claude/tickets/<ticket-name>/`.
- A clear direction to perform the assigned work directly, without invoking this skill or
  spawning another orchestrator.

Use one child by default. Launch additional children only for independent assignments with
disjoint file ownership and a clear benefit: issue the `subagent` calls in one block so they run
concurrently, and keep exactly one writer on the plan file. Prefer `spawn_teammate` when the
worker must stay durable and take follow-up instructions across turns; use `subagent_fork` only
for read-only research that should inherit this conversation. Under Claude Code the equivalent is
the Agent tool with the `implementer` agent type, followed by SendMessage.

Append `slice.started` when a child is launched and `slice.done` or `slice.failed` when it reports,
at that moment. A slice is one child launch; list the plan tasks it covers in `data.tasks`, e.g.
`["T1","T2"]`.
Copy each child's `Discoveries:` entries into `discoveries.md` (the orchestrator is the only writer);
the child does not touch the state files.

While a child works, perform useful independent work: review the acceptance criteria against
existing code, inspect integration points, and prepare verification. Avoid editing files owned by
the child.

## Review and finish

Review the actual diff and reported test results against the plan. Send concrete corrections back
to the same child with `send_message`, then verify the resulting changes. Perform additional
verification only when needed to resolve a gap; do not duplicate successful checks without
reason.

Read the test-file part of the diff on its own. A removed, skipped or loosened assertion, a
removed test case, or code that passes a check without doing the work (hard-coded expected
values, branches on test-only inputs, mocks replacing the thing under test) goes back to the
child unless the child's report gives a reason that holds up. For a bug fix, at least one test
must fail on the code before the change; ask the child for that evidence if it is missing.

Continue until the authorized plan is implemented and appropriately verified, or a specific
unresolved dependency, permission, or user decision prevents progress. Do not broaden the plan
merely to keep working. A plan does not grant extra authority to publish, deploy, send messages,
or perform destructive actions.

Keep the plan's checklist honest: record completed work, verification evidence, deviations, and
any remaining blockers. Hand off the outcome with links to the plan and important files, plus
verification results. Distinguish unrun checks from passing ones. Append `verify.passed` or
`verify.failed` when the verification finishes. A `verify.failed` event carries
`data.fingerprint`: a stable id for the kind of failure, `<check>:<first failing test or error
kind>` (for example `node --test:scan.test.js > inbox order` or `tsc:TS2322 src/scan/index.js`),
with no line numbers, timestamps or values that change between runs, so the same bug in another
ticket gets the same fingerprint.

If a user decision stops work, set front matter `status: blocked` (and `updated`) first, then add an attention item (`attention.md`,
status `open`), append `attention.opened`, and stop.
When a user answers an attention item implement opened, whoever relays the answer records it (`status: answered` plus an `attention.answered` event); on resume implement sets front matter back to `status: in-progress` (and `updated`).

## Write the changelog

After implementation and verification finish, write `changelog.md` in the same
`.claude/tickets/<ticket-name>/` folder as `plan.md`. The orchestrator writes it, not a
delegated child, from the reviewed diffs and verification results. Base it on what actually
changed, not on the plan text. If the file already exists from an earlier run of the same
ticket, add a new dated entry at the top and keep the earlier entries.

Each entry records:

- Date, ticket id, and a one-line summary of the outcome.
- Per repository: branch, files changed (repo-relative paths), and what changed in each file in
  behavioural terms.
- Deviations from the plan and why they were made, including decisions the user made
  mid-implementation.
- Verification: the commands that were run and their results. List the checks that were not run,
  such as manual QA or e2e runs that need an environment, separately from passing checks.
- Follow-ups and known limitations, with any ticket references.
- Commit status (for example "uncommitted"), so the reader knows whether the changes have landed.
  Whoever commits later updates this line.

Keep it factual and scannable, and link it alongside the plan in the handoff.

Then write the front matter first (with `updated`), then append `changelog.written`.

- Standalone (`request: none`): set `status: done` and append `ticket.done`, or keep `in-progress` if open items remain.
- Director-managed (plan front matter `request:` is a REQ id, not `none`): keep `status: in-progress`
  and do NOT append `ticket.done`; the director's checker runs next, and director-scribe sets `done`
  after a PASS verdict (or on the user's word after a 2nd re-check FAIL), and after polish if any. `request: none` is standalone.
