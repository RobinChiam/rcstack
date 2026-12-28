#!/usr/bin/env node
/**
 * scripts/rc-state.mjs — atomic single-writer task state mutator + shadow git controller.
 *
 *   node scripts/rc-state.mjs init       --profile <p> --playbook <name> --tier <0-3> --goal "<text>"
 *                                        [--required-assurance <A0-A3>] [--base-sha <sha>]
 *   node scripts/rc-state.mjs transition --expected-rev <N> [--to <PHASE>] [--admit-receipt <file|->]
 *                                        [--allowed-paths <glob,glob>] [--next "<text>"]
 *                                        [--blocker "<text>"] [--resolve-blockers]
 *                                        [--escalate-tier <n>] [--ack-assurance-gap]
 *   node scripts/rc-state.mjs show       [--json]
 *   node scripts/rc-state.mjs reconcile
 *   node scripts/rc-state.mjs close      --expected-rev <N> [--abandon]
 *
 * Common flags: --repo <path> (default: cwd), --runtime-dir <path> (default: ~/.rcstack/runtime),
 *               --branch <name>, --repo-name <name>, --lock-timeout-ms <n>, --stale-lock-ms <n>
 *
 * State lives at <runtime-dir>/state/<repo-slug>/<branch-slug>.md inside a local-only shadow git
 * repository. By default <repo-slug> is the folder name plus a digest of the git directory all
 * worktrees of the repository share, so repositories with one name stay apart; --repo-name <name>
 * selects the plain namespace of that name instead. Every mutation takes an exclusive lock, checks the optimistic revision, writes a
 * temp file, renames it into place, and commits:
 *   state(<repo>/<branch>): <OLD_PHASE> -> <NEW_PHASE> (rev <N>, <Ax>)
 * The shadow history is the state. Every decision reads the last shadow commit, never the working
 * file, so a hand edit or a write left by a crashed writer cannot influence anything; the next
 * writer puts the committed revision back.
 * Every decision is also made on the repository as it is once the lock is held.
 *
 * Achieved assurance comes only from an admitted integrated receipt (the task's base to the
 * current HEAD) and is reset to A0 as soon as HEAD moves past it.
 *
 * Exit status: 0 success (reconcile: in sync), 1 error, 2 reconcile found drift (git beats state).
 * Zero dependencies: Node.js >= 20 built-ins only.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseYaml, splitFrontmatter, PROFILE_NAMES, PLAYBOOKS, ASSURANCE_LEVELS } from './verify.mjs';
import { selectedPath } from './rc-log.mjs';
import { evaluateReceipt, gitBoundary, parseAllowedPaths, sameContributor, contributorConflict, validateContributors, validateAuditObject, AUDIT_FIELDS, AUDIT_VERDICTS } from './rc-receipt.mjs';

export const PHASES = Object.freeze([
  'TRIAGE',
  'RESEARCHING',
  'PLANNING',
  'EXECUTING',
  'VERIFYING',
  'AUDITING',
  'AWAITING_REVIEW',
  'SHIPPED',
  'BLOCKED',
]);

/**
 * TRIAGE -> RESEARCHING -> PLANNING -> EXECUTING <-> VERIFYING -> AUDITING -> AWAITING_REVIEW -> SHIPPED
 * AUDITING -> EXECUTING is the Blocker loop; AWAITING_REVIEW -> EXECUTING is the same loop when the
 * human raises the blocker. Any phase except SHIPPED may enter BLOCKED, which returns only to the
 * phase it left, so BLOCKED can never be used to skip a gate. A task suspended in AWAITING_REVIEW
 * stays under the rules of review: its evidence is fixed, and it may also go back to EXECUTING.
 */
export const TRANSITIONS = Object.freeze({
  TRIAGE: ['RESEARCHING'],
  RESEARCHING: ['PLANNING'],
  PLANNING: ['EXECUTING'],
  EXECUTING: ['VERIFYING'],
  VERIFYING: ['EXECUTING', 'AUDITING'],
  AUDITING: ['EXECUTING', 'AWAITING_REVIEW'],
  AWAITING_REVIEW: ['EXECUTING', 'SHIPPED'],
  SHIPPED: [],
});

const META_FIELDS = Object.freeze([
  'schema_version',
  'rev',
  'repo',
  'branch',
  'profile',
  'playbook',
  'risk_tier',
  'required_assurance',
  'achieved_assurance',
  'phase',
  'base_sha',
  'head_sha',
  'verify_attempts',
  'updated_at',
]);
/**
 * Present only while they carry information: where BLOCKED returns to, the pre-escalation tier, and
 * the slice audits that requested changes or left Majors open at the recorded head, and stored
 * evidence that today's rules no longer accept.
 */
const OPTIONAL_META = Object.freeze(['blocked_from', 'escalated_from_tier', 'slice_findings', 'stale_evidence']);
const BODY_HEADINGS = Object.freeze(['## Active Goal', '## Admitted Receipts', '## Next Step', '## Open Blockers']);
const NONE = '_None._';
/** Labels the one entry a transition to BLOCKED adds. It means nothing in any other phase. */
const BLOCKED_TAG = '[BLOCKED] ';
const TIER3_PROFILE = 'rcstack-engineering';
const TIER3_PLAYBOOK = 'security-critical';
const SHA = /^[0-9a-f]{7,64}$/;
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

export class StateError extends Error {
  constructor(code, message, items = []) {
    super(message);
    this.name = 'StateError';
    this.code = code;
    this.items = items;
  }
}

/** `items` are printed below the message, one line each. */
function fail(code, message, items) {
  throw new StateError(code, message, items);
}

const UNSAFE_TO_PRINT = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;
const escapeUnit = (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;

/**
 * Text for one line that a person reads, in the form `rcstack` uses. Receipts, file names, branches and
 * recorded text can hold anything: a control character, line separator or bidirectional control is shown
 * as \uXXXX, so no value can end a line, forge another or drive the terminal. A backslash is doubled,
 * which keeps that reversible. JSON output does not pass through here.
 */
function visible(text) {
  return String(text).replaceAll('\\', '\\\\').replace(UNSAFE_TO_PRINT, escapeUnit);
}

function note(message) {
  console.error(`rc-state: note: ${visible(message)}`);
}

/** The state file as `show` prints it. Its frontmatter values are JSON strings, where the escape is already exact. */
function visibleState(text) {
  const lines = text.split('\n');
  const end = lines.indexOf('---', 1);
  return lines.map((line, i) => (i <= end ? line.replace(UNSAFE_TO_PRINT, escapeUnit) : visible(line))).join('\n');
}

// ------------------------------------------------------------------------------------------
// git
// ------------------------------------------------------------------------------------------

/** Variables that point git at another repository, index or history; a hook or wrapper may have set them. */
const GIT_LOCATION_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_IMPLICIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_REPLACE_REF_BASE', 'GIT_QUARANTINE_PATH'];

/**
 * The environment of every git call here: the caller's, except that `-C` alone selects the
 * repository and its own index, and objects are read as they were written. Replace refs and grafts
 * would show a substitute commit or parent, so the first are off and the second name no file.
 */
function gitEnv() {
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: path.join(os.devNull, 'none') };
  for (const name of GIT_LOCATION_ENV) delete env[name];
  return env;
}

function runGit(cwd, args) {
  const res = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: gitEnv(), maxBuffer: 16 * 1024 * 1024 });
  return {
    ok: !res.error && res.status === 0,
    stdout: res.stdout ?? '',
    stderr: res.error ? res.error.message : (res.stderr ?? '').trim(),
  };
}

/** Shadow-repo git: fixed identity, no hooks, no signing, so machine git config cannot interfere. */
function shadowGit(runtimeDir, args) {
  return runGit(runtimeDir, [
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'user.name=rcstack',
    '-c',
    'user.email=rcstack@localhost',
    '-c',
    'core.excludesFile=/dev/null',
    '-c',
    'core.sharedRepository=umask',
    ...args,
  ]);
}

/** True when the nearest part of `p` that is there at all is a link whose target is not. */
function endsInDanglingLink(p) {
  for (let current = p; ; current = path.dirname(current)) {
    const found = fs.lstatSync(current, { throwIfNoEntry: false });
    if (found) return found.isSymbolicLink() && !fs.existsSync(current);
    if (path.dirname(current) === current) return false;
  }
}

/**
 * Whether the runtime directory holds a shadow repository. Only a path that does not exist counts as
 * "no": a runtime that cannot be inspected may hold an active task, so it is always an error.
 */
function hasShadowRepo(runtimeDir) {
  const dotGit = path.join(runtimeDir, '.git');
  let found;
  try {
    found = fs.lstatSync(dotGit);
  } catch (err) {
    if (err.code === 'ENOENT' && !endsInDanglingLink(runtimeDir)) return false;
    fail('GIT_FAILED', `cannot read runtime directory ${runtimeDir}: ${err.message}`);
  }
  // git would follow a symlink and use, or build, a repository wherever it points.
  if (!found.isDirectory()) fail('RUNTIME_NOT_A_REPO', `${dotGit} exists but is not a directory`);
  return true;
}

/** Resolve symlinks in the part of a path that exists; the rest (not created yet) is appended. */
function realpathOrSelf(p) {
  let current = path.resolve(p);
  const rest = [];
  for (;;) {
    try {
      // `native`, because the other form looks a name up again after decoding it, which fails when it is not UTF-8.
      return path.join(fs.realpathSync.native(current), ...rest);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(p);
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  // Only a whole ".." step leads out: "..name" is an ordinary child.
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Refuse a path this script cannot pass on or print unchanged. A name that is not UTF-8 was already
 * decoded with U+FFFD in it, and so reads as a different path. The error keeps the exact path; main()
 * prints it escaped like every other line, and `rcstack gate` undoes that where it names the path.
 */
function assertUsablePath(p, what) {
  if (CONTROL.test(p) || p.includes('\ufffd')) {
    fail('UNSUPPORTED_PATH', `the ${what} contains a control character or is not valid UTF-8; rename it or use another path: ${p}`);
  }
}

/**
 * The absolute runtime directory for a path as supplied. It is judged before "bad/.." is collapsed, then
 * as an absolute path, and as it resolves: a plain link can lead to an unsupported name. A path whose ".."
 * leads elsewhere than its text says is refused by the rule of the logger, the statistics and the gate.
 */
function usableRuntime(supplied) {
  assertUsablePath(supplied, 'runtime directory');
  let runtimeDir;
  try {
    runtimeDir = selectedPath(supplied, 'the runtime directory');
  } catch (err) {
    fail('AMBIGUOUS_PATH', err.message);
  }
  for (const form of [runtimeDir, realpathOrSelf(runtimeDir)]) assertUsablePath(form, 'runtime directory');
  return runtimeDir;
}

/** Run `fn` so that whatever it or its child processes create is closed to group and others. The caller's umask is put back. */
function privately(fn) {
  const before = process.umask(0o077);
  try {
    return fn();
  } finally {
    process.umask(before);
  }
}

/** Make sure the runtime directory is a local-only git repository of its own. */
export function ensureRuntime(supplied) {
  const runtimeDir = usableRuntime(supplied);
  if (!hasShadowRepo(runtimeDir)) {
    const init = privately(() => {
      fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
      return runGit(runtimeDir, ['-c', 'init.defaultBranch=main', '-c', 'core.sharedRepository=umask', 'init', '-q']);
    });
    if (!init.ok) fail('RUNTIME_INIT_FAILED', `git init failed in ${runtimeDir}: ${init.stderr}`);
  }
  const top = runGit(runtimeDir, ['rev-parse', '--show-toplevel']);
  if (!top.ok || realpathOrSelf(printedPath(top, 'root', runtimeDir)) !== realpathOrSelf(runtimeDir)) {
    fail('RUNTIME_NOT_A_REPO', `${runtimeDir} is not the root of its own git repository`);
  }
  const remotes = runGit(runtimeDir, ['remote']).stdout.trim();
  if (remotes !== '') {
    fail('REMOTE_CONFIGURED', `the runtime shadow repository must stay local-only, but has remote(s): ${remotes.replace(/\n/g, ', ')}`);
  }
}

/** The mode of a runtime directory that was already there is the owner's choice, so it is only reported. */
function reportOpenRuntime(runtimeDir) {
  const mode = fs.statSync(runtimeDir).mode & 0o777;
  if (process.platform === 'win32' || (mode & 0o077) === 0) return;
  note(`the runtime directory ${runtimeDir} is open to other users of this machine (mode ${mode.toString(8).padStart(4, '0')}), so they may read task goals and receipts; to close it: ${printedCommand(`chmod 700 -- ${shellQuote(runtimeDir)}`)}`);
}

/** The one path a `git rev-parse` call printed, with any whitespace that belongs to the name. */
function printedPath(res, what, repo) {
  const printed = res.stdout.replace(/\n$/, '');
  if (!res.ok || printed === '') fail('GIT_FAILED', `cannot determine the ${what} of ${repo}: ${res.stderr || 'unusable path'}`);
  assertUsablePath(printed, what);
  return printed;
}

/** The physical git directory that every worktree of a repository shares, and no clone does. */
function physicalCommonDir(repo, printed) {
  try {
    // git answers relative to the physical directory; `native` also settles letter case on macOS.
    return fs.realpathSync.native(path.resolve(fs.realpathSync.native(repo), printed));
  } catch (err) {
    return fail('GIT_FAILED', `cannot resolve the git directory of ${repo}: ${err.message}`);
  }
}

/** Identity of the target repository: its name, git directory, branch, HEAD, and whether the tree is dirty. */
function repoIdentity(repoArg, { branch: branchOverride, name: nameOverride } = {}) {
  // As supplied: collapsing "link/.." here could select another checkout than git opens.
  const repo = repoArg || '.';
  // Both forms: collapsing "bad/.." drops a component that git, given the path as supplied, still walks through.
  assertUsablePath(repo, 'repository path');
  assertUsablePath(path.resolve(repo), 'repository path');
  const top = runGit(repo, ['rev-parse', '--show-toplevel']);
  if (!top.ok) fail('NOT_A_REPO', `${repo} is not a git work tree`);
  const topDir = printedPath(top, 'work tree', repo);
  // Worktrees share one identity: name the repository after its main checkout.
  const printed = printedPath(runGit(repo, ['rev-parse', '--git-common-dir']), 'git directory', repo);
  const commonDir = physicalCommonDir(repo, printed);
  const nameOf = (dir) => (path.basename(dir) === '.git' ? path.basename(path.dirname(dir)) : path.basename(topDir));
  const name = nameOverride ?? nameOf(commonDir);
  // Older versions read git's answer from the path as given, so a link could lend a task its name.
  const linkName = nameOf(path.resolve(repo, printed));
  const head = runGit(topDir, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  if (!head.ok) fail('NO_COMMITS', `${topDir} has no commits yet`);
  // The full ref, never git's --short form: that one changes when a tag or another ref shares the name.
  const live = runGit(topDir, ['symbolic-ref', '--quiet', 'HEAD']);
  const liveBranch = live.ok ? /^refs\/heads\/(.+)\n$/.exec(live.stdout)?.[1] ?? null : null;
  const branch = branchOverride ?? liveBranch;
  if (branch === null) fail('DETACHED_HEAD', 'HEAD is detached; check out the branch first. To only read or close the task of a branch that is not checked out, name it with --branch <name>');
  for (const [label, value] of [['repository name', name], ['branch', branch]]) {
    if (value === '' || value.length > 250 || CONTROL.test(value)) fail('USAGE', `invalid ${label} "${value}"`);
  }
  // Explicit flags, so git config cannot hide untracked files or submodule changes, nor name a monitor that hides edits.
  const status = runGit(topDir, ['-c', 'core.fsmonitor=false', '--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none']);
  if (!status.ok) fail('GIT_FAILED', `git status failed in ${topDir}: ${status.stderr}`);
  const dirty = status.stdout.trim() === '' ? 0 : status.stdout.trim().split('\n').length;
  return { top: topDir, commonDir, name, linkName, branch, liveBranch, head: head.stdout.trim(), dirty };
}

const EMPTY_RANGE = 'base_sha and head_sha are the same commit; the receipt covers no work';

/**
 * Changes in the work tree as the receipt gate sees them, so that one definition decides what clean means:
 * it also finds an edit that an index mark hides from git status. The boundary check is asked about the empty
 * range at `head`, whose one expected reason is dropped. Every other reason, a failed check included, counts.
 */
export function workTreeChanges(repo, head) {
  return gitBoundary({ base_sha: head, head_sha: head, files_touched: [] }, repo).errors.filter((reason) => reason !== EMPTY_RANGE);
}

/** A new task records the checked-out commits, so they must be those of the branch it is filed under. */
function requireCheckedOut(id) {
  if (id.liveBranch === id.branch) return;
  fail(id.liveBranch === null ? 'DETACHED_HEAD' : 'BRANCH_MISMATCH', `${id.liveBranch === null ? 'HEAD is detached' : `the repository is on ${id.liveBranch}`}, so no task can start on ${id.branch}: check out that branch first, then run init again`);
}

function resolveCommit(repo, sha, label) {
  if (!SHA.test(sha)) fail('USAGE', `${label} must be a commit SHA (7-64 lowercase hex characters)`);
  // Look among the objects first: revision lookup alone also accepts a branch or tag of that name.
  const commits = runGit(repo, ['rev-parse', `--disambiguate=${sha}`]).stdout.split('\n')
    .filter((id) => id.startsWith(sha) && runGit(repo, ['cat-file', '-t', id]).stdout.trim() === 'commit');
  if (commits.length === 0) fail('UNKNOWN_COMMIT', `${label} ${sha} is not a commit in the repository`);
  const named = runGit(repo, ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]).stdout.trim();
  if (commits.length > 1 || named !== commits[0]) fail('AMBIGUOUS_COMMIT', `${label} ${sha} does not identify one commit; use the full commit SHA`);
  return commits[0];
}

// ------------------------------------------------------------------------------------------
// state file
// ------------------------------------------------------------------------------------------

/**
 * A filesystem-safe slug. A name that had to be altered gets a digest of the exact name appended,
 * so two different names ("feature/x" and "feature-x") never share a state file.
 */
export function slugify(text) {
  const base = text
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .slice(0, 100)
    .replace(/^[-.]+|[-.]+$/g, '');
  if (base === text) return base;
  const digest = crypto.createHash('sha256').update(text).digest('hex').slice(0, 8);
  return `${base || 'x'}-${digest}`;
}

export function stateRelPath(repoName, branch) {
  return `state/${slugify(repoName)}/${slugify(branch)}.md`;
}

/**
 * The default location, owned by one local repository. "@" never appears in a slug, so no name can
 * select it, and only a digest of the git directory is recorded, never the path.
 */
function ownedRelPath(commonDir, branch) {
  const folder = path.basename(commonDir) === '.git' ? path.basename(path.dirname(commonDir)) : path.basename(commonDir);
  const digest = crypto.createHash('sha256').update(commonDir).digest('hex');
  return `state/${slugify(folder)}@${digest}/${slugify(branch)}.md`;
}

function oneLine(value, label, max = 500) {
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (text === '') fail('USAGE', `${label} must not be empty`);
  if (CONTROL.test(text)) fail('USAGE', `${label} contains control characters`);
  if (text.length > max) fail('USAGE', `${label} is longer than ${max} characters`);
  return text.startsWith('#') ? `\\${text}` : text;
}

const MAX_SUMMARY = 300;

/**
 * Receipt text as its one-line entry shows it. The receipt contract sets no length, so longer text is
 * shortened here, never refused; its length and digest still identify the exact text.
 */
function receiptSummary(value, label) {
  const text = oneLine(value, label, Infinity);
  if (text.length <= MAX_SUMMARY) return text;
  const digest = crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
  // Never half of a character that takes two units.
  return `${text.slice(0, MAX_SUMMARY).replace(/[\ud800-\udbff]$/, '')}... [shortened: ${value.length} characters, sha256 ${digest}]`;
}

/** A goal or next step. The marker of an empty section would read back as no text at all. */
function sectionText(value, label) {
  const text = oneLine(value, label);
  if (text === NONE) fail('USAGE', `${label} must not be exactly "${NONE}": the state file uses that text for an empty section`);
  return text;
}

function rank(assurance) {
  return ASSURANCE_LEVELS.indexOf(assurance);
}

function isEscalatedTier3(meta) {
  return meta.risk_tier === 3 && meta.escalated_from_tier !== undefined;
}

function applyTier3EscalatedRoute(meta) {
  meta.profile = TIER3_PROFILE;
  meta.playbook = TIER3_PLAYBOOK;
  meta.risk_tier = 3;
  if (rank('A3') > rank(meta.required_assurance)) meta.required_assurance = 'A3';
}

function normalizeLoadedState(state) {
  if (!isEscalatedTier3(state.meta)) return false;
  if (
    state.meta.profile === TIER3_PROFILE &&
    state.meta.playbook === TIER3_PLAYBOOK &&
    rank(state.meta.required_assurance) >= rank('A3')
  ) {
    return false;
  }
  applyTier3EscalatedRoute(state.meta);
  return true;
}

// V2 stores structured fields as quoted JSON scalars in the existing strict frontmatter.
// Reads project v1 into an effective view. Only a successful transition commits that view.
const STRUCTURED = ['contributors', 'audit', 'gap'];
const DEGRADATION = ['single-harness', 'no-reviewer', 'legacy-unknown'];
/** Optional fields that hold JSON too. Version 1 never had them. */
const OPTIONAL_STRUCTURED = ['slice_findings', 'stale_evidence'];
const evidenceFields = ['degraded_single_harness', 'degraded_reason', 'historical_assurance',
  'overridden', ...STRUCTURED];

function initialEvidence(reason = null) {
  if (reason !== null && !DEGRADATION.includes(reason)) fail('USAGE', 'unknown --degraded-reason');
  return { degraded_single_harness: reason !== null, degraded_reason: reason,
    historical_assurance: null, overridden: false, contributors: [], audit: null, gap: null };
}

function capped(level) {
  return rank(level) > 1 ? 'A1' : level;
}

function evidenceSummary(meta) {
  const out = Object.fromEntries(evidenceFields.map((k) => [k, meta[k]]));
  for (const k of OPTIONAL_STRUCTURED) if (meta[k]) out[k] = meta[k];
  return out;
}

/** Why a stored audit stopped counting, naming its reviewer, or null while there is no such audit. */
function staleAudit(meta) {
  const stale = meta.stale_evidence;
  return stale?.open ? `stored audit by ${stale.audit.reviewer} no longer counts: ${stale.reason}` : null;
}

/** Audits that hold the task, as open blockers; Tier 3 allows no open Major. They are derived, so no flag can resolve them. */
function auditBlockers(meta) {
  const stale = staleAudit(meta);
  const holding = (meta.slice_findings ?? []).filter((a) => a.verdict === 'CHANGES_REQUESTED' || meta.risk_tier === 3);
  return [...(stale ? [`${stale}; only a fresh audit of the whole task clears it`] : []), ...holding.map((a) => `audit of slice ${a.base_sha.slice(0, 12)}..${a.head_sha.slice(0, 12)} by ${a.reviewer} ${a.verdict === 'CHANGES_REQUESTED' ? 'requested changes' : 'left Majors open'} ` +
    `(${a.audit_blockers} Blocker(s), ${a.audit_majors} Major(s)); only a fresh audit of the whole task or a new commit clears it`)];
}

function migrate(meta) {
  if (meta.schema_version !== 1) return false;
  const prior = meta.achieved_assurance;
  Object.assign(meta, initialEvidence('legacy-unknown'), {
    historical_assurance: prior, achieved_assurance: capped(prior), schema_version: 2,
  });
  return true;
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Names that some identity rule may have accepted. No rule ever took empty, overlong or control text. */
const isNames = (v) => Array.isArray(v) && v.every((name) => typeof name === 'string' && name.trim() !== '' && name.length <= 160 && !CONTROL.test(name));

/**
 * Whether a recorded audit is whole: everything but the judgment of its names, which was made when it
 * was admitted. A slice audit can only hold a task back, so a later identity rule does not cancel it.
 */
function isWholeAudit(a) {
  return isPlainObject(a) && AUDIT_FIELDS.every((k) => Object.hasOwn(a, k)) && Object.keys(a).length === AUDIT_FIELDS.length &&
    a.schema_version === 1 && [a.base_sha, a.head_sha].every((sha) => typeof sha === 'string' && FULL_SHA.test(sha)) &&
    a.base_sha !== a.head_sha &&
    a.verified_head === a.head_sha && a.fresh_context === true && typeof a.cross_family === 'boolean' &&
    isNames([a.reviewer]) && isNames(a.contributors) && a.contributors.length > 0 &&
    AUDIT_VERDICTS.includes(a.verdict) && [a.audit_blockers, a.audit_majors].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    (a.verdict === 'APPROVE' ? a.audit_blockers === 0 : a.audit_blockers + a.audit_majors > 0);
}

/**
 * The equality of DEC-057 for names in a record. It decides nothing about a character outside ASCII, so
 * the plain part is compared by that rule, and the other letters and digits must be the same.
 */
function sameRecordedName(a, b) {
  const plain = (name) => name.normalize('NFC').replace(/[^\x20-\x7e]/g, ' ');
  const foreign = (name) => name.normalize('NFC').toLowerCase().replace(/[\x00-\x7f\p{P}\p{Z}\p{C}]/gu, '');
  return a === b || (foreign(a) === foreign(b) && sameContributor(plain(a), plain(b)));
}

/** Whether every name in one list has its own partner in the other. A name may equal several, so partners can be reassigned. */
function pairOff(left, right) {
  const partner = new Map();
  const place = (i, tried) => right.some((name, j) => {
    if (tried.has(j) || !sameRecordedName(left[i], name)) return false;
    tried.add(j);
    if (partner.has(j) && !place(partner.get(j), tried)) return false;
    partner.set(j, i);
    return true;
  });
  return left.length === right.length && left.every((_, i) => place(i, new Set()));
}

/** Whether the stored audit belongs to this task. That is settled before any name in it is judged. */
function auditFitsTask(m) {
  const a = m.audit;
  return isWholeAudit(a) && !m.degraded_single_harness && a.base_sha === m.base_sha && a.head_sha === m.head_sha &&
    pairOff(m.contributors, a.contributors);
}

/** Why the identity rules do not accept the names in the stored audit, or null when they do. */
function auditProblem(m) {
  const a = m.audit;
  if (a === null) return null;
  const { errors } = validateAuditObject(a);
  if (errors.length) return errors.join('; ');
  const overlap = m.contributors.find((c) => contributorConflict(c, a.reviewer));
  if (overlap !== undefined) return `reviewer "${a.reviewer}" overlaps contributor "${overlap}" (reviewer != builder)`;
  if (!m.contributors.every((c) => a.contributors.some((x) => sameContributor(c, x)))) return 'its contributors no longer count as those of the task';
  return null;
}

/**
 * The rules for names can be tightened after evidence was recorded. What they refuse now earns nothing,
 * but it does not make the task unreadable: the audit is set aside and holds the task until a fresh
 * one is admitted, and refused contributor names stay on record so none of them can become the reviewer.
 */
function setAsideStaleEvidence(m) {
  const kept = [];
  const refused = [];
  let reason = null;
  for (const c of m.contributors) {
    try {
      validateContributors([...kept, c]);
      kept.push(c);
    } catch (err) {
      refused.push(c);
      reason ??= err.message;
    }
  }
  reason = auditProblem(m) ?? reason;
  if (reason === null) return;
  const old = m.stale_evidence;
  const audit = m.audit ?? old?.audit ?? null;
  m.stale_evidence = {
    open: m.audit !== null || old?.open === true,
    reason: m.audit === null && old?.open ? old.reason : reason,
    achieved_assurance: m.audit === null && old ? old.achieved_assurance : m.achieved_assurance,
    audit,
    refused_contributors: [...new Set([...(old?.refused_contributors ?? []), ...refused])],
  };
  m.contributors = kept;
  if (m.audit === null) return;
  m.audit = null;
  m.historical_assurance ??= m.achieved_assurance;
  m.achieved_assurance = capped(m.achieved_assurance);
  // Nothing about a task that shipped can change any more, so its accepted gap stays on record.
  if (m.phase !== 'SHIPPED') m.gap = null;
}

/** The exact record that setAsideStaleEvidence writes. */
function isStaleEvidence(stale, m) {
  if (!isPlainObject(stale) || Object.keys(stale).sort().join() !== 'achieved_assurance,audit,open,reason,refused_contributors') return false;
  const { audit: a, achieved_assurance: level } = stale;
  if (typeof stale.open !== 'boolean' || typeof stale.reason !== 'string' || stale.reason.trim() === '' ||
      !ASSURANCE_LEVELS.includes(level) || !isNames(stale.refused_contributors)) return false;
  if (!stale.open && stale.refused_contributors.length === 0) return false;
  if (a === null) return !stale.open && rank(level) < 2;
  return isWholeAudit(a) && a.base_sha === m.base_sha &&
    (rank(level) < 2 || a.verdict === 'APPROVE') && (level !== 'A3' || (a.cross_family && a.audit_majors === 0)) &&
    !(stale.open && (m.audit !== null || rank(m.achieved_assurance) >= 2));
}

/** `stored`: the record was committed earlier, perhaps under older rules. A new record gets no such allowance. */
function validateEvidence(m, bad, stored) {
  try {
    for (const k of [...STRUCTURED, ...OPTIONAL_STRUCTURED.filter((name) => m[name] !== undefined)]) {
      if (typeof m[k] !== 'string') bad('expected a JSON string for ' + k);
      m[k] = JSON.parse(m[k]);
    }
    if (!isNames(m.contributors)) bad('invalid contributors');
    if (m.contributors.length && !stored) validateContributors(m.contributors);
  } catch (err) {
    bad('invalid evidence: ' + err.message);
  }
  if (m.historical_assurance !== null && !ASSURANCE_LEVELS.includes(m.historical_assurance)) bad('invalid history');
  if (m.degraded_reason !== null && !DEGRADATION.includes(m.degraded_reason)) bad('invalid degraded reason');
  if (m.degraded_single_harness !== (m.degraded_reason !== null)) bad('inconsistent degradation');
  const a = m.audit;
  if (a !== null && (!auditFitsTask(m) || (!stored && auditProblem(m) !== null))) bad('invalid stored audit');
  if (m.stale_evidence !== undefined && !isStaleEvidence(m.stale_evidence, m)) bad('invalid stale evidence');
  const findings = m.slice_findings;
  if (findings !== undefined && (!Array.isArray(findings) || findings.length === 0 || m.achieved_assurance === 'A3' ||
      findings.some(x => !isWholeAudit(x) || x.head_sha !== m.head_sha ||
        (x.verdict === 'CHANGES_REQUESTED' ? rank(m.achieved_assurance) >= 2 : !x.audit_majors)))) bad('invalid slice findings');
  if (rank(m.achieved_assurance) >= 2 && (!a || a.verdict !== 'APPROVE' || a.audit_blockers !== 0)) bad('missing independent approval');
  if (m.achieved_assurance === 'A3' && (a.cross_family !== true || a.audit_majors !== 0)) bad('missing hardened approval');
  if (m.gap && rank(m.achieved_assurance) >= rank(m.required_assurance)) bad('gap must be below floor');
  if (m.overridden !== (m.gap?.status === 'accepted')) bad('invalid override');
  if (m.gap !== null && (!m.gap || m.gap.rev !== m.rev ||
      m.phase !== (m.overridden ? 'SHIPPED' : 'AWAITING_REVIEW') ||
      m.gap.status !== (m.overridden ? 'accepted' : 'disclosed') ||
      !matchesGap(m, m.gap))) bad('stale gap');
  if (stored) setAsideStaleEvidence(m);
}

/** Letters of other scripts that look like one or more plain letters. */
const LOOKALIKES = new Map(Object.entries({
  а: 'a', в: 'b', г: 'r', е: 'e', з: 'e', и: 'un', і: 'i', ј: 'j', к: 'k', м: 'm', н: 'hn', о: 'o', п: 'n', р: 'p', с: 'c', т: 't', у: 'yu',
  х: 'x', ь: 'b', ѕ: 's', һ: 'h', ԁ: 'd', ԛ: 'q', ԝ: 'w', ӏ: 'il', α: 'a', β: 'b', γ: 'yv', ε: 'e', η: 'hn', ι: 'i', κ: 'k', μ: 'mu',
  ν: 'nv', ο: 'o', ρ: 'p', σ: 'os', τ: 't', υ: 'uyv', χ: 'x', ω: 'w', ζ: 'z',
}));
const TWO_LETTERS = { ß: 'ss', æ: 'ae', œ: 'oe' };

/** The words and version numbers of a name, without case, accents, invisible characters and compatibility forms. */
function nameParts(name) {
  const text = name.normalize('NFKD').toLowerCase().normalize('NFKD').replace(/[\p{M}\p{Cc}\p{Cf}]/gu, '').replace(/[ßæœ]/g, (c) => TWO_LETTERS[c]);
  // A symbol outside ASCII may stand for a letter, so it stays in the word.
  return { words: text.match(/(?:[a-z]|(?![\p{P}\p{Z}\p{N}])[^\x00-\x7f])+/gu) ?? [], version: text.match(/\p{N}+/gu) ?? [] };
}

/**
 * Whether two words or numbers may be read as one. A character outside ASCII matches any character while
 * the rest of the word is plain; a word without plain letters matches only itself and what it looks like.
 */
function readsAs(a, b) {
  const [x, y] = [[...a], [...b]];
  const plain = (chars) => chars.some((c) => /[a-z]/.test(c)) || chars.every((c) => /\p{N}/u.test(c));
  const matches = (c, d, loose) => c > '\x7f' && (loose || (LOOKALIKES.get(c) ?? '').includes(d));
  return x.length === y.length && x.every((c, i) => c === y[i] || matches(c, y[i], plain(x)) || matches(y[i], c, plain(y)));
}

/**
 * Whether a reviewer may be the author behind a name that the identity rules refuse. Those rules decide
 * nothing about such a name, so it is compared here: all words of one name are in the other, or the words
 * joined are equal, and one version begins with the other. Without a version it stands for every version.
 * Its plain spelling, if it is a complete name, must pass the ordinary check for overlap as well.
 */
function refusedNameMatches(name, reviewer) {
  const [a, b] = [nameParts(name), nameParts(reviewer)];
  const within = (x, y) => x.length > 0 && x.every((word) => y.some((other) => readsAs(word, other)));
  const starts = (x, y) => x.length <= y.length && x.every((part, i) => readsAs(part, y[i]));
  const sameWords = within(a.words, b.words) || within(b.words, a.words) ||
    (a.words.length > 0 && readsAs(a.words.join(''), b.words.join('')));
  const sameVersion = starts(a.version, b.version) || starts(b.version, a.version) || readsAs(a.version.join(''), b.version.join(''));
  if (sameWords && sameVersion) return true;
  const spelled = [...a.words.map((word) => b.words.find((other) => readsAs(word, other)) ?? [...word].map((c) => LOOKALIKES.get(c)?.[0] ?? c).join('')),
    a.version.map((part, i) => (b.version[i] !== undefined && readsAs(part, b.version[i]) ? b.version[i] : part)).join('.')].join(' ');
  return /^[ -~]*$/.test(spelled) && /[a-z].*\d/.test(spelled) && contributorConflict(spelled, reviewer);
}

function updateEvidence(m, admission, integrated, head, flags) {
  const reason = flags['--degraded-reason'];
  const restore = flags['--restore-review'];
  if (restore && (reason || !m.degraded_single_harness || !integrated ||
      !admission.audit || rank(admission.assurance) < 2)) {
    fail('INVALID_RECOVERY', 'restoration requires a degraded task and current integrated approval');
  }
  if (head === m.head_sha && m.audit?.verdict === 'CHANGES_REQUESTED' &&
      !(integrated && admission.audit) && (reason || admission)) {
    fail('OPEN_BLOCKERS', 'an adverse review requires a fresh integrated audit or a changed revision');
  }
  if (reason) {
    m.degraded_reason = reason;
    m.degraded_single_harness = true;
    m.achieved_assurance = capped(m.achieved_assurance);
    m.audit = null;
  }
  if (restore) {
    m.degraded_single_harness = false;
    m.degraded_reason = null;
  }
  if (m.degraded_single_harness && admission?.audit) fail('DEGRADED', 'use --restore-review with integrated evidence');
  if (head !== m.head_sha) {
    m.audit = null;
    delete m.slice_findings;
  }
  if (!admission) return;
  const roster = admission.contributors;
  if (integrated && admission.audit && m.contributors.some(c => contributorConflict(c, admission.audit.reviewer))) {
    fail('REVIEWER_CONFLICT', 'reviewer contributed to this task');
  }
  const refused = m.stale_evidence?.refused_contributors ?? [];
  if (integrated && admission.audit && refused.some((c) => refusedNameMatches(c, admission.audit.reviewer))) {
    fail('REVIEWER_CONFLICT', 'reviewer contributed to this task under a name that is no longer accepted');
  }
  if (integrated && admission.audit && !m.contributors.every(c => roster.some(x => sameContributor(c, x)))) {
    fail('MISSING_CONTRIBUTOR', 'integrated audit omits a known contributor');
  }
  for (const c of roster) {
    if (!m.contributors.some(x => sameContributor(c, x))) {
      m.contributors.push(c);
      m.audit = null;
      m.achieved_assurance = capped(m.achieved_assurance);
    }
  }
  if (integrated) {
    m.audit = admission.audit;
    m.achieved_assurance = admission.assurance;
    if (admission.audit) {
      delete m.slice_findings;
      if (refused.length) m.stale_evidence.open = false;
      else delete m.stale_evidence;
    }
  } else if (admission.audit && admission.head_sha === head) {
    // A slice earns no credit, but what it found at this head is part of the whole task.
    const adverse = admission.audit.verdict === 'CHANGES_REQUESTED';
    if (adverse || admission.audit.audit_majors) m.slice_findings = [...(m.slice_findings ?? []), admission.audit];
    if (adverse) m.achieved_assurance = capped(m.achieved_assurance);
    else if (admission.audit.audit_majors && m.achieved_assurance === 'A3') m.achieved_assurance = 'A2';
  }
}

function gapFields(m) {
  const level = m.achieved_assurance;
  const reason = m.degraded_reason ?? (!m.audit ? 'missing-review' :
    level === 'A2' && !m.audit.cross_family ? 'missing-cross-family' :
    level === 'A2' && (m.audit.audit_majors || m.slice_findings) ? 'open-majors' :
    level === 'A0' ? 'missing-mechanical' : level === 'A1' ? 'missing-behavioral' : 'missing-hardened');
  return { base_sha: m.base_sha, head_sha: m.head_sha, required: m.required_assurance, achieved: level, reason };
}

function matchesGap(m, gap) {
  return Object.entries(gapFields(m)).every(([key, value]) => gap[key] === value);
}

function reviewGate(m, state, id, flags) {
  const to = flags['--to'];
  const ack = flags['--ack-assurance-gap'];
  const accept = flags['--accept-gap-for'];
  const reason = flags['--gap-reason'];
  const previous = m.gap;
  m.gap = null; // every intervening revision invalidates disclosure
  if (ack && to !== 'AWAITING_REVIEW') fail('USAGE', '--ack-assurance-gap only discloses a gap at review');
  if ((accept !== undefined || reason !== undefined) && (to !== 'SHIPPED' || !accept || !reason)) {
    fail('USAGE', 'shipping a gap needs both --accept-gap-for and --gap-reason');
  }
  if (to !== 'AWAITING_REVIEW' && to !== 'SHIPPED') return '';
  if (id.dirty) fail('DIRTY_TREE', id.dirty + ' uncommitted or untracked path(s) prevent ' + to);
  const hidden = workTreeChanges(id.top, id.head);
  if (hidden.length) fail('DIRTY_TREE', 'uncommitted changes prevent ' + to + ':', hidden);
  if (state.blockers.length) fail('OPEN_BLOCKERS', state.blockers.length + ' open blocker(s) remain');
  const held = auditBlockers(m);
  if (held.length) fail('OPEN_BLOCKERS', held.join('; '));
  if (m.audit && (m.audit.audit_blockers || m.audit.verdict !== 'APPROVE' ||
      (m.risk_tier === 3 && m.audit.audit_majors))) fail('OPEN_BLOCKERS', 'ASSURANCE_GAP: audit findings prevent approval');
  if (rank(m.achieved_assurance) >= rank(m.required_assurance)) {
    if (ack || accept) fail('USAGE', 'no assurance gap to acknowledge');
    return '';
  }
  const levels = 'achieved ' + m.achieved_assurance + ' < required ' + m.required_assurance;
  if (to === 'AWAITING_REVIEW' && ack) {
    m.gap = { ...gapFields(m), rev: m.rev + 1, status: 'disclosed' };
    return 'ASSURANCE GAP acknowledged entering AWAITING_REVIEW: ' + levels;
  }
  if (to === 'SHIPPED' && accept) {
    if (!previous || previous.status !== 'disclosed' || previous.rev !== m.rev ||
        !matchesGap(m, previous) || accept !== id.head || previous.reason !== reason) {
      fail('STALE_GAP', 'acceptance must match the disclosed revision, head and reason');
    }
    if (!m.audit || m.achieved_assurance === 'A0' || m.risk_tier === 3 || ['artifact-build','consensus','ship-and-babysit'].includes(m.playbook)) {
      fail('MANDATORY_GATE', 'required review or delivery gates cannot be waived');
    }
    m.gap = { ...previous, rev: m.rev + 1, status: 'accepted' };
    m.overridden = true;
    return 'ASSURANCE GAP accepted for ' + id.head + ' (' + reason + '): ' + levels;
  }
  fail('ASSURANCE_GAP', 'achieved ' + m.achieved_assurance + ' is below the required ' + m.required_assurance);
}

function validateMeta(meta, stored) {
  const bad = (msg) => fail('CORRUPT_STATE', `state file frontmatter: ${msg}`);
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) bad('not a mapping');
  if (![1, 2].includes(meta.schema_version)) bad(`unsupported schema_version ${JSON.stringify(meta.schema_version)} (expected 1 or 2)`);
  const fields = meta.schema_version === 1 ? META_FIELDS : [...META_FIELDS, ...evidenceFields];
  for (const key of fields) if (!Object.hasOwn(meta, key)) bad(`missing "${key}"`);
  for (const key of Object.keys(meta)) {
    if (!fields.includes(key) && (!OPTIONAL_META.includes(key) || (OPTIONAL_STRUCTURED.includes(key) && meta.schema_version === 1))) bad(`unknown key "${key}"`);
  }
  const int = (key, min, max = Number.MAX_SAFE_INTEGER) => {
    if (!Number.isInteger(meta[key]) || meta[key] < min || meta[key] > max) bad(`"${key}" must be an integer in ${min}..${max}`);
  };
  int('rev', 1);
  int('risk_tier', 0, 3);
  int('verify_attempts', 0);
  for (const key of ['repo', 'branch', 'updated_at']) {
    if (typeof meta[key] !== 'string' || meta[key] === '') bad(`"${key}" must be a non-empty string`);
  }
  if (!PROFILE_NAMES.includes(meta.profile)) bad(`unknown profile "${meta.profile}"`);
  if (!PLAYBOOKS.some((p) => p.name === meta.playbook)) bad(`unknown playbook "${meta.playbook}"`);
  for (const key of ['required_assurance', 'achieved_assurance']) {
    if (!ASSURANCE_LEVELS.includes(meta[key])) bad(`"${key}" must be one of ${ASSURANCE_LEVELS.join(', ')}`);
  }
  if (!PHASES.includes(meta.phase)) bad(`unknown phase "${meta.phase}"`);
  for (const key of ['base_sha', 'head_sha']) {
    if (typeof meta[key] !== 'string' || !FULL_SHA.test(meta[key])) bad(`"${key}" must be a full commit SHA`);
  }
  if (meta.phase === 'BLOCKED') {
    if (!Object.hasOwn(TRANSITIONS, meta.blocked_from) || meta.blocked_from === 'SHIPPED') {
      bad('"blocked_from" must name the phase BLOCKED was entered from');
    }
  } else if (meta.blocked_from !== undefined) {
    bad('"blocked_from" is only valid while the phase is BLOCKED');
  }
  if (meta.schema_version === 2) validateEvidence(meta, bad, stored);
  if (meta.escalated_from_tier !== undefined) int('escalated_from_tier', 0, 3);
}

/** `stored` is for a record read back from history: evidence that newer rules refuse is set aside, not an error. */
export function parseState(text, { stored = false } = {}) {
  const parts = splitFrontmatter(text);
  if (!parts) fail('CORRUPT_STATE', 'state file has no frontmatter');
  let meta;
  try {
    meta = parseYaml(parts.frontmatter);
  } catch (err) {
    fail('CORRUPT_STATE', `state file frontmatter: ${err.message}`);
  }
  validateMeta(meta, stored);
  const lines = parts.body.split('\n');
  const at = BODY_HEADINGS.map((h) => lines.indexOf(h));
  if (at.some((v, i) => v === -1 || (i > 0 && v <= at[i - 1]))) {
    fail('CORRUPT_STATE', 'state file body sections are missing or out of order');
  }
  const chunk = (i) =>
    lines
      .slice(at[i] + 1, i + 1 < at.length ? at[i + 1] : lines.length)
      .map((l) => l.trim())
      .filter((l) => l !== '' && l !== NONE);
  const items = (i) => chunk(i).filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
  return { meta, goal: chunk(0).join(' '), receipts: items(1), next: chunk(2).join(' '), blockers: items(3) };
}

export function renderState(state) {
  const { meta } = state;
  const out = ['---'];
  for (const key of [...META_FIELDS, ...OPTIONAL_META, ...evidenceFields]) {
    if (meta[key] === undefined) continue;
    const value = STRUCTURED.includes(key) || OPTIONAL_STRUCTURED.includes(key) ? JSON.stringify(meta[key]) : meta[key];
    out.push(`${key}: ${JSON.stringify(value)}`);
  }
  const list = (entries) => (entries.length > 0 ? entries.map((e) => `- ${e}`) : [NONE]);
  out.push(
    '---',
    '',
    `# Active Task State: ${meta.repo} / ${meta.branch}`,
    '',
    '<!-- Written only by scripts/rc-state.mjs. Never edit by hand; git beats state. -->',
    '',
    BODY_HEADINGS[0],
    '',
    state.goal || NONE,
    '',
    BODY_HEADINGS[1],
    '',
    ...list(state.receipts),
    '',
    BODY_HEADINGS[2],
    '',
    state.next || NONE,
    '',
    BODY_HEADINGS[3],
    '',
    ...list(state.blockers),
    '',
  );
  return out.join('\n');
}

function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Publish `text` as `file`, whole or not at all: a write may store fewer bytes than it was given.
 * `held` throws when the lock is no longer ours or the path was redirected; storing the bytes may
 * have taken any amount of time.
 */
function writeAtomic(file, text, held) {
  const bytes = Buffer.from(text, 'utf8');
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  held();
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      for (let done = 0; done < bytes.length; ) {
        const count = fs.writeSync(fd, bytes, done, bytes.length - done);
        if (count <= 0) throw new Error(`only ${done} of ${bytes.length} bytes could be stored`);
        done += count;
      }
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    held();
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    if (err instanceof StateError) throw err;
    fail('WRITE_FAILED', `could not write ${file}: ${err.message}; nothing was recorded`);
  }
}

// ------------------------------------------------------------------------------------------
// lock
//
// The lock is one file, created atomically with its owner record already inside (hard link from a
// private temp file, so it is never visible half-written). The lock file is only ever deleted
// while holding a second, short-lived guard file, and only after re-reading the owner token under
// that guard. A release and a stale reclaim therefore cannot remove a lock that changed hands.
//
// Age never outranks a live owner: a delayed writer is still a writer. Age only decides about an
// owner this process cannot check (another host or PID namespace), and an owner record that names no
// process is never reclaimed; a human removes that lock.
// ------------------------------------------------------------------------------------------

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Read all of stdin, as bytes. Importing node:process leaves a piped descriptor 0 non-blocking, so a single
 * readFileSync(0) fails with EAGAIN whenever the producer is behind; wait for it instead.
 */
function readStdin() {
  const chunk = Buffer.alloc(64 * 1024);
  const chunks = [];
  for (;;) {
    let size = 0;
    try {
      size = fs.readSync(0, chunk, 0, chunk.length, null);
    } catch (err) {
      if (err.code === 'EAGAIN' || err.code === 'EINTR') {
        sleep(20);
        continue;
      }
      if (err.code !== 'EOF') throw err; // Windows reports a closed pipe as EOF.
    }
    if (size === 0) return Buffer.concat(chunks);
    chunks.push(Buffer.from(chunk.subarray(0, size)));
  }
}

function lockPaths(runtimeDir) {
  return { lock: path.join(runtimeDir, '.rc-state.lock'), guard: path.join(runtimeDir, '.rc-state.lock.guard') };
}

/** Far above any owner record, which holds a token, a few numbers and a host name. */
const MAX_OWNER_BYTES = 4096;

/**
 * The owner record of a lock, or null without a usable one. Never waits and never follows a link:
 * opening a named pipe would block for as long as nobody writes to it.
 */
function readOwner(lockFile) {
  let fd;
  try {
    fd = fs.openSync(lockFile, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    if (!fs.fstatSync(fd).isFile()) return null;
    const bytes = Buffer.alloc(MAX_OWNER_BYTES + 1);
    let size = 0;
    for (let count = 1; count > 0 && size < bytes.length; size += count) count = fs.readSync(fd, bytes, size, bytes.length - size, size);
    return size > MAX_OWNER_BYTES ? null : JSON.parse(bytes.toString('utf8', 0, size));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** What is at a lock or guard path when it is no regular file, or null. */
function foreignObject(file) {
  const found = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!found || found.isFile()) return null;
  const kind = found.isSymbolicLink() ? 'a link' : found.isFIFO() ? 'a named pipe' : found.isDirectory() ? 'a directory' : 'a special file';
  return `${file} is ${kind}, not a lock that rc-state wrote`;
}

/** Only regular files are ever written as lock or guard; waiting for anything else cannot help. */
function assertLockFiles(paths) {
  for (const file of [paths.lock, paths.guard]) {
    let foreign;
    try {
      foreign = foreignObject(file);
    } catch (err) {
      fail('LOCK_INVALID', `cannot inspect the state lock ${file}: ${err.message}`);
    }
    if (foreign) fail('LOCK_INVALID', `${foreign}; nothing was recorded. Once no other rc-state command is running, move it away and run the command again`);
  }
}

/** Remove a lock or guard, but never anything rc-state did not write: that is left for a human. */
function removeLockFile(file) {
  if (foreignObject(file) === null) fs.rmSync(file, { force: true });
}

function ageMs(file) {
  try {
    return Date.now() - fs.lstatSync(file).mtimeMs;
  } catch {
    return null;
  }
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/** Create the lock with its owner record in place. Returns false when the lock is already held. */
function tryCreateLock(lockFile, record) {
  const body = JSON.stringify(record);
  const tmp = `${lockFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, body, { flag: 'wx', mode: 0o600 });
  try {
    fs.linkSync(tmp, lockFile);
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    // No hard links on this filesystem: fall back to an exclusive create.
    try {
      fs.writeFileSync(lockFile, body, { flag: 'wx', mode: 0o600 });
      return true;
    } catch (inner) {
      if (inner.code === 'EEXIST') return false;
      throw inner;
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Run `fn` while holding the guard. Returns false, without running it, when the guard is busy. */
function withGuard(paths, staleMs, fn) {
  let fd;
  try {
    fd = fs.openSync(paths.guard, 'wx', 0o600);
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    // A guard is held for microseconds; an old one belongs to a writer that died holding it.
    const age = ageMs(paths.guard);
    if (age !== null && age > Math.max(staleMs, 5000)) removeLockFile(paths.guard);
    return false;
  }
  try {
    fn();
  } finally {
    fs.closeSync(fd);
    removeLockFile(paths.guard);
  }
  return true;
}

/** The PID namespace of this process, where the system has them: containers can share a host name. */
function pidNamespace() {
  try {
    return fs.readlinkSync('/proc/self/ns/pid');
  } catch {
    return null;
  }
}

/** 'alive' or 'dead' where this process can tell, 'elsewhere' where it cannot, 'unknown' without a usable record. */
function ownerStatus(owner) {
  if (typeof owner?.token !== 'string' || typeof owner.host !== 'string' || !Number.isInteger(owner.pid) || owner.pid < 1) return 'unknown';
  const here = pidNamespace();
  if (owner.host !== os.hostname() || (owner.pid_ns && here && owner.pid_ns !== here)) return 'elsewhere';
  return pidAlive(owner.pid) ? 'alive' : 'dead';
}

function isStale(lockFile, owner, staleMs) {
  const age = ageMs(lockFile);
  if (age === null) return false;
  const status = ownerStatus(owner);
  return status === 'dead' || (status === 'elsewhere' && age > staleMs);
}

/** Why a lock was not taken over, and what the operator can do about it. */
function describeHolder({ lock: lockFile, guard }, staleMs) {
  const owner = readOwner(lockFile);
  const status = ownerStatus(owner);
  const remove = `remove the lock: ${printedCommand(`rm -- ${shellQuote(lockFile)}`)}`;
  if (status === 'alive') return `held by process ${owner.pid}, which is still running on this host; wait for it to finish. If that process is not an rc-state command, ${remove}`;
  if (status === 'elsewhere') return `held by process ${owner.pid} on host "${owner.host}", which cannot be checked from here; it is taken over once it is older than ${staleMs} ms${ageMs(lockFile) > staleMs && ageMs(guard) !== null ? `. It is old enough, but ${describeGuard(guard)}` : ''}`;
  if (status === 'unknown' && ageMs(lockFile) !== null) return `the lock does not say which process holds it, so it is never taken over. Once no other rc-state command is running, ${remove}`;
  if (status === 'dead' && ageMs(guard) !== null) return `left by process ${owner.pid}, which no longer runs, but ${describeGuard(guard)}`;
  return 'held by another writer';
}

/** What is at the guard path, and what the operator can do about it. */
function describeGuard(guard) {
  const foreign = foreignObject(guard);
  return foreign ? `${foreign}; once no other rc-state command is running, move it away` :
    `the lock guard ${guard} is still there. Once no other rc-state command is running, remove it: ${printedCommand(`rm -- ${shellQuote(guard)}`)}`;
}

/** Remove a lock whose owner died, or that outlived `staleMs` where that cannot be checked, re-checking it under the guard. */
function reclaimIfStale(paths, staleMs) {
  const seen = readOwner(paths.lock);
  if (!isStale(paths.lock, seen, staleMs)) return;
  withGuard(paths, staleMs, () => {
    const current = readOwner(paths.lock);
    if ((current?.token ?? null) !== (seen?.token ?? null)) return;
    if (!isStale(paths.lock, current, staleMs)) return;
    removeLockFile(paths.lock);
  });
}

function acquireLock(paths, { timeoutMs, staleMs }) {
  const token = crypto.randomBytes(12).toString('hex');
  const record = { token, pid: process.pid, pid_ns: pidNamespace(), host: os.hostname(), acquired_at: new Date().toISOString() };
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    assertLockFiles(paths);
    if (tryCreateLock(paths.lock, record)) return token;
    reclaimIfStale(paths, staleMs);
    if (Date.now() >= deadline) {
      assertLockFiles(paths);
      fail('LOCK_TIMEOUT', `could not acquire the state lock within ${timeoutMs} ms (${paths.lock}): ${describeHolder(paths, staleMs)}`);
    }
    sleep(20 + Math.floor(Math.random() * 40));
  }
}

function assertHeld(paths, token) {
  if (readOwner(paths.lock)?.token !== token) fail('LOCK_LOST', 'the state lock was taken over by another writer; nothing was recorded');
}

/**
 * Runs after the command succeeded or failed, so it never throws: that would replace the outcome.
 * Whatever it has to leave behind is named on stderr.
 */
function releaseLock(paths, token, staleMs) {
  const deadline = Date.now() + 2000;
  const owned = () => readOwner(paths.lock)?.token === token;
  let problem = null;
  try {
    while (!withGuard(paths, staleMs, () => { if (owned()) removeLockFile(paths.lock); })) {
      // Waiting helps only while the guard is a file that another writer may be about to remove.
      if (foreignObject(paths.guard) || Date.now() >= deadline) {
        problem = 'its guard is in the way';
        break;
      }
      sleep(5 + Math.floor(Math.random() * 10));
    }
  } catch (err) {
    problem = err.message;
  }
  if (problem === null) return;
  try {
    // Without the guard the lock is not touched, not even as its owner: it can change hands at any moment.
    const left = [];
    if (owned()) left.push(`the lock ${paths.lock} is still there. Once no other rc-state command is running, remove it: ${printedCommand(`rm -- ${shellQuote(paths.lock)}`)}`);
    if (ageMs(paths.guard) !== null) left.push(describeGuard(paths.guard));
    if (left.length) problem = `${problem}: ${left.join('. Also, ')}`;
  } catch (err) {
    problem = `${problem}; ${err.message}; look at ${paths.lock} and ${paths.guard}`;
  }
  note(`the state lock could not be released normally, which does not change the result of this command: ${problem}`);
}

// ------------------------------------------------------------------------------------------
// shadow history is authoritative
// ------------------------------------------------------------------------------------------

function context(flags) {
  const runtimeDir = usableRuntime(flags['--runtime-dir'] ?? `${os.homedir() || '.'}/.rcstack/runtime`);
  const id = repoIdentity(flags['--repo'] ?? process.cwd(), { branch: flags['--branch'], name: flags['--repo-name'] });
  if (isInside(realpathOrSelf(runtimeDir), realpathOrSelf(id.top))) {
    fail('RUNTIME_IN_REPO', 'the runtime directory is inside the target repository; task state never enters a target repo');
  }
  const owned = flags['--repo-name'] === undefined;
  const rel = owned ? ownedRelPath(id.commonDir, id.branch) : stateRelPath(id.name, id.branch);
  const oldNames = [...new Set([id.name, id.linkName])].filter((name) => name !== '' && !CONTROL.test(name));
  return {
    runtimeDir,
    id,
    rel,
    // Where older versions filed this task, by name only. Checked when `rel` has no record.
    legacy: owned ? oldNames.map((name) => ({ name, rel: stateRelPath(name, id.branch) })) : null,
    file: path.join(runtimeDir, rel),
    locks: lockPaths(runtimeDir),
    lock: { timeoutMs: flags['--lock-timeout-ms'] ?? 10000, staleMs: flags['--stale-lock-ms'] ?? 30000 },
  };
}

/**
 * Proof that a shadow repository never had a commit: HEAD is an unborn branch, there is no ref, not
 * even a broken one, and no commit object. A failed lookup of HEAD alone proves nothing.
 */
function neverCommitted(runtimeDir) {
  const refs = shadowGit(runtimeDir, ['for-each-ref', '--format=%(refname)']);
  const objects = shadowGit(runtimeDir, ['cat-file', '--batch-all-objects', '--batch-check=%(objecttype)']);
  return shadowGit(runtimeDir, ['symbolic-ref', '--quiet', 'HEAD']).ok &&
    refs.ok && refs.stdout === '' && refs.stderr === '' &&
    objects.ok && objects.stderr === '' && !objects.stdout.split('\n').includes('commit');
}

/**
 * The state as the shadow history records it, which is the only state there is. Returns null when
 * nothing is committed for this repository and branch. A shadow repository that cannot be read is
 * an error, never a reason to fall back to the working file.
 */
function committedText(ctx, rel = ctx.rel) {
  if (!hasShadowRepo(ctx.runtimeDir)) return null;
  const top = shadowGit(ctx.runtimeDir, ['rev-parse', '--show-toplevel']);
  if (!top.ok || realpathOrSelf(printedPath(top, 'root', ctx.runtimeDir)) !== realpathOrSelf(ctx.runtimeDir)) {
    fail('GIT_FAILED', `the shadow repository in ${ctx.runtimeDir} cannot be read: ${top.stderr || 'it is not the root of its own repository'}`);
  }
  const headResolves = () => shadowGit(ctx.runtimeDir, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).ok;
  if (!headResolves()) {
    if (neverCommitted(ctx.runtimeDir)) return null;
    // Asked again, because another writer may have made the first commit in between.
    if (!headResolves()) {
      fail('GIT_FAILED', `the shadow history in ${ctx.runtimeDir} is damaged: HEAD names no readable commit, but the repository is not empty; nothing was changed. Inspect it with "git fsck" there and restore the missing object or ref`);
    }
  }
  // Every task is read at HEAD and the next commit goes there: on an older commit that rolls all of them back.
  if (!shadowGit(ctx.runtimeDir, ['symbolic-ref', '--quiet', 'HEAD']).stdout.startsWith('refs/heads/')) {
    const branches = shadowGit(ctx.runtimeDir, ['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads']).stdout.trim().split('\n').join(', ');
    fail('RUNTIME_DETACHED', `HEAD of the shadow repository in ${ctx.runtimeDir} is detached, so it may show an old revision of every task; nothing was read or changed. ` +
      `To repair it, run "git checkout <branch>" there with the branch that holds the task history (branches: ${branches || 'none'}). If commits were made while it was detached, keep them first with "git branch <new-name>"`);
  }
  const listed = shadowGit(ctx.runtimeDir, ['ls-tree', '--name-only', 'HEAD', '--', rel]);
  if (!listed.ok) fail('GIT_FAILED', `cannot read the shadow history: ${listed.stderr}`);
  if (listed.stdout.trim() === '') return null;
  const blob = shadowGit(ctx.runtimeDir, ['show', `HEAD:${rel}`]);
  if (!blob.ok) fail('GIT_FAILED', `cannot read ${rel} from the shadow history: ${blob.stderr}`);
  return blob.stdout;
}

/**
 * The writer moves, replaces and removes files at this path before git looks at it, so every part
 * below the runtime directory must be the real thing: a link could lead into a target repository.
 */
function assertStatePath(ctx) {
  const parts = ctx.rel.split('/');
  let current = ctx.runtimeDir;
  for (const [i, part] of parts.entries()) {
    current = path.join(current, part);
    let found;
    try {
      found = fs.lstatSync(current);
    } catch (err) {
      if (err.code === 'ENOENT') return;
      fail('STATE_PATH_INVALID', `cannot inspect ${current}: ${err.message}; nothing was recorded`);
    }
    const kind = i < parts.length - 1 ? 'directory' : 'file';
    if (found.isSymbolicLink()) fail('STATE_PATH_INVALID', `${current} is a link, and task state is never written through one; nothing was recorded. Replace it with a real ${kind}, or remove it if no task needs it`);
    if (!(kind === 'file' ? found.isFile() : found.isDirectory())) fail('STATE_PATH_INVALID', `${current} is not a regular ${kind}; nothing was recorded. Move it away and run the command again`);
  }
}

/**
 * The working file as text, or null without one. The path is checked first, then the object that was
 * opened, without following a link or waiting: opening a named pipe would block for as long as nobody writes.
 */
function readWorkingFile(ctx, held) {
  held();
  let fd;
  try {
    fd = fs.openSync(ctx.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    if (fs.fstatSync(fd).isFile()) return fs.readFileSync(fd, 'utf8');
  } catch {
    // no working file, or none that can be read
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  held(); // names an object that took its place since the first check
  return null;
}

/** A name no earlier recovery copy uses: "<file>.orphan", then "<file>.orphan.1" and so on. */
function unusedOrphanPath(file) {
  for (let i = 0; ; i += 1) {
    const candidate = `${file}.orphan${i === 0 ? '' : `.${i}`}`;
    if (!fs.lstatSync(candidate, { throwIfNoEntry: false })) return candidate;
  }
}

/**
 * Under the lock: make the working file equal the last commit, byte for byte. Anything else on
 * disk was left by a writer that died before committing, or was written by hand; it is not state.
 * The comparison reads the bytes directly, so no ignore rule or git status quirk can hide a file.
 */
function syncWithHistory(ctx, held) {
  const committed = committedText(ctx);
  const disk = readWorkingFile(ctx, held);
  if (disk === committed) return;
  held();
  shadowGit(ctx.runtimeDir, ['reset', '-q', '--', ctx.rel]);
  held(); // again: git took its time, and what follows moves or creates files by path
  if (committed === null) {
    // Never committed: set it aside instead of adopting it or destroying what a human may want.
    const orphan = unusedOrphanPath(ctx.file);
    held();
    fs.renameSync(ctx.file, orphan);
    shadowGit(ctx.runtimeDir, ['rm', '-q', '--cached', '--ignore-unmatch', '--', ctx.rel]);
    note(`set aside ${path.posix.dirname(ctx.rel)}/${path.basename(orphan)}: a state file that was never committed is not state`);
  } else {
    fs.mkdirSync(path.dirname(ctx.file), { recursive: true });
    writeAtomic(ctx.file, committed, held);
    note('discarded an uncommitted state write; the last shadow commit is authoritative');
  }
}

/** Re-read the repository under the lock: no decision uses facts gathered while waiting for it. */
function refreshIdentity(ctx, flags) {
  const fresh = repoIdentity(flags['--repo'] ?? process.cwd(), { branch: flags['--branch'], name: flags['--repo-name'] });
  if (fresh.name !== ctx.id.name || fresh.branch !== ctx.id.branch || fresh.commonDir !== ctx.id.commonDir) {
    fail('REPO_CHANGED', `the repository moved from ${ctx.id.name}/${ctx.id.branch} to ${fresh.commonDir === ctx.id.commonDir ? '' : 'another repository, '}${fresh.name}/${fresh.branch} while this command waited for the lock; run it again`);
  }
  ctx.id = fresh;
}

function withLock(ctx, flags, fn) {
  ensureRuntime(ctx.runtimeDir);
  const token = acquireLock(ctx.locks, ctx.lock);
  try {
    const held = () => {
      assertHeld(ctx.locks, token);
      assertStatePath(ctx);
    };
    refreshIdentity(ctx, flags);
    held();
    syncWithHistory(ctx, held);
    return fn(held);
  } finally {
    releaseLock(ctx.locks, token, ctx.lock.staleMs);
  }
}

function shellQuote(text) {
  return `'${text.replaceAll("'", `'"'"'`)}'`; // no backslash: rcstack gate doubles those when it prints
}

/** A command inside a message. The few that hold a character shown escaped cannot be copied as they are. */
function printedCommand(command) {
  return visible(command) === command ? command : `${command} (special characters are shown escaped here: undo that before running it)`;
}

/** The revision a committed record states, or null when it states none that can be used. */
function committedRev(text) {
  const rev = Number(/^rev: *([1-9]\d*)\s*$/m.exec(text ?? '')?.[1]);
  return Number.isSafeInteger(rev) ? rev : null;
}

/** A record filed by name only may belong to any repository of that name: a human has to say which. */
function refuseLegacy(ctx, old) {
  const name = `--repo-name=${shellQuote(old.name)}`;
  const script = `node ${shellQuote(fileURLToPath(import.meta.url))}`;
  const place = `${name} --branch=${shellQuote(ctx.id.branch)} --repo ${shellQuote(ctx.id.top)} --runtime-dir ${shellQuote(ctx.runtimeDir)}`;
  const rev = committedRev(committedText(ctx, old.rel)) ?? '<N>';
  fail('LEGACY_STATE', `${old.rel} is a task recorded by name only, so it may belong to another repository of the same name; it was not used or changed. ` +
    `To inspect it: ${printedCommand(`${script} show ${place}`)}. If it belongs to this repository, add ${name} to every rc-state command until it is closed; ` +
    `to close it (with --abandon if it is unfinished): ${printedCommand(`${script} close --expected-rev ${rev} ${place}`)}. ` +
    'If it does not, close it the same way from the repository it belongs to; until then, work here under a different --repo-name. `rcstack gate` and `rcstack status` refuse until it is closed');
}

function loadState(ctx) {
  const committed = committedText(ctx);
  if (committed === null) {
    const old = ctx.legacy?.find(({ rel }) => committedText(ctx, rel) !== null);
    if (old) refuseLegacy(ctx, old);
    return null;
  }
  let state;
  try {
    state = parseState(committed, { stored: true });
  } catch (err) {
    if (err instanceof StateError) err.hint = '. Nothing was changed. Only "close --expected-rev <N> --abandon" accepts this record, and it discards the task';
    throw err;
  }
  // An owned path proves the repository, whose worktrees may carry different folder names.
  if ((ctx.legacy === null && state.meta.repo !== ctx.id.name) || state.meta.branch !== ctx.id.branch) {
    fail('SLUG_COLLISION', `${ctx.rel} belongs to ${state.meta.repo}/${state.meta.branch}, not ${ctx.id.name}/${ctx.id.branch}`);
  }
  const migrated = migrate(state.meta);
  const normalized = normalizeLoadedState(state) || migrated || state.meta.stale_evidence !== undefined;
  return { state, text: normalized ? renderState(state) : committed, committedText: committed };
}

function requireState(ctx) {
  const loaded = loadState(ctx);
  if (!loaded) fail('NO_STATE', `no active task state for ${ctx.id.name}/${ctx.id.branch}`);
  return loaded;
}

function subject(meta, from, to) {
  return `state(${meta.repo}/${meta.branch}): ${from} -> ${to} (rev ${meta.rev}, ${meta.achieved_assurance})`;
}

function commitPath(ctx, held, message, body) {
  held();
  const add = shadowGit(ctx.runtimeDir, ['add', '-f', '--', ctx.rel]);
  if (!add.ok) throw new Error(`git add failed: ${add.stderr}`);
  const args = ['commit', '-q', '--no-verify', '-m', message];
  if (body) args.push('-m', body);
  held();
  const commit = shadowGit(ctx.runtimeDir, [...args, '--', ctx.rel]);
  if (!commit.ok) throw new Error(`git commit failed: ${commit.stderr || commit.stdout.trim()}`);
  return shadowGit(ctx.runtimeDir, ['rev-parse', 'HEAD']).stdout.trim();
}

function summary(command, state, shadowCommit) {
  const m = state.meta;
  return {
    status: 'OK',
    command,
    repo: m.repo,
    branch: m.branch,
    rev: m.rev,
    phase: m.phase,
    risk_tier: m.risk_tier,
    required_assurance: m.required_assurance,
    achieved_assurance: m.achieved_assurance,
    head_sha: m.head_sha,
    verify_attempts: m.verify_attempts,
    ...evidenceSummary(m),
    shadow_commit: shadowCommit,
  };
}

// ------------------------------------------------------------------------------------------
// commands
// ------------------------------------------------------------------------------------------

function cmdInit(flags) {
  for (const required of ['--profile', '--playbook', '--tier', '--goal']) {
    if (flags[required] === undefined) fail('USAGE', `init needs ${required}`);
  }
  if (!PROFILE_NAMES.includes(flags['--profile'])) fail('USAGE', `--profile must be one of ${PROFILE_NAMES.join(', ')}`);
  const playbook = PLAYBOOKS.find((p) => p.name === flags['--playbook']);
  if (!playbook) fail('USAGE', `--playbook "${flags['--playbook']}" is an unknown playbook`);
  if (playbook.tier === 0) fail('USAGE', `${playbook.name} runs without task state`);
  if (`rcstack-${playbook.domain}` !== flags['--profile']) {
    fail('USAGE', `playbook ${playbook.name} belongs to rcstack-${playbook.domain}, not ${flags['--profile']}`);
  }
  const tier = flags['--tier'];
  if (tier < playbook.tier) {
    fail('USAGE', `playbook ${playbook.name} runs at Tier ${playbook.tier} or above; it cannot start at Tier ${tier}`);
  }
  // The playbook's own floor, raised to the tier floor when the run starts above its default tier.
  const floor = tier > playbook.tier && rank(`A${tier}`) > rank(playbook.assurance) ? `A${tier}` : playbook.assurance;
  const required = flags['--required-assurance'] ?? floor;
  if (rank(required) < rank(floor)) {
    fail('USAGE', `--required-assurance ${required} is below the floor ${floor} for ${playbook.name} at Tier ${tier}; a floor can be raised, never lowered`);
  }
  const evidence = initialEvidence(flags['--degraded-reason']);
  const goal = sectionText(flags['--goal'], '--goal');
  const ctx = context(flags);
  requireCheckedOut(ctx.id);
  if (flags['--base-sha'] !== undefined) resolveCommit(ctx.id.top, flags['--base-sha'], '--base-sha');

  return withLock(ctx, flags, (held) => {
    requireCheckedOut(ctx.id);
    const base = flags['--base-sha'] ? resolveCommit(ctx.id.top, flags['--base-sha'], '--base-sha') : ctx.id.head;
    if (!runGit(ctx.id.top, ['merge-base', '--is-ancestor', base, ctx.id.head]).ok) {
      fail('USAGE', '--base-sha is not an ancestor of HEAD');
    }
    const existing = loadState(ctx);
    if (existing) {
      fail('STATE_EXISTS', `state already exists for ${ctx.id.name}/${ctx.id.branch} (rev ${existing.state.meta.rev}, ${existing.state.meta.phase})`);
    }
    const state = {
      meta: {
        schema_version: 2,
        ...evidence,
        rev: 1,
        repo: ctx.id.name,
        branch: ctx.id.branch,
        profile: flags['--profile'],
        playbook: playbook.name,
        risk_tier: tier,
        required_assurance: required,
        achieved_assurance: 'A0',
        phase: 'TRIAGE',
        base_sha: base,
        head_sha: ctx.id.head,
        verify_attempts: 0,
        updated_at: nowIso(),
      },
      goal,
      receipts: [],
      next: '',
      blockers: [],
    };
    held();
    fs.mkdirSync(path.dirname(ctx.file), { recursive: true });
    const candidate = renderState(state);
    parseState(candidate);
    writeAtomic(ctx.file, candidate, held);
    let sha;
    try {
      sha = commitPath(ctx, held, subject(state.meta, 'NONE', 'TRIAGE'));
    } catch (err) {
      try {
        held();
        fs.rmSync(ctx.file, { force: true });
        shadowGit(ctx.runtimeDir, ['rm', '-q', '--cached', '--ignore-unmatch', '--', ctx.rel]);
      } catch {
        // the lock is no longer ours: leave the file for the next writer to set aside
      }
      if (err instanceof StateError) throw err;
      fail('COMMIT_FAILED', `${err.message}; the state was not created`);
    }
    reportOpenRuntime(ctx.runtimeDir);
    console.log(JSON.stringify(summary('init', state, sha), null, 2));
    return 0;
  });
}

function cmdTransition(flags) {
  if (flags['--expected-rev'] === undefined) fail('USAGE', 'transition needs --expected-rev <N>');
  const to = flags['--to'];
  if (to !== undefined && !PHASES.includes(to)) fail('USAGE', `--to must be one of ${PHASES.join(', ')}`);
  const restoring = flags['--restore-review'];
  const degrading = flags['--degraded-reason'] !== undefined;
  if (degrading) initialEvidence(flags['--degraded-reason']);
  const evidenceInput = ['--audit', '--contributor', '--restore-review'].some(k => flags[k] !== undefined);
  if (evidenceInput && !flags['--admit-receipt']) fail('USAGE', 'evidence requires --admit-receipt');
  if (degrading && (restoring || flags['--audit'] !== undefined)) fail('USAGE', 'conflicting degraded and audited input');
  if (to === 'SHIPPED' && ['--resolve-blockers','--blocker','--admit-receipt','--degraded-reason','--escalate-tier'].some(k => flags[k] !== undefined)) {
    fail('USAGE', 'shipping cannot change the reviewed evidence or resolve blockers');
  }
  const updates = ['--degraded-reason', '--admit-receipt', '--next', '--blocker', '--resolve-blockers', '--escalate-tier'];
  if (to === undefined && !updates.some((f) => flags[f] !== undefined)) {
    fail('USAGE', `transition needs --to <PHASE> or an update (${updates.join(', ')})`);
  }
  if (flags['--allowed-paths'] !== undefined && flags['--admit-receipt'] === undefined) {
    fail('USAGE', '--allowed-paths only applies together with --admit-receipt');
  }
  const next = flags['--next'] === undefined ? undefined : sectionText(flags['--next'], '--next');
  const blocker = flags['--blocker'] === undefined ? undefined : oneLine(flags['--blocker'], '--blocker');
  if (to !== 'BLOCKED' && blocker?.startsWith(BLOCKED_TAG)) {
    fail('USAGE', `--blocker must not start with "${BLOCKED_TAG}": that label marks a suspended task (use --to BLOCKED to suspend it)`);
  }
  const ctx = context(flags);

  // Only the receipt's bytes are read here, undecoded: a string cannot show that a byte was invalid.
  // The gate itself runs under the lock, so it judges the repository as it is when the transition is
  // decided, not as it was while waiting.
  let receiptText = null;
  let allowedPaths = null;
  if (flags['--admit-receipt'] !== undefined) {
    try {
      receiptText = flags['--admit-receipt'] === '-' ? readStdin() : fs.readFileSync(flags['--admit-receipt']);
    } catch (err) {
      fail('USAGE', `cannot read receipt: ${err.message}`);
    }
    if (flags['--allowed-paths'] !== undefined) {
      try {
        allowedPaths = parseAllowedPaths(flags['--allowed-paths']);
      } catch (err) {
        fail('USAGE', err.message);
      }
    }
  }

  return withLock(ctx, flags, (held) => {
    let admission = null;
    if (receiptText !== null) {
      admission = evaluateReceipt({ receiptText, repo: ctx.id.top, allowedPaths,
        auditPath: flags['--audit'] ?? null, contributors: flags['--contributor'] ?? [] });
      if (admission.status !== 'ADMITTED') {
        console.log(JSON.stringify(admission, null, 2));
        fail('RECEIPT_REJECTED', 'the Work Receipt did not pass the admission gate:', admission.reasons);
      }
    }
    const { state, committedText: previousText } = requireState(ctx);
    const meta = state.meta;
    if (meta.rev !== flags['--expected-rev']) {
      fail('REV_CONFLICT', `expected rev ${flags['--expected-rev']} but the state is at rev ${meta.rev}; re-read it before deciding again`);
    }
    if (ctx.id.liveBranch !== meta.branch) {
      fail('BRANCH_MISMATCH', `the repository is on ${ctx.id.liveBranch ?? 'a detached HEAD'}, but this state tracks ${meta.branch}`);
    }
    if (!runGit(ctx.id.top, ['merge-base', '--is-ancestor', meta.base_sha, ctx.id.head]).ok) {
      fail('BASE_NOT_ANCESTOR', `the task's base commit ${meta.base_sha} is not in the history of ${meta.branch}, so the task cannot advance; close it with --abandon and init again`);
    }
    const from = meta.phase;
    const target = to ?? from;
    if (from === 'SHIPPED') fail('ILLEGAL_TRANSITION', 'a SHIPPED task cannot be blocked or changed; close it');
    const suspendedReview = from === 'BLOCKED' && meta.blocked_from === 'AWAITING_REVIEW';
    if ((from === 'AWAITING_REVIEW' || suspendedReview) && to !== 'EXECUTING' &&
        (admission || degrading || flags['--escalate-tier'])) {
      fail('ILLEGAL_TRANSITION', 'return to EXECUTING before changing review evidence');
    }

    if (to !== undefined) {
      if (to === from) fail('ILLEGAL_TRANSITION', `the state is already in ${from}; omit --to for an in-place update`);
      if (from === 'BLOCKED') {
        if (to !== meta.blocked_from && !(suspendedReview && to === 'EXECUTING')) {
          fail('ILLEGAL_TRANSITION', `BLOCKED returns only to ${meta.blocked_from}, the phase it left${suspendedReview ? ', or to EXECUTING when the work has to change' : ''}`);
        }
        delete meta.blocked_from;
        const tagged = state.blockers.filter((b) => b.startsWith(BLOCKED_TAG));
        if (tagged.length === 1) state.blockers = state.blockers.filter((b) => b !== tagged[0]);
        // Older versions accepted the label in a user's text, and nothing says which entry that is.
        else if (tagged.length > 1 && !flags['--resolve-blockers']) note(`kept ${tagged.length} blockers labelled "${BLOCKED_TAG.trim()}": at least one is not a suspension marker; clear them with --resolve-blockers`);
      } else if (to === 'BLOCKED') {
        if (blocker === undefined) fail('USAGE', 'entering BLOCKED needs --blocker "<reason>"');
        meta.blocked_from = from;
      } else if (!TRANSITIONS[from].includes(to)) {
        fail('ILLEGAL_TRANSITION', `${from} -> ${to} is not allowed (from ${from}: ${[...TRANSITIONS[from], 'BLOCKED'].join(', ')})`);
      }
    }

    if (flags['--escalate-tier'] !== undefined) {
      const tier = flags['--escalate-tier'];
      if (tier <= meta.risk_tier) fail('USAGE', `--escalate-tier must be above the current tier ${meta.risk_tier}; escalation is one-way`);
      meta.escalated_from_tier ??= meta.risk_tier;
      meta.risk_tier = tier;
      if (rank(`A${tier}`) > rank(meta.required_assurance)) meta.required_assurance = `A${tier}`;
      if (tier === 3) applyTier3EscalatedRoute(meta);
    }
    if (flags['--resolve-blockers']) {
      state.blockers = from === 'BLOCKED' && target === 'BLOCKED' ? state.blockers.filter((b) => b.startsWith(BLOCKED_TAG)) : [];
    }
    if (blocker !== undefined) state.blockers.push(to === 'BLOCKED' ? `${BLOCKED_TAG}${blocker}` : blocker);
    if (next !== undefined) state.next = next;

    // Achieved assurance describes exactly one thing: the task's whole range, base_sha..HEAD.
    // Only an integrated receipt (that base, the current HEAD) can set it. A slice receipt is
    // recorded but proves nothing about the whole, and evidence admitted for an older HEAD stops
    // counting the moment HEAD moves.
    const short = (sha) => sha.slice(0, 12);
    let integrated = false;
    if (admission) {
      integrated = admission.base_sha === meta.base_sha && admission.head_sha === ctx.id.head;
      state.receipts.push(
        `${admission.assurance} | ${integrated ? 'integrated' : 'slice'} | ${receiptSummary(admission.slice, 'slice')} | ` +
          `${short(admission.base_sha)}..${short(admission.head_sha)} | ${admission.files_touched.length} file(s) | ` +
          `verify: ${receiptSummary(admission.verify_cmd, 'verify_cmd')} (exit 0)`,
      );
    }
    if (ctx.id.head !== meta.head_sha && !integrated && meta.achieved_assurance !== 'A0') {
      state.receipts.push(
        `Evidence reset: HEAD moved ${short(meta.head_sha)}..${short(ctx.id.head)} past the last integrated receipt; ` +
          `achieved ${meta.achieved_assurance} -> A0`,
      );
      meta.achieved_assurance = 'A0';
    }

    updateEvidence(meta, admission, integrated, ctx.id.head, flags);
    meta.head_sha = ctx.id.head;
    const gapNote = reviewGate(meta, state, ctx.id, flags);
    if (gapNote) state.receipts.push(gapNote);

    if (to === 'VERIFYING') meta.verify_attempts += 1;
    meta.phase = target;
    meta.rev += 1;
    meta.updated_at = nowIso();

    const candidate = renderState(state);
    parseState(candidate);
    writeAtomic(ctx.file, candidate, held);
    let sha;
    try {
      sha = commitPath(ctx, held, subject(meta, from, target), gapNote);
    } catch (err) {
      // Undo only while the lock is still ours. If it is not, the next writer discards the
      // uncommitted file anyway, so the shadow history stays the single source of truth.
      let restored = false;
      try {
        writeAtomic(ctx.file, previousText, held);
        shadowGit(ctx.runtimeDir, ['reset', '-q', '--', ctx.rel]);
        restored = true;
      } catch {
        // leave the file for the next writer to discard
      }
      if (err instanceof StateError) throw err;
      fail('COMMIT_FAILED', `${err.message}; ${restored ? 'the previous state was restored' : 'the uncommitted write will be discarded by the next writer'}`);
    }
    const out = summary('transition', state, sha);
    if (admission) {
      out.admitted = { slice: admission.slice, assurance: admission.assurance, scope: integrated ? 'integrated' : 'slice', files: admission.files_touched.length };
    }
    if (gapNote) out.assurance_gap = true;
    console.log(JSON.stringify(out, null, 2));
    return 0;
  });
}

function cmdShow(flags) {
  const ctx = context(flags);
  const { state, text } = requireState(ctx);
  reportOpenRuntime(ctx.runtimeDir);
  const stale = staleAudit(state.meta);
  if (stale) note(`${stale}; effective assurance is ${state.meta.achieved_assurance}`);
  if (flags['--json']) {
    console.log(JSON.stringify({ ...state.meta, goal: state.goal, receipts: state.receipts, next: state.next, blockers: [...state.blockers, ...auditBlockers(state.meta)] }, null, 2));
  } else {
    process.stdout.write(visibleState(text));
  }
  return 0;
}

function cmdReconcile(flags) {
  const ctx = context(flags);
  const hidden = ctx.id.dirty > 0 ? [] : workTreeChanges(ctx.id.top, ctx.id.head);
  const git = { branch: ctx.id.liveBranch, head_sha: ctx.id.head, dirty_paths: ctx.id.dirty + hidden.length };
  const loaded = loadState(ctx);
  if (!loaded) {
    console.log(JSON.stringify({ in_sync: true, state: null, git, drift: [], note: 'no active task state for this repository and branch' }, null, 2));
    return 0;
  }
  const meta = loaded.state.meta;
  const stale = staleAudit(meta);
  if (stale) note(`${stale}; effective assurance is ${meta.achieved_assurance}`);
  const drift = [];
  const isAncestor = (a, b) => runGit(ctx.id.top, ['merge-base', '--is-ancestor', a, b]).ok;
  if (meta.head_sha !== ctx.id.head) {
    let detail = 'the recorded head is not an ancestor of HEAD: history was rewritten or the branch was reset';
    if (isAncestor(meta.head_sha, ctx.id.head)) {
      const count = runGit(ctx.id.top, ['rev-list', '--count', `${meta.head_sha}..${ctx.id.head}`]).stdout.trim();
      detail = `${count} commit(s) landed after the last recorded transition; the next transition resets achieved assurance to A0`;
    }
    drift.push({ code: 'HEAD_MOVED', state: meta.head_sha, git: ctx.id.head, detail });
  }
  if (!isAncestor(meta.base_sha, ctx.id.head)) {
    drift.push({
      code: 'BASE_NOT_ANCESTOR',
      state: meta.base_sha,
      git: ctx.id.head,
      detail: 'the recorded base commit is no longer in this branch; close --abandon and init again to track the rewritten history',
    });
  }
  if (ctx.id.liveBranch !== meta.branch) {
    drift.push({ code: 'BRANCH_MISMATCH', state: meta.branch, git: ctx.id.liveBranch, detail: 'the repository is not on the branch this state tracks' });
  }
  if (ctx.id.dirty > 0) {
    drift.push({ code: 'DIRTY_TREE', state: null, git: ctx.id.dirty, detail: `${ctx.id.dirty} uncommitted or untracked path(s) the state knows nothing about` });
  } else if (hidden.length > 0) {
    drift.push({ code: 'DIRTY_TREE', state: null, git: hidden.length, detail: hidden.join('; ') });
  }
  console.log(
    JSON.stringify(
      {
        in_sync: drift.length === 0,
        state: { ...evidenceSummary(meta), rev: meta.rev, phase: meta.phase, branch: meta.branch, base_sha: meta.base_sha, head_sha: meta.head_sha, achieved_assurance: meta.achieved_assurance },
        git,
        drift,
        note: drift.length === 0 ? 'state matches git' : 'git beats state: trust git, re-verify, and record the next transition from what git shows',
      },
      null,
      2,
    ),
  );
  return drift.length === 0 ? 0 : 2;
}

/** Remove the committed record and commit that. Returns the shadow commit. */
function commitRemoval(ctx, held, message, { body, force = false } = {}) {
  held();
  const rm = shadowGit(ctx.runtimeDir, ['rm', '-q', ...(force ? ['-f'] : []), '--', ctx.rel]);
  if (!rm.ok) fail('COMMIT_FAILED', `git rm failed: ${rm.stderr}`);
  held();
  const commit = shadowGit(ctx.runtimeDir, ['commit', '-q', '--no-verify', '-m', message, ...(body ? ['-m', body] : []), '--', ctx.rel]);
  if (!commit.ok) {
    // The staged deletion is uncommitted, so the next writer restores the file from history.
    fail('COMMIT_FAILED', `git commit failed: ${commit.stderr}; the state was not closed`);
  }
  try {
    held();
    fs.rmdirSync(path.dirname(ctx.file));
  } catch {
    // other branches of this repository still have state
  }
  return shadowGit(ctx.runtimeDir, ['rev-parse', 'HEAD']).stdout.trim();
}

/** The way out of a record that cannot be parsed: discard it, unread, and say so. The history keeps it. */
function abandonUnreadable(ctx, held, expectedRev, reason) {
  const rev = committedRev(committedText(ctx));
  if (rev !== null && rev !== expectedRev) {
    fail('REV_CONFLICT', `expected rev ${expectedRev} but the unreadable record says rev ${rev}; look at it before discarding it`);
  }
  const before = shadowGit(ctx.runtimeDir, ['rev-parse', 'HEAD']).stdout.trim();
  // git may see a change in bytes that are not text, so the removal is forced. There is no other copy to protect.
  const sha = commitRemoval(ctx, held, `state(${ctx.id.name}/${ctx.id.branch}): UNREADABLE -> ABANDONED`, {
    body: `The committed content was unreadable and was discarded with --abandon. It is still in ${before}:${ctx.rel}`, force: true,
  });
  note(`the committed content was unreadable (${reason}) and was discarded; it is still in the shadow history as ${before}:${ctx.rel}`);
  console.log(JSON.stringify({ status: 'OK', command: 'close', repo: ctx.id.name, branch: ctx.id.branch, rev: null, phase: 'ABANDONED', unreadable: true, shadow_commit: sha }, null, 2));
  return 0;
}

function cmdClose(flags) {
  if (flags['--expected-rev'] === undefined) fail('USAGE', 'close needs --expected-rev <N>');
  const ctx = context(flags);
  return withLock(ctx, flags, (held) => {
    let loaded;
    try {
      loaded = requireState(ctx);
    } catch (err) {
      if (!flags['--abandon'] || !(err instanceof StateError) || err.code !== 'CORRUPT_STATE') throw err;
      return abandonUnreadable(ctx, held, flags['--expected-rev'], err.message);
    }
    const meta = loaded.state.meta;
    if (meta.rev !== flags['--expected-rev']) {
      fail('REV_CONFLICT', `expected rev ${flags['--expected-rev']} but the state is at rev ${meta.rev}; re-read it before deciding again`);
    }
    if (meta.phase !== 'SHIPPED' && !flags['--abandon']) {
      fail('NOT_SHIPPED', `the task is in ${meta.phase}; only a SHIPPED task can be closed (pass --abandon to discard an unfinished one)`);
    }
    const from = meta.phase;
    const end = meta.phase === 'SHIPPED' ? 'CLOSED' : 'ABANDONED';
    meta.rev += 1;
    const sha = commitRemoval(ctx, held, subject(meta, from, end));
    console.log(JSON.stringify({ status: 'OK', command: 'close', repo: meta.repo, branch: meta.branch, rev: meta.rev, phase: end, shadow_commit: sha }, null, 2));
    return 0;
  });
}

// ------------------------------------------------------------------------------------------
// CLI
// ------------------------------------------------------------------------------------------

const COMMON = ['--repo', '--runtime-dir', '--branch', '--repo-name', '--lock-timeout-ms', '--stale-lock-ms'];
const COMMANDS = Object.freeze({
  init: { run: cmdInit, flags: [...COMMON, '--profile', '--playbook', '--tier', '--required-assurance', '--goal', '--base-sha', '--degraded-reason'] },
  transition: {
    run: cmdTransition,
    flags: [...COMMON, '--to', '--expected-rev', '--admit-receipt', '--allowed-paths', '--next', '--blocker', '--resolve-blockers', '--escalate-tier', '--ack-assurance-gap',
      '--audit', '--contributor', '--restore-review', '--degraded-reason', '--accept-gap-for', '--gap-reason'],
  },
  show: { run: cmdShow, flags: [...COMMON, '--json'] },
  reconcile: { run: cmdReconcile, flags: COMMON },
  close: { run: cmdClose, flags: [...COMMON, '--expected-rev', '--abandon'] },
});
const BOOLEAN_FLAGS = new Set(['--restore-review', '--json', '--resolve-blockers', '--ack-assurance-gap', '--abandon']);
const INTEGER_FLAGS = { '--tier': [0, 3], '--escalate-tier': [1, 3], '--expected-rev': [1, Number.MAX_SAFE_INTEGER], '--lock-timeout-ms': [0, 600000], '--stale-lock-ms': [0, 86400000] };

const USAGE = `Usage: node scripts/rc-state.mjs <init|transition|show|reconcile|close> [flags]

  init        --profile <p> --playbook <name> --tier <0-3> --goal "<text>" [--required-assurance <A0-A3>] [--base-sha <sha>]
  transition  --expected-rev <N> [--to <PHASE>] [--admit-receipt <file|->] [--allowed-paths <glob,glob>]
              [--next "<text>"] [--blocker "<text>"] [--resolve-blockers] [--escalate-tier <n>] [--ack-assurance-gap]
              [--audit <file>] [--contributor <model> ...] [--restore-review]
              [--accept-gap-for <full-head-sha> --gap-reason <code>]
  init and transition: [--degraded-reason <single-harness|no-reviewer|legacy-unknown>]
  show        [--json]
  reconcile   compare the state with live git; exit 2 on drift (git beats state)
  close       --expected-rev <N> [--abandon]

Common: --repo <path> (default: cwd)  --runtime-dir <path> (default: ~/.rcstack/runtime)
        --branch <name>  --repo-name <name>  --lock-timeout-ms <n>  --stale-lock-ms <n>
Phases: ${PHASES.join(', ')}
Exit status: 0 success, 1 error, 2 reconcile found drift.`;

function parseFlags(command, argv) {
  const allowed = COMMANDS[command].flags;
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (!allowed.includes(flag)) fail('USAGE', `unknown flag "${flag}" for ${command}`);
    if (flag !== '--contributor' && Object.hasOwn(flags, flag)) fail('USAGE', `${flag} was given more than once`);
    if (BOOLEAN_FLAGS.has(flag)) {
      if (eq !== -1) fail('USAGE', `${flag} takes no value`);
      flags[flag] = true;
      continue;
    }
    let value;
    if (eq !== -1) value = arg.slice(eq + 1);
    else {
      i += 1;
      if (i >= argv.length) fail('USAGE', `${flag} needs a value`);
      value = argv[i];
      if (value.startsWith('--')) fail('USAGE', flag + ' needs a value');
    }
    if (Object.hasOwn(INTEGER_FLAGS, flag)) {
      const [min, max] = INTEGER_FLAGS[flag];
      if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
        fail('USAGE', `${flag} must be an integer in ${min}..${max}`);
      }
      value = Number(value);
    }
    if (flag === '--contributor') (flags[flag] ??= []).push(value);
    else flags[flag] = value;
  }
  if (flags['--required-assurance'] !== undefined && !ASSURANCE_LEVELS.includes(flags['--required-assurance'])) {
    fail('USAGE', `--required-assurance must be one of ${ASSURANCE_LEVELS.join(', ')}`);
  }
  return flags;
}

export function main(argv) {
  const [command, ...rest] = argv;
  if (command === undefined || command === '--help' || command === '-h' || rest.includes('--help') || rest.includes('-h')) {
    console.log(USAGE);
    return command === undefined ? 1 : 0;
  }
  try {
    if (!Object.hasOwn(COMMANDS, command)) fail('USAGE', `unknown command "${command}"`);
    const flags = parseFlags(command, rest);
    return privately(() => COMMANDS[command].run(flags)); // goals and receipts are private
  } catch (err) {
    if (err instanceof StateError) {
      console.error([`rc-state: ${err.code}: ${visible(`${err.message}${err.hint ?? ''}`)}`, ...err.items.map((item) => `  - ${visible(item)}`)].join('\n'));
      if (err.code === 'USAGE') console.error(`\n${USAGE}`);
      return 1;
    }
    // Not foreseen: keep the stack for a report, but its first line can name any path.
    const frames = String(err?.stack ?? '').split('\n').filter((line) => /^ {4}at /.test(line)).map(visible);
    console.error([`rc-state: UNEXPECTED: ${visible(err?.message ?? err)}`, ...frames].join('\n'));
    return 1;
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
