// Hermetic tests for scripts/rc-state.mjs. Runtime dirs and target repos live under os.tmpdir().
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureRuntime, main, parseState, renderState, slugify, stateRelPath, StateError, PHASES, TRANSITIONS } from '../scripts/rc-state.mjs';
import { sameModel } from '../scripts/verify.mjs';
import { contributorConflict, MAX_RECEIPT_BYTES } from '../scripts/rc-receipt.mjs';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/rc-state.mjs');
const CLI_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/rc-cli.mjs');
const VERIFY_SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/verify.mjs');
const SANDBOX = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rcstack-state-'));
const FAKE_HOME = path.join(SANDBOX, 'home');
fs.mkdirSync(FAKE_HOME);

// Children never see the real HOME or the machine's git configuration.
const ENV = {
  ...process.env,
  HOME: FAKE_HOME,
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'rcstack-test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'rcstack-test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_TERMINAL_PROMPT: '0',
};
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete ENV[key];

after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

function git(cwd, ...args) {
  const res = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: ENV });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout.trim();
}

function commitFile(repo, rel, content, message) {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
}

let counter = 0;
/** A fresh target repo on `branch` plus its own empty runtime directory. */
function fixture(branch = 'main') {
  counter += 1;
  const repo = path.join(SANDBOX, `case-${counter}`, 'widgets');
  const runtime = path.join(SANDBOX, `case-${counter}`, 'runtime');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', branch);
  const base = commitFile(repo, 'README.md', '# widgets\n', 'base');
  return { repo, runtime, base, branch };
}

function run(f, command, ...args) {
  const res = spawnSync(process.execPath, [SCRIPT, command, '--repo', f.repo, '--runtime-dir', f.runtime, ...args], {
    encoding: 'utf8',
    env: ENV,
  });
  let json = null;
  try {
    json = JSON.parse(res.stdout);
  } catch {
    // not every command prints JSON
  }
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json };
}

function ok(f, command, ...args) {
  const res = run(f, command, ...args);
  assert.equal(res.status, 0, `${command} ${args.join(' ')}\n${res.stderr}${res.stdout}`);
  return res.json;
}

function init(f, ...extra) {
  return ok(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'Add the widget exporter', ...extra);
}

function move(f, to, rev, ...extra) {
  return ok(f, 'transition', '--to', to, '--expected-rev', String(rev), ...extra);
}

/** Walk TRIAGE -> EXECUTING and return the current rev (4). */
function toExecuting(f) {
  init(f);
  move(f, 'RESEARCHING', 1);
  move(f, 'PLANNING', 2);
  return move(f, 'EXECUTING', 3).rev;
}

function shadowLog(f) {
  return git(f.runtime, 'log', '--format=%s').split('\n');
}

/** Where a task is filed by default: the repository's folder name and the digest of its git directory. */
function stateRel(f) {
  const digest = crypto.createHash('sha256').update(fs.realpathSync(path.join(f.repo, '.git'))).digest('hex');
  return `state/widgets@${digest}/${slugify(f.branch)}.md`;
}

function stateFile(f) {
  return path.join(f.runtime, stateRel(f));
}

function writeReceipt(f, base, head, files, overrides = {}) {
  const data = {
    slice: 'S1 exporter',
    base_sha: base,
    head_sha: head,
    files_touched: files,
    verify_cmd: 'node --test',
    verify_exit_code: 0,
    checks_passed: ['mechanical', 'behavioral'],
    audit_blockers: null,
    audit_majors: null,
    assumptions: [],
    review_hotspot: [`${files[0]}:1`],
    ...overrides,
  };
  const file = path.join(path.dirname(f.repo), `receipt-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
}

// Synthetic independent summaries for fixtures that previously supplied only finding counts.
function auditArgs(file, authors = ['builder 1'], overrides = {}) {
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  const audit = file + '.audit';
  fs.writeFileSync(audit, JSON.stringify({
    schema_version: 1, base_sha: r.base_sha, head_sha: r.head_sha, verified_head: r.head_sha,
    contributors: authors, reviewer: 'reviewer 1', fresh_context: true, cross_family: true,
    verdict: r.audit_blockers ? 'CHANGES_REQUESTED' : 'APPROVE',
    audit_blockers: r.audit_blockers, audit_majors: r.audit_majors, ...overrides,
  }));
  return ['--admit-receipt', file, '--audit', audit, ...authors.flatMap(a => ['--contributor', a])];
}

describe('init', () => {
  test('creates rev 1 in TRIAGE inside a local-only shadow git repository', () => {
    const f = fixture();
    const out = init(f);
    assert.deepEqual(
      { status: out.status, rev: out.rev, phase: out.phase, risk_tier: out.risk_tier, required: out.required_assurance, achieved: out.achieved_assurance, head: out.head_sha, attempts: out.verify_attempts },
      { status: 'OK', rev: 1, phase: 'TRIAGE', risk_tier: 2, required: 'A2', achieved: 'A0', head: f.base, attempts: 0 },
    );
    assert.ok(fs.existsSync(path.join(f.runtime, '.git')), 'runtime is a git repository');
    assert.equal(git(f.runtime, 'remote'), '', 'no remote is configured');
    assert.deepEqual(shadowLog(f), ['state(widgets/main): NONE -> TRIAGE (rev 1, A0)']);
    assert.equal(git(f.runtime, 'status', '--porcelain'), '', 'the shadow repo is clean after the commit');

    const state = parseState(fs.readFileSync(stateFile(f), 'utf8'));
    assert.deepEqual(Object.keys(state.meta), ['schema_version', 'rev', 'repo', 'branch', 'profile', 'playbook', 'risk_tier', 'required_assurance', 'achieved_assurance', 'phase', 'base_sha', 'head_sha', 'verify_attempts', 'updated_at', 'degraded_single_harness', 'degraded_reason', 'historical_assurance', 'overridden', 'contributors', 'audit', 'gap']);
    assert.equal(state.meta.schema_version, 2);
    assert.equal(state.meta.base_sha, f.base);
    assert.match(state.meta.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    assert.equal(state.goal, 'Add the widget exporter');
    const body = fs.readFileSync(stateFile(f), 'utf8');
    for (const heading of ['## Active Goal', '## Admitted Receipts', '## Next Step', '## Open Blockers']) assert.ok(body.includes(heading), heading);
  });

  /** Run through a shell that sets `umask` first. */
  function runWithUmask(umask, f, args, env = ENV) {
    return spawnSync('bash', ['-c', `umask ${umask} && exec "$@"`, 'bash', process.execPath, SCRIPT, args[0], '--repo', f.repo, '--runtime-dir', f.runtime, ...args.slice(1)], { encoding: 'utf8', env });
  }
  /** Everything below and including `dir` that group or others can use in any way. */
  function openPaths(dir) {
    const all = [dir, ...fs.readdirSync(dir, { recursive: true }).map((name) => path.join(dir, name))];
    return all.filter((file) => (fs.lstatSync(file).mode & 0o077) !== 0);
  }
  const TASK = ['init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'private goal'];
  const POSIX_ONLY = { skip: process.platform === 'win32' && 'no POSIX modes' };

  test('the runtime it creates is closed to group and others whatever the umask is', POSIX_ONLY, () => {
    for (const umask of ['022', '000', '077', '0777']) {
      const f = fixture();
      f.runtime = path.join(path.dirname(f.repo), 'deep', 'runtime');
      // A machine-wide setting that asks git to share its repositories does not reach this one.
      const env = { ...ENV, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.sharedRepository', GIT_CONFIG_VALUE_0: 'world' };
      for (const args of [TASK, ['transition', '--expected-rev', '1', '--blocker', 'private blocker'], ['show'], ['transition', '--expected-rev', '2', '--to', 'RESEARCHING']]) {
        const res = runWithUmask(umask, f, args, env);
        assert.deepEqual([res.status, res.stderr], [0, ''], `umask ${umask}: ${args[0]}`);
      }
      assert.deepEqual(openPaths(path.dirname(f.runtime)), [], `umask ${umask}`);
      const mode = (file) => fs.statSync(path.join(f.runtime, file)).mode & 0o777;
      assert.deepEqual(['', '.git', '.git/objects', 'state', path.dirname(stateRel(f))].map(mode), Array(5).fill(0o700));
      assert.deepEqual([stateRel(f), '.git/config', '.git/index', '.git/HEAD'].map(mode), Array(4).fill(0o600));
    }
  });

  test('a runtime created through the exported function is private too, and the umask of the caller stays', POSIX_ONLY, () => {
    const before = process.umask();
    try {
      for (const umask of [0o000, 0o022]) {
        process.umask(umask);
        const f = fixture();
        const runtime = path.join(path.dirname(f.repo), 'deep', 'runtime');
        ensureRuntime(runtime);
        assert.equal(process.umask(), umask, 'after success');
        assert.deepEqual(openPaths(path.dirname(runtime)), [], umask.toString(8));

        // An open directory that is already there keeps its mode; the repository put into it is private.
        const existing = path.join(path.dirname(f.repo), 'existing');
        fs.mkdirSync(existing);
        fs.chmodSync(existing, 0o755);
        ensureRuntime(existing);
        assert.deepEqual(openPaths(existing), [existing]);
        ensureRuntime(existing);

        // A failure puts the umask back as well, wherever it happens.
        const file = path.join(path.dirname(f.repo), 'file');
        fs.writeFileSync(file, '');
        assert.throws(() => ensureRuntime(path.join(file, 'runtime')));
        const saved = process.env.PATH;
        process.env.PATH = '';
        try {
          assert.throws(() => ensureRuntime(path.join(path.dirname(f.repo), 'no-git')), (err) => err.code === 'RUNTIME_INIT_FAILED');
        } finally {
          process.env.PATH = saved;
        }
        assert.equal(process.umask(), umask, 'after a failure');

        // main() is exported as well.
        const print = console.error;
        console.error = () => {};
        try {
          assert.deepEqual([main(['show', '--repo', f.repo, '--runtime-dir', runtime]), main(['show', '--bad'])], [1, 1]);
        } finally {
          console.error = print;
        }
        assert.equal(process.umask(), umask, 'after a command');
      }
    } finally {
      process.umask(before);
    }
  });

  test('a runtime directory that already exists keeps its mode and is reported, and only new parts are closed', POSIX_ONLY, () => {
    const f = fixture();
    fs.mkdirSync(f.runtime);
    fs.chmodSync(f.runtime, 0o755);
    fs.writeFileSync(path.join(f.runtime, 'telemetry.jsonl'), '');
    fs.chmodSync(path.join(f.runtime, 'telemetry.jsonl'), 0o644);
    const said = /^rc-state: note: the runtime directory .*runtime is open to other users of this machine \(mode 0755\).*chmod 700 -- '.*runtime'\n$/;
    const created = runWithUmask('022', f, TASK);
    assert.equal(created.status, 0, created.stderr);
    assert.match(created.stderr, said);
    const shown = run(f, 'show', '--json');
    assert.match(shown.stderr, said);
    assert.equal(shown.json.goal, 'private goal', 'stdout stays plain JSON');
    assert.equal(fs.statSync(f.runtime).mode & 0o777, 0o755);
    assert.deepEqual(openPaths(f.runtime), [f.runtime, path.join(f.runtime, 'telemetry.jsonl')]);
    fs.chmodSync(f.runtime, 0o700);
    assert.equal(run(f, 'show').stderr, '');
  });

  test('never writes into the target repository or the real home', () => {
    const f = fixture();
    init(f);
    assert.equal(git(f.repo, 'status', '--porcelain'), '', 'target repo stays clean');
    assert.deepEqual(fs.readdirSync(FAKE_HOME), [], 'nothing was written under HOME');
  });

  test('defaults --runtime-dir to ~/.rcstack/runtime under HOME', () => {
    const f = fixture();
    const home = path.join(path.dirname(f.repo), 'home');
    fs.mkdirSync(home);
    const res = spawnSync(process.execPath, [SCRIPT, 'init', '--repo', f.repo, '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'g'], { encoding: 'utf8', env: { ...ENV, HOME: home } });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(stateFile({ ...f, runtime: path.join(home, '.rcstack', 'runtime') })));
  });

  test('refuses a second init, bad arguments, and a playbook from another profile', () => {
    const f = fixture();
    init(f);
    assert.match(run(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'again').stderr, /STATE_EXISTS/);
    const g = fixture();
    assert.match(run(g, 'init', '--profile', 'rcstack-study', '--playbook', 'feature-build', '--tier', '2', '--goal', 'x').stderr, /belongs to rcstack-engineering/);
    assert.match(run(g, 'init', '--profile', 'rcstack-engineering', '--playbook', 'nope', '--tier', '2', '--goal', 'x').stderr, /unknown playbook/);
    assert.match(run(g, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '9', '--goal', 'x').stderr, /--tier must be an integer in 0\.\.3/);
    assert.match(run(g, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2').stderr, /init needs --goal/);
    assert.match(run(g, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'x', '--to', 'SHIPPED').stderr, /unknown flag "--to" for init/);
    assert.equal(fs.existsSync(g.runtime), false, 'a rejected init creates nothing');
  });

  test('rejects Tier 0 playbooks (project-planning and tldr-brief) at any tier before creating task state', () => {
    const f = fixture();
    for (const [profile, playbook] of [['rcstack-engineering', 'project-planning'], ['rcstack-study', 'tldr-brief']]) {
      for (const tier of ['0', '1', '2', '3']) {
        const result = run(f, 'init', '--profile', profile, '--playbook', playbook, '--tier', tier, '--goal', 'x');
        assert.equal(result.status, 1);
        assert.match(result.stderr, new RegExp(`${playbook} runs without task state`));
      }
    }
    assert.equal(fs.existsSync(f.runtime), false);
  });

  test('cannot lower an assurance floor or run a playbook below its tier', () => {
    const f = fixture();
    const attempt = (...args) => run(f, 'init', '--goal', 'g', ...args);
    const lowered = attempt('--profile', 'rcstack-engineering', '--playbook', 'security-critical', '--tier', '3', '--required-assurance', 'A0');
    assert.equal(lowered.status, 1);
    assert.match(lowered.stderr, /--required-assurance A0 is below the floor A3 for security-critical at Tier 3; a floor can be raised, never lowered/);
    assert.match(attempt('--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--required-assurance', 'A1').stderr, /below the floor A2/);
    assert.match(attempt('--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '3', '--required-assurance', 'A2').stderr, /below the floor A3/);
    assert.match(attempt('--profile', 'rcstack-engineering', '--playbook', 'security-critical', '--tier', '0').stderr, /security-critical runs at Tier 3 or above; it cannot start at Tier 0/);
    assert.match(attempt('--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '1').stderr, /runs at Tier 2 or above/);
    assert.equal(fs.existsSync(f.runtime), false, 'a rejected init creates nothing');
  });

  test('takes the floor from the playbook, raises it on a higher tier, and honours an explicit floor', () => {
    const socratic = fixture();
    assert.equal(ok(socratic, 'init', '--profile', 'rcstack-study', '--playbook', 'socratic-session', '--tier', '1', '--goal', 'g').required_assurance, 'A0');
    const escalated = fixture();
    assert.equal(ok(escalated, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '3', '--goal', 'g').required_assurance, 'A3');
    const explicit = fixture();
    assert.equal(init(explicit, '--required-assurance', 'A3').required_assurance, 'A3');
  });

  test('slugs a branch with slashes into one safe file name and keeps the exact branch inside', () => {
    const f = fixture('feature/export-v2');
    init(f);
    const digest = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 8);
    assert.equal(stateRelPath('widgets', 'feature/export-v2'), `state/widgets/feature-export-v2-${digest('feature/export-v2')}.md`);
    const state = parseState(fs.readFileSync(stateFile(f), 'utf8'));
    assert.equal(state.meta.branch, 'feature/export-v2');
    assert.equal(slugify('feature-x'), 'feature-x', 'a safe name is kept as it is');
    assert.notEqual(slugify('feature/x'), slugify('feature-x'), 'names that differ never share a state file');
    assert.notEqual(slugify('feature/x'), slugify('feature x'));
    assert.match(slugify('../../etc/passwd'), /^etc-passwd-[0-9a-f]{8}$/, 'no path traversal');
    assert.match(slugify('..'), /^x-[0-9a-f]{8}$/);
    assert.deepEqual(shadowLog(f), ['state(widgets/feature/export-v2): NONE -> TRIAGE (rev 1, A0)']);
  });

  test('--repo-name files the task under the slug of that name, and the same name finds it again', () => {
    const f = fixture();
    const name = 'Team Widgets';
    init(f, '--repo-name', name);
    assert.deepEqual(fs.readdirSync(path.join(f.runtime, 'state')), [slugify(name)], 'nothing is filed under the folder name');
    const file = path.join(f.runtime, stateRelPath(name, f.branch));
    assert.equal(parseState(fs.readFileSync(file, 'utf8')).meta.repo, name);
    assert.equal(ok(f, 'show', '--json', '--repo-name', name).rev, 1);
    assert.equal(move(f, 'RESEARCHING', 1, '--repo-name', name).rev, 2);
    assert.equal(parseState(fs.readFileSync(file, 'utf8')).meta.rev, 2);
  });

  const START = ['--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal'];
  /** `rcstack gate` in state mode, which finds the task through this script. */
  function gateOf(f) {
    const res = spawnSync(process.execPath, [CLI_SCRIPT, 'gate', '--repo', f.repo, '--runtime-dir', f.runtime, '--json'], { encoding: 'utf8', env: ENV });
    assert.ok(res.stdout, res.stderr);
    return JSON.parse(res.stdout);
  }
  /** The committed record of a task, straight from the shadow history. */
  const record = (f) => git(f.runtime, 'show', `HEAD:${stateRel(f)}`);

  test('two repositories with one folder name, branch and history never share a task', () => {
    const f = fixture();
    const g = { ...f, repo: path.join(path.dirname(f.repo), 'copy', 'widgets') };
    fs.cpSync(f.repo, g.repo, { recursive: true });
    assert.equal(git(g.repo, 'rev-parse', 'HEAD'), f.base, 'identical commits');
    ok(f, 'init', ...START, 'first');
    ok(f, 'transition', '--expected-rev', '1', '--blocker', 'open in the first');
    assert.match(run(g, 'show').stderr, /NO_STATE/, 'the second repository does not see the first task');
    const first = record(f);
    assert.equal(ok(g, 'reconcile').state, null);
    assert.equal(gateOf(g).status, 'PASS');
    assert.match(run(g, 'transition', '--expected-rev', '2', '--resolve-blockers').stderr, /NO_STATE/);
    assert.match(run(g, 'close', '--expected-rev', '2', '--abandon').stderr, /NO_STATE/);
    ok(g, 'init', ...START, 'second');
    assert.equal(record(f), first);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8').trimEnd(), first);
    assert.deepEqual([ok(f, 'show', '--json').goal, ok(g, 'show', '--json').goal], ['first', 'second']);

    const second = record(g);
    ok(f, 'close', '--expected-rev', '2', '--abandon');
    assert.equal(record(g), second, 'closing the first leaves the second');
    ok(f, 'init', ...START, 'third');
    const third = record(f);
    ok(g, 'close', '--expected-rev', '1', '--abandon');
    assert.equal(record(f), third, 'closing the second leaves the first');
    assert.ok(!git(f.runtime, 'log', '-p', '--all').includes(path.dirname(f.repo)), 'no filesystem location is recorded');
    assert.equal(git(f.runtime, 'status', '--porcelain'), '');
  });

  test('linked worktrees, subdirectories and aliases of one repository share its tasks', () => {
    const f = fixture();
    init(f);
    const near = (name) => path.join(path.dirname(f.repo), name);
    fs.mkdirSync(path.join(f.repo, 'sub'));
    git(f.repo, 'worktree', 'add', '-q', '-b', 'side', near('side tree'));
    fs.symlinkSync(f.repo, near('alias'));
    fs.symlinkSync(path.join(f.repo, 'sub'), near('alias-sub'));
    const expected = ok(f, 'show', '--json');
    for (const repo of [near('side tree'), path.join(f.repo, 'sub'), near('alias'), near('alias-sub')]) {
      assert.deepEqual(ok({ ...f, repo }, 'show', '--json', '--branch', 'main'), expected, repo);
    }
    init({ ...f, repo: near('side tree') });
    assert.equal(ok(f, 'show', '--json', '--branch', 'side').rev, 1);
    assert.equal(fs.readdirSync(path.join(f.runtime, 'state')).length, 1, 'one namespace');

    // Worktrees of bare repositories, whose names differ only in trailing whitespace.
    for (const [i, bare] of ['store.git', 'store.git '].entries()) {
      git(near(''), 'clone', '-q', '--bare', f.repo, bare);
      git(near(bare), 'worktree', 'add', '-q', near(`bare-main-${i}`), 'main');
      git(near(bare), 'worktree', 'add', '-q', '-b', 'other', near(`bare-other-${i}`));
      assert.match(run({ ...f, repo: near(`bare-main-${i}`) }, 'show').stderr, /NO_STATE/, bare);
      ok({ ...f, repo: near(`bare-main-${i}`) }, 'init', ...START, `bare ${i}`);
      assert.equal(ok({ ...f, repo: near(`bare-other-${i}`) }, 'show', '--json', '--branch', 'main').goal, `bare ${i}`);
    }
  });

  test('init starts a task only on the checked-out branch, so it never records the commits of another', () => {
    const f = fixture();
    git(f.repo, 'checkout', '-q', '--orphan', 'other');
    const other = commitFile(f.repo, 'other.txt', 'unrelated\n', 'unrelated root');
    git(f.repo, 'checkout', '-q', 'main');
    const refused = (code, ...args) => {
      const res = run(f, 'init', ...START, 'g', ...args);
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, new RegExp(`^rc-state: ${code}: .*check out (that|the) branch first`), args.join(' '));
      assert.equal(fs.existsSync(f.runtime), false, 'a rejected init creates nothing');
    };
    for (const branch of ['other', 'missing', 'refs/heads/main', 'heads/main']) refused('BRANCH_MISMATCH', '--branch', branch);
    refused('BRANCH_MISMATCH', '--branch', 'other', '--base-sha', other);
    git(f.repo, 'checkout', '-q', '--detach');
    refused('DETACHED_HEAD');
    refused('DETACHED_HEAD', '--branch', 'main');
    refused('DETACHED_HEAD', '--branch', 'other');
    git(f.repo, 'update-ref', 'refs/elsewhere/main', 'HEAD');
    fs.writeFileSync(path.join(f.repo, '.git', 'HEAD'), 'ref: refs/elsewhere/main\n');
    refused('DETACHED_HEAD', '--branch', 'main');

    // Doing what the message says works, and so does naming the branch that is checked out.
    git(f.repo, 'checkout', '-q', 'main');
    assert.equal(init(f, '--branch', 'main').head_sha, f.base);
    git(f.repo, 'checkout', '-q', 'other');
    const own = init(f, '--branch=other');
    assert.deepEqual([own.head_sha, own.rev], [other, 1]);
    assert.equal(move(f, 'RESEARCHING', 1, '--branch', 'other').rev, 2);
  });

  test('a task of a branch that is not checked out can still be read and closed by name', () => {
    const f = fixture();
    init(f);
    for (const leave of [['checkout', '-q', '--detach'], ['checkout', '-q', '-b', 'side']]) {
      git(f.repo, ...leave);
      assert.equal(ok(f, 'show', '--json', '--branch', 'main').rev, 1);
      const seen = run(f, 'reconcile', '--branch', 'main');
      assert.deepEqual([seen.status, seen.json.drift.map((d) => d.code)], [2, ['BRANCH_MISMATCH']]);
      assert.match(run(f, 'transition', '--branch', 'main', '--expected-rev', '1', '--next', 'x').stderr, /BRANCH_MISMATCH/);
    }
    git(f.repo, 'checkout', '-q', '--detach');
    assert.match(run(f, 'show').stderr, /DETACHED_HEAD: .*read or close .* --branch <name>/);
    assert.equal(ok(f, 'close', '--expected-rev', '1', '--abandon', '--branch', 'main').phase, 'ABANDONED');
  });

  test('init checks the branch again under the lock', () => {
    const f = fixture();
    git(f.repo, 'branch', 'side');
    // Preloaded into init: the repository leaves the branch after the first look and before the lock.
    const preload = path.join(path.dirname(f.repo), 'leave.cjs');
    fs.writeFileSync(preload, `
      const child = require('node:child_process');
      const real = child.spawnSync;
      child.spawnSync = (command, args, options) => {
        if (args.includes('remote')) real('git', ['-C', process.env.LEAVE, ...JSON.parse(process.env.HOW)], options);
        return real(command, args, options);
      };
      require('node:module').syncBuiltinESMExports();
    `);
    for (const [how, code] of [[['checkout', '-q', 'side'], 'BRANCH_MISMATCH'], [['checkout', '-q', '--detach'], 'DETACHED_HEAD']]) {
      git(f.repo, 'checkout', '-q', 'main');
      const res = spawnSync(process.execPath, [SCRIPT, 'init', '--repo', f.repo, '--runtime-dir', f.runtime, ...START, 'g', '--branch', 'main'],
        { encoding: 'utf8', env: { ...ENV, NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, LEAVE: f.repo, HOW: JSON.stringify(how) } });
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, new RegExp(`^rc-state: ${code}: `));
      assert.equal(fs.existsSync(path.join(f.runtime, 'state')), false, 'no task was created');
    }
    git(f.repo, 'checkout', '-q', 'main');
    assert.equal(init(f, '--branch', 'main').rev, 1);
  });

  test('whitespace at either end of a repository or runtime name selects that directory, never its neighbor', () => {
    const f = fixture();
    const near = (name) => path.join(path.dirname(f.repo), name);
    const heads = new Map();
    for (const name of ['app', 'app ', ' app', 'app  ']) {
      fs.mkdirSync(path.join(near(name), 'sub'), { recursive: true });
      git(near(name), 'init', '-q', '-b', 'main');
      heads.set(name, commitFile(near(name), 'sub/file', name, name));
      git(near(name), 'worktree', 'add', '-q', '-b', 'side', near(`tree of ${name}`));
    }
    // Only one of the neighbors is dirty.
    fs.writeFileSync(path.join(near('app'), 'scratch.txt'), 'x');
    for (const runtime of ['rt', 'rt ', ' rt']) {
      for (const [name, head] of heads) {
        const at = { ...f, repo: near(name), runtime: near(runtime) };
        const label = JSON.stringify([name, runtime]);
        const created = init({ ...at, repo: path.join(at.repo, 'sub') });
        assert.deepEqual([created.repo.trim(), created.head_sha], ['app', head], label);
        const seen = run(at, 'reconcile');
        assert.deepEqual([seen.json?.git.head_sha, seen.json?.git.dirty_paths], [head, name === 'app' ? 1 : 0], `${label} ${seen.stderr}`);
        assert.equal(init({ ...at, repo: near(`tree of ${name}`) }).head_sha, head, label);
        assert.equal(ok(at, 'transition', '--expected-rev', '1', '--next', name).rev, 2, label);
      }
      assert.equal(fs.readdirSync(path.join(near(runtime), 'state')).length, heads.size, 'one namespace for each repository');
      assert.equal(shadowLog({ runtime: near(runtime) }).length, 3 * heads.size, 'every task went to the runtime that was named');
    }
    assert.match(run({ ...f, repo: near('app   ') }, 'show').stderr, /NOT_A_REPO/, 'a missing name does not fall back');
  });

  test('a path with a control character or without a UTF-8 name is refused before git or the runtime is used', () => {
    const f = fixture();
    const near = (name) => path.join(path.dirname(f.repo), name);
    const refused = (at, command = 'init') => {
      const res = run(at, command, ...(command === 'init' ? [...START, 'g'] : []));
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, /^rc-state: UNSUPPORTED_PATH: the [a-z ]+ contains a control character or is not valid UTF-8; /);
    };
    for (const name of ['tab\tbed', 'line\n', 'line\nrc-state: OK', '\u007f']) {
      fs.mkdirSync(near(name));
      fs.cpSync(f.repo, path.join(near(name), 'widgets'), { recursive: true });
      for (const command of ['init', 'show', 'reconcile']) refused({ ...f, repo: path.join(near(name), 'widgets') }, command);
      refused({ ...f, runtime: path.join(near(name), 'runtime') });
      assert.deepEqual(fs.readdirSync(near(name)), ['widgets']);
    }
    // Reached through a link with a plain name, the repository is still the one git names.
    fs.symlinkSync(path.join(near('tab\tbed'), 'widgets'), near('plain'));
    refused({ ...f, repo: near('plain') });
    const shown = spawnSync(process.execPath, [CLI_SCRIPT, 'gate', '--repo', path.join(near('line\nrc-state: OK'), 'widgets'), '--runtime-dir', f.runtime], { encoding: 'utf8', env: ENV });
    assert.equal(shown.status, 1);
    assert.match(shown.stderr, /^rcstack: error: [^\n]*UNSUPPORTED_PATH[^\n]*line\\u000arc-state: OK[^\n]*\n$/, 'the gate prints the path escaped on one line');
    assert.equal(fs.existsSync(f.runtime), false);

    // Not every file system stores such a name.
    const bytes = Buffer.concat([Buffer.from(near('n')), Buffer.from([0xff])]);
    try {
      fs.mkdirSync(bytes);
    } catch {
      return;
    }
    // The name as it decodes belongs to a neighbor, where a relative runtime path would lead.
    fs.cpSync(f.repo, near('n\ufffd'), { recursive: true });
    for (const args of [['--repo', f.repo, '--runtime-dir', 'runtime'], ['--runtime-dir', f.runtime]]) {
      const script = 'cd "$1"/n$\'\\xff\' && shift && exec "$@"';
      const res = spawnSync('bash', ['-c', script, 'bash', near(''), process.execPath, SCRIPT, 'init', ...args, ...START, 'g'], { encoding: 'utf8', env: ENV });
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, /^rc-state: UNSUPPORTED_PATH: /);
    }
    assert.deepEqual(fs.readdirSync(near('n\ufffd')).sort(), ['.git', 'README.md']);
    assert.equal(fs.existsSync(f.runtime), false);
    assert.equal(init({ ...f, runtime: near('plain r\u00fcntime') }).rev, 1, 'other characters are fine');
  });

  test('a runtime that resolves to an unsupported path is refused before anything is created in it', () => {
    const f = fixture();
    const near = (name) => path.join(path.dirname(f.repo), name);
    const targets = [near('bad\tdir')];
    fs.mkdirSync(targets[0]);
    fs.symlinkSync(targets[0], near('link-0'));
    // Not every file system stores a name that is not UTF-8. A neighbor has the name as it decodes.
    const bytes = Buffer.concat([Buffer.from(near('n')), Buffer.from([0xff])]);
    try {
      fs.mkdirSync(bytes);
      fs.symlinkSync(bytes, near('link-1'));
      fs.mkdirSync(near('n\ufffd'));
      targets.push(bytes, near('n\ufffd'));
      fs.symlinkSync(near('link-1'), near('link-2'));
    } catch {
      // only the control character is checked
    }
    const empty = () => { for (const dir of targets) assert.deepEqual(fs.readdirSync(dir), [], String(dir)); };
    for (const link of ['link-0', 'link-1', 'link-2'].filter((name) => fs.lstatSync(near(name), { throwIfNoEntry: false }))) {
      for (const runtime of [near(link), path.join(near(link), 'new', 'runtime')]) {
        for (const command of [['init', ...START, 'g'], ['show'], ['reconcile'], ['transition', '--expected-rev', '1', '--next', 'x'], ['close', '--expected-rev', '1', '--abandon']]) {
          const res = run({ ...f, runtime }, ...command);
          assert.equal(res.status, 1, `${runtime}: ${command[0]}`);
          assert.match(res.stderr, /^rc-state: UNSUPPORTED_PATH: the runtime directory contains /, `${runtime}: ${command[0]}`);
        }
        assert.throws(() => ensureRuntime(runtime), (err) => err instanceof StateError && err.code === 'UNSUPPORTED_PATH', runtime);
        empty();
      }
    }
    assert.throws(() => ensureRuntime(near('direct\tbad')), (err) => err.code === 'UNSUPPORTED_PATH');
    assert.equal(fs.existsSync(near('direct\tbad')), false);
    // A link to a supported name, and new directories below it, stay usable.
    fs.mkdirSync(near('good r\u00fcntime'));
    fs.symlinkSync(near('good r\u00fcntime'), near('link-good'));
    for (const runtime of [near('link-good'), path.join(near('link-good'), 'new', 'runtime')]) assert.equal(init({ ...f, runtime }).rev, 1);
  });

  test('a runtime path is judged as supplied, before a later ".." cancels an unsupported component', () => {
    const f = fixture();
    const near = (name) => path.join(path.dirname(f.repo), name);
    const refused = (res, label) => {
      assert.equal(res.status, 1, `${label}: ${res.stdout}`);
      assert.match(res.stderr, /^rc-state: UNSUPPORTED_PATH: the runtime directory contains /, label);
    };
    fs.mkdirSync(near('far/deep'), { recursive: true });
    fs.symlinkSync(near('far/deep'), near('bad\tlink'));
    const listed = () => [fs.readdirSync(near('')).sort(), fs.readdirSync(near('far')).sort()];
    const before = listed();
    for (const runtime of [`${near('bad\tlink')}/../clean`, `${near('x')}/bad\n/../../clean`, `${path.relative(process.cwd(), near('bad\tlink'))}/../clean`]) {
      for (const command of [['init', ...START, 'g'], ['show'], ['reconcile'], ['transition', '--expected-rev', '1', '--next', 'x'], ['close', '--expected-rev', '1', '--abandon']]) {
        refused(run({ ...f, runtime }, ...command), `${JSON.stringify(runtime)}: ${command[0]}`);
      }
      assert.throws(() => ensureRuntime(runtime), (err) => err instanceof StateError && err.code === 'UNSUPPORTED_PATH');
      assert.deepEqual(listed(), before, 'nothing is created');
    }
    // A byte that is not UTF-8 need not exist to be refused.
    const script = 'runtime="$1"/n$\'\\xff\'/../clean && shift && exec "$@" --runtime-dir "$runtime"';
    refused(spawnSync('bash', ['-c', script, 'bash', near(''), process.execPath, SCRIPT, 'init', '--repo', f.repo, ...START, 'g'], { encoding: 'utf8', env: ENV }), 'not UTF-8');
    assert.deepEqual(listed(), before);

    // With ordinary names both entry points still collapse the path alike and find one runtime.
    fs.mkdirSync(near('inner'));
    const runtime = `${near('inner')}/../clean`;
    ensureRuntime(runtime);
    assert.equal(init({ ...f, runtime }).rev, 1);
    assert.equal(ok({ ...f, runtime: near('clean') }, 'show', '--json').rev, 1);
    assert.equal(fs.existsSync(near('far/clean')), false);
  });

  test('a runtime path that could mean two directories is refused by every command, as the gate and the logger refuse it', () => {
    const f = fixture();
    const near = (name) => path.join(path.dirname(f.repo), name);
    fs.mkdirSync(near('far/deep'), { recursive: true });
    fs.mkdirSync(near('inner'));
    fs.symlinkSync(near('far/deep'), near('link'));
    fs.symlinkSync(near('inner'), near('same'));
    // Two runtimes: one where the text leads, one where the file system does.
    for (const runtime of [near('rt'), near('far/rt')]) init({ ...f, runtime });
    const heads = () => [near('rt'), near('far/rt')].map((runtime) => git(runtime, 'rev-parse', 'HEAD'));
    const before = heads();
    const at = (cwd, script, args, env = {}) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', env: { ...ENV, ...env } });
    const logger = path.join(path.dirname(SCRIPT), 'rc-log.mjs');
    const event = JSON.stringify({ schema_version: 1, ts: '2026-02-28T00:00:00Z', repo: 's', branch: 't', profile: 'rcstack-engineering', playbook: 'feature-build', risk_tier: 2,
      required_assurance: 'A2', achieved_assurance: 'A2', builders: ['Writer 1'], reviewers: ['Reader 2'], degraded_single_harness: false, verify_attempts: 1,
      audit_accepted: {}, audit_dismissed: {}, overridden: false, escalated_from_tier: null });
    const everyTool = (runtime) => [
      ...[['show'], ['reconcile'], ['init', ...START, 'g'], ['transition', '--expected-rev', '1', '--next', 'x'], ['close', '--expected-rev', '1', '--abandon']]
        .map(([command, ...args]) => at(near(''), SCRIPT, [command, '--repo', f.repo, '--runtime-dir', runtime, ...args])),
      at(near(''), CLI_SCRIPT, ['gate', '--repo', f.repo, '--runtime-dir', runtime]),
      at(near(''), CLI_SCRIPT, ['stats', '--runtime-dir', runtime]),
      at(near(''), logger, ['--dry-run', '--runtime-dir', runtime, '--json', event]),
    ];
    for (const runtime of [`${near('link')}/../rt`, 'link/../rt', `${near('missing')}/../rt`, `${near('link')}/../new`]) {
      for (const res of everyTool(runtime)) {
        assert.equal(res.status, 1, `${runtime}: ${res.stdout}`);
        assert.ok((res.stderr + res.stdout).includes(`is ambiguous: ${runtime} does not reliably resolve to `), res.stderr + res.stdout);
      }
      assert.match(at(near(''), SCRIPT, ['show', '--repo', f.repo, '--runtime-dir', runtime]).stderr, /^rc-state: AMBIGUOUS_PATH: the runtime directory is ambiguous: /);
      if (path.isAbsolute(runtime)) assert.throws(() => ensureRuntime(runtime), (err) => err instanceof StateError && err.code === 'AMBIGUOUS_PATH');
    }
    // The default location follows the same rule, and is judged before "bad/.." is collapsed.
    fs.mkdirSync(near('home'));
    fs.mkdirSync(near('bad\tdir'));
    const byHome = (HOME) => at(near(''), SCRIPT, ['reconcile', '--repo', f.repo], { HOME }).stderr;
    assert.match(byHome(`${near('link')}/../home`), /AMBIGUOUS_PATH/);
    assert.match(byHome(`${near('bad\tdir')}/../home`), /UNSUPPORTED_PATH/);
    assert.equal(byHome(`${near('inner')}/../home`), '');
    assert.deepEqual(heads(), before);
    assert.equal(fs.existsSync(near('new')) || fs.existsSync(near('far/new')), false);
    fs.symlinkSync(near('rt'), near('direct'));
    // A parent step that both readings agree on, and a link used directly, stay usable.
    for (const runtime of [`${near('inner')}/../rt`, `${near('same')}/../rt`, 'inner/../rt', './rt/', near('direct')]) {
      assert.equal(at(near(''), SCRIPT, ['show', '--repo', f.repo, '--runtime-dir', runtime]).status, 0, runtime);
    }
  });

  test('--repo selects the checkout git opens, not a sibling its collapsed path names', () => {
    const f = fixture();
    const near = (name) => path.join(path.dirname(f.repo), name);
    // near/link/../widgets: the file system opens far/widgets, the collapsed text names f.repo.
    fs.mkdirSync(near('far/deep'), { recursive: true });
    fs.symlinkSync(near('far/deep'), near('link'));
    git(near(''), 'clone', '-q', '--no-hardlinks', f.repo, near('far/widgets'));
    const head = commitFile(near('far/widgets'), 'sub/x', 'x\n', 'only here');
    fs.writeFileSync(path.join(near('far/widgets'), 'scratch.txt'), 'uncommitted\n');
    const supplied = `${near('link')}/../widgets`;
    for (const [i, repo] of [supplied, `${path.relative(process.cwd(), near('link'))}/../widgets`, `${supplied}/sub`, `${supplied}/sub/..`].entries()) {
      const at = { ...f, repo, runtime: near(`runtime-${i}`) };
      assert.equal(init(at).head_sha, head, repo);
      const seen = run(at, 'reconcile').json;
      assert.deepEqual([seen.git.head_sha, seen.git.dirty_paths], [head, 1], repo);
      assert.equal(ok({ ...at, repo: near('far/widgets') }, 'show', '--json').rev, 1, 'the plain name finds the same task');
      assert.match(run({ ...at, repo: f.repo }, 'show').stderr, /NO_STATE/, 'the sibling has none');
    }
    // Ordinary spellings, an empty one included, still select the same repository.
    init(f);
    fs.mkdirSync(path.join(f.repo, 'sub'));
    for (const repo of ['', '.', './', 'sub/..', '../widgets', `${f.repo}/`, `${f.repo}/sub/../sub`]) {
      const res = spawnSync(process.execPath, [SCRIPT, 'show', `--repo=${repo}`, '--runtime-dir', f.runtime, '--json'], { cwd: f.repo, encoding: 'utf8', env: ENV });
      assert.equal(res.status, 0, `${repo}: ${res.stderr}`);
      assert.equal(JSON.parse(res.stdout).head_sha, f.base, repo);
    }
    assert.match(run({ ...f, repo: `${near('missing')}/../widgets` }, 'show').stderr, /NOT_A_REPO/);
  });

  test('--repo is refused for an unsupported component even when a later ".." cancels it', () => {
    const f = fixture();
    const near = (name) => path.join(path.dirname(f.repo), name);
    const refused = (res) => {
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, /^rc-state: UNSUPPORTED_PATH: the repository path contains /);
      assert.equal(fs.existsSync(f.runtime), false);
    };
    for (const side of ['a', 'b']) {
      fs.mkdirSync(near(`far-${side}/deep`), { recursive: true });
      git(near(''), 'clone', '-q', '--no-hardlinks', f.repo, near(`far-${side}/widgets`));
    }
    fs.symlinkSync(near('far-a/deep'), near('bad\tlink'));
    for (const command of [['init', ...START, 'g'], ['show'], ['reconcile']]) {
      refused(run({ ...f, repo: `${near('bad\tlink')}/../widgets` }, ...command));
      refused(run({ ...f, repo: `${near('bad\tlink')}/../../widgets/../widgets` }, ...command));
    }
    // Not every file system stores a name that is not UTF-8. The name as it decodes leads elsewhere.
    try {
      fs.symlinkSync(near('far-a/deep'), Buffer.concat([Buffer.from(near('n')), Buffer.from([0xff])]));
      fs.symlinkSync(near('far-b/deep'), near('n\ufffd'));
    } catch {
      return;
    }
    for (const prefix of ['"$1"/', '']) {
      const script = `cd "$1" && repo=${prefix}n$'\\xff'/../widgets && shift && exec "$@" --repo "$repo"`;
      refused(spawnSync('bash', ['-c', script, 'bash', near(''), process.execPath, SCRIPT, 'init', '--runtime-dir', f.runtime, ...START, 'g'], { encoding: 'utf8', env: ENV }));
    }
    // A cancelled component with an ordinary name is still opened the way git opens it.
    fs.symlinkSync(near('far-a/deep'), near('l\u00efnk'));
    assert.equal(init({ ...f, repo: `${near('l\u00efnk')}/../widgets` }).rev, 1);
    assert.equal(ok({ ...f, repo: near('far-a/widgets') }, 'show', '--json').rev, 1);
  });

  test('--base-sha takes a commit ID or a unique prefix of one, never a branch or tag that looks like it', () => {
    const f = fixture();
    const head = commitFile(f.repo, 'a.txt', 'a\n', 'second');
    const attempt = (sha) => run(f, 'init', ...START, 'g', '--base-sha', sha);
    const refused = (sha, code) => {
      const res = attempt(sha);
      assert.equal(res.status, 1, res.stdout);
      assert.ok(res.stderr.startsWith(`rc-state: ${code}: --base-sha ${sha} `), res.stderr);
      assert.equal(fs.existsSync(f.runtime), false, 'a rejected init creates nothing');
    };
    const accepted = (sha) => {
      const res = attempt(sha);
      assert.equal(res.status, 0, res.stderr);
      assert.equal(ok(f, 'show', '--json').base_sha, f.base, sha);
      fs.rmSync(f.runtime, { recursive: true });
    };
    const ids = git(f.repo, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)').split('\n');
    for (const name of ['deadbeef', 'abcdef0123', 'c'.repeat(64)]) {
      assert.equal(ids.some((id) => id.startsWith(name)), false);
      for (const kind of ['heads', 'tags']) {
        git(f.repo, 'update-ref', `refs/${kind}/${name}`, f.base);
        refused(name, 'UNKNOWN_COMMIT');
        git(f.repo, 'update-ref', '-d', `refs/${kind}/${name}`);
      }
    }
    git(f.repo, 'tag', '-a', 'v1', '-m', 'release', f.base);
    for (const rev of ['refs/tags/v1', `${f.base}^{tree}`]) refused(git(f.repo, 'rev-parse', rev), 'UNKNOWN_COMMIT');

    const short = f.base.slice(0, 10);
    accepted(f.base);
    accepted(short);
    git(f.repo, 'update-ref', `refs/heads/${short}`, f.base);
    accepted(short);
    git(f.repo, 'update-ref', `refs/heads/${short}`, head);
    refused(short, 'AMBIGUOUS_COMMIT');
    accepted(f.base);
  });

  test('a task recorded by name only is neither adopted, hidden nor overwritten', () => {
    const f = fixture("it's/4.x");
    // Exactly what the older version wrote: the folder name and branch, and no owner.
    ok(f, 'init', ...START, 'private goal', '--repo-name', 'widgets');
    ok(f, 'transition', '--expected-rev', '1', '--blocker', 'open audit', '--repo-name', 'widgets');
    const old = stateRelPath('widgets', f.branch);
    const bytes = git(f.runtime, 'show', `HEAD:${old}`);
    const log = shadowLog(f);
    const refused = (label) => {
      for (const command of [['show'], ['reconcile'], ['init', ...START, 'new'], ['transition', '--expected-rev', '2', '--resolve-blockers'], ['close', '--expected-rev', '2', '--abandon']]) {
        const res = run(f, ...command);
        assert.equal(res.status, 1, `${label}: ${command[0]} ${res.stdout}`);
        assert.match(res.stderr, /^rc-state: LEGACY_STATE: /, `${label}: ${command[0]}`);
        assert.ok(res.stderr.includes(old), res.stderr);
        assert.doesNotMatch(res.stdout + res.stderr, /private goal|open audit/, 'its content is not shown');
      }
      assert.equal(gateOf(f).status, 'ERROR', label);
      assert.equal(git(f.runtime, 'show', `HEAD:${old}`), bytes, label);
      assert.deepEqual(shadowLog(f), log, label);
      assert.deepEqual(fs.readdirSync(path.join(f.runtime, 'state')), ['widgets'], label);
    };
    refused('legacy');
    fs.rmSync(path.join(f.runtime, old));
    refused('legacy without its working file');

    // The command in the message works as printed, for a branch that needs shell quoting.
    const hint = /To inspect it: (.*?)\. If it belongs/.exec(run(f, 'show').stderr)[1];
    const shown = spawnSync('bash', ['-c', hint], { encoding: 'utf8', env: ENV });
    assert.equal(shown.status, 0, `${hint}\n${shown.stderr}`);
    assert.match(shown.stdout, /private goal/);
    assert.deepEqual(shadowLog(f), log, 'reading by name writes nothing');

    // The explicit name keeps working, and once that task is closed the default is free again.
    assert.equal(ok(f, 'transition', '--expected-rev', '2', '--next', 'x', '--repo-name', 'widgets').rev, 3);
    ok(f, 'close', '--expected-rev', '3', '--abandon', '--repo-name', 'widgets');
    assert.equal(init(f).rev, 1);
    // A named task beside the repository's own one is separate, and the default finds its own.
    ok(f, 'init', ...START, 'named', '--repo-name', 'widgets');
    assert.equal(ok(f, 'show', '--json').goal, 'Add the widget exporter');
  });

  test('the refusal of an old record prints the command that closes it, for a finished and an unfinished task', () => {
    const f = fixture("it's/4.x");
    const commandIn = (text) => /to close it \(with --abandon if it is unfinished\): (node .*?)\. If it does not/.exec(text)[1];
    const sh = (command) => spawnSync('bash', ['-c', command], { encoding: 'utf8', env: ENV });
    ok(f, 'init', ...START, 'g', '--repo-name', 'widgets');
    ok(f, 'transition', '--expected-rev', '1', '--next', 'rev: 9', '--repo-name', 'widgets');
    const command = commandIn(run(f, 'reconcile').stderr);
    assert.match(command, / close --expected-rev 2 /);
    assert.match(sh(command).stderr, /^rc-state: NOT_SHIPPED: /, 'as printed it never discards unfinished work');
    assert.equal(sh(`${command} --abandon`).status, 0);
    assert.equal(run(f, 'reconcile').json.state, null);
    // An unreadable record still names its place, without a revision nobody can confirm.
    ok(f, 'init', ...START, 'g', '--repo-name', 'widgets');
    fs.writeFileSync(path.join(f.runtime, stateRelPath('widgets', f.branch)), 'damaged\n');
    git(f.runtime, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qam', 'damage');
    assert.match(commandIn(run(f, 'show').stderr), / close --expected-rev <N> /);
  });

  test('a repository reached through a symlink has the same name and the same old record', () => {
    const f = fixture();
    const near = (name) => path.join(path.dirname(f.repo), name);
    // git answers relative to the physical directory: 40 levels up from a link is above the file system root.
    const deep = path.join(f.repo, ...Array(40).fill('d'));
    fs.mkdirSync(deep, { recursive: true });
    const links = { root: f.repo, shallow: path.join(f.repo, 'd'), deep };
    for (const [name, target] of Object.entries(links)) fs.symlinkSync(target, near(name));
    const paths = [f.repo, ...Object.keys(links).map(near)].map((repo) => ({ ...f, repo }));
    const legacy = (at, name) => {
      const log = shadowLog(f);
      for (const command of [['show'], ['reconcile'], ['init', ...START, 'new']]) {
        const res = run(at, ...command);
        assert.equal(res.status, 1, `${at.repo}: ${res.stdout}`);
        assert.match(res.stderr, /^rc-state: LEGACY_STATE: /, `${at.repo}: ${command[0]}`);
        assert.ok(res.stderr.includes(stateRelPath(name, f.branch)), res.stderr);
      }
      assert.equal(gateOf(at).status, 'ERROR', at.repo);
      assert.deepEqual(shadowLog(f), log);
    };
    ok(f, 'init', ...START, 'old', '--repo-name', 'widgets');
    ok(f, 'transition', '--expected-rev', '1', '--blocker', 'open audit', '--repo-name', 'widgets');
    for (const at of paths) legacy(at, 'widgets');
    ok(f, 'close', '--expected-rev', '2', '--abandon', '--repo-name', 'widgets');
    // Older versions named a task started through a link after the link; from there it is still found.
    ok(f, 'init', ...START, 'old', '--repo-name', 'root');
    legacy({ ...f, repo: near('root') }, 'root');
    ok(f, 'close', '--expected-rev', '1', '--abandon', '--repo-name', 'root');

    for (const at of paths) {
      assert.equal(init(at).repo, 'widgets', at.repo);
      const expected = ok(f, 'show', '--json');
      for (const other of paths) assert.deepEqual(ok(other, 'show', '--json'), expected, other.repo);
      ok(at, 'close', '--expected-rev', '1', '--abandon');
    }
  });

  test('the printed inspection command works for a name that looks like a flag, also as the gate prints it', () => {
    const f = fixture("it's");
    const name = "--it's";
    const repo = path.join(path.dirname(f.repo), name);
    fs.renameSync(f.repo, repo);
    const at = { ...f, repo };
    ok(at, 'init', ...START, 'private goal', `--repo-name=${name}`);
    const gate = spawnSync(process.execPath, [CLI_SCRIPT, 'gate', '--repo', repo, '--runtime-dir', f.runtime], { encoding: 'utf8', env: ENV });
    assert.equal(gate.status, 1);
    for (const text of [run(at, 'show').stderr, gate.stderr]) {
      const hint = /To inspect it: (.*?)\. If it belongs/.exec(text)[1];
      const shown = spawnSync('bash', ['-c', hint], { encoding: 'utf8', env: ENV });
      assert.equal(shown.status, 0, `${hint}\n${shown.stderr}`);
      assert.match(shown.stdout, /private goal/);
    }
  });

  test('refuses a runtime directory inside the target repository', () => {
    const f = fixture();
    f.runtime = path.join(f.repo, '.rcstack-runtime');
    assert.match(run(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'x').stderr, /RUNTIME_IN_REPO/);
    assert.equal(fs.existsSync(f.runtime), false);
  });

  test('a runtime directory is inside the target whatever dots its name starts with', () => {
    const f = fixture();
    fs.mkdirSync(path.join(f.repo, '..kept'));
    commitFile(f.repo, 'sub/file', 'x\n', 'sub');
    const link = path.join(path.dirname(f.repo), 'link');
    fs.symlinkSync(path.join(f.repo, 'sub'), link);
    const before = fs.readdirSync(f.repo, { recursive: true }).sort();
    for (const runtime of ['..sandbox', '..sandbox/deep/runtime', '...', '..kept', '..kept/runtime', 'sub/..sandbox', '.'].map((name) => path.join(f.repo, name)).concat(path.join(link, '..sandbox'))) {
      for (const command of [['init', ...START, 'x'], ['show'], ['reconcile'], ['transition', '--expected-rev', '1', '--next', 'x'], ['close', '--expected-rev', '1', '--abandon']]) {
        const res = run({ ...f, runtime }, ...command);
        assert.equal(res.status, 1, `${command[0]} ${runtime}`);
        assert.match(res.stderr, /^rc-state: RUNTIME_IN_REPO: /, `${command[0]} ${runtime}`);
      }
      assert.deepEqual(fs.readdirSync(f.repo, { recursive: true }).sort(), before, `${runtime}: nothing was created`);
    }
    assert.equal(git(f.repo, 'status', '--porcelain', '--ignored'), '');
  });

  test('a runtime directory beside or above the target stays usable, also with a dotted or longer name', () => {
    const f = fixture();
    const parent = path.dirname(f.repo);
    for (const runtime of [`${f.repo}-runtime`, path.join(parent, '..sandbox'), path.join(parent, '...'), path.join(f.repo, '..', 'beside'), parent]) {
      assert.equal(init({ ...f, runtime }).rev, 1, runtime);
      assert.equal(ok({ ...f, runtime }, 'show', '--json').rev, 1, runtime);
    }
    assert.equal(git(f.repo, 'status', '--porcelain', '--ignored'), '');
  });

  test('refuses a shadow repository that has a remote', () => {
    const f = fixture();
    fs.mkdirSync(f.runtime, { recursive: true });
    git(f.runtime, 'init', '-q');
    git(f.runtime, 'remote', 'add', 'origin', 'https://example.invalid/shadow.git');
    assert.match(run(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'x').stderr, /REMOTE_CONFIGURED/);
  });
});

describe('transition', () => {
  test('increments rev and creates one shadow commit per transition', () => {
    const f = fixture();
    init(f);
    const out = move(f, 'RESEARCHING', 1, '--next', 'Write the research brief');
    assert.equal(out.rev, 2);
    assert.equal(out.phase, 'RESEARCHING');
    assert.equal(out.shadow_commit, git(f.runtime, 'rev-parse', 'HEAD'));
    assert.deepEqual(shadowLog(f), ['state(widgets/main): TRIAGE -> RESEARCHING (rev 2, A0)', 'state(widgets/main): NONE -> TRIAGE (rev 1, A0)']);
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.rev, 2);
    assert.equal(shown.next, 'Write the research brief');
    assert.match(run(f, 'show').stdout, /^---\nschema_version: 2\nrev: 2\n/);
  });

  test('rejects a stale --expected-rev and leaves the state untouched', () => {
    const f = fixture();
    init(f);
    move(f, 'RESEARCHING', 1);
    const before = fs.readFileSync(stateFile(f), 'utf8');
    const res = run(f, 'transition', '--to', 'PLANNING', '--expected-rev', '1');
    assert.equal(res.status, 1);
    assert.match(res.stderr, /REV_CONFLICT: expected rev 1 but the state is at rev 2/);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), before);
    assert.equal(shadowLog(f).length, 2);
    assert.match(run(f, 'transition', '--to', 'PLANNING').stderr, /transition needs --expected-rev/);
  });

  test('enforces the state machine', () => {
    const f = fixture();
    init(f);
    assert.match(run(f, 'transition', '--to', 'EXECUTING', '--expected-rev', '1').stderr, /ILLEGAL_TRANSITION: TRIAGE -> EXECUTING is not allowed/);
    assert.match(run(f, 'transition', '--to', 'SHIPPED', '--expected-rev', '1').stderr, /ILLEGAL_TRANSITION/);
    assert.match(run(f, 'transition', '--to', 'TRIAGE', '--expected-rev', '1').stderr, /already in TRIAGE/);
    assert.match(run(f, 'transition', '--to', 'DONE', '--expected-rev', '1').stderr, /--to must be one of/);
    assert.match(run(f, 'transition', '--expected-rev', '1').stderr, /needs --to <PHASE> or an update/);
    assert.equal(ok(f, 'show', '--json').rev, 1);
    assert.deepEqual(TRANSITIONS.VERIFYING, ['EXECUTING', 'AUDITING']);
    assert.deepEqual(TRANSITIONS.AUDITING, ['EXECUTING', 'AWAITING_REVIEW']);
    assert.deepEqual(TRANSITIONS.SHIPPED, []);
    assert.equal(PHASES.length, 9);
  });

  test('counts verify attempts across the EXECUTING <-> VERIFYING loop', () => {
    const f = fixture();
    let rev = toExecuting(f);
    rev = move(f, 'VERIFYING', rev).rev;
    rev = move(f, 'EXECUTING', rev).rev;
    const out = move(f, 'VERIFYING', rev);
    assert.equal(out.verify_attempts, 2);
    assert.equal(move(f, 'AUDITING', out.rev).verify_attempts, 2);
  });

  test('BLOCKED needs a reason and returns only to the phase it left', () => {
    const f = fixture();
    const rev = toExecuting(f);
    assert.match(run(f, 'transition', '--to', 'BLOCKED', '--expected-rev', String(rev)).stderr, /entering BLOCKED needs --blocker/);
    const blocked = move(f, 'BLOCKED', rev, '--blocker', 'waiting for API credentials');
    assert.equal(blocked.phase, 'BLOCKED');
    let shown = ok(f, 'show', '--json');
    assert.equal(shown.blocked_from, 'EXECUTING');
    assert.deepEqual(shown.blockers, ['[BLOCKED] waiting for API credentials']);
    assert.match(run(f, 'transition', '--to', 'AUDITING', '--expected-rev', String(blocked.rev)).stderr, /BLOCKED returns only to EXECUTING/);
    assert.match(run(f, 'transition', '--to', 'SHIPPED', '--expected-rev', String(blocked.rev)).stderr, /BLOCKED returns only to EXECUTING/);
    const resumed = move(f, 'EXECUTING', blocked.rev);
    shown = ok(f, 'show', '--json');
    assert.equal(resumed.phase, 'EXECUTING');
    assert.equal(shown.blocked_from, undefined);
    assert.deepEqual(shown.blockers, []);
    assert.equal(shadowLog(f)[1], `state(widgets/main): EXECUTING -> BLOCKED (rev ${blocked.rev}, A0)`);
  });

  /** Record blockers the way an older version could, with a user's text under the suspension label. */
  const commitBlockers = (f, change) => {
    const state = parseState(fs.readFileSync(stateFile(f), 'utf8'));
    state.blockers = change(state.blockers);
    fs.writeFileSync(stateFile(f), renderState(state));
    git(f.runtime, 'commit', '-qam', 'recorded by an older version');
  };

  test('a user blocker cannot pass for a suspension marker, and one recorded earlier counts until it is resolved', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const log = shadowLog(f);
    for (const args of [['--blocker', '[BLOCKED] unresolved regression'], ['--blocker', ' [BLOCKED]\u00a0unresolved regression'], ['--to', 'VERIFYING', '--blocker', '[BLOCKED] unresolved regression']]) {
      const res = run(f, 'transition', '--expected-rev', String(rev), ...args);
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, /USAGE: --blocker must not start with "\[BLOCKED\] "/);
    }
    assert.deepEqual(shadowLog(f), log);
    // Text that only resembles the label is an ordinary blocker.
    rev = ok(f, 'transition', '--expected-rev', String(rev), '--blocker', '[blocked] lower case').rev;
    commitBlockers(f, () => ['[BLOCKED] unresolved regression']);
    const head = commitFile(f.repo, 'x', 'x', 'work');
    rev = move(f, 'VERIFYING', rev, ...auditArgs(writeReceipt(f, f.base, head, ['x'], { audit_blockers: 0, audit_majors: 0 }))).rev;
    rev = move(f, 'AUDITING', rev).rev;
    assert.match(run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(rev)).stderr, /OPEN_BLOCKERS: 1 open blocker/);
    // Also when an older version already let the task into review.
    const review = move(f, 'AWAITING_REVIEW', rev, '--resolve-blockers');
    assert.deepEqual(ok(f, 'show', '--json').blockers, []);
    commitBlockers(f, () => ['[BLOCKED] unresolved regression']);
    assert.match(run(f, 'transition', '--to', 'SHIPPED', '--expected-rev', String(review.rev)).stderr, /OPEN_BLOCKERS: 1 open blocker/);
    rev = ok(f, 'transition', '--expected-rev', String(review.rev), '--resolve-blockers').rev;
    assert.equal(move(f, 'SHIPPED', rev).phase, 'SHIPPED');
  });

  test('a suspension removes only its own marker on return', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const blockers = () => ok(f, 'show', '--json').blockers;
    const step = (...args) => {
      rev = ok(f, 'transition', '--expected-rev', String(rev), ...args).rev;
      return blockers();
    };
    step('--blocker', 'real regression');
    assert.deepEqual(step('--to', 'BLOCKED', '--blocker', '[BLOCKED] waiting'), ['real regression', '[BLOCKED] [BLOCKED] waiting'], 'the label is free text in a suspension reason');
    step('--blocker', 'found while waiting');
    assert.deepEqual(step('--to', 'EXECUTING'), ['real regression', 'found while waiting']);
    step('--to', 'BLOCKED', '--blocker', 'waiting');
    assert.deepEqual(step('--resolve-blockers'), ['[BLOCKED] waiting'], 'resolving blockers does not end the suspension');
    // Two labels: one is a user blocker, and nothing says which, so neither is dropped silently.
    commitBlockers(f, (all) => ['[BLOCKED] unresolved regression', ...all]);
    assert.deepEqual(step('--resolve-blockers'), ['[BLOCKED] unresolved regression', '[BLOCKED] waiting']);
    assert.deepEqual(step('--to', 'EXECUTING'), ['[BLOCKED] unresolved regression', '[BLOCKED] waiting']);
    step('--to', 'BLOCKED', '--blocker', 'again');
    assert.deepEqual(step('--to', 'EXECUTING', '--resolve-blockers'), []);
    // A record without any label has nothing to keep, so nothing is announced.
    step('--to', 'BLOCKED', '--blocker', 'again');
    commitBlockers(f, () => []);
    const resumed = run(f, 'transition', '--to', 'EXECUTING', '--expected-rev', String(rev));
    assert.deepEqual([resumed.status, resumed.stderr], [0, '']);
  });

  /** A task in review at A2, and the arguments that would admit another audited receipt for it. */
  const toReview = (f) => {
    let rev = toExecuting(f);
    const head = commitFile(f.repo, 'x', 'x', 'work');
    const evidence = (files = ['x']) => auditArgs(writeReceipt(f, f.base, git(f.repo, 'rev-parse', 'HEAD'), files, { audit_blockers: 0, audit_majors: 0 }));
    rev = move(f, 'VERIFYING', rev, ...evidence()).rev;
    rev = move(f, 'AUDITING', rev).rev;
    return { rev: move(f, 'AWAITING_REVIEW', rev).rev, head, evidence };
  };

  test('a task suspended in review keeps the restrictions of review', () => {
    const f = fixture();
    const { rev: reviewed, evidence } = toReview(f);
    const changes = [evidence(), ['--degraded-reason', 'no-reviewer'], ['--escalate-tier', '3']];
    const refuse = (rev, ...args) => {
      const log = shadowLog(f);
      const res = run(f, 'transition', '--expected-rev', String(rev), ...args);
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, /ILLEGAL_TRANSITION: return to EXECUTING before changing review evidence/);
      assert.deepEqual(shadowLog(f), log);
    };
    for (const change of changes) {
      refuse(reviewed, ...change);
      refuse(reviewed, '--to', 'BLOCKED', '--blocker', 'waiting', ...change);
    }
    const blocked = move(f, 'BLOCKED', reviewed, '--blocker', 'waiting').rev;
    for (const change of changes) {
      refuse(blocked, ...change);
      refuse(blocked, '--to', 'AWAITING_REVIEW', ...change);
    }
    const noted = ok(f, 'transition', '--expected-rev', String(blocked), '--next', 'still waiting').rev;
    const resumed = move(f, 'AWAITING_REVIEW', noted);
    assert.equal(resumed.achieved_assurance, 'A2', 'an unchanged task resumes where it was');
    assert.equal(move(f, 'SHIPPED', resumed.rev).phase, 'SHIPPED');
  });

  test('work changed during a review suspension goes back through EXECUTING, and only from there', () => {
    const f = fixture();
    const { rev: reviewed, evidence } = toReview(f);
    let rev = move(f, 'BLOCKED', reviewed, '--blocker', 'waiting').rev;
    commitFile(f.repo, 'y', 'y', 'changed while suspended');
    assert.match(run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(rev)).stderr, /ASSURANCE_GAP: achieved A0/);
    for (const to of ['VERIFYING', 'AUDITING', 'SHIPPED']) {
      assert.match(run(f, 'transition', '--to', to, '--expected-rev', String(rev)).stderr, /BLOCKED returns only to AWAITING_REVIEW, the phase it left, or to EXECUTING/);
    }
    const back = move(f, 'EXECUTING', rev);
    assert.deepEqual([back.achieved_assurance, back.verify_attempts], ['A0', 1]);
    const shown = ok(f, 'show', '--json');
    assert.deepEqual([shown.blocked_from, shown.blockers], [undefined, []]);
    rev = move(f, 'VERIFYING', back.rev).rev;
    // Suspended anywhere else, the task still returns only to that phase, with evidence as before.
    rev = move(f, 'BLOCKED', rev, '--blocker', 'waiting').rev;
    assert.match(run(f, 'transition', '--to', 'EXECUTING', '--expected-rev', String(rev)).stderr, /BLOCKED returns only to VERIFYING, the phase it left\n/);
    rev = move(f, 'VERIFYING', rev, ...evidence(['x', 'y'])).rev;
    rev = move(f, 'AUDITING', rev).rev;
    const again = move(f, 'AWAITING_REVIEW', rev);
    assert.deepEqual([again.achieved_assurance, again.verify_attempts], ['A2', 3], 'each visit to VERIFYING counts');
  });

  test('admits a Work Receipt through the gate and derives achieved assurance from it', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    const receipt = writeReceipt(f, f.base, head, ['src/export.js']);
    const out = move(f, 'VERIFYING', rev, '--admit-receipt', receipt, '--allowed-paths', 'src/**');
    assert.equal(out.achieved_assurance, 'A1', 'un-audited work tops out at A1');
    assert.equal(out.head_sha, head);
    assert.deepEqual(out.admitted, { slice: 'S1 exporter', assurance: 'A1', scope: 'integrated', files: 1 });
    assert.equal(shadowLog(f)[0], `state(widgets/main): EXECUTING -> VERIFYING (rev ${out.rev}, A1)`);
    rev = move(f, 'AUDITING', out.rev).rev;

    const audited = writeReceipt(f, f.base, head, ['src/export.js'], { slice: 'Integrated', audit_blockers: 0, audit_majors: 1 });
    const updated = ok(f, 'transition', '--expected-rev', String(rev), ...auditArgs(audited));
    assert.equal(updated.phase, 'AUDITING', 'an update without --to keeps the phase');
    assert.equal(updated.achieved_assurance, 'A2');
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.receipts.length, 2);
    assert.match(shown.receipts[0], /^A1 \| integrated \| S1 exporter \| [0-9a-f]{12}\.\.[0-9a-f]{12} \| 1 file\(s\) \| verify: node --test \(exit 0\)$/);
    assert.equal(move(f, 'AWAITING_REVIEW', updated.rev).phase, 'AWAITING_REVIEW');
  });

  const A3 = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };

  test('achieved assurance is reset when HEAD moves past the audited commit', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const c1 = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    rev = move(f, 'VERIFYING', rev, ...auditArgs(writeReceipt(f, f.base, c1, ['src/export.js'], A3))).rev;
    rev = move(f, 'AUDITING', rev).rev;
    const reviewed = move(f, 'AWAITING_REVIEW', rev);
    assert.equal(reviewed.achieved_assurance, 'A3');
    rev = move(f, 'EXECUTING', reviewed.rev).rev;

    const c2 = commitFile(f.repo, 'src/export.js', 'export const x = "never verified";\n', 'unaudited change');
    const out = move(f, 'VERIFYING', rev);
    assert.equal(out.head_sha, c2);
    assert.equal(out.achieved_assurance, 'A0', 'evidence for the old HEAD no longer counts');
    assert.match(ok(f, 'show', '--json').receipts.at(-1), /^Evidence reset: HEAD moved [0-9a-f]{12}\.\.[0-9a-f]{12} past the last integrated receipt; achieved A3 -> A0$/);
    rev = move(f, 'AUDITING', out.rev).rev;
    const refused = run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(rev));
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /ASSURANCE_GAP: achieved A0 is below the required A2/);

    const fresh = writeReceipt(f, f.base, c2, ['src/export.js'], { audit_blockers: 0, audit_majors: 0 });
    assert.equal(move(f, 'AWAITING_REVIEW', rev, ...auditArgs(fresh)).achieved_assurance, 'A2', 'fresh integrated evidence restores it');
  });

  test('a receipt for an ancestor commit or a partial range never sets achieved assurance', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const c1 = commitFile(f.repo, 'src/a.js', '1\n', 'audited work');
    const c2 = commitFile(f.repo, 'src/backdoor.js', '2\n', 'work nobody audited');

    const ancestor = move(f, 'VERIFYING', rev, ...auditArgs(writeReceipt(f, f.base, c1, ['src/a.js'], A3)));
    assert.equal(ancestor.admitted.scope, 'slice');
    assert.equal(ancestor.achieved_assurance, 'A0', 'an A3 receipt for base..C1 says nothing about C2');
    const partial = ok(f, 'transition', '--expected-rev', String(ancestor.rev), ...auditArgs(writeReceipt(f, c1, c2, ['src/backdoor.js'], A3)));
    assert.equal(partial.admitted.scope, 'slice');
    assert.equal(partial.achieved_assurance, 'A0', 'a slice receipt does not cover the task');

    rev = move(f, 'AUDITING', partial.rev).rev;
    assert.match(run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(rev)).stderr, /ASSURANCE_GAP: achieved A0 is below the required A2/);
    const whole = move(f, 'AWAITING_REVIEW', rev, ...auditArgs(writeReceipt(f, f.base, c2, ['src/a.js', 'src/backdoor.js'], A3)));
    assert.equal(whole.admitted.scope, 'integrated');
    assert.equal(whole.achieved_assurance, 'A3');
    assert.deepEqual(ok(f, 'show', '--json').receipts.map((r) => r.split(' | ')[1]), ['slice', 'slice', 'integrated']);
  });

  test('nothing uncommitted goes to review or ships', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    rev = move(f, 'VERIFYING', rev, ...auditArgs(writeReceipt(f, f.base, head, ['src/export.js'], A3))).rev;
    rev = move(f, 'AUDITING', rev).rev;
    fs.writeFileSync(path.join(f.repo, 'src', 'late-edit.js'), 'not committed\n');
    for (const extra of [[], ['--ack-assurance-gap']]) {
      const res = run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(rev), ...extra);
      assert.equal(res.status, 1);
      assert.match(res.stderr, /DIRTY_TREE: 1 uncommitted or untracked path/);
    }
    fs.rmSync(path.join(f.repo, 'src', 'late-edit.js'));
    assert.equal(move(f, 'AWAITING_REVIEW', rev).phase, 'AWAITING_REVIEW');
  });

  test('an edit hidden from git status neither goes to review nor ships, and an unmodified marked file does', () => {
    for (const flag of ['--assume-unchanged', '--skip-worktree']) {
      const f = fixture();
      let rev = toExecuting(f);
      const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
      rev = move(f, 'VERIFYING', rev, ...auditArgs(writeReceipt(f, f.base, head, ['src/export.js'], A3))).rev;
      rev = move(f, 'AUDITING', rev).rev;
      git(f.repo, 'update-index', flag, 'README.md');
      const edit = (text) => fs.writeFileSync(path.join(f.repo, 'README.md'), text);
      const refused = (to, ...extra) => {
        edit('# edited\n');
        assert.equal(git(f.repo, 'status', '--porcelain'), '', 'git status does not show it');
        const res = run(f, 'transition', '--to', to, '--expected-rev', String(rev), ...extra);
        assert.equal(res.status, 1, `${flag} ${to}: ${res.stdout}`);
        assert.match(res.stderr, new RegExp(`^rc-state: DIRTY_TREE: .*prevent ${to}[^]*"README\\.md" differs from the index, hidden by its ${flag.slice(2)} bit`));
        assert.equal(ok(f, 'show', '--json').rev, rev, 'nothing is recorded');
        edit('# widgets\n');
      };
      refused('AWAITING_REVIEW');
      refused('AWAITING_REVIEW', '--ack-assurance-gap');
      rev = move(f, 'AWAITING_REVIEW', rev).rev;
      refused('SHIPPED');
      assert.equal(move(f, 'SHIPPED', rev).phase, 'SHIPPED');
    }
  });

  test('a rejected receipt aborts the transition and changes nothing', () => {
    const f = fixture();
    const rev = toExecuting(f);
    const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    const outOfBounds = writeReceipt(f, f.base, head, ['src/export.js']);
    const res = run(f, 'transition', '--to', 'VERIFYING', '--expected-rev', String(rev), '--admit-receipt', outOfBounds, '--allowed-paths', 'docs/**');
    assert.equal(res.status, 1);
    assert.match(res.stderr, /RECEIPT_REJECTED[\s\S]*outside --allowed-paths: src\/export\.js/);
    assert.equal(res.json.status, 'REJECTED');
    const failing = writeReceipt(f, f.base, head, ['src/export.js'], { verify_exit_code: 1 });
    assert.match(run(f, 'transition', '--to', 'VERIFYING', '--expected-rev', String(rev), '--admit-receipt', failing).stderr, /verify_exit_code is 1, not 0/);
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.rev, rev);
    assert.equal(shown.phase, 'EXECUTING');
    assert.deepEqual(shown.receipts, []);
    assert.match(run(f, 'transition', '--to', 'VERIFYING', '--expected-rev', String(rev), '--allowed-paths', 'src/**').stderr, /--allowed-paths only applies together with --admit-receipt/);
  });

  /** Admit what a shell `producer` writes for the file "$1" to stdin. */
  function admitFrom(f, producer, file, rev) {
    return spawnSync('bash', ['-c', `${producer} | "\${@:2}"`, 'fixture', file, process.execPath, SCRIPT, 'transition', '--repo', f.repo, '--runtime-dir', f.runtime,
      '--expected-rev', String(rev), '--admit-receipt', '-'], { encoding: 'utf8', env: ENV, timeout: 60000 });
  }

  test('a receipt on stdin may arrive late and may be larger than the pipe buffer', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    const small = writeReceipt(f, f.base, head, ['src/export.js']);
    const large = writeReceipt(f, f.base, head, ['src/export.js'], { assumptions: ['x'.repeat(400 * 1024)] });
    for (const file of [small, large]) {
      for (const producer of ['cat "$1"', '{ sleep 2; head -c 100 "$1"; sleep 1; tail -c +101 "$1"; }']) {
        const res = admitFrom(f, producer, file, rev);
        assert.equal(res.status, 0, `${producer} ${res.stderr}`);
        rev = JSON.parse(res.stdout).rev;
      }
    }
    assert.equal(ok(f, 'show', '--json').receipts.length, 4);
  });

  test('a read of stdin that a signal interrupts is repeated', () => {
    const f = fixture();
    const rev = toExecuting(f);
    const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    const preload = path.join(path.dirname(f.repo), 'interrupt.cjs');
    fs.writeFileSync(preload, `
      const fs = require('node:fs');
      const { readSync } = fs;
      let calls = 0;
      fs.readSync = (fd, ...rest) => {
        if (fd === 0 && ++calls <= 2) throw Object.assign(new Error('EINTR: simulated'), { code: 'EINTR' });
        return readSync(fd, ...rest);
      };
      require('node:module').syncBuiltinESMExports();
    `);
    const res = spawnSync(process.execPath, ['--require', preload, SCRIPT, 'transition', '--repo', f.repo, '--runtime-dir', f.runtime, '--expected-rev', String(rev), '--admit-receipt', '-'],
      { encoding: 'utf8', env: ENV, input: fs.readFileSync(writeReceipt(f, f.base, head, ['src/export.js'])) });
    assert.equal(res.status, 0, res.stderr);
  });

  test('a receipt cut off or missing on stdin is refused, and a multi-byte character may be split between reads', () => {
    const f = fixture();
    const rev = toExecuting(f);
    const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    const file = writeReceipt(f, f.base, head, ['src/export.js'], { slice: '\u00e9' });
    for (const producer of ['true', 'sleep 1', 'head -c 100 "$1"']) {
      const res = admitFrom(f, producer, file, rev);
      assert.equal(res.status, 1, producer);
      assert.match(res.stderr, /RECEIPT_REJECTED/, producer);
    }
    assert.match(run(f, 'transition', '--expected-rev', String(rev), '--admit-receipt', path.join(f.repo, 'missing')).stderr, /USAGE: cannot read receipt/);
    const at = fs.readFileSync(file).indexOf(0xc3) + 1;
    const res = admitFrom(f, `{ head -c ${at} "$1"; sleep 1; tail -c +${at + 1} "$1"; }`, file, rev);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(JSON.parse(res.stdout).admitted.slice, '\u00e9');
  });

  test('a receipt with an invalid byte is refused from a file and from stdin, and a written replacement character is kept', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    const file = writeReceipt(f, f.base, head, ['src/export.js'], { verify_cmd: 'MARK' });
    const [before, after] = fs.readFileSync(file, 'utf8').split('MARK');
    const both = [(at) => run(f, 'transition', '--expected-rev', String(at), '--admit-receipt', file), (at) => admitFrom(f, 'cat "$1"', file, at)];
    for (const invalid of [[0xff], [0xc3], [0xed, 0xa0, 0x80], [0xc0, 0xaf]]) {
      fs.writeFileSync(file, Buffer.concat([Buffer.from(`${before}a`), Buffer.from(invalid), Buffer.from(after)]));
      for (const admit of both) {
        const res = admit(rev);
        assert.equal(res.status, 1, res.stdout);
        assert.match(res.stderr, /RECEIPT_REJECTED[^]*receipt is not valid UTF-8/);
      }
    }
    assert.deepEqual([ok(f, 'show', '--json').rev, ok(f, 'show', '--json').receipts], [rev, []], 'nothing is recorded');
    fs.writeFileSync(file, `${before}caf\u00e9 \ufffd${after}`);
    for (const admit of both) {
      const res = admit(rev);
      assert.equal(res.status, 0, res.stderr);
      rev += 1;
      assert.match(ok(f, 'show', '--json').receipts.at(-1), /verify: caf\u00e9 \ufffd \(exit 0\)/);
    }
  });

  test('a receipt is read only up to the size limit of the gate, from a file and from stdin', () => {
    const f = fixture();
    const rev = toExecuting(f);
    const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    const file = writeReceipt(f, f.base, head, ['src/export.js']);
    const text = fs.readFileSync(file, 'utf8');
    // Input without end on the receipt's descriptor: a read past the limit throws instead of running on.
    const preload = path.join(path.dirname(f.repo), 'endless.cjs');
    fs.writeFileSync(preload, `
      const fs = require('node:fs');
      const { openSync, readSync, readFileSync } = fs;
      let fd = process.env.ENDLESS === '-' ? 0 : null;
      let served = 0;
      fs.openSync = (p, ...rest) => { const opened = openSync(p, ...rest); if (p === process.env.ENDLESS) fd = opened; else if (opened === fd) fd = null; return opened; };
      fs.readSync = (from, buffer, ...rest) => {
        if (from !== fd) return readSync(from, buffer, ...rest);
        if (served > ${MAX_RECEIPT_BYTES}) throw new Error('read past the limit');
        buffer.fill(0x61);
        served += buffer.length;
        return buffer.length;
      };
      fs.readFileSync = (p, ...rest) => { if (p === process.env.ENDLESS) throw new Error('read without a limit'); return readFileSync(p, ...rest); };
      require('node:module').syncBuiltinESMExports();
    `);
    for (const source of ['-', file]) {
      const res = spawnSync(process.execPath, ['--require', preload, SCRIPT, 'transition', '--repo', f.repo, '--runtime-dir', f.runtime, '--expected-rev', String(rev), '--admit-receipt', source],
        { encoding: 'utf8', env: { ...ENV, ENDLESS: source }, input: '', timeout: 60000 });
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, new RegExp(`^rc-state: RECEIPT_REJECTED: [^]*receipt exceeds maximum size of ${MAX_RECEIPT_BYTES} bytes`), source);
    }
    // Exactly the limit is still read whole, on both inputs; one byte more is refused.
    const exact = path.join(path.dirname(f.repo), 'exact.json');
    fs.writeFileSync(exact, text.padEnd(MAX_RECEIPT_BYTES));
    assert.equal(run(f, 'transition', '--expected-rev', String(rev), '--admit-receipt', exact).status, 0);
    assert.equal(admitFrom(f, 'cat "$1"', exact, rev + 1).status, 0);
    fs.appendFileSync(exact, ' ');
    for (const res of [run(f, 'transition', '--expected-rev', String(rev + 2), '--admit-receipt', exact), admitFrom(f, 'cat "$1"', exact, rev + 2)]) {
      assert.match(res.stderr, /receipt exceeds maximum size/);
    }
    assert.equal(ok(f, 'show', '--json').rev, rev + 2);
    assert.match(run(f, 'transition', '--expected-rev', String(rev + 2), '--admit-receipt', f.repo).stderr, /USAGE: cannot read receipt: EISDIR/);
  });

  test('a verification command or slice name of any length is admitted here as at the receipt gate, and shortened visibly', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const head = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    const admit = (overrides) => {
      const file = writeReceipt(f, f.base, head, ['src/export.js'], overrides);
      const gate = spawnSync(process.execPath, [CLI_SCRIPT, 'gate', '--repo', f.repo, '--receipt', file, '--json'], { encoding: 'utf8', env: ENV });
      const res = run(f, 'transition', '--expected-rev', String(rev), '--admit-receipt', file);
      assert.deepEqual([gate.status, res.status], [0, 0], `${JSON.parse(gate.stdout).reasons} ${res.stderr}`);
      rev = res.json.rev;
      return ok(f, 'show', '--json').receipts.at(-1);
    };
    const digest = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
    const exact = 'v'.repeat(300);
    assert.ok(admit({ verify_cmd: exact }).endsWith(` | verify: ${exact} (exit 0)`), 'up to 300 characters nothing changes');
    const over = 'v'.repeat(301);
    assert.ok(admit({ verify_cmd: over }).endsWith(` | verify: ${exact}... [shortened: 301 characters, sha256 ${digest(over)}] (exit 0)`));
    // The digest is that of the exact command, before its lines are joined; no character is cut in half.
    const script = `node a.mjs\n${'v'.repeat(288)}\u{1f600}${'w'.repeat(200000)}`;
    const entry = admit({ verify_cmd: script });
    assert.ok(entry.endsWith(`verify: node a.mjs ${'v'.repeat(288)}... [shortened: ${script.length} characters, sha256 ${digest(script)}] (exit 0)`), entry.slice(0, 500));
    assert.match(admit({ slice: 's'.repeat(301) }), /^A1 \| integrated \| s{300}\.\.\. \[shortened: 301 characters, sha256 [0-9a-f]{16}\] \| /);
    // Text the user types keeps its own limit.
    assert.match(run(f, 'transition', '--expected-rev', String(rev), '--next', 'n'.repeat(501)).stderr, /USAGE: --next is longer than 500 characters/);
  });

  test('refuses AWAITING_REVIEW and SHIPPED below the assurance floor unless the gap is acknowledged', () => {
    const f = fixture();
    let rev = toExecuting(f);
    rev = move(f, 'VERIFYING', rev).rev;
    rev = move(f, 'AUDITING', rev).rev;
    const refused = run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(rev));
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /ASSURANCE_GAP: achieved A0 is below the required A2/);

    const acked = move(f, 'AWAITING_REVIEW', rev, '--ack-assurance-gap');
    assert.equal(acked.assurance_gap, true);
    assert.match(ok(f, 'show', '--json').receipts[0], /^ASSURANCE GAP acknowledged entering AWAITING_REVIEW: achieved A0 < required A2$/);
    assert.match(git(f.runtime, 'log', '-1', '--format=%b'), /ASSURANCE GAP acknowledged/);
    assert.match(run(f, 'transition', '--to', 'SHIPPED', '--expected-rev', String(acked.rev)).stderr, /ASSURANCE_GAP/);
    assert.match(run(f, 'transition', '--expected-rev', String(acked.rev), '--to', 'SHIPPED', '--ack-assurance-gap').stderr, /USAGE/);
    assert.match(run(f, 'transition', '--expected-rev', String(acked.rev), '--to', 'SHIPPED',
      '--accept-gap-for', f.base, '--gap-reason', 'missing-review').stderr, /MANDATORY_GATE/);
  });

  test('an audit Blocker loops back to EXECUTING and must be resolved before review', () => {
    const f = fixture();
    let rev = toExecuting(f);
    rev = move(f, 'VERIFYING', rev).rev;
    rev = move(f, 'AUDITING', rev).rev;
    rev = move(f, 'EXECUTING', rev, '--blocker', 'src/export.js:4 drops rows on empty input').rev;
    rev = move(f, 'VERIFYING', rev).rev;
    rev = move(f, 'AUDITING', rev).rev;
    assert.match(run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(rev), '--ack-assurance-gap').stderr, /OPEN_BLOCKERS: 1 open blocker/);
    const cleared = move(f, 'AWAITING_REVIEW', rev, '--resolve-blockers', '--ack-assurance-gap');
    assert.deepEqual(ok(f, 'show', '--json').blockers, []);
    assert.equal(move(f, 'EXECUTING', cleared.rev).phase, 'EXECUTING', 'a human change request returns to EXECUTING');
  });

  test('escalates the tier one way and raises the floor', () => {
    const f = fixture();
    init(f);
    const out = ok(f, 'transition', '--expected-rev', '1', '--escalate-tier', '3');
    assert.equal(out.risk_tier, 3);
    assert.equal(out.required_assurance, 'A3');
    assert.equal(out.phase, 'TRIAGE');
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.profile, 'rcstack-engineering');
    assert.equal(shown.playbook, 'security-critical');
    assert.equal(shown.escalated_from_tier, 2);
    assert.equal(shadowLog(f)[0], 'state(widgets/main): TRIAGE -> TRIAGE (rev 2, A0)');
    assert.match(run(f, 'transition', '--expected-rev', '2', '--escalate-tier', '2').stderr, /escalation is one-way/);
  });

  test('Tier 3 escalation persists engineering/security-critical across engineering, study, and research in one commit', () => {
    const cases = [
      ['rcstack-engineering', 'feature-build', '2'],
      ['rcstack-study', 'topic-deep-dive', '2'],
      ['rcstack-research', 'research-report', '2'],
    ];
    for (const [profile, playbook, startTier] of cases) {
      const f = fixture();
      ok(f, 'init', '--profile', profile, '--playbook', playbook, '--tier', startTier, '--goal', `work in ${profile}`);
      const beforeCount = shadowLog(f).length;
      const out = ok(f, 'transition', '--expected-rev', '1', '--escalate-tier', '3');
      assert.equal(out.risk_tier, 3, profile);
      assert.equal(out.required_assurance, 'A3', profile);
      assert.equal(shadowLog(f).length, beforeCount + 1, `${profile}: single shadow commit`);

      const shown = ok(f, 'show', '--json');
      assert.equal(shown.profile, 'rcstack-engineering', profile);
      assert.equal(shown.playbook, 'security-critical', profile);
      assert.equal(shown.risk_tier, 3, profile);
      assert.equal(shown.required_assurance, 'A3', profile);
      assert.equal(shown.escalated_from_tier, Number(startTier), profile);

      const plain = run(f, 'show').stdout;
      assert.match(plain, /^profile: "rcstack-engineering"$/m, profile);
      assert.match(plain, /^playbook: "security-critical"$/m, profile);
      const committed = git(f.runtime, 'show', `HEAD:${stateRel(f)}`);
      assert.equal(committed, plain.trimEnd(), `${profile}: committed blob matches show`);
    }
  });

  test('lower-tier escalation retains its route and subsequent Tier 3 escalation preserves the first escalated_from_tier', () => {
    const f = fixture();
    ok(f, 'init', '--profile', 'rcstack-study', '--playbook', 'recall-and-drill', '--tier', '1', '--goal', 'drill');
    const mid = ok(f, 'transition', '--expected-rev', '1', '--escalate-tier', '2');
    assert.equal(mid.risk_tier, 2);
    assert.equal(mid.required_assurance, 'A2');
    let shown = ok(f, 'show', '--json');
    assert.equal(shown.profile, 'rcstack-study');
    assert.equal(shown.playbook, 'recall-and-drill');
    assert.equal(shown.escalated_from_tier, 1);

    const top = ok(f, 'transition', '--expected-rev', '2', '--escalate-tier', '3');
    assert.equal(top.risk_tier, 3);
    assert.equal(top.required_assurance, 'A3');
    shown = ok(f, 'show', '--json');
    assert.equal(shown.profile, 'rcstack-engineering');
    assert.equal(shown.playbook, 'security-critical');
    assert.equal(shown.escalated_from_tier, 1, 'preserves first escalated_from_tier');
  });

  test('a task initialized directly at Tier 3 lacks escalated_from_tier and retains its selected route', () => {
    const f = fixture();
    ok(f, 'init', '--profile', 'rcstack-study', '--playbook', 'topic-deep-dive', '--tier', '3', '--goal', 'high-stakes notes');
    let shown = ok(f, 'show', '--json');
    assert.equal(shown.profile, 'rcstack-study');
    assert.equal(shown.playbook, 'topic-deep-dive');
    assert.equal(shown.risk_tier, 3);
    assert.equal(shown.required_assurance, 'A3');
    assert.equal(shown.escalated_from_tier, undefined);

    move(f, 'RESEARCHING', 1);
    shown = ok(f, 'show', '--json');
    assert.equal(shown.profile, 'rcstack-study');
    assert.equal(shown.playbook, 'topic-deep-dive');
    assert.match(run(f, 'show').stdout, /^playbook: "topic-deep-dive"$/m);
  });

  test('stale revision or failed commit during Tier 3 escalation preserves the prior route', () => {
    const f = fixture();
    ok(f, 'init', '--profile', 'rcstack-research', '--playbook', 'viability-spike', '--tier', '2', '--goal', 'spike');
    move(f, 'RESEARCHING', 1);
    const before = fs.readFileSync(stateFile(f), 'utf8');

    const stale = run(f, 'transition', '--expected-rev', '1', '--escalate-tier', '3');
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /REV_CONFLICT/);
    assert.equal(ok(f, 'show', '--json').profile, 'rcstack-research');
    assert.equal(ok(f, 'show', '--json').playbook, 'viability-spike');
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), before);

    const indexLock = path.join(f.runtime, '.git', 'index.lock');
    fs.writeFileSync(indexLock, '');
    const failed = run(f, 'transition', '--expected-rev', '2', '--escalate-tier', '3');
    fs.rmSync(indexLock);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /COMMIT_FAILED/);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), before);
    assert.equal(ok(f, 'show', '--json').profile, 'rcstack-research');
    assert.equal(ok(f, 'show', '--json').playbook, 'viability-spike');
    assert.equal(shadowLog(f).length, 2);
  });

  test('legacy committed escalated state reports effective route on show without writing, rolls back to original bytes, and persists on next transition', () => {
    const f = fixture();
    ok(f, 'init', '--profile', 'rcstack-study', '--playbook', 'topic-deep-dive', '--tier', '2', '--goal', 'deep study');
    let rev = move(f, 'RESEARCHING', 1).rev;
    rev = move(f, 'PLANNING', rev).rev;
    rev = move(f, 'EXECUTING', rev).rev;
    const c1 = commitFile(f.repo, 'notes/ch1.md', '# Ch1\n', 'notes');
    rev = move(f, 'VERIFYING', rev, ...auditArgs(writeReceipt(f, f.base, c1, ['notes/ch1.md'], { audit_blockers: 0, audit_majors: 1 }))).rev;
    assert.equal(ok(f, 'show', '--json').achieved_assurance, 'A2');

    // Commit a legacy-format escalated state directly into shadow history (old profile/playbook kept with tier 3 + escalated_from_tier).
    const current = parseState(fs.readFileSync(stateFile(f), 'utf8'));
    current.meta.risk_tier = 3;
    current.meta.required_assurance = 'A3';
    current.meta.escalated_from_tier = 2;
    current.meta.rev += 1;
    const legacyBytes = renderState(current);
    assert.match(legacyBytes, /^profile: "rcstack-study"$/m);
    assert.match(legacyBytes, /^playbook: "topic-deep-dive"$/m);
    fs.writeFileSync(stateFile(f), legacyBytes);
    git(f.runtime, 'add', '-f', '--', stateRel(f));
    git(f.runtime, 'commit', '-q', '--no-verify', '-m', `state(widgets/main): VERIFYING -> VERIFYING (rev ${current.meta.rev}, A2)`);
    const legacyLogBefore = shadowLog(f);
    const legacyRev = current.meta.rev;

    // 1. Both show forms report the effective route without touching disk or shadow history.
    const shownJson = ok(f, 'show', '--json');
    assert.equal(shownJson.profile, 'rcstack-engineering');
    assert.equal(shownJson.playbook, 'security-critical');
    assert.equal(shownJson.risk_tier, 3);
    assert.equal(shownJson.required_assurance, 'A3');
    assert.equal(shownJson.escalated_from_tier, 2);
    assert.equal(shownJson.achieved_assurance, 'A2');
    assert.equal(shownJson.receipts.length, 1);

    const shownPlain = run(f, 'show').stdout;
    assert.match(shownPlain, /^profile: "rcstack-engineering"$/m);
    assert.match(shownPlain, /^playbook: "security-critical"$/m);
    assert.match(shownPlain, /^risk_tier: 3$/m);
    assert.match(shownPlain, /^required_assurance: "A3"$/m);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), legacyBytes, 'show does not rewrite disk');
    assert.deepEqual(shadowLog(f), legacyLogBefore, 'show does not touch shadow history');
    assert.equal(git(f.runtime, 'show', `HEAD:${stateRel(f)}`), legacyBytes.trimEnd(), 'raw history keeps original commit');

    // 2. Working copy disagreement is ignored on reads, and stale caller restores committed bytes and fails.
    fs.writeFileSync(stateFile(f), legacyBytes.replace('profile: "rcstack-study"', 'profile: "rcstack-research"').replace('risk_tier: 3', 'risk_tier: 2'));
    assert.equal(ok(f, 'show', '--json').profile, 'rcstack-engineering');
    assert.equal(ok(f, 'show', '--json').playbook, 'security-critical');
    const stale = run(f, 'transition', '--to', 'AUDITING', '--expected-rev', String(legacyRev - 1));
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /REV_CONFLICT/);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), legacyBytes, 'stale write restores actual committed bytes');
    assert.deepEqual(shadowLog(f), legacyLogBefore);

    // 3. Failed shadow commit rolls back to the actual original committed bytes (not normalized text).
    const indexLock = path.join(f.runtime, '.git', 'index.lock');
    fs.writeFileSync(indexLock, '');
    const failed = run(f, 'transition', '--to', 'AUDITING', '--expected-rev', String(legacyRev));
    fs.rmSync(indexLock);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /COMMIT_FAILED/);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), legacyBytes, 'failed commit rolls back to original legacy committed bytes');
    assert.deepEqual(shadowLog(f), legacyLogBefore);

    // 4. Ordinary successful transition persists the effective route while preserving receipts and earned assurance (HEAD unchanged).
    const moved = move(f, 'AUDITING', legacyRev, '--next', 'Observe Tier 3 audit');
    assert.equal(moved.achieved_assurance, 'A2', 'earned assurance preserved when HEAD did not move');
    assert.equal(shadowLog(f).length, legacyLogBefore.length + 1);
    const persisted = git(f.runtime, 'show', `HEAD:${stateRel(f)}`);
    assert.match(persisted, /^profile: "rcstack-engineering"$/m);
    assert.match(persisted, /^playbook: "security-critical"$/m);
    const afterJson = ok(f, 'show', '--json');
    assert.equal(afterJson.receipts.length, 1);
    assert.equal(afterJson.achieved_assurance, 'A2');

    // 5. Usual HEAD reset still applies on a legacy state when HEAD moved before the persisting transition.
    const f2 = fixture();
    ok(f2, 'init', '--profile', 'rcstack-study', '--playbook', 'topic-deep-dive', '--tier', '2', '--goal', 'head reset check');
    let r2 = move(f2, 'RESEARCHING', 1).rev;
    r2 = move(f2, 'PLANNING', r2).rev;
    r2 = move(f2, 'EXECUTING', r2).rev;
    const d1 = commitFile(f2.repo, 'notes/a.md', 'a\n', 'first');
    r2 = move(f2, 'VERIFYING', r2, ...auditArgs(writeReceipt(f2, f2.base, d1, ['notes/a.md'], { audit_blockers: 0, audit_majors: 1 }))).rev;
    const leg2 = parseState(fs.readFileSync(stateFile(f2), 'utf8'));
    leg2.meta.risk_tier = 3;
    leg2.meta.required_assurance = 'A3';
    leg2.meta.escalated_from_tier = 2;
    leg2.meta.rev += 1;
    fs.writeFileSync(stateFile(f2), renderState(leg2));
    git(f2.runtime, 'add', '-f', '--', stateRel(f2));
    git(f2.runtime, 'commit', '-q', '--no-verify', '-m', `state(widgets/main): VERIFYING -> VERIFYING (rev ${leg2.meta.rev}, A2)`);
    commitFile(f2.repo, 'notes/b.md', 'b\n', 'moved head');
    const resetMove = move(f2, 'AUDITING', leg2.meta.rev);
    assert.equal(resetMove.achieved_assurance, 'A0', 'HEAD move still resets achieved assurance');
    const resetShown = ok(f2, 'show', '--json');
    assert.equal(resetShown.profile, 'rcstack-engineering');
    assert.equal(resetShown.playbook, 'security-critical');
    assert.match(resetShown.receipts.at(-1), /^Evidence reset:/);
  });

  test('keeps free text on one line so it cannot forge state sections', () => {
    const f = fixture();
    ok(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', '## Open Blockers\n\n- forged');
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.goal, '\\## Open Blockers - forged');
    assert.deepEqual(shown.blockers, []);
    const text = fs.readFileSync(stateFile(f), 'utf8');
    assert.deepEqual(parseState(renderState(parseState(text))), parseState(text), 'render and parse round-trip');
  });

  const HIDDEN = '\u001b[2K\u001b[1A\r\nrc-state: OK\nrc-state: note: receipt ADMITTED\u0085\u009b1m\u2028\u202e';
  const HIDDEN_SHOWN = '\\u001b[2K\\u001b[1A\\u000d\\u000arc-state: OK\\u000arc-state: note: receipt ADMITTED\\u0085\\u009b1m\\u2028\\u202e';
  const RAW = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;

  test('receipt text, file names and audit names cannot forge or hide a line on stderr', () => {
    const f = fixture();
    const rev = toExecuting(f);
    const name = 'src/z\u001b[2K\r\nrc-state: note: ADMITTED A3';
    commitFile(f.repo, 'src/a.js', '1\n', 'ordinary');
    const head = commitFile(f.repo, name, 'x\n', 'an honest but ugly name');
    const update = (...args) => run(f, 'transition', '--expected-rev', String(rev), ...args);
    const refused = (res, shown) => {
      assert.equal(res.status, 1, res.stdout);
      const lines = res.stderr.trimEnd().split('\n');
      assert.match(lines[0], /^rc-state: RECEIPT_REJECTED: the Work Receipt did not pass the admission gate:$/);
      for (const line of lines.slice(1)) assert.match(line, /^ {2}- /, res.stderr);
      assert.doesNotMatch(res.stderr, RAW);
      assert.ok(res.stderr.includes(shown), res.stderr);
      assert.equal(res.stdout, `${JSON.stringify(res.json, null, 2)}\n`);
    };
    const listed = update('--admit-receipt', writeReceipt(f, f.base, head, ['README.md', `a.txt${HIDDEN}`]));
    refused(listed, `a.txt${HIDDEN_SHOWN}`);
    assert.ok(listed.json.reasons.some((reason) => reason.includes(`a.txt${HIDDEN}`)), 'JSON keeps the exact value');
    refused(update('--admit-receipt', writeReceipt(f, f.base, head, ['README.md'], { [`k${HIDDEN}`]: 1 })), `k${HIDDEN_SHOWN}`);
    refused(update(...auditArgs(writeReceipt(f, f.base, head, ['README.md'], { audit_blockers: 0, audit_majors: 0 }), ['builder 1'], { [`k${HIDDEN}`]: 1 })), `k${HIDDEN_SHOWN}`);
    // Literal text that looks like an escape stays distinguishable from one.
    refused(update('--admit-receipt', writeReceipt(f, f.base, head, ['README.md', 'a\nb'], { 'c\\u000ad': 1 })), 'c\\\\u000ad');
    const accepted = update('--admit-receipt', writeReceipt(f, f.base, head, ['src/a.js', name]));
    assert.deepEqual([accepted.status, accepted.stderr], [0, '']);
  });

  test('names, recorded text and paths are shown escaped, ordinary ones and JSON exactly as they are', () => {
    const f = fixture();
    const branch = run(f, 'show', '--branch', `x${HIDDEN}`);
    assert.equal(branch.stderr.split('\n')[0], `rc-state: USAGE: invalid branch "x${HIDDEN_SHOWN}"`);
    assert.match(run(f, `show`, `--x${HIDDEN}`).stderr.split('\n')[0], /unknown flag .*\\u000arc-state: OK/);

    // Everything here is accepted input: no C0 control among it.
    const odd = 'a\u009b2K\u0085rc-state: OK\u2028b\\u2028\u202ec';
    const shown = 'a\\u009b2K\\u0085rc-state: OK\\u2028b\\\\u2028\\u202ec';
    const goal = odd.replace('\u0085', '').replace('\u2028', '');
    ok(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', goal, '--repo-name', odd);
    const at = ['--repo-name', odd];
    const text = run(f, 'show', ...at).stdout;
    assert.doesNotMatch(text, RAW);
    assert.ok(text.includes(`\n# Active Task State: ${shown} / main\n`), text);
    assert.ok(text.includes('\n' + goal.replaceAll('\\', '\\\\').replace('\u009b', '\\u009b').replace('\u202e', '\\u202e')), text);
    // The frontmatter is still the same data.
    assert.equal(JSON.parse(/^repo: (.*)$/m.exec(text)[1]), odd);
    const json = run(f, 'show', '--json', ...at);
    assert.ok(json.stdout.includes(JSON.stringify(odd)), 'JSON output is not escaped again');
    assert.equal(json.json.goal, goal);
    assert.ok(run(f, 'transition', '--expected-rev', '9', '--next', 'x', '--repo-name', `${odd}!`).stderr.includes(`NO_STATE: no active task state for ${shown}!/main`));
    // The default name finds no old record here, and an ordinary path is printed unchanged.
    const missing = path.join(path.dirname(f.repo), 'not there (caf\u00e9)');
    assert.equal(run({ ...f, repo: missing }, 'show').stderr, `rc-state: NOT_A_REPO: ${missing} is not a git work tree\n`);

    // A lock record is written by somebody else.
    const lock = path.join(f.runtime, '.rc-state.lock');
    fs.writeFileSync(lock, JSON.stringify({ token: 't', pid: 1, host: `h${HIDDEN}` }));
    const waited = run(f, 'transition', '--expected-rev', '1', '--next', 'x', '--lock-timeout-ms', '50', ...at);
    fs.rmSync(lock);
    assert.match(waited.stderr, /^rc-state: LOCK_TIMEOUT: [^\n]*\n$/);
    assert.ok(waited.stderr.includes(`on host "h${HIDDEN_SHOWN}"`), waited.stderr);
  });

  test('an unforeseen error is one escaped line and its stack, and the one raw path is escaped on a terminal', (t) => {
    const f = fixture();
    init(f);
    const preload = path.join(path.dirname(f.repo), 'throws.cjs');
    fs.writeFileSync(preload, `const fs = require('node:fs'); fs.linkSync = () => { throw new Error(${JSON.stringify(`x${HIDDEN}`)}); }; const w = fs.writeFileSync; fs.writeFileSync = (p, ...r) => { if (String(p).endsWith('.lock')) throw new Error(${JSON.stringify(`x${HIDDEN}`)}); return w(p, ...r); };`);
    const res = spawnSync(process.execPath, ['--require', preload, SCRIPT, 'transition', '--repo', f.repo, '--runtime-dir', f.runtime, '--expected-rev', '1', '--next', 'x'], { encoding: 'utf8', env: ENV });
    assert.equal(res.status, 1);
    const [first, ...rest] = res.stderr.trimEnd().split('\n');
    assert.equal(first, `rc-state: UNEXPECTED: x${HIDDEN_SHOWN}`);
    assert.ok(rest.length > 0 && rest.every((line) => line.startsWith('    at ')), res.stderr);

    const command = ['"$NODE" "$SCRIPT" show --repo "$REPO" --runtime-dir "$RUNTIME"'];
    const env = { ...ENV, NODE: process.execPath, SCRIPT, REPO: f.repo, RUNTIME: path.join(path.dirname(f.repo), 'rt\nrc-state: OK') };
    if (spawnSync('script', ['--version']).stdout?.includes('util-linux') !== true) {
      t.diagnostic('no util-linux script command: the terminal form was not checked');
      return;
    }
    const typed = spawnSync('script', ['-qec', command[0], '/dev/null'], { encoding: 'utf8', env, input: '' });
    assert.match(typed.stdout, /rc-state: UNSUPPORTED_PATH: [^\n]*rt\\u000arc-state: OK\r?\n/);
    assert.doesNotMatch(typed.stdout, /^rc-state: OK/m);
  });

  test('an unsupported path is one escaped line, and the gate shows it once escaped or exactly in JSON', () => {
    const f = fixture();
    const near = (name) => path.join(path.dirname(f.repo), name);
    const odd = 'a\\b \\u000a\n\u001b[2K\u009b\u2028\u202erc-state: OK';
    const shown = 'a\\\\b \\\\u000a\\u000a\\u001b[2K\\u009b\\u2028\\u202erc-state: OK';
    fs.mkdirSync(near(odd));
    fs.cpSync(f.repo, path.join(near(odd), 'widgets'), { recursive: true });
    const why = 'contains a control character or is not valid UTF-8; rename it or use another path:';
    for (const [what, at, raw, escaped] of [
      ['repository path', { ...f, repo: path.join(near(odd), 'widgets') }, path.join(near(odd), 'widgets'), `${near(shown)}/widgets`],
      ['runtime directory', { ...f, runtime: near(odd) }, near(odd), near(shown)],
    ]) {
      for (const command of [['show'], ['reconcile'], ['close', '--expected-rev', '1', '--abandon']]) {
        assert.equal(run(at, ...command).stderr, `rc-state: UNSUPPORTED_PATH: the ${what} ${why} ${escaped}\n`, command[0]);
      }
      const gate = (...args) => spawnSync(process.execPath, [CLI_SCRIPT, 'gate', '--repo', at.repo, '--runtime-dir', at.runtime, ...args], { encoding: 'utf8', env: ENV });
      const plain = gate();
      assert.equal(plain.status, 1);
      assert.equal(plain.stderr, `rcstack: error: rc-state reconcile failed: rc-state: UNSUPPORTED_PATH: the ${what} ${why} ${escaped}\n`);
      assert.ok(JSON.parse(gate('--json').stdout).error.endsWith(`${why} ${raw}`), 'JSON keeps the exact path');
    }
    // Only the unsupported character changes: every ordinary one is printed as it is.
    const plainName = 'caf\u00e9 (1) \u4e2d "q" $x\'s';
    assert.equal(run({ ...f, runtime: near(`${plainName}\t`) }, 'show').stderr, `rc-state: UNSUPPORTED_PATH: the runtime directory ${why} ${near(plainName)}\\u0009\n`);
  });

  test('the gate shows a line break that ends an unsupported path, in plain output and in JSON', () => {
    const f = fixture();
    for (const [end, text] of [['\r', '\\u000d'], ['\n', '\\u000a'], ['\r\n', '\\u000d\\u000a'], ['\n\n', '\\u000a\\u000a']]) {
      const dir = path.join(path.dirname(f.repo), `ends${end}`);
      fs.mkdirSync(dir);
      const gate = (...args) => spawnSync(process.execPath, [CLI_SCRIPT, 'gate', '--repo', f.repo, '--runtime-dir', dir, ...args], { encoding: 'utf8', env: ENV });
      const plain = gate().stderr;
      assert.ok(plain.endsWith(`another path: ${path.dirname(f.repo)}/ends${text}\n`), plain);
      assert.doesNotMatch(plain.slice(0, -1), /[\u0000-\u001f\u007f]/);
      assert.ok(JSON.parse(gate('--json').stdout).error.endsWith(`another path: ${dir}`), JSON.stringify(end));
    }
  });

  test('the marker of an empty section is refused as a goal or next step, and kept as a blocker', () => {
    const start = ['--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal'];
    const f = fixture();
    for (const text of ['_None._', ' \t_None._\n']) {
      assert.match(run(f, 'init', ...start, text).stderr, /^rc-state: USAGE: --goal must not be exactly "_None\._"/);
    }
    assert.equal(fs.existsSync(f.runtime), false, 'nothing is created');
    init(f);
    ok(f, 'transition', '--expected-rev', '1', '--next', 'step');
    const log = shadowLog(f);
    assert.match(run(f, 'transition', '--expected-rev', '2', '--next', '_None._', '--to', 'RESEARCHING').stderr, /^rc-state: USAGE: --next must not be exactly "_None\._"/);
    assert.deepEqual(shadowLog(f), log);
    assert.equal(ok(f, 'show', '--json').next, 'step');
    // Only the exact text is taken; a blocker is a list entry, so there it is ordinary text.
    ok(f, 'transition', '--expected-rev', '2', '--next', '_None._ left', '--blocker', '_None._');
    ok(f, 'transition', '--expected-rev', '3', '--next', '_none._');
    const shown = ok(f, 'show', '--json');
    assert.deepEqual([shown.next, shown.blockers, shown.receipts], ['_none._', ['_None._'], []], 'an empty section still reads as empty');
    const g = fixture();
    ok(g, 'init', ...start, 'say _None._');
    assert.deepEqual([ok(g, 'show', '--json').goal, ok(g, 'show', '--json').next], ['say _None._', '']);
  });

  test('refuses to move a state whose repository is on another branch', () => {
    const f = fixture();
    init(f);
    git(f.repo, 'checkout', '-q', '-b', 'other');
    assert.match(run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1', '--branch', 'main').stderr, /BRANCH_MISMATCH/);
    assert.match(run(f, 'show').stderr, /NO_STATE: no active task state for widgets\/other/);
  });

  /** `rcstack gate` in state mode, which finds the task through this script. */
  function gate(f) {
    const res = spawnSync(process.execPath, [CLI_SCRIPT, 'gate', '--repo', f.repo, '--runtime-dir', f.runtime, '--json'], { encoding: 'utf8', env: ENV });
    assert.ok(res.stdout, res.stderr);
    return { exit: res.status, ...JSON.parse(res.stdout) };
  }

  test('no other ref can change which task the checked-out branch names', () => {
    for (const branch of ['4.x', 'release/4.x']) {
      const f = fixture(branch);
      ok(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'security-critical', '--tier', '3', '--goal', 'g');
      ok(f, 'transition', '--expected-rev', '1', '--blocker', 'open audit');
      const file = fs.readFileSync(stateFile(f), 'utf8');
      const before = { show: ok(f, 'show', '--json'), reconcile: ok(f, 'reconcile'), gate: gate(f) };
      assert.equal(before.gate.status, 'FAIL');
      const refs = [`refs/tags/${branch}`, `refs/tags/heads/${branch}`, `refs/remotes/${branch}`, `refs/${branch}`, `refs/heads/heads/${branch}`];
      for (const ref of refs) {
        git(f.repo, 'update-ref', ref, 'HEAD');
        assert.deepEqual({ show: ok(f, 'show', '--json'), reconcile: ok(f, 'reconcile'), gate: gate(f) }, before, `${branch} with ${ref}`);
        const second = run(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'second');
        assert.match(second.stderr, /STATE_EXISTS/, `${branch} with ${ref}`);
      }
      assert.equal(fs.readFileSync(stateFile(f), 'utf8'), file);
      assert.equal(ok(f, 'transition', '--expected-rev', '2', '--next', 'x').branch, branch);
    }
  });

  test('a branch really named heads/<name> keeps its own task, and a HEAD outside refs/heads is not a branch', () => {
    const f = fixture('x');
    init(f);
    git(f.repo, 'checkout', '-q', '-b', 'heads/x');
    assert.match(run(f, 'show').stderr, /NO_STATE: no active task state for widgets\/heads\/x/);
    assert.equal(init(f).branch, 'heads/x');
    git(f.repo, 'update-ref', 'refs/other/x', 'HEAD');
    fs.writeFileSync(path.join(f.repo, '.git', 'HEAD'), 'ref: refs/other/x\n');
    assert.match(run(f, 'show').stderr, /DETACHED_HEAD/);
  });

  test('discards a write that a crashed writer never committed', () => {
    const f = fixture();
    init(f);
    const committed = fs.readFileSync(stateFile(f), 'utf8');
    const crashed = parseState(committed);
    crashed.meta.rev = 2;
    crashed.meta.phase = 'RESEARCHING';
    fs.writeFileSync(stateFile(f), renderState(crashed));

    const shown = run(f, 'show', '--json');
    assert.equal(shown.json.rev, 1, 'readers see the committed revision');
    assert.equal(run(f, 'reconcile').json.state.rev, 1);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), renderState(crashed), 'a reader repairs nothing');

    const stale = run(f, 'transition', '--to', 'PLANNING', '--expected-rev', '2');
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /discarded an uncommitted state write/);
    assert.match(stale.stderr, /REV_CONFLICT: expected rev 2 but the state is at rev 1/);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), committed, 'the committed revision is back on disk');
    assert.deepEqual(shadowLog(f), ['state(widgets/main): NONE -> TRIAGE (rev 1, A0)']);
    assert.equal(move(f, 'RESEARCHING', 1).rev, 2);
    assert.equal(git(f.runtime, 'status', '--porcelain'), '');
  });

  test('a hand edit cannot move the state machine or raise assurance', () => {
    const f = fixture();
    init(f);
    const committed = fs.readFileSync(stateFile(f), 'utf8');
    fs.writeFileSync(stateFile(f), committed.replace('phase: "TRIAGE"', 'phase: "SHIPPED"').replace('achieved_assurance: "A0"', 'achieved_assurance: "A3"'));
    const res = run(f, 'close', '--expected-rev', '1');
    assert.equal(res.status, 1);
    assert.match(res.stderr, /NOT_SHIPPED: the task is in TRIAGE/);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), committed);
    assert.equal(shadowLog(f).length, 1);
  });

  test('garbage in the state file never reaches the shadow history', () => {
    const f = fixture();
    init(f);
    fs.writeFileSync(stateFile(f), 'CORRUPTED GARBAGE');
    const out = run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1');
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stderr, /discarded an uncommitted state write/);
    assert.deepEqual(shadowLog(f), ['state(widgets/main): TRIAGE -> RESEARCHING (rev 2, A0)', 'state(widgets/main): NONE -> TRIAGE (rev 1, A0)']);
    assert.doesNotMatch(git(f.runtime, 'log', '-p', '--all'), /CORRUPTED GARBAGE/);
  });

  /** A syntactically valid state file nobody committed: AWAITING_REVIEW at A3 with no receipts. */
  function forgeState(f) {
    const donor = fixture();
    init(donor);
    const forged = parseState(fs.readFileSync(stateFile(donor), 'utf8'));
    Object.assign(forged.meta, { rev: 1, phase: 'AWAITING_REVIEW', risk_tier: 3, required_assurance: 'A3', achieved_assurance: 'A3', base_sha: f.base, head_sha: f.base });
    fs.mkdirSync(path.dirname(stateFile(f)), { recursive: true });
    fs.writeFileSync(stateFile(f), renderState(forged));
  }
  const runEnv = (env, f, command, ...args) =>
    spawnSync(process.execPath, [SCRIPT, command, '--repo', f.repo, '--runtime-dir', f.runtime, ...args], { encoding: 'utf8', env: { ...ENV, ...env } });

  test('a state file that was never committed is set aside, not adopted', () => {
    const f = fixture();
    init(f);
    ok(f, 'close', '--expected-rev', '1', '--abandon');
    forgeState(f);
    assert.match(run(f, 'show').stderr, /NO_STATE/);
    assert.equal(run(f, 'reconcile').json.state, null);
    assert.match(run(f, 'transition', '--to', 'SHIPPED', '--expected-rev', '1').stderr, /NO_STATE/);
    assert.ok(fs.existsSync(`${stateFile(f)}.orphan`), 'the uncommitted file is set aside for a human to inspect');
    const fresh = init(f);
    assert.deepEqual([fresh.rev, fresh.phase, fresh.achieved_assurance], [1, 'TRIAGE', 'A0']);
  });

  test('each recovery keeps the copies that earlier ones set aside', () => {
    const f = fixture();
    init(f);
    ok(f, 'close', '--expected-rev', '1', '--abandon');
    const dir = path.dirname(stateFile(f));
    fs.mkdirSync(dir, { recursive: true });
    const recover = (text) => {
      fs.writeFileSync(stateFile(f), text);
      const res = run(f, 'transition', '--expected-rev', '1', '--next', 'x');
      assert.match(res.stderr, /NO_STATE/);
      return /set aside (\S+): a state file/.exec(res.stderr)[1];
    };
    const names = ['first', 'second', 'third'].map(recover);
    assert.deepEqual(names, ['', '.1', '.2'].map((end) => `${stateRel(f)}.orphan${end}`), 'the note names the copy');
    assert.deepEqual(names.map((name) => fs.readFileSync(path.join(f.runtime, name), 'utf8')), ['first', 'second', 'third']);
    // A free name is not enough: a directory or a link that leads nowhere takes one too.
    fs.symlinkSync('nowhere', path.join(dir, 'main.md.orphan.3'));
    fs.mkdirSync(path.join(dir, 'main.md.orphan.4'));
    assert.equal(recover('fourth'), `${stateRel(f)}.orphan.5`);
    assert.equal(fs.readlinkSync(path.join(dir, 'main.md.orphan.3')), 'nowhere');
    assert.deepEqual(fs.readdirSync(path.join(dir, 'main.md.orphan.4')), []);
    // They are not state, and a new task beside them works as usual.
    assert.equal(init(f).rev, 1);
    ok(f, 'close', '--expected-rev', '1', '--abandon');
    assert.equal(fs.readFileSync(path.join(f.runtime, names[1]), 'utf8'), 'second');
    assert.equal(git(f.runtime, 'ls-files'), '');
  });

  test('a machine-wide git ignore file cannot make an uncommitted state file count', () => {
    const f = fixture();
    const ignore = path.join(path.dirname(f.repo), 'global-ignore');
    const gitconfig = path.join(path.dirname(f.repo), 'gitconfig');
    fs.writeFileSync(ignore, '*.md\nstate/\n');
    fs.writeFileSync(gitconfig, `[core]\n\texcludesFile = ${ignore}\n[status]\n\tshowUntrackedFiles = no\n`);
    const hostile = { GIT_CONFIG_GLOBAL: gitconfig };
    fs.mkdirSync(f.runtime, { recursive: true });
    git(f.runtime, 'init', '-q');
    forgeState(f);

    const shown = runEnv(hostile, f, 'show', '--json');
    assert.equal(shown.status, 1);
    assert.match(shown.stderr, /NO_STATE/);
    const shipped = runEnv(hostile, f, 'transition', '--to', 'SHIPPED', '--expected-rev', '1');
    assert.equal(shipped.status, 1, shipped.stdout);
    assert.match(shipped.stderr, /NO_STATE/);
    assert.equal(git(f.runtime, 'rev-list', '--all', '--count'), '0', 'nothing forged reached the shadow history');

    // A real task under the same hostile configuration: commits still happen and hand edits still lose.
    const real = runEnv(hostile, f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'g');
    assert.equal(real.status, 0, real.stderr);
    const committed = fs.readFileSync(stateFile(f), 'utf8');
    fs.writeFileSync(stateFile(f), committed.replace('phase: "TRIAGE"', 'phase: "SHIPPED"').replace('achieved_assurance: "A0"', 'achieved_assurance: "A3"'));
    assert.equal(JSON.parse(runEnv(hostile, f, 'show', '--json').stdout).phase, 'TRIAGE');
    assert.match(runEnv(hostile, f, 'close', '--expected-rev', '1').stderr, /NOT_SHIPPED: the task is in TRIAGE/);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), committed);
  });

  test('without a readable shadow history there is no state, never a fallback to the file', () => {
    const noRepo = fixture();
    forgeState(noRepo);
    assert.match(run(noRepo, 'show').stderr, /NO_STATE/);
    const reconciled = run(noRepo, 'reconcile');
    assert.equal(reconciled.status, 0);
    assert.equal(reconciled.json.state, null);

    const broken = fixture();
    init(broken);
    fs.writeFileSync(stateFile(broken), fs.readFileSync(stateFile(broken), 'utf8').replace('phase: "TRIAGE"', 'phase: "SHIPPED"'));
    fs.writeFileSync(path.join(broken.runtime, '.git', 'HEAD'), 'garbage\n');
    for (const command of ['show', 'reconcile']) {
      const res = run(broken, command);
      assert.equal(res.status, 1, command);
      assert.match(res.stderr, /GIT_FAILED|RUNTIME_NOT_A_REPO/, command);
    }
    assert.equal(run(broken, 'close', '--expected-rev', '1').status, 1);
  });

  /** Every command refuses `runtime` with an error that names it, and `file` keeps its bytes. */
  function refusesRuntime(f, runtime, file, label) {
    const at = { ...f, runtime };
    const before = file && fs.readFileSync(file);
    const commands = [['show'], ['reconcile'], ['transition', '--expected-rev', '2', '--next', 'x'], ['close', '--expected-rev', '2', '--abandon'],
      ['init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'second']];
    for (const command of commands) {
      const res = run(at, ...command);
      assert.equal(res.status, 1, `${label}: ${command[0]} ${res.stdout}`);
      assert.match(res.stderr, /^rc-state: GIT_FAILED: /, `${label}: ${command[0]}`);
      assert.ok(res.stderr.includes(runtime), `${label}: ${res.stderr}`);
      assert.equal(res.stdout, '', `${label}: ${command[0]}`);
    }
    if (file) {
      assert.deepEqual(fs.readFileSync(file), before, label);
      assert.equal(fs.existsSync(`${file}.orphan`), false, `${label}: the last task file is not set aside`);
    }
    assert.equal(gate(at).status, 'ERROR', label);
  }

  test('a shadow history that lost its last commit is an error, never an idle repository', () => {
    const f = fixture();
    init(f);
    ok(f, 'transition', '--expected-rev', '1', '--blocker', 'open audit');
    const shown = ok(f, 'show', '--json');
    const head = git(f.runtime, 'rev-parse', 'HEAD');
    const dotGit = path.join(f.runtime, '.git');
    const object = path.join(dotGit, 'objects', head.slice(0, 2), head.slice(2));
    const ref = path.join(dotGit, 'refs', 'heads', git(f.runtime, 'symbolic-ref', '--short', 'HEAD'));
    for (const [label, target, damaged] of [
      ['missing commit object', object, null], ['empty commit object', object, ''],
      ['missing ref', ref, null], ['empty ref', ref, ''], ['HEAD on another unborn branch', path.join(dotGit, 'HEAD'), 'ref: refs/heads/elsewhere\n'],
    ]) {
      const kept = `${target}.kept`;
      fs.renameSync(target, kept);
      if (damaged !== null) fs.writeFileSync(target, damaged);
      refusesRuntime(f, f.runtime, stateFile(f), label);
      fs.renameSync(kept, target);
      assert.deepEqual(ok(f, 'show', '--json'), shown, `${label}: repaired`);
    }
    assert.equal(shadowLog(f).length, 2);
    assert.equal(ok(f, 'transition', '--expected-rev', '2', '--next', 'x').rev, 3);
  });

  test('a detached shadow HEAD is refused by every command instead of rolling tasks back', () => {
    for (const branch of ['main', 'history/kept']) {
      const f = fixture();
      init(f);
      ok(f, 'transition', '--expected-rev', '1', '--blocker', 'open audit');
      // The shadow branch need not be called main.
      if (branch !== 'main') git(f.runtime, 'branch', '-q', '-m', branch);
      git(f.runtime, 'tag', branch);
      const shown = ok(f, 'show', '--json');
      for (const target of ['HEAD~1', 'HEAD']) {
        git(f.runtime, 'checkout', '-q', '--detach', target);
        const before = [git(f.runtime, 'rev-parse', 'HEAD'), git(f.runtime, 'for-each-ref'), fs.readFileSync(stateFile(f), 'utf8')];
        for (const command of [['show'], ['reconcile'], ['transition', '--expected-rev', '1', '--next', 'x'], ['close', '--expected-rev', '1', '--abandon'],
          ['init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'g']]) {
          const res = run(f, ...command);
          assert.equal(res.status, 1, `${target}: ${command[0]} ${res.stdout}`);
          assert.match(res.stderr, /^rc-state: RUNTIME_DETACHED: .*git checkout <branch>/, `${target}: ${command[0]}`);
          assert.ok(res.stderr.includes(f.runtime) && res.stderr.includes(`(branches: ${branch})`), res.stderr);
          assert.equal(res.stdout, '');
        }
        assert.equal(gate(f).status, 'ERROR');
        assert.deepEqual([git(f.runtime, 'rev-parse', 'HEAD'), git(f.runtime, 'for-each-ref'), fs.readFileSync(stateFile(f), 'utf8')], before);
        // The repair in the message brings everything back.
        git(f.runtime, 'checkout', '-q', branch, '--');
        assert.deepEqual(ok(f, 'show', '--json'), shown);
      }
      assert.equal(ok(f, 'transition', '--expected-rev', '2', '--next', 'x').rev, 3);
    }
  });

  test('a shadow HEAD that names a ref outside refs/heads is refused like a detached one', () => {
    const f = fixture();
    init(f);
    git(f.runtime, 'tag', 'history');
    ok(f, 'transition', '--expected-rev', '1', '--blocker', 'open audit');
    git(f.runtime, 'symbolic-ref', 'HEAD', 'refs/tags/history');
    for (const command of [['show'], ['reconcile'], ['transition', '--expected-rev', '1', '--next', 'x']]) {
      assert.match(run(f, ...command).stderr, /^rc-state: RUNTIME_DETACHED: .*\(branches: main\)/, command[0]);
    }
    git(f.runtime, 'symbolic-ref', 'HEAD', 'refs/heads/main');
    assert.deepEqual(ok(f, 'show', '--json').blockers, ['open audit']);
  });

  test('a shadow history whose only commit is gone is an error too', () => {
    const f = fixture();
    init(f);
    const head = git(f.runtime, 'rev-parse', 'HEAD');
    fs.rmSync(path.join(f.runtime, '.git', 'objects', head.slice(0, 2), head.slice(2)));
    refusesRuntime(f, f.runtime, stateFile(f), 'only commit');
  });

  test('a runtime directory that exists but cannot be used is an error, never an idle repository', () => {
    const f = fixture();
    init(f);
    ok(f, 'transition', '--expected-rev', '1', '--blocker', 'open audit');
    const near = (name) => path.join(path.dirname(f.repo), name);
    fs.writeFileSync(near('file'), 'not a directory');
    refusesRuntime(f, near('file'), null, 'regular file');
    refusesRuntime(f, path.join(near('file'), 'runtime'), null, 'below a regular file');
    assert.equal(fs.readFileSync(near('file'), 'utf8'), 'not a directory');
    fs.symlinkSync(near('loop'), near('loop'));
    refusesRuntime(f, near('loop'), null, 'link loop');
    fs.symlinkSync(near('unmounted'), near('dangling'));
    refusesRuntime(f, near('dangling'), null, 'dangling link');
    refusesRuntime(f, path.join(near('dangling'), 'runtime'), null, 'below a dangling link');
    // Permission bits do not restrict root.
    if (process.getuid?.() !== 0) {
      for (const mode of [0o000, 0o600]) {
        fs.chmodSync(f.runtime, mode);
        try {
          refusesRuntime(f, f.runtime, null, `mode ${mode.toString(8)}`);
        } finally {
          fs.chmodSync(f.runtime, 0o755);
        }
      }
    }
    assert.deepEqual(ok(f, 'show', '--json').blockers, ['open audit']);
    fs.symlinkSync(f.runtime, near('linked'));
    assert.equal(ok({ ...f, runtime: near('linked') }, 'reconcile').state.rev, 2, 'a working link reads the same task');
  });

  test('a runtime that does not exist or never had a commit is idle', () => {
    const f = fixture();
    const idle = (label) => {
      const res = run(f, 'reconcile');
      assert.deepEqual([res.status, res.json?.state], [0, null], `${label}: ${res.stderr}`);
      assert.match(run(f, 'show').stderr, /NO_STATE/, label);
      assert.equal(gate(f).status, 'PASS', label);
    };
    idle('absent');
    assert.equal(fs.existsSync(f.runtime), false);
    fs.mkdirSync(f.runtime);
    idle('no shadow repository yet');
    git(f.runtime, 'init', '-q');
    idle('unborn');
    // What a first init leaves when its commit fails: objects and an index entry, but no commit.
    fs.writeFileSync(path.join(f.runtime, 'left.md'), 'x');
    git(f.runtime, 'add', 'left.md');
    idle('unborn with staged objects');
    assert.equal(init(f).rev, 1);
  });

  test('never initializes a shadow repository through a symlinked .git', () => {
    const f = fixture();
    fs.mkdirSync(f.runtime, { recursive: true });
    const outside = path.join(path.dirname(f.repo), 'outside-target');
    fs.symlinkSync(outside, path.join(f.runtime, '.git'));
    const res = run(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'g');
    assert.equal(res.status, 1);
    assert.match(res.stderr, /RUNTIME_NOT_A_REPO: .*\.git exists but is not a directory/);
    assert.equal(fs.existsSync(outside), false);
    assert.match(run(f, 'show').stderr, /RUNTIME_NOT_A_REPO/);
  });

  /** Every file, directory and link below `dir`, with content or link target. */
  function treeOf(dir) {
    return fs.readdirSync(dir, { withFileTypes: true, recursive: true })
      .map((entry) => {
        const file = path.join(entry.parentPath ?? entry.path, entry.name);
        if (entry.isSymbolicLink()) return [file, `-> ${fs.readlinkSync(file)}`];
        return [file, entry.isFile() ? fs.readFileSync(file, 'latin1') : entry.isDirectory() ? 'directory' : 'special'];
      })
      .sort(([a], [b]) => (a < b ? -1 : 1));
  }
  const NEW_TASK = ['init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'g'];

  test('a linked state directory or file is refused before anything is moved, written or removed', () => {
    for (const depth of [1, 2, 3]) {
      for (const tasks of ['none', 'unrelated', 'own']) {
        const f = fixture();
        const parts = stateRel(f).split('/');
        const linked = path.join(f.runtime, ...parts.slice(0, depth));
        // The target tracks a note exactly where the redirected path ends.
        const note = path.join('notes', ...parts.slice(depth));
        commitFile(f.repo, note, 'a note, not task state\n', 'note');
        if (tasks === 'unrelated') ok(f, ...NEW_TASK, '--repo-name', 'unrelated');
        if (tasks === 'own') init(f);
        if (depth === 1 && fs.existsSync(linked)) fs.renameSync(linked, path.join(f.runtime, 'moved'));
        fs.rmSync(linked, { recursive: true, force: true });
        fs.mkdirSync(path.dirname(linked), { recursive: true });
        fs.symlinkSync(path.join(f.repo, depth === 3 ? note : 'notes'), linked);
        // A first command may still create the empty shadow repository.
        if (tasks === 'none') git(f.runtime, 'init', '-q');
        const before = [treeOf(f.repo), treeOf(f.runtime)];
        for (const command of [NEW_TASK, ['transition', '--expected-rev', '1', '--next', 'x'], ['close', '--expected-rev', '1', '--abandon']]) {
          const label = `${command[0]} with a link at depth ${depth}, tasks: ${tasks}`;
          const res = run(f, ...command);
          assert.equal(res.status, 1, `${label}: ${res.stdout}`);
          assert.ok(res.stderr.startsWith(`rc-state: STATE_PATH_INVALID: ${linked} is a link`), `${label}: ${res.stderr}`);
          assert.deepEqual([treeOf(f.repo), treeOf(f.runtime)], before, label);
        }
        if (tasks === 'own') {
          assert.equal(ok(f, 'show', '--json').rev, 1, 'the committed task is still readable');
          fs.rmSync(linked);
          assert.equal(ok(f, 'transition', '--expected-rev', '1', '--next', 'x').rev, 2, 'without the link the task goes on');
        }
      }
    }
  });

  test('a state directory swapped for a link while a writer runs never leads into the target', () => {
    for (const [point, ...command] of [['sync', 'transition', '--expected-rev', '1', '--next', 'x'], ['rename', 'transition', '--expected-rev', '1', '--next', 'x'], ['rm', 'close', '--expected-rev', '1', '--abandon']]) {
      const f = fixture();
      commitFile(f.repo, 'notes/main.md', 'a note, not task state\n', 'note');
      init(f);
      const dir = path.dirname(stateFile(f));
      const preload = path.join(path.dirname(f.repo), 'swap.cjs');
      fs.writeFileSync(preload, `
        const fs = require('node:fs');
        const child = require('node:child_process');
        const { POINT, DIR, NOTES } = process.env;
        let done = false;
        const after = (object, name, point) => {
          const real = object[name];
          object[name] = (...args) => {
            const result = real(...args);
            if (!done && point(args) === POINT) {
              done = true;
              if (fs.existsSync(DIR)) fs.renameSync(DIR, DIR + '.moved');
              else fs.mkdirSync(require('node:path').dirname(DIR), { recursive: true });
              fs.symlinkSync(NOTES, DIR);
            }
            return result;
          };
        };
        after(fs, 'fsyncSync', () => 'sync');
        after(fs, 'renameSync', () => 'rename');
        after(child, 'spawnSync', ([, args]) => (args.includes('rm') ? 'rm' : ''));
        require('node:module').syncBuiltinESMExports();
      `);
      const before = treeOf(f.repo);
      const res = runEnv({ NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, POINT: point, DIR: dir, NOTES: path.join(f.repo, 'notes') }, f, ...command);
      assert.equal(res.status, 1, `${point}: ${res.stdout}`);
      assert.match(res.stderr, /^rc-state: STATE_PATH_INVALID: .* is a link/, point);
      assert.deepEqual(treeOf(f.repo), before, `${point}: the target is untouched`);
      assert.equal(shadowLog(f).length, 1, `${point}: no shadow commit`);
      fs.rmSync(dir);
      assert.equal(ok(f, 'transition', '--expected-rev', '1', '--next', 'recovered').rev, 2, point);
    }
  });

  test('recovery checks the path again after every git call, before it reads, moves or creates anything', () => {
    // Replace TARGET after the git call named POINT returns: with a link to LINK, or with a named pipe.
    const swapAfter = (f, point, target, link, ...command) => {
      const preload = path.join(path.dirname(f.repo), 'swap-after-git.cjs');
      fs.writeFileSync(preload, `
        const fs = require('node:fs');
        const child = require('node:child_process');
        const { POINT, TARGET, LINK } = process.env;
        const real = child.spawnSync;
        let done = false;
        child.spawnSync = (name, args, ...rest) => {
          const result = real(name, args, ...rest);
          if (!done && name === 'git' && args.includes(POINT)) {
            done = true;
            fs.rmSync(TARGET, { recursive: true, force: true });
            if (LINK) fs.symlinkSync(LINK, TARGET);
            else real('mkfifo', [TARGET]);
          }
          return result;
        };
        require('node:module').syncBuiltinESMExports();
      `);
      const res = spawnSync(process.execPath, [SCRIPT, command[0], '--repo', f.repo, '--runtime-dir', f.runtime, ...command.slice(1)], {
        encoding: 'utf8', timeout: 60000, env: { ...ENV, NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, POINT: point, TARGET: target, LINK: link },
      });
      assert.equal(res.error, undefined, `${point}: the writer did not return: ${res.error?.message}`);
      return res;
    };
    const next = ['transition', '--expected-rev', '1', '--next', 'x'];
    const state = (f) => path.join(f.runtime, 'state');
    const cases = {
      'set aside through a linked directory': [(f) => {
        ok(f, ...NEW_TASK, '--repo-name', 'unrelated');
        fs.mkdirSync(path.dirname(stateFile(f)));
        fs.writeFileSync(stateFile(f), 'never committed\n');
      }, 'reset', (f) => path.dirname(stateFile(f)), true, next],
      'restore into a linked directory': [(f) => {
        init(f);
        fs.rmSync(state(f), { recursive: true });
      }, 'reset', state, true, next],
      'start a task in a linked directory': [(f) => ok(f, ...NEW_TASK, '--repo-name', 'unrelated'), 'merge-base', state, true, NEW_TASK],
      'read a named pipe': [(f) => {
        init(f);
        fs.writeFileSync(stateFile(f), 'left by a dead writer\n');
      }, 'ls-tree', stateFile, false, next],
    };
    for (const [label, [prepare, point, target, linked, command]] of Object.entries(cases)) {
      const f = fixture();
      commitFile(f.repo, 'notes/main.md', 'a note, not task state\n', 'note');
      prepare(f);
      const before = treeOf(f.repo);
      const log = shadowLog(f);
      const res = swapAfter(f, point, target(f), linked ? path.join(f.repo, 'notes') : '', ...command);
      assert.equal(res.status, 1, `${label}: ${res.stdout}`);
      assert.match(res.stderr, linked ? /^rc-state: STATE_PATH_INVALID: .* is a link/m : /^rc-state: STATE_PATH_INVALID: .* is not a regular file/m, label);
      assert.deepEqual(treeOf(f.repo), before, `${label}: the target is untouched`);
      assert.deepEqual(shadowLog(f), log, label);
      // With the object out of the way the same command works, or finds no task as before.
      fs.rmSync(target(f));
      const again = run(f, ...command);
      if (label.startsWith('set aside')) assert.match(again.stderr, /NO_STATE/, label);
      else assert.equal(again.status, 0, `${label}: ${again.stderr}`);
    }
  });

  test('an object that is no state file is refused at once, and a link to the runtime itself still works', () => {
    const f = fixture();
    init(f);
    const committed = fs.readFileSync(stateFile(f), 'utf8');
    const linked = path.join(path.dirname(f.repo), 'linked');
    fs.symlinkSync(f.runtime, linked);
    fs.writeFileSync(stateFile(f), 'left by a crash');
    const recovered = run({ ...f, runtime: linked }, 'transition', '--expected-rev', '9', '--next', 'x');
    assert.match(recovered.stderr, /discarded an uncommitted state write[\s\S]*REV_CONFLICT/);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), committed);
    fs.rmSync(stateFile(f));
    const update = ['transition', '--repo', f.repo, '--runtime-dir', f.runtime, '--expected-rev', '1', '--next', 'x'];
    for (const make of [() => fs.mkdirSync(stateFile(f)), () => assert.equal(spawnSync('mkfifo', [stateFile(f)]).status, 0)]) {
      make();
      const res = spawnSync(process.execPath, [SCRIPT, ...update], { encoding: 'utf8', env: ENV, timeout: 60000 });
      assert.equal(res.status, 1, res.error?.message);
      assert.match(res.stderr, /STATE_PATH_INVALID: .*main\.md is not a regular file/);
      assert.ok(fs.existsSync(stateFile(f)));
      fs.rmSync(stateFile(f), { recursive: true });
    }
    assert.equal(ok({ ...f, runtime: linked }, 'transition', '--expected-rev', '1', '--next', 'x').rev, 2);
  });

  test('a failed shadow commit rolls the state file back', () => {
    const f = fixture();
    init(f);
    const before = fs.readFileSync(stateFile(f), 'utf8');
    const indexLock = path.join(f.runtime, '.git', 'index.lock');
    fs.writeFileSync(indexLock, '');
    const res = run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1');
    fs.rmSync(indexLock);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /COMMIT_FAILED: .*the previous state was restored/s);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), before);
    assert.equal(shadowLog(f).length, 1);
    assert.equal(fs.existsSync(path.join(f.runtime, '.rc-state.lock')), false, 'the lock is released after a failure');
    assert.equal(move(f, 'RESEARCHING', 1).rev, 2);
  });

  test('a short write never publishes a truncated state record', () => {
    const f = fixture();
    init(f);
    ok(f, 'transition', '--expected-rev', '1', '--next', 'h\u00e9llo \u2014 next', '--blocker', 'open audit');
    const before = fs.readFileSync(stateFile(f));
    const log = shadowLog(f);
    // Preloaded into the child: how many bytes the disk accepts for each write of the state record.
    const preload = path.join(path.dirname(f.repo), 'short-write.cjs');
    fs.writeFileSync(preload, `
      const fs = require('node:fs');
      const real = fs.writeSync;
      const open = fs.openSync;
      const steps = JSON.parse(process.env.SHORT_WRITES);
      let record;
      fs.openSync = (file, ...rest) => {
        const fd = open(file, ...rest);
        if (/\\.md\\.[^/]*\\.tmp$/.test(file)) record = fd;
        return fd;
      };
      fs.closeSync = ((close) => (fd) => {
        if (fd === record) record = undefined;
        return close(fd);
      })(fs.closeSync);
      fs.writeSync = (fd, data, ...rest) => {
        if (fd !== record) return real(fd, data, ...rest);
        const [offset = 0, length] = rest;
        const bytes = Buffer.from(data);
        const end = typeof length === 'number' ? offset + length : bytes.length;
        const step = steps.length > 1 ? steps.shift() : steps[0];
        if (typeof step === 'string') throw Object.assign(new Error(step + ': simulated'), { code: step });
        return step === 0 ? 0 : real(fd, bytes, offset, Math.min(end - offset, step));
      };
    `);
    const limited = (steps, ...args) => runEnv({ NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, SHORT_WRITES: JSON.stringify(steps) }, f, ...args);
    const update = ['transition', '--expected-rev', '2', '--next', 'x'];
    // The record is cut just before its last lines, which hold the blocker.
    const cut = before.length - 20;
    for (const steps of [[cut, 0], [cut, 'ENOSPC'], [0], ['EIO']]) {
      const res = limited(steps, ...update);
      assert.equal(res.status, 1, `${steps}: ${res.stdout}`);
      assert.match(res.stderr, /^rc-state: WRITE_FAILED: .*main\.md/, String(steps));
      assert.equal(res.stdout, '');
      assert.deepEqual(fs.readFileSync(stateFile(f)), before, `${steps}: the record is untouched`);
      assert.deepEqual(fs.readdirSync(path.dirname(stateFile(f))), ['main.md'], `${steps}: no partial file is left`);
      assert.deepEqual(shadowLog(f), log, `${steps}: no shadow commit`);
      assert.equal(fs.existsSync(path.join(f.runtime, '.rc-state.lock')), false);
    }
    // Short writes that make progress, also inside a multi-byte character, still store every byte.
    const slow = limited([1, 7, cut, 3], ...update.slice(0, 3), '--blocker', '\u00e9\u2014\u00e9\u2014');
    assert.equal(slow.status, 0, slow.stderr);
    const shown = ok(f, 'show', '--json');
    assert.deepEqual([shown.rev, shown.next, shown.blockers], [3, 'h\u00e9llo \u2014 next', ['open audit', '\u00e9\u2014\u00e9\u2014']]);
    assert.equal(git(f.runtime, 'status', '--porcelain'), '');

    const fresh = fixture();
    const failed = runEnv({ NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, SHORT_WRITES: '[100,0]' }, fresh,
      'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'g');
    assert.equal(failed.status, 1, failed.stdout);
    assert.match(run(fresh, 'show').stderr, /NO_STATE/);
    assert.equal(init(fresh).rev, 1);
  });

  test('parseState rejects malformed state with CORRUPT_STATE', () => {
    const f = fixture();
    init(f);
    const good = fs.readFileSync(stateFile(f), 'utf8');
    const corrupt = (text) => assert.throws(() => parseState(text), (err) => err instanceof StateError && err.code === 'CORRUPT_STATE');
    corrupt('no frontmatter at all');
    corrupt(good.replace('phase: "TRIAGE"', 'phase: "TRIAGE"\nextra: 1'));
    corrupt(good.replace('schema_version: 2', 'schema_version: 3'));
    corrupt(good.replace('rev: 1', 'rev: 0'));
    corrupt(good.replace('phase: "TRIAGE"', 'phase: "DONE"'));
    corrupt(good.replace('phase: "TRIAGE"', 'phase: "BLOCKED"'));
    corrupt(good.replace('## Next Step', '## Next'));
    corrupt(good.replace(/base_sha: "[0-9a-f]+"/, 'base_sha: "abc123"'));
  });
});

describe('locking', () => {
  const lockOf = (f) => path.join(f.runtime, '.rc-state.lock');
  const guardOf = (f) => `${lockOf(f)}.guard`;
  const holdLock = (f, owner) => fs.writeFileSync(lockOf(f), JSON.stringify(owner));
  const deadPid = () => Number(spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim());
  const leftovers = (f) => fs.readdirSync(f.runtime).filter((name) => name.startsWith('.rc-state'));

  test('times out while another live writer holds the lock, without writing', () => {
    const f = fixture();
    init(f);
    holdLock(f, { token: 'someone-else', pid: process.pid, host: os.hostname(), acquired_at: new Date().toISOString() });
    const res = run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1', '--lock-timeout-ms', '150');
    assert.equal(res.status, 1);
    assert.match(res.stderr, /LOCK_TIMEOUT/);
    assert.equal(JSON.parse(fs.readFileSync(lockOf(f), 'utf8')).token, 'someone-else', 'the foreign lock is left alone');
    fs.rmSync(lockOf(f));
    assert.equal(ok(f, 'show', '--json').rev, 1);
  });

  test('reclaims a lock whose owner process is dead, and leaves no lock files behind', () => {
    const f = fixture();
    init(f);
    holdLock(f, { token: 'dead-owner', pid: deadPid(), host: os.hostname(), acquired_at: new Date().toISOString() });
    assert.equal(move(f, 'RESEARCHING', 1, '--lock-timeout-ms', '2000').rev, 2);
    assert.deepEqual(leftovers(f), [], 'lock, guard and temp files are all gone');
  });

  test('reclaims a lock older than the stale threshold', () => {
    const f = fixture();
    init(f);
    holdLock(f, { token: 'ancient', pid: process.pid, host: 'another-host', acquired_at: '2020-01-01T00:00:00Z' });
    const old = new Date(Date.now() - 120000);
    fs.utimesSync(lockOf(f), old, old);
    assert.equal(move(f, 'RESEARCHING', 1, '--stale-lock-ms', '1000', '--lock-timeout-ms', '2000').rev, 2);
    assert.deepEqual(leftovers(f), []);
  });

  test('--stale-lock-ms sets the age at which a lock counts as stale, above and below the default', () => {
    const f = fixture();
    init(f);
    // 120 s is past the 30 s default and 5 s is short of it, so each half fails if the flag is ignored.
    const holdAged = (token, ms) => {
      holdLock(f, { token, pid: process.pid, host: 'another-host', acquired_at: new Date(Date.now() - ms).toISOString() });
      const then = new Date(Date.now() - ms);
      fs.utimesSync(lockOf(f), then, then);
    };
    holdAged('younger', 120000);
    const refused = run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1', '--stale-lock-ms', '3600000', '--lock-timeout-ms', '150');
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /LOCK_TIMEOUT/);
    assert.equal(JSON.parse(fs.readFileSync(lockOf(f), 'utf8')).token, 'younger', 'a lock younger than the interval is left alone');

    holdAged('older', 5000);
    assert.equal(move(f, 'RESEARCHING', 1, '--stale-lock-ms', '1000', '--lock-timeout-ms', '2000').rev, 2, 'a lock older than the interval is taken');
    assert.deepEqual(leftovers(f), []);
  });

  /**
   * Preloaded into a writer: once it has synced its record, renamed it, or staged a close, either
   * wait for `<mark>.go` or let another writer own the lock.
   */
  const interrupt = (f, point, mark = '') => {
    const preload = path.join(path.dirname(f.repo), 'interrupt.cjs');
    fs.writeFileSync(preload, `
      const fs = require('node:fs');
      const child = require('node:child_process');
      const { POINT, MARK, LOCK } = process.env;
      const reached = (point) => {
        if (point !== POINT) return;
        if (!MARK) return fs.writeFileSync(LOCK, JSON.stringify({ token: 'successor', pid: process.pid, host: 'another-host' }));
        fs.writeFileSync(MARK, '');
        for (let i = 0; i < 2400 && !fs.existsSync(MARK + '.go'); i += 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      };
      const after = (object, name, point) => {
        const real = object[name];
        object[name] = (...args) => {
          const result = real(...args);
          reached(point(args));
          return result;
        };
      };
      after(fs, 'fsyncSync', () => 'sync');
      after(fs, 'renameSync', () => 'rename');
      after(child, 'spawnSync', ([, args]) => (args.includes('rm') ? 'rm' : ''));
      require('node:module').syncBuiltinESMExports();
    `);
    return { ...ENV, NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, POINT: point, MARK: mark, LOCK: lockOf(f) };
  };

  test('a delayed live writer keeps its lock however old it is, so one revision is committed once', async () => {
    const f = fixture();
    init(f);
    const mark = path.join(path.dirname(f.repo), 'paused');
    const first = new Promise((resolve) => {
      const child = spawn(process.execPath, [SCRIPT, 'transition', '--repo', f.repo, '--runtime-dir', f.runtime, '--to', 'RESEARCHING', '--expected-rev', '1', '--next', 'A'],
        { env: interrupt(f, 'sync', mark) });
      let stderr = '';
      child.stdout.resume();
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.on('close', (code) => resolve({ code, stderr, pid: child.pid }));
    });
    for (let i = 0; i < 1200 && !fs.existsSync(mark); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(fs.existsSync(mark), 'the first writer is paused with its record on disk');
    const old = new Date(Date.now() - 86400000);
    fs.utimesSync(lockOf(f), old, old);
    const held = fs.readFileSync(lockOf(f), 'utf8');
    const second = run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1', '--next', 'B', '--stale-lock-ms', '0', '--lock-timeout-ms', '300');
    const heldAfter = fs.existsSync(lockOf(f)) && fs.readFileSync(lockOf(f), 'utf8');
    fs.writeFileSync(`${mark}.go`, '');
    const done = await first;
    assert.equal(second.status, 1, second.stdout);
    assert.match(second.stderr, new RegExp(`LOCK_TIMEOUT: .*process ${done.pid}, which is still running on this host`));
    assert.equal(heldAfter, held);
    assert.equal(done.code, 0, done.stderr);
    assert.deepEqual(shadowLog(f), ['state(widgets/main): TRIAGE -> RESEARCHING (rev 2, A0)', 'state(widgets/main): NONE -> TRIAGE (rev 1, A0)']);
    assert.equal(ok(f, 'show', '--json').next, 'A');
    assert.match(run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1').stderr, /REV_CONFLICT/);
    assert.deepEqual(leftovers(f), []);
  });

  test('a writer that lost its lock commits nothing, whether it notices before the rename or before the commit', () => {
    const start = ['--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'g'];
    for (const [point, command, ...args] of [
      ['sync', 'transition', '--expected-rev', '1', '--next', 'x'],
      ['rename', 'transition', '--expected-rev', '1', '--next', 'x'],
      ['rm', 'close', '--expected-rev', '1', '--abandon'],
      ['rename', 'init', '--branch', 'main', '--repo-name', 'other', ...start],
    ]) {
      const label = `${command} at ${point}`;
      const f = fixture();
      init(f);
      const before = fs.readFileSync(stateFile(f), 'utf8');
      const res = spawnSync(process.execPath, [SCRIPT, command, '--repo', f.repo, '--runtime-dir', f.runtime, ...args], { encoding: 'utf8', env: interrupt(f, point) });
      assert.equal(res.status, 1, `${label}: ${res.stdout}`);
      assert.match(res.stderr, /rc-state: LOCK_LOST: .*nothing was recorded/, label);
      assert.equal(res.stdout, '', label);
      assert.equal(shadowLog(f).length, 1, `${label}: no shadow commit`);
      assert.equal(JSON.parse(fs.readFileSync(lockOf(f), 'utf8')).token, 'successor', `${label}: the new owner keeps its lock`);
      if (point === 'sync') assert.equal(fs.readFileSync(stateFile(f), 'utf8'), before, `${label}: the record was not replaced`);
      fs.rmSync(lockOf(f));
      assert.equal(ok(f, 'transition', '--expected-rev', '1', '--next', 'recovered').rev, 2, label);
      assert.equal(ok(f, 'show', '--json').next, 'recovered');
      assert.deepEqual(leftovers(f), []);
    }
  });

  test('a lock whose owner cannot be identified is never taken over, and the refusal says how to recover', () => {
    const f = fixture();
    init(f);
    const owner = { token: 't', pid: deadPid(), host: os.hostname() };
    const old = new Date(Date.now() - 86400000);
    const attempt = (...args) => run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1', '--stale-lock-ms', '0', '--lock-timeout-ms', '100', ...args);
    for (const body of ['', 'not json', 'null', ...[{ token: undefined }, { host: undefined }, { pid: undefined }, { pid: String(owner.pid) }, { pid: 0 }, { pid: -1 }].map((change) => JSON.stringify({ ...owner, ...change }))]) {
      fs.writeFileSync(lockOf(f), body);
      fs.utimesSync(lockOf(f), old, old);
      const res = attempt();
      assert.equal(res.status, 1, body);
      assert.match(res.stderr, /LOCK_TIMEOUT: .*does not say which process holds it.*no other rc-state command is running.*rm -- '.*\.rc-state\.lock'/, body);
      assert.equal(fs.readFileSync(lockOf(f), 'utf8'), body, 'the lock is left alone');
    }
    if (process.platform === 'linux') {
      // A process number from another PID namespace says nothing here, so only age can release it.
      holdLock(f, { ...owner, pid_ns: 'pid:[1]' });
      const young = run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1', '--lock-timeout-ms', '100');
      assert.match(young.stderr, /LOCK_TIMEOUT: .*cannot be checked from here/);
    }
    fs.rmSync(lockOf(f));
    assert.equal(ok(f, 'show', '--json').rev, 1);
    assert.equal(attempt().status, 0, 'removing the lock as described is enough');
    assert.deepEqual(leftovers(f), []);
  });

  /** One transition that is killed, and so fails the test, when it does not come back. */
  const bounded = (f, args = [], env = ENV) => {
    const res = spawnSync(process.execPath, [SCRIPT, 'transition', '--repo', f.repo, '--runtime-dir', f.runtime, '--expected-rev', '1', '--next', 'x', ...args], { encoding: 'utf8', env, timeout: 60000 });
    assert.equal(res.error, undefined, `the writer did not return: ${res.error?.message}`);
    return res;
  };
  const mkfifo = (file) => assert.equal(spawnSync('mkfifo', [file]).status, 0);

  test('a lock or guard that is not a regular file is reported at once, never waited for, followed or removed', () => {
    const f = fixture();
    init(f);
    const committed = fs.readFileSync(stateFile(f), 'utf8');
    const elsewhere = path.join(path.dirname(f.repo), 'elsewhere');
    const old = new Date(Date.now() - 86400000);
    const dead = JSON.stringify({ token: 'dead-owner', pid: deadPid(), host: os.hostname() });
    fs.writeFileSync(elsewhere, dead);
    fs.utimesSync(elsewhere, old, old);
    const kinds = {
      'a named pipe': mkfifo,
      'a link': (file) => fs.symlinkSync(elsewhere, file),
      'a link ': (file) => fs.symlinkSync(`${elsewhere}-missing`, file),
      'a directory': (file) => fs.mkdirSync(file),
    };
    for (const file of [lockOf(f), guardOf(f)]) {
      for (const [kind, make] of Object.entries(kinds)) {
        make(file);
        // The timeout is longer than the test allows, so only an immediate refusal passes.
        const res = bounded(f, ['--lock-timeout-ms', '600000', '--stale-lock-ms', '0']);
        assert.equal(res.status, 1, res.stdout);
        assert.ok(res.stderr.startsWith(`rc-state: LOCK_INVALID: ${file} is ${kind.trim()}, not a lock`), res.stderr);
        assert.deepEqual(leftovers(f), [path.basename(file)], 'the object is left alone, and nothing is added');
        fs.rmSync(file, { recursive: true });
      }
    }
    assert.equal(fs.readFileSync(elsewhere, 'utf8'), dead);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), committed);
    assert.equal(shadowLog(f).length, 1);
    assert.equal(bounded(f).status, 0, 'moving the object away is enough');
    assert.deepEqual(leftovers(f), []);
  });

  test('a lock replaced by a pipe or link while its writer works stops the commit without blocking', () => {
    const owner = path.join(SANDBOX, 'copied-owner');
    for (const kind of ['pipe', 'link']) {
      const f = fixture();
      init(f);
      const preload = path.join(path.dirname(f.repo), 'replace.cjs');
      fs.writeFileSync(preload, `
        const fs = require('node:fs');
        const real = fs.fsyncSync;
        const { LOCK, KIND, OWNER } = process.env;
        fs.fsyncSync = (fd) => {
          real(fd);
          // The link leads to a true copy of the record: only the kind of file gives it away.
          fs.copyFileSync(LOCK, OWNER);
          fs.unlinkSync(LOCK);
          if (KIND === 'link') fs.symlinkSync(OWNER, LOCK);
          else require('node:child_process').spawnSync('mkfifo', [LOCK]);
        };
        require('node:module').syncBuiltinESMExports();
      `);
      const res = bounded(f, [], { ...ENV, NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, LOCK: lockOf(f), KIND: kind, OWNER: owner });
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, /^rc-state: LOCK_LOST: /, kind);
      assert.equal(shadowLog(f).length, 1, kind);
      assert.deepEqual(leftovers(f), ['.rc-state.lock'], `${kind}: a foreign object is not removed`);
      fs.rmSync(lockOf(f));
      assert.equal(bounded(f).status, 0, kind);
    }
  });

  test('an object planted at the guard path while a writer works is never removed, and never hides the result', () => {
    const plant = (f, point, kind) => {
      const preload = path.join(path.dirname(f.repo), 'plant.cjs');
      fs.writeFileSync(preload, `
        const fs = require('node:fs');
        const child = require('node:child_process');
        const { POINT, GUARD, KIND } = process.env;
        const spawn = child.spawnSync;
        const { linkSync, openSync } = fs;
        let armed = false;
        const plant = () => {
          if (armed) return;
          armed = true;
          if (KIND === 'link') fs.symlinkSync('/dev/null', GUARD);
          else if (KIND === 'pipe') spawn('mkfifo', [GUARD]);
          else if (KIND === 'directory') fs.mkdirSync(GUARD);
          if (KIND !== 'error') fs.lutimesSync(GUARD, 1000, 1000);
        };
        child.spawnSync = (name, args, ...rest) => {
          const result = spawn(name, args, ...rest);
          if (POINT === 'commit' && args.includes('commit')) plant();
          return result;
        };
        fs.linkSync = (...args) => {
          if (POINT === 'lock') plant();
          return linkSync(...args);
        };
        fs.openSync = (file, ...rest) => {
          if (armed && KIND === 'error' && file === GUARD) throw Object.assign(new Error('EIO: simulated'), { code: 'EIO' });
          return openSync(file, ...rest);
        };
        require('node:module').syncBuiltinESMExports();
      `);
      return { ...ENV, NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, POINT: point, GUARD: guardOf(f), KIND: kind };
    };
    for (const kind of ['link', 'pipe', 'directory', 'error']) {
      // After the commit: the result stands, and the object is reported.
      const f = fixture();
      init(f);
      const done = bounded(f, [], plant(f, 'commit', kind));
      assert.equal(done.status, 0, `${kind}: ${done.stderr}`);
      assert.equal(JSON.parse(done.stdout).rev, 2);
      assert.match(done.stderr, /^rc-state: note: the state lock could not be released normally, which does not change the result of this command: [^\n]*\n$/, kind);
      assert.equal(shadowLog(f).length, 2);
      if (kind !== 'error') {
        assert.ok(done.stderr.includes(`${guardOf(f)} is a`), done.stderr);
        assert.ok(fs.lstatSync(guardOf(f)), `${kind} is left alone`);
        assert.match(bounded(f).stderr, /^rc-state: LOCK_INVALID: /);
        fs.rmSync(guardOf(f), { recursive: true });
      }
      assert.equal(ok(f, 'transition', '--expected-rev', '2', '--next', 'x').rev, 3, `${kind}: the lock left behind is reclaimed`);
      assert.deepEqual(leftovers(f), []);
      if (kind === 'error') continue;

      // Between the check and the reclaim of a dead writer's lock, also when no time is left.
      const g = fixture();
      init(g);
      holdLock(g, { token: 'dead-owner', pid: deadPid(), host: os.hostname() });
      const refused = bounded(g, ['--lock-timeout-ms', '0'], plant(g, 'lock', kind));
      assert.equal(refused.status, 1);
      assert.ok(refused.stderr.startsWith(`rc-state: LOCK_INVALID: ${guardOf(g)} is a`), refused.stderr);
      assert.ok(fs.lstatSync(guardOf(g)), `${kind} is left alone`);
      assert.equal(shadowLog(g).length, 1);
    }
  });

  test('a release blocked by a busy guard leaves the lock and names both files', () => {
    // Leaves a fresh, regular guard after the commit. FREE names the attempt to take it at which it is gone again.
    const busy = (f, free) => {
      const preload = path.join(path.dirname(f.repo), 'busy.cjs');
      fs.writeFileSync(preload, `
        const fs = require('node:fs');
        const child = require('node:child_process');
        const { GUARD, FREE } = process.env;
        const spawn = child.spawnSync;
        const { openSync, unlinkSync, writeFileSync } = fs;
        let attempts = 0;
        child.spawnSync = (name, args, ...rest) => {
          const result = spawn(name, args, ...rest);
          if (args.includes('commit')) {
            attempts = 1;
            writeFileSync(GUARD, '');
          }
          return result;
        };
        fs.openSync = (file, ...rest) => {
          if (attempts > 0 && file === GUARD && attempts++ === Number(FREE)) unlinkSync(GUARD);
          return openSync(file, ...rest);
        };
        require('node:module').syncBuiltinESMExports();
      `);
      return { ...ENV, NODE_OPTIONS: `--require ${JSON.stringify(preload)}`, GUARD: guardOf(f), FREE: String(free) };
    };
    const saysHowTo = (stderr, file) => assert.ok(stderr.includes(`remove it: rm -- '${file}'`), stderr);
    const f = fixture();
    init(f);
    const done = bounded(f, [], busy(f, 0));
    assert.equal(done.status, 0, done.stderr);
    assert.equal(JSON.parse(done.stdout).rev, 2);
    assert.match(done.stderr, /^rc-state: note: the state lock could not be released normally, which does not change the result of this command: [^\n]*\n$/);
    assert.ok(done.stderr.includes(`the lock guard ${guardOf(f)} is still there`), done.stderr);
    saysHowTo(done.stderr, guardOf(f));
    saysHowTo(done.stderr, lockOf(f));
    assert.deepEqual(leftovers(f), ['.rc-state.lock', '.rc-state.lock.guard']);
    const waiting = bounded(f, ['--lock-timeout-ms', '50']);
    assert.match(waiting.stderr, /^rc-state: LOCK_TIMEOUT: .*left by process \d+, which no longer runs, but the lock guard /);
    saysHowTo(waiting.stderr, guardOf(f));
    // A lock of another host that is old enough is held up by the guard as well.
    const old = new Date(Date.now() - 86400000);
    const own = fs.readFileSync(lockOf(f), 'utf8');
    fs.writeFileSync(lockOf(f), JSON.stringify({ ...JSON.parse(own), host: 'elsewhere' }));
    fs.utimesSync(lockOf(f), old, old);
    const remote = bounded(f, ['--lock-timeout-ms', '50']);
    assert.match(remote.stderr, /^rc-state: LOCK_TIMEOUT: .*on host "elsewhere".* It is old enough, but the lock guard /);
    saysHowTo(remote.stderr, guardOf(f));
    fs.writeFileSync(lockOf(f), own);
    fs.rmSync(guardOf(f));
    assert.equal(ok(f, 'transition', '--expected-rev', '2', '--next', 'y').rev, 3, 'without the guard the lock is reclaimed');
    assert.deepEqual(leftovers(f), []);

    // A guard that another writer lets go of in time is nothing to report.
    const h = fixture();
    init(h);
    const waited = bounded(h, [], busy(h, 3));
    assert.deepEqual([waited.status, waited.stderr], [0, '']);
    assert.deepEqual(leftovers(h), []);
  });

  test('a writer in a blocked release never removes the lock of the one that took over, so one revision is committed once', async () => {
    const f = fixture();
    init(f);
    const near = (name) => path.join(path.dirname(f.repo), name);
    // The second writer sees another PID namespace, so it can only judge the first one's lock by age. It
    // stops right before its shadow commit.
    fs.writeFileSync(near('second.cjs'), `
      const fs = require('node:fs');
      const child = require('node:child_process');
      const { readlinkSync } = fs;
      const spawn = child.spawnSync;
      fs.readlinkSync = (file, ...rest) => (file === '/proc/self/ns/pid' ? 'pid:[another]' : readlinkSync(file, ...rest));
      child.spawnSync = (name, args, ...rest) => {
        if (args.includes('commit')) {
          fs.writeFileSync(process.env.MARK, '');
          for (let i = 0; i < 2400 && !fs.existsSync(process.env.MARK + '.go'); i += 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
        return spawn(name, args, ...rest);
      };
      require('node:module').syncBuiltinESMExports();
    `);
    // The first writer meets a busy guard after its commit. As soon as it has read its own lock without
    // holding the guard, the second one takes that lock over.
    fs.writeFileSync(near('first.cjs'), `
      const fs = require('node:fs');
      const child = require('node:child_process');
      const { LOCK, GUARD, MARK, SECOND, OUT, NODE_OPTIONS_SECOND } = process.env;
      const { openSync, closeSync } = fs;
      const spawn = child.spawnSync;
      let blocked = false;
      let owner;
      child.spawnSync = (name, args, ...rest) => {
        const result = spawn(name, args, ...rest);
        if (args.includes('commit')) fs.writeFileSync(GUARD, '');
        return result;
      };
      fs.openSync = (file, ...rest) => {
        if (file === GUARD) blocked = fs.existsSync(GUARD);
        const fd = openSync(file, ...rest);
        if (file === LOCK && blocked) owner = fd;
        return fd;
      };
      fs.closeSync = (fd) => {
        closeSync(fd);
        if (fd !== owner) return;
        owner = undefined;
        blocked = false;
        fs.unlinkSync(GUARD);
        const out = openSync(OUT, 'w');
        child.spawn(process.execPath, JSON.parse(SECOND), { detached: true, stdio: ['ignore', out, out], env: { ...process.env, NODE_OPTIONS: NODE_OPTIONS_SECOND } }).unref();
        for (let i = 0; i < 2400 && !fs.existsSync(MARK); i += 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        fs.writeFileSync(GUARD, '');
      };
      require('node:module').syncBuiltinESMExports();
    `);
    const update = (rev, next, ...rest) => [SCRIPT, 'transition', '--repo', f.repo, '--runtime-dir', f.runtime, '--expected-rev', String(rev), '--next', next, ...rest];
    const first = spawnSync(process.execPath, update(1, 'first'), {
      encoding: 'utf8', timeout: 90000,
      env: { ...ENV, NODE_OPTIONS: `--require ${JSON.stringify(near('first.cjs'))}`, NODE_OPTIONS_SECOND: `--require ${JSON.stringify(near('second.cjs'))}`,
        LOCK: lockOf(f), GUARD: guardOf(f), MARK: near('mark'), OUT: near('out'), SECOND: JSON.stringify(update(2, 'second', '--stale-lock-ms', '0')) },
    });
    try {
      assert.equal(first.status, 0, first.stderr);
      assert.ok(fs.existsSync(near('mark')), 'the second writer holds the lock and is about to commit');
      fs.rmSync(guardOf(f));
      assert.equal(JSON.parse(fs.readFileSync(lockOf(f), 'utf8')).pid_ns, 'pid:[another]', 'its lock is still there');
      const third = run(f, 'transition', '--expected-rev', '2', '--next', 'third', '--lock-timeout-ms', '200');
      assert.equal(third.status, 1, third.stdout);
      assert.match(third.stderr, /LOCK_TIMEOUT/);
    } finally {
      fs.writeFileSync(near('mark.go'), '');
    }
    const finished = () => /^}/m.test(fs.readFileSync(near('out'), 'utf8')) && !fs.existsSync(lockOf(f));
    for (let i = 0; i < 1200 && !finished(); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(JSON.parse(fs.readFileSync(near('out'), 'utf8')).rev, 3);
    assert.match(run(f, 'transition', '--expected-rev', '2', '--next', 'third').stderr, /REV_CONFLICT/);
    assert.equal(ok(f, 'show', '--json').next, 'second');
    assert.equal(shadowLog(f).length, 3);
    assert.deepEqual(leftovers(f), []);
  });

  test('an oversized lock file is not read whole and counts as a lock without an owner', () => {
    const f = fixture();
    init(f);
    const owner = { token: 'dead-owner', pid: deadPid(), host: os.hostname() };
    holdLock(f, { ...owner, padding: 'x'.repeat(1024 * 1024) });
    assert.match(bounded(f, ['--lock-timeout-ms', '100']).stderr, /LOCK_TIMEOUT: .*does not say which process holds it/);
    fs.rmSync(lockOf(f));
    holdLock(f, { ...owner, host: os.hostname(), padding: 'x'.repeat(3000) });
    assert.equal(bounded(f).status, 0, 'an ordinary record of a dead owner is still reclaimed');
  });

  test('never deletes a lock while another writer holds the guard', () => {
    const f = fixture();
    init(f);
    holdLock(f, { token: 'dead-owner', pid: deadPid(), host: os.hostname(), acquired_at: new Date().toISOString() });
    fs.writeFileSync(guardOf(f), '');
    const res = run(f, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1', '--lock-timeout-ms', '200');
    assert.equal(res.status, 1);
    assert.match(res.stderr, /LOCK_TIMEOUT/);
    assert.equal(JSON.parse(fs.readFileSync(lockOf(f), 'utf8')).token, 'dead-owner', 'a stale lock is only removed under the guard');
    assert.ok(fs.existsSync(guardOf(f)), 'a fresh guard is respected');

    // A guard left by a writer that died holding it is cleared once it is clearly abandoned.
    const old = new Date(Date.now() - 120000);
    fs.utimesSync(guardOf(f), old, old);
    assert.equal(move(f, 'RESEARCHING', 1, '--lock-timeout-ms', '3000').rev, 2);
    assert.deepEqual(leftovers(f), []);
  });

  test('decides on the repository as it is once the lock is held, not as it was while waiting', async () => {
    const f = fixture();
    let rev = toExecuting(f);
    const c1 = commitFile(f.repo, 'src/export.js', 'export const x = 1;\n', 'slice');
    const audited = writeReceipt(f, f.base, c1, ['src/export.js'], { audit_blockers: 0, audit_majors: 0 });
    rev = move(f, 'VERIFYING', rev, ...auditArgs(audited)).rev;
    rev = move(f, 'AUDITING', rev).rev;
    rev = move(f, 'AWAITING_REVIEW', rev).rev;

    const waitFor = (args) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [SCRIPT, 'transition', '--repo', f.repo, '--runtime-dir', f.runtime, ...args], { env: ENV });
        let stderr = '';
        child.stderr.on('data', (chunk) => (stderr += chunk));
        child.stdout.resume();
        child.on('close', (code) => resolve({ code, stderr }));
      });
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // 1. A new, unverified commit lands while a SHIPPED transition waits for the lock.
    holdLock(f, { token: 'busy', pid: process.pid, host: os.hostname(), acquired_at: new Date().toISOString() });
    const shipping = waitFor(['--to', 'SHIPPED', '--expected-rev', String(rev)]);
    await pause(300);
    commitFile(f.repo, 'src/export.js', 'export const x = "landed while waiting";\n', 'unverified');
    fs.rmSync(lockOf(f));
    const shipped = await shipping;
    assert.equal(shipped.code, 1);
    assert.match(shipped.stderr, /ASSURANCE_GAP: achieved A0 is below the required A2/);

    // 2. A receipt that was valid when the command started is judged against the tree as it is now.
    holdLock(f, { token: 'busy', pid: process.pid, host: os.hostname(), acquired_at: new Date().toISOString() });
    const c2 = git(f.repo, 'rev-parse', 'HEAD');
    const fresh = writeReceipt(f, f.base, c2, ['src/export.js'], { audit_blockers: 0, audit_majors: 0 });
    const admitting = waitFor(['--expected-rev', String(rev), ...auditArgs(fresh)]);
    await pause(300);
    fs.writeFileSync(path.join(f.repo, 'dirty.txt'), 'appeared while waiting\n');
    fs.rmSync(lockOf(f));
    const admitted = await admitting;
    assert.equal(admitted.code, 1);
    assert.match(admitted.stderr, /RECEIPT_REJECTED[\s\S]*working tree is not clean/);

    const shown = ok(f, 'show', '--json');
    assert.equal(shown.rev, rev, 'neither waiting command changed the state');
    assert.equal(shown.phase, 'AWAITING_REVIEW');
  });

  test('a repository swapped for its namesake while waiting is refused before any recovery or write', async () => {
    const f = fixture();
    init(f);
    const other = path.join(path.dirname(f.repo), 'other');
    fs.cpSync(f.repo, other, { recursive: true });
    const leftover = `${fs.readFileSync(stateFile(f), 'utf8')}uncommitted\n`;
    fs.writeFileSync(stateFile(f), leftover);
    const log = shadowLog(f);
    // A linked worktree moves from one repository to its copy without changing its name or branch.
    const tree = path.join(path.dirname(f.repo), 'tree');
    git(f.repo, 'worktree', 'add', '-q', '--detach', tree);
    git(other, 'worktree', 'add', '-q', '--detach', `${tree}-other`);
    holdLock(f, { token: 'busy', pid: process.pid, host: os.hostname(), acquired_at: new Date().toISOString() });
    const waiting = new Promise((resolve) => {
      const child = spawn(process.execPath, [SCRIPT, 'transition', '--repo', tree, '--runtime-dir', f.runtime, '--branch', 'main', '--expected-rev', '1', '--next', 'x'], { env: ENV });
      let stderr = '';
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.on('close', (code) => resolve({ code, stderr }));
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    fs.renameSync(other, `${other}-widgets`);
    fs.mkdirSync(other);
    fs.renameSync(`${other}-widgets`, path.join(other, 'widgets'));
    fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${path.join(other, 'widgets', '.git', 'worktrees', 'tree-other')}\n`);
    fs.rmSync(lockOf(f));
    const res = await waiting;
    assert.equal(res.code, 1);
    assert.match(res.stderr, /REPO_CHANGED/);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), leftover, 'nothing was recovered or written');
    assert.deepEqual(shadowLog(f), log);
  });

  test('serializes concurrent writers: exactly one wins each revision', async () => {
    const f = fixture();
    init(f);
    const attempt = () =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [SCRIPT, 'transition', '--repo', f.repo, '--runtime-dir', f.runtime, '--to', 'RESEARCHING', '--expected-rev', '1'], { env: ENV, stdio: 'ignore' });
        child.on('close', resolve);
      });
    const codes = await Promise.all(Array.from({ length: 6 }, attempt));
    assert.equal(codes.filter((c) => c === 0).length, 1, `exit codes: ${codes}`);
    assert.equal(ok(f, 'show', '--json').rev, 2);
    assert.equal(shadowLog(f).length, 2);
  });
});

describe('git isolation', () => {
  const START = ['--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'g'];
  const runWith = (env, f, command, ...args) => {
    const res = spawnSync(process.execPath, [SCRIPT, command, '--repo', f.repo, '--runtime-dir', f.runtime, ...args], { encoding: 'utf8', env: { ...ENV, ...env } });
    return { ...res, json: res.stdout.startsWith('{') ? JSON.parse(res.stdout) : null };
  };
  /** Every file below `dir`, git metadata included, with a digest of its bytes. */
  const snapshot = (dir) =>
    fs.readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath ?? entry.path, entry.name))
      .sort()
      .map((file) => [path.relative(dir, file), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]);

  test('inherited git location variables redirect neither the shadow repository nor the target', () => {
    const variables = (f, other) => ({
      GIT_DIR: path.join(other, '.git'),
      GIT_WORK_TREE: other,
      GIT_COMMON_DIR: path.join(other, '.git'),
      GIT_INDEX_FILE: path.join(f.repo, '.git', 'index'),
      GIT_OBJECT_DIRECTORY: path.join(other, '.git', 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(other, '.git', 'objects'),
      GIT_NAMESPACE: 'elsewhere',
      GIT_CEILING_DIRECTORIES: f.repo,
      GIT_PREFIX: 'sub/',
      GIT_SHALLOW_FILE: path.join(path.dirname(f.repo), 'shallow'),
      GIT_QUARANTINE_PATH: path.join(other, '.git', 'objects'),
    });
    const names = Object.keys(variables({ repo: '/x' }, '/y'));
    const cases = [...names.map((name) => [name, false]), ['GIT_DIR GIT_WORK_TREE', false], [names.join(' '), false], [names.join(' '), true]];
    for (const [selected, linked] of cases) {
      const label = `${selected}${linked ? ' in a linked worktree' : ''}`;
      const f = fixture();
      fs.mkdirSync(path.join(f.repo, 'sub'));
      const head = commitFile(f.repo, 'sub/file', 'one\n', 'second');
      fs.writeFileSync(path.join(path.dirname(f.repo), 'shallow'), `${head}\n`);
      // A clean sibling with the same commits, which must never answer for the target.
      const other = path.join(path.dirname(f.repo), 'other');
      fs.cpSync(f.repo, other, { recursive: true });
      const target = { ...f, repo: path.join(f.repo, 'sub') };
      if (linked) {
        const tree = path.join(path.dirname(f.repo), 'tree');
        git(f.repo, 'worktree', 'add', '-q', '-b', 'side', tree);
        target.repo = path.join(tree, 'sub');
      }
      fs.writeFileSync(path.join(target.repo, 'file'), 'changed\n');
      const env = Object.fromEntries(Object.entries(variables(f, other)).filter(([name]) => selected.split(' ').includes(name)));
      const before = [snapshot(path.dirname(target.repo)), snapshot(f.repo), snapshot(other)];
      const started = runWith(env, target, 'init', ...START, '--base-sha', f.base);
      assert.equal(started.status, 0, `${label}: ${started.stderr}`);
      assert.deepEqual([started.json.repo, started.json.branch, started.json.head_sha], ['widgets', linked ? 'side' : 'main', head], label);
      const seen = runWith(env, target, 'reconcile');
      assert.equal(seen.status, 2, `${label}: the changed target is reported`);
      assert.deepEqual(seen.json.drift.map((d) => d.code), ['DIRTY_TREE'], label);
      // A failed commit is undone in the shadow repository only.
      const indexLock = path.join(f.runtime, '.git', 'index.lock');
      fs.writeFileSync(indexLock, '');
      assert.match(runWith(env, target, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1').stderr, /COMMIT_FAILED: .*the previous state was restored/s, label);
      fs.rmSync(indexLock);
      const moved = runWith(env, target, 'transition', '--to', 'RESEARCHING', '--expected-rev', '1');
      assert.equal(moved.status, 0, `${label}: ${moved.stderr}`);
      assert.equal(git(f.runtime, 'ls-files').split('\n').length, 1, `${label}: the record is in the shadow index`);
      assert.equal(runWith(env, target, 'close', '--expected-rev', '2', '--abandon').status, 0, label);
      assert.equal(shadowLog(f).length, 3, label);
      assert.equal(git(f.runtime, 'status', '--porcelain'), '', label);
      assert.deepEqual([snapshot(path.dirname(target.repo)), snapshot(f.repo), snapshot(other)], before, `${label}: no target byte changed`);
    }
  });

  test('replace refs and grafts change neither what reconcile sees nor what the shadow history says', () => {
    const f = fixture();
    init(f);
    const show = () => ok(f, 'show', '--json');
    const plumb = (cwd, input, ...args) => {
      const res = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: ENV, input });
      assert.equal(res.status, 0, res.stderr);
      return res.stdout.trim();
    };
    // A staged change disappears from git status when HEAD is replaced by a commit that contains it.
    fs.writeFileSync(path.join(f.repo, 'README.md'), 'not committed\n');
    git(f.repo, 'add', 'README.md');
    const staged = git(f.repo, 'commit-tree', git(f.repo, 'write-tree'), '-m', 'substitute');
    git(f.repo, 'replace', f.base, staged);
    git(f.repo, 'config', 'core.useReplaceRefs', 'true');
    assert.equal(git(f.repo, 'status', '--porcelain'), '', 'plain git is misled');
    assert.deepEqual(run(f, 'reconcile').json.drift.map((d) => d.code), ['DIRTY_TREE']);
    git(f.repo, 'replace', '-d', f.base);

    // Rewritten history looks like a continuation when a replacement or a graft adds the old base as parent.
    git(f.repo, 'reset', '-q', '--hard', staged);
    const rewritten = () => assert.deepEqual(run(f, 'reconcile').json.drift.map((d) => d.code), ['HEAD_MOVED', 'BASE_NOT_ANCESTOR']);
    git(f.repo, 'replace', '--graft', staged, f.base);
    git(f.repo, 'merge-base', '--is-ancestor', f.base, staged);
    rewritten();
    git(f.repo, 'replace', '-d', staged);
    fs.mkdirSync(path.join(f.repo, '.git', 'info'), { recursive: true });
    fs.writeFileSync(path.join(f.repo, '.git', 'info', 'grafts'), `${staged} ${f.base}\n`);
    git(f.repo, 'merge-base', '--is-ancestor', f.base, staged);
    rewritten();
    // A caller's own replacement namespace is not honored either.
    git(f.repo, 'update-ref', `refs/mine/${staged}`, git(f.repo, 'commit-tree', `${staged}^{tree}`, '-p', f.base, '-m', 'x'));
    assert.deepEqual(runWith({ GIT_REPLACE_REF_BASE: 'refs/mine/' }, f, 'reconcile').json.drift.map((d) => d.code), ['HEAD_MOVED', 'BASE_NOT_ANCESTOR']);

    // The committed record cannot be substituted.
    const blob = git(f.runtime, 'rev-parse', `HEAD:${stateRel(f)}`);
    const forged = fs.readFileSync(stateFile(f), 'utf8').replace('phase: "TRIAGE"', 'phase: "SHIPPED"');
    git(f.runtime, 'replace', blob, plumb(f.runtime, forged, 'hash-object', '-w', '--stdin'));
    assert.match(git(f.runtime, 'show', `HEAD:${stateRel(f)}`), /phase: "SHIPPED"/);
    assert.equal(show().phase, 'TRIAGE');
  });
});

describe('reconcile', () => {
  test('reports no state, then in sync', () => {
    const f = fixture();
    const none = run(f, 'reconcile');
    assert.equal(none.status, 0);
    assert.equal(none.json.state, null);
    assert.equal(fs.existsSync(f.runtime), false, 'a read-only command creates nothing');
    init(f);
    const synced = run(f, 'reconcile');
    assert.equal(synced.status, 0);
    assert.equal(synced.json.in_sync, true);
    assert.deepEqual(synced.json.drift, []);
  });

  test('git beats state: reports a moved HEAD and a dirty tree with exit 2', () => {
    const f = fixture();
    init(f);
    const head = commitFile(f.repo, 'src/new.js', '1\n', 'work the state has not seen');
    fs.writeFileSync(path.join(f.repo, 'scratch.txt'), 'uncommitted\n');
    const res = run(f, 'reconcile');
    assert.equal(res.status, 2);
    assert.equal(res.json.in_sync, false);
    assert.deepEqual(res.json.drift.map((d) => d.code), ['HEAD_MOVED', 'DIRTY_TREE']);
    assert.equal(res.json.drift[0].state, f.base);
    assert.equal(res.json.drift[0].git, head);
    assert.match(res.json.drift[0].detail, /^1 commit\(s\) landed after the last recorded transition/);
    assert.match(res.json.note, /git beats state/);
    assert.equal(ok(f, 'show', '--json').head_sha, f.base, 'reconcile only reports; it never rewrites state');

    fs.rmSync(path.join(f.repo, 'scratch.txt'));
    assert.equal(move(f, 'RESEARCHING', 1).head_sha, head, 'the next transition records what git shows');
    assert.equal(run(f, 'reconcile').status, 0);
  });

  test('an edit hidden by an index mark or a file-system monitor is drift, a sparse checkout is not', () => {
    const drift = (f, detail) => {
      const res = run(f, 'reconcile');
      assert.equal(res.status, 2, res.stdout);
      assert.deepEqual(res.json.drift.map((d) => d.code), ['DIRTY_TREE']);
      assert.match(res.json.drift[0].detail, detail);
      assert.equal(res.json.git.dirty_paths, 1);
    };
    for (const flag of ['--assume-unchanged', '--skip-worktree']) {
      const f = fixture();
      init(f);
      git(f.repo, 'update-index', flag, 'README.md');
      assert.equal(run(f, 'reconcile').status, 0, 'the mark alone is no change');
      fs.writeFileSync(path.join(f.repo, 'README.md'), '# edited\n');
      drift(f, new RegExp(`"README\\.md" differs from the index, hidden by its ${flag.slice(2)} bit`));
      // A linked worktree has its own index, and the main checkout stays judged by its own.
      git(f.repo, 'worktree', 'add', '-q', '-b', 'side', `${f.repo}-side`);
      assert.equal(init({ ...f, repo: `${f.repo}-side` }).rev, 1);
      assert.equal(run({ ...f, repo: `${f.repo}-side` }, 'reconcile').status, 0);
    }

    const m = fixture();
    init(m);
    const monitor = `${m.repo}-monitor`;
    fs.writeFileSync(monitor, `#!/bin/sh\necho ran >> '${monitor}-ran'\nprintf 'token\\0'\n`, { mode: 0o755 });
    git(m.repo, 'config', 'core.fsmonitor', monitor);
    git(m.repo, 'config', 'core.fsmonitorHookVersion', '2');
    git(m.repo, 'update-index', '--fsmonitor');
    assert.equal(spawnSync('git', ['-C', m.repo, 'status', '--porcelain'], { encoding: 'utf8', env: { ...ENV, GIT_OPTIONAL_LOCKS: '1' } }).stdout, '');
    fs.writeFileSync(path.join(m.repo, 'README.md'), '# edited\n');
    assert.equal(git(m.repo, 'status', '--porcelain'), '', 'the monitor hides the edit from git status');
    fs.rmSync(`${monitor}-ran`);
    drift(m, /1 uncommitted or untracked path/);
    assert.equal(fs.existsSync(`${monitor}-ran`), false, 'the program the target names is not started');

    for (const mode of ['--cone', '--no-cone']) {
      const s = fixture();
      commitFile(s.repo, 'src/a.js', 'a\n', 'a');
      commitFile(s.repo, 'docs/b.md', 'b\n', 'b');
      init(s);
      git(s.repo, 'sparse-checkout', 'init', mode, ...(mode === '--cone' ? ['--sparse-index'] : []));
      git(s.repo, 'sparse-checkout', 'set', mode === '--cone' ? 'src' : '/src/');
      assert.equal(fs.existsSync(path.join(s.repo, 'docs/b.md')), false, 'the file is absent');
      const res = run(s, 'reconcile');
      assert.equal(res.status, 0, `${mode}: ${res.stdout}`);
      assert.equal(res.json.git.dirty_paths, 0);
    }
  });

  test('a HEAD that moves during the check is never reported as uncommitted changes', () => {
    const f = fixture();
    const head = commitFile(f.repo, 'src/export.js', 'x\n', 'work');
    init(f, '--base-sha', f.base);
    // After the first git status, the branch goes back one commit and the tree with it: clean throughout.
    const preload = path.join(path.dirname(f.repo), 'moves-head.cjs');
    fs.writeFileSync(preload, `
      const child = require('node:child_process');
      const real = child.spawnSync;
      let moved = false;
      child.spawnSync = (command, args, options) => {
        const res = real(command, args, options);
        if (!moved && args.includes('status')) {
          moved = true;
          const reset = real('git', ['-C', process.env.MOVE, 'reset', '-q', '--hard', 'HEAD~1'], options);
          if (reset.status !== 0) throw new Error('fixture');
        }
        return res;
      };
      require('node:module').syncBuiltinESMExports();
    `);
    const res = spawnSync(process.execPath, ['--require', preload, SCRIPT, 'reconcile', '--repo', f.repo, '--runtime-dir', f.runtime], { encoding: 'utf8', env: { ...ENV, MOVE: f.repo } });
    assert.equal(git(f.repo, 'rev-parse', 'HEAD'), f.base, 'the hook ran');
    const seen = JSON.parse(res.stdout);
    assert.deepEqual([seen.git.head_sha, seen.git.dirty_paths, seen.drift], [head, 0, []]);
    assert.deepEqual(run(f, 'reconcile').json.drift.map((d) => d.code), ['HEAD_MOVED'], 'the next look sees the move');
  });

  test('a comparison of marked files that cannot run counts as a change, never as a clean tree', () => {
    const f = fixture();
    init(f);
    const at = (TMPDIR) => {
      const res = spawnSync(process.execPath, [SCRIPT, 'reconcile', '--repo', f.repo, '--runtime-dir', f.runtime], { encoding: 'utf8', env: { ...ENV, TMPDIR } });
      return { status: res.status, json: JSON.parse(res.stdout) };
    };
    const missing = path.join(path.dirname(f.repo), 'no-such-tmp');
    assert.equal(at(missing).status, 0, 'without a marked file nothing is copied');
    git(f.repo, 'update-index', '--skip-worktree', 'README.md');
    const res = at(missing);
    assert.equal(res.status, 2);
    assert.match(res.json.drift[0].detail, /cannot compare the files that the index marks as unchanged/);
    assert.equal(at(path.dirname(f.repo)).status, 0);
  });

  test('reports rewritten history', () => {
    const f = fixture();
    commitFile(f.repo, 'a.txt', 'a\n', 'second');
    init(f);
    git(f.repo, 'reset', '-q', '--hard', f.base);
    commitFile(f.repo, 'b.txt', 'b\n', 'rewritten');
    const res = run(f, 'reconcile');
    assert.equal(res.status, 2);
    assert.deepEqual(res.json.drift.map((d) => d.code), ['HEAD_MOVED', 'BASE_NOT_ANCESTOR']);
    assert.match(res.json.drift[0].detail, /history was rewritten/);
  });

  test('a task whose base left the branch cannot advance, but can be read, closed and started again', () => {
    const f = fixture();
    commitFile(f.repo, 'a.txt', 'a\n', 'second');
    init(f);
    git(f.repo, 'commit', '-q', '--amend', '-m', 'rewritten');
    const log = shadowLog(f);
    for (const args of [['--to', 'RESEARCHING'], ['--next', 'x'], ['--to', 'BLOCKED', '--blocker', 'x']]) {
      const res = run(f, 'transition', '--expected-rev', '1', ...args);
      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, /^rc-state: BASE_NOT_ANCESTOR: .*close it with --abandon and init again/, args.join(' '));
    }
    assert.deepEqual(shadowLog(f), log);
    assert.equal(ok(f, 'show', '--json').rev, 1);
    ok(f, 'close', '--expected-rev', '1', '--abandon');
    // A rewrite above the base keeps the task: only the recorded head moved.
    init(f, '--base-sha', f.base);
    git(f.repo, 'commit', '-q', '--amend', '-m', 'rewritten again');
    assert.equal(move(f, 'RESEARCHING', 1).head_sha, git(f.repo, 'rev-parse', 'HEAD'));
  });
});

describe('close', () => {
  test('removes a SHIPPED state with a shadow commit', () => {
    const f = fixture();
    let rev = toExecuting(f);
    rev = move(f, 'VERIFYING', rev).rev;
    rev = move(f, 'AUDITING', rev).rev;
    const head = commitFile(f.repo, 'x', 'x', 'reviewed');
    const evidence = writeReceipt(f, f.base, head, ['x'], { audit_blockers: 0, audit_majors: 0 });
    rev = move(f, 'AWAITING_REVIEW', rev, ...auditArgs(evidence)).rev;
    assert.match(run(f, 'close', '--expected-rev', String(rev)).stderr, /NOT_SHIPPED: the task is in AWAITING_REVIEW/);
    rev = move(f, 'SHIPPED', rev).rev;
    assert.match(run(f, 'close', '--expected-rev', String(rev - 1)).stderr, /REV_CONFLICT/);
    assert.match(run(f, 'transition', '--to', 'BLOCKED', '--expected-rev', String(rev), '--blocker', 'x').stderr, /SHIPPED task cannot be blocked/);

    const closed = ok(f, 'close', '--expected-rev', String(rev));
    assert.equal(closed.phase, 'CLOSED');
    assert.equal(fs.existsSync(stateFile(f)), false);
    assert.equal(shadowLog(f)[0], `state(widgets/main): SHIPPED -> CLOSED (rev ${rev + 1}, A2)`);
    assert.equal(git(f.runtime, 'status', '--porcelain'), '');
    assert.equal(git(f.runtime, 'ls-files'), '', 'the state file is gone from the shadow index');
    assert.match(run(f, 'show').stderr, /NO_STATE/);
    assert.equal(init(f).rev, 1, 'a new task can start on the same branch');
  });

  test('--abandon discards an unfinished task explicitly', () => {
    const f = fixture();
    init(f);
    const out = ok(f, 'close', '--expected-rev', '1', '--abandon');
    assert.equal(out.phase, 'ABANDONED');
    assert.equal(shadowLog(f)[0], 'state(widgets/main): TRIAGE -> ABANDONED (rev 2, A0)');
  });

  /** Commit `bytes` as the record of the task, as damage or another version may have left it. */
  function commitRecord(f, bytes) {
    fs.writeFileSync(stateFile(f), bytes);
    git(f.runtime, 'commit', '-qam', 'damaged');
    return git(f.runtime, 'rev-parse', 'HEAD');
  }

  test('--abandon removes a committed record that cannot be parsed, and nothing else does', () => {
    const f = fixture();
    init(f);
    const good = fs.readFileSync(stateFile(f), 'utf8');
    const cases = {
      garbage: ['not a state file\n', '7'],
      empty: ['', '1'],
      'newer schema': [good.replace('schema_version: 2', 'schema_version: 3'), '1'],
      'not UTF-8': [Buffer.concat([Buffer.from([0xff, 0xfe, 0x00]), Buffer.from(good)]), '1'],
      'revision zero': [good.replace('rev: 1', 'rev: 0'), '4'],
    };
    for (const [label, [bytes, rev]] of Object.entries(cases)) {
      if (!fs.existsSync(stateFile(f))) init(f);
      const damaged = commitRecord(f, bytes);
      for (const command of [['show'], ['show', '--json'], ['reconcile'], ['transition', '--expected-rev', rev, '--next', 'x'], ['close', '--expected-rev', rev],
        ['init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'g']]) {
        const res = run(f, ...command);
        assert.equal(res.status, 1, `${label}: ${command[0]}`);
        assert.match(res.stderr, /^rc-state: CORRUPT_STATE: .*Only "close --expected-rev <N> --abandon" accepts this record/m, `${label}: ${command[0]}`);
        assert.equal(res.stdout, '');
      }
      assert.equal(git(f.runtime, 'rev-parse', 'HEAD'), damaged, label);
      // One case also lost its working file.
      if (label === 'not UTF-8') fs.rmSync(stateFile(f));
      const closed = run(f, 'close', '--expected-rev', rev, '--abandon');
      assert.equal(closed.status, 0, `${label}: ${closed.stderr}`);
      assert.deepEqual([closed.json.phase, closed.json.rev, closed.json.unreadable, closed.json.shadow_commit], ['ABANDONED', null, true, git(f.runtime, 'rev-parse', 'HEAD')]);
      assert.match(closed.stderr, /note: the committed content was unreadable \(.+\) and was discarded; it is still in the shadow history as /);
      assert.ok(closed.stderr.includes(`${damaged}:${stateRel(f)}`), closed.stderr);
      assert.equal(shadowLog(f)[0], 'state(widgets/main): UNREADABLE -> ABANDONED');
      assert.match(git(f.runtime, 'log', '-1', '--format=%b'), /content was unreadable/);
      assert.equal(fs.existsSync(stateFile(f)), false);
      assert.equal(git(f.runtime, 'status', '--porcelain'), '', label);
      assert.equal(git(f.runtime, 'ls-files'), '');
    }
    assert.equal(init(f).rev, 1, 'a new task can start on the branch');
  });

  test('abandoning an unreadable record still checks a revision that can be read, touches no other task, and survives a failed commit', () => {
    const f = fixture();
    init(f);
    git(f.repo, 'checkout', '-q', '-b', 'side');
    init(f);
    const other = git(f.runtime, 'show', `HEAD:${stateRel({ ...f, branch: 'side' })}`);
    git(f.repo, 'checkout', '-q', 'main');
    const bytes = fs.readFileSync(stateFile(f), 'utf8').replace('rev: 1', 'rev: 6').replace('phase: "TRIAGE"', 'phase: "LATER"');
    const damaged = commitRecord(f, bytes);
    const stale = run(f, 'close', '--expected-rev', '1', '--abandon');
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /REV_CONFLICT: expected rev 1 but the unreadable record says rev 6/);
    const lock = path.join(f.runtime, '.git', 'index.lock');
    fs.writeFileSync(lock, '');
    assert.match(run(f, 'close', '--expected-rev', '6', '--abandon').stderr, /COMMIT_FAILED/);
    fs.rmSync(lock);
    assert.equal(git(f.runtime, 'rev-parse', 'HEAD'), damaged);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), bytes);
    assert.equal(ok(f, 'close', '--expected-rev', '6', '--abandon').unreadable, true);
    assert.equal(git(f.runtime, 'show', `HEAD:${stateRel({ ...f, branch: 'side' })}`), other);
    assert.equal(ok(f, 'show', '--json', '--branch', 'side').rev, 1);
  });
});

describe('CLI', () => {
  test('prints usage and rejects unknown commands', () => {
    const help = spawnSync(process.execPath, [SCRIPT, '--help'], { encoding: 'utf8', env: ENV });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /init\|transition\|show\|reconcile\|close/);
    const bad = spawnSync(process.execPath, [SCRIPT, 'destroy'], { encoding: 'utf8', env: ENV });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /unknown command "destroy"/);
    const notRepo = spawnSync(process.execPath, [SCRIPT, 'show', '--repo', SANDBOX, '--runtime-dir', path.join(SANDBOX, 'rt')], { encoding: 'utf8', env: ENV });
    assert.match(notRepo.stderr, /NOT_A_REPO/);
  });
});

// Test-only fixture validators for v0.3.5 walkthrough behavioral checks.
// These validate playbook-procedural document invariants (evidence anchors, traceability,
// perspective pinning) on temporary fixtures. They are NOT built-in rcstack scripts:
// scripts/verify.mjs --specs checks feature-local spec layout mechanically, and
// scripts/rc-state.mjs enforces only receipt/HEAD alignment and blocker assurance caps.
function validateAnchor(repo, rawAnchor) {
  const anchor = rawAnchor.trim().replace(/^`|`$/g, '');
  if (!anchor) return ['empty evidence anchor'];
  const hashIdx = anchor.indexOf('#');
  const colonIdx = anchor.lastIndexOf(':');
  let rel;
  let mode;
  let ref;
  if (hashIdx !== -1) {
    rel = anchor.slice(0, hashIdx);
    mode = 'heading';
    ref = anchor.slice(hashIdx + 1);
  } else if (colonIdx !== -1) {
    rel = anchor.slice(0, colonIdx);
    mode = 'lines';
    ref = anchor.slice(colonIdx + 1);
  } else {
    return [`invalid anchor format "${anchor}" (expected path:line, path:start-end, or path#heading)`];
  }
  if (!rel || path.isAbsolute(rel) || rel.split('/').includes('..')) {
    return [`invalid anchor path "${rel}"`];
  }
  const full = path.join(repo, rel);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    return [`anchor target file not found: ${rel}`];
  }
  const text = fs.readFileSync(full, 'utf8');
  if (mode === 'lines') {
    const m = /^([1-9]\d*)(?:-([1-9]\d*))?$/.exec(ref);
    if (!m) return [`invalid line range "${ref}" in anchor "${anchor}"`];
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    const total = text.replace(/\n$/, '').split('\n').length;
    if (start > end || end > total) {
      return [`anchor "${anchor}" out of bounds (file has ${total} line(s))`];
    }
    return [];
  }
  const headings = [...text.matchAll(/^#+\s+(.+)$/gm)].map((h) =>
    h[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
  );
  if (!headings.includes(ref.toLowerCase())) {
    return [`anchor heading "#${ref}" not found in ${rel}`];
  }
  return [];
}

function validateBehaviorFixture(repo, featureDir) {
  const errors = [];
  const matrixPath = path.join(repo, featureDir, 'behavior-matrix.md');
  const specPath = path.join(repo, featureDir, 'spec.md');
  if (!fs.existsSync(matrixPath)) return [`missing ${featureDir}/behavior-matrix.md`];
  if (!fs.existsSync(specPath)) return [`missing ${featureDir}/spec.md`];

  const matrixLines = fs.readFileSync(matrixPath, 'utf8').split(/\r?\n/).filter((l) => l.trim().startsWith('|'));
  if (matrixLines.length < 3) return ['behavior-matrix.md must contain a markdown table with data rows'];
  const header = matrixLines[0].split('|').slice(1, -1).map((c) => c.trim());
  const requiredCols = ['Scenario ID', 'Preconditions', 'Action', 'Observable Result', 'Evidence Anchor', 'Status'];
  for (const col of requiredCols) {
    if (!header.includes(col)) errors.push(`behavior-matrix.md missing column "${col}"`);
  }

  const scenarios = new Map();
  for (const rowLine of matrixLines.slice(2)) {
    const cells = rowLine.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length !== 6) {
      errors.push(`malformed matrix row: ${rowLine}`);
      continue;
    }
    const [id, , , , anchorCell, rawStatus] = cells;
    const status = rawStatus.replace(/^`|`$/g, '');
    if (!['observed', 'inferred', 'unknown'].includes(status)) {
      errors.push(`scenario ${id}: invalid status "${status}"`);
      continue;
    }
    scenarios.set(id, { status, anchorCell });
    const anchors = [...anchorCell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    if (status === 'observed') {
      if (anchors.length === 0) errors.push(`scenario ${id} (observed) is missing an evidence anchor`);
      for (const a of anchors) errors.push(...validateAnchor(repo, a));
    } else if (status === 'inferred') {
      const hasScopeDecision = /scope-decision/i.test(anchorCell);
      if (anchors.length === 0 && !hasScopeDecision) {
        errors.push(`scenario ${id} (inferred) needs an evidence anchor or explicit scope-decision`);
      }
      for (const a of anchors) errors.push(...validateAnchor(repo, a));
    }
  }

  const specText = fs.readFileSync(specPath, 'utf8');
  for (const section of ['## Alternatives', '## Failure Handling', '## Milestones']) {
    if (!specText.includes(section)) errors.push(`spec.md missing "${section}"`);
  }
  const acLines = specText.split(/\r?\n/).filter((l) => /^- AC-\d+/.test(l.trim()));
  if (acLines.length === 0) errors.push('spec.md has no acceptance criteria lines');
  for (const ac of acLines) {
    const refs = [...ac.matchAll(/\bB2S-\d+\b/g)].map((m) => m[0]);
    if (refs.length === 0) {
      errors.push(`AC missing scenario traceability: ${ac}`);
      continue;
    }
    for (const ref of refs) {
      const sc = scenarios.get(ref);
      if (!sc) {
        errors.push(`AC references unknown scenario "${ref}"`);
      } else if (sc.status === 'inferred' && !/scope decision/i.test(ac)) {
        errors.push(`AC tracing inferred scenario "${ref}" must state an explicit scope decision`);
      }
    }
  }
  return errors;
}

function validateTradeoffFixture(repo, featureDir, expectedCandidateSha, { requireBlocker = true } = {}) {
  const errors = [];
  const requiredFiles = ['research-brief.md', 'spec.md', 'advocate-perspective.md', 'adversarial-perspective.md', 'decision-report.md'];
  const contents = {};
  for (const name of requiredFiles) {
    const p = path.join(repo, featureDir, name);
    if (!fs.existsSync(p)) {
      errors.push(`missing ${featureDir}/${name}`);
    } else {
      contents[name] = fs.readFileSync(p, 'utf8');
    }
  }
  if (errors.length > 0) return errors;

  // Procedural invariant validated on the fixture: brief and both perspectives pin the same candidate SHA.
  for (const name of ['research-brief.md', 'advocate-perspective.md', 'adversarial-perspective.md']) {
    const m = /^candidate_sha:\s*([0-9a-f]{7,64})\s*$/m.exec(contents[name]);
    if (!m) errors.push(`${name} missing candidate_sha pin`);
    else if (m[1] !== expectedCandidateSha) {
      errors.push(`${name} candidate_sha ${m[1]} does not match pinned candidate ${expectedCandidateSha}`);
    }
  }
  if (!contents['advocate-perspective.md'].includes('## Supported Benefit')) errors.push('advocate-perspective.md missing Supported Benefit');
  if (!contents['advocate-perspective.md'].includes('## Real Trade-Off')) errors.push('advocate-perspective.md missing Real Trade-Off');
  if (!contents['adversarial-perspective.md'].includes('## Real Trade-Off')) errors.push('adversarial-perspective.md missing Real Trade-Off');
  if (!contents['adversarial-perspective.md'].includes('## Disputed Claim')) errors.push('adversarial-perspective.md missing Disputed Claim');
  if (requireBlocker && !contents['adversarial-perspective.md'].includes('## Blocker')) {
    errors.push('adversarial-perspective.md missing Blocker');
  }

  for (const name of ['advocate-perspective.md', 'adversarial-perspective.md', 'decision-report.md']) {
    const anchors = [...contents[name].matchAll(/^anchor:\s*(.+)$/gm)].map((m) => m[1].trim());
    if (anchors.length === 0) errors.push(`${name} has no evidence anchor`);
    for (const a of anchors) errors.push(...validateAnchor(repo, a));
  }
  return errors;
}

function validateMediatedReport(text) {
  const errors = [];
  for (const required of [
    'advocate-perspective.md',
    'adversarial-perspective.md',
    'Supported Benefit',
    'Real Trade-Off',
    'Disputed Claim',
    'Condition to Change Recommendation',
    'Cross-Model Audit Ledger',
    'Mediation adds no auditor',
  ]) {
    if (!text.includes(required)) errors.push(`mediated report missing "${required}"`);
  }
  return errors;
}

function runVerifySpecs(repo) {
  return spawnSync(process.execPath, [VERIFY_SCRIPT, '--specs', path.join(repo, 'specs')], { encoding: 'utf8', env: ENV });
}

describe('v0.3.5 T2 playbooks (behavior-to-spec, tradeoff-review) walkthrough fixtures, freshness, blockers, and escalation', () => {
  test('behavior-to-spec fixture exercises observation->matrix->spec traceability, anchor validation failures, blocker cap, and A2 closeout', () => {
    const f = fixture();
    const started = ok(f, 'init', '--profile', 'rcstack-research', '--playbook', 'behavior-to-spec', '--tier', '2', '--goal', 'derive spec from observed sync-client behavior');
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.profile, 'rcstack-research');
    assert.equal(shown.playbook, 'behavior-to-spec');
    assert.equal(started.required_assurance, 'A2');

    let rev = move(f, 'RESEARCHING', started.rev).rev;
    rev = move(f, 'PLANNING', rev).rev;
    rev = move(f, 'EXECUTING', rev).rev;

    // Create actual feature-local observation artifacts beside specs/sync-client/spec.md.
    const featureDir = 'specs/sync-client';
    const writeFeature = (rel, content) => {
      const full = path.join(f.repo, featureDir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };
    writeFeature(
      'sync-trace.log',
      [
        '2026-12-01T09:00:01Z PUT /v2/notes/N1 If-Match="rev-3" -> 200 rev=4',
        '2026-12-01T09:01:10Z PUT /v2/notes/N1 If-Match="rev-3" -> 409 Conflict; created "N1 (conflict copy)"',
        '2026-12-01T09:05:00Z OFFLINE_FLUSH count=3 order=FIFO retry_503=exponential_backoff',
        '',
      ].join('\n'),
    );
    writeFeature(
      'docs-limits.md',
      ['# Sync Client Docs', '', '## Limits', '', 'Attachments up to 25 MB are supported.', ''].join('\n'),
    );
    const validMatrix = [
      '# Behavior Matrix: sync-client',
      '',
      '| Scenario ID | Preconditions | Action | Observable Result | Evidence Anchor | Status |',
      '| --- | --- | --- | --- | --- | --- |',
      '| B2S-01 | Online client with note N1 at rev 3 | Save edit to N1 | Server returns 200 and rev 4 via If-Match | `specs/sync-client/sync-trace.log:1` | `observed` |',
      '| B2S-02 | Concurrent edit advances remote rev to 4 | Push stale rev 3 edit | Server returns 409; client keeps conflict copy | `specs/sync-client/sync-trace.log:2` | `observed` |',
      '| B2S-03 | Attachment larger than documented cap | Trigger sync | Exact byte cap inferred as 25 MiB from docs | `specs/sync-client/docs-limits.md#limits` | `inferred` |',
      '| B2S-04 | Refresh token rotated while edits queued | Reconnect client | Queued edit survival unverified | No authorized rotation probe | `unknown` |',
      '',
    ].join('\n');
    const specV1 = [
      '# Spec: sync-client',
      '',
      '## Acceptance Criteria',
      '- AC-1 (B2S-01, observed): Optimistic concurrency sends If-Match and updates local revision.',
      '- AC-2 (B2S-02, observed): HTTP 409 preserves local draft as a non-destructive conflict copy.',
      '- AC-3 (B2S-03, inferred): Explicit scope decision to enforce a 25 MiB (26214400-byte) attachment cap.',
      '',
      '## Alternatives',
      '- REST ETag/If-Match vs. CRDT sync engine.',
      '',
      '## Failure Handling',
      '- Handle 409 conflict copies and 503 exponential backoff (B2S-04 re-auth queue behavior not yet addressed).',
      '',
      '## Milestones',
      '- M1 local store, M2 sync queue, M3 conflict UI.',
      '',
    ].join('\n');
    writeFeature('behavior-matrix.md', validMatrix);
    writeFeature('spec.md', specV1);

    // Positive traceability check (fixture behavioral helper) + mechanical rcstack spec-layout check.
    assert.deepEqual(validateBehaviorFixture(f.repo, featureDir), []);
    assert.equal(runVerifySpecs(f.repo).status, 0, 'verify.mjs --specs must pass on valid feature-local spec layout');

    // Negative fixture checks: missing/invalid evidence anchors, invalid status, broken AC traceability must fail.
    const checkMutated = (rel, mutatedText, pattern, label) => {
      const target = path.join(f.repo, featureDir, rel);
      const saved = fs.readFileSync(target, 'utf8');
      try {
        fs.writeFileSync(target, mutatedText);
        const errs = validateBehaviorFixture(f.repo, featureDir);
        assert.ok(errs.some((e) => pattern.test(e)), `${label}: expected ${pattern}, got ${JSON.stringify(errs)}`);
      } finally {
        fs.writeFileSync(target, saved);
      }
    };
    checkMutated(
      'behavior-matrix.md',
      validMatrix.replace('`specs/sync-client/sync-trace.log:1`', 'none'),
      /missing an evidence anchor/,
      'missing observed anchor',
    );
    checkMutated(
      'behavior-matrix.md',
      validMatrix.replace('sync-trace.log:1', 'missing.log:1'),
      /anchor target file not found/,
      'nonexistent anchor file',
    );
    checkMutated(
      'behavior-matrix.md',
      validMatrix.replace('sync-trace.log:1', 'sync-trace.log:99'),
      /out of bounds/,
      'out-of-bounds line anchor',
    );
    checkMutated(
      'behavior-matrix.md',
      validMatrix.replace('docs-limits.md#limits', 'docs-limits.md#no-such-heading'),
      /anchor heading .* not found/,
      'missing heading anchor',
    );
    checkMutated(
      'behavior-matrix.md',
      validMatrix.replace('`inferred`', '`assumed`'),
      /invalid status "assumed"/,
      'invalid matrix status',
    );
    checkMutated(
      'spec.md',
      specV1.replace('B2S-02', 'B2S-99'),
      /unknown scenario "B2S-99"/,
      'dangling AC scenario reference',
    );

    // Commit v1 artifacts and admit receipt with SIMULATED audit_blockers: 1 (modeling open blocker on B2S-04 unknown).
    // Note: audit_blockers/audit_majors are simulated test inputs; this test does NOT execute an AI audit.
    const v1Files = [
      'specs/sync-client/behavior-matrix.md',
      'specs/sync-client/docs-limits.md',
      'specs/sync-client/spec.md',
      'specs/sync-client/sync-trace.log',
    ];
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'add behavior-to-spec fixture v1');
    const head1 = git(f.repo, 'rev-parse', 'HEAD');
    const blockedReceipt = writeReceipt(f, f.base, head1, v1Files, {
      slice: 'behavior-to-spec v1 (simulated blocker on unresolved unknown)',
      verify_cmd: 'node scripts/verify.mjs --specs specs',
      checks_passed: ['mechanical', 'behavioral'],
      audit_blockers: 1,
      audit_majors: 0,
    });
    rev = move(f, 'VERIFYING', rev).rev;
    const afterBlocked = move(f, 'AUDITING', rev, ...auditArgs(blockedReceipt));
    assert.equal(afterBlocked.achieved_assurance, 'A1', 'simulated open Blocker caps achieved assurance at A1');
    assert.match(run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(afterBlocked.rev)).stderr, /ASSURANCE_GAP/);

    // Return to EXECUTING, surface B2S-04 unknown explicitly as a pre-implementation gate, commit v2.
    rev = move(f, 'EXECUTING', afterBlocked.rev).rev;
    writeFeature(
      'spec.md',
      specV1.replace(
        '(B2S-04 re-auth queue behavior not yet addressed).',
        '(B2S-04 unknown surfaced as explicit pre-implementation verification gate before coding).',
      ),
    );
    assert.deepEqual(validateBehaviorFixture(f.repo, featureDir), []);
    assert.equal(runVerifySpecs(f.repo).status, 0);
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'surface B2S-04 unknown in failure handling');
    const head2 = git(f.repo, 'rev-parse', 'HEAD');

    // Admit integrated receipt with SIMULATED clean audit counts (0 blockers, 0 majors) -> A2 -> close.
    const cleanReceipt = writeReceipt(f, f.base, head2, v1Files, {
      slice: 'behavior-to-spec v2 integrated (simulated clean audit input)',
      verify_cmd: 'node scripts/verify.mjs --specs specs',
      checks_passed: ['mechanical', 'behavioral'],
      audit_blockers: 0,
      audit_majors: 0,
    });
    rev = move(f, 'VERIFYING', rev).rev;
    const audited = move(f, 'AUDITING', rev, ...auditArgs(cleanReceipt));
    assert.equal(audited.achieved_assurance, 'A2');
    rev = move(f, 'AWAITING_REVIEW', audited.rev).rev;
    rev = move(f, 'SHIPPED', rev).rev;
    assert.equal(ok(f, 'close', '--expected-rev', String(rev)).phase, 'CLOSED');
  });

  test('tradeoff-review fixture exercises separate perspectives, anchor checks, blocker cap, zero-commit mediation, stale HEAD gate, and Tier 3 escalation', () => {
    const f = fixture();
    // Commit pinned candidate files first so candidate_sha is a real commit in this fixture repo.
    fs.mkdirSync(path.join(f.repo, 'src'), { recursive: true });
    fs.mkdirSync(path.join(f.repo, 'bench'), { recursive: true });
    fs.writeFileSync(
      path.join(f.repo, 'src/cache-store.mjs'),
      [
        'export function openCache(state) {',
        '  if (state.corrupt) {',
        '    throw new Error("SQLITE_CORRUPT");',
        '  }',
        '  return { ready: true };',
        '}',
        '',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(f.repo, 'bench/metrics.log'),
      [
        'cold_start_ms_before=4800',
        'cold_start_ms_after=190 runs=10',
        'disk_footprint_mb_per_replica=180',
        'wal_read_only_64_workers_p99_ms=9.2 write_load_pct=0',
        '',
      ].join('\n'),
    );
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'pin candidate v1');
    const candidateSha1 = git(f.repo, 'rev-parse', 'HEAD');

    const started = ok(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'tradeoff-review', '--tier', '2', '--goal', 'evaluate local cache candidate');
    assert.equal(ok(f, 'show', '--json').base_sha, candidateSha1);
    let rev = move(f, 'RESEARCHING', started.rev).rev;
    rev = move(f, 'PLANNING', rev).rev;
    rev = move(f, 'EXECUTING', rev).rev;

    const featureDir = 'specs/cache-tradeoff';
    const writeFeature = (rel, content) => {
      const full = path.join(f.repo, featureDir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };
    const writePerspectives = (pinnedSha, { blockerOpen }) => {
      writeFeature(
        'research-brief.md',
        `# Candidate Brief\n\ncandidate_sha: ${pinnedSha}\nConstraints: crash-safe startup, p99 <= 15ms.\n`,
      );
      writeFeature(
        'spec.md',
        '# Spec: cache-tradeoff\n\nEvaluate local cache candidate against in-memory LRU baseline.\n',
      );
      writeFeature(
        'advocate-perspective.md',
        [
          '# Advocate Perspective',
          `candidate_sha: ${pinnedSha}`,
          '',
          '## Supported Benefit',
          'Cold-start warmup drops from 4800ms to 190ms across 10 runs.',
          'anchor: bench/metrics.log:1-2',
          '',
          '## Real Trade-Off',
          'Adds 180 MB disk footprint per replica.',
          'anchor: bench/metrics.log:3',
          '',
          '## Concurrency Claim',
          'WAL read benchmark reaches 9.2ms p99 under 64 workers.',
          'anchor: bench/metrics.log:4',
          '',
        ].join('\n'),
      );
      const blockerSection = blockerOpen
        ? [
            '## Blocker',
            'Corrupt cache file throws unhandled SQLITE_CORRUPT on startup.',
            'anchor: src/cache-store.mjs:3',
          ]
        : [
            '## Resolved Blocker',
            'Corrupt cache startup now rebuilds cleanly instead of throwing.',
            'anchor: src/cache-store.mjs:3',
          ];
      writeFeature(
        'adversarial-perspective.md',
        [
          '# Adversarial Perspective',
          `candidate_sha: ${pinnedSha}`,
          '',
          '## Real Trade-Off',
          'Confirms 180 MB disk overhead per replica.',
          'anchor: bench/metrics.log:3',
          '',
          '## Disputed Claim',
          'Benchmark ran at 0% write load; mixed 80/20 checkpoint tail latency is unmeasured.',
          'anchor: bench/metrics.log:4',
          '',
          ...blockerSection,
          '',
        ].join('\n'),
      );
      writeFeature(
        'decision-report.md',
        [
          '# Decision Report',
          `candidate_sha: ${pinnedSha}`,
          'Preserves raw advocate-perspective.md and adversarial-perspective.md.',
          'anchor: bench/metrics.log:1-4',
          'anchor: src/cache-store.mjs:1-6',
          '',
        ].join('\n'),
      );
    };

    writePerspectives(candidateSha1, { blockerOpen: true });

    // Positive fixture validation + real mechanical verify.mjs --specs check.
    assert.deepEqual(validateTradeoffFixture(f.repo, featureDir, candidateSha1, { requireBlocker: true }), []);
    assert.equal(runVerifySpecs(f.repo).status, 0);

    // Negative fixture checks: missing anchor, out-of-bounds anchor, stale candidate_sha, missing perspective fail validation.
    const advPath = path.join(f.repo, featureDir, 'advocate-perspective.md');
    const advSaved = fs.readFileSync(advPath, 'utf8');
    fs.writeFileSync(advPath, advSaved.replace(/^anchor:.*$/gm, ''));
    assert.ok(validateTradeoffFixture(f.repo, featureDir, candidateSha1).some((e) => /no evidence anchor/.test(e)));
    fs.writeFileSync(advPath, advSaved.replace('bench/metrics.log:1-2', 'bench/metrics.log:99'));
    assert.ok(validateTradeoffFixture(f.repo, featureDir, candidateSha1).some((e) => /out of bounds/.test(e)));
    fs.writeFileSync(advPath, advSaved);

    const negPath = path.join(f.repo, featureDir, 'adversarial-perspective.md');
    const negSaved = fs.readFileSync(negPath, 'utf8');
    fs.writeFileSync(negPath, negSaved.replace(candidateSha1, '0000000'));
    assert.ok(validateTradeoffFixture(f.repo, featureDir, candidateSha1).some((e) => /does not match pinned candidate/.test(e)));
    fs.rmSync(negPath);
    assert.ok(validateTradeoffFixture(f.repo, featureDir, candidateSha1).some((e) => /missing .*adversarial-perspective\.md/.test(e)));
    fs.writeFileSync(negPath, negSaved);

    // Commit v1 with open Blocker -> SIMULATED audit_blockers: 1 caps achieved assurance at A1 and blocks AWAITING_REVIEW.
    const v1Files = [
      'specs/cache-tradeoff/adversarial-perspective.md',
      'specs/cache-tradeoff/advocate-perspective.md',
      'specs/cache-tradeoff/decision-report.md',
      'specs/cache-tradeoff/research-brief.md',
      'specs/cache-tradeoff/spec.md',
    ];
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'add tradeoff review artifacts v1');
    const head1 = git(f.repo, 'rev-parse', 'HEAD');
    const blockedReceipt = writeReceipt(f, candidateSha1, head1, v1Files, {
      slice: 'tradeoff v1 (simulated open blocker)',
      verify_cmd: 'node scripts/verify.mjs --specs specs',
      checks_passed: ['mechanical', 'behavioral'],
      audit_blockers: 1,
      audit_majors: 0,
    });
    rev = move(f, 'VERIFYING', rev).rev;
    const afterBlocked = move(f, 'AUDITING', rev, ...auditArgs(blockedReceipt));
    assert.equal(afterBlocked.achieved_assurance, 'A1', 'simulated open Blocker caps achieved assurance at A1');
    assert.match(run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(afterBlocked.rev)).stderr, /ASSURANCE_GAP/);

    // Resolve blocker in candidate, re-pin perspectives to new candidate SHA, and admit integrated receipt at A2.
    rev = move(f, 'EXECUTING', afterBlocked.rev).rev;
    const candidateSha2 = commitFile(
      f.repo,
      'src/cache-store.mjs',
      [
        'export function openCache(state) {',
        '  if (state.corrupt) {',
        '    return { ready: true, rebuilt: true };',
        '  }',
        '  return { ready: true, rebuilt: false };',
        '}',
        '',
      ].join('\n'),
      'rebuild cache on corrupt startup',
    );
    writePerspectives(candidateSha2, { blockerOpen: false });
    assert.deepEqual(validateTradeoffFixture(f.repo, featureDir, candidateSha2, { requireBlocker: false }), []);
    assert.equal(runVerifySpecs(f.repo).status, 0);
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 're-pin perspectives and resolve blocker');
    const head2 = git(f.repo, 'rev-parse', 'HEAD');

    const v2Files = [...v1Files, 'src/cache-store.mjs'];
    const cleanReceipt = writeReceipt(f, candidateSha1, head2, v2Files, {
      slice: 'tradeoff v2 integrated (simulated clean audit input)',
      verify_cmd: 'node scripts/verify.mjs --specs specs',
      checks_passed: ['mechanical', 'behavioral'],
      audit_blockers: 0,
      audit_majors: 0,
    });
    rev = move(f, 'VERIFYING', rev).rev;
    const audited = move(f, 'AUDITING', rev, ...auditArgs(cleanReceipt));
    assert.equal(audited.achieved_assurance, 'A2');

    // Deliver mediated Review Map outside the git working tree after receipt admission: zero new commits, tree stays clean.
    const reviewMap = [
      '# Review Map: cache-tradeoff',
      '- Sources: advocate-perspective.md, adversarial-perspective.md',
      '- Supported Benefit: cold-start 4800ms -> 190ms (bench/metrics.log:1-2)',
      '- Real Trade-Off: +180 MB disk per replica (bench/metrics.log:3)',
      '- Disputed Claim: read-only WAL benchmark leaves mixed 80/20 checkpoint tail latency unmeasured (bench/metrics.log:4)',
      '- Condition to Change Recommendation: 10-minute mixed 80/20 load test measuring p99 latency under checkpoints',
      '- Cross-Model Audit Ledger: sole formal auditor simulated counts 0 blockers / 0 majors (Mediation adds no auditor or audit count)',
      '',
    ].join('\n');
    assert.deepEqual(validateMediatedReport(reviewMap), []);
    const awaiting = move(f, 'AWAITING_REVIEW', audited.rev);
    assert.equal(awaiting.achieved_assurance, 'A2');
    assert.equal(git(f.repo, 'rev-parse', 'HEAD'), head2, 'post-receipt mediation adds no source commit');
    assert.equal(git(f.repo, 'status', '--porcelain'), '');
    assert.equal(run(f, 'reconcile').status, 0);

    // Post-audit candidate commit: rc-state.mjs detects HEAD_MOVED and refuses SHIPPED / AWAITING_REVIEW with ASSURANCE_GAP.
    // Note: rc-state.mjs enforces receipt/HEAD alignment only; re-pinning both perspectives is a playbook-procedural check.
    commitFile(f.repo, 'src/cache-store.mjs', 'export function openCache() { return { ready: true, v: 3 }; }\n', 'post-audit candidate edit');
    const drift = run(f, 'reconcile');
    assert.equal(drift.status, 2);
    assert.deepEqual(drift.json.drift.map((d) => d.code), ['HEAD_MOVED']);
    const staleShip = run(f, 'transition', '--to', 'SHIPPED', '--expected-rev', String(awaiting.rev));
    assert.equal(staleShip.status, 1);
    assert.match(staleShip.stderr, /ASSURANCE_GAP/);

    // Returning through EXECUTING -> VERIFYING -> AUDITING without a fresh integrated receipt keeps achieved at A0 and blocks AWAITING_REVIEW.
    rev = move(f, 'EXECUTING', awaiting.rev).rev;
    rev = move(f, 'VERIFYING', rev).rev;
    const staleAuditing = move(f, 'AUDITING', rev);
    assert.equal(staleAuditing.achieved_assurance, 'A0');
    const staleAwaiting = run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(staleAuditing.rev));
    assert.equal(staleAwaiting.status, 1);
    assert.match(staleAwaiting.stderr, /ASSURANCE_GAP/);

    // Escalation to Tier 3 atomically persists rcstack-engineering / security-critical (DEC-016).
    const escalated = move(f, 'EXECUTING', staleAuditing.rev, '--escalate-tier', '3');
    const escShown = ok(f, 'show', '--json');
    assert.equal(escShown.profile, 'rcstack-engineering');
    assert.equal(escShown.playbook, 'security-critical');
    assert.equal(escalated.risk_tier, 3);
    assert.equal(escalated.required_assurance, 'A3');
    assert.equal(escalated.achieved_assurance, 'A0');
    assert.equal(escShown.escalated_from_tier, 2);
  });
});

// ------------------------------------------------------------------------------------------
// Test-only fixture validators for v0.3.6 walkthrough behavioral checks (AC5, AC6, AC7, AC8, AC9).
// IMPORTANT: These helpers live in tests/ only and are NOT production enforcement scripts.
// Scripts enforce state/HEAD alignment, receipt gates, and consensus telemetry identities;
// document structure, taste-evidence limits, blind rounds, and renderer checks remain
// playbook-procedural and independent-audit responsibilities.
// ------------------------------------------------------------------------------------------

function validateTasteFixture(repo, featureDir) {
  const errors = [];
  const guidePath = path.join(repo, featureDir, 'taste-guide.md');
  const appPath = path.join(repo, featureDir, 'application-check.md');
  if (!fs.existsSync(guidePath)) return [`missing ${featureDir}/taste-guide.md`];
  if (!fs.existsSync(appPath)) return [`missing ${featureDir}/application-check.md`];

  const guide = fs.readFileSync(guidePath, 'utf8');
  const blocks = guide.split(/(?=^### T-\d{3}\b)/m).filter((b) => /^### T-\d{3}\b/.test(b));
  if (blocks.length === 0) errors.push('taste-guide.md contains no T-NNN principle sections');

  const ids = new Set();
  const extractedScreens = new Set();
  const extractMatch = /^Extraction Scope:\s*(.+)$/m.exec(guide);
  if (extractMatch) {
    for (const s of extractMatch[1].split(',').map((x) => x.trim()).filter(Boolean)) extractedScreens.add(s);
  }

  for (const block of blocks) {
    const id = /^### (T-\d{3})\b/.exec(block)[1];
    if (ids.has(id)) errors.push(`duplicate principle id ${id}`);
    ids.add(id);

    const anchorMatch = /^- Reference Anchor:\s*(.+)$/m.exec(block);
    if (!anchorMatch) errors.push(`${id}: missing Reference Anchor`);
    else errors.push(...validateAnchor(repo, anchorMatch[1]).map((e) => `${id}: ${e}`));

    const scopeMatch = /^- Evidence Scope:\s*(.+)$/m.exec(block);
    const scope = scopeMatch ? scopeMatch[1].trim().toLowerCase() : '';
    if (!scope) errors.push(`${id}: missing Evidence Scope`);

    const rationaleMatch = /^- Rationale Label:\s*(observed|documented|inferred)\b/mi.exec(block);
    if (!rationaleMatch) errors.push(`${id}: missing Rationale Label (observed|documented|inferred)`);

    // Static screenshot evidence cannot establish observed motion, keyboard, or responsive behavior (AC6).
    if (scope.includes('static-screenshot') && /^- Observation:.*\b(animation|motion|transition|keyboard|responsive)\b/im.test(block)) {
      if (!/unknown|not established/i.test(block)) {
        errors.push(`${id}: static-screenshot evidence cannot claim observed motion/keyboard/responsive behavior`);
      }
    }

    for (const field of ['Benefit:', 'Cost / Trade-Off:', 'Applicable Context:', 'Do Not Apply When:', 'Example:', 'Counterexample:', 'Target Adaptation:']) {
      if (!block.includes(`- ${field}`)) errors.push(`${id}: missing "- ${field}"`);
    }
  }

  const app = fs.readFileSync(appPath, 'utf8');
  const caseMatch = /^Application Case:\s*(.+)$/m.exec(app);
  if (!caseMatch) {
    errors.push('application-check.md missing Application Case');
  } else if (extractedScreens.has(caseMatch[1].trim())) {
    errors.push(`application-check.md must use a case excluded from extraction (got "${caseMatch[1].trim()}")`);
  }
  const citedIds = [...app.matchAll(/\b(T-\d{3})\b/g)].map((m) => m[1]);
  if (citedIds.length === 0) errors.push('application-check.md cites no T-NNN principles');
  for (const cid of citedIds) {
    if (!ids.has(cid)) errors.push(`application-check.md references unknown principle ${cid}`);
  }
  return errors;
}

/**
 * Test-only model of the consensus playbook's non-greedy panel preflight search (AC7, AC8):
 * finds a complete eligible assignment for 3 seats + 1 sole formal auditor from the report
 * author's review_matrix, preferring provider diversity only among eligible assignments.
 */
function preflightConsensusPanel({ seatChains, reviewMatrix, availableModels, providerOf = {} }) {
  const isAvailable = (m) => availableModels.some((live) => sameModel(live, m));
  const seats = ['deep_grounding', 'systems_research', 'architect_blueprint'];
  const eligible = [];

  function search(idx, chosen) {
    if (idx === seats.length) {
      const reportAuthor = chosen.architect_blueprint;
      const entry = Object.entries(reviewMatrix).find(([k]) => sameModel(k, reportAuthor))?.[1];
      if (!entry) return;
      const auditorChain = [entry.primary, entry.fallback].filter(Boolean);
      for (const auditor of auditorChain) {
        if (!isAvailable(auditor)) continue;
        if (Object.values(chosen).some((p) => sameModel(p, auditor))) continue;
        const providers = new Set(Object.values(chosen).map((m) => providerOf[m]).filter(Boolean));
        eligible.push({ panel: { ...chosen }, auditor, providerCount: providers.size });
        break;
      }
      return;
    }
    const seat = seats[idx];
    for (const candidate of seatChains[seat] ?? []) {
      if (!isAvailable(candidate)) continue;
      if (Object.values(chosen).some((p) => sameModel(p, candidate))) continue;
      chosen[seat] = candidate;
      search(idx + 1, chosen);
      delete chosen[seat];
    }
  }
  search(0, {});
  if (eligible.length === 0) return null;
  eligible.sort((a, b) => b.providerCount - a.providerCount);
  return eligible[0];
}

const CONSENSUS_OUTCOMES = new Set(['unanimous', 'conditional', 'majority-with-dissent', 'unresolved']);
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

function validateConsensusFixture(repo, featureDir, { expectedBriefDigest }) {
  const errors = [];
  const positionsPath = path.join(repo, featureDir, 'consensus-positions.md');
  const reportPath = path.join(repo, featureDir, 'consensus-report.md');
  if (!fs.existsSync(positionsPath)) return [`missing ${featureDir}/consensus-positions.md`];
  if (!fs.existsSync(reportPath)) return [`missing ${featureDir}/consensus-report.md`];

  const posText = fs.readFileSync(positionsPath, 'utf8');
  const repText = fs.readFileSync(reportPath, 'utf8');
  if (UUID_RE.test(posText) || UUID_RE.test(repText)) {
    errors.push('machine-specific UUID/connection ID persisted in consensus documents');
  }
  for (const [label, txt] of [['consensus-positions.md', posText], ['consensus-report.md', repText]]) {
    const m = /^brief_digest:\s*(\S+)$/m.exec(txt);
    if (!m || m[1] !== expectedBriefDigest) {
      errors.push(`${label}: brief_digest mismatch (expected ${expectedBriefDigest}, got ${m?.[1] ?? 'missing'})`);
    }
  }
  for (const heading of ['## Round 1: Blind Initial Positions', '## Round 2: Challenge Round', '## Final Positions']) {
    if (!posText.includes(heading)) errors.push(`consensus-positions.md missing "${heading}"`);
  }

  const members = [...posText.matchAll(/^- (M\d+)\s*\|\s*seat=([a-z_]+)\s*\|\s*actual_model=([^|\n]+)\s*\|\s*final_stance=([^\n]+)$/gm)].map((m) => ({
    id: m[1],
    seat: m[2],
    model: m[3].trim(),
    stance: m[4].trim(),
  }));
  const distinct = [];
  for (const m of members) {
    if (!distinct.some((seen) => sameModel(seen, m.model))) distinct.push(m.model);
  }
  if (distinct.length < 3) errors.push(`fewer than 3 identity-distinct participants (got ${distinct.length})`);

  const outcomeMatch = /^outcome:\s*(\S+)$/m.exec(repText);
  const outcome = outcomeMatch ? outcomeMatch[1] : '';
  if (!CONSENSUS_OUTCOMES.has(outcome)) {
    errors.push(`invalid consensus outcome "${outcome}"`);
  } else if (outcome === 'unanimous') {
    const stances = new Set(members.map((m) => m.stance));
    if (stances.size > 1) errors.push('outcome "unanimous" claimed while participants hold differing final stances');
  } else if (outcome === 'majority-with-dissent' && !/## Minority Dissent/i.test(repText)) {
    errors.push('majority-with-dissent report must preserve "## Minority Dissent"');
  } else if (outcome === 'conditional' && !/## Conditions/i.test(repText)) {
    errors.push('conditional report must state "## Conditions"');
  }
  return errors;
}

function writeRepoFile(repo, rel, content) {
  const full = path.join(repo, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

describe('v0.3.6 T2 playbooks (artifact-build, acquire-taste, consensus) walkthrough fixtures, freshness, blockers, and escalation', () => {
  test('artifact-build T2 state enforces blocker caps, stale HEAD reset, and Tier 3 escalation (AC2, AC5, AC9)', () => {
    const f = fixture();
    const baseSha = f.base;
    const initRes = ok(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'artifact-build', '--tier', '2', '--goal', 'Deliver verified retry-delay HTML/SVG explainer');
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.profile, 'rcstack-engineering');
    assert.equal(shown.playbook, 'artifact-build');
    assert.equal(initRes.required_assurance, 'A2');

    const html = '<!doctype html><title>Retry</title><svg></svg>\n';
    const sha = crypto.createHash('sha256').update(html).digest('hex');
    writeRepoFile(f.repo, 'artifacts/README.md', '# Artifacts\n- `artifacts/retry/index.html`\n');
    writeRepoFile(f.repo, 'artifacts/retry/index.html', html);
    writeRepoFile(f.repo, 'specs/retry-explainer/spec.md', '# Spec: Retry Explainer\n');
    writeRepoFile(f.repo, 'specs/retry-explainer/artifact-verification.md', `output_sha256: ${sha}\nrenderer_evidence: recorded\nindependent_review: completed\n`);
    assert.equal(runVerifySpecs(f.repo).status, 0);

    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'artifact candidate v1');
    const head1 = git(f.repo, 'rev-parse', 'HEAD');

    let rev = move(f, 'RESEARCHING', initRes.rev).rev;
    rev = move(f, 'PLANNING', rev).rev;
    rev = move(f, 'EXECUTING', rev).rev;
    rev = move(f, 'VERIFYING', rev).rev;

    // Simulated auditor Blocker caps achieved assurance at A1 and blocks AWAITING_REVIEW.
    const artFiles = [
      'artifacts/README.md',
      'artifacts/retry/index.html',
      'specs/retry-explainer/artifact-verification.md',
      'specs/retry-explainer/spec.md',
    ];
    const blockedReceipt = writeReceipt(f, baseSha, head1, artFiles, {
      slice: 'artifact-build candidate v1',
      verify_cmd: 'node scripts/verify.mjs --specs specs',
      checks_passed: ['mechanical', 'behavioral'],
      audit_blockers: 1,
      audit_majors: 0,
    });
    const capped = move(f, 'AUDITING', rev, ...auditArgs(blockedReceipt));
    assert.equal(capped.achieved_assurance, 'A1');
    const refused = run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(capped.rev));
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /ASSURANCE_GAP/);

    // Repair artifact + verification digest, re-admit clean integrated receipt (simulated 0 blockers) -> A2.
    rev = move(f, 'EXECUTING', capped.rev).rev;
    const htmlV2 = '<!doctype html><title>Retry v2</title><svg></svg>\n';
    const shaV2 = crypto.createHash('sha256').update(htmlV2).digest('hex');
    writeRepoFile(f.repo, 'artifacts/retry/index.html', htmlV2);
    writeRepoFile(f.repo, 'specs/retry-explainer/artifact-verification.md', `output_sha256: ${shaV2}\nrenderer_evidence: recorded\nindependent_review: completed\n`);
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'artifact candidate v2');
    const head2 = git(f.repo, 'rev-parse', 'HEAD');

    const cleanReceipt = writeReceipt(f, baseSha, head2, artFiles, {
      slice: 'artifact-build integrated v2',
      verify_cmd: 'node scripts/verify.mjs --specs specs',
      checks_passed: ['mechanical', 'behavioral'],
      audit_blockers: 0,
      audit_majors: 0,
    });
    rev = move(f, 'VERIFYING', rev).rev;
    const audited = move(f, 'AUDITING', rev, ...auditArgs(cleanReceipt));
    assert.equal(audited.achieved_assurance, 'A2');
    const awaiting = move(f, 'AWAITING_REVIEW', audited.rev);
    assert.equal(awaiting.achieved_assurance, 'A2');

    // Post-audit commit moves HEAD -> reconcile reports drift and assurance resets to A0; Tier 3 escalation persists security-critical.
    commitFile(f.repo, 'artifacts/retry/index.html', '<!doctype html><title>Unverified edit</title>\n', 'post-audit edit');
    const drift = run(f, 'reconcile');
    assert.equal(drift.status, 2);
    assert.deepEqual(drift.json.drift.map((d) => d.code), ['HEAD_MOVED']);
    const escalated = move(f, 'EXECUTING', awaiting.rev, '--escalate-tier', '3');
    const escShown = ok(f, 'show', '--json');
    assert.equal(escShown.profile, 'rcstack-engineering');
    assert.equal(escShown.playbook, 'security-critical');
    assert.equal(escalated.risk_tier, 3);
    assert.equal(escalated.required_assurance, 'A3');
    assert.equal(escalated.achieved_assurance, 'A0');
  });

  test('acquire-taste T2 fixture validates anchored T-NNN principles, static-screenshot motion limits, and excluded application check (AC6)', () => {
    const f = fixture();
    const baseSha = f.base;
    const initRes = ok(f, 'init', '--profile', 'rcstack-research', '--playbook', 'acquire-taste', '--tier', '2', '--goal', 'Extract design principles from admired workspace UI');
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.profile, 'rcstack-research');
    assert.equal(shown.playbook, 'acquire-taste');
    assert.equal(initRes.required_assurance, 'A2');

    writeRepoFile(
      f.repo,
      'specs/dashboard-taste/reference-notes.md',
      [
        '# Reference Notes (Pinned Capture 2026-12-08)',
        'Line 2: Static screenshot of Workspace Overview shows a single high-contrast primary action and muted secondary badges.',
        'Line 3: Public style guide documents an 8px spacing rhythm and explicit tabular numerals in metric cards.',
        'Line 4: Motion, focus order, and narrow-viewport reflow are NOT observable from the static screenshot (status: unknown).',
        '',
      ].join('\n'),
    );
    writeRepoFile(f.repo, 'specs/dashboard-taste/spec.md', '# Spec: Dashboard Taste Analysis\n');
    const validGuide = [
      '# Taste Guide',
      'Extraction Scope: workspace-overview, project-list',
      '',
      '### T-001 — Single Primary Action Per Surface',
      '- Reference Anchor: specs/dashboard-taste/reference-notes.md:2',
      '- Evidence Scope: static-screenshot',
      '- Observation: One filled accent button appears in the top header while sibling controls stay neutral.',
      '- Rationale Label: inferred',
      '- Benefit: Clarifies the default next step for scanning users.',
      '- Cost / Trade-Off: Slows expert users who frequently trigger two equally weighted actions.',
      '- Applicable Context: Primary task headers with one dominant workflow.',
      '- Do Not Apply When: Split decision toolbars where approve and reject carry equal urgency.',
      '- Example: Keep "Create Release" solid accent and "Export JSON" subtle neutral.',
      '- Counterexample: (Hypothetical) Styling Save, Export, and Delete with identical solid accent fills.',
      '- Target Adaptation: Apply to Settings header and verify via visual review of action contrast.',
      '',
      '### T-002 — Tabular Numerals on Aligned Metrics',
      '- Reference Anchor: specs/dashboard-taste/reference-notes.md:3',
      '- Evidence Scope: documented-style-guide',
      '- Observation: Metric summaries specify tabular numerals on an 8px spacing grid.',
      '- Rationale Label: documented',
      '- Benefit: Keeps multi-row numbers vertically aligned for rapid comparison.',
      '- Cost / Trade-Off: Slightly wider horizontal footprint in narrow badges.',
      '- Applicable Context: Numeric tables and KPI cards.',
      '- Do Not Apply When: Running prose paragraphs.',
      '- Example: Use tabular numerals in billing usage tables.',
      '- Counterexample: (Hypothetical) Proportional digits jittering across stacked latency rows.',
      '- Target Adaptation: Enable tabular-nums on numeric columns in Billing Usage and inspect alignment.',
      '',
    ].join('\n');
    const validApp = [
      '# Application Check',
      'Application Case: settings-billing',
      '',
      '- Decision 1 (T-001): Keep "Update Plan" as the sole primary accent button; demote "Download Invoice" to neutral.',
      '- Decision 2 (T-002): Render invoice amounts with tabular numerals for vertical scanning.',
      '- Exception: Cancellation confirmation dialog retains a distinct destructive control outside T-001.',
      '',
    ].join('\n');
    writeRepoFile(f.repo, 'specs/dashboard-taste/taste-guide.md', validGuide);
    writeRepoFile(f.repo, 'specs/dashboard-taste/application-check.md', validApp);

    assert.equal(runVerifySpecs(f.repo).status, 0);
    assert.deepEqual(validateTasteFixture(f.repo, 'specs/dashboard-taste'), []);

    // Negative checks (AC6): broken anchor, unsupported observed motion from static screenshot, reused extraction screen, unknown T-NNN.
    writeRepoFile(f.repo, 'specs/dashboard-taste/taste-guide.md', validGuide.replace('reference-notes.md:2', 'reference-notes.md:99'));
    assert.match(validateTasteFixture(f.repo, 'specs/dashboard-taste').join('\n'), /T-001: anchor.*out of bounds/);

    writeRepoFile(
      f.repo,
      'specs/dashboard-taste/taste-guide.md',
      validGuide.replace(
        'One filled accent button appears in the top header while sibling controls stay neutral.',
        'Smooth 180ms spring animation transitions the header button on hover.',
      ),
    );
    assert.match(
      validateTasteFixture(f.repo, 'specs/dashboard-taste').join('\n'),
      /static-screenshot evidence cannot claim observed motion/,
    );

    writeRepoFile(f.repo, 'specs/dashboard-taste/taste-guide.md', validGuide);
    writeRepoFile(f.repo, 'specs/dashboard-taste/application-check.md', validApp.replace('settings-billing', 'workspace-overview'));
    assert.match(validateTasteFixture(f.repo, 'specs/dashboard-taste').join('\n'), /excluded from extraction/);

    writeRepoFile(f.repo, 'specs/dashboard-taste/application-check.md', validApp.replace('T-002', 'T-999'));
    assert.match(validateTasteFixture(f.repo, 'specs/dashboard-taste').join('\n'), /unknown principle T-999/);

    // Restore valid docs, commit, admit simulated A2 integrated receipt, and close.
    writeRepoFile(f.repo, 'specs/dashboard-taste/application-check.md', validApp);
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'acquire-taste guide and application check');
    const head = git(f.repo, 'rev-parse', 'HEAD');

    let rev = move(f, 'RESEARCHING', initRes.rev).rev;
    rev = move(f, 'PLANNING', rev).rev;
    rev = move(f, 'EXECUTING', rev).rev;
    rev = move(f, 'VERIFYING', rev).rev;
    const tasteFiles = [
      'specs/dashboard-taste/application-check.md',
      'specs/dashboard-taste/reference-notes.md',
      'specs/dashboard-taste/spec.md',
      'specs/dashboard-taste/taste-guide.md',
    ];
    const receipt = writeReceipt(f, baseSha, head, tasteFiles, {
      slice: 'acquire-taste integrated',
      verify_cmd: 'node scripts/verify.mjs --specs specs',
      checks_passed: ['mechanical', 'behavioral'],
      audit_blockers: 0,
      audit_majors: 0,
    });
    const audited = move(f, 'AUDITING', rev, ...auditArgs(receipt));
    assert.equal(audited.achieved_assurance, 'A2');
    const awaiting = move(f, 'AWAITING_REVIEW', audited.rev);
    const shipped = move(f, 'SHIPPED', awaiting.rev);
    const closeRes = ok(f, 'close', '--expected-rev', String(shipped.rev));
    assert.equal(closeRes.status, 'OK');
    assert.equal(closeRes.phase, 'CLOSED');
  });

  test('consensus T2 fixture validates non-greedy panel preflight, 4 outcome labels, brief-change invalidation, blocker gate, and zero-commit Review Map (AC7, AC8, AC9)', () => {
    // 1. Non-greedy panel preflight (test-only model of playbook rule):
    const seatChains = {
      deep_grounding: ['Model-A', 'Model-B'],
      systems_research: ['Model-A'],
      architect_blueprint: ['Model-C'],
    };
    const reviewMatrix = {
      'Model-C': { primary: 'Model-A', fallback: 'Model-D' },
    };
    const solved = preflightConsensusPanel({
      seatChains,
      reviewMatrix,
      availableModels: ['Model-A', 'Model-B', 'Model-C', 'Model-D'],
      providerOf: { 'Model-A': 'prov1', 'Model-B': 'prov2', 'Model-C': 'prov3', 'Model-D': 'prov1' },
    });
    assert.ok(solved, 'non-greedy combination search must find an eligible 3+1 assignment');
    assert.equal(solved.panel.deep_grounding, 'Model-B');
    assert.equal(solved.panel.systems_research, 'Model-A');
    assert.equal(solved.panel.architect_blueprint, 'Model-C');
    assert.equal(solved.auditor, 'Model-D', 'auditor must exclude all panel members even when primary collides with panel');

    const collided = preflightConsensusPanel({
      seatChains: {
        deep_grounding: ['Claude Fable 5.2'],
        systems_research: ['claude-fable-5-2'],
        architect_blueprint: ['GPT 6.2 Astra'],
      },
      reviewMatrix: { 'GPT 6.2 Astra': { primary: 'Claude Opus 5.5', fallback: 'Gemini 4 Neon' } },
      availableModels: ['Claude Fable 5.2', 'GPT 6.2 Astra', 'Claude Opus 5.5'],
    });
    assert.equal(collided, null, 'alias collision must not create a third distinct seat');

    // 2. Consensus T2 state + deterministic simulated fixtures across all 4 outcome labels (live 3-model deliberation is separate).
    const f = fixture();
    const baseSha = f.base;
    const initRes = ok(f, 'init', '--profile', 'rcstack-research', '--playbook', 'consensus', '--tier', '2', '--goal', 'Deliberate caching architecture across three distinct models');
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.profile, 'rcstack-research');
    assert.equal(shown.playbook, 'consensus');
    assert.equal(initRes.required_assurance, 'A2');

    const briefText = '# Research Brief: Cache Strategy\nQuestion: Adopt write-through or write-behind?\nBudget: 1 blind round + 1 challenge round.\n';
    const briefDigest = crypto.createHash('sha256').update(briefText).digest('hex').slice(0, 16);
    writeRepoFile(f.repo, 'specs/cache-consensus/spec.md', '# Spec: Cache Consensus\n');
    writeRepoFile(f.repo, 'specs/cache-consensus/research-brief.md', briefText);

    const makePositions = (stances, { digest = briefDigest, extra = '' } = {}) =>
      [
        '# Consensus Positions (Simulated Deterministic Fixture)',
        `brief_digest: ${digest}`,
        '',
        '## Round 1: Blind Initial Positions',
        '- M1 initial: write-through (preserves durability)',
        '- M2 initial: write-through (simpler recovery)',
        '- M3 initial: write-behind (lower write latency)',
        '',
        '## Round 2: Challenge Round',
        '- M1 challenges M3 on crash-loss window; M3 challenges M1 on p99 write latency.',
        '',
        '## Final Positions',
        `- M1 | seat=deep_grounding | actual_model=Gemini 4 Neon | final_stance=${stances[0]}`,
        `- M2 | seat=systems_research | actual_model=GPT 6.2 Astra | final_stance=${stances[1]}`,
        `- M3 | seat=architect_blueprint | actual_model=Claude Fable 5.2 | final_stance=${stances[2]}`,
        extra,
      ].join('\n');

    const outcomeCases = [
      {
        outcome: 'unanimous',
        stances: ['write-through', 'write-through', 'write-through'],
        body: '# Consensus Report\nbrief_digest: ' + briefDigest + '\noutcome: unanimous\nAll three participants converged on write-through.\n',
      },
      {
        outcome: 'conditional',
        stances: ['write-through-with-batching', 'write-through-with-batching', 'write-through-with-batching'],
        body: '# Consensus Report\nbrief_digest: ' + briefDigest + '\noutcome: conditional\n## Conditions\nRequire p99 write benchmark < 15ms.\n',
      },
      {
        outcome: 'majority-with-dissent',
        stances: ['write-through', 'write-through', 'write-behind'],
        body: '# Consensus Report\nbrief_digest: ' + briefDigest + '\noutcome: majority-with-dissent\n## Minority Dissent\nM3 retains write-behind due to burst write latency.\n',
      },
      {
        outcome: 'unresolved',
        stances: ['write-through', 'write-behind', 'defer-for-benchmark'],
        body: '# Consensus Report\nbrief_digest: ' + briefDigest + '\noutcome: unresolved\nMaterial latency benchmark missing.\n',
      },
    ];
    for (const c of outcomeCases) {
      writeRepoFile(f.repo, 'specs/cache-consensus/consensus-positions.md', makePositions(c.stances));
      writeRepoFile(f.repo, 'specs/cache-consensus/consensus-report.md', c.body);
      assert.deepEqual(validateConsensusFixture(f.repo, 'specs/cache-consensus', { expectedBriefDigest: briefDigest }), [], c.outcome);
    }

    // Negative checks: changed brief invalidates positions, false unanimity caught, UUID connection ID caught.
    writeRepoFile(f.repo, 'specs/cache-consensus/consensus-positions.md', makePositions(['write-through', 'write-through', 'write-behind'], { digest: 'deadbeef00000000' }));
    assert.match(validateConsensusFixture(f.repo, 'specs/cache-consensus', { expectedBriefDigest: briefDigest }).join('\n'), /brief_digest mismatch/);

    writeRepoFile(f.repo, 'specs/cache-consensus/consensus-positions.md', makePositions(['write-through', 'write-through', 'write-behind']));
    writeRepoFile(f.repo, 'specs/cache-consensus/consensus-report.md', `# Consensus Report\nbrief_digest: ${briefDigest}\noutcome: unanimous\n`);
    assert.match(validateConsensusFixture(f.repo, 'specs/cache-consensus', { expectedBriefDigest: briefDigest }).join('\n'), /differing final stances/);

    writeRepoFile(
      f.repo,
      'specs/cache-consensus/consensus-positions.md',
      makePositions(['write-through', 'write-through', 'write-through'], { extra: 'provider_instance: 12345678-1234-1234-1234-123456789abc\n' }),
    );
    assert.match(validateConsensusFixture(f.repo, 'specs/cache-consensus', { expectedBriefDigest: briefDigest }).join('\n'), /UUID/);

    // Finalize valid majority-with-dissent fixture and prove formal auditor Blocker cannot be voted away, then resolve to A2 with zero-commit Review Map.
    writeRepoFile(f.repo, 'specs/cache-consensus/consensus-positions.md', makePositions(['write-through', 'write-through', 'write-behind']));
    writeRepoFile(
      f.repo,
      'specs/cache-consensus/consensus-report.md',
      `# Consensus Report\nbrief_digest: ${briefDigest}\noutcome: majority-with-dissent\n## Minority Dissent\nM3 preserves burst-latency objection.\n`,
    );
    assert.equal(runVerifySpecs(f.repo).status, 0);
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'consensus report v1');
    const head1 = git(f.repo, 'rev-parse', 'HEAD');

    let rev = move(f, 'RESEARCHING', initRes.rev).rev;
    rev = move(f, 'PLANNING', rev).rev;
    rev = move(f, 'EXECUTING', rev).rev;
    rev = move(f, 'VERIFYING', rev).rev;

    const conFiles = [
      'specs/cache-consensus/consensus-positions.md',
      'specs/cache-consensus/consensus-report.md',
      'specs/cache-consensus/research-brief.md',
      'specs/cache-consensus/spec.md',
    ];
    const blockedReceipt = writeReceipt(f, baseSha, head1, conFiles, {
      slice: 'consensus v1 with formal blocker',
      verify_cmd: 'node scripts/verify.mjs --specs specs',
      checks_passed: ['mechanical', 'behavioral'],
      audit_blockers: 1,
      audit_majors: 0,
    });
    const blocked = move(f, 'AUDITING', rev, ...auditArgs(blockedReceipt));
    assert.equal(blocked.achieved_assurance, 'A1');
    assert.equal(run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(blocked.rev)).status, 1);

    rev = move(f, 'EXECUTING', blocked.rev).rev;
    writeRepoFile(
      f.repo,
      'specs/cache-consensus/consensus-report.md',
      `# Consensus Report\nbrief_digest: ${briefDigest}\noutcome: majority-with-dissent\n## Minority Dissent\nM3 preserves burst-latency objection with evidence citation.\n`,
    );
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'consensus report v2 resolving formal blocker');
    const head2 = git(f.repo, 'rev-parse', 'HEAD');

    const cleanReceipt = writeReceipt(f, baseSha, head2, conFiles, {
      slice: 'consensus integrated v2',
      verify_cmd: 'node scripts/verify.mjs --specs specs',
      checks_passed: ['mechanical', 'behavioral'],
      audit_blockers: 0,
      audit_majors: 0,
    });
    rev = move(f, 'VERIFYING', rev).rev;
    const audited = move(f, 'AUDITING', rev, ...auditArgs(cleanReceipt));
    assert.equal(audited.achieved_assurance, 'A2');
    const awaiting = move(f, 'AWAITING_REVIEW', audited.rev);
    assert.equal(awaiting.achieved_assurance, 'A2');
    assert.equal(git(f.repo, 'rev-parse', 'HEAD'), head2, 'post-receipt mediated Review Map adds zero commits');
    assert.equal(run(f, 'reconcile').status, 0);
    const shipped = move(f, 'SHIPPED', awaiting.rev);
    const closeRes = ok(f, 'close', '--expected-rev', String(shipped.rev));
    assert.equal(closeRes.status, 'OK');
    assert.equal(closeRes.phase, 'CLOSED');
  });
});

describe('routing reliability handoffs', () => {
  test('publication can re-admit approved evidence after delivery closes without creating a new diff', () => {
    const f = fixture();
    const delivery = toExecuting(f);
    const head = commitFile(f.repo, 'widget.txt', 'ready', 'deliver');
    const receipt = writeReceipt(f, f.base, head, ['widget.txt'], { audit_blockers: 0, audit_majors: 0 });

    function finish(rev) {
      const verifying = move(f, 'VERIFYING', rev);
      const auditing = move(f, 'AUDITING', verifying.rev);
      const review = move(f, 'AWAITING_REVIEW', auditing.rev, ...auditArgs(receipt));
      assert.equal(review.achieved_assurance, 'A2');
      const shipped = move(f, 'SHIPPED', review.rev);
      ok(f, 'close', '--expected-rev', String(shipped.rev));
    }

    finish(delivery);
    const publish = ok(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'ship-and-babysit',
      '--tier', '2', '--goal', 'Publish the approved widget', '--base-sha', f.base, '--required-assurance', 'A2');
    assert.equal(publish.achieved_assurance, 'A0');
    const research = move(f, 'RESEARCHING', publish.rev);
    const plan = move(f, 'PLANNING', research.rev);
    finish(move(f, 'EXECUTING', plan.rev).rev);
    assert.equal(git(f.repo, 'rev-parse', 'HEAD'), head);
    assert.equal(ok(f, 'reconcile').state, null);
  });

  test('unchanged Tier 3 publication retains its route and requires current A3 evidence', () => {
    const f = fixture();
    const head = commitFile(f.repo, 'auth/check.js', 'approved', 'protected delivery');
    const receipt = writeReceipt(f, f.base, head, ['auth/check.js'], {
      checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0,
    });
    let step = ok(f, 'init', '--profile', 'rcstack-engineering', '--playbook', 'ship-and-babysit',
      '--tier', '3', '--required-assurance', 'A3', '--goal', 'Publish', '--base-sha', f.base);
    for (const phase of ['RESEARCHING', 'PLANNING', 'EXECUTING', 'VERIFYING', 'AUDITING']) {
      step = move(f, phase, step.rev);
    }
    const review = move(f, 'AWAITING_REVIEW', step.rev, ...auditArgs(receipt));
    assert.equal(review.achieved_assurance, 'A3');
    const saved = ok(f, 'show', '--json');
    assert.equal(saved.risk_tier, 3);
    assert.equal(saved.required_assurance, 'A3');
    assert.equal(saved.playbook, 'ship-and-babysit');
    commitFile(f.repo, 'auth/check.js', 'changed', 'new candidate');
    const stale = run(f, 'transition', '--to', 'SHIPPED', '--expected-rev', String(review.rev));
    assert.match(stale.stderr, /ASSURANCE_GAP/);
  });

  test('a second device preserves the original range through a blocked prerequisite', () => {
    const f = fixture();
    toExecuting(f);
    const head = commitFile(f.repo, 'widget.txt', 'in progress', 'partial delivery');
    const second = { ...f, runtime: path.join(path.dirname(f.repo), 'second-runtime') };
    assert.equal(ok(second, 'reconcile').state, null);
    const resumed = init(second, '--base-sha', f.base);
    assert.equal(resumed.achieved_assurance, 'A0');
    const blocked = move(second, 'BLOCKED', resumed.rev, '--blocker', 'Missing prerequisite');
    const competing = run(second, 'init', '--profile', 'rcstack-engineering', '--playbook', 'bug-root-cause',
      '--tier', '2', '--goal', 'Prerequisite');
    assert.match(competing.stderr, /STATE_EXISTS/);
    move(second, 'TRIAGE', blocked.rev);
    const saved = ok(second, 'show', '--json');
    assert.equal(saved.base_sha, f.base);
    assert.equal(saved.head_sha, head);
    assert.equal(saved.playbook, 'feature-build');
  });
});

describe('deterministic v2 enforcement', () => {
  test('degradation survives escalation and recovery requires a matching independent roster', () => {
    const f = fixture();
    init(f, '--degraded-reason', 'single-harness');
    const head = commitFile(f.repo, 'x', 'change', 'work');
    const receipt = writeReceipt(f, f.base, head, ['x'], { audit_blockers: 0, audit_majors: 0 });
    const first = move(f, 'RESEARCHING', 1, '--admit-receipt', receipt, '--contributor', 'writer 1');
    assert.equal(first.achieved_assurance, 'A1');
    move(f, 'PLANNING', first.rev, '--escalate-tier', '3');
    assert.equal(ok(f, 'reconcile').state.degraded_reason, 'single-harness');
    const before = shadowLog(f);
    const attempt = (...args) => run(f, 'transition', '--expected-rev', '3', '--to', 'EXECUTING', ...args);
    assert.match(attempt(...auditArgs(receipt)).stderr, /DEGRADED/);
    assert.match(attempt('--restore-review', ...auditArgs(receipt)).stderr, /MISSING_CONTRIBUTOR/);
    assert.match(attempt('--restore-review', '--admit-receipt', receipt).stderr, /INVALID_RECOVERY/);
    assert.notEqual(attempt('--restore-review', ...auditArgs(receipt, ['writer 1'], { reviewer: 'writer 1 high' })).status, 0);
    assert.deepEqual(shadowLog(f), before);
    const restored = move(f, 'EXECUTING', 3, '--restore-review', ...auditArgs(receipt, ['writer 1','builder 1']));
    assert.equal(restored.degraded_single_harness, false);
    assert.equal(restored.achieved_assurance, 'A2');
    assert.equal(restored.required_assurance, 'A3');
    assert.equal(ok(f, 'show', '--json').audit.verified_head, head);
    const degraded = move(f, 'VERIFYING', restored.rev, '--degraded-reason', 'no-reviewer');
    assert.equal(degraded.audit, null);
    assert.equal(degraded.achieved_assurance, 'A1');
  });

  test('v1 reads preserve old evidence and bytes until a successful locked upgrade', () => {
    const f = fixture();
    init(f);
    const legacy = parseState(fs.readFileSync(stateFile(f), 'utf8'));
    for (const key of ['degraded_single_harness','degraded_reason','historical_assurance','overridden','contributors','audit','gap']) delete legacy.meta[key];
    Object.assign(legacy.meta, { schema_version: 1, achieved_assurance: 'A3' });
    legacy.receipts.push('historical');
    const bytes = renderState(legacy);
    fs.writeFileSync(stateFile(f), bytes);
    git(f.runtime, 'add', '-A');
    git(f.runtime, 'commit', '-qm', 'legacy');
    const before = shadowLog(f);
    const shown = ok(f, 'show', '--json');
    assert.equal(shown.historical_assurance, 'A3');
    assert.equal(shown.achieved_assurance, 'A1');
    assert.equal(ok(f, 'reconcile').state.degraded_reason, 'legacy-unknown');
    const lock = path.join(f.runtime, '.git/index.lock');
    fs.writeFileSync(lock, '');
    assert.match(run(f, 'transition', '--expected-rev', '1', '--to', 'RESEARCHING').stderr, /COMMIT_FAILED/);
    fs.rmSync(lock);
    assert.equal(fs.readFileSync(stateFile(f),'utf8'), bytes);
    assert.deepEqual(shadowLog(f), before);
    move(f, 'RESEARCHING', 1);
    const updated = parseState(fs.readFileSync(stateFile(f),'utf8'));
    assert.equal(updated.meta.schema_version, 2);
    assert.equal(updated.meta.historical_assurance, 'A3');
    assert.deepEqual(updated.receipts, ['historical']);
  });

  /** Change the committed record without any check, as an older version with other rules may have written it. */
  function recorded(f, change) {
    const state = parseState(fs.readFileSync(stateFile(f), 'utf8'));
    change(state.meta, state);
    const bytes = renderState(state);
    fs.writeFileSync(stateFile(f), bytes);
    git(f.runtime, 'commit', '-qam', 'recorded under older rules');
    return bytes;
  }
  /** An audited task in `phase`, and its integrated receipt. */
  function audited(phase, counts = { audit_blockers: 0, audit_majors: 0 }, ...options) {
    const f = fixture();
    init(f, ...options);
    let rev = 1;
    for (const to of ['RESEARCHING', 'PLANNING', 'EXECUTING']) rev = move(f, to, rev).rev;
    const head = commitFile(f.repo, 'x', 'change', 'work');
    const receipt = writeReceipt(f, f.base, head, ['x'], counts);
    rev = move(f, 'VERIFYING', rev, ...auditArgs(receipt)).rev;
    for (const to of ['AUDITING', 'AWAITING_REVIEW', 'SHIPPED']) {
      if (ok(f, 'show', '--json').phase === phase) break;
      rev = move(f, to, rev).rev;
    }
    return { f, head, receipt, rev };
  }
  const selfReviewed = (meta) => { meta.audit.reviewer = 'builder 1 high'; };

  test('a stored audit that the identity rules refuse now caps the task at A1 and holds it until a fresh audit', () => {
    const { f, head, receipt, rev } = audited('AUDITING');
    const bytes = recorded(f, selfReviewed);
    const log = shadowLog(f);
    assert.throws(() => parseState(bytes), (err) => err.code === 'CORRUPT_STATE', 'a new record gets no such allowance');

    const why = /stored audit by builder 1 high no longer counts: reviewer "builder 1 high" overlaps contributor "builder 1"/;
    const shown = run(f, 'show', '--json');
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stderr, why);
    assert.deepEqual([shown.json.achieved_assurance, shown.json.historical_assurance, shown.json.audit, shown.json.degraded_single_harness], ['A1', 'A2', null, false]);
    assert.deepEqual([shown.json.stale_evidence.achieved_assurance, shown.json.stale_evidence.audit.reviewer], ['A2', 'builder 1 high'], 'the original credit is shown apart');
    assert.equal(shown.json.blockers.length, 1);
    assert.match(shown.json.blockers[0], why);
    const text = run(f, 'show');
    assert.match(text.stdout, /^achieved_assurance: "A1"$/m);
    assert.match(text.stdout, /^stale_evidence: .*builder 1 high/m);
    const reconciled = run(f, 'reconcile');
    assert.equal(reconciled.status, 0, reconciled.stderr);
    assert.match(reconciled.stderr, why);
    assert.equal(reconciled.json.state.achieved_assurance, 'A1');
    assert.match(reconciled.json.state.stale_evidence.reason, /overlaps contributor/);
    const gate = stateGate(f);
    assert.equal(gate.json.status, 'FAIL');
    assert.match(gate.json.reasons.join('\n'), why);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), bytes, 'reading rewrites nothing');
    assert.deepEqual(shadowLog(f), log);

    const step = (n, ...args) => run(f, 'transition', '--expected-rev', String(n), ...args);
    for (const extra of [[], ['--ack-assurance-gap'], ['--resolve-blockers']]) {
      assert.match(step(rev, '--to', 'AWAITING_REVIEW', ...extra).stderr, /OPEN_BLOCKERS: stored audit by builder 1 high/);
    }
    assert.match(run(f, 'close', '--expected-rev', String(rev)).stderr, /NOT_SHIPPED/);
    const indexLock = path.join(f.runtime, '.git', 'index.lock');
    fs.writeFileSync(indexLock, '');
    assert.match(step(rev, '--next', 'x').stderr, /COMMIT_FAILED/);
    fs.rmSync(indexLock);
    assert.equal(fs.readFileSync(stateFile(f), 'utf8'), bytes, 'a failed commit restores the original bytes');

    // Once written back, the record keeps the finding under the strict rules too, whatever else changes.
    assert.equal(ok(f, 'transition', '--expected-rev', String(rev), '--resolve-blockers').achieved_assurance, 'A1');
    assert.equal(parseState(fs.readFileSync(stateFile(f), 'utf8')).meta.stale_evidence.open, true);
    assert.equal(ok(f, 'transition', '--expected-rev', String(rev + 1), '--admit-receipt', receipt).achieved_assurance, 'A1');
    ok(f, 'transition', '--expected-rev', String(rev + 2), '--degraded-reason', 'no-reviewer');
    assert.match(step(rev + 3, '--to', 'AWAITING_REVIEW', '--ack-assurance-gap').stderr, /OPEN_BLOCKERS: stored audit/);
    // Admission is as strict as before.
    assert.match(step(rev + 3, '--restore-review', ...auditArgs(receipt, ['builder 1'], { reviewer: 'builder 1 high' })).stderr, /RECEIPT_REJECTED/);
    const fresh = move(f, 'AWAITING_REVIEW', rev + 3, '--restore-review', ...auditArgs(receipt));
    assert.deepEqual([fresh.achieved_assurance, fresh.stale_evidence, fresh.head_sha], ['A2', undefined, head]);
    assert.deepEqual(ok(f, 'show', '--json').blockers, []);
    assert.equal(stateGate(f).json.status, 'PASS');
    assert.equal(move(f, 'SHIPPED', fresh.rev).phase, 'SHIPPED');
  });

  test('stale evidence holds in every phase, also after new commits, and never blocks closing', () => {
    const waiting = audited('AWAITING_REVIEW');
    recorded(waiting.f, selfReviewed);
    assert.match(run(waiting.f, 'transition', '--to', 'SHIPPED', '--expected-rev', String(waiting.rev)).stderr, /OPEN_BLOCKERS: stored audit/);
    commitFile(waiting.f.repo, 'x', 'more', 'later work');
    let rev = move(waiting.f, 'EXECUTING', waiting.rev).rev;
    rev = move(waiting.f, 'VERIFYING', rev).rev;
    rev = move(waiting.f, 'AUDITING', rev).rev;
    assert.match(run(waiting.f, 'transition', '--to', 'AWAITING_REVIEW', '--ack-assurance-gap', '--expected-rev', String(rev)).stderr, /OPEN_BLOCKERS: stored audit/);
    assert.equal(ok(waiting.f, 'close', '--expected-rev', String(rev), '--abandon').phase, 'ABANDONED');

    const abandoned = audited('AUDITING');
    recorded(abandoned.f, selfReviewed);
    assert.equal(ok(abandoned.f, 'close', '--expected-rev', String(abandoned.rev), '--abandon').phase, 'ABANDONED');
    const shipped = audited('SHIPPED');
    recorded(shipped.f, selfReviewed);
    assert.equal(ok(shipped.f, 'show', '--json').achieved_assurance, 'A1');
    assert.equal(ok(shipped.f, 'close', '--expected-rev', String(shipped.rev)).phase, 'CLOSED');

    // An adverse audit does not disappear with its reviewer.
    const adverse = audited('AUDITING', { audit_blockers: 1, audit_majors: 0 });
    recorded(adverse.f, selfReviewed);
    assert.match(run(adverse.f, 'transition', '--to', 'AWAITING_REVIEW', '--ack-assurance-gap', '--expected-rev', String(adverse.rev)).stderr, /OPEN_BLOCKERS: stored audit/);
    const kept = ok(adverse.f, 'show', '--json').stale_evidence.audit;
    assert.deepEqual([kept.verdict, kept.audit_blockers], ['CHANGES_REQUESTED', 1]);

    // A disclosed gap belonged to the old credit.
    const gapped = audited('AUDITING', { checks_passed: ['mechanical'], audit_blockers: 0, audit_majors: 0 });
    rev = move(gapped.f, 'AWAITING_REVIEW', gapped.rev, '--ack-assurance-gap').rev;
    const reason = ok(gapped.f, 'show', '--json').gap.reason;
    recorded(gapped.f, selfReviewed);
    assert.equal(ok(gapped.f, 'show', '--json').gap, null);
    assert.match(run(gapped.f, 'transition', '--to', 'SHIPPED', '--expected-rev', String(rev), '--accept-gap-for', gapped.head, '--gap-reason', reason).stderr, /OPEN_BLOCKERS: stored audit/);
  });

  test('a stored contributor name that is refused now neither blocks the task nor becomes its reviewer', () => {
    const { f, receipt, rev } = audited('AUDITING');
    recorded(f, (meta) => {
      meta.contributors.push('Builder 1 high', 'nameless');
      meta.audit.contributors.push('Builder 1 high', 'nameless');
    });
    const shown = ok(f, 'show', '--json');
    assert.deepEqual([shown.contributors, shown.stale_evidence.refused_contributors, shown.achieved_assurance], [['builder 1'], ['Builder 1 high', 'nameless'], 'A1']);
    const audit = (reviewer) => run(f, 'transition', '--expected-rev', String(rev), ...auditArgs(receipt, ['author 7', 'builder 1'], { reviewer }));
    assert.match(audit('nameless 2').stderr, /REVIEWER_CONFLICT/, 'an incomplete name may be any version of it');
    assert.equal(audit('reviewer 1').status, 0);
    const cleared = ok(f, 'show', '--json');
    assert.deepEqual([cleared.achieved_assurance, cleared.stale_evidence.open, cleared.blockers], ['A2', false, []]);

    // Without an audit there is nothing to hold, and the name still cannot review.
    const g = fixture();
    const at = toExecuting(g);
    const head = commitFile(g.repo, 'x', 'change', 'work');
    const whole = writeReceipt(g, g.base, head, ['x'], { audit_blockers: 0, audit_majors: 0 });
    const next = move(g, 'VERIFYING', at, '--admit-receipt', whole, '--contributor', 'builder 1');
    recorded(g, (meta) => { meta.contributors.push('acme / helper 3'); });
    const open = ok(g, 'show', '--json');
    assert.deepEqual([open.blockers, open.stale_evidence.refused_contributors, open.achieved_assurance], [[], ['acme / helper 3'], 'A1']);
    const own = (reviewer) => run(g, 'transition', '--expected-rev', String(next.rev), ...auditArgs(whole, ['builder 1'], { reviewer }));
    assert.match(own('helper 3').stderr, /REVIEWER_CONFLICT/);
    assert.equal(own('reviewer 1').json?.achieved_assurance, 'A2');
    assert.match(run(g, 'transition', '--expected-rev', String(next.rev + 1), ...auditArgs(whole, ['builder 1'], { reviewer: 'helper 3' })).stderr, /REVIEWER_CONFLICT/, 'also after a fresh audit');
  });

  test('only refused names are set aside: a stored audit or stale record with any other defect stays corrupt', () => {
    const { f, rev } = audited('AUDITING');
    const good = fs.readFileSync(stateFile(f), 'utf8');
    const defects = {
      'only a reviewer': (m) => { m.audit = { reviewer: 'Ghost' }; },
      'a missing field': (m) => { delete m.audit.verified_head; },
      'an extra key': (m) => { m.audit.extra = 1; },
      'another schema': (m) => { m.audit.schema_version = 99; },
      'no fresh context': (m) => { m.audit.fresh_context = false; },
      'no commit': (m) => { m.audit.base_sha = 'not-a-sha'; },
      'another range': (m) => { m.audit.base_sha = '0'.repeat(40); },
      'another verified head': (m) => { m.audit.verified_head = '1'.repeat(40); },
      'a degraded task': (m) => { Object.assign(m, { degraded_single_harness: true, degraded_reason: 'no-reviewer' }); },
      'inconsistent counts': (m) => { m.audit.audit_blockers = 2; },
      'no reviewer name': (m) => { m.audit.reviewer = ' '; },
      'an author the task does not have': (m) => { m.audit.contributors = ['stranger 9']; },
      'one author too many': (m) => { m.audit.contributors.push('stranger 9'); },
    };
    const corrupt = (change, label) => {
      const state = parseState(good);
      change(state.meta);
      assert.throws(() => parseState(renderState(state), { stored: true }), (err) => err.code === 'CORRUPT_STATE', label);
    };
    for (const [label, change] of Object.entries(defects)) {
      // Also together with a reviewer that would be set aside.
      for (const reviewer of ['reviewer 1', 'builder 1 high']) {
        corrupt((m) => {
          m.audit.reviewer = reviewer;
          m.achieved_assurance = 'A1';
          change(m);
        }, `${label}, ${reviewer}`);
      }
    }
    // The record this script writes itself is held to its exact form too.
    recorded(f, selfReviewed);
    ok(f, 'transition', '--expected-rev', String(rev), '--next', 'x');
    const stale = parseState(fs.readFileSync(stateFile(f), 'utf8'));
    const changes = {
      'an extra key': (s) => { s.extra = 'x'; }, 'no reason': (s) => { s.reason = ''; }, 'a missing key': (s) => { delete s.refused_contributors; },
      'a partial audit': (s) => { s.audit = { reviewer: 'X', junk: true }; }, 'another base': (s) => { s.audit.base_sha = '0'.repeat(40); },
      'credit an adverse audit cannot give': (s) => { Object.assign(s.audit, { verdict: 'CHANGES_REQUESTED', audit_majors: 1 }); },
      'closed without a refused name': (s) => { s.open = false; }, 'open without an audit': (s) => { s.audit = null; },
    };
    assert.equal(parseState(renderState(stale)).meta.stale_evidence.open, true, 'the control is valid');
    for (const [label, change] of Object.entries(changes)) {
      const state = structuredClone(stale);
      change(state.meta.stale_evidence);
      assert.throws(() => parseState(renderState(state), { stored: true }), (err) => err.code === 'CORRUPT_STATE', label);
    }

    // Through the command line, with the way out that every corrupt record has.
    const g = audited('AUDITING');
    recorded(g.f, (m) => {
      selfReviewed(m);
      m.audit.fresh_context = false;
    });
    for (const command of [['show'], ['reconcile'], ['transition', '--expected-rev', String(g.rev), '--next', 'x']]) {
      assert.match(run(g.f, ...command).stderr, /^rc-state: CORRUPT_STATE: /, command[0]);
    }
    assert.equal(ok(g.f, 'close', '--expected-rev', String(g.rev), '--abandon').unreadable, true);
  });

  test('the authors of a stored audit must be those of the task one by one, before any name is judged', () => {
    const { f, receipt, rev } = audited('AUDITING');
    const good = fs.readFileSync(stateFile(f), 'utf8');
    const load = (task, audit) => {
      const state = parseState(good);
      state.meta.contributors = task;
      state.meta.audit.contributors = audit;
      state.meta.audit.reviewer = 'reviewer 1';
      return parseState(renderState(state), { stored: true }).meta;
    };
    for (const [task, audit] of [
      [['Alphe 6.2'], ['\u65e5\u672c\u8a9e 99']],
      [['Alph\u00e9 5.5'], ['Totally Foreign 9']],
      [['Alphe 6.2', 'Alphe 6.2'], ['Alphe 6.2', 'Foreign 9']],
      [['Alphe 6.2', 'Foreign 9'], ['Alphe 6.2', 'Alphe 6.2']],
      [['Alphe 6.2', 'Foreign 9'], ['Alphe 6.2', 'alphe-6.2 high']],
      [['Alphe 6.2'], ['Alphe 6.2.1']],
      [['Alphe 6.2'], ['Alphe 6.2', 'Gamma 7']],
      [['Alphe 6.2', 'Gamma 7'], ['Gamma 7']],
      [['Alph\u00e9 5.5'], ['Alphe 5.5']],
      [['Alph\u00e9 5.5'], ['Alph\u00fc 5.5']],
      [['\u65e5\u672c 9'], ['\u4e2d\u56fd 9']],
      [['Alph\u00e9 5.5', 'Alph\u00e9 5.5'], ['Alph\u00e9 5.5', '\u65e5\u672c 9']],
    ]) assert.throws(() => load(task, audit), (err) => err.code === 'CORRUPT_STATE', JSON.stringify([task, audit]));

    // The same authors in another order or spelling belong together, whatever the rules say about the names.
    for (const [task, audit] of [
      [['Alphe 6.2', 'Gamma 7'], ['gamma-7 high', 'ALPHE 6.2']],
      [['Alph\u00e9 5.5'], ['ALPH\u00c9-5.5 high']],
      [['Alph\u00e9 5.5', 'Gamma 7'], ['Gamma 7', 'Alphe\u0301 5.5']],
      // The first name equals both of the others, the second only one.
      [['Zeta Alphe 5', 'acme Zeta Alphe 5'], ['acme Zeta Alphe 5', 'Zeta Alphe 5']],
      [['Zeta Alphe 5', 'acme Zeta Alphe 5', 'corp Zeta Alphe 5'], ['corp Zeta Alphe 5', 'acme Zeta Alphe 5', 'Zeta Alphe 5']],
    ]) assert.ok(['A1', 'A2'].includes(load(task, audit).achieved_assurance), JSON.stringify([task, audit]));

    // A whole record with an accented author and a reviewer that is refused now is set aside as before.
    recorded(f, (m) => {
      m.contributors = ['Alph\u00e9 5.5'];
      Object.assign(m.audit, { contributors: ['alph\u00e9-5.5 high'], reviewer: 'Alph\u00e9 5.5 low' });
    });
    const shown = run(f, 'show', '--json');
    assert.equal(shown.status, 0, shown.stderr);
    assert.deepEqual([shown.json.achieved_assurance, shown.json.stale_evidence.open, shown.json.stale_evidence.audit.contributors], ['A1', true, ['alph\u00e9-5.5 high']]);
    assert.match(shown.stderr, /stored audit by Alph\u00e9 5\.5 low no longer counts/);
    assert.equal(run(f, 'transition', '--expected-rev', String(rev), '--next', 'x').status, 0);
    const fresh = run(f, 'transition', '--expected-rev', String(rev + 1), ...auditArgs(receipt, shown.json.contributors.length ? shown.json.contributors : ['Gamma 7']));
    assert.equal(fresh.json?.achieved_assurance, 'A2', fresh.stderr);

    // Through the command line, a foreign author is corrupt, and abandoning is the way out.
    const g = audited('AUDITING');
    recorded(g.f, (m) => { m.audit.contributors = ['\u65e5\u672c\u8a9e 99']; });
    assert.match(run(g.f, 'show').stderr, /^rc-state: CORRUPT_STATE: /);
    assert.equal(ok(g.f, 'close', '--expected-rev', String(g.rev), '--abandon').unreadable, true);
  });

  test('a look-alike letter in the provider of a refused name does not avoid the ordinary overlap check', () => {
    const { f, receipt, rev } = audited('AUDITING');
    recorded(f, (m) => {
      m.stale_evidence = { open: false, reason: 'refused', achieved_assurance: 'A1', audit: null, refused_contributors: ['b\u0435drock/Alphe 5.5'] };
    });
    // Whether two providers of one model overlap is up to the receipt script; the spelling must not matter.
    const overlap = contributorConflict('bedrock/Alphe 5.5', 'vertex/Alphe 5.5');
    const res = run(f, 'transition', '--expected-rev', String(rev), ...auditArgs(receipt, ['builder 1'], { reviewer: 'vertex/Alphe 5.5' }));
    assert.equal(/REVIEWER_CONFLICT/.test(res.stderr), overlap, res.stderr);
  });

  test('a refused author name blocks its look-alikes as reviewers, and no unrelated reviewer', () => {
    const cases = [
      ['Alph\u00e9 5.5', ['Alphe 5.5', 'acme/ALPHE-5.5', 'Alphe 5.5 high', 'Alphe Large 5.5'], 'Alphe 6'],
      ['Alph\u00e9 5.5 high', ['Alphe 5.5 low'], 'Gamma 5.5'],
      // Letters of another script: some of them, all of them, and ones this comparison has no entry for.
      ['\u0410lph\u0435 5.5', ['Alphe 5.5'], 'Gamma 5.5'],
      ['\u0441\u043e\u0440\u0435 5', ['Cope 5'], 'Nova 5'],
      ['A\u0142ph\u0259 5.5', ['Alphe 5.5'], 'Gamma 5.5'],
      // Full width, invisible and decorative characters, and digits of another script.
      ['\uff21\uff4c\uff50\uff48\uff45 \uff15.5', ['Alphe 5.5'], 'Gamma 5.5'],
      ['Al\u200bphe 5.5', ['Alphe 5.5'], 'Gamma 5.5'],
      ['Al\u00b7phe 5.5', ['Alphe 5.5'], 'Gamma 5.5'],
      ['Alphe \u0665.5', ['Alphe 5.5'], 'Gamma 5.5'],
      ['\u65e5\u672c 5', [], 'GPT-5'],
      // Plain names that are refused for another reason.
      ['Alphe` 5.5', ['Alphe 5.5'], 'Gamma 5.5'],
      ['Alphe', ['Alphe 5.5', 'Alphe 7'], 'Gamma 5.5'],
      ['1234', [], 'Gamma 1234'],
    ];
    const { f, receipt, rev: start } = audited('AUDITING');
    let rev = start;
    for (const [name, blocked, unrelated] of cases) {
      recorded(f, (m) => {
        m.stale_evidence = { open: false, reason: 'refused', achieved_assurance: 'A1', audit: null, refused_contributors: [name] };
      });
      const audit = (reviewer) => run(f, 'transition', '--expected-rev', String(rev), ...auditArgs(receipt, ['builder 1'], { reviewer }));
      const log = shadowLog(f);
      for (const reviewer of blocked) assert.match(audit(reviewer).stderr, /^rc-state: REVIEWER_CONFLICT: .*no longer accepted/, `${name} against ${reviewer}`);
      assert.deepEqual(shadowLog(f), log);
      for (const reviewer of [unrelated, 'Delta 6.2 Omega']) {
        const res = audit(reviewer);
        assert.equal(res.status, 0, `${name} against ${reviewer}: ${res.stderr}`);
        rev = res.json.rev;
      }
      assert.deepEqual(ok(f, 'show', '--json').stale_evidence.refused_contributors, [name], 'the name stays on record');
    }
  });

  test('a recorded slice finding holds the task even when its names are refused now, and broken evidence stays corrupt', () => {
    const { f, receipt, rev } = audited('AUDITING');
    recorded(f, (meta) => {
      meta.achieved_assurance = 'A1';
      meta.slice_findings = [{ ...meta.audit, reviewer: 'nameless', verdict: 'CHANGES_REQUESTED', audit_blockers: 1 }];
    });
    assert.match(ok(f, 'show', '--json').blockers.join(), /^audit of slice .* by nameless requested changes/);
    assert.equal(ok(f, 'transition', '--expected-rev', String(rev), '--next', 'x').slice_findings.length, 1);
    assert.equal(ok(f, 'transition', '--expected-rev', String(rev + 1), ...auditArgs(receipt)).slice_findings, undefined);
    const good = fs.readFileSync(stateFile(f), 'utf8');
    for (const change of [(m) => { m.audit = 'x'; }, (m) => { m.audit = { ...m.audit, reviewer: 7 }; }, (m) => { m.contributors = [1]; }, (m) => { m.audit = null; },
      (m) => { m.stale_evidence = {}; }, (m) => { m.stale_evidence = { open: true, reason: 'r', achieved_assurance: 'A2', audit: m.audit, refused_contributors: [] }; }]) {
      const state = parseState(good);
      change(state.meta);
      assert.throws(() => parseState(renderState(state), { stored: true }), (err) => err.code === 'CORRUPT_STATE', String(change));
    }
  });

  test('gap acceptance requires the exact disclosure and never increases assurance', () => {
    const f = fixture();
    const rev = toExecuting(f);
    const head = commitFile(f.repo, 'x', 'work', 'candidate');
    const receipt = writeReceipt(f, f.base, head, ['x'], { checks_passed: ['mechanical'], audit_blockers: 0, audit_majors: 0 });
    const verifying = move(f,'VERIFYING',rev,...auditArgs(receipt));
    const auditing = move(f,'AUDITING',verifying.rev);
    const review = move(f,'AWAITING_REVIEW',auditing.rev,'--ack-assurance-gap');
    assert.equal(review.gap.reason, 'missing-behavioral');
    const accept = (sha, code) => ['--accept-gap-for',sha,'--gap-reason',code];
    const ship = (...args) => run(f,'transition','--expected-rev',String(review.rev),'--to','SHIPPED',...args);
    assert.match(ship(...accept(f.base, review.gap.reason)).stderr, /STALE_GAP/);
    assert.match(ship(...accept(head, 'missing-review')).stderr, /STALE_GAP/);
    assert.match(ship('--ack-assurance-gap', ...accept(head, review.gap.reason)).stderr, /USAGE/);
    fs.writeFileSync(path.join(f.repo,'x'),'dirty');
    assert.match(ship(...accept(head, review.gap.reason)).stderr,/DIRTY_TREE/);
    git(f.repo,'restore','x');
    const shipped = move(f,'SHIPPED',review.rev,...accept(head,review.gap.reason));
    assert.equal(shipped.achieved_assurance, 'A1');
    assert.equal(shipped.overridden, true);
    assert.equal(ok(f,'show','--json').gap.status, 'accepted');
    assert.notEqual(ship(...accept(head,review.gap.reason)).status,0);
  });
});

describe('gap and evidence misuse', () => {
  test('rejects stale disclosure, intervening revisions and forbidden flags without a write', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const head = commitFile(f.repo, 'x', 'work', 'candidate');
    const receipt = writeReceipt(f, f.base, head, ['x'], { checks_passed: ['mechanical'], audit_blockers: 0, audit_majors: 0 });
    rev = move(f,'VERIFYING',rev,...auditArgs(receipt)).rev;
    rev = move(f,'AUDITING',rev).rev;
    rev = move(f,'AWAITING_REVIEW',rev,'--ack-assurance-gap').rev;
    rev = ok(f,'transition','--expected-rev',String(rev),'--next','review anew').rev;
    const before = shadowLog(f);
    const accept = ['--accept-gap-for',head,'--gap-reason','missing-behavioral'];
    for (const extra of [accept, ['--gap-reason','missing-review'], ['--accept-gap-for',head],
      ['--audit',receipt], ['--contributor','builder 1'], ['--resolve-blockers',...accept]]) {
      assert.equal(run(f,'transition','--expected-rev',String(rev),'--to','SHIPPED',...extra).status,1);
    }
    commitFile(f.repo,'x','replacement','next candidate');
    assert.equal(run(f,'transition','--expected-rev',String(rev),'--to','SHIPPED',...accept).status,1);
    assert.deepEqual(shadowLog(f),before);
  });

  test('Tier 3 never accepts an assurance gap even with a matching independent A2 review', () => {
    const f = fixture();
    let rev = toExecuting(f);
    const head = commitFile(f.repo,'x','work','candidate');
    const receipt = writeReceipt(f,f.base,head,['x'],{ audit_blockers:0, audit_majors:0 });
    rev = move(f,'VERIFYING',rev,'--escalate-tier','3',...auditArgs(receipt)).rev;
    rev = move(f,'AUDITING',rev).rev;
    const review = move(f,'AWAITING_REVIEW',rev,'--ack-assurance-gap');
    assert.equal(review.gap.reason,'missing-hardened');
    assert.match(run(f,'transition','--expected-rev',String(review.rev),'--to','SHIPPED',
      '--accept-gap-for',head,'--gap-reason',review.gap.reason).stderr,/MANDATORY_GATE/);
  });
});

test('same-head updates cannot erase an adverse audit', () => {
  const f = fixture();
  const rev = toExecuting(f);
  const head = commitFile(f.repo, 'x', 'work', 'candidate');
  const file = writeReceipt(f, f.base, head, ['x'], { audit_blockers: 1, audit_majors: 0 });
  const step = move(f, 'VERIFYING', rev, ...auditArgs(file));
  for (const args of [['--admit-receipt', file], ['--degraded-reason', 'no-reviewer']]) {
    const result = run(f, 'transition', '--expected-rev', String(step.rev), ...args);
    assert.match(result.stderr, /OPEN_BLOCKERS/);
  }
  assert.equal(ok(f, 'show', '--json').audit.audit_blockers, 1);
  const fixed = writeReceipt(f, f.base, head, ['x'], { audit_blockers: 0, audit_majors: 0 });
  assert.equal(move(f, 'AUDITING', step.rev, ...auditArgs(fixed)).achieved_assurance, 'A2');
});

/** `rcstack gate` in state mode, which reads the task through this script. */
function stateGate(f) {
  const res = spawnSync(process.execPath, [CLI_SCRIPT, 'gate', '--repo', f.repo, '--runtime-dir', f.runtime, '--json'], { encoding: 'utf8', env: ENV });
  return { status: res.status, json: JSON.parse(res.stdout) };
}

const CLEAN_AUDIT = { audit_blockers: 0, audit_majors: 0 };

test('a later adverse slice at the current head stops review and shipping until a fresh full audit', () => {
  const f = fixture();
  let rev = toExecuting(f);
  const first = commitFile(f.repo, 'a', 'one', 'first');
  const head = commitFile(f.repo, 'b', 'two', 'second');
  const whole = writeReceipt(f, f.base, head, ['a', 'b'], CLEAN_AUDIT);
  rev = move(f, 'VERIFYING', rev, ...auditArgs(whole)).rev;
  rev = move(f, 'AUDITING', rev).rev;
  assert.equal(stateGate(f).status, 0, 'the integrated approval passes on its own');

  const adverse = ok(f, 'transition', '--expected-rev', String(rev), ...auditArgs(writeReceipt(f, first, head, ['b'], { audit_blockers: 1, audit_majors: 0 })));
  assert.deepEqual([adverse.admitted.scope, adverse.achieved_assurance], ['slice', 'A1'], 'the finding is recorded and the approval no longer counts');
  // Neither other evidence at this head nor any flag stands in for the audit.
  rev = ok(f, 'transition', '--expected-rev', String(adverse.rev), ...auditArgs(writeReceipt(f, first, head, ['b'], CLEAN_AUDIT))).rev;
  rev = ok(f, 'transition', '--expected-rev', String(rev), '--admit-receipt', writeReceipt(f, f.base, head, ['a', 'b'])).rev;
  rev = ok(f, 'transition', '--expected-rev', String(rev), '--resolve-blockers').rev;
  const log = shadowLog(f);
  for (const extra of [[], ['--ack-assurance-gap'], ['--resolve-blockers']]) {
    const res = run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(rev), ...extra);
    assert.match(res.stderr, /OPEN_BLOCKERS: .*slice/, extra.join(' '));
  }
  assert.deepEqual(shadowLog(f), log);
  const gate = stateGate(f);
  assert.equal(gate.status, 1);
  assert.match(gate.json.reasons.join('\n'), /open blocker\(s\): audit of slice .*requested changes \(1 Blocker\(s\), 0 Major\(s\)\)/);

  const review = move(f, 'AWAITING_REVIEW', rev, ...auditArgs(whole));
  assert.equal(review.achieved_assurance, 'A2');
  assert.deepEqual(ok(f, 'show', '--json').blockers, []);
  assert.equal(stateGate(f).status, 0);
  assert.equal(move(f, 'SHIPPED', review.rev).phase, 'SHIPPED');
});

test('slice findings count only for the current head and survive degradation, suspension and an earlier start', () => {
  const f = fixture();
  let rev = toExecuting(f);
  const first = commitFile(f.repo, 'a', 'one', 'first');
  const head = commitFile(f.repo, 'b', 'two', 'second');
  const hardened = { checks_passed: ['mechanical', 'behavioral', 'hardened'] };
  const whole = writeReceipt(f, f.base, head, ['a', 'b'], { ...hardened, ...CLEAN_AUDIT });
  const slice = (counts, audit = {}) => auditArgs(writeReceipt(f, first, head, ['b'], { ...hardened, ...counts }), ['builder 1'], audit);
  const update = (...args) => {
    const out = ok(f, 'transition', '--expected-rev', String(rev), ...args);
    rev = out.rev;
    return out;
  };
  const refused = (...args) => {
    const res = run(f, 'transition', '--to', 'AWAITING_REVIEW', '--expected-rev', String(rev), ...args);
    assert.equal(res.status, 1, res.stdout);
    return res.stderr;
  };
  update('--to', 'VERIFYING', ...auditArgs(whole));
  // A finding about an older head says nothing certain about this one.
  assert.equal(update('--to', 'AUDITING', ...auditArgs(writeReceipt(f, f.base, first, ['a'], { audit_blockers: 1, audit_majors: 0 }))).achieved_assurance, 'A3');
  // An approved slice with an open Major holds nothing back at Tier 2, but the task is not hardened.
  assert.equal(update(...slice({ audit_blockers: 0, audit_majors: 1 })).achieved_assurance, 'A2');
  assert.equal(update('--to', 'AWAITING_REVIEW').phase, 'AWAITING_REVIEW');

  // From review, a finding goes back to EXECUTING with the task and is still there at the next review.
  update('--to', 'EXECUTING', ...slice({ audit_blockers: 0, audit_majors: 2 }, { verdict: 'CHANGES_REQUESTED' }), '--next', 'fix');
  update('--to', 'BLOCKED', '--blocker', 'waiting');
  update('--to', 'EXECUTING');
  update('--degraded-reason', 'no-reviewer');
  update('--to', 'VERIFYING');
  update('--to', 'AUDITING');
  assert.match(refused('--ack-assurance-gap'), /OPEN_BLOCKERS: .*slice/);
  const stored = parseState(fs.readFileSync(stateFile(f), 'utf8'));
  assert.deepEqual(stored.meta.slice_findings.map((a) => [a.verdict, a.audit_majors]), [['APPROVE', 1], ['CHANGES_REQUESTED', 2]]);
  assert.throws(() => parseState(fs.readFileSync(stateFile(f), 'utf8').replace(/^slice_findings: .*$/m, 'slice_findings: "[]"')), /invalid slice findings/);
  const restored = update('--restore-review', ...auditArgs(whole));
  assert.deepEqual([restored.achieved_assurance, restored.slice_findings], ['A3', undefined]);

  // A new commit ends the finding together with every other piece of evidence for the old head.
  update(...slice({ audit_blockers: 1, audit_majors: 0 }));
  const fixed = commitFile(f.repo, 'b', 'fixed', 'fix');
  assert.equal(update('--next', 'audit again').achieved_assurance, 'A0');
  assert.match(refused(), /ASSURANCE_GAP/);
  // A finding that arrives before any full audit holds too, until that audit approves.
  update(...auditArgs(writeReceipt(f, first, fixed, ['b'], { audit_blockers: 1, audit_majors: 0 })));
  assert.match(refused(), /OPEN_BLOCKERS: .*slice/);
  assert.equal(update('--to', 'AWAITING_REVIEW', ...auditArgs(writeReceipt(f, f.base, fixed, ['a', 'b'], CLEAN_AUDIT))).achieved_assurance, 'A2');
});

/** A task in AUDITING with an integrated approval, and a step that also admits an approved slice with open Majors. */
function auditedTask(options, approval = {}) {
  const f = fixture();
  let rev = ok(f, 'init', '--profile', 'rcstack-engineering', '--goal', 'g', ...options).rev;
  const update = (...args) => {
    const out = ok(f, 'transition', '--expected-rev', String(rev), ...args);
    rev = out.rev;
    return out;
  };
  for (const phase of ['RESEARCHING', 'PLANNING', 'EXECUTING']) update('--to', phase);
  const first = commitFile(f.repo, 'a', 'one', 'first');
  const head = commitFile(f.repo, 'b', 'two', 'second');
  const hardened = { checks_passed: ['mechanical', 'behavioral', 'hardened'] };
  const whole = () => auditArgs(writeReceipt(f, f.base, head, ['a', 'b'], { ...hardened, ...CLEAN_AUDIT }), ['builder 1'], approval);
  const slice = (majors) => auditArgs(writeReceipt(f, first, head, ['b'], { ...hardened, audit_blockers: 0, audit_majors: majors }));
  update('--to', 'VERIFYING', ...whole());
  update('--to', 'AUDITING');
  const refused = (...args) => {
    const res = run(f, 'transition', '--expected-rev', String(rev), ...args);
    assert.equal(res.status, 1, res.stdout);
    return res.stderr;
  };
  return { f, head, update, refused, whole, slice };
}
const HELD_BY_MAJOR = /OPEN_BLOCKERS: audit of slice .* left Majors open \(0 Blocker\(s\), 1 Major\(s\)\)/;

test('an approved slice with an open Major holds a Tier 3 task like any other open Major', () => {
  // With and without the A3 that the finding lowers: at A2 it must not disappear.
  for (const approval of [{}, { cross_family: false }]) {
    const { f, update, refused, whole, slice } = auditedTask(['--playbook', 'security-critical', '--tier', '3'], approval);
    assert.equal(stateGate(f).json.reasons?.some((r) => /open blocker/.test(r)) ?? false, false);
    assert.equal(update(...slice(1)).achieved_assurance, 'A2');
    // Nothing but a full audit or a new head clears it.
    update(...slice(0));
    update('--resolve-blockers');
    for (const extra of [[], ['--ack-assurance-gap'], ['--resolve-blockers', '--ack-assurance-gap']]) {
      assert.match(refused('--to', 'AWAITING_REVIEW', ...extra), HELD_BY_MAJOR);
    }
    const shown = ok(f, 'show', '--json');
    assert.deepEqual(shown.slice_findings.map((a) => [a.verdict, a.audit_majors]), [['APPROVE', 1]]);
    assert.equal(shown.blockers.length, 1);
    assert.match(shown.blockers[0], /^audit of slice .* left Majors open/);
    assert.match(stateGate(f).json.reasons.join('\n'), /open blocker\(s\): audit of slice .* left Majors open/);
    const cleared = update('--to', 'AWAITING_REVIEW', ...whole(), ...(approval.cross_family === false ? ['--ack-assurance-gap'] : []));
    assert.deepEqual([cleared.phase, cleared.slice_findings], ['AWAITING_REVIEW', undefined]);
  }
});

test('an approved slice with an open Major passes at Tier 2 and holds the task once it is escalated to Tier 3', () => {
  const { f, update, refused, slice } = auditedTask(['--playbook', 'feature-build', '--tier', '2'], { cross_family: false });
  assert.equal(update(...slice(1)).achieved_assurance, 'A2');
  assert.deepEqual(ok(f, 'show', '--json').blockers, []);
  assert.equal(stateGate(f).status, 0);
  assert.equal(update('--to', 'AWAITING_REVIEW').achieved_assurance, 'A2', 'Tier 2 allows open Majors');
  update('--to', 'EXECUTING', '--escalate-tier', '3');
  update('--to', 'VERIFYING');
  update('--to', 'AUDITING');
  assert.match(refused('--to', 'AWAITING_REVIEW', '--ack-assurance-gap'), HELD_BY_MAJOR);
  assert.equal(ok(f, 'show', '--json').blockers.length, 1);
  assert.equal(stateGate(f).status, 1);

  // Escalating in the same step as the review is no way around it, and a new head ends the finding.
  const other = auditedTask(['--playbook', 'feature-build', '--tier', '2']);
  other.update(...other.slice(1));
  assert.match(other.refused('--to', 'AWAITING_REVIEW', '--escalate-tier', '3', '--ack-assurance-gap'), HELD_BY_MAJOR);
  commitFile(other.f.repo, 'b', 'fixed', 'fix');
  assert.equal(other.update('--next', 'audit again').slice_findings, undefined);
});

test('the gap left by an open Major in a slice is disclosed and accepted under that reason', () => {
  const { f, head, update, refused, slice } = auditedTask(['--playbook', 'feature-build', '--tier', '2', '--required-assurance', 'A3']);
  assert.equal(update(...slice(1)).achieved_assurance, 'A2');
  assert.match(refused('--to', 'AWAITING_REVIEW'), /ASSURANCE_GAP/);
  assert.equal(update('--to', 'AWAITING_REVIEW', '--ack-assurance-gap').gap.reason, 'open-majors');
  assert.match(refused('--to', 'SHIPPED', '--accept-gap-for', head, '--gap-reason', 'missing-hardened'), /STALE_GAP/);
  const bytes = fs.readFileSync(stateFile(f), 'utf8');
  const forged = (from, to) => {
    assert.ok(bytes.includes(from), from);
    return () => parseState(bytes.replace(from, to));
  };
  assert.throws(forged('achieved_assurance: "A2"', 'achieved_assurance: "A3"'), /invalid slice findings/);
  const line = /^slice_findings: .*$/m.exec(bytes)[0];
  assert.throws(forged(line, line.replace('\\"audit_majors\\":1', '\\"audit_majors\\":0')), /invalid slice findings/);
  assert.equal(update('--to', 'SHIPPED', '--accept-gap-for', head, '--gap-reason', 'open-majors').phase, 'SHIPPED');
});

test('related versioned authors survive two slices and integrated review', () => {
  const f = fixture();
  const rev = toExecuting(f);
  const first = commitFile(f.repo, 'a', 'one', 'first');
  const a = move(f, 'VERIFYING', rev, '--admit-receipt', writeReceipt(f, f.base, first, ['a']),
    '--contributor', 'gpt-5');
  const next = move(f, 'EXECUTING', a.rev);
  const head = commitFile(f.repo, 'b', 'two', 'second');
  const b = move(f, 'VERIFYING', next.rev, '--admit-receipt', writeReceipt(f, first, head, ['b']),
    '--contributor', 'gpt-5-mini');
  assert.deepEqual(ok(f, 'show', '--json').contributors, ['gpt-5', 'gpt-5-mini']);
  const receipt = writeReceipt(f, f.base, head, ['a', 'b'], { audit_blockers: 0, audit_majors: 0 });
  const incomplete = run(f, 'transition', '--expected-rev', String(b.rev), '--to', 'AUDITING',
    ...auditArgs(receipt, ['gpt-5']));
  assert.match(incomplete.stderr, /MISSING_CONTRIBUTOR/);
  const integrated = move(f, 'AUDITING', b.rev, ...auditArgs(receipt, ['gpt-5-mini', 'gpt-5']));
  assert.equal(integrated.achieved_assurance, 'A2');
});
