// Hermetic tests for adapters/install.sh, adapters/build-release.sh, and adapters/release-install.sh.
// Every home directory, temp dir, and git repo is a fresh one under os.tmpdir(); the real
// ~/.rcstack, real harness directories, and network are never read or written.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync as rawSpawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// A git hook or `git rebase --exec` exports these; they would redirect fixture git commands to a
// real repository. Drop them before anything can spawn; gitEnv() drops them again per call.
const GIT_LOCATION_VARS = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX',
];
for (const name of GIT_LOCATION_VARS) delete process.env[name];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-install-'));
const SKILLS = ['rc-router', 'rc-setup', 'rc-init', 'rc-doctor', 'rc-retro'];
const HARNESSES = ['.agents', '.claude', '.codex', '.gemini', '.cursor'];
const MAIN_PROFILE = 'rcstack-main.yaml';
const LEGACY_PROFILES = ['rcstack-engineering.yaml', 'rcstack-study.yaml', 'rcstack-research.yaml'];
const VERSION = '0.4.0';
const TAG = `v${VERSION}`;

/** dist is installed read-only, so make everything writable again before deleting. */
function forceRemove(dir) {
  const walk = (p) => {
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink() || !st.isDirectory()) return;
    fs.chmodSync(p, 0o755);
    for (const name of fs.readdirSync(p)) walk(path.join(p, name));
  };
  if (fs.existsSync(dir)) walk(dir);
  fs.rmSync(dir, { recursive: true, force: true });
}
after(() => forceRemove(SANDBOX));

let counter = 0;
function freshDir(prefix) {
  counter += 1;
  const dir = path.join(SANDBOX, `${prefix}-${counter}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function freshHome() {
  return freshDir('home');
}

const cleanEnvs = new WeakSet();

/** The only way to build a child environment: spawnSync below refuses any other object. */
function gitEnv(extra = {}) {
  const { RCSTACK_HOME: _inherited, ...inherited } = process.env;
  for (const name of GIT_LOCATION_VARS) delete inherited[name];
  const env = {
    ...inherited,
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'rcstack-test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'rcstack-test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
    ...extra,
  };
  cleanEnvs.add(env);
  return env;
}

/** Every subprocess goes through here; a missing or hand-made environment (even a copy) throws. */
function spawnSync(command, args, options) {
  assert.ok(cleanEnvs.has(options?.env), `spawning ${command} needs env: gitEnv(...)`);
  return rawSpawnSync(command, args, options);
}

/** Run an installer. HOME is always the sandbox home too, so a bug cannot reach the real one. */
function install(home, args = [], { script = path.join(ROOT, 'adapters/install.sh'), env = {} } = {}) {
  const res = spawnSync('bash', [script, '--home', home, ...args], {
    encoding: 'utf8',
    env: gitEnv({ HOME: home, ...env }),
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, out: `${res.stdout}\n${res.stderr}` };
}

/** Environment whose `cp` runs a shell snippet once, on the first copy an install makes into staging.
 *  Name another command to run it later: `date` is first called after the swap, for the metadata. */
function shimDuringStaging(snippet, command = 'cp') {
  const bin = freshDir('shim');
  const real = spawnSync('bash', ['-c', `command -v ${command}`], { encoding: 'utf8', env: gitEnv() }).stdout.trim();
  const once = path.join(bin, 'done');
  fs.writeFileSync(path.join(bin, command), `#!/usr/bin/env bash
if [ ! -e '${once}' ]; then : >'${once}'; ${snippet}; fi
exec '${real}' "$@"
`, { mode: 0o755 });
  return { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}

/** Every entry under dir with its type (and link target), for before/after comparison. */
function snapshot(dir) {
  const out = [];
  const walk = (p, rel) => {
    for (const name of fs.readdirSync(p).sort()) {
      const full = path.join(p, name);
      const st = fs.lstatSync(full);
      const r = rel ? `${rel}/${name}` : name;
      if (st.isSymbolicLink()) out.push(`${r} -> ${fs.readlinkSync(full)}`);
      else if (st.isDirectory()) {
        out.push(`${r}/`);
        walk(full, r);
      } else out.push(`${r} [${st.size}]`);
    }
  };
  walk(dir, '');
  return out;
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    if (src === ROOT && ent.name === 'artifacts') continue; // Source-local workspace, not fixture input (DEC-039).
    const from = path.join(src, ent.name);
    const to = path.join(dest, ent.name);
    if (ent.isDirectory()) copyTree(from, to);
    else if (ent.isFile()) {
      fs.copyFileSync(from, to);
      fs.chmodSync(to, fs.statSync(from).mode);
    }
  }
}

/** A private copy of the source checkout, for tests that must break or tag the source. */
function copySource() {
  counter += 1;
  const dir = path.join(SANDBOX, `source-${counter}`);
  copyTree(ROOT, dir);
  return dir;
}

/** Create a clean committed git repo from the current checkout and tag it. */
function createTaggedRepo(tag = TAG, mutate = null, { forceAdd = [] } = {}) {
  const repo = copySource();
  if (mutate) mutate(repo);
  const env = gitEnv();
  const runGit = (args) => {
    const res = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env });
    assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stdout}\n${res.stderr}`);
    return res.stdout.trim();
  };
  runGit(['init', '-q', '-b', 'main']);
  runGit(['add', '-A']);
  if (forceAdd.length) runGit(['add', '-f', '--', ...forceAdd]);
  runGit(['commit', '-q', '-m', `release ${tag}`]);
  if (tag) runGit(['tag', '-a', tag, '-m', `Release ${tag}`]);
  const commit = runGit(['rev-parse', 'HEAD']);
  return { repo, commit };
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

/** Create a directory containing a mock curl executable that serves a local file or fails. */
function createMockCurl({ expectedUrl, serveFile = null, exitCode = 0, logFile = null } = {}) {
  const binDir = freshDir('mock-bin');
  const mockPath = path.join(binDir, 'curl');
  const lines = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    logFile ? `printf '%s\\n' "$*" >> ${JSON.stringify(logFile)}` : ':',
    'out=""',
    'url=""',
    'proto=""',
    'proto_redir=""',
    'while [ "$#" -gt 0 ]; do',
    '  case "$1" in',
    '    -o|--output) out="$2"; shift ;;',
    '    --proto) proto="$2"; shift ;;',
    '    --proto-redir) proto_redir="$2"; shift ;;',
    '    --fail|--silent|--show-error|--location|--tlsv1.2|-f|-s|-S|-L) ;;',
    '    http://*|https://*) url="$1" ;;',
    '  esac',
    '  shift',
    'done',
    'if [ "$proto" != "=https" ] || [ "$proto_redir" != "=https" ]; then',
    '  printf "mock-curl: missing strict HTTPS flags (proto=%s proto-redir=%s)\\n" "$proto" "$proto_redir" >&2',
    '  exit 22',
    'fi',
  ];
  if (expectedUrl) {
    lines.push(
      `if [ "$url" != ${JSON.stringify(expectedUrl)} ]; then`,
      `  printf 'mock-curl: unexpected URL: %s\\n' "$url" >&2`,
      '  exit 22',
      'fi',
    );
  }
  if (exitCode !== 0) {
    lines.push(`printf 'mock-curl: simulated download failure\\n' >&2`, `exit ${exitCode}`);
  } else if (serveFile) {
    lines.push(`cp ${JSON.stringify(serveFile)} "$out"`);
  }
  fs.writeFileSync(mockPath, `${lines.join('\n')}\n`, { mode: 0o755 });
  return binDir;
}

function assertLinks(home, rcHome = path.join(home, '.rcstack')) {
  for (const harness of HARNESSES) {
    assert.deepEqual(fs.readdirSync(path.join(home, harness, 'skills')).sort(), [...SKILLS].sort(), `${harness} holds exactly the 5 skills`);
    for (const skill of SKILLS) {
      const link = path.join(home, harness, 'skills', skill);
      assert.ok(fs.lstatSync(link).isSymbolicLink(), `${link} is a symlink`);
      const target = fs.readlinkSync(link);
      assert.equal(target, path.join(rcHome, 'dist', 'skills', skill));
      assert.equal(target.startsWith(ROOT + path.sep), false, 'links never point into the source checkout');
      assert.ok(fs.existsSync(path.join(link, 'SKILL.md')), `${link} resolves to an installed skill`);
    }
  }
}

describe('--dry-run', () => {
  test('performs zero writes and prints the full plan', () => {
    const home = freshHome();
    fs.mkdirSync(path.join(home, '.claude', 'skills', 'unrelated'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'skills', 'unrelated', 'SKILL.md'), 'mine\n');
    const before = snapshot(home);

    const res = install(home, ['--dry-run']);
    assert.equal(res.status, 0, res.out);
    assert.deepEqual(snapshot(home), before, 'the home directory is byte-for-byte untouched');
    assert.equal(fs.existsSync(path.join(home, '.rcstack')), false);

    assert.match(res.stdout, /mode:\s+DRY RUN: nothing will be created, changed, or deleted/);
    assert.match(res.stdout, /\[dry-run\] would atomically swap staging into .*\/\.rcstack\/dist/);
    assert.equal((res.stdout.match(/\[dry-run\] would link /g) ?? []).length, 26);
    assert.equal((res.stdout.match(/\[dry-run\] would seed /g) ?? []).length, 1);
    assert.match(res.stdout, /\[dry-run\] would seed .*\/profiles\/rcstack-main\.yaml/);
    assert.match(res.stdout, /\[dry-run\] would initialize the local-only shadow git repository/);
    assert.match(res.stdout, /dry run complete: 25 link\(s\) planned, 0 collisions, nothing changed/);
    assert.doesNotMatch(res.stdout, new RegExp(`-> ${ROOT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/skills`), 'no link targets the source');
  });

  test('reports what a re-install would keep', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const before = snapshot(home);
    const res = install(home, ['--dry-run']);
    assert.equal(res.status, 0, res.out);
    assert.deepEqual(snapshot(home), before);
    assert.equal((res.stdout.match(/\[dry-run\] would keep .*skills\/rc-/g) ?? []).length, 25);
    assert.equal((res.stdout.match(/\[dry-run\] would keep .*profiles\/rcstack-main\.yaml.*never overwritten/g) ?? []).length, 1);
    assert.equal((res.stdout.match(/\[dry-run\] would seed /g) ?? []).length, 0);
  });

  test('finds its source from a relative path whatever CDPATH says', () => {
    const base = freshDir('cdpath');
    const source = path.join(base, 'my source');
    fs.renameSync(copySource(), source);
    const decoy = path.join(base, 'decoy');
    fs.mkdirSync(path.join(decoy, 'adapters'), { recursive: true });
    fs.mkdirSync(path.join(decoy, 'my source/adapters'), { recursive: true });
    const home = freshHome();
    const run = (cwd, script, CDPATH, args = []) => spawnSync('bash', [script, '--dry-run', '--home', home, ...args], {
      encoding: 'utf8', cwd, env: gitEnv({ HOME: home, CDPATH }),
    });
    const relative = 'adapters/install.sh';
    for (const [cwd, script, CDPATH] of [
      [source, relative, ''],
      [source, relative, '.'],
      [source, relative, decoy],
      [source, relative, `${decoy}:.`],
      [base, `my source/${relative}`, decoy],
      [path.join(source, 'adapters'), 'install.sh', decoy],
      [decoy, path.join(source, relative), decoy],
    ]) {
      const label = `${script} from ${cwd} with CDPATH=${CDPATH}`;
      const res = run(cwd, script, CDPATH);
      assert.equal(res.status, 0, `${label}\n${res.stdout}${res.stderr}`);
      assert.ok(res.stdout.includes(`  source:        ${source} (commit `), `${label}\n${res.stdout}`);
    }
    const overlap = run(source, relative, decoy, ['--rcstack-home', path.join(source, 'installed')]);
    assert.equal(overlap.status, 1, overlap.stdout);
    assert.match(overlap.stderr, /is inside the source checkout/);
    assert.deepEqual(snapshot(home), []);
  });

  test('finds its source from a relative path that starts with a dash', () => {
    const base = freshDir('dash');
    fs.renameSync(copySource(), path.join(base, '-source'));
    const home = freshHome();
    const res = spawnSync('bash', ['--', '-source/adapters/install.sh', '--dry-run', '--home', home], {
      encoding: 'utf8', cwd: base, env: gitEnv({ HOME: home, CDPATH: '.' }),
    });
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.ok(res.stdout.includes(`  source:        ${path.join(base, '-source')} (commit `), res.stdout);
  });

  test('fails on a collision without changing anything', () => {
    const home = freshHome();
    fs.mkdirSync(path.join(home, '.cursor', 'skills', 'rc-retro'), { recursive: true });
    const before = snapshot(home);
    const res = install(home, ['--dry-run']);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /COLLISION: .*\.cursor\/skills\/rc-retro exists and is not a symbolic link/);
    assert.deepEqual(snapshot(home), before);
  });
});

describe('--from-local promote', () => {
  test('promotes into dist, seeds rcstack-main.yaml only, initializes runtime, and links only to dist', () => {
    const home = freshHome();
    const rc = path.join(home, '.rcstack');
    const res = install(home, ['--from-local']);
    assert.equal(res.status, 0, res.out);
    assert.match(res.stdout, new RegExp(`install: OK: rcstack-beta ${VERSION.replaceAll('.', '\\.')} promoted to .*\\/\\.rcstack\\/dist; 25 harness link\\(s\\) point there`));

    assert.deepEqual(fs.readdirSync(rc).sort(), ['dist', 'install-meta.json', 'profiles', 'runtime']);
    assert.ok(fs.existsSync(path.join(ROOT, 'specs', 'feature-local-specs', 'spec.md')), 'the source has feature-local specs');
    assert.deepEqual(fs.readdirSync(path.join(rc, 'dist')).sort(), ['bin', 'contracts', 'defaults', 'rules', 'scripts', 'skills'], 'specs/, docs/ and tests/ are source-only');
    assert.deepEqual(fs.readdirSync(path.join(rc, 'dist', 'skills')).sort(), [...SKILLS].sort());
    assert.deepEqual(fs.readdirSync(path.join(rc, 'dist', 'defaults', 'profiles')).sort(), [MAIN_PROFILE, 'schema.json'].sort());
    assert.equal(fs.readdirSync(path.join(rc, 'dist', 'skills', 'rc-router', 'playbooks', 'engineering')).length, 11);
    assert.equal(fs.readdirSync(path.join(rc, 'dist', 'skills', 'rc-router', 'playbooks', 'study')).length, 4);
    assert.equal(fs.readdirSync(path.join(rc, 'dist', 'skills', 'rc-router', 'playbooks', 'research')).length, 5);
    for (const rel of [
      'rules/study.md',
      'contracts/work-receipt.md',
      'scripts/rc-state.mjs',
      'skills/rc-router/SKILL.md',
      'skills/rc-router/playbooks/engineering/project-planning.md',
      'skills/rc-router/playbooks/engineering/tool-iterate.md',
      'skills/rc-router/playbooks/engineering/tradeoff-review.md',
      'skills/rc-router/playbooks/engineering/artifact-build.md',
      'skills/rc-router/playbooks/research/behavior-to-spec.md',
      'skills/rc-router/playbooks/research/acquire-taste.md',
      'skills/rc-router/playbooks/research/consensus.md',
    ]) {
      assert.equal(fs.readFileSync(path.join(rc, 'dist', rel), 'utf8'), fs.readFileSync(path.join(ROOT, rel), 'utf8'), rel);
    }

    const meta = JSON.parse(fs.readFileSync(path.join(rc, 'install-meta.json'), 'utf8'));
    assert.deepEqual(Object.keys(meta), ['version', 'commit_sha', 'source', 'dirty', 'installed_at']);
    assert.equal(meta.version, VERSION);
    assert.equal(meta.source, 'local');
    assert.match(meta.commit_sha, /^(?:[0-9a-f]{40}|unknown)$/);
    assert.equal(typeof meta.dirty, 'boolean');
    assert.match(meta.installed_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    assert.deepEqual(fs.readdirSync(path.join(rc, 'profiles')), [MAIN_PROFILE], 'fresh install seeds rcstack-main.yaml only');
    assert.equal(
      fs.readFileSync(path.join(rc, 'profiles', MAIN_PROFILE), 'utf8'),
      fs.readFileSync(path.join(ROOT, 'profiles', MAIN_PROFILE), 'utf8'),
    );
    assert.notEqual(fs.statSync(path.join(rc, 'profiles', MAIN_PROFILE)).mode & 0o200, 0, 'seeded profile is editable');

    assert.ok(fs.statSync(path.join(rc, 'runtime', '.git')).isDirectory(), 'runtime is a git repository');
    assert.ok(fs.statSync(path.join(rc, 'runtime', 'state')).isDirectory());
    const remotes = spawnSync('git', ['-C', path.join(rc, 'runtime'), 'remote'], { encoding: 'utf8', env: gitEnv() });
    assert.equal(remotes.stdout.trim(), '', 'the shadow repository has no remote');

    assertLinks(home);
    assert.deepEqual(fs.readdirSync(rc).filter((n) => n.startsWith('.')), [], 'no staging directory or lock is left behind');
  });

  /** Run `fn` with this umask; children inherit it. */
  const withUmask = (mask, fn) => {
    const before = process.umask(mask);
    try {
      return fn();
    } finally {
      process.umask(before);
    }
  };
  const modeOf = (file) => (fs.statSync(file).mode & 0o777).toString(8);
  /** Everything below and including `dir` that group or others can use in any way. */
  const openPaths = (dir) => [dir, ...fs.readdirSync(dir, { recursive: true }).map((name) => path.join(dir, name))]
    .filter((file) => (fs.lstatSync(file).mode & 0o077) !== 0);
  // A machine-wide setting that asks git to share its repositories.
  const SHARED_GIT = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.sharedRepository', GIT_CONFIG_VALUE_0: 'world' };

  test('a new runtime and its shadow repository are closed to group and others whatever the umask is', () => {
    for (const [mask, env] of [[0o022, {}], [0o000, {}], [0o000, SHARED_GIT]]) {
      const home = freshHome();
      const rc = path.join(home, '.rcstack');
      const runtime = path.join(rc, 'runtime');
      const label = `umask ${mask.toString(8)} ${Object.keys(env).length ? 'with a shared git setting' : ''}`;
      const plan = withUmask(mask, () => install(home, ['--dry-run'], { env }));
      assert.equal(plan.status, 0, plan.out);
      assert.match(plan.stdout, /\[dry-run\] would initialize the local-only shadow git repository in .*\/runtime \(new directory, mode 700: closed to group and others\)/);
      assert.deepEqual(snapshot(home), [], 'the preview creates nothing');

      const res = withUmask(mask, () => install(home, [], { env }));
      assert.equal(res.status, 0, res.out);
      assert.deepEqual(['', '.git', '.git/objects', 'state'].map((name) => modeOf(path.join(runtime, name))), Array(4).fill('700'), label);
      assert.deepEqual(openPaths(runtime), [], label);
      // The rest of the installation still follows the umask of the caller.
      assert.equal(modeOf(path.join(rc, 'profiles')), (0o777 & ~mask).toString(8), label);

      const again = withUmask(mask, () => install(home, [], { env }));
      assert.equal(again.status, 0, again.out);
      assert.deepEqual(openPaths(runtime), [], `${label}, installed again`);
    }
  });

  test('a runtime that already exists keeps its mode, and only what the install adds to it is closed', () => {
    for (const [mask, modes] of [[0o022, [0o755, 0o700]], [0o000, [0o777, 0o750]]]) {
      for (const mode of modes) {
        const home = freshHome();
        const runtime = path.join(home, '.rcstack', 'runtime');
        const log = path.join(runtime, 'telemetry.jsonl');
        fs.mkdirSync(runtime, { recursive: true });
        fs.writeFileSync(log, '');
        fs.chmodSync(log, 0o644);
        fs.chmodSync(runtime, mode);
        const label = `umask ${mask.toString(8)}, runtime ${mode.toString(8)}`;
        const plan = withUmask(mask, () => install(home, ['--dry-run']));
        assert.match(plan.stdout, /would initialize the local-only shadow git repository in .*\/runtime \(existing directory: its mode is kept\)/, label);
        assert.equal(modeOf(runtime), mode.toString(8), `${label}, after the preview`);
        const res = withUmask(mask, () => install(home));
        assert.equal(res.status, 0, res.out);
        assert.equal(modeOf(runtime), mode.toString(8), label);
        assert.deepEqual(openPaths(runtime).filter((file) => file !== runtime), [log], label);

        // With its repository in place, an open runtime is left as it is, whatever is in it.
        fs.chmodSync(path.join(runtime, '.git'), 0o755);
        fs.chmodSync(path.join(runtime, 'state'), 0o755);
        const again = withUmask(mask, () => install(home));
        assert.equal(again.status, 0, again.out);
        assert.deepEqual(['', '.git', 'state'].map((name) => modeOf(path.join(runtime, name))), [mode.toString(8), '755', '755'], label);
      }
    }
  });

  test('records unknown instead of clean when git cannot read the checkout', () => {
    const { repo } = createTaggedRepo(null);
    const script = path.join(repo, 'adapters/install.sh');
    const plain = copySource();
    const git = path.join(repo, '.git');
    const index = path.join(git, 'index');
    const goodIndex = fs.readFileSync(index);
    const readme = path.join(repo, 'README.md');
    for (const [label, source, expected, prepare] of [
      ['a clean checkout', script, false, () => {}],
      ['a modified checkout', script, true, () => fs.appendFileSync(readme, '\n<!-- local edit -->\n')],
      ['a damaged index', script, undefined, () => fs.writeFileSync(index, 'garbage')],
      ['a .git that git cannot open', script, undefined, () => {
        fs.writeFileSync(index, goodIndex);
        fs.renameSync(git, path.join(SANDBOX, 'moved-git'));
        fs.writeFileSync(git, 'gitdir: /missing/worktree\n');
      }],
      ['a copy without git', path.join(plain, 'adapters/install.sh'), false, () => {}],
    ]) {
      prepare();
      const home = freshHome();
      for (const args of [['--dry-run'], []]) {
        const res = install(home, args, { script: source });
        assert.equal(res.status, 0, `${label}\n${res.out}`);
        assert.ok(res.stdout.includes(`uncommitted changes: ${expected ?? 'unknown'})`), `${label}\n${res.stdout}`);
        if (expected === undefined) assert.match(res.stderr, /^install: warning: git status failed in .*unknown/, label);
        else assert.equal(res.stderr, '', label);
      }
      const meta = JSON.parse(fs.readFileSync(path.join(home, '.rcstack/install-meta.json'), 'utf8'));
      assert.equal(meta.dirty, expected, label);
      assert.deepEqual(Object.keys(meta), ['version', 'commit_sha', 'source', ...(expected === undefined ? [] : ['dirty']), 'installed_at'], label);
      const status = spawnSync(path.join(home, '.local/bin/rcstack'), ['status', '--home', home], { encoding: 'utf8', cwd: home, env: gitEnv({ HOME: home }) });
      assert.ok(status.stdout.includes(`dirty: ${expected ?? 'unknown'})`), `${label}\n${status.stdout}${status.stderr}`);
    }
  });

  test('reports and records the source commit whatever git location variables it inherits', () => {
    const git = (dir, args) => {
      const res = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: gitEnv() });
      assert.equal(res.status, 0, res.stderr);
      return res.stdout.trim();
    };
    const { repo, commit } = createTaggedRepo(null);
    const script = path.join(repo, 'adapters/install.sh');
    const decoy = freshDir('decoy');
    git(decoy, ['init', '-q', '-b', 'main']);
    fs.writeFileSync(path.join(decoy, 'decoy.txt'), 'decoy\n');
    git(decoy, ['add', 'decoy.txt']);
    git(decoy, ['commit', '-q', '-m', 'decoy']);
    const decoyGit = path.join(decoy, '.git');
    const contents = (dir) => [snapshot(dir), fs.readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((ent) => ent.isFile()).map((ent) => path.join(ent.parentPath ?? ent.path, ent.name)).sort().map(sha256File)];
    const before = contents(decoy);
    const values = {
      GIT_DIR: decoyGit, GIT_WORK_TREE: decoy, GIT_COMMON_DIR: decoyGit, GIT_INDEX_FILE: path.join(decoyGit, 'index'),
      GIT_OBJECT_DIRECTORY: path.join(decoyGit, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(decoyGit, 'objects'),
      GIT_NAMESPACE: 'decoy', GIT_CEILING_DIRECTORIES: decoy, GIT_PREFIX: 'decoy/',
    };
    assert.deepEqual(Object.keys(values), GIT_LOCATION_VARS);
    const sourceLine = `  source:        ${repo} (commit ${commit}, uncommitted changes: false)\n`;
    const runs = [
      ...Object.entries(values).map(([name, value]) => [name, { [name]: value }]),
      ['a missing GIT_DIR', { GIT_DIR: path.join(decoy, 'missing') }],
      ['all together', values],
    ];
    for (const [label, env] of runs) {
      const res = install(freshHome(), ['--dry-run'], { script, env });
      assert.equal(res.status, 0, `${label}\n${res.out}`);
      assert.ok(res.stdout.includes(sourceLine), `${label}\n${res.out}`);
      assert.equal(res.stderr, '', label);
    }
    assert.deepEqual(contents(decoy), before, 'previews leave the decoy alone');

    // gitEnv() drops these variables, so install() passes them on as explicit extras.
    for (const [label, env] of [['a clean environment', {}], ...runs.filter(([name]) => /^GIT_(DIR|WORK_TREE|OBJECT_DIRECTORY)$|all/.test(name))]) {
      const home = freshHome();
      const runtime = path.join(home, '.rcstack/runtime');
      const res = install(home, [], { script, env });
      assert.equal(res.status, 0, `${label}\n${res.out}`);
      assert.ok(res.stdout.includes(sourceLine), `${label}\n${res.out}`);
      const meta = JSON.parse(fs.readFileSync(path.join(home, '.rcstack/install-meta.json'), 'utf8'));
      assert.deepEqual([meta.commit_sha, meta.dirty], [commit, false], label);
      assert.equal(git(runtime, ['rev-parse', '--absolute-git-dir']), path.join(runtime, '.git'), label);
      assert.equal(git(runtime, ['rev-parse', '--show-toplevel']), runtime, label);
      assert.ok(fs.existsSync(path.join(runtime, '.git/objects/pack')), `${label}: the runtime repository has its own objects`);
      assert.deepEqual(contents(decoy), before, `${label}: the decoy is byte-for-byte unchanged`);
    }
  });

  test('reports the commit of a linked worktree when a hook names the main repository', () => {
    const { repo, commit } = createTaggedRepo(null);
    const linked = path.join(freshDir('linked'), 'worktree');
    for (const [dir, ...args] of [
      [repo, 'worktree', 'add', '-q', '--detach', linked],
      [repo, 'commit', '-q', '--allow-empty', '-m', 'only in the main worktree'],
    ]) assert.equal(spawnSync('git', ['-C', dir, ...args], { env: gitEnv() }).status, 0);
    const git = path.join(repo, '.git');
    for (const env of [{}, { GIT_DIR: git, GIT_WORK_TREE: repo, GIT_INDEX_FILE: path.join(git, 'index') }]) {
      const res = install(freshHome(), ['--dry-run'], { script: path.join(linked, 'adapters/install.sh'), env });
      assert.equal(res.status, 0, res.out);
      assert.ok(res.stdout.includes(`  source:        ${linked} (commit ${commit}, uncommitted changes: false)\n`), res.out);
    }
  });

  test('installs dist read-only', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const dist = path.join(home, '.rcstack', 'dist');
    for (const rel of ['', 'skills', 'skills/rc-router/SKILL.md', 'scripts/verify.mjs', 'defaults/profiles/schema.json', 'defaults/profiles/rcstack-main.yaml']) {
      assert.equal(fs.statSync(path.join(dist, rel)).mode & 0o222, 0, `dist/${rel} is not writable`);
    }
  });

  test('installed scripts run from dist against the installed layout', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const rc = path.join(home, '.rcstack');
    const env = gitEnv({ HOME: home });
    const profile = spawnSync(process.execPath, [path.join(rc, 'dist/scripts/verify.mjs'), '--profile', path.join(rc, 'profiles/rcstack-main.yaml')], { encoding: 'utf8', env });
    assert.equal(profile.status, 0, profile.stdout + profile.stderr);
    const log = spawnSync(process.execPath, [path.join(rc, 'dist/scripts/rc-log.mjs'), '--dry-run', '--json', '{}'], { encoding: 'utf8', env });
    assert.equal(log.status, 1);
    assert.ok(JSON.parse(log.stdout).errors.includes('$: missing required property "schema_version"'), 'rc-log found its schema inside dist');

    // The specs check is meant to be run from dist against any repository.
    const installedVerify = path.join(rc, 'dist/scripts/verify.mjs');
    const good = spawnSync(process.execPath, [installedVerify, '--specs', path.join(ROOT, 'specs')], { encoding: 'utf8', env });
    assert.equal(good.status, 0, good.stdout + good.stderr);
    const target = path.join(home, 'some-project', 'specs');
    fs.mkdirSync(path.join(target, 'checkout', 'coupons'), { recursive: true });
    fs.writeFileSync(path.join(target, 'checkout', 'coupons', 'spec.md'), '# Spec: coupons\n');
    const bad = spawnSync(process.execPath, [installedVerify, '--specs', target], { encoding: 'utf8', env });
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /specs\/checkout\/ has no spec\.md/);
    fs.writeFileSync(path.join(target, 'checkout', 'spec.md'), '# Spec: checkout\n');
    assert.equal(spawnSync(process.execPath, [installedVerify, '--specs', target], { encoding: 'utf8', env }).status, 0);
  });

  test('honours --rcstack-home', () => {
    const home = freshHome();
    const rc = path.join(home, 'custom', 'rc-home');
    const res = install(home, [`--rcstack-home=${rc}`]);
    assert.equal(res.status, 0, res.out);
    assert.ok(fs.existsSync(path.join(rc, 'dist', 'skills', 'rc-init', 'SKILL.md')));
    assert.equal(fs.existsSync(path.join(home, '.rcstack')), false);
    assertLinks(home, rc);
  });
});

describe('upgrades and idempotency', () => {
  for (const [label, env] of [['atomic exchange', {}], ['portable two-rename swap', { RCSTACK_INSTALL_NO_EXCHANGE: '1' }]]) {
    test(`re-running replaces dist and preserves user profile edits (${label})`, () => {
      const home = freshHome();
      const rc = path.join(home, '.rcstack');
      assert.equal(install(home, [], { env }).status, 0);

      const profile = path.join(rc, 'profiles', MAIN_PROFILE);
      const edited = `${fs.readFileSync(profile, 'utf8')}\n# my machine-local routing tweak\n`;
      fs.writeFileSync(profile, edited);
      const stateFile = path.join(rc, 'runtime', 'state', 'keep.md');
      fs.writeFileSync(stateFile, 'runtime data survives\n');
      const distBefore = fs.statSync(path.join(rc, 'dist')).ino;
      const gitBefore = fs.statSync(path.join(rc, 'runtime', '.git')).ino;

      const res = install(home, [], { env });
      assert.equal(res.status, 0, res.out);
      assert.equal(fs.readFileSync(profile, 'utf8'), edited, 'an edited profile is never overwritten');
      assert.match(res.stdout, /-> keep .*rcstack-main\.yaml \(machine-local profiles are never overwritten\)/);
      assert.equal(fs.readFileSync(stateFile, 'utf8'), 'runtime data survives\n');
      assert.equal(fs.statSync(path.join(rc, 'runtime', '.git')).ino, gitBefore, 'the shadow repository is not re-initialized');
      assert.notEqual(fs.statSync(path.join(rc, 'dist')).ino, distBefore, 'dist is a freshly staged tree');
      assert.equal((res.stdout.match(/-> keep .*skills\/rc-/g) ?? []).length, 25);
      assertLinks(home);
      assert.deepEqual(fs.readdirSync(rc).sort(), ['dist', 'install-meta.json', 'profiles', 'runtime'], 'no leftovers after the swap');
    });
  }

  test('re-seeds rcstack-main.yaml when all profiles are removed', () => {
    const home = freshHome();
    const rc = path.join(home, '.rcstack');
    assert.equal(install(home).status, 0);
    fs.rmSync(path.join(rc, 'profiles', MAIN_PROFILE));

    const res = install(home);
    assert.equal(res.status, 0, res.out);
    assert.match(res.stdout, /-> seed .*profiles\/rcstack-main\.yaml/);
    assert.deepEqual(fs.readdirSync(path.join(rc, 'profiles')), [MAIN_PROFILE]);
  });

  test('upgrade with all legacy profiles preserves them and skips seeding rcstack-main.yaml', () => {
    const home = freshHome();
    const rc = path.join(home, '.rcstack');
    const profilesDir = path.join(rc, 'profiles');
    fs.mkdirSync(profilesDir, { recursive: true });
    const legacyContents = {};
    for (const file of LEGACY_PROFILES) {
      legacyContents[file] = `# custom legacy ${file}\n`;
      fs.writeFileSync(path.join(profilesDir, file), legacyContents[file]);
    }

    const beforeDry = snapshot(home);
    const dry = install(home, ['--dry-run']);
    assert.equal(dry.status, 0, dry.out);
    assert.deepEqual(snapshot(home), beforeDry, 'upgrade dry-run mutates nothing');
    assert.equal((dry.stdout.match(/\[dry-run\] would keep .*profiles\/rcstack-(?:engineering|study|research)\.yaml/g) ?? []).length, 3);
    assert.match(dry.stdout, /\[dry-run\] would skip seeding .*profiles\/rcstack-main\.yaml/);
    assert.equal((dry.stdout.match(/\[dry-run\] would seed /g) ?? []).length, 0);

    const res = install(home);
    assert.equal(res.status, 0, res.out);
    assert.match(res.stdout, /-> skip seeding .*profiles\/rcstack-main\.yaml/);
    assert.deepEqual(fs.readdirSync(profilesDir).sort(), [...LEGACY_PROFILES].sort(), 'rcstack-main.yaml is not seeded when legacy profiles exist');
    for (const file of LEGACY_PROFILES) {
      assert.equal(fs.readFileSync(path.join(profilesDir, file), 'utf8'), legacyContents[file], `${file} is preserved`);
    }
    assertLinks(home);
  });

  test('upgrade with a single legacy profile preserves it and skips seeding rcstack-main.yaml', () => {
    const home = freshHome();
    const rc = path.join(home, '.rcstack');
    const profilesDir = path.join(rc, 'profiles');
    fs.mkdirSync(profilesDir, { recursive: true });
    const legacyFile = path.join(profilesDir, 'rcstack-study.yaml');
    fs.writeFileSync(legacyFile, '# custom study override\n');

    const res = install(home);
    assert.equal(res.status, 0, res.out);
    assert.deepEqual(fs.readdirSync(profilesDir), ['rcstack-study.yaml']);
    assert.equal(fs.readFileSync(legacyFile, 'utf8'), '# custom study override\n');
    assert.match(res.stdout, /-> keep .*profiles\/rcstack-study\.yaml/);
    assert.match(res.stdout, /-> skip seeding .*profiles\/rcstack-main\.yaml/);
  });

  test('upgrade preserves both rcstack-main.yaml and legacy profiles when both already exist', () => {
    const home = freshHome();
    const rc = path.join(home, '.rcstack');
    const profilesDir = path.join(rc, 'profiles');
    fs.mkdirSync(profilesDir, { recursive: true });
    fs.writeFileSync(path.join(profilesDir, MAIN_PROFILE), '# custom consolidated\n');
    fs.writeFileSync(path.join(profilesDir, 'rcstack-engineering.yaml'), '# custom legacy engineering\n');

    const res = install(home);
    assert.equal(res.status, 0, res.out);
    assert.deepEqual(fs.readdirSync(profilesDir).sort(), ['rcstack-engineering.yaml', MAIN_PROFILE].sort());
    assert.equal(fs.readFileSync(path.join(profilesDir, MAIN_PROFILE), 'utf8'), '# custom consolidated\n');
    assert.equal(fs.readFileSync(path.join(profilesDir, 'rcstack-engineering.yaml'), 'utf8'), '# custom legacy engineering\n');
    assert.match(res.stdout, /-> keep .*profiles\/rcstack-main\.yaml/);
    assert.match(res.stdout, /-> keep .*profiles\/rcstack-engineering\.yaml/);
    assert.doesNotMatch(res.stdout, /skip seeding/);
  });

  test('repoints a stale symlink, including one into the source checkout', () => {
    const home = freshHome();
    const skillsDir = path.join(home, '.codex', 'skills');
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.symlinkSync(path.join(ROOT, 'skills', 'rc-init'), path.join(skillsDir, 'rc-init'));
    fs.symlinkSync(path.join(home, 'nowhere'), path.join(skillsDir, 'rc-doctor'));
    const res = install(home);
    assert.equal(res.status, 0, res.out);
    assert.match(res.stdout, /-> repoint .*\.codex\/skills\/rc-init -> .*\/dist\/skills\/rc-init \(was -> /);
    assertLinks(home);
  });

  test('repoints a skill link whose target only differs by trailing newlines, and keeps the exact one', () => {
    const home = freshHome();
    const skillsDir = path.join(home, '.codex/skills');
    const target = (skill) => path.join(home, '.rcstack/dist/skills', skill);
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.symlinkSync(`${target('rc-init')}\n`, path.join(skillsDir, 'rc-init'));
    fs.symlinkSync(`${target('rc-doctor')}\n\n`, path.join(skillsDir, 'rc-doctor'));
    fs.symlinkSync('/old/rc-retro', path.join(skillsDir, 'rc-retro'));
    fs.symlinkSync(target('rc-setup'), path.join(skillsDir, 'rc-setup'));
    const inode = fs.lstatSync(path.join(skillsDir, 'rc-setup')).ino;
    const before = snapshot(home);
    for (const args of [['--dry-run'], []]) {
      const res = install(home, args);
      assert.equal(res.status, 0, res.out);
      for (const skill of ['rc-init', 'rc-doctor', 'rc-retro']) {
        assert.ok(res.stdout.includes(` repoint ${path.join(skillsDir, skill)} -> ${target(skill)} (was -> `), `${skill}\n${res.stdout}`);
      }
      assert.ok(res.stdout.includes(` keep ${path.join(skillsDir, 'rc-setup')} -> ${target('rc-setup')}\n`), res.stdout);
      if (args.length) assert.deepEqual(snapshot(home), before);
    }
    assertLinks(home);
    assert.equal(fs.lstatSync(path.join(skillsDir, 'rc-setup')).ino, inode, 'an exact link is not rewritten');
  });

  test('leaves unrelated skills in harness directories alone', () => {
    const home = freshHome();
    const mine = path.join(home, '.claude', 'skills', 'my-skill');
    fs.mkdirSync(mine, { recursive: true });
    fs.writeFileSync(path.join(mine, 'SKILL.md'), 'mine\n');
    assert.equal(install(home).status, 0);
    assert.equal(fs.readFileSync(path.join(mine, 'SKILL.md'), 'utf8'), 'mine\n');
    assert.deepEqual(fs.readdirSync(path.join(home, '.claude', 'skills')).sort(), ['my-skill', ...SKILLS].sort());
  });
});

describe('release packaging and standalone installer', () => {
  test('build-release.sh produces reproducible verified assets and installs cleanly with mock download', () => {
    const { repo, commit } = createTaggedRepo(TAG);
    const out1 = freshDir('release-out-1');
    const out2 = freshDir('release-out-2');
    const builder = path.join(ROOT, 'adapters/build-release.sh');

    const build1 = spawnSync('bash', [builder, '--tag', TAG, '--out-dir', out1, '--source-repo', repo], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    assert.equal(build1.status, 0, `${build1.stdout}\n${build1.stderr}`);
    assert.deepEqual(fs.readdirSync(out1).sort(), ['install.sh', `rcstack-${VERSION}.tar.gz`]);

    const archive1 = path.join(out1, `rcstack-${VERSION}.tar.gz`);
    const script1 = path.join(out1, 'install.sh');
    const digest1 = sha256File(archive1);
    const expectedUrl = `https://github.com/RobinChiam/rcstack/releases/download/${TAG}/rcstack-${VERSION}.tar.gz`;
    assert.notEqual(fs.statSync(script1).mode & 0o111, 0, 'generated install.sh is executable');

    const scriptText = fs.readFileSync(script1, 'utf8');
    assert.ok(scriptText.includes(`RELEASE_VERSION="${VERSION}"`), 'embeds version');
    assert.ok(scriptText.includes(`RELEASE_TAG="${TAG}"`), 'embeds tag');
    assert.ok(scriptText.includes(`RELEASE_COMMIT="${commit}"`), 'embeds tagged commit');
    assert.ok(scriptText.includes(`ARCHIVE_URL="${expectedUrl}"`), 'embeds pinned RobinChiam/rcstack release URL');
    assert.ok(scriptText.includes(`ARCHIVE_SHA256="${digest1}"`), 'embeds archive SHA-256');
    assert.equal(scriptText.includes('__RCSTACK_'), false, 'no unrendered template placeholders remain');

    // Second build into a separate directory must be byte-for-byte reproducible.
    const build2 = spawnSync('bash', [builder, '--tag', TAG, '--out-dir', out2, '--source-repo', repo], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    assert.equal(build2.status, 0, `${build2.stdout}\n${build2.stderr}`);
    assert.equal(sha256File(path.join(out2, `rcstack-${VERSION}.tar.gz`)), digest1, 'tarball is reproducible');
    assert.equal(fs.readFileSync(path.join(out2, 'install.sh'), 'utf8'), scriptText, 'generated install.sh is reproducible');

    // Read-only --dry-run on generated install.sh: zero temp writes, zero network calls, accurate plan.
    const dryHome = freshHome();
    const dryTmp = freshDir('dry-tmp');
    const curlLog = path.join(SANDBOX, 'dry-curl-log.txt');
    const failingCurlBin = createMockCurl({ expectedUrl, exitCode: 99, logFile: curlLog });
    const dryRes = install(dryHome, ['--dry-run'], {
      script: script1,
      env: { TMPDIR: dryTmp, PATH: `${failingCurlBin}:${process.env.PATH}` },
    });
    assert.equal(dryRes.status, 0, dryRes.out);
    assert.deepEqual(snapshot(dryHome), [], 'release --dry-run touches nothing in home');
    assert.deepEqual(snapshot(dryTmp), [], 'release --dry-run writes no temp files');
    assert.equal(fs.existsSync(curlLog), false, 'release --dry-run never invokes curl');
    assert.match(dryRes.stdout, new RegExp(expectedUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(dryRes.stdout, new RegExp(digest1));
    assert.match(dryRes.stdout, new RegExp(commit));
    assert.doesNotMatch(dryRes.stdout, /0 collisions/, 'release --dry-run does not claim destination checks ran');

    // Real install using mock curl serving the verified archive.
    const home = freshHome();
    const runTmp = freshDir('run-tmp');
    const rc = path.join(home, '.rcstack');
    const mockBin = createMockCurl({ expectedUrl, serveFile: archive1 });
    const runRes = install(home, [], {
      script: script1,
      env: { TMPDIR: runTmp, PATH: `${mockBin}:${process.env.PATH}` },
    });
    assert.equal(runRes.status, 0, runRes.out);
    assert.match(runRes.stdout, /release-install: verified SHA-256/);
    assert.match(runRes.stdout, new RegExp(`install: OK: rcstack-beta ${VERSION.replaceAll('.', '\\.')} promoted to .*\\/\\.rcstack\\/dist; 25 harness link\\(s\\) point there`));
    assert.deepEqual(snapshot(runTmp), [], 'private temp directory is cleaned up after release install');

    const meta = JSON.parse(fs.readFileSync(path.join(rc, 'install-meta.json'), 'utf8'));
    assert.deepEqual(Object.keys(meta), ['version', 'commit_sha', 'source', 'dirty', 'installed_at']);
    assert.equal(meta.version, VERSION);
    assert.equal(meta.commit_sha, commit);
    assert.equal(meta.source, 'release');
    assert.equal(meta.dirty, false);

    assert.deepEqual(fs.readdirSync(path.join(rc, 'profiles')), [MAIN_PROFILE]);
    assertLinks(home, rc);
  });

  test('corrupted release archive fails digest check and leaves destination completely untouched', () => {
    const { repo } = createTaggedRepo(TAG);
    const outDir = freshDir('release-corrupt-out');
    const builder = path.join(ROOT, 'adapters/build-release.sh');
    const build = spawnSync('bash', [builder, '--tag', TAG, '--out-dir', outDir, '--source-repo', repo], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    assert.equal(build.status, 0, `${build.stdout}\n${build.stderr}`);

    const archive = path.join(outDir, `rcstack-${VERSION}.tar.gz`);
    const script = path.join(outDir, 'install.sh');
    const expectedUrl = `https://github.com/RobinChiam/rcstack/releases/download/${TAG}/rcstack-${VERSION}.tar.gz`;

    // Tamper with one byte of the archive.
    const corruptArchive = path.join(outDir, 'corrupt.tar.gz');
    const buf = Buffer.from(fs.readFileSync(archive));
    buf[buf.length - 1] ^= 0xff;
    fs.writeFileSync(corruptArchive, buf);

    // Pre-populate a home with an existing custom file to prove existing state survives untouched.
    const home = freshHome();
    const existingProfile = path.join(home, '.rcstack', 'profiles', 'rcstack-engineering.yaml');
    fs.mkdirSync(path.dirname(existingProfile), { recursive: true });
    fs.writeFileSync(existingProfile, '# untouched user profile\n');
    const before = snapshot(home);

    const tmpDir = freshDir('corrupt-tmp');
    const mockBin = createMockCurl({ expectedUrl, serveFile: corruptArchive });
    const res = install(home, [], {
      script,
      env: { TMPDIR: tmpDir, PATH: `${mockBin}:${process.env.PATH}` },
    });
    assert.notEqual(res.status, 0, 'corrupted archive must fail');
    assert.match(res.stderr, /SHA-256 mismatch/);
    assert.match(res.stderr, /Nothing was changed/);
    assert.deepEqual(snapshot(home), before, 'destination home is byte-for-byte untouched');
    assert.equal(fs.readFileSync(existingProfile, 'utf8'), '# untouched user profile\n');
    assert.deepEqual(snapshot(tmpDir), [], 'temp directory is cleaned up after checksum failure');
  });

  test('failed release download leaves destination untouched and cleans up temp dir', () => {
    const { repo } = createTaggedRepo(TAG);
    const outDir = freshDir('release-fail-out');
    const builder = path.join(ROOT, 'adapters/build-release.sh');
    const build = spawnSync('bash', [builder, '--tag', TAG, '--out-dir', outDir, '--source-repo', repo], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    assert.equal(build.status, 0, `${build.stdout}\n${build.stderr}`);

    const script = path.join(outDir, 'install.sh');
    const expectedUrl = `https://github.com/RobinChiam/rcstack/releases/download/${TAG}/rcstack-${VERSION}.tar.gz`;
    const home = freshHome();
    const tmpDir = freshDir('fail-tmp');
    const mockBin = createMockCurl({ expectedUrl, exitCode: 22 });
    const res = install(home, [], {
      script,
      env: { TMPDIR: tmpDir, PATH: `${mockBin}:${process.env.PATH}` },
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /failed to download/);
    assert.deepEqual(snapshot(home), []);
    assert.deepEqual(snapshot(tmpDir), []);
  });

  test('unrendered release-install.sh template refuses to run directly', () => {
    const home = freshHome();
    const template = path.join(ROOT, 'adapters/release-install.sh');
    for (const args of [['--dry-run'], []]) {
      const res = install(home, args, { script: template });
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /unrendered release installer template/);
      assert.deepEqual(snapshot(home), []);
    }
  });

  // The real template rendered around a stub archive: the stub promoter only records its arguments.
  function stubRelease(promoter = '') {
    const dir = freshDir('stub-release');
    const log = path.join(dir, 'promoter-arguments');
    const root = `rcstack-${VERSION}`;
    fs.mkdirSync(path.join(dir, root, 'adapters'), { recursive: true });
    fs.writeFileSync(path.join(dir, root, 'adapters/install.sh'), `printf '<%s>' "$#" "$@" > ${JSON.stringify(log)}\n${promoter}`);
    const archive = path.join(dir, `${root}.tar.gz`);
    const packed = spawnSync('tar', ['-czf', archive, '-C', dir, root], { encoding: 'utf8', env: gitEnv() });
    assert.equal(packed.status, 0, packed.stderr);
    const url = `https://example.invalid/${root}.tar.gz`;
    const values = { VERSION, TAG, COMMIT: 'a'.repeat(40), ARCHIVE_NAME: `${root}.tar.gz`, ARCHIVE_URL: url, ARCHIVE_SHA256: sha256File(archive) };
    let text = fs.readFileSync(path.join(ROOT, 'adapters/release-install.sh'), 'utf8');
    for (const [name, value] of Object.entries(values)) text = text.replaceAll(`__RCSTACK_${name}__`, value);
    assert.equal(text.includes('__RCSTACK_'), false);
    const script = path.join(dir, 'install.sh');
    fs.writeFileSync(script, text);
    const curlLog = path.join(dir, 'curl-log');
    const bin = createMockCurl({ expectedUrl: url, serveFile: archive, logFile: curlLog });
    const home = freshHome();
    const tmp = freshDir('stub-release-tmp');
    const cwd = freshDir('stub-release-cwd');
    const run = (args, { file = script, input } = {}) => {
      for (const old of [log, curlLog]) fs.rmSync(old, { force: true });
      const res = spawnSync('bash', [...(input === undefined ? [file] : ['-s', '--']), ...args], {
        encoding: 'utf8', cwd, input, timeout: 60000, env: gitEnv({ HOME: home, TMPDIR: tmp, PATH: `${bin}:${process.env.PATH}` }),
      });
      return {
        ...res, downloaded: fs.existsSync(curlLog), promoted: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : null,
        left: [...snapshot(home), ...snapshot(tmp), ...snapshot(cwd)],
      };
    };
    return { bin, dir, home, text, run };
  }

  test('release installer path options never swallow a following option', () => {
    const { home, run } = stubRelease();
    const rc = path.join(home, 'runtime');
    for (const [flag, other] of [['--rcstack-home', ['--home', home]], ['--home', ['--rcstack-home', rc]]]) {
      for (const bad of [[flag, '--dry-run'], [`${flag}=--dry-run`], [flag, '', '--dry-run'], [`${flag}=`, '--dry-run'],
        [flag, '-h'], [`${flag}=-h`], [flag, '--sync-shipped-profiles', '--dry-run'], ['--dry-run', flag]]) {
        const res = run([...other, ...bad]);
        const label = JSON.stringify([...other, ...bad]);
        assert.deepEqual([res.downloaded, res.promoted, res.left], [false, null, []], `${label}: nothing ran\n${res.stdout}`);
        assert.equal(res.status, 1, `${label}\n${res.stdout}\n${res.stderr}`);
        assert.equal(res.stderr, `release-install: error: ${flag} needs a value\n`, label);
        assert.equal(res.stdout, '', label);
      }
    }
  });

  test('release installer accepts directories whose names resemble options when spelled as paths', () => {
    const { home, run } = stubRelease();
    for (const literal of ['./--dry-run', './-h', '-dir', path.join(home, '--dry-run')]) {
      for (const args of [['--rcstack-home', literal], [`--rcstack-home=${literal}`]]) {
        const preview = run(['--home', home, ...args, '--dry-run']);
        assert.equal(preview.status, 0, preview.stderr);
        assert.ok(preview.stdout.includes(`rcstack home:  ${literal}\n`), preview.stdout);
        assert.deepEqual([preview.downloaded, preview.promoted, preview.left], [false, null, []]);
        const real = run(['--home', home, ...args]);
        assert.equal(real.status, 0, real.stderr);
        assert.ok(real.promoted.endsWith(`<--rcstack-home><${literal}>`), real.promoted);
        assert.deepEqual(real.left, []);
      }
    }
  });

  test('a truncated release installer never runs, from a file or a pipe', () => {
    const { dir, home, text, run } = stubRelease();
    const args = ['--home', home, '--rcstack-home', path.join(home, 'runtime')];
    const call = '\nbash "$unpacked_root/adapters/install.sh"';
    assert.equal(text.split(call).length, 2, 'the promoter call is unique');
    // Cut after the promoter path, and after the space that follows it: once a run with no arguments.
    const bare = text.indexOf(call) + call.length;
    const offsets = [bare, bare + 1];
    for (const part of ['tar -xzf "$archive_path"', 'say "release-install: verified SHA-256 ($actual_sha256)"\n', '\nexit']) {
      if (text.includes(part)) offsets.push(text.lastIndexOf(part) + part.length);
    }
    for (let offset = 97; offset < text.length - 1; offset += 97) offsets.push(offset);
    const file = path.join(dir, 'truncated.sh');
    for (const offset of offsets) {
      const input = text.slice(0, offset);
      fs.writeFileSync(file, input);
      const label = `${offset} of ${text.length} characters, ending in ${JSON.stringify(input.slice(-40))}`;
      for (const res of [run(args, { file }), run(args, { input })]) {
        assert.deepEqual([res.downloaded, res.promoted, res.left], [false, null, []], `${label}: nothing ran`);
        assert.notEqual(res.status, 0, label);
      }
      const syntax = spawnSync('bash', ['-n', file], { encoding: 'utf8', env: gitEnv() });
      assert.notEqual(syntax.status, 0, `${label}: bash -n, the check in rcstack update, sees it`);
    }
  });

  test('a complete release installer passes arguments and the exit status through, from a file or a pipe', () => {
    for (const status of [0, 7]) {
      const { home, text, run } = stubRelease(`exit ${status}\n`);
      const args = ['--home', home, '--rcstack-home', path.join(home, 'runtime')];
      const expected = `<7><--from-release><--release-commit><${'a'.repeat(40)}><--home><${home}><--rcstack-home><${home}/runtime>`;
      // Losing only the final line break leaves a complete program.
      for (const options of [{}, { input: text }, { input: text.trimEnd() }]) {
        const res = run(args, options);
        assert.equal(res.status, status, res.stderr);
        assert.deepEqual([res.downloaded, res.promoted, res.left], [true, expected, []]);
      }
    }
  });

  test('a signal to the release installer alone waits for the promoter and reports its result', () => {
    for (const signal of ['HUP', 'TERM', 'INT']) {
      for (const status of [0, 7]) {
        // The promoter signals only its parent, outlives it if it can, and then looks for its own source.
        const { home, run } = stubRelease(`kill -${signal} "$PPID"\nsleep 0.5\n[ -f "$0" ] && echo source-present || echo source-deleted\nexit ${status}\n`);
        const res = run(['--home', home]);
        const label = `${signal}, promoter exit ${status}`;
        assert.match(res.stdout, /^source-present$/m, `${label}: ${res.stdout}`);
        assert.equal(res.status, status, `${label}: ${res.signal ?? ''}${res.stderr}`);
        assert.deepEqual(res.left, [], `${label}: the temporary directory is removed`);
      }
    }
  });

  test('a signal during the release download still stops before the promoter', () => {
    for (const [signal, status] of [['HUP', 129], ['INT', 130], ['TERM', 143]]) {
      const { bin, home, run } = stubRelease();
      const curl = path.join(bin, 'curl');
      const served = fs.readFileSync(curl, 'utf8');
      fs.writeFileSync(curl, `${served}kill -${signal} "$PPID"\nsleep 0.2\n`);
      const res = run(['--home', home]);
      assert.equal(res.status, status, `${signal}: ${res.signal ?? ''}${res.stderr}`);
      assert.deepEqual([res.downloaded, res.promoted, res.left], [true, null, []], signal);
    }
  });

  test('release preview shows the forwarded arguments and the effect of profile synchronization', () => {
    const { home, run } = stubRelease();
    const rc = path.join(home, 'runtime');
    const effect = '[dry-run] would overwrite machine-local profiles that share a shipped filename';
    for (const paths of [['--home', home, '--rcstack-home', rc], ['--home', home]]) {
      for (const sync of [['--sync-shipped-profiles'], []]) {
        const label = JSON.stringify([...paths, ...sync]);
        const preview = run([...sync, ...paths, '--dry-run']);
        assert.equal(preview.status, 0, preview.stderr);
        assert.deepEqual([preview.downloaded, preview.promoted, preview.left], [false, null, []], label);
        const real = run([...paths, ...sync]);
        assert.equal(real.status, 0, real.stderr);
        const forwarded = real.promoted.split(/[<>]+/).slice(2, -1);
        assert.equal(forwarded.includes('--sync-shipped-profiles'), sync.length === 1, label);
        assert.ok(preview.stdout.includes(` and run adapters/install.sh ${forwarded.join(' ')}\n`), `${label}\n${preview.stdout}`);
        assert.equal(preview.stdout.includes(effect), sync.length === 1, `${label}\n${preview.stdout}`);
        if (sync.length) assert.match(preview.stdout, /custom profiles are preserved/);
        else assert.doesNotMatch(preview.stdout, /overwrit|sync/i);
      }
    }
  });

  test('build-release.sh refuses missing tags, out-dir inside repo, and unverified commits', () => {
    const builder = path.join(ROOT, 'adapters/build-release.sh');
    const { repo } = createTaggedRepo(TAG);

    const missing = spawnSync('bash', [builder, '--tag', 'v9.9.9', '--out-dir', freshDir('out'), '--source-repo', repo], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /git tag not found/);

    const inside = spawnSync('bash', [builder, '--tag', TAG, '--out-dir', path.join(repo, 'release-out'), '--source-repo', repo], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    assert.notEqual(inside.status, 0);
    assert.match(inside.stderr, /inside the source repository/);

    const broken = createTaggedRepo(TAG, (dir) => {
      const pb = path.join(dir, 'skills/rc-router/playbooks/study/socratic-session.md');
      fs.writeFileSync(pb, fs.readFileSync(pb, 'utf8').replace('entry_mode: router_only', 'entry_mode: standalone'));
    });
    const outBroken = freshDir('out-broken');
    const resBroken = spawnSync('bash', [builder, '--tag', TAG, '--out-dir', outBroken, '--source-repo', broken.repo], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    assert.notEqual(resBroken.status, 0);
    assert.match(resBroken.stderr, /failed scripts\/verify\.mjs/);
    assert.deepEqual(snapshot(outBroken), [], 'no assets written when verification fails');
  });

  /** Run this checkout's build-release.sh. Extra env entries go through gitEnv(). */
  function buildRelease(repo, outDir, env = {}) {
    const res = spawnSync('bash', [path.join(ROOT, 'adapters/build-release.sh'), '--tag', TAG, '--out-dir', outDir, '--source-repo', repo], {
      encoding: 'utf8',
      env: gitEnv(env),
    });
    return { status: res.status, stdout: res.stdout, stderr: res.stderr, out: `${res.stdout}\n${res.stderr}` };
  }

  function repoGit(repo, ...args) {
    const res = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: gitEnv() });
    assert.equal(res.status, 0, `git ${args.join(' ')} failed: ${res.stderr}`);
    return res.stdout.trim();
  }

  /** Commit a marked README.md on a side branch, leaving the tag and main where they were. */
  function untaggedCommit(repo) {
    repoGit(repo, 'checkout', '-q', '-b', 'side');
    fs.appendFileSync(path.join(repo, 'README.md'), '\n<!-- UNTAGGED-MARKER -->\n');
    repoGit(repo, 'commit', '-q', '-am', 'untagged change');
    const side = repoGit(repo, 'rev-parse', 'HEAD');
    repoGit(repo, 'checkout', '-q', 'main');
    return side;
  }

  function archivedReadme(outDir) {
    const res = spawnSync('tar', ['-xzOf', path.join(outDir, `rcstack-${VERSION}.tar.gz`), `rcstack-${VERSION}/README.md`], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout;
  }

  test('build-release.sh packages the tagged tree when a replace ref names another commit', () => {
    const { repo, commit } = createTaggedRepo(TAG);
    const tagged = fs.readFileSync(path.join(repo, 'README.md'), 'utf8');
    const side = untaggedCommit(repo);
    repoGit(repo, 'replace', commit, side);
    const outDir = freshDir('replace-out');
    const res = buildRelease(repo, outDir);
    assert.equal(res.status, 0, res.out);
    assert.equal(archivedReadme(outDir), tagged, 'the archive holds the tagged bytes');
    assert.ok(fs.readFileSync(path.join(outDir, 'install.sh'), 'utf8').includes(`RELEASE_COMMIT="${commit}"`));
  });

  test('build-release.sh ignores an inherited GIT_DIR and still ignores replace refs', () => {
    const { repo, commit } = createTaggedRepo(TAG);
    const tagged = fs.readFileSync(path.join(repo, 'README.md'), 'utf8');
    repoGit(repo, 'replace', commit, untaggedCommit(repo));
    const other = createTaggedRepo(TAG, (dir) => fs.appendFileSync(path.join(dir, 'README.md'), '\nother clone\n'));
    const outDir = freshDir('gitdir-out');
    // GIT_NO_REPLACE_OBJECTS is itself one of the location variables git asks callers to unset.
    const res = buildRelease(repo, outDir, { GIT_DIR: path.join(other.repo, '.git'), GIT_NO_REPLACE_OBJECTS: '1', CDPATH: SANDBOX });
    assert.equal(res.status, 0, res.out);
    assert.match(res.stdout, new RegExp(`commit: +${commit}`));
    assert.equal(archivedReadme(outDir), tagged);
  });

  test('build-release.sh refuses a staged tree that differs from the tagged tree', () => {
    const { repo } = createTaggedRepo(TAG);
    const attributes = path.join(repo, '.git/info/attributes');
    fs.mkdirSync(path.dirname(attributes), { recursive: true });
    const refused = (label, target = repo) => {
      const outDir = freshDir('tree-out');
      const res = buildRelease(target, outDir);
      assert.notEqual(res.status, 0, label);
      assert.match(res.stderr, /staged archive does not match the tagged tree/, label);
      assert.deepEqual(snapshot(outDir), [], label);
    };
    for (const line of ['CHANGELOG.md export-ignore', 'README.md text eol=crlf']) {
      fs.writeFileSync(attributes, `${line}\n`);
      refused(line);
    }
    fs.rmSync(attributes);

    // A submodule entry would otherwise ship as an empty directory.
    const linked = createTaggedRepo(null);
    repoGit(linked.repo, 'update-index', '--add', '--cacheinfo', `160000,${linked.commit},assets/module`);
    repoGit(linked.repo, 'commit', '-q', '-m', 'gitlink');
    repoGit(linked.repo, 'tag', TAG);
    refused('gitlink', linked.repo);

    const outDir = freshDir('tree-out');
    const ok = buildRelease(repo, outDir);
    assert.equal(ok.status, 0, ok.out);
  });


  /** A PATH entry whose tools run `body` first. Each drops itself from PATH before calling the real tool. */
  function toolShims(bodies) {
    const dir = freshDir('shims');
    for (const [tool, body] of Object.entries(bodies)) {
      fs.writeFileSync(path.join(dir, tool), `#!/bin/sh\nPATH="\${PATH#*:}"\n${body}\nexec ${tool} "$@"\n`, { mode: 0o755 });
    }
    return `${dir}:${process.env.PATH}`;
  }

  const ASSETS = [`rcstack-${VERSION}.tar.gz`, 'install.sh'];

  /** The published directory holds exactly one matching pair (plus `others`), with the expected types and modes. */
  function assertPair(outDir, others = []) {
    assert.deepEqual(fs.readdirSync(outDir).sort(), [...ASSETS, ...others].sort());
    const [archive, script] = ASSETS.map((name) => path.join(outDir, name));
    assert.ok(fs.lstatSync(archive).isFile() && fs.lstatSync(script).isFile(), 'both assets are regular files');
    assert.equal(fs.statSync(archive).mode & 0o777, 0o644);
    assert.equal(fs.statSync(script).mode & 0o777, 0o755);
    assert.ok(fs.readFileSync(script, 'utf8').includes(`ARCHIVE_SHA256="${sha256File(archive)}"`), 'installer pins this archive');
  }

  test('build-release.sh writes the same bytes whatever the local git and mode preferences are', () => {
    const { repo } = createTaggedRepo(TAG);
    const plain = freshDir('prefs-plain');
    const control = buildRelease(repo, plain);
    assert.equal(control.status, 0, control.out);

    // Files that are not in the tag, inside a packaged directory and at the root.
    fs.writeFileSync(path.join(repo, 'docs/untracked.md'), 'local\n');
    fs.writeFileSync(path.join(repo, 'local-notes.txt'), 'local\n');
    const prefs = freshDir('prefs');
    const attributes = path.join(prefs, 'attributes');
    fs.writeFileSync(attributes, 'LICENSE export-ignore\n*.md text eol=crlf\n');
    const config = path.join(prefs, 'config');
    fs.writeFileSync(config, `[tar]\n\tumask = 0022\n[core]\n\tautocrlf = true\n\teol = crlf\n\tattributesFile = ${attributes}\n`);
    fs.mkdirSync(path.join(prefs, 'git'));
    fs.copyFileSync(attributes, path.join(prefs, 'git/attributes'));
    const repoConfig = path.join(repo, '.git/config');
    const originalConfig = fs.readFileSync(repoConfig);
    const same = (label, env = {}, mask = '022') => {
      const outDir = freshDir('prefs-out');
      const tmp = freshDir('prefs-tmp');
      const res = spawnSync('bash', ['-c', `umask ${mask}; exec bash "$@"`, 'bash', path.join(ROOT, 'adapters/build-release.sh'),
        '--tag', TAG, '--out-dir', outDir, '--source-repo', repo], { encoding: 'utf8', env: gitEnv({ TMPDIR: tmp, ...env }) });
      assert.equal(res.status, 0, `${label}: ${res.stderr}`);
      assertPair(outDir);
      for (const name of ASSETS) assert.equal(sha256File(path.join(outDir, name)), sha256File(path.join(plain, name)), `${label}: ${name}`);
      assert.deepEqual(snapshot(tmp), [], label);
    };
    same('user configuration', { GIT_CONFIG_GLOBAL: config });
    same('default user attributes', { XDG_CONFIG_HOME: prefs });
    fs.appendFileSync(repoConfig, '[tar]\n\tumask = 0077\n[core]\n\tautocrlf = true\n');
    same('repository configuration');
    fs.writeFileSync(repoConfig, originalConfig);
    for (const mask of ['002', '077', '0177', '0277']) same(`umask ${mask}`, {}, mask);

    // The archive lists exactly the tagged files under the packaged paths, with their executable bits.
    const packaged = ['README.md', 'AGENTS.md', 'docs', 'specs', 'rules', 'profiles', 'contracts', 'skills', 'scripts', 'adapters', 'tests',
      'assets', 'CHANGELOG.md', 'LICENSE'].filter((name) => fs.existsSync(path.join(repo, name)));
    const tagged = repoGit(repo, 'ls-tree', '-r', TAG, '--', ...packaged).split('\n')
      .map((line) => `${line.startsWith('100755') ? 'x' : '-'} ${line.split('\t')[1]}`);
    const list = spawnSync('tar', ['-tvzf', path.join(plain, ASSETS[0])], { encoding: 'utf8', env: gitEnv() });
    const archived = list.stdout.trim().split('\n').filter((line) => line.startsWith('-'))
      .map((line) => `${line[3]} ${line.slice(line.indexOf(`rcstack-${VERSION}/`) + `rcstack-${VERSION}/`.length)}`);
    assert.deepEqual(archived.sort(), tagged.sort());
    assert.ok(archived.includes('x adapters/install.sh') && archived.includes('- LICENSE'));
  });

  test('build-release.sh refuses changed executable bits and removes a staged directory it cannot enter', () => {
    const { repo } = createTaggedRepo(TAG);
    const changes = { 'chmod -x "$4"/*/adapters/install.sh': 0, 'chmod +x "$4"/*/README.md': 0, 'chmod 600 "$4"/*/docs': 1 };
    for (const [change, unreadable] of Object.entries(changes)) {
      const outDir = freshDir('mode-out');
      const tmp = freshDir('mode-tmp');
      const res = buildRelease(repo, outDir, { TMPDIR: tmp, PATH: toolShims({ tar: `tar "$@" && ${change}; exit` }) });
      assert.notEqual(res.status, 0, change);
      if (!unreadable) assert.match(res.stderr, /1 path\(s\) differ from the tagged commit/, change);
      assert.deepEqual(snapshot(outDir), [], change);
      assert.deepEqual(snapshot(tmp), [], `${change}: the private directory is gone`);
    }
  });

  test('build-release.sh refuses a repository name with a dot segment and keeps ordinary dotted names', () => {
    const { repo } = createTaggedRepo(TAG);
    const builder = path.join(ROOT, 'adapters/build-release.sh');
    const build = (slug, outDir) => spawnSync('bash', [builder, '--tag', TAG, '--out-dir', outDir, '--source-repo', repo, `--repo=${slug}`], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    for (const slug of ['../repo', 'owner/..', './repo', 'owner/.', '../..', './.', '', 'owner', '/repo', 'owner/', 'a/b/c', 'a/../b', 'a/%2e%2e', 'owner/repo\n', 'a\\/b']) {
      const parent = freshDir('slug-out');
      const res = build(slug, path.join(parent, 'new'));
      assert.notEqual(res.status, 0, slug);
      assert.match(res.stderr, /--repo must (match owner\/repo|name an owner and a repository)/, slug);
      assert.deepEqual(snapshot(parent), [], slug);
    }
    for (const slug of ['my-org.name/.github', '..a/b..', '.../_-.x']) {
      const outDir = freshDir('slug-ok');
      const res = build(slug, outDir);
      assert.equal(res.status, 0, `${slug}: ${res.stderr}`);
      const url = `https://github.com/${slug}/releases/download/${TAG}/${ASSETS[0]}`;
      assert.equal(new URL(url).href, url, 'the URL survives normalization');
      assert.ok(fs.readFileSync(path.join(outDir, 'install.sh'), 'utf8').includes(`ARCHIVE_URL="${url}"\n`), slug);
    }
  });

  test('build-release.sh keeps a repository name that contains a template marker', () => {
    const { repo, commit } = createTaggedRepo(TAG);
    const build = (slug, outDir, source = repo) => spawnSync('bash', [path.join(ROOT, 'adapters/build-release.sh'),
      '--tag', TAG, '--out-dir', outDir, '--source-repo', source, '--repo', slug], { encoding: 'utf8', env: gitEnv() });
    for (const slug of ['a/__RCSTACK_ARCHIVE_SHA256__', '__RCSTACK_ARCHIVE_URL__/__RCSTACK_UNKNOWN__']) {
      const outDir = freshDir('marker-out');
      const res = build(slug, outDir);
      assert.equal(res.status, 0, `${slug}: ${res.stderr}`);
      assertPair(outDir);
      const url = `https://github.com/${slug}/releases/download/${TAG}/${ASSETS[0]}`;
      const script = fs.readFileSync(path.join(outDir, 'install.sh'), 'utf8');
      const digest = sha256File(path.join(outDir, ASSETS[0]));
      // Rendering changes the six assignments and nothing else.
      const values = { VERSION, TAG, COMMIT: commit, ARCHIVE_NAME: ASSETS[0], ARCHIVE_URL: url, ARCHIVE_SHA256: digest };
      const expected = fs.readFileSync(path.join(repo, 'adapters/release-install.sh'), 'utf8').split('\n')
        .map((line) => line.replace(/^(\w+=)"__RCSTACK_(\w+)__"$/, (_line, name, token) => `${name}"${values[token]}"`)).join('\n');
      assert.equal(script, expected, slug);
      const dry = install(freshHome(), ['--dry-run'], { script: path.join(outDir, 'install.sh') });
      assert.equal(dry.status, 0, dry.out);
      assert.ok(dry.stdout.includes(`  archive URL:   ${url}\n`), slug);
    }

    // A marker that the template itself still holds, or a field it no longer sets, stops the build.
    for (const [from, to] of [['set -euo pipefail\n', 'set -euo pipefail\n# __RCSTACK_UNKNOWN__\n'], ['ARCHIVE_URL="__RCSTACK_ARCHIVE_URL__"', 'ARCHIVE_URL="https://example.invalid/x"']]) {
      const changed = createTaggedRepo(TAG, (dir) => {
        const file = path.join(dir, 'adapters/release-install.sh');
        const text = fs.readFileSync(file, 'utf8');
        assert.ok(text.includes(from));
        fs.writeFileSync(file, text.replace(from, to));
      });
      const outDir = freshDir('marker-refused');
      const res = build('a/__RCSTACK_UNKNOWN__', outDir, changed.repo);
      assert.notEqual(res.status, 0, to);
      assert.match(res.stderr, /release template/, to);
      assert.deepEqual(snapshot(outDir), [], to);
    }
  });

  test('build-release.sh prints tracked names escaped when it refuses a tag', () => {
    const forged = ['x\u001b[2K\rbuild-release: OK', 'y\nbuild-release: OK\nz', 'w\u009b2K \u202e'];
    const readable = (res, label) => {
      assert.notEqual(res.status, 0, label);
      assert.match(res.stderr, /^[\n\t -~]*$/, `${label}: only printable ASCII`);
      assert.doesNotMatch(res.stderr, /^build-release: (?!error: )/m, `${label}: no forged line`);
      assert.match(res.stderr, /\nbuild-release: error: [^\n]+\n$|^build-release: error: [^\n]+\n$/, `${label}: the refusal comes last`);
    };
    const links = createTaggedRepo(TAG, (dir) => {
      for (const name of [...forged, 'plain-link']) fs.symlinkSync('README.md', path.join(dir, 'docs', name));
    });
    const outDir = freshDir('names-out');
    const res = buildRelease(links.repo, outDir);
    readable(res, 'symbolic links');
    assert.match(res.stderr, /staged archive contains symbolic links:/);
    assert.ok(res.stderr.includes(' ./docs/plain-link'), 'an ordinary name is printed as it is');
    assert.ok(res.stderr.includes("$'./docs/x\\E[2K\\rbuild-release: OK'"), res.stderr);
    assert.deepEqual(snapshot(outDir), []);

    // The verifier's own findings can hold tracked names too.
    for (const name of forged) {
      const specs = createTaggedRepo(TAG, (dir) => {
        fs.mkdirSync(path.join(dir, 'specs', name));
        fs.writeFileSync(path.join(dir, 'specs', name, 'notes.md'), 'no spec here\n');
      });
      const refused = buildRelease(specs.repo, outDir);
      readable(refused, JSON.stringify(name));
      assert.match(refused.stderr, /^ {2}\| .*specs\//m, 'the findings are still shown');
      assert.match(refused.stderr, /failed scripts\/verify\.mjs\n$/);
      assert.deepEqual(snapshot(outDir), []);
    }

    const tag = spawnSync('bash', [path.join(ROOT, 'adapters/build-release.sh'), '--tag', forged[0], '--out-dir', outDir], { encoding: 'utf8', env: gitEnv() });
    readable(tag, 'tag argument');
  });

  test('build-release.sh refuses an empty value or a following option for a path option', () => {
    const { repo } = createTaggedRepo(TAG);
    const parent = freshDir('empty-path');
    const outDir = path.join(parent, 'new');
    const before = snapshot(repo);
    // The working directory is a repository with the same tag, so a fallback to it would build.
    const run = (args) => spawnSync('bash', [path.join(ROOT, 'adapters/build-release.sh'), '--tag', TAG, ...args], { cwd: repo, encoding: 'utf8', env: gitEnv() });
    for (const [option, other] of [['--source-repo', ['--out-dir', outDir]], ['--out-dir', ['--source-repo', repo]]]) {
      for (const args of [
        [...other, option, ''], [...other, `${option}=`], [...other, option], [option, ...other], [...other, option, '-h'],
        [...other, option, `--source-repo=${repo}`], [...other, `${option}=--repo`], [option, '', ...other, option, option === '--out-dir' ? outDir : repo],
      ]) {
        const res = run(args);
        const label = JSON.stringify(args);
        assert.notEqual(res.status, 0, label);
        assert.equal(res.stderr, `build-release: error: ${option} needs a directory\n`, label);
        assert.equal(res.stdout, '', label);
        assert.deepEqual([snapshot(parent), snapshot(repo)], [[], before], label);
      }
    }
    // A directory whose name looks like an option can still be named by a path, and "." still means here.
    const odd = path.join(parent, '--out');
    const res = spawnSync('bash', [path.join(ROOT, 'adapters/build-release.sh'), '--tag', TAG, '--source-repo', '.', '--out-dir', path.relative(fs.realpathSync(repo), odd)],
      { cwd: repo, encoding: 'utf8', env: gitEnv() });
    assert.equal(res.status, 0, res.stderr);
    assertPair(odd);
  });

  test('build-release.sh never stages through a name that already exists in the output directory', () => {
    const { repo } = createTaggedRepo(TAG);
    const outDir = freshDir('staging-out');
    const sample = path.join(freshDir('sample'), 'sample.txt');
    fs.writeFileSync(sample, 'unrelated\n', { mode: 0o600 });
    // Link every name built from the builder's process ID to the unrelated file.
    const res = buildRelease(repo, outDir, {
      PATH: toolShims({
        gzip: ASSETS.map((name) => `ln -s '${sample}' "${outDir}/.${name}.$PPID" 2>/dev/null || :`).join('\n'),
      }),
    });
    assert.equal(res.status, 0, res.out);
    assert.equal(fs.readFileSync(sample, 'utf8'), 'unrelated\n');
    assert.equal(fs.statSync(sample).mode & 0o777, 0o600);
    const planted = fs.readdirSync(outDir).filter((name) => fs.lstatSync(path.join(outDir, name)).isSymbolicLink());
    assert.ok(planted.length >= 2, 'the planted links existed and are still there');
    assertPair(outDir, planted);
  });

  test('build-release.sh removes only its own staging files when a copy fails', () => {
    const { repo } = createTaggedRepo(TAG);
    const outDir = freshDir('staging-fail-out');
    fs.mkdirSync(path.join(outDir, '.rcstack-release.other'));
    fs.writeFileSync(path.join(outDir, '.rcstack-release.other', 'keep'), 'mine\n');
    fs.writeFileSync(path.join(outDir, ASSETS[0]), 'prior archive\n');
    fs.writeFileSync(path.join(outDir, ASSETS[1]), 'prior installer\n');
    const before = snapshot(outDir);
    const res = buildRelease(repo, outDir, { PATH: toolShims({ cp: 'case "$*" in *install.sh*) exit 1 ;; esac' }) });
    assert.notEqual(res.status, 0);
    assert.deepEqual(snapshot(outDir), before);
    assert.equal(fs.readFileSync(path.join(outDir, ASSETS[0]), 'utf8'), 'prior archive\n');
  });


  test('build-release.sh pins the same digest whatever the temporary and output paths are called', () => {
    const { repo } = createTaggedRepo(TAG);
    const plain = freshDir('digest-plain');
    assert.equal(buildRelease(repo, plain).status, 0);
    // Digest tools mark a file name that holds a backslash. Node.js cannot run a module below
    // a directory with a backslash in its name, so only there a stand-in reports the staged tree as verified.
    const skipVerify = toolShims({ node: 'case "$1" in */scripts/verify.mjs) exit 0 ;; esac' });
    for (const name of ['back\\slash', ' two  -', 'star *']) {
      const tmp = path.join(freshDir('digest-tmp'), name);
      fs.mkdirSync(tmp);
      const outDir = path.join(freshDir('digest-out'), name);
      const res = buildRelease(repo, outDir, { TMPDIR: tmp, ...(name.includes('\\') ? { PATH: skipVerify } : {}) });
      assert.equal(res.status, 0, `${name}: ${res.stderr}`);
      assertPair(outDir);
      for (const asset of ASSETS) assert.equal(sha256File(path.join(outDir, asset)), sha256File(path.join(plain, asset)), name);
      assert.deepEqual(snapshot(tmp), [], name);
    }
    // A digest tool that fails, even after a plausible line, or that prints something else.
    for (const body of ['sha256sum "$@"; exit 1', 'exit 0', 'sha256sum "$@" | cut -c2-; exit', 'sha256sum "$@"; echo more; exit', 'echo "\\\\$(sha256sum "$@")"; exit']) {
      const outDir = freshDir('digest-broken');
      const res = buildRelease(repo, outDir, { PATH: toolShims({ sha256sum: body }) });
      assert.notEqual(res.status, 0, body);
      assert.match(res.stderr, /failed to compute SHA-256/, body);
      assert.deepEqual(snapshot(outDir), [], body);
    }
  });

  test('both release scripts read digests by content alone with every supported tool', () => {
    // Only the digest function and, for the installer, its check of the download run here: no installer starts.
    const slice = (name, from, to) => {
      const text = fs.readFileSync(path.join(ROOT, 'adapters', name), 'utf8');
      const start = text.indexOf(from);
      const end = text.indexOf(to, start);
      assert.ok(start >= 0 && end > start, `${name}: ${from}`);
      return text.slice(start, end + to.length);
    };
    const digest = (name) => slice(name, 'sha256_file() {', '\n}\n');
    const check = slice('release-install.sh', 'actual_sha256=', '\nfi\n');
    const prelude = 'set -euo pipefail\ndie() { printf "%s\\n" "$*" >&2; exit 1; }\nPATH=$2\n';
    const scripts = {
      builder: `${prelude}${digest('build-release.sh')}sha256_file "$1" | tr '[:upper:]' '[:lower:]'`,
      installer: `${prelude}${digest('release-install.sh')}archive_path=$1 ARCHIVE_SHA256=$3 ARCHIVE_NAME=x\n${check}echo "$actual_sha256"`,
    };
    const real = (tool) => spawnSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8', env: gitEnv() }).stdout.trim();
    const node = `#!/bin/sh\nexec '${process.execPath}' "$@"\n`;
    // Like sha256sum, shasum marks an escaped file name with a leading backslash.
    const shasum = `#!/bin/sh\n[ "$1 $2" = "-a 256" ] || exit 9\nshift 2\nexec '${real('sha256sum')}' "$@"\n`;
    const sum = (tail) => `#!/bin/sh\n'${real('sha256sum')}' "$@"${tail}\n`;
    const tools = {
      sha256sum: { sha256sum: sum('') },
      'upper case': { sha256sum: sum(" | tr a-f A-F") },
      shasum: { shasum },
      node: { node },
    };
    const broken = {
      'failed tool': { sha256sum: sum('; exit 1'), node },
      'no output': { sha256sum: '#!/bin/sh\n' },
      'short digest': { sha256sum: sum(' | cut -c2-').replace('cut', real('cut')) },
      'failed node': { node: '#!/bin/sh\nexit 1\n' },
    };
    const files = ['plain', 'back\\slash', ' two  spaces ', 'line\nbreak'].map((name) => {
      const file = path.join(freshDir('digest-file'), name);
      fs.writeFileSync(file, 'the same bytes\n');
      return file;
    });
    const good = sha256File(files[0]);
    const run = (script, file, bins) => {
      const dir = freshDir('digest-bin');
      fs.symlinkSync(real('tr'), path.join(dir, 'tr'));
      for (const [tool, text] of Object.entries(bins)) fs.writeFileSync(path.join(dir, tool), text, { mode: 0o755 });
      return spawnSync('bash', ['-c', script, 'bash', file, dir, good], { encoding: 'utf8', env: gitEnv(), cwd: path.dirname(file) });
    };
    for (const [label, script] of Object.entries(scripts)) {
      for (const [tool, bins] of Object.entries(tools)) {
        for (const file of files) {
          const res = run(script, file, bins);
          assert.equal(res.status, 0, `${label}, ${tool}, ${JSON.stringify(file)}: ${res.stderr}`);
          assert.equal(res.stdout, `${good}\n`, `${label}, ${tool}, ${JSON.stringify(file)}`);
        }
      }
      for (const [kind, bins] of Object.entries(broken)) {
        const res = run(script, files[0], bins);
        assert.notEqual(res.status, 0, `${label}: ${kind}`);
        assert.equal(res.stdout, '', `${label}: ${kind}`);
      }
    }
    const damaged = path.join(freshDir('digest-file'), 'back\\slash');
    fs.writeFileSync(damaged, 'other bytes\n');
    const res = run(scripts.installer, damaged, tools.sha256sum);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /SHA-256 mismatch .* Nothing was changed/);
    assert.match(run(scripts.installer, files[0], broken['failed tool']).stderr, /could not compute .* [Nn]othing was changed/);
  });

  test('build-release.sh refuses an asset name that is not a regular file', () => {
    const { repo } = createTaggedRepo(TAG);
    const target = freshDir('asset-target');
    fs.writeFileSync(path.join(target, 'file'), 'unrelated\n');
    const kinds = {
      directory: (p) => fs.mkdirSync(p),
      'link to a directory': (p) => fs.symlinkSync(target, p),
      'link into the source': (p) => fs.symlinkSync(path.join(repo, 'docs'), p),
      'link to a file': (p) => fs.symlinkSync(path.join(target, 'file'), p),
      'dangling link': (p) => fs.symlinkSync(path.join(target, 'missing'), p),
      pipe: (p) => assert.equal(spawnSync('mkfifo', [p], { env: gitEnv() }).status, 0),
    };
    for (const [index, name] of ASSETS.entries()) {
      for (const [kind, make] of Object.entries(kinds)) {
        const outDir = freshDir('asset-type-out');
        make(path.join(outDir, name));
        fs.writeFileSync(path.join(outDir, ASSETS[1 - index]), 'prior asset\n');
        const before = [snapshot(outDir), snapshot(target), snapshot(repo)];
        const res = buildRelease(repo, outDir);
        assert.notEqual(res.status, 0, `${name} as ${kind}`);
        assert.match(res.stderr, /exists and is not a regular file/, `${name} as ${kind}`);
        assert.deepEqual([snapshot(outDir), snapshot(target), snapshot(repo)], before, `${name} as ${kind}`);
      }
    }
  });

  test('build-release.sh refuses a directory that takes an asset name during the build, and replaces a prior pair', () => {
    const { repo } = createTaggedRepo(TAG);
    for (const name of ASSETS) {
      const late = freshDir('asset-late-out');
      const res = buildRelease(repo, late, { PATH: toolShims({ gzip: `mkdir -p "${late}/${name}"` }) });
      assert.notEqual(res.status, 0, name);
      assert.deepEqual(snapshot(late), [`${name}/`], name);
    }
    const outDir = freshDir('asset-replace-out');
    for (const name of ASSETS) fs.writeFileSync(path.join(outDir, name), 'prior asset\n', { mode: 0o600 });
    const res = buildRelease(repo, outDir);
    assert.equal(res.status, 0, res.out);
    assertPair(outDir);
  });


  test('build-release.sh refuses an output link that is redirected into the source during the build', () => {
    const { repo } = createTaggedRepo(TAG);
    const real = freshDir('alias-real');
    const alias = path.join(freshDir('alias'), 'out');
    fs.symlinkSync(real, alias);
    const before = snapshot(repo);
    const res = buildRelease(repo, alias, { PATH: toolShims({ gzip: `rm -f "${alias}"; ln -s "${repo}/assets" "${alias}"` }) });
    assert.deepEqual(snapshot(repo), before, 'nothing is written into the source');
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /--out-dir .* changed during the build/);
    assert.deepEqual(snapshot(real), []);
  });

  test('build-release.sh follows stable output paths and refuses any other change to them', () => {
    const { repo } = createTaggedRepo(TAG);
    const before = snapshot(repo);

    // Stable: an alias, a missing nested path, and a relative TMPDIR.
    const real = freshDir('stable-real');
    const alias = path.join(freshDir('stable'), 'out');
    fs.symlinkSync(real, alias);
    const viaAlias = buildRelease(repo, alias, { TMPDIR: path.relative(process.cwd(), freshDir('relative-tmp')) });
    assert.equal(viaAlias.status, 0, viaAlias.out);
    assertPair(real);
    const nested = path.join(freshDir('nested'), 'a b', 'c');
    const viaNested = buildRelease(repo, nested);
    assert.equal(viaNested.status, 0, viaNested.out);
    assertPair(nested);

    // Static overlap through an alias.
    const inside = path.join(freshDir('inside'), 'out');
    fs.symlinkSync(path.join(repo, 'docs'), inside);
    assert.match(buildRelease(repo, inside).stderr, /inside the source repository/);

    // A renamed parent, with and without another directory put in its place.
    for (const replacement of ['', 'mkdir -p "$P/out"']) {
      const parent = path.join(freshDir('renamed'), 'parent');
      fs.mkdirSync(path.join(parent, 'out'), { recursive: true });
      const res = buildRelease(repo, path.join(parent, 'out'), {
        PATH: toolShims({ gzip: `P="${parent}"; [ -e "$P.old" ] || { mv "$P" "$P.old"; ${replacement || ':'}; }` }),
      });
      assert.notEqual(res.status, 0, replacement);
      assert.match(res.stderr, /changed during the build/, replacement);
      assert.deepEqual(snapshot(path.dirname(parent)).filter((entry) => !entry.endsWith('/')), [], 'no asset in either directory');
    }

    // A missing path component that turns into a link to the source.
    const missing = path.join(freshDir('missing'), 'later');
    const res = buildRelease(repo, path.join(missing, 'out'), { PATH: toolShims({ gzip: `[ -L "${missing}" ] || ln -s "${repo}" "${missing}"` }) });
    assert.notEqual(res.status, 0);
    assert.deepEqual(snapshot(repo), before, 'nothing is written into the source');
  });

  test('build-release.sh creates nothing in the source when a missing output component becomes a link', () => {
    const { repo } = createTaggedRepo(TAG);
    const elsewhere = freshDir('swap-elsewhere');
    const before = snapshot(repo);
    // "planted" puts the link there just before the builder creates the component, "swapped" just after.
    for (const target of [repo, path.join(repo, 'docs'), elsewhere]) {
      for (const [when, body] of Object.entries({
        planted: `ln -s '${target}' ./a`,
        swapped: `mkdir ./a && rmdir ./a && ln -s '${target}' ./a; exit 0`,
      })) {
        const base = freshDir('swap-out');
        const res = buildRelease(repo, path.join(base, 'a/b/c'), { PATH: toolShims({ mkdir: `if [ "$1" = ./a ]; then ${body}; fi` }) });
        const label = `${when}: ${target}`;
        assert.deepEqual(snapshot(repo), before, `${label}: nothing is created in the source`);
        assert.deepEqual(snapshot(elsewhere), [], label);
        assert.deepEqual(snapshot(base), [`a -> ${target}`], `${label}: the link was planted, and no asset is published`);
        assert.notEqual(res.status, 0, label);
        assert.match(res.stderr, /--out-dir .* changed during the build; no asset was written/, label);
      }
    }
    const nested = path.join(freshDir('swap-control'), 'a/b/c');
    const res = buildRelease(repo, nested);
    assert.equal(res.status, 0, res.out);
    assertPair(nested);
  });

  test('build-release.sh refuses / through a link and an output path that cannot be a directory, before packaging', () => {
    const { repo } = createTaggedRepo(TAG);
    const base = freshDir('unusable');
    fs.symlinkSync('/', path.join(base, 'root'));
    fs.symlinkSync('root', path.join(base, 'root-again'));
    fs.symlinkSync(path.join(base, 'missing'), path.join(base, 'dangling'));
    fs.symlinkSync('loop', path.join(base, 'loop'));
    fs.writeFileSync(path.join(base, 'file'), 'unrelated\n');
    const cwd = freshDir('unusable-cwd');
    const before = [snapshot(base), snapshot(repo)];
    const cases = { root: null, 'root-again': null };
    for (const name of ['dangling', 'loop', 'file']) Object.assign(cases, { [name]: name, [`${name}/sub/dir`]: name });
    for (const [name, blocker] of Object.entries(cases)) {
      const packaged = path.join(freshDir('unusable-log'), 'packaged');
      const res = spawnSync('bash', [path.join(ROOT, 'adapters/build-release.sh'), '--tag', TAG, '--out-dir', path.join(base, name), '--source-repo', repo], {
        cwd,
        encoding: 'utf8',
        env: gitEnv({ PATH: toolShims({ gzip: `: >'${packaged}'` }) }),
      });
      assert.notEqual(res.status, 0, name);
      assert.equal(res.stderr, blocker
        ? `build-release: error: ${path.join(base, blocker)} exists and is not a directory; choose another --out-dir\n`
        : 'build-release: error: refusing to use / as --out-dir\n', name);
      assert.equal(fs.existsSync(packaged), false, `${name}: refused before packaging`);
      assert.deepEqual([snapshot(base), snapshot(repo)], before, name);
      assert.deepEqual(snapshot(cwd), [], name);
    }
  });


  /**
   * Shims that run `body` once, when the builder moves an asset (by mv or by node) to a final name that
   * matches `asset`. "$tool" is the mover; moves into the builder's own staging directory do not count.
   */
  function moveShims(asset, body) {
    const once = path.join(freshDir('once'), 'fired');
    const hook = (tool) => `tool=${tool}
for last in "$@"; do :; done
case "$tool $*" in mv\\ *|*renameSync*)
  case "$last" in
    *.rcstack-release*) ;;
    */${asset}) if [ ! -e '${once}' ]; then : >'${once}'; ${body}
      fi ;;
  esac ;;
esac`;
    return { PATH: toolShims({ mv: hook('mv'), node: hook('node') }), once };
  }

  function contents(dir) {
    return fs.readdirSync(dir).sort().map((name) => {
      const file = path.join(dir, name);
      const st = fs.lstatSync(file);
      return [name, st.mode, st.isFile() ? sha256File(file) : null];
    });
  }

  function twoReleases() {
    const first = createTaggedRepo(TAG).repo;
    const second = createTaggedRepo(TAG, (dir) => fs.appendFileSync(path.join(dir, 'README.md'), '\nsecond\n')).repo;
    return [first, second];
  }

  test('build-release.sh leaves one matching pair when another build publishes at the same time', () => {
    const [first, second] = twoReleases();
    const outDir = freshDir('overlap-out');
    const log = path.join(freshDir('overlap-log'), 'second.log');
    const builder = path.join(ROOT, 'adapters/build-release.sh');
    const { PATH, once } = moveShims(ASSETS[0], `"$tool" "$@" || exit 1
      bash '${builder}' --tag ${TAG} --out-dir '${outDir}' --source-repo '${second}' >'${log}' 2>&1; echo "second exit $?" >>'${log}'
      exit 0`);
    const res = buildRelease(first, outDir, { PATH });
    assert.equal(res.status, 0, res.out);
    assert.ok(fs.existsSync(once), 'the second build ran between the two moves');
    assertPair(outDir);
    assert.match(fs.readFileSync(log, 'utf8'), /another build is publishing[^]*second exit 1/);
  });

  test('build-release.sh restores the prior pair when the second move fails', () => {
    const [first, second] = twoReleases();
    const outDir = freshDir('second-move-out');
    assert.equal(buildRelease(first, outDir).status, 0);
    const before = contents(outDir);
    const { PATH, once } = moveShims('install.sh', 'exit 1');
    const res = buildRelease(second, outDir, { PATH });
    assert.ok(fs.existsSync(once), 'the second move was attempted');
    assert.notEqual(res.status, 0);
    assert.deepEqual(contents(outDir), before);

    const empty = freshDir('second-move-empty');
    assert.notEqual(buildRelease(second, empty, { PATH: moveShims('install.sh', 'exit 1').PATH }).status, 0);
    assert.deepEqual(snapshot(empty), [], 'no partial pair without a prior one');
  });

  test('build-release.sh restores the prior pair when interrupted or when the published bytes differ', () => {
    const [first, second] = twoReleases();
    const outDir = freshDir('interrupt-out');
    assert.equal(buildRelease(first, outDir).status, 0);
    const before = contents(outDir);
    for (const [signal, status] of [['INT', 130], ['TERM', 143], ['HUP', 129]]) {
      for (const asset of ASSETS) {
        const res = buildRelease(second, outDir, { PATH: moveShims(asset, `kill -${signal} "$PPID"`).PATH });
        assert.equal(res.status, status, `${signal} at ${asset}: ${res.out}`);
        assert.deepEqual(contents(outDir), before, `${signal} at ${asset}`);
      }
    }
    const altered = buildRelease(second, outDir, {
      PATH: moveShims('install.sh', `"$tool" "$@"; echo altered >>'${path.join(outDir, ASSETS[0])}'; exit 0`).PATH,
    });
    assert.notEqual(altered.status, 0);
    assert.match(altered.stderr, /published assets do not match/);
    assert.deepEqual(contents(outDir), before);
  });

  test('build-release.sh keeps the prior pair and blocks later builds when it cannot restore', () => {
    const [first, second] = twoReleases();
    const outDir = freshDir('stuck-out');
    assert.equal(buildRelease(first, outDir).status, 0);
    const digests = ASSETS.map((name) => sha256File(path.join(outDir, name)));
    // From the second move on, every rename fails, including those of the restore.
    const { PATH, once } = moveShims('install.sh', 'exit 1');
    const node = path.join(PATH.split(':')[0], 'node');
    const script = fs.readFileSync(node, 'utf8');
    fs.writeFileSync(node, script.replace('tool=node', `tool=node\ncase "$*" in *renameSync*) [ ! -e '${once}' ] || exit 1 ;; esac`));
    const res = buildRelease(second, outDir, { PATH });
    assert.notEqual(res.status, 0);
    const kept = /prior assets are in (.+\/prior)$/m.exec(res.stderr)?.[1];
    assert.ok(kept, res.stderr);
    assert.deepEqual(ASSETS.map((name) => sha256File(path.join(kept, name))), digests);
    assert.equal(fs.existsSync(path.join(outDir, 'install.sh')), false, 'no installer without its archive');
    const stuck = snapshot(outDir);
    const next = buildRelease(second, outDir);
    assert.notEqual(next.status, 0);
    assert.match(next.stderr, /another build is publishing/);
    assert.deepEqual(snapshot(outDir), stuck);
  });

  test('build-release.sh refuses a line break or control character in a supplied, derived or resolved path', () => {
    const { repo } = createTaggedRepo(TAG);
    const top = freshDir('expanded');
    const odd = path.join(top, 'line\nbreak');
    fs.mkdirSync(path.join(odd, 'out'), { recursive: true });
    fs.mkdirSync(path.join(top, 'trailing\n'));
    fs.mkdirSync(path.join(top, 'trailing'));
    fs.symlinkSync(path.join(top, 'trailing\n'), path.join(top, 'alias'));
    fs.symlinkSync(repo, path.join(top, 'source'));
    // What a truncated path would name.
    fs.mkdirSync(path.join(top, 'line'));
    for (const dir of [top, path.join(top, 'line'), path.join(top, 'trailing')]) {
      for (const name of ASSETS) fs.writeFileSync(path.join(dir, name), 'unrelated\n');
    }
    const state = () => [snapshot(top), ...[top, path.join(top, 'line'), path.join(top, 'trailing')].map(contents)];
    const before = state();
    const builder = path.join(ROOT, 'adapters/build-release.sh');
    const cases = {
      'relative output in a working directory with a line break': [odd, 'out', repo],
      'relative output that climbs out of it': [odd, '../trailing', repo],
      'relative source': [path.join(odd, 'out'), top + '/new', '../../source'],
      'supplied output': [top, `${odd}/out`, repo],
      'supplied output with a trailing line break': [top, `${top}/trailing\n`, repo],
      'supplied output with another control character': [top, `${top}/\u001b[2K\rnew`, repo],
      'supplied source': [top, `${top}/new`, `${odd}/out`],
      'output that resolves to a name ending in a line break': [top, `${top}/alias`, repo],
      'source that resolves to a name ending in a line break': [top, `${top}/new`, `${top}/alias`],
    };
    for (const [label, [cwd, out, source]] of Object.entries(cases)) {
      const res = spawnSync('bash', [builder, '--tag', TAG, '--out-dir', out, '--source-repo', source], { cwd, encoding: 'utf8', env: gitEnv() });
      assert.notEqual(res.status, 0, label);
      assert.match(res.stderr, /^build-release: error: paths must not contain a newline or other control character: [ -~]+\n$/, label);
      assert.equal(res.stdout, '', label);
      assert.deepEqual(state(), before, label);
    }
  });

  test('build-release.sh honours relative and absolute paths that contain spaces', () => {
    const { repo } = createTaggedRepo(TAG);
    const cwd = path.join(freshDir('spaces'), ' two  spaces ');
    fs.mkdirSync(cwd);
    fs.symlinkSync(repo, path.join(cwd, 'my source'));
    const odd = path.join(freshDir('unused-cwd'), 'line\nbreak');
    fs.mkdirSync(odd);
    const builder = path.join(ROOT, 'adapters/build-release.sh');
    for (const [from, out, source, dest] of [
      [cwd, './rel out/', 'my source', path.join(cwd, 'rel out')],
      // Absolute paths do not depend on the working directory, whatever it is called.
      [odd, path.join(cwd, 'abs out'), repo, path.join(cwd, 'abs out')],
    ]) {
      const res = spawnSync('bash', [builder, '--tag', TAG, '--out-dir', out, '--source-repo', source], { cwd: from, encoding: 'utf8', env: gitEnv() });
      assert.equal(res.status, 0, `${out}: ${res.stderr}`);
      assertPair(dest);
    }
  });

  test('build-release.sh reports a completed publication as success when its summary cannot be printed', () => {
    const { repo } = createTaggedRepo(TAG);
    const broken = createTaggedRepo(TAG, (dir) => fs.appendFileSync(path.join(dir, 'adapters/install.sh'), 'exit 1\n')).repo;
    const run = (source, outDir, redirect) => spawnSync('bash', ['-c', `set -o pipefail; bash "$@" ${redirect}`, 'bash',
      path.join(ROOT, 'adapters/build-release.sh'), '--tag', TAG, '--out-dir', outDir, '--source-repo', source], { encoding: 'utf8', env: gitEnv() });
    const redirects = ['>&-', '>&- 2>&-', '| :', ...(fs.existsSync('/dev/full') ? ['>/dev/full'] : [])];
    for (const redirect of redirects) {
      const outDir = freshDir('summary-out');
      const res = run(repo, outDir, redirect);
      assert.equal(res.status, 0, `${redirect}: ${res.stderr}`);
      assertPair(outDir);
      if (!redirect.includes('2>')) {
        assert.equal(res.stderr, `build-release: both assets are published in ${outDir}, but the summary could not be printed\n`, redirect);
      }
    }
    // The same closed output must not hide a build that failed, before or during publication.
    for (const redirect of ['>&-', '>&- 2>&-']) {
      const outDir = freshDir('summary-failed');
      assert.notEqual(run(broken, outDir, redirect).status, 0, redirect);
      fs.mkdirSync(path.join(outDir, '.rcstack-release.lock'));
      assert.notEqual(run(repo, outDir, redirect).status, 0, `${redirect} with the directory locked`);
      assert.deepEqual(snapshot(outDir), ['.rcstack-release.lock/'], redirect);
    }
    // The ordinary summary is unchanged.
    const outDir = freshDir('summary-control');
    const res = run(repo, outDir, '');
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, '');
    assert.deepEqual(res.stdout.split('\n').map((line) => line.trim().split(/ +/)[0]),
      ['build-release:', 'tag:', 'commit:', 'repo:', 'url:', 'sha256:', 'archive:', 'script:', '']);
  });

  test('build-release.sh never leaves an installer beside another archive when it is killed', () => {
    const [first, second] = twoReleases();
    for (const asset of ASSETS) {
      const outDir = freshDir('killed-out');
      assert.equal(buildRelease(first, outDir).status, 0);
      const digest = sha256File(path.join(outDir, ASSETS[0]));
      const { PATH, once } = moveShims(asset, 'kill -KILL "$PPID"');
      const res = buildRelease(second, outDir, { PATH, TMPDIR: freshDir('killed-tmp') });
      assert.ok(fs.existsSync(once), asset);
      assert.equal(res.status, null, 'the builder was killed');
      if (fs.existsSync(path.join(outDir, 'install.sh'))) {
        const pin = `ARCHIVE_SHA256="${sha256File(path.join(outDir, ASSETS[0]))}"`;
        assert.ok(fs.readFileSync(path.join(outDir, 'install.sh'), 'utf8').includes(pin), asset);
      }
      const stage = fs.readdirSync(outDir).find((name) => /^\.rcstack-release\.(?!lock$)/.test(name));
      assert.equal(sha256File(path.join(outDir, stage, 'prior', ASSETS[0])), digest, 'the prior archive can be recovered');
      assert.match(buildRelease(second, outDir).stderr, /or one was killed there/);
    }
  });

  // A smoke test without shims. The overlap test above is the one that pins the order of two publications.
  test('build-release.sh keeps pairs whole under truly parallel builds', () => {
    const [first, second] = twoReleases();
    const outDir = freshDir('parallel-out');
    const script = `for repo in "$2" "$3" "$2" "$3"; do bash "$0" --tag ${TAG} --out-dir "$1" --source-repo "$repo" & pids="$pids $!"; done
ok=0; for pid in $pids; do if wait "$pid"; then ok=$((ok + 1)); fi; done; [ "$ok" -ge 1 ]`;
    const res = spawnSync('bash', ['-c', script, path.join(ROOT, 'adapters/build-release.sh'), outDir, first, second], {
      encoding: 'utf8',
      env: gitEnv(),
    });
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    assertPair(outDir);
  });
});

describe('refusals', () => {
  test('refuses invalid --from-release and --release-commit combinations', () => {
    const home = freshHome();
    const sha = '0'.repeat(40);
    for (const [args, pattern] of [
      [['--from-release'], /--from-release requires --release-commit/],
      [['--release-commit', sha], /--release-commit requires --from-release/],
      [['--from-local', '--from-release', '--release-commit', sha], /cannot be combined/],
      [['--from-release', '--release-commit', 'not-a-sha'], /40-character lowercase hex SHA/],
    ]) {
      const res = install(home, args);
      assert.notEqual(res.status, 0, args.join(' '));
      assert.match(res.stderr, pattern, args.join(' '));
      assert.deepEqual(snapshot(home), []);
    }
  });

  test('refuses to overwrite a non-symlink directory, before changing anything', () => {
    const home = freshHome();
    const real = path.join(home, '.claude', 'skills', 'rc-router');
    fs.mkdirSync(real, { recursive: true });
    fs.writeFileSync(path.join(real, 'SKILL.md'), 'hand-written\n');
    const before = snapshot(home);
    const res = install(home);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /COLLISION: .*\.claude\/skills\/rc-router exists and is not a symbolic link/);
    assert.match(res.stderr, /refusing to overwrite 1 conflicting destination\(s\).*Nothing was changed/);
    assert.deepEqual(snapshot(home), before, 'no dist, no profiles, no links were created');
    assert.equal(fs.readFileSync(path.join(real, 'SKILL.md'), 'utf8'), 'hand-written\n');
  });

  test('refuses to overwrite a regular file, and reports every collision', () => {
    const home = freshHome();
    fs.mkdirSync(path.join(home, '.agents', 'skills'), { recursive: true });
    fs.writeFileSync(path.join(home, '.agents', 'skills', 'rc-setup'), 'a file\n');
    fs.writeFileSync(path.join(home, '.gemini'), 'not a directory\n');
    const before = snapshot(home);
    const res = install(home);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /COLLISION: .*\.agents\/skills\/rc-setup/);
    assert.match(res.stderr, /COLLISION: .*\.gemini exists and is not a directory/);
    assert.deepEqual(snapshot(home), before);
  });

  test('refuses a dist that is a symlink or a non-directory', () => {
    const home = freshHome();
    fs.mkdirSync(path.join(home, '.rcstack', 'elsewhere'), { recursive: true });
    fs.symlinkSync(path.join(home, '.rcstack', 'elsewhere'), path.join(home, '.rcstack', 'dist'));
    const before = snapshot(home);
    const res = install(home);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /dist is a symbolic link; refusing to replace it/);
    assert.deepEqual(snapshot(home), before);
  });

  test('refuses a dist directory that rcstack did not create, in dry-run and for real', () => {
    for (const [label, make] of [
      ['a web project build', (dist) => {
        fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
        fs.writeFileSync(path.join(dist, 'index.html'), 'mine\n');
      }],
      ['a single hidden file', (dist) => {
        fs.mkdirSync(dist, { recursive: true });
        fs.writeFileSync(path.join(dist, '.keep'), '');
      }],
      ['a marker that is only a symbolic link', (dist) => {
        fs.mkdirSync(path.join(dist, 'skills', 'rc-router'), { recursive: true });
        fs.symlinkSync(path.join(ROOT, 'skills/rc-router/SKILL.md'), path.join(dist, 'skills/rc-router/SKILL.md'));
      }],
      ['a skills directory that is a link to real skills', (dist) => {
        fs.mkdirSync(dist, { recursive: true });
        fs.writeFileSync(path.join(dist, 'index.html'), 'mine\n');
        fs.symlinkSync(path.join(ROOT, 'skills'), path.join(dist, 'skills'));
      }],
      ['a rc-router directory that is a link to the real skill', (dist) => {
        fs.mkdirSync(path.join(dist, 'skills'), { recursive: true });
        fs.writeFileSync(path.join(dist, 'index.html'), 'mine\n');
        fs.symlinkSync(path.join(ROOT, 'skills/rc-router'), path.join(dist, 'skills/rc-router'));
      }],
    ]) {
      const home = freshHome();
      const project = freshDir('project');
      make(path.join(project, 'dist'));
      const before = snapshot(project);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, ['--rcstack-home', project, ...args]);
        assert.equal(res.status, 1, `${label} ${args.join(' ')}\n${res.out}`);
        assert.match(res.stderr, /COLLISION: .*\/dist exists but is not an rcstack distribution .*move it aside or choose another --rcstack-home/, label);
        assert.deepEqual(snapshot(project), before, `${label}: nothing changed`);
        assert.deepEqual(snapshot(home), [], label);
      }
    }
  });

  test('refuses a dist directory it cannot list, in dry-run and for real', (t) => {
    // Root lists every directory whatever its mode, so the state cannot be built.
    if (process.getuid?.() === 0) return t.skip('running as root: every directory can be listed');
    for (const mode of [0o000, 0o111]) {
      for (const content of [true, false]) {
        const home = freshHome();
        const dist = path.join(home, 'project/dist');
        fs.mkdirSync(dist, { recursive: true });
        if (content) fs.writeFileSync(path.join(dist, 'index.html'), 'mine\n');
        const before = snapshot(home);
        for (const args of [['--dry-run'], []]) {
          const label = `mode ${mode.toString(8)} ${content ? 'with content' : 'empty'} ${args.join(' ')}`;
          let res;
          fs.chmodSync(dist, mode);
          try {
            res = install(home, ['--rcstack-home', path.dirname(dist), ...args]);
          } finally {
            fs.chmodSync(dist, 0o755);
          }
          assert.equal(res.status, 1, `${label}\n${res.out}`);
          assert.match(res.stderr, /COLLISION: .*\/dist cannot be listed, so it cannot be told from someone else's directory/, label);
          assert.deepEqual(snapshot(home), before, `${label}: nothing changed`);
        }
      }
    }
  });

  test('still replaces an empty dist, and an rcstack dist whose metadata was never written', () => {
    const home = freshHome();
    const rc = path.join(home, '.rcstack');
    fs.mkdirSync(path.join(rc, 'dist'), { recursive: true });
    const first = install(home);
    assert.equal(first.status, 0, first.out);
    // The state a crash between the swap and the metadata write leaves: a re-run must repair it.
    fs.rmSync(path.join(rc, 'install-meta.json'));
    const preview = install(home, ['--dry-run']);
    assert.equal(preview.status, 0, preview.out);
    const repaired = install(home);
    assert.equal(repaired.status, 0, repaired.out);
    assert.ok(fs.existsSync(path.join(rc, 'install-meta.json')));
    assertLinks(home);
  });

  test('refuses a foreign dist that appears while the new one is being staged', () => {
    const home = freshHome();
    const dist = path.join(home, '.rcstack', 'dist');
    const res = install(home, [], { env: shimDuringStaging(`mkdir -p '${dist}'; echo mine >'${dist}/index.html'`) });
    assert.equal(res.status, 1, res.out);
    assert.match(res.stderr, /error: .*\/dist exists but is not an rcstack distribution/);
    assert.deepEqual(snapshot(path.join(home, '.rcstack')), ['dist/', 'dist/index.html [5]'], 'no staging directory, lock or metadata is left');
  });

  test('refuses to replace a dist that holds the source, the home or aliased data, in dry-run and for real', () => {
    for (const kind of ['source', 'home', 'profiles', 'runtime', 'runtime/state', '.claude/skills']) {
      const outer = freshDir('outer');
      const rc = path.join(outer, 'rc');
      const holder = path.join(rc, 'dist', 'held');
      fs.mkdirSync(path.join(rc, 'dist/skills/rc-router'), { recursive: true });
      fs.writeFileSync(path.join(rc, 'dist/skills/rc-router/SKILL.md'), 'an rcstack dist\n');
      fs.mkdirSync(holder);
      fs.writeFileSync(path.join(holder, 'precious'), 'keep\n');
      let home = path.join(outer, 'home');
      let script;
      if (kind === 'home') home = holder;
      else fs.mkdirSync(home);
      if (kind === 'source') {
        fs.rmSync(path.join(holder, 'precious'));
        copyTree(ROOT, holder);
        script = path.join(holder, 'adapters/install.sh');
      } else if (kind !== 'home') {
        const alias = path.join(kind.startsWith('.') ? home : rc, kind);
        fs.mkdirSync(path.dirname(alias), { recursive: true });
        fs.symlinkSync(holder, alias);
      }
      const before = snapshot(outer);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, ['--rcstack-home', rc, ...args], { script });
        assert.equal(res.status, 1, `${kind} ${args.join(' ')}\n${res.out}`);
        assert.match(res.stderr, /COLLISION: .* is inside .*\/dist, which the install replaces/, kind);
        assert.match(res.stderr, /refusing to overwrite 1 conflicting destination/, `${kind}: reported once`);
        assert.deepEqual(snapshot(outer), before, `${kind}: nothing changed`);
      }
    }
  });

  test('accepts names that only resemble dist, and an rcstack home reached through an alias', () => {
    const outer = freshDir('outer');
    const home = path.join(outer, 'home');
    fs.mkdirSync(path.join(outer, 'real-rc/dist-data/profiles'), { recursive: true });
    fs.mkdirSync(home);
    fs.symlinkSync(path.join(outer, 'real-rc'), path.join(outer, 'rc'));
    fs.symlinkSync(path.join(outer, 'real-rc/dist-data/profiles'), path.join(outer, 'real-rc/profiles'));
    for (let run = 0; run < 2; run += 1) {
      const res = install(home, ['--rcstack-home', path.join(outer, 'rc')]);
      assert.equal(res.status, 0, res.out);
      assertLinks(home, path.join(outer, 'rc'));
      assert.deepEqual(fs.readdirSync(path.join(outer, 'real-rc/dist-data/profiles')), [MAIN_PROFILE]);
    }
  });

  test('refuses the swap when profiles become an alias into dist while staging', () => {
    const home = freshHome();
    const rc = path.join(home, '.rcstack');
    assert.equal(install(home).status, 0);
    const before = snapshot(path.join(rc, 'dist'));
    const res = install(home, [], { env: shimDuringStaging(`mv '${rc}/profiles' '${rc}/mine'; ln -s '${rc}/dist/defaults/profiles' '${rc}/profiles'`) });
    assert.equal(res.status, 1, res.out);
    assert.match(res.stderr, /error: .*\/profiles is inside .*\/dist, which the install replaces/);
    assert.deepEqual(snapshot(path.join(rc, 'dist')), before);
    assert.deepEqual(fs.readdirSync(rc).sort(), ['dist', 'install-meta.json', 'mine', 'profiles', 'runtime'], 'no staging directory or lock is left');
  });

  test('refuses a destination it cannot resolve instead of treating it as safe', (t) => {
    if (process.getuid?.() === 0) return t.skip('root enters every directory');
    const home = freshHome();
    const closed = path.join(home, '.claude');
    fs.mkdirSync(closed);
    fs.chmodSync(closed, 0o000);
    try {
      const res = install(home, ['--dry-run']);
      assert.equal(res.status, 1, res.out);
      assert.match(res.stderr, /COLLISION: cannot resolve .*\.claude/);
    } finally {
      fs.chmodSync(closed, 0o755);
    }
  });

  test('treats a dangling symlink in a parent path as a collision, in dry-run and for real', () => {
    for (const [label, make] of [
      ['a dangling harness skills directory', (home) => {
        fs.mkdirSync(path.join(home, '.claude'));
        fs.symlinkSync(path.join(home, 'does-not-exist'), path.join(home, '.claude', 'skills'));
      }],
      ['a dangling harness directory', (home) => fs.symlinkSync(path.join(home, 'does-not-exist'), path.join(home, '.cursor'))],
      ['a dangling rcstack home', (home) => fs.symlinkSync(path.join(home, 'does-not-exist'), path.join(home, '.rcstack'))],
      ['a dangling profiles directory', (home) => {
        fs.mkdirSync(path.join(home, '.rcstack'));
        fs.symlinkSync(path.join(home, 'does-not-exist'), path.join(home, '.rcstack', 'profiles'));
      }],
      ['a file where runtime/state belongs', (home) => {
        fs.mkdirSync(path.join(home, '.rcstack', 'runtime'), { recursive: true });
        fs.writeFileSync(path.join(home, '.rcstack', 'runtime', 'state'), 'x\n');
      }],
    ]) {
      const home = freshHome();
      make(home);
      const before = snapshot(home);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, args);
        assert.equal(res.status, 1, `${label} ${args.join(' ')}\n${res.out}`);
        assert.match(res.stderr, /COLLISION: .* exists and is not a directory/, label);
        assert.deepEqual(snapshot(home), before, `${label}: nothing changed`);
      }
    }
  });

  test('refuses an rcstack home whose path runs through a planned link or a non-directory', () => {
    const conflict = /COLLISION: .* must be a directory, but the install also places a link there/;
    const blocked = /COLLISION: .* exists and is not a directory, so .* cannot be created/;
    const staleLink = (home) => {
      fs.mkdirSync(path.join(home, 'old-skill'));
      fs.mkdirSync(path.join(home, '.cursor/skills'), { recursive: true });
      fs.symlinkSync(path.join(home, 'old-skill'), path.join(home, '.cursor/skills/rc-init'));
    };
    for (const [rel, pattern, make] of [
      ['.local/bin/rcstack', conflict],
      ['.local/bin/rcstack/data', conflict],
      ['.cursor/skills/rc-init', conflict],
      ['.cursor/skills/rc-init/a/b', conflict],
      // The link already exists and will be repointed, so a home reached through it would move.
      ['.cursor/skills/rc-init/data', conflict, staleLink],
      // The same place spelled through an alias.
      ['alias/rc-init/data', conflict, (home) => {
        fs.mkdirSync(path.join(home, '.claude/skills'), { recursive: true });
        fs.symlinkSync(path.join(home, '.claude/skills'), path.join(home, 'alias'));
      }],
      ['parent/inside', blocked, (home) => fs.writeFileSync(path.join(home, 'parent'), 'keep\n')],
      ['parent/a/b', blocked, (home) => fs.symlinkSync(path.join(home, 'missing'), path.join(home, 'parent'))],
    ]) {
      const home = freshHome();
      make?.(home);
      const before = snapshot(home);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, ['--rcstack-home', path.join(home, rel), ...args]);
        assert.equal(res.status, 1, `${rel} ${args.join(' ')}\n${res.out}`);
        assert.match(res.stderr, pattern, rel);
        assert.deepEqual(snapshot(home), before, `${rel}: nothing changed`);
      }
    }
  });

  test('refuses a destination that passes through a planned link on the way, before anything is swapped', () => {
    const skill = '.claude/skills/rc-init';
    for (const [label, links, rcHome] of [
      ['an rcstack home through a hop to a skill link', { hop: skill }, 'hop/data'],
      ['.local through a skill link', { '.local': skill }],
      ['profiles through a skill link', { '.rcstack/profiles': skill }],
      ['a relative and an absolute hop', { '.local': 'one/../one', one: skill }],
      ['a hop into a directory below a skill link', { '.cursor': `${skill}/inner` }],
      ['a skill link that already exists only as a hop to another', { hop: '.agents/skills/rc-retro', '.agents/skills/rc-retro': skill }, 'hop/data'],
    ]) {
      const home = freshHome();
      fs.mkdirSync(path.join(home, 'old-skill/inner'), { recursive: true });
      fs.mkdirSync(path.join(home, path.dirname(skill)), { recursive: true });
      fs.symlinkSync(path.join(home, 'old-skill'), path.join(home, skill));
      for (const [at, target] of Object.entries(links)) {
        fs.mkdirSync(path.dirname(path.join(home, at)), { recursive: true });
        fs.symlinkSync(target.includes('..') ? target : path.join(home, target), path.join(home, at));
      }
      const before = snapshot(home);
      const extra = rcHome ? ['--rcstack-home', path.join(home, rcHome)] : [];
      for (const args of [['--dry-run'], []]) {
        const res = install(home, [...extra, ...args]);
        assert.equal(res.status, 1, `${label} ${args.join(' ')}\n${res.out}`);
        assert.match(res.stderr, /COLLISION: .* must be a directory, but the install also places a link there/, label);
        assert.deepEqual(snapshot(home), before, `${label}: nothing changed`);
      }
    }
  });

  test('installs through chains of aliases that never touch a planned link', () => {
    const home = freshHome();
    fs.mkdirSync(path.join(home, 'store/bin'), { recursive: true });
    fs.mkdirSync(path.join(home, 'store/rc'));
    // Another skill in the same directory as the planned links, and a relative hop with "..".
    fs.mkdirSync(path.join(home, '.claude/skills'), { recursive: true });
    fs.symlinkSync('../../store', path.join(home, '.claude/skills/my-skill'));
    fs.symlinkSync('.claude/skills/my-skill', path.join(home, '.local'));
    fs.symlinkSync('.local/rc/', path.join(home, 'hop'));
    for (let run = 0; run < 2; run += 1) {
      const res = install(home, ['--rcstack-home', path.join(home, 'hop')]);
      assert.equal(res.status, 0, res.out);
      for (const harness of HARNESSES) assert.ok(fs.existsSync(path.join(home, harness, 'skills/rc-init/SKILL.md')), harness);
      assert.ok(fs.existsSync(path.join(home, 'store/bin/rcstack')));
    }
  });

  test('accepts an rcstack home beside the planned links and below parents that do not exist yet', () => {
    for (const rel of ['.local/share/rcstack', '.local/bin/rcstack-data', '.cursor/skills/rc-init-data/x', '.claude', 'a/b/c']) {
      const home = freshHome();
      const rc = path.join(home, rel);
      const preview = install(home, ['--rcstack-home', rc, '--dry-run']);
      assert.equal(preview.status, 0, `${rel}\n${preview.out}`);
      assert.match(preview.stdout, /dry run complete: 25 link\(s\) planned, 0 collisions/);
      assert.deepEqual(snapshot(home), [], rel);
      const res = install(home, ['--rcstack-home', rc]);
      assert.equal(res.status, 0, `${rel}\n${res.out}`);
      assert.equal(fs.readlinkSync(path.join(home, '.local/bin/rcstack')), path.join(rc, 'dist/bin/rcstack'));
      assert.ok(fs.existsSync(path.join(home, '.cursor/skills/rc-init/SKILL.md')), rel);
      assert.equal(install(home, ['--rcstack-home', rc]).status, 0, `${rel}: re-running stays clean`);
    }
  });

  test('refuses a runtime/.git that is a symlink or a file, and never initializes through it', () => {
    const dangling = freshHome();
    fs.mkdirSync(path.join(dangling, '.rcstack', 'runtime'), { recursive: true });
    const outside = path.join(dangling, 'outside-target');
    fs.symlinkSync(outside, path.join(dangling, '.rcstack', 'runtime', '.git'));
    const asFile = freshHome();
    fs.mkdirSync(path.join(asFile, '.rcstack', 'runtime'), { recursive: true });
    fs.writeFileSync(path.join(asFile, '.rcstack', 'runtime', '.git'), 'not a gitdir\n');
    for (const home of [dangling, asFile]) {
      const before = snapshot(home);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, args);
        assert.equal(res.status, 1, res.out);
        assert.match(res.stderr, /COLLISION: .*runtime\/\.git exists and is not a directory/);
        assert.deepEqual(snapshot(home), before);
      }
    }
    assert.equal(fs.existsSync(outside), false, 'no repository was created where the symlink points');
  });

  test('refuses a CLI link that only starts with the dist path, in dry-run and for real', () => {
    const home = freshHome();
    const dist = path.join(home, '.rcstack', 'dist');
    const cliLink = path.join(home, '.local/bin/rcstack');
    const other = path.join(home, 'other-tool');
    fs.mkdirSync(path.join(dist, 'skills/rc-router'), { recursive: true });
    fs.writeFileSync(path.join(dist, 'skills/rc-router/SKILL.md'), 'an rcstack dist\n');
    fs.symlinkSync(home, path.join(dist, 'escape'));
    fs.symlinkSync(other, path.join(dist, 'leaf'));
    fs.mkdirSync(path.dirname(cliLink), { recursive: true });
    fs.writeFileSync(other, 'keep\n');
    for (const target of [
      `${dist}/../../other-tool`,
      `${dist}/bin/../../../other-tool`,
      `${dist}/..`,
      `${dist}/escape/other-tool`,
      `${dist}/escape/`,
      `${dist}/leaf`,
      `${dist}-other/bin/rcstack`,
      '../../.rcstack/dist/bin/rcstack',
    ]) {
      fs.rmSync(cliLink, { force: true });
      fs.symlinkSync(target, cliLink);
      const before = snapshot(home);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, args);
        assert.equal(res.status, 1, `${target} ${args.join(' ')}\n${res.out}`);
        assert.match(res.stderr, /COLLISION: .*\.local\/bin\/rcstack is a symbolic link to an unrelated target/, target);
        assert.deepEqual(snapshot(home), before, `${target}: the link and its target are kept`);
      }
    }
  });

  test('refuses a CLI link whose path below dist runs through any link, even one that cannot be followed', () => {
    for (const [label, name, target] of [
      ['a dangling link', 'escape', '/outside/missing-dir'],
      ['a link loop', 'escape', 'escape'],
      ['a loop of two', 'escape', 'back'],
      ['a directory link whose name ends in a newline', 'escape\n', null],
      ['a link deeper down', 'bin/escape', '/outside/missing-dir'],
    ]) {
      const home = freshHome();
      const dist = path.join(home, '.rcstack', 'dist');
      const cliLink = path.join(home, '.local/bin/rcstack');
      const other = path.join(home, 'other');
      fs.mkdirSync(path.join(dist, 'skills/rc-router'), { recursive: true });
      fs.writeFileSync(path.join(dist, 'skills/rc-router/SKILL.md'), 'an rcstack dist\n');
      fs.mkdirSync(path.join(dist, 'bin'));
      fs.mkdirSync(other);
      fs.writeFileSync(path.join(other, 'other-tool'), 'keep\n');
      fs.symlinkSync(target ?? other, path.join(dist, name));
      if (target === 'back') fs.symlinkSync('escape', path.join(dist, 'back'));
      fs.mkdirSync(path.dirname(cliLink), { recursive: true });
      for (const tail of ['other-tool', 'deeper/other-tool']) {
        fs.rmSync(cliLink, { force: true });
        fs.symlinkSync(`${dist}/${name}/${tail}`, cliLink);
        const before = snapshot(home);
        for (const args of [['--dry-run'], []]) {
          const res = install(home, args);
          assert.equal(res.status, 1, `${label}: ${tail} ${args.join(' ')}\n${res.out}`);
          assert.match(res.stderr, /COLLISION: .*\.local\/bin\/rcstack is a symbolic link to an unrelated target/, label);
          assert.deepEqual(snapshot(home), before, `${label}: the link and its target are kept`);
        }
      }
    }
  });

  test('keeps an exact CLI link and repoints one to another path inside dist', () => {
    const home = freshHome();
    const cliLink = path.join(home, '.local/bin/rcstack');
    const cliTarget = path.join(home, '.rcstack/dist/bin/rcstack');
    fs.mkdirSync(path.dirname(cliLink), { recursive: true });
    // Both start out dangling: dist does not exist before the first install.
    fs.symlinkSync(path.join(home, '.rcstack/dist/old/rcstack'), cliLink);
    const first = install(home);
    assert.equal(first.status, 0, first.out);
    assert.match(first.stdout, /-> repoint .*\.local\/bin\/rcstack -> /);
    assert.equal(fs.readlinkSync(cliLink), cliTarget);
    const inode = fs.lstatSync(cliLink).ino;
    const second = install(home);
    assert.equal(second.status, 0, second.out);
    assert.match(second.stdout, /-> keep .*\.local\/bin\/rcstack -> /);
    assert.equal(fs.lstatSync(cliLink).ino, inode, 'an exact link is not rewritten');
  });

  test('refuses a CLI link that differs from the exact target only by trailing newlines', () => {
    for (const tail of ['\n', '\n\n']) {
      const home = freshHome();
      const cliLink = path.join(home, '.local/bin/rcstack');
      fs.mkdirSync(path.dirname(cliLink), { recursive: true });
      fs.symlinkSync(`${path.join(home, '.rcstack/dist/bin/rcstack')}${tail}`, cliLink);
      const before = snapshot(home);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, args);
        assert.equal(res.status, 1, res.out);
        assert.match(res.stderr, /COLLISION: .*\.local\/bin\/rcstack is a symbolic link to an unrelated target/);
        assert.deepEqual(snapshot(home), before);
      }
    }
    // The same link planted after preflight is refused by the second check.
    const home = freshHome();
    const cliLink = path.join(home, '.local/bin/rcstack');
    const target = `${path.join(home, '.rcstack/dist/bin/rcstack')}\n`;
    const res = install(home, [], { env: shimDuringStaging(`mkdir -p '${path.dirname(cliLink)}'; ln -s '${target}' '${cliLink}'`, 'date') });
    assert.equal(res.status, 1, res.out);
    assert.match(res.stderr, /error: refusing to repoint/);
    assert.equal(fs.readlinkSync(cliLink), target);
  });

  test('prints an existing link target escaped, so it cannot forge an output line', () => {
    const forged = 'install: OK: forged\n\u001b[2K\rinstall: dry run complete: forged \u009b31m\u202e';
    const clean = (res, label) => {
      assert.doesNotMatch(res.out, /[\u0000-\u0009\u000b-\u001f\u007f-\u{10ffff}]/u, `${label}: no control or non-ASCII character`);
      assert.doesNotMatch(res.out, /^install: (OK|dry run complete): forged/m, label);
      assert.ok(res.out.includes("$'"), `${label}: the target is shown escaped`);
    };
    const skill = '.claude/skills/rc-router';
    const cli = '.local/bin/rcstack';
    const link = (home, rel, target) => {
      fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
      fs.symlinkSync(target, path.join(home, rel));
    };

    const stale = freshHome();
    link(stale, skill, `/x)\n${forged}`);
    link(stale, '.claude/skills/rc-init', '/ordinary/rc-init');
    for (const args of [['--dry-run'], []]) {
      const res = install(stale, args);
      assert.equal(res.status, 0, res.out);
      clean(res, 'skill link');
      assert.equal(res.stdout.match(/^install: (OK|dry run complete)/gm).length, 1);
      assert.match(res.stdout, /rc-init \(was -> \/ordinary\/rc-init\)$/m, 'an ordinary target reads as before');
    }
    assertLinks(stale);

    // The repointed CLI link: a target inside dist that is allowed, but not plain ASCII.
    const odd = freshHome();
    link(odd, cli, path.join(odd, '.rcstack/dist/old\u001b[2K\u202e/rcstack'));
    const repointed = install(odd, ['--dry-run']);
    assert.equal(repointed.status, 0, repointed.out);
    assert.match(repointed.stdout, /would repoint .*\.local\/bin\/rcstack -> /);
    clean(repointed, 'CLI link inside dist');

    const foreign = freshHome();
    link(foreign, cli, `/elsewhere\n${forged}`);
    const before = snapshot(foreign);
    for (const args of [['--dry-run'], []]) {
      const res = install(foreign, args);
      assert.equal(res.status, 1, res.out);
      clean(res, 'foreign CLI link');
      assert.deepEqual(snapshot(foreign), before);
    }

    const changed = freshHome();
    const at = path.join(changed, cli);
    const late = install(changed, [], { env: shimDuringStaging(`mkdir -p '${path.dirname(at)}'; ln -s $'/late\\ninstall: OK: forged\\033[2K' '${at}'`, 'date') });
    assert.equal(late.status, 1, late.out);
    assert.match(late.stderr, /error: refusing to repoint/);
    clean(late, 'CLI link planted during the install');
    assert.equal(fs.readlinkSync(at), '/late\ninstall: OK: forged\u001b[2K');
  });

  test('prints names from the source and the profiles directory escaped, so they cannot forge an output line', () => {
    const forged = 'x\ninstall: OK: forged\n\u001b[2K\rinstall: dry run complete: forged \u009b31m\u202e';
    const clean = (res, label) => {
      assert.doesNotMatch(res.out, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/u, `${label}: no control character\n${res.out}`);
      assert.doesNotMatch(res.out, /^install: (OK|dry run complete): forged/m, label);
      assert.ok(res.out.includes('forged'), `${label}: the name is shown`);
    };

    const home = freshHome();
    const profiles = path.join(home, '.rcstack/profiles');
    fs.mkdirSync(profiles, { recursive: true });
    fs.writeFileSync(path.join(profiles, forged), 'custom\n');
    fs.writeFileSync(path.join(profiles, 'ordinary.yaml'), 'custom\n');
    for (const args of [['--dry-run'], []]) {
      const res = install(home, ['--sync-shipped-profiles', ...args]);
      assert.equal(res.status, 0, res.out);
      clean(res, 'custom profile');
      assert.equal(res.stdout.match(/^install: (OK|dry run complete)/gm).length, 1);
      assert.ok(res.stdout.includes(` keep ${profiles}/ordinary.yaml (custom profile preserved)\n`), 'an ordinary name reads as before');
      assert.ok(res.stdout.includes(` keep ${profiles}/$'x\\ninstall`), 'the escaped name stays on its own line');
    }
    assert.equal(fs.readFileSync(path.join(profiles, forged), 'utf8'), 'custom\n');

    for (const [label, pattern, plant] of [
      ['stray skills entry', /unexpected entry in skills\/: \$'x\\ninstall/, (source) => fs.mkdirSync(path.join(source, 'skills', forged))],
      ['source symlink', /refusing to stage them: /, (source) => fs.symlinkSync('x', path.join(source, 'rules', forged))],
      ['a name in the verifier output', /does not pass scripts\/verify\.mjs/, (source) => fs.writeFileSync(path.join(source, 'contracts', forged), 'x\n')],
    ]) {
      const source = copySource();
      plant(source);
      const empty = freshHome();
      const res = install(empty, ['--dry-run'], { script: path.join(source, 'adapters/install.sh') });
      assert.equal(res.status, 1, `${label}\n${res.out}`);
      assert.match(res.stderr, pattern, label);
      clean(res, label);
      assert.deepEqual(snapshot(empty), []);
    }

    // A trailing newline is part of the name: this is not the shipped skill.
    const lookalike = copySource();
    fs.mkdirSync(path.join(lookalike, 'skills/rc-router\n'));
    assert.match(install(freshHome(), ['--dry-run'], { script: path.join(lookalike, 'adapters/install.sh') }).stderr,
      /unexpected entry in skills\/: \$'rc-router\\n'/);

    const plain = copySource();
    for (const name of ['one', 'two']) fs.symlinkSync('x', path.join(plain, 'rules', name));
    assert.match(install(freshHome(), ['--dry-run'], { script: path.join(plain, 'adapters/install.sh') }).stderr,
      /refusing to stage them: rules\/(one rules\/two|two rules\/one)\s*$/, 'ordinary names read as before');

    // The source directory itself, in the plan, in the git warning and in a refusal.
    const odd = path.join(freshDir('odd'), forged);
    fs.renameSync(copySource(), odd);
    fs.writeFileSync(path.join(odd, '.git'), 'gitdir: /missing/worktree\n');
    const script = path.join(odd, 'adapters/install.sh');
    const planned = install(freshHome(), ['--dry-run'], { script });
    assert.equal(planned.status, 0, planned.out);
    assert.match(planned.stderr, /^install: warning: git status failed in \$'/);
    clean(planned, 'source directory');
    const inside = freshHome();
    fs.symlinkSync(path.join(odd, 'docs'), path.join(inside, '.claude'));
    const refused = install(inside, ['--dry-run'], { script });
    assert.equal(refused.status, 1, refused.out);
    assert.match(refused.stderr, /leads into the source checkout/);
    clean(refused, 'source directory in a refusal');
  });

  test('shows an ordinary source path as it is and a hostile one escaped, in the C and in a UTF-8 locale', () => {
    const base = freshDir('shown');
    const at = path.join(base, 'source');
    fs.renameSync(copySource(), at);
    const locales = spawnSync('locale', ['-a'], { encoding: 'utf8', env: gitEnv() }).stdout ?? '';
    const utf8 = locales.split('\n').find((name) => /^(en_US|C)\.utf-?8$/i.test(name));
    for (const LC_ALL of ['C', ...(utf8 ? [utf8] : [])]) {
      for (const [name, shown] of [
        ['my plain (source) ~1', `${base}/my plain (source) ~1`],
        ['esc\u001b[2K', `$'${base}/esc\\E[2K'`],
        ['caf\u00e9', `$'${base}/caf\\303\\251'`],
      ]) {
        const source = path.join(base, name);
        fs.renameSync(at, source);
        const res = install(freshHome(), ['--dry-run'], { script: path.join(source, 'adapters/install.sh'), env: { LC_ALL } });
        fs.renameSync(source, at);
        assert.equal(res.status, 0, `${LC_ALL} ${name}\n${res.out}`);
        assert.ok(res.stdout.includes(`  source:        ${shown} (commit `), `${LC_ALL} ${name}\n${res.stdout}`);
      }
    }
    // Newer bash versions understand this class in every locale; bash 3.2, the one macOS ships, does not.
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'adapters/install.sh'), 'utf8'), /\[:ascii:\]/);
  });

  test('indents the report of a failing verifier, so no line of it can pass for a line of the installer', () => {
    const forged = 'x\ninstall: OK: forged\ninstall: dry run complete: forged\u001b[2K\u2028y';
    for (const [label, name, damage] of [
      ['a missing verifier', forged, (source) => fs.rmSync(path.join(source, 'scripts/verify.mjs'))],
      ['a verifier that prints and fails', 'source', (source) => fs.writeFileSync(path.join(source, 'scripts/verify.mjs'),
        `console.log(${JSON.stringify(`${forged}\n\ninstall: OK: forged`)}); process.exit(1);\n`)],
    ]) {
      const source = path.join(freshDir('report'), name);
      fs.renameSync(copySource(), source);
      damage(source);
      const home = freshHome();
      const res = install(home, ['--dry-run'], { script: path.join(source, 'adapters/install.sh') });
      assert.equal(res.status, 1, `${label}\n${res.out}`);
      assert.equal(res.stdout, '', label);
      const lines = res.stderr.trimEnd().split('\n');
      assert.match(lines.pop(), /^install: error: the source checkout does not pass scripts\/verify\.mjs; nothing was changed$/, label);
      assert.ok(lines.some((line) => line.includes('install: OK: forged')), `${label}: the report is shown\n${res.stderr}`);
      for (const line of lines) assert.match(line, /^ {2}/, `${label}: ${JSON.stringify(line)}`);
      assert.doesNotMatch(res.stderr, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u, label);
      assert.deepEqual(snapshot(home), []);
    }
  });

  test('refuses to repoint a CLI link that changed during the install', () => {
    const home = freshHome();
    const cliLink = path.join(home, '.local/bin/rcstack');
    const env = shimDuringStaging(`mkdir -p '${path.dirname(cliLink)}'; ln -s /unrelated/tool '${cliLink}'`, 'date');
    const res = install(home, [], { env });
    assert.equal(res.status, 1, res.out);
    assert.match(res.stderr, /error: refusing to repoint .*\.local\/bin\/rcstack -> \/unrelated\/tool/);
    assert.equal(fs.readlinkSync(cliLink), '/unrelated/tool');
  });

  test('repeats every destination check before the swap, so a late collision replaces nothing', () => {
    for (const [label, plant, pattern, left] of [
      ['a file where a harness directory belongs', 'echo x >.codex', /\.codex exists and is not a directory/, ['.codex [2]']],
      ['a directory where a skill link belongs', 'mkdir -p .cursor/skills/rc-retro', /rc-retro exists and is not a symbolic link/,
        ['.cursor/', '.cursor/skills/', '.cursor/skills/rc-retro/']],
      ['a file where the CLI directory belongs', 'mkdir .local; echo x >.local/bin', /\.local\/bin exists and is not a directory/, ['.local/', '.local/bin [2]']],
      ['a file where the CLI link belongs', 'mkdir -p .local/bin; echo x >.local/bin/rcstack', /bin\/rcstack exists and is not a symbolic link/,
        ['.local/', '.local/bin/', '.local/bin/rcstack [2]']],
      ['a foreign CLI link', 'mkdir -p .local/bin; ln -s /unrelated/tool .local/bin/rcstack', /bin\/rcstack is a symbolic link to an unrelated target \(\/unrelated\/tool\)/,
        ['.local/', '.local/bin/', '.local/bin/rcstack -> /unrelated/tool']],
      ['a directory reached through a planned link', 'mkdir -p old .claude/skills; ln -s ../../old .claude/skills/rc-init; ln -s .claude/skills/rc-init .local',
        /\.local must be a directory, but the install also places a link there/,
        ['.claude/', '.claude/skills/', '.claude/skills/rc-init -> ../../old', '.local -> .claude/skills/rc-init', 'old/']],
      ['a directory where the metadata belongs', 'mkdir .rcstack/install-meta.json', /install-meta\.json exists and is not a regular file/, ['.rcstack/install-meta.json/']],
      ['a file where the runtime state belongs', 'mkdir .rcstack/runtime; echo x >.rcstack/runtime/state', /runtime\/state exists and is not a directory/,
        ['.rcstack/runtime/', '.rcstack/runtime/state [2]']],
      ['a link where the runtime repository belongs', 'mkdir .rcstack/runtime; ln -s /missing .rcstack/runtime/.git', /runtime\/\.git exists and is not a directory/,
        ['.rcstack/runtime/', '.rcstack/runtime/.git -> /missing']],
    ]) {
      const home = freshHome();
      const res = install(home, [], { env: shimDuringStaging(`(cd '${home}'; ${plant})`) });
      assert.equal(res.status, 1, `${label}\n${res.out}`);
      assert.match(res.stderr, /^install: error: [^\n]*\n$/, label);
      assert.match(res.stderr, pattern, label);
      assert.deepEqual(snapshot(home).sort(), ['.rcstack/', ...left].sort(), `${label}: only the planted entries are left`);
    }
  });

  test('a late collision keeps the installed dist, and one after the swap is repaired by running again', () => {
    const home = freshHome();
    const rc = path.join(home, '.rcstack');
    const leaf = path.join(home, '.gemini/skills/rc-doctor');
    const plant = `rm '${leaf}'; mkdir '${leaf}'`;
    const installed = () => [fs.statSync(path.join(rc, 'dist')).ino, fs.readFileSync(path.join(rc, 'install-meta.json'), 'utf8')];
    assert.equal(install(home).status, 0);
    const before = installed();
    for (const env of [{}, { RCSTACK_INSTALL_NO_EXCHANGE: '1' }]) {
      const res = install(home, [], { env: { ...env, ...shimDuringStaging(plant) } });
      assert.equal(res.status, 1, res.out);
      assert.deepEqual(installed(), before, 'the installed dist and its metadata are the same files');
      assert.match(res.stderr, /error: .*rc-doctor exists and is not a symbolic link/);
      assert.deepEqual(fs.readdirSync(rc).sort(), ['dist', 'install-meta.json', 'profiles', 'runtime'], 'no staging directory or lock is left');
      fs.rmdirSync(leaf);
      fs.symlinkSync(path.join(rc, 'dist/skills/rc-doctor'), leaf);
    }
    // What remains: a change after the swap stops the install with the new dist in place.
    const late = install(home, [], { env: shimDuringStaging(plant, 'date') });
    assert.equal(late.status, 1, late.out);
    assert.match(late.stderr, /refusing to overwrite non-symlink .*rc-doctor \(it appeared during the install\)/);
    assert.notEqual(installed()[0], before[0]);
    fs.rmdirSync(leaf);
    assert.equal(install(home).status, 0);
    assertLinks(home);
  });

  test('installs when what changes during staging does not conflict', () => {
    const home = freshHome();
    const res = install(home, [], { env: shimDuringStaging(`(cd '${home}'; mkdir -p .claude/skills/mine .local/bin .rcstack/profiles;`
      + ` ln -s /old/rc-init .claude/skills/rc-init; ln -s '${home}/.rcstack/dist/old/rcstack' .local/bin/rcstack)`) });
    assert.equal(res.status, 0, res.out);
    assert.ok(fs.existsSync(path.join(home, '.claude/skills/mine')));
    fs.rmdirSync(path.join(home, '.claude/skills/mine'));
    assertLinks(home);
    assert.equal(fs.readlinkSync(path.join(home, '.local/bin/rcstack')), path.join(home, '.rcstack/dist/bin/rcstack'));
  });

  test('refuses an install-meta.json that is not a regular file', () => {
    const home = freshHome();
    fs.mkdirSync(path.join(home, '.rcstack', 'install-meta.json'), { recursive: true });
    const before = snapshot(home);
    const res = install(home);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /COLLISION: .*install-meta\.json exists and is not a regular file/);
    assert.deepEqual(snapshot(home), before);
  });

  test('refuses a legacy or consolidated profile that is not a regular file, in every mode', () => {
    const make = {
      directory: (at) => {
        fs.mkdirSync(at);
        fs.writeFileSync(path.join(at, 'notes.txt'), 'mine\n');
      },
      'link to a file': (at) => {
        fs.writeFileSync(`${at}.elsewhere`, '# linked profile\n');
        fs.symlinkSync(`${at}.elsewhere`, at);
      },
      'dangling link': (at) => fs.symlinkSync(`${at}.missing`, at),
    };
    for (const [name, kind] of [
      ['rcstack-engineering.yaml', 'directory'],
      ['rcstack-study.yaml', 'link to a file'],
      ['rcstack-research.yaml', 'dangling link'],
      [MAIN_PROFILE, 'directory'],
      [MAIN_PROFILE, 'link to a file'],
    ]) {
      const home = freshHome();
      const profiles = path.join(home, '.rcstack/profiles');
      fs.mkdirSync(profiles, { recursive: true });
      fs.writeFileSync(path.join(profiles, 'custom-team.yaml'), '# custom\n');
      make[kind](path.join(profiles, name));
      const before = snapshot(home);
      for (const args of [['--dry-run'], ['--dry-run', '--sync-shipped-profiles'], [], ['--sync-shipped-profiles']]) {
        const label = `${name} as a ${kind} ${args.join(' ')}`;
        const res = install(home, args);
        assert.equal(res.status, 1, `${label}\n${res.out}`);
        assert.ok(res.stderr.includes(`COLLISION: ${path.join(profiles, name)} exists and is not a regular file`), `${label}\n${res.stderr}`);
        assert.match(res.stderr, /refusing to overwrite 1 conflicting destination/, `${label}: reported once`);
        assert.doesNotMatch(res.stdout, /keep|skip seeding/, `${label}: no preservation is promised`);
        assert.deepEqual(snapshot(home), before, `${label}: nothing changed`);
      }
    }
  });

  test('refuses a legacy profile name taken by a directory during the install, before and after the swap', () => {
    for (const command of ['cp', 'date']) {
      const home = freshHome();
      const profiles = path.join(home, '.rcstack/profiles');
      const res = install(home, [], { env: shimDuringStaging(`mkdir -p '${profiles}/rcstack-study.yaml'`, command) });
      assert.equal(res.status, 1, res.out);
      assert.match(res.stderr, /error: .*rcstack-study\.yaml exists and is not a regular file/);
      assert.doesNotMatch(res.stdout, /skip seeding/);
      assert.deepEqual(fs.readdirSync(profiles), ['rcstack-study.yaml']);
      assert.equal(fs.existsSync(path.join(home, '.rcstack/dist')), command === 'date', command);
    }
  });

  test('refuses while another install holds the lock', () => {
    const home = freshHome();
    fs.mkdirSync(path.join(home, '.rcstack', '.install.lock'), { recursive: true });
    const res = install(home);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /another install is running/);
    assert.ok(fs.existsSync(path.join(home, '.rcstack', '.install.lock')), 'a foreign lock is not removed');
    assert.equal(fs.existsSync(path.join(home, '.rcstack', 'dist')), false);
  });

  test('reports an existing lock in the preview too, without taking or removing it', () => {
    for (const [label, make] of [
      ['a directory', (lock) => fs.mkdirSync(lock)],
      ['a file', (lock) => fs.writeFileSync(lock, 'x\n')],
      ['a dangling link', (lock) => fs.symlinkSync('missing', lock)],
    ]) {
      const home = freshHome();
      const lock = path.join(home, '.rcstack/.install.lock');
      fs.mkdirSync(path.dirname(lock));
      make(lock);
      const before = snapshot(home);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, args);
        assert.equal(res.status, 1, `${label} ${args.join(' ')}\n${res.out}`);
        assert.ok(res.stderr.includes(`COLLISION: ${lock} exists: another install is running, or one crashed`), res.stderr);
        assert.equal(res.stdout, '', `${label}: no plan is printed`);
        assert.deepEqual(snapshot(home), before, `${label}: nothing changed`);
      }
      fs.rmSync(lock, { recursive: true });
      const res = install(home, ['--dry-run']);
      assert.equal(res.status, 0, res.out);
      assert.deepEqual(snapshot(home), ['.rcstack/']);
    }
  });

  test('still refuses a lock taken after preflight, and leaves it to its owner', () => {
    const home = freshHome();
    const lock = path.join(home, '.rcstack/.install.lock');
    // The first mkdir of an install creates the rcstack home, after preflight and before the lock.
    const res = install(home, [], { env: shimDuringStaging(`/bin/mkdir -p '${lock}'`, 'mkdir') });
    assert.equal(res.status, 1, res.out);
    assert.match(res.stderr, /error: another install is running, or one crashed/);
    assert.deepEqual(snapshot(home), ['.rcstack/', '.rcstack/.install.lock/']);
  });

  test('refuses a home that does not exist, and unknown arguments', () => {
    const missing = path.join(SANDBOX, 'no-such-home');
    const res = install(missing);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /home directory does not exist/);
    assert.equal(fs.existsSync(missing), false);
    const home = freshHome();
    assert.notEqual(install(home, ['--force']).status, 0);
    assert.deepEqual(snapshot(home), []);
    assert.equal(install(home, ['--help']).status, 0);
  });

  test('refuses an empty or option-like path value instead of guessing a directory', () => {
    const home = freshHome();
    const cwd = freshDir('cwd');
    // Every run previews only, whatever the option under test swallows.
    const run = (args) => spawnSync('bash', [path.join(ROOT, 'adapters/install.sh'), '--dry-run', ...args], {
      encoding: 'utf8', cwd, env: gitEnv({ HOME: home }),
    });
    // Directories with these names exist, so only the argument rule can refuse them.
    for (const name of ['--dry-run', '--from-local', '-h']) fs.mkdirSync(path.join(cwd, name));
    const before = snapshot(cwd);
    for (const option of ['--home', '--rcstack-home']) {
      for (const args of [[option], [option, ''], [`${option}=`], [option, '--dry-run'], [option, '--from-local'], [option, '-h'], [`${option}=--dry-run`]]) {
        const res = run(args);
        assert.equal(res.status, 1, `${args.join(' ')}\n${res.stdout}${res.stderr}`);
        assert.equal(res.stderr, `install: error: ${option} needs a value\n`, args.join(' '));
        assert.equal(res.stdout, '', `${args.join(' ')}: no plan and no help text`);
      }
    }
    assert.deepEqual(snapshot(cwd), before);
    assert.deepEqual(snapshot(home), []);
  });

  test('still accepts separated, equals and explicit relative directory arguments', () => {
    const home = freshHome();
    const cwd = freshDir('cwd');
    fs.mkdirSync(path.join(cwd, '--dry-run'));
    fs.mkdirSync(path.join(cwd, 'plain'));
    for (const [args, homeDir, rcHome] of [
      [['--home', 'plain', '--rcstack-home', 'rc'], 'plain', 'rc'],
      [['--home=plain', '--rcstack-home=rc'], 'plain', 'rc'],
      [['--home', './--dry-run', '--rcstack-home=./--from-local'], '--dry-run', '--from-local'],
    ]) {
      const res = spawnSync('bash', [path.join(ROOT, 'adapters/install.sh'), '--dry-run', ...args], {
        encoding: 'utf8', cwd, env: gitEnv({ HOME: home }),
      });
      assert.equal(res.status, 0, `${args.join(' ')}\n${res.stdout}${res.stderr}`);
      assert.ok(res.stdout.includes(`  rcstack home:  ${path.join(cwd, rcHome)}\n`), res.stdout);
      assert.ok(res.stdout.includes(`  harness home:  ${path.join(cwd, homeDir)}\n`), res.stdout);
    }
    assert.deepEqual(snapshot(cwd), ['--dry-run/', 'plain/']);
  });

  test('refuses a newline in a directory, also one that a relative path gets from the current directory', () => {
    const base = freshDir('lines');
    const cwd = path.join(base, 'first\nsecond');
    fs.mkdirSync(path.join(cwd, 'home'), { recursive: true });
    // Losing the suffix would inspect <base>/first and miss this collision.
    fs.mkdirSync(path.join(cwd, 'rc'));
    fs.writeFileSync(path.join(cwd, 'rc/dist'), 'mine\n');
    const home = freshHome();
    const run = (args, env = {}) => spawnSync('bash', [path.join(ROOT, 'adapters/install.sh'), '--dry-run', ...args], {
      encoding: 'utf8', cwd, env: gitEnv({ HOME: home, ...env }),
    });
    const before = snapshot(base);
    for (const [args, env] of [
      [['--rcstack-home', 'rc']],
      [['--rcstack-home=./rc']],
      [['--rcstack-home', '../plain']],
      [['--home', 'home']],
      [['--home=home', '--rcstack-home', path.join(home, 'rc')]],
      [[], { HOME: 'home' }],
      [['--rcstack-home', path.join(cwd, 'rc')]],
      [['--home', path.join(cwd, 'home')]],
      // A trailing newline is the one a command substitution would drop.
      [['--rcstack-home', `${home}/rc\n`]],
      [['--home', `${home}\n`]],
    ]) {
      const label = JSON.stringify([args, env]);
      const res = run(args, env);
      assert.equal(res.status, 1, `${label}\n${res.stdout}${res.stderr}`);
      assert.match(res.stderr, /^install: error: paths must not contain a newline[^\n]*\n$/, label);
      assert.equal(res.stdout, '', `${label}: no plan is printed`);
    }
    // Only a path that needs the current directory is affected by it.
    const absolute = run(['--home', home, '--rcstack-home', path.join(home, 'rc')]);
    assert.equal(absolute.status, 0, absolute.stderr);
    assert.ok(absolute.stdout.includes(`  rcstack home:  ${home}/rc\n`), absolute.stdout);
    assert.deepEqual(snapshot(base), before);
    assert.deepEqual(snapshot(home), []);
  });

  test('refuses to install inside the source checkout', () => {
    const source = copySource();
    const home = freshHome();
    const res = install(home, ['--rcstack-home', path.join(source, 'installed')], { script: path.join(source, 'adapters/install.sh') });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /is inside the source checkout/);
    assert.equal(fs.existsSync(path.join(source, 'installed')), false);
    assert.deepEqual(snapshot(home), []);
  });

  test('refuses every destination directory redirected into the source, in dry-run and for real', () => {
    const source = copySource();
    const script = path.join(source, 'adapters/install.sh');
    const before = snapshot(source);
    for (const rel of ['.rcstack/profiles', '.rcstack/runtime', '.rcstack/runtime/state', '.claude', '.cursor/skills', '.local', '.local/bin']) {
      const home = freshHome();
      const alias = path.join(home, rel);
      fs.mkdirSync(path.dirname(alias), { recursive: true });
      // One alias enters through a second link, so only full resolution finds the source.
      fs.symlinkSync(path.join(source, 'docs'), path.join(home, 'hop'));
      fs.symlinkSync(rel === '.claude' ? path.join(home, 'hop') : path.join(source, 'docs'), alias);
      const homeBefore = snapshot(home);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, args, { script });
        assert.equal(res.status, 1, `${rel} ${args.join(' ')}\n${res.out}`);
        assert.match(res.stderr, /COLLISION: .* leads into the source checkout/, rel);
        assert.match(res.stderr, /refusing to overwrite 1 conflicting destination/, rel);
        assert.doesNotMatch(res.stdout, /would|dry run complete/, `${rel}: no plan is printed`);
        assert.deepEqual(snapshot(home), homeBefore, rel);
        assert.deepEqual(snapshot(source), before, `${rel}: the source is untouched`);
      }
    }
  });

  test('refuses a destination leaf that is the source itself, by place or by alias, in dry-run and for real', () => {
    for (const rel of ['.rcstack/profiles', '.rcstack/runtime/state', '.claude/skills', '.local/bin']) {
      for (const kind of ['place', 'alias']) {
        const home = freshHome();
        const leaf = path.join(home, rel);
        fs.mkdirSync(path.dirname(leaf), { recursive: true });
        const source = kind === 'place' ? leaf : copySource();
        if (kind === 'place') copyTree(ROOT, source);
        else fs.symlinkSync(source, leaf);
        const before = [snapshot(home), snapshot(source)];
        for (const args of [['--dry-run'], []]) {
          const label = `${rel} by ${kind} ${args.join(' ')}`;
          const res = install(home, args, { script: path.join(source, 'adapters/install.sh') });
          assert.equal(res.status, 1, `${label}\n${res.out}`);
          assert.ok(res.stderr.includes(`COLLISION: ${leaf} leads into the source checkout`), `${label}\n${res.stderr}`);
          assert.match(res.stderr, /refusing to overwrite 1 conflicting destination/, label);
          assert.deepEqual([snapshot(home), snapshot(source)], before, `${label}: nothing changed`);
        }
      }
    }
  });

  test('installs from a source that sits beside the destinations inside the home', () => {
    const home = freshHome();
    const source = path.join(home, '.rcstack', 'profiles-source');
    copyTree(ROOT, source);
    const before = snapshot(source);
    const res = install(home, [], { script: path.join(source, 'adapters/install.sh') });
    assert.equal(res.status, 0, res.out);
    assertLinks(home);
    assert.deepEqual(snapshot(source), before);
  });

  test('keeps working with aliases to directories outside the source and dist', () => {
    const source = copySource();
    const home = freshHome();
    const dotfiles = freshDir('dotfiles');
    // A sibling whose name starts with the source path is not inside the source.
    const sibling = `${source}-data`;
    fs.mkdirSync(path.join(dotfiles, 'claude'));
    fs.mkdirSync(path.join(sibling, 'profiles'), { recursive: true });
    fs.mkdirSync(path.join(home, '.rcstack'));
    fs.symlinkSync(path.join(dotfiles, 'claude'), path.join(home, '.claude'));
    fs.symlinkSync(path.join(sibling, 'profiles'), path.join(home, '.rcstack/profiles'));
    const script = path.join(source, 'adapters/install.sh');
    const before = snapshot(home);
    const preview = install(home, ['--dry-run'], { script });
    assert.equal(preview.status, 0, preview.out);
    assert.deepEqual(snapshot(home), before);
    const res = install(home, [], { script });
    assert.equal(res.status, 0, res.out);
    assertLinks(home);
    assert.deepEqual(fs.readdirSync(path.join(sibling, 'profiles')), [MAIN_PROFILE]);
  });

  test('refuses to write through a directory redirected into the source during the install', () => {
    const source = copySource();
    const before = snapshot(source);
    for (const [rel, command] of [['.rcstack/profiles', 'cp'], ['.rcstack/profiles', 'date'], ['.codex/skills', 'date']]) {
      const home = freshHome();
      const alias = path.join(home, rel);
      const env = shimDuringStaging(`mkdir -p '${path.dirname(alias)}'; ln -s '${source}/docs' '${alias}'`, command);
      const res = install(home, [], { script: path.join(source, 'adapters/install.sh'), env });
      assert.equal(res.status, 1, `${rel} ${command}\n${res.out}`);
      assert.match(res.stderr, /error: .* leads into the source checkout/, `${rel} ${command}`);
      assert.deepEqual(snapshot(source), before, `${rel} ${command}: the source is untouched`);
      assert.deepEqual(fs.readdirSync(path.join(home, '.rcstack')).filter((n) => /^\.(staging|install)/.test(n)), [], 'staging and lock are cleaned up');
    }
  });

  test('cannot be steered into the source checkout through ".." in a path that does not exist yet', () => {
    const source = copySource();
    const home = freshHome();
    // Built by hand: path.join() would resolve the ".." before the installer ever saw it.
    const sneaky = `${SANDBOX}/not-created/../${path.basename(source)}/installed-inside-src`;
    const res = install(home, ['--rcstack-home', sneaky], { script: path.join(source, 'adapters/install.sh') });
    assert.notEqual(res.status, 0, res.out);
    assert.match(res.stderr, /is inside the source checkout/);
    assert.equal(fs.existsSync(path.join(source, 'installed-inside-src')), false);
    assert.deepEqual(snapshot(home), []);
  });

  test('normalizes "." and ".." in --home and --rcstack-home before using them', () => {
    const home = freshHome();
    const res = install(`${home}/sub/.././`, [`--rcstack-home=${home}/a/../rc/`]);
    assert.equal(res.status, 0, res.out);
    assertLinks(home, path.join(home, 'rc'));
    assert.equal(fs.existsSync(path.join(home, 'a')), false);
  });

  test('the portable swap is not confused by leftovers of an earlier crashed run', () => {
    const home = freshHome();
    const rc = path.join(home, '.rcstack');
    assert.equal(install(home).status, 0);
    fs.mkdirSync(path.join(rc, '.dist-prev.12345'));
    const res = install(home, [], { env: { RCSTACK_INSTALL_NO_EXCHANGE: '1' } });
    assert.equal(res.status, 0, res.out);
    assert.deepEqual(fs.readdirSync(path.join(rc, 'dist')).sort(), ['bin', 'contracts', 'defaults', 'rules', 'scripts', 'skills']);
    assertLinks(home);
  });

  test('installs from a source with nested feature specs and working documents, without staging them', () => {
    const source = copySource();
    const write = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(source, rel)), { recursive: true });
      fs.writeFileSync(path.join(source, rel), text);
    };
    write('specs/payments/spec.md', '# Spec: payments\n');
    write('specs/payments/requirements.md', 'requirements\n');
    write('specs/payments/refunds/spec.md', '# Spec: refunds\n');
    write('specs/payments/refunds/planning.md', 'planning\n');
    const home = freshHome();
    const res = install(home, [], { script: path.join(source, 'adapters/install.sh') });
    assert.equal(res.status, 0, res.out);
    const rc = path.join(home, '.rcstack');
    assert.deepEqual(fs.readdirSync(path.join(rc, 'dist')).sort(), ['bin', 'contracts', 'defaults', 'rules', 'scripts', 'skills']);
    assert.equal(
      snapshot(rc).some((entry) => /(?:^|\/)(?:refunds\/|(?:requirements|planning)\.md \[)/.test(entry)),
      false,
      'no spec document reached the installed runtime',
    );
    assertLinks(home);
  });

  test('refuses a source whose specs tree is invalid, before changing anything', () => {
    const source = copySource();
    fs.mkdirSync(path.join(source, 'specs', 'half-written', 'sub-feature'), { recursive: true });
    fs.writeFileSync(path.join(source, 'specs', 'half-written', 'sub-feature', 'spec.md'), '# Spec: orphan\n');
    const home = freshHome();
    for (const args of [['--dry-run'], []]) {
      const res = install(home, args, { script: path.join(source, 'adapters/install.sh') });
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /specs\/half-written\/ has no spec\.md/);
      assert.match(res.stderr, /does not pass scripts\/verify\.mjs; nothing was changed/);
      assert.deepEqual(snapshot(home), []);
    }
  });

  test('refuses a source whose system spec is missing, back at the root, or not a real file', (t) => {
    const system = 'specs/initialization-build/spec.md';
    const breakers = {
      'deleted': (source) => fs.rmSync(path.join(source, system)),
      'moved back to the root': (source) => fs.renameSync(path.join(source, system), path.join(source, 'SPEC.md')),
      'a named pipe': (source) => {
        fs.rmSync(path.join(source, system));
        return spawnSync('mkfifo', [path.join(source, system)], { env: gitEnv() }).status === 0;
      },
    };
    for (const [label, breakIt] of Object.entries(breakers)) {
      const source = copySource();
      if (breakIt(source) === false) {
        t.diagnostic(`skipped "${label}": mkfifo is not available`);
        continue;
      }
      const home = freshHome();
      for (const args of [['--dry-run'], []]) {
        const res = spawnSync('bash', [path.join(source, 'adapters/install.sh'), '--home', home, ...args], {
          encoding: 'utf8',
          timeout: 60000,
          env: gitEnv({ HOME: home }),
        });
        assert.equal(res.signal, null, `${label}: the installer did not hang`);
        assert.equal(res.status, 1, `${label} ${args.join(' ')}`);
        assert.match(res.stderr, /S1 required file specs\/initialization-build\/spec\.md/, label);
        assert.match(res.stderr, /does not pass scripts\/verify\.mjs; nothing was changed/, label);
        assert.deepEqual(snapshot(home), [], `${label}: nothing was created`);
      }
    }
  });

  test('installs with a git-ignored custom directory, but refuses an ignored file in a directory it copies', () => {
    const source = copySource();
    const env = gitEnv();
    assert.equal(spawnSync('git', ['-C', source, 'init', '-q'], { env }).status, 0);
    fs.writeFileSync(path.join(source, '.gitignore'), '.archive/\n*.local.md\n');
    fs.mkdirSync(path.join(source, '.archive/playbooks'), { recursive: true });
    fs.writeFileSync(path.join(source, '.archive/playbooks/old.md'), 'old\n');
    fs.symlinkSync(os.tmpdir(), path.join(source, '.archive/link-out'));
    const hidden = path.join(source, 'skills/rc-setup/notes.local.md');
    fs.writeFileSync(hidden, 'never reviewed\n');
    const home = freshHome();
    for (const args of [['--dry-run'], []]) {
      const res = install(home, args, { script: path.join(source, 'adapters/install.sh') });
      assert.notEqual(res.status, 0);
      assert.match(res.stderr, /skills\/rc-setup\/notes\.local\.md is not part of the system spec's tree/);
      assert.deepEqual(snapshot(home), []);
    }
    fs.rmSync(hidden);
    const res = install(home, [], { script: path.join(source, 'adapters/install.sh') });
    assert.equal(res.status, 0, res.out);
    assert.equal(snapshot(path.join(home, '.rcstack')).some((entry) => /archive|link-out|old\.md/.test(entry)), false, 'nothing from the custom directory was installed');
    assertLinks(home);
  });

  test('refuses a source that fails its own verify', () => {
    const source = copySource();
    const playbook = path.join(source, 'skills/rc-router/playbooks/study/socratic-session.md');
    fs.writeFileSync(playbook, fs.readFileSync(playbook, 'utf8').replace('entry_mode: router_only', 'entry_mode: standalone'));
    const home = freshHome();
    const res = install(home, [], { script: path.join(source, 'adapters/install.sh') });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /entry_mode must be "router_only"/);
    assert.match(res.stderr, /does not pass scripts\/verify\.mjs; nothing was changed/);
    assert.deepEqual(snapshot(home), []);
  });

  test('refuses a source containing a symbolic link or a sixth skill', () => {
    const linked = copySource();
    fs.symlinkSync(path.join(SANDBOX, 'outside-secret'), path.join(linked, 'skills', 'rc-setup', 'extra'));
    const home = freshHome();
    const res = install(home, [], { script: path.join(linked, 'adapters/install.sh') });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /source contains symbolic links, refusing to stage them/);
    assert.deepEqual(snapshot(home), []);

    const extra = copySource();
    fs.mkdirSync(path.join(extra, 'skills', 'rc-audit'));
    const res2 = install(home, [], { script: path.join(extra, 'adapters/install.sh') });
    assert.notEqual(res2.status, 0);
    assert.match(res2.stderr, /unexpected entry in skills\/: rc-audit/);
    assert.deepEqual(snapshot(home), []);
  });
});

// Exercise the shell frontend independently of promotion, with distinct harness and runtime roots.
function shellFixture() {
  const home = freshHome();
  const rc = freshDir('alternate runtime');
  const dist = path.join(rc, 'dist');
  const cli = path.join(dist, 'bin/rcstack');
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'adapters/rcstack.sh'), cli);
  copyTree(path.join(ROOT, 'scripts'), path.join(dist, 'scripts'));
  copyTree(path.join(ROOT, 'profiles'), path.join(dist, 'defaults/profiles'));
  copyTree(path.join(ROOT, 'skills'), path.join(dist, 'skills'));
  fs.chmodSync(dist, 0o555);
  fs.mkdirSync(path.join(rc, 'profiles'));
  fs.copyFileSync(path.join(ROOT, 'profiles', MAIN_PROFILE), path.join(rc, 'profiles', MAIN_PROFILE));
  fs.writeFileSync(path.join(rc, 'install-meta.json'), JSON.stringify({
    version: '9.8.7', source: 'local', commit_sha: 'a'.repeat(40), dirty: false,
  }));
  const runtime = path.join(rc, 'runtime');
  const init = spawnSync('git', ['init', '-q', '-b', 'fixture', runtime], { env: gitEnv({ HOME: home }) });
  assert.equal(init.status, 0, init.stderr.toString());
  for (const harness of HARNESSES) {
    const directory = path.join(home, harness, 'skills');
    fs.mkdirSync(directory, { recursive: true });
    for (const skill of SKILLS) fs.symlinkSync(path.join(dist, 'skills', skill), path.join(directory, skill));
  }
  fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true });
  fs.symlinkSync(cli, path.join(home, '.local/bin/rcstack'));
  const run = (args, env = {}) => spawnSync(cli, args, {
    encoding: 'utf8', cwd: home, timeout: 60000, env: gitEnv({ HOME: home, RCSTACK_HOME: rc, ...env }),
  });
  return { home, rc, dist, run };
}

test('fixture runtime isolation protects an inherited installation during uninstall', () => {
  const { home, rc } = shellFixture();
  const inherited = shellFixture().rc;
  const selected = path.join(home, '.rcstack');
  fs.renameSync(rc, selected);
  const old = process.env.RCSTACK_HOME;
  let env;
  try {
    process.env.RCSTACK_HOME = inherited;
    env = gitEnv({ HOME: home });
    assert.equal(Object.hasOwn(env, 'RCSTACK_HOME'), false);
    assert.equal(gitEnv({ HOME: home, RCSTACK_HOME: selected }).RCSTACK_HOME, selected);
  } finally {
    if (old === undefined) delete process.env.RCSTACK_HOME;
    else process.env.RCSTACK_HOME = old;
  }
  const plan = spawnSync(path.join(selected, 'dist/bin/rcstack'), ['uninstall', '--dry-run', '--home', home], {
    encoding: 'utf8', cwd: home, env,
  });
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(plan.stdout.includes('would remove ' + path.join(selected, 'dist')), plan.stdout);
  assert.ok(!plan.stdout.includes(inherited), plan.stdout);
});

test('shell commands select --rcstack-home before RCSTACK_HOME before the home default', () => {
  const { home, rc, run } = shellFixture();
  const local = path.join(home, '.rcstack');
  fs.mkdirSync(local);
  fs.writeFileSync(path.join(local, 'install-meta.json'), JSON.stringify({
    version: '1.2.3', source: 'local', commit_sha: 'b'.repeat(40),
  }));
  const main = path.join(rc, 'profiles', MAIN_PROFILE);
  const backup = path.join(rc, 'profiles', `.${MAIN_PROFILE}.bak-20261226T010000Z`);
  fs.copyFileSync(main, backup);
  const before = snapshot(local);
  for (const args of [['version'], ['status'], ['doctor'], ['profile', 'list'], ['profile', 'diff'],
    ['profile', 'validate'], ['rollback', '--list'], ['rollback', '--latest', '--dry-run']]) {
    const explicit = run([...args, '--rcstack-home', rc], { RCSTACK_HOME: local });
    assert.equal(explicit.status, 0, explicit.stderr + explicit.stdout);
    const selected = run([...args, '--home', home]);
    assert.equal(selected.status, 0, selected.stderr + selected.stdout);
    assert.equal(selected.stdout, explicit.stdout, args.join(' '));
  }
  assert.match(run(['version']).stdout, /rcstack 9\.8\.7/);
  assert.match(run(['version', '--rcstack-home=' + local]).stdout, /rcstack 1\.2\.3/);
  assert.match(run(['version'], { RCSTACK_HOME: '' }).stdout, /rcstack 1\.2\.3/);
  const invalid = run(['version'], { RCSTACK_HOME: 'bad\npath' });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /paths must not contain a newline/);
  fs.appendFileSync(main, '\n# local edit\n');
  const restored = run(['rollback', '--latest']);
  assert.equal(restored.status, 0, restored.stderr);
  assert.deepEqual(fs.readFileSync(main), fs.readFileSync(backup));
  assert.deepEqual(snapshot(local), before);
});

describe('rcstack CLI and release updater (adapters/rcstack.sh)', () => {
  test('install.sh stages dist/bin/rcstack, symlinks ~/.local/bin/rcstack, and refuses non-symlink collision', () => {
    const home = freshHome();
    const res = install(home);
    assert.equal(res.status, 0, res.out);

    const cliLink = path.join(home, '.local/bin/rcstack');
    const cliTarget = path.join(home, '.rcstack/dist/bin/rcstack');
    assert.equal(fs.lstatSync(cliLink).isSymbolicLink(), true);
    assert.equal(fs.readlinkSync(cliLink), cliTarget);
    assert.equal((fs.statSync(cliTarget).mode & 0o111) !== 0, true, 'dist/bin/rcstack is executable');

    const badHome = freshHome();
    fs.mkdirSync(path.join(badHome, '.local/bin'), { recursive: true });
    fs.writeFileSync(path.join(badHome, '.local/bin/rcstack'), '#!/bin/sh\necho custom\n');
    const badRes = install(badHome);
    assert.notEqual(badRes.status, 0);
    assert.match(badRes.stderr, /\.local\/bin\/rcstack exists and is not a symbolic link/);
    assert.equal(fs.existsSync(path.join(badHome, '.rcstack')), false);
  });

  test('--sync-shipped-profiles overwrites shipped profiles while preserving custom profiles', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);

    const mainProfile = path.join(home, '.rcstack/profiles', MAIN_PROFILE);
    const customProfile = path.join(home, '.rcstack/profiles/custom-team.yaml');
    const shippedBytes = fs.readFileSync(path.join(ROOT, 'profiles', MAIN_PROFILE), 'utf8');
    fs.writeFileSync(mainProfile, `${shippedBytes}\n# local tweak\n`);
    fs.writeFileSync(customProfile, '# custom profile\n');

    // Normal install preserves both.
    assert.equal(install(home).status, 0);
    assert.match(fs.readFileSync(mainProfile, 'utf8'), /# local tweak/);
    assert.equal(fs.readFileSync(customProfile, 'utf8'), '# custom profile\n');

    // --sync-shipped-profiles backs up modified rcstack-main.yaml, overwrites it, and keeps custom-team.yaml.
    const syncRes = install(home, ['--sync-shipped-profiles']);
    assert.equal(syncRes.status, 0, syncRes.out);
    assert.equal(fs.readFileSync(mainProfile, 'utf8'), shippedBytes);
    assert.equal(fs.readFileSync(customProfile, 'utf8'), '# custom profile\n');
    assert.match(syncRes.stdout, /overwrite .*rcstack-main\.yaml.*backup:/);
    assert.match(syncRes.stdout, /keep .*custom-team\.yaml/);
    const backups = fs.readdirSync(path.join(home, '.rcstack/profiles')).filter((f) => f.startsWith('.rcstack-main.yaml.bak-'));
    assert.equal(backups.length, 1, 'created a backup of modified rcstack-main.yaml');
    assert.match(fs.readFileSync(path.join(home, '.rcstack/profiles', backups[0]), 'utf8'), /# local tweak/);

    // Identical bytes skip overwrite and create no extra backup.
    const noopRes = install(home, ['--sync-shipped-profiles']);
    assert.equal(noopRes.status, 0, noopRes.out);
    assert.match(noopRes.stdout, /keep .*rcstack-main\.yaml \(already matches release shipped profile\)/);

    // Legacy-only home: --sync-shipped-profiles does NOT seed rcstack-main.yaml over legacy profiles.
    const legacyHome = freshHome();
    fs.mkdirSync(path.join(legacyHome, '.rcstack/profiles'), { recursive: true });
    fs.writeFileSync(path.join(legacyHome, '.rcstack/profiles/rcstack-engineering.yaml'), '# legacy engineering\n');
    const legacySyncRes = install(legacyHome, ['--sync-shipped-profiles']);
    assert.equal(legacySyncRes.status, 0, legacySyncRes.out);
    assert.equal(fs.existsSync(path.join(legacyHome, '.rcstack/profiles', MAIN_PROFILE)), false, 'legacy-only home did not seed rcstack-main.yaml');
    assert.equal(fs.readFileSync(path.join(legacyHome, '.rcstack/profiles/rcstack-engineering.yaml'), 'utf8'), '# legacy engineering\n');
  });

  test('--sync-shipped-profiles stops before staging when a profile cannot be compared', (t) => {
    if (process.getuid?.() === 0) return t.skip('root reads every file');
    for (const kind of ['unreadable', 'no cmp']) {
      const home = freshHome();
      const profiles = path.join(home, '.rcstack/profiles');
      const mainProfile = path.join(profiles, MAIN_PROFILE);
      fs.mkdirSync(profiles, { recursive: true });
      fs.copyFileSync(path.join(ROOT, 'profiles', MAIN_PROFILE), mainProfile);
      let env = {};
      if (kind === 'unreadable') fs.chmodSync(mainProfile, 0o000);
      else {
        const bin = freshDir('no-cmp');
        fs.writeFileSync(path.join(bin, 'cmp'), '#!/usr/bin/env bash\nexit 127\n', { mode: 0o755 });
        env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
      }
      const before = snapshot(home);
      for (const args of [['--dry-run'], []]) {
        const res = install(home, ['--sync-shipped-profiles', ...args], { env });
        assert.equal(res.status, 1, `${kind} ${args.join(' ')}\n${res.out}`);
        assert.ok(res.stderr.includes(`COLLISION: cannot compare ${mainProfile} with the shipped profile`), res.stderr);
        assert.doesNotMatch(res.stdout, /overwrite|backup/, kind);
        assert.deepEqual(snapshot(home), before, `${kind}: nothing changed`);
      }
      // Without synchronization nothing is compared, so the profile is kept as before.
      const plain = install(home, ['--dry-run'], { env });
      assert.equal(plain.status, 0, plain.out);
      assert.match(plain.stdout, /would keep .*rcstack-main\.yaml/);
      fs.chmodSync(mainProfile, 0o644);
      const readable = install(home, ['--dry-run', '--sync-shipped-profiles']);
      assert.equal(readable.status, 0, readable.out);
      assert.match(readable.stdout, /would keep .*rcstack-main\.yaml \(already matches release shipped profile\)/);
    }
  });

  test('--sync-shipped-profiles never overwrites a profile that becomes unreadable during the install', (t) => {
    if (process.getuid?.() === 0) return t.skip('root reads every file');
    for (const command of ['cp', 'date']) {
      const home = freshHome();
      const mainProfile = path.join(home, '.rcstack/profiles', MAIN_PROFILE);
      fs.mkdirSync(path.dirname(mainProfile), { recursive: true });
      fs.writeFileSync(mainProfile, '# mine\n');
      const res = install(home, ['--sync-shipped-profiles'], { env: shimDuringStaging(`chmod 000 '${mainProfile}'`, command) });
      assert.equal(res.status, 1, res.out);
      assert.match(res.stderr, /error: cannot compare .*rcstack-main\.yaml with the shipped profile/);
      assert.equal(fs.existsSync(path.join(home, '.rcstack/dist')), command === 'date', 'the swap waits for a comparison');
      fs.chmodSync(mainProfile, 0o644);
      assert.equal(fs.readFileSync(mainProfile, 'utf8'), '# mine\n');
      assert.deepEqual(fs.readdirSync(path.dirname(mainProfile)), [MAIN_PROFILE]);
    }
  });

  test('--sync-shipped-profiles never reuses the name of an existing backup, and the newest one sorts last', () => {
    const stamp = '20261227T010203Z';
    const bin = freshDir('clock');
    fs.writeFileSync(path.join(bin, 'date'), `#!/usr/bin/env bash\necho ${stamp}\n`, { mode: 0o755 });
    const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}` };
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const profiles = path.join(home, '.rcstack/profiles');
    const mainProfile = path.join(profiles, MAIN_PROFILE);
    const shipped = fs.readFileSync(mainProfile, 'utf8');
    const backup = `.${MAIN_PROFILE}.bak-${stamp}`;
    // A file, a rollback-style name, a directory and a dangling link already use this second.
    fs.writeFileSync(path.join(profiles, backup), 'first\n');
    fs.writeFileSync(path.join(profiles, `${backup}-10`), 'tenth\n');
    fs.mkdirSync(path.join(profiles, `${backup}-2`));
    fs.symlinkSync('missing', path.join(profiles, `${backup}-4242`));
    const occupied = snapshot(profiles).filter((entry) => entry.startsWith(backup));

    const seen = [];
    for (const tweak of ['one', 'two']) {
      const edited = `${shipped}\n# tweak ${tweak}\n`;
      fs.writeFileSync(mainProfile, edited);
      fs.chmodSync(mainProfile, 0o600);
      const before = snapshot(home);
      const preview = install(home, ['--dry-run', '--sync-shipped-profiles'], { env });
      assert.equal(preview.status, 0, preview.out);
      assert.deepEqual(snapshot(home), before, 'the preview reserves nothing');
      const planned = preview.stdout.match(/backup: (.*)\)$/m)[1];
      assert.equal(fs.lstatSync(planned, { throwIfNoEntry: false }), undefined, `${planned} is unused`);

      const res = install(home, ['--sync-shipped-profiles'], { env });
      assert.equal(res.status, 0, res.out);
      assert.ok(res.stdout.includes(`backup: ${planned})`), 'the real run uses the previewed name');
      assert.equal(fs.readFileSync(planned, 'utf8'), edited);
      assert.equal(fs.statSync(planned).mode & 0o777, 0o600, 'the backup keeps the mode of the profile');
      assert.equal(fs.readFileSync(mainProfile, 'utf8'), shipped);
      seen.push(planned);
      const latest = spawnSync('bash', [path.join(ROOT, 'adapters/rcstack.sh'), 'rollback', '--latest', '--dry-run', '--home', home], {
        encoding: 'utf8', env: gitEnv({ HOME: home }),
      });
      assert.equal(latest.status, 0, latest.stdout + latest.stderr);
      assert.ok(latest.stdout.includes(`backup:  ${planned}\n`), `rollback --latest selects ${planned}\n${latest.stdout}`);
    }
    assert.equal(new Set(seen).size, 2);
    const kept = snapshot(profiles);
    for (const entry of occupied) assert.ok(kept.includes(entry), `${entry} is preserved`);
    assert.equal(fs.readFileSync(path.join(profiles, backup), 'utf8'), 'first\n');
    assert.equal(fs.readFileSync(path.join(profiles, `${backup}-10`), 'utf8'), 'tenth\n');

    const settled = snapshot(profiles);
    assert.equal(install(home, ['--sync-shipped-profiles'], { env }).status, 0);
    assert.deepEqual(snapshot(profiles), settled, 'a synchronization without a change creates no backup');
  });

  /** A home with one edited profile, and an environment with a fixed clock whose `node` runs `hook` each time it is
   *  asked to publish a backup: after the name ($at) was chosen and right before it is created. */
  function backupRace(hook) {
    const home = freshHome();
    const profiles = path.join(home, '.rcstack/profiles');
    const mainProfile = path.join(profiles, MAIN_PROFILE);
    fs.mkdirSync(profiles, { recursive: true });
    fs.writeFileSync(mainProfile, '# mine\n');
    const bin = freshDir('race');
    fs.writeFileSync(path.join(bin, 'date'), '#!/usr/bin/env bash\necho 20261227T010203Z\n', { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'node'), `#!/usr/bin/env bash
for at; do :; done
case "$at" in *.bak-*) ${hook} ;; esac
exec '${process.execPath}' "$@"
`, { mode: 0o755 });
    return {
      profiles, mainProfile, name: `.${MAIN_PROFILE}.bak-20261227T010203Z`,
      run: () => install(home, ['--sync-shipped-profiles'], { env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } }),
    };
  }

  test('--sync-shipped-profiles takes another name when its backup name is taken after it was chosen', () => {
    for (const [label, take, theirs] of [
      ['a file', `echo theirs >"$at"`, 'theirs'],
      ['a dangling link', `ln -s "$at.outside" "$at"`],
      ['a directory', `mkdir "$at"`],
    ]) {
      const { profiles, mainProfile, name, run } = backupRace(`[ -e '${SANDBOX}/${label}' ] || { : >'${SANDBOX}/${label}'; ${take}; }`);
      const at = path.join(profiles, name);
      const res = run();
      assert.equal(res.status, 0, `${label}\n${res.out}`);
      assert.deepEqual(fs.readdirSync(profiles).sort(), [name, `${name}-1`, MAIN_PROFILE].sort(), `${label}: nothing written through it, no temporary file left`);
      const st = fs.lstatSync(at);
      assert.equal(label, st.isFile() ? 'a file' : st.isDirectory() ? 'a directory' : 'a dangling link');
      if (theirs) assert.equal(fs.readFileSync(at, 'utf8'), 'theirs\n');
      if (st.isDirectory()) assert.deepEqual(fs.readdirSync(at), []);
      assert.equal(fs.readFileSync(`${at}-1`, 'utf8'), '# mine\n', `${label}: the complete backup`);
      assert.ok(res.stdout.includes(`backup: ${at}-1)`), `${label}: the output names the backup that exists\n${res.stdout}`);
      assert.deepEqual(fs.readFileSync(mainProfile), fs.readFileSync(path.join(ROOT, 'profiles', MAIN_PROFILE)), label);
    }
  });

  test('--sync-shipped-profiles leaves the profile alone unless a complete backup exists', () => {
    for (const [label, hook, left] of [
      ['a publication that fails', 'exit 1', []],
      ['a publication that is killed', 'kill -9 $$', []],
      ['a publication that only claims success', 'exit 0', []],
      ['a backup replaced as soon as it exists', `'${process.execPath}' "$@"; rm "$at"; echo theirs >"$at"; exit 0`, ['']],
      ['a name that is always taken', 'echo theirs >"$at"', null],
    ]) {
      const { profiles, mainProfile, name, run } = backupRace(hook);
      const res = run();
      assert.equal(res.status, 1, `${label}\n${res.out}`);
      assert.match(res.stderr, /install: error: cannot (create|confirm) a backup of .*rcstack-main\.yaml.*; it was not changed/, label);
      assert.doesNotMatch(res.stdout, /overwrite/, `${label}: no overwrite is reported`);
      assert.equal(fs.readFileSync(mainProfile, 'utf8'), '# mine\n', label);
      const others = fs.readdirSync(profiles).filter((entry) => entry !== MAIN_PROFILE);
      if (left) assert.deepEqual(others, left.map((suffix) => `${name}${suffix}`), `${label}: no empty backup or temporary file is left`);
      else assert.ok(others.length > 1 && others.length < 100, `${label}: it gives up`);
      for (const entry of others) assert.equal(fs.readFileSync(path.join(profiles, entry), 'utf8'), 'theirs\n', `${label}: ${entry} is preserved`);
    }
  });

  test('rcstack update --check and --dry-run report status without mutating anything', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);

    const metaPath = path.join(home, '.rcstack/install-meta.json');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.version = '0.2.1';
    fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);

    const fixturePath = path.join(freshDir('release-json'), 'latest.json');
    fs.writeFileSync(fixturePath, JSON.stringify({
      tag_name: TAG,
      assets: [{ name: 'install.sh', browser_download_url: `https://github.com/RobinChiam/rcstack/releases/download/${TAG}/install.sh` }],
    }));

    const before = snapshot(home);
    const cli = path.join(home, '.local/bin/rcstack');

    const checkRes = spawnSync(cli, ['update', '--check', '--home', home, '--release-json', fixturePath], {
      encoding: 'utf8',
      env: gitEnv({ HOME: home }),
    });
    assert.equal(checkRes.status, 0, `${checkRes.stdout}\n${checkRes.stderr}`);
    assert.match(checkRes.stdout, /installed:\s+0\.2\.1/);
    assert.match(checkRes.stdout, new RegExp(`latest:\\s+${VERSION.replaceAll('.', '\\.')} \\(${TAG.replaceAll('.', '\\.')}\\)`));
    assert.match(checkRes.stdout, new RegExp(`update available \\(0\\.2\\.1 -> ${VERSION.replaceAll('.', '\\.')}\\)`));
    assert.deepEqual(snapshot(home), before);

    const dryRes = spawnSync(cli, ['update', '--dry-run', '--home', home, '--release-json', fixturePath], {
      encoding: 'utf8',
      env: gitEnv({ HOME: home }),
    });
    assert.equal(dryRes.status, 0, `${dryRes.stdout}\n${dryRes.stderr}`);
    assert.match(dryRes.stdout, /--sync-shipped-profiles/);
    assert.match(dryRes.stdout, /dry run complete; nothing changed/);
    assert.deepEqual(snapshot(home), before);
  });

  test('rcstack update downloads latest verified release, overwrites shipped profiles, and keeps custom profiles', () => {
    const { repo, commit } = createTaggedRepo(TAG);
    const outDir = freshDir('release-out');
    const buildRes = spawnSync('bash', [
      path.join(ROOT, 'adapters/build-release.sh'),
      '--tag', TAG,
      '--out-dir', outDir,
      '--source-repo', repo,
    ], { encoding: 'utf8', env: gitEnv() });
    assert.equal(buildRes.status, 0, `${buildRes.stdout}\n${buildRes.stderr}`);

    const home = freshHome();
    assert.equal(install(home).status, 0);

    // Simulate an older installed version with a modified shipped profile and a custom profile.
    const metaPath = path.join(home, '.rcstack/install-meta.json');
    const oldMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    oldMeta.version = '0.2.1';
    fs.writeFileSync(metaPath, `${JSON.stringify(oldMeta, null, 2)}\n`);

    const mainProfile = path.join(home, '.rcstack/profiles', MAIN_PROFILE);
    const customProfile = path.join(home, '.rcstack/profiles/my-custom.yaml');
    const shippedBytes = fs.readFileSync(path.join(ROOT, 'profiles', MAIN_PROFILE), 'utf8');
    fs.writeFileSync(mainProfile, `${shippedBytes}\n# outdated local edit\n`);
    fs.writeFileSync(customProfile, '# keep this custom profile\n');

    const releaseJson = path.join(outDir, 'latest.json');
    fs.writeFileSync(releaseJson, JSON.stringify({
      tag_name: TAG,
      assets: [{ name: 'install.sh', browser_download_url: `https://github.com/RobinChiam/rcstack/releases/download/${TAG}/install.sh` }],
    }));

    // Hermetic fake curl serving local packaged release artifacts.
    const fakeBin = freshDir('fake-bin');
    const fakeCurl = path.join(fakeBin, 'curl');
    fs.writeFileSync(fakeCurl, `#!/usr/bin/env bash
set -euo pipefail
out=""
url=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --output|-o) out="$2"; shift ;;
    https://*) url="$1" ;;
  esac
  shift
done
case "$url" in
  */releases/latest) cp "${releaseJson}" "$out" ;;
  */install.sh) cp "${path.join(outDir, 'install.sh')}" "$out" ;;
  */rcstack-${VERSION}.tar.gz) cp "${path.join(outDir, `rcstack-${VERSION}.tar.gz`)}" "$out" ;;
  *) echo "unexpected curl url: $url" >&2; exit 22 ;;
esac
`, { mode: 0o755 });

    const cli = path.join(home, '.local/bin/rcstack');
    const updateRes = spawnSync(cli, ['update', '--home', home], {
      encoding: 'utf8',
      env: gitEnv({ HOME: home, PATH: `${fakeBin}:${process.env.PATH}` }),
    });
    assert.equal(updateRes.status, 0, `${updateRes.stdout}\n${updateRes.stderr}`);
    assert.match(updateRes.stdout, /release-install: verified SHA-256/);

    const newMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    assert.equal(newMeta.version, VERSION);
    assert.equal(newMeta.commit_sha, commit);
    assert.equal(newMeta.source, 'release');
    assert.equal(fs.readFileSync(mainProfile, 'utf8'), shippedBytes, 'shipped profile was overwritten');
    assert.equal(fs.readFileSync(customProfile, 'utf8'), '# keep this custom profile\n', 'custom profile was preserved');

    // Second check reports already up to date.
    const upToDateRes = spawnSync(cli, ['update', '--check', '--home', home], {
      encoding: 'utf8',
      env: gitEnv({ HOME: home, PATH: `${fakeBin}:${process.env.PATH}` }),
    });
    assert.equal(upToDateRes.status, 0, `${upToDateRes.stdout}\n${upToDateRes.stderr}`);
    assert.match(upToDateRes.stdout, new RegExp(`up to date \\(${VERSION.replaceAll('.', '\\.')}\\)`));
  });

  test('script wrappers (verify, state, receipt, log) pass args verbatim via RCSTACK_HOME and fail loudly when dist is missing', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const cli = path.join(home, '.local/bin/rcstack');
    const rc = path.join(home, '.rcstack');

    const vRes = spawnSync(cli, ['verify', '--profile', path.join(rc, 'profiles', MAIN_PROFILE), '--quiet'], {
      encoding: 'utf8',
      env: gitEnv({ HOME: home, RCSTACK_HOME: rc }),
    });
    assert.equal(vRes.status, 0, `${vRes.stdout}\n${vRes.stderr}`);
    assert.match(vRes.stdout, /verify --profile: 2 checks, 2 passed, 0 failed -> PASS/);

    const repo = freshDir('wrapper-repo');
    assert.equal(spawnSync('git', ['-C', repo, 'init', '-q', '-b', 'main'], { env: gitEnv() }).status, 0);
    fs.writeFileSync(path.join(repo, 'README.md'), '# hi\n');
    assert.equal(spawnSync('git', ['-C', repo, 'add', 'README.md'], { env: gitEnv() }).status, 0);
    assert.equal(spawnSync('git', ['-C', repo, 'commit', '-q', '-m', 'init'], { env: gitEnv() }).status, 0);

    const sRes = spawnSync(cli, ['state', 'reconcile', '--repo', repo, '--runtime-dir', path.join(rc, 'runtime')], {
      encoding: 'utf8',
      env: gitEnv({ HOME: home, RCSTACK_HOME: rc }),
    });
    assert.equal(sRes.status, 0, `${sRes.stdout}\n${sRes.stderr}`);
    assert.equal(JSON.parse(sRes.stdout).in_sync, true);

    // receipt & log wrappers forward --help without swallowing flags
    const rRes = spawnSync(cli, ['receipt', '--help'], { encoding: 'utf8', env: gitEnv({ HOME: home, RCSTACK_HOME: rc }) });
    assert.equal(rRes.status, 0, `${rRes.stdout}\n${rRes.stderr}`);
    assert.match(rRes.stdout, /rc-receipt\.mjs/);

    const lRes = spawnSync(cli, ['log', '--help'], { encoding: 'utf8', env: gitEnv({ HOME: home, RCSTACK_HOME: rc }) });
    assert.equal(lRes.status, 0, `${lRes.stdout}\n${lRes.stderr}`);
    assert.match(lRes.stdout, /rc-log\.mjs/);

    // Missing dist fails loudly with exit 1
    const emptyHome = freshHome();
    const missingRes = spawnSync(cli, ['verify', '--help'], {
      encoding: 'utf8',
      env: gitEnv({ HOME: emptyHome, RCSTACK_HOME: path.join(emptyHome, '.rcstack') }),
    });
    assert.equal(missingRes.status, 1);
    assert.match(missingRes.stderr, /rcstack is not installed/);
  });

  test('rcstack status runs offline, reports version/profile/repo state and drift, and supports --check-update', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const cli = path.join(home, '.local/bin/rcstack');

    const repo = freshDir('status-repo');
    assert.equal(spawnSync('git', ['-C', repo, 'init', '-q', '-b', 'main'], { env: gitEnv() }).status, 0);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'v1\n');
    assert.equal(spawnSync('git', ['-C', repo, 'add', 'a.txt'], { env: gitEnv() }).status, 0);
    assert.equal(spawnSync('git', ['-C', repo, 'commit', '-q', '-m', 'init'], { env: gitEnv() }).status, 0);

    // Ensure no curl is invoked during default offline status
    const trapBin = freshDir('trap-curl');
    fs.writeFileSync(path.join(trapBin, 'curl'), '#!/usr/bin/env bash\necho "CURL MUST NOT RUN" >&2; exit 99\n', { mode: 0o755 });

    const stRes = spawnSync(cli, ['status', '--home', home, '--repo', repo], {
      encoding: 'utf8',
      env: gitEnv({ HOME: home, PATH: `${trapBin}:${process.env.PATH}` }),
    });
    assert.equal(stRes.status, 0, `${stRes.stdout}\n${stRes.stderr}`);
    assert.match(stRes.stdout, new RegExp(`version:\\s+${VERSION.replaceAll('.', '\\.')}`));
    assert.match(stRes.stdout, /profile:\s+local consolidated/);
    assert.match(stRes.stdout, /task state:\s+none/);

    // Open state, create drift, verify status still exits 0 and flags DRIFT
    const initRes = spawnSync(cli, [
      'state', 'init', '--repo', repo, '--runtime-dir', path.join(home, '.rcstack/runtime'),
      '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'test status',
    ], { encoding: 'utf8', env: gitEnv({ HOME: home, RCSTACK_HOME: path.join(home, '.rcstack') }) });
    assert.equal(initRes.status, 0, initRes.stderr);

    fs.writeFileSync(path.join(repo, 'a.txt'), 'dirty\n');
    const driftRes = spawnSync(cli, ['status', '--home', home, '--repo', repo], {
      encoding: 'utf8',
      env: gitEnv({ HOME: home, PATH: `${trapBin}:${process.env.PATH}` }),
    });
    assert.equal(driftRes.status, 0, `${driftRes.stdout}\n${driftRes.stderr}`);
    assert.match(driftRes.stdout, /task state:\s+TRIAGE.*DRIFT/);

    // --check-update with --release-json works cleanly
    const fixture = path.join(freshDir('status-json'), 'latest.json');
    fs.writeFileSync(fixture, JSON.stringify({
      tag_name: TAG,
      assets: [{ name: 'install.sh', browser_download_url: `https://github.com/RobinChiam/rcstack/releases/download/${TAG}/install.sh` }],
    }));
    const updRes = spawnSync(cli, ['status', '--home', home, '--repo', repo, '--check-update', '--release-json', fixture], {
      encoding: 'utf8',
      env: gitEnv({ HOME: home }),
    });
    assert.equal(updRes.status, 0, `${updRes.stdout}\n${updRes.stderr}`);
    assert.match(updRes.stdout, /rcstack update --check/);
  });

  test('rcstack doctor passes on healthy install and detects writable dist, broken links, invalid profile, and runtime remote', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const cli = path.join(home, '.local/bin/rcstack');
    const rc = path.join(home, '.rcstack');

    const okRes = spawnSync(cli, ['doctor', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(okRes.status, 0, `${okRes.stdout}\n${okRes.stderr}`);
    assert.match(okRes.stdout, /rcstack doctor: .* 0 failed -> PASS/);

    // Break 4 invariants at once: writable dist, broken harness link, invalid profile, runtime remote
    fs.chmodSync(path.join(rc, 'dist'), 0o755);
    fs.unlinkSync(path.join(home, '.cursor/skills/rc-setup'));
    fs.symlinkSync('/nonexistent/target', path.join(home, '.cursor/skills/rc-setup'));
    fs.writeFileSync(path.join(rc, 'profiles/bad.yaml'), 'not: [valid]\n');
    assert.equal(spawnSync('git', ['-C', path.join(rc, 'runtime'), 'remote', 'add', 'origin', 'https://example.invalid/r.git'], { env: gitEnv() }).status, 0);

    const badRes = spawnSync(cli, ['doctor', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(badRes.status, 1, badRes.stdout);
    assert.match(badRes.stdout, /\[FAIL\] dist directory .* is writable/);
    assert.match(badRes.stdout, /\[FAIL\] harness link misdirected: .*\.cursor\/skills\/rc-setup/);
    assert.match(badRes.stdout, /\[FAIL\] profile .*bad\.yaml failed validation/);
    assert.match(badRes.stdout, /\[FAIL\] runtime shadow git .* has configured remote/);
  });

  test('rcstack profile list, diff, and validate report precedence, backups, drift, and validation errors', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const cli = path.join(home, '.local/bin/rcstack');
    const rc = path.join(home, '.rcstack');

    const noDrift = spawnSync(cli, ['profile', 'diff', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(noDrift.status, 0, `${noDrift.stdout}\n${noDrift.stderr}`);
    assert.match(noDrift.stdout, /no drift/);

    const mainProfile = path.join(rc, 'profiles', MAIN_PROFILE);
    fs.writeFileSync(mainProfile, `${fs.readFileSync(mainProfile, 'utf8')}\n# local comment\n`);
    fs.writeFileSync(path.join(rc, 'profiles', `.${MAIN_PROFILE}.bak-20261128T000000Z`), '# backup\n');

    const listRes = spawnSync(cli, ['profile', 'list', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(listRes.status, 0, `${listRes.stdout}\n${listRes.stderr}`);
    assert.match(listRes.stdout, /rcstack-main\.yaml \(active primary\)/);
    assert.match(listRes.stdout, /\.rcstack-main\.yaml\.bak-20261128T000000Z/);

    const diffRes = spawnSync(cli, ['profile', 'diff', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(diffRes.status, 0, `${diffRes.stdout}\n${diffRes.stderr}`);
    assert.match(diffRes.stdout, /\+# local comment/);

    const valOk = spawnSync(cli, ['profile', 'validate', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(valOk.status, 0, `${valOk.stdout}\n${valOk.stderr}`);

    fs.writeFileSync(mainProfile, 'broken: [1, 2]\n');
    const valBad = spawnSync(cli, ['profile', 'validate', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(valBad.status, 1);
  });

  test('rcstack rollback validates backups, restores atomically, and rejects traversal/symlinks/invalid backups', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const cli = path.join(home, '.local/bin/rcstack');
    const rc = path.join(home, '.rcstack');
    const mainProfile = path.join(rc, 'profiles', MAIN_PROFILE);
    const shippedBytes = fs.readFileSync(mainProfile, 'utf8');

    // Create a valid local tweak and trigger --sync-shipped-profiles so a valid .bak-* is created
    const tweaked = `${shippedBytes}\n# rollback-marker\n`;
    fs.writeFileSync(mainProfile, tweaked);
    assert.equal(install(home, ['--sync-shipped-profiles']).status, 0);
    assert.equal(fs.readFileSync(mainProfile, 'utf8'), shippedBytes);

    const listRes = spawnSync(cli, ['rollback', '--list', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(listRes.status, 0, listRes.stderr);
    assert.match(listRes.stdout, /\.rcstack-main\.yaml\.bak-/);

    // Dry-run changes nothing
    const dryRes = spawnSync(cli, ['rollback', '--latest', '--dry-run', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(dryRes.status, 0, dryRes.stderr);
    assert.equal(fs.readFileSync(mainProfile, 'utf8'), shippedBytes);

    // Path traversal and invalid backup are rejected
    const travRes = spawnSync(cli, ['rollback', '--profile', '../etc/passwd', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(travRes.status, 1);
    assert.match(travRes.stderr, /invalid backup filename/);

    const badBak = '.rcstack-main.yaml.bak-20261128T000001Z';
    fs.writeFileSync(path.join(rc, 'profiles', badBak), 'broken: [1]\n');
    const badRes = spawnSync(cli, ['rollback', '--profile', badBak, '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(badRes.status, 1);
    assert.match(badRes.stderr, /failed profile validation/);
    fs.unlinkSync(path.join(rc, 'profiles', badBak));

    // Real rollback restores tweaked profile
    const okRes = spawnSync(cli, ['rollback', '--latest', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(okRes.status, 0, `${okRes.stdout}\n${okRes.stderr}`);
    assert.equal(fs.readFileSync(mainProfile, 'utf8'), tweaked);
  });

  test('rcstack uninstall removes only dist-targeted links, preserves profiles/runtime by default, and supports purge flags', () => {
    const home = freshHome();
    assert.equal(install(home).status, 0);
    const cli = path.join(home, '.local/bin/rcstack');
    const rc = path.join(home, '.rcstack');

    // Place an unrelated symlink in one harness dir to verify uninstall never touches it
    const otherLink = path.join(home, '.cursor/skills/rc-setup');
    fs.unlinkSync(otherLink);
    fs.symlinkSync('/tmp/unrelated-skill', otherLink);

    const before = snapshot(home);
    const dryRes = spawnSync(cli, ['uninstall', '--dry-run', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(dryRes.status, 0, dryRes.stderr);
    assert.deepEqual(snapshot(home), before, 'uninstall --dry-run changes nothing');

    const res = spawnSync(cli, ['uninstall', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    assert.equal(fs.existsSync(path.join(rc, 'dist')), false, 'dist removed');
    assert.equal(fs.existsSync(path.join(rc, 'install-meta.json')), false, 'install-meta.json removed');
    assert.equal(fs.existsSync(path.join(home, '.local/bin/rcstack')), false, 'CLI symlink removed');
    assert.equal(fs.readlinkSync(otherLink), '/tmp/unrelated-skill', 'unrelated symlink preserved');
    assert.equal(fs.existsSync(path.join(rc, 'profiles', MAIN_PROFILE)), true, 'profiles preserved by default');
    assert.equal(fs.existsSync(path.join(rc, 'runtime/.git')), true, 'runtime preserved by default');

    // Re-install and test --purge-profiles --purge-runtime
    fs.unlinkSync(otherLink);
    assert.equal(install(home).status, 0);
    const purgeRes = spawnSync(cli, ['uninstall', '--purge-profiles', '--purge-runtime', '--home', home], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(purgeRes.status, 0, purgeRes.stderr);
    assert.equal(fs.existsSync(path.join(rc, 'profiles')), false, 'profiles purged');
    assert.equal(fs.existsSync(path.join(rc, 'runtime')), false, 'runtime purged');

    // Non-rcstack directory with a dist/ folder is refused and left untouched (M2)
    assert.equal(install(home).status, 0);
    const fakeApp = freshDir('non-rcstack-app');
    fs.mkdirSync(path.join(fakeApp, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(fakeApp, 'dist/bundle.js'), 'console.log(1);\n');
    const refuseRes = spawnSync(cli, ['uninstall', '--home', home, '--rcstack-home', fakeApp], { encoding: 'utf8', env: gitEnv({ HOME: home }) });
    assert.equal(refuseRes.status, 1);
    assert.match(refuseRes.stderr, /does not appear to be an rcstack installation/);
    assert.equal(fs.existsSync(path.join(fakeApp, 'dist/bundle.js')), true, 'non-rcstack dist/ was NOT deleted');
  });

  test('rcstack uninstall decides link ownership by where a link resolves, not by its text', () => {
    const { home, rc, dist, run } = shellFixture();
    const outside = path.join(rc, 'mine');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'SKILL.md'), 'mine\n');
    const alias = path.join(home, 'alias');
    fs.symlinkSync(rc, alias);
    const at = (harness, skill) => path.join(home, harness, 'skills', skill);
    const relink = (link, target) => { fs.unlinkSync(link); fs.symlinkSync(target, link); };
    const relative = target => path.relative(fs.realpathSync(path.join(home, '.gemini/skills')), target);
    const foreign = {
      'climbs out of dist': [at('.agents', 'rc-router'), `${dist}/../mine`],
      'the same target, plain': [at('.agents', 'rc-setup'), outside],
      'climbs out to a file': [at('.agents', 'rc-init'), `${dist}/skills/../../mine/SKILL.md`],
      'climbs out, target missing': [at('.agents', 'rc-doctor'), `${dist}/../gone`],
      'climbs through a missing part': [at('.agents', 'rc-retro'), `${dist}/gone/../../mine`],
      'a sibling sharing the prefix': [at('.claude', 'rc-router'), `${dist}-old/skills/rc-router`],
      'a loop': [at('.claude', 'rc-setup'), at('.claude', 'rc-setup')],
      'relative, outside': [at('.gemini', 'rc-router'), relative(outside)],
    };
    const owned = {
      'dangling, inside dist': [at('.codex', 'rc-router'), `${dist}/skills/removed`],
      'through another name for the runtime': [at('.codex', 'rc-setup'), `${alias}/dist/skills/rc-setup`],
      'through another name, dangling': [at('.codex', 'rc-init'), `${alias}/dist/skills/removed`],
      'extra separators and dots': [at('.codex', 'rc-doctor'), `${dist}//skills/./../skills/rc-doctor/`],
      'relative, inside': [at('.gemini', 'rc-setup'), relative(path.join(dist, 'skills/rc-setup'))],
      'through a link that is not ours': [at('.gemini', 'rc-init'), path.join(home, 'hop')],
    };
    fs.symlinkSync(path.join(dist, 'skills/rc-init'), path.join(home, 'hop'));
    for (const [link, target] of [...Object.values(foreign), ...Object.values(owned)]) relink(link, target);

    const before = { home: snapshot(home), rc: snapshot(rc) };
    const planned = 26 - Object.keys(foreign).length;
    const check = (res, verb) => {
      assert.equal(res.status, 0, res.stdout + res.stderr);
      for (const [label, [link, target]] of Object.entries(foreign)) {
        assert.ok(res.stdout.includes(`  skip ${link} (points outside ${dist}: ${target})\n`), `${label}\n${res.stdout}`);
      }
      for (const [label, [link, target]] of Object.entries(owned)) {
        assert.ok(res.stdout.includes(`${verb} remove symlink ${link} -> ${target}\n`), `${label}\n${res.stdout}`);
      }
      assert.ok(res.stdout.includes(`(${planned} symlink(s) `), res.stdout);
    };
    check(run(['uninstall', '--dry-run']), '[dry-run] would');
    assert.deepEqual({ home: snapshot(home), rc: snapshot(rc) }, before, 'the preview changes nothing');

    check(run(['uninstall']), '->');
    const left = HARNESSES.flatMap(harness => fs.readdirSync(path.join(home, harness, 'skills')).map(skill => at(harness, skill)));
    assert.deepEqual(left.sort(), Object.values(foreign).map(([link]) => link).sort(), 'only the links that are not ours remain');
    for (const [link, target] of Object.values(foreign)) assert.equal(fs.readlinkSync(link), target);
    assert.equal(fs.readFileSync(path.join(outside, 'SKILL.md'), 'utf8'), 'mine\n');
    assert.equal(fs.existsSync(dist), false);
    assert.deepEqual(fs.readdirSync(rc).sort(), ['mine', 'profiles', 'runtime']);
    assert.ok(fs.lstatSync(alias).isSymbolicLink() && fs.lstatSync(path.join(home, 'hop')).isSymbolicLink(), 'intermediate links are not ours');
  });

  test('doctor and uninstall treat every spelling of one runtime alike and refuse a linked root in all of them', () => {
    const { home, rc, run } = shellFixture(); // Commands run in home.
    const relative = path.relative(home, rc);
    const spellings = root => [`${root}/`, `${root}//`, `${root}/.`, `${root}/./`, `${root}/profiles/..`, `/${root}`,
      root.replace(/\/([^/]+)$/, '//$1'), path.relative(home, root), `./${path.relative(home, root)}/`];
    const state = () => ({ home: snapshot(home), rc: snapshot(rc) });
    const link = path.join(home, 'linked-runtime');
    fs.symlinkSync(rc, link);
    const before = state();
    for (const command of [['doctor'], ['uninstall', '--dry-run']]) {
      const plain = run([...command, '--rcstack-home', rc]);
      assert.equal(plain.status, 0, plain.stdout + plain.stderr);
      assert.match(plain.stdout, command[0] === 'doctor' ? / 0 failed -> PASS/ : /\(26 symlink\(s\) planned\)/);
      for (const spelling of spellings(rc)) {
        const res = run([...command, '--rcstack-home', spelling]);
        assert.equal(res.status, 0, `${command} ${spelling}\n${res.stdout}${res.stderr}`);
        assert.equal(res.stdout, plain.stdout, `${command} ${spelling}`);
      }
      assert.equal(run(command, { RCSTACK_HOME: `${rc}/` }).stdout, plain.stdout, `${command} through RCSTACK_HOME`);
    }
    for (const spelling of [link, ...spellings(link)]) {
      for (const args of [['--dry-run'], ['--purge-profiles', '--purge-runtime']]) {
        const res = run(['uninstall', ...args, '--rcstack-home', spelling]);
        assert.equal(res.status, 1, `${spelling}\n${res.stdout}`);
        assert.equal(res.stderr, `rcstack: error: refusing to uninstall symlinked rcstack home: ${link}\n`);
        assert.equal(res.stdout, '');
        assert.deepEqual(state(), before, `${spelling}: nothing was removed`);
      }
    }

    // ".." behind a link or a missing directory names another place than its text does.
    const elsewhere = freshDir('elsewhere');
    fs.mkdirSync(path.join(elsewhere, 'one/two/three'), { recursive: true });
    fs.symlinkSync(path.join(elsewhere, 'one/two/three'), path.join(home, 'hop'));
    const withHop = state();
    for (const spelling of [`${home}/hop/../${relative}`, `${home}/missing/../${relative}`, `hop/../${relative}`]) {
      for (const command of [['doctor'], ['uninstall', '--dry-run'], ['uninstall']]) {
        const res = run([...command, '--rcstack-home', spelling]);
        assert.equal(res.status, 1, `${command} ${spelling}\n${res.stdout}`);
        assert.match(res.stderr, /ambiguous rcstack home/);
        assert.equal(res.stdout, '');
        assert.deepEqual(state(), withHop, `${command} ${spelling}`);
      }
    }
  });

  test('doctor and uninstall agree on an installation reached through a linked parent directory', () => {
    const { home, rc, dist, run } = shellFixture();
    const linkTo = target => {
      const link = path.join(freshDir('linked-parent'), 'link');
      fs.symlinkSync(target, link);
      return link;
    };
    const local = path.join(home, '.rcstack'); // The default runtime under a linked --home.
    const viaRuntime = ['--rcstack-home', path.join(linkTo(path.dirname(rc)), path.basename(rc))];
    const expectHealthy = (args, env) => {
      const doctor = run(['doctor', ...args], env);
      assert.equal(doctor.status, 0, `${args}\n${doctor.stdout}${doctor.stderr}`);
      assert.match(doctor.stdout, /8 checks, 8 passed, 0 failed -> PASS/);
      const plan = run(['uninstall', '--dry-run', ...args], env);
      assert.equal(plan.status, 0, plan.stderr);
      assert.match(plan.stdout, /\(26 symlink\(s\) planned\)/);
    };
    expectHealthy(viaRuntime);
    expectHealthy(viaRuntime.concat('--home', linkTo(home)));

    // Links that lead anywhere else are still reported, by both commands and through the same path.
    const other = shellFixture();
    const at = (harness, skill) => path.join(home, harness, 'skills', skill);
    const relink = (link, target) => { fs.unlinkSync(link); fs.symlinkSync(target, link); };
    const wrong = [
      [at('.agents', 'rc-router'), path.join(other.dist, 'skills/rc-router')], // Another distribution.
      [at('.codex', 'rc-init'), '/nonexistent/target'],
      [path.join(home, '.local/bin/rcstack'), path.join(other.dist, 'bin/rcstack')],
    ];
    const swapped = [at('.claude', 'rc-setup'), path.join(dist, 'skills/rc-init')]; // Ours, but another skill.
    for (const [link, target] of [...wrong, swapped]) relink(link, target);
    const bad = run(['doctor', ...viaRuntime]);
    assert.equal(bad.status, 1, bad.stdout);
    for (const [link, target] of [...wrong, swapped]) assert.ok(bad.stdout.includes(`link misdirected: ${link} -> ${target} (`), `${link}\n${bad.stdout}`);
    assert.equal(bad.stdout.match(/\[FAIL\]/g).length, 4, bad.stdout);
    assert.match(run(['uninstall', '--dry-run', ...viaRuntime]).stdout, /\(23 symlink\(s\) planned\)/);

    // The runtime root itself may not be a link, whatever its entries resolve to.
    for (const [link, target] of [...wrong, swapped]) {
      relink(link, path.join(dist, link.endsWith('bin/rcstack') ? 'bin/rcstack' : `skills/${path.basename(link)}`));
    }
    fs.symlinkSync(rc, local);
    const relinkAll = root => {
      for (const harness of HARNESSES) for (const skill of SKILLS) relink(at(harness, skill), path.join(root, 'dist/skills', skill));
      relink(path.join(home, '.local/bin/rcstack'), path.join(root, 'dist/bin/rcstack'));
    };
    const expectRefused = () => {
      for (const [args, env] of [[[], { RCSTACK_HOME: '' }], ...[local, `${local}/`, `${local}//.`, path.relative(home, local)].map(root => [['--rcstack-home', root], {}])]) {
        const doctor = run(['doctor', ...args], env);
        assert.equal(doctor.status, 1, `${args}\n${doctor.stdout}`);
        assert.ok(doctor.stdout.includes(`[FAIL] rcstack home ${local} is a symbolic link`), doctor.stdout);
        assert.match(doctor.stdout, / 1 failed -> FAIL/);
        const plan = run(['uninstall', '--dry-run', ...args], env);
        assert.equal(plan.status, 1, plan.stdout);
        assert.match(plan.stderr, /refusing to uninstall symlinked rcstack home/);
      }
    };
    relinkAll(local);
    expectRefused(); // Every link is spelled exactly as doctor expects it.
    expectHealthy(['--rcstack-home', rc]); // The way out that doctor names.
    relinkAll(rc);
    expectRefused(); // Every link names the directory behind the linked root.
    relinkAll(local);
    fs.unlinkSync(local);
    fs.renameSync(rc, local);
    fs.symlinkSync(local, rc); // Keeps the command this fixture runs reachable.
    expectHealthy(['--home', linkTo(home)], { RCSTACK_HOME: '' });

    // A second hard link outside dist is not the installed command, although it is the same file.
    const twin = path.join(freshDir('hard-link'), 'rcstack');
    const command = path.join(home, '.local/bin/rcstack');
    fs.linkSync(path.join(local, 'dist/bin/rcstack'), twin);
    relink(command, twin);
    assert.ok(run(['doctor'], { RCSTACK_HOME: '' }).stdout.includes(`link misdirected: ${command} -> ${twin} (`));
  });

  test('rcstack uninstall removes every owned link whichever way the runtime is spelled', () => {
    for (const spell of [rc => `${rc}/`, (rc, home) => path.relative(home, rc), rc => `${rc}//.`]) {
      const { home, rc, dist, run } = shellFixture();
      const other = path.join(home, '.cursor/skills/rc-setup');
      fs.unlinkSync(other);
      fs.symlinkSync('/tmp/unrelated-skill', other);
      const res = run(['uninstall', '--rcstack-home', spell(rc, home)]);
      assert.equal(res.status, 0, res.stdout + res.stderr);
      assert.match(res.stdout, /complete \(25 symlink\(s\) removed\)/);
      const left = HARNESSES.flatMap(harness => fs.readdirSync(path.join(home, harness, 'skills')).map(skill => path.join(home, harness, 'skills', skill)));
      assert.deepEqual(left, [other], 'only the unrelated link remains');
      assert.equal(fs.existsSync(dist), false);
      assert.deepEqual(fs.readdirSync(rc).sort(), ['profiles', 'runtime']);
    }
  });
});

describe('source-only root /tools/ exclusion in install and release packaging (DEC-029)', () => {
  test('adversarial local root tools/ has no effect on install --dry-run, promotion, or release archive contents', () => {
    const { repo } = createTaggedRepo(TAG, (dir) => {
      // Ensure local root tools/ is gitignored by the shipped .gitignore and never committed.
      assert.match(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), /^\/tools\/$/m);
    });

    // Populate adversarial local root tools/ after committing and tagging the fixture repo.
    const toolsDir = path.join(repo, 'tools');
    fs.mkdirSync(path.join(toolsDir, 'playbooks/engineering'), { recursive: true });
    fs.writeFileSync(path.join(toolsDir, 'local-helper.py'), 'print("local")\n');
    fs.writeFileSync(path.join(toolsDir, 'playbooks/engineering/bad.md'), 'not a playbook\n');
    fs.writeFileSync(path.join(toolsDir, 'package.json'), '{"dependencies":{"left-pad":"1"}}\n');
    fs.symlinkSync(SANDBOX, path.join(toolsDir, 'escape-link'));

    // 1. install.sh --dry-run and real local promotion both succeed cleanly and exclude tools/.
    const home = freshHome();
    const dry = install(home, ['--dry-run'], { script: path.join(repo, 'adapters/install.sh') });
    assert.equal(dry.status, 0, dry.out);
    assert.match(dry.stdout, /uncommitted changes: false/, 'gitignored root /tools/ does not dirty repo status');

    const promoted = install(home, ['--from-local'], { script: path.join(repo, 'adapters/install.sh') });
    assert.equal(promoted.status, 0, promoted.out);
    const rc = path.join(home, '.rcstack');
    const meta = JSON.parse(fs.readFileSync(path.join(rc, 'install-meta.json'), 'utf8'));
    assert.equal(meta.version, VERSION);
    assert.equal(meta.dirty, false);
    assert.equal(
      snapshot(rc).some((entry) => /local-helper\.py|escape-link|^dist\/tools/.test(entry)),
      false,
      'nothing from local root tools/ reached dist/',
    );

    // 2. build-release.sh packages the temporary tagged fixture cleanly and excludes root tools/.
    const outDir = freshDir('release-v035-out');
    const buildRes = spawnSync(
      'bash',
      [path.join(repo, 'adapters/build-release.sh'), '--tag', TAG, '--out-dir', outDir, '--source-repo', repo],
      { encoding: 'utf8', env: gitEnv() },
    );
    assert.equal(buildRes.status, 0, `${buildRes.stdout}\n${buildRes.stderr}`);
    const archive = path.join(outDir, `rcstack-${VERSION}.tar.gz`);
    assert.equal(fs.existsSync(archive), true);
    const listing = spawnSync('tar', ['-tzf', archive], { encoding: 'utf8', env: gitEnv() });
    assert.equal(listing.status, 0, listing.stderr);
    assert.doesNotMatch(listing.stdout, /\/tools\//, 'release archive excludes root tools/');
    assert.match(listing.stdout, /skills\/rc-router\/playbooks\/engineering\/tool-iterate\.md/);
    assert.match(listing.stdout, /skills\/rc-router\/playbooks\/engineering\/tradeoff-review\.md/);
    assert.match(listing.stdout, /skills\/rc-router\/playbooks\/engineering\/artifact-build\.md/);
    assert.match(listing.stdout, /skills\/rc-router\/playbooks\/research\/behavior-to-spec\.md/);
    assert.match(listing.stdout, /skills\/rc-router\/playbooks\/research\/acquire-taste\.md/);
    assert.match(listing.stdout, /skills\/rc-router\/playbooks\/research\/consensus\.md/);
  });
});

describe('custom root artifacts/ exclusion in install and release packaging (DEC-033, AC3)', () => {
  test('hostile custom root artifacts/ is excluded from installed dist/ and release archives while shipping v0.3.6 playbooks', () => {
    const { repo } = createTaggedRepo(TAG, (dir) => {
      // Populate hostile custom root artifacts/ before committing and tagging so even tracked custom root artifacts stay outside release packaging.
      const artifactsDir = path.join(dir, 'artifacts');
      fs.mkdirSync(path.join(artifactsDir, 'retry-explainer'), { recursive: true });
      fs.mkdirSync(path.join(artifactsDir, 'playbooks/engineering'), { recursive: true });
      fs.writeFileSync(path.join(artifactsDir, 'README.md'), '# Custom Artifacts\n');
      fs.writeFileSync(path.join(artifactsDir, 'retry-explainer/index.html'), '<!doctype html><title>Explainer</title>\n');
      fs.writeFileSync(path.join(artifactsDir, 'playbooks/engineering/bad.md'), 'not a playbook\n');
      fs.writeFileSync(path.join(artifactsDir, 'package.json'), '{"dependencies":{"left-pad":"1"}}\n');
      fs.symlinkSync(SANDBOX, path.join(artifactsDir, 'escape-link'));
    }, { forceAdd: ['artifacts'] });

    const tracked = spawnSync('git', ['-C', repo, 'ls-files', '--error-unmatch', 'artifacts/README.md'], { encoding: 'utf8', env: gitEnv() });
    assert.equal(tracked.status, 0, 'packaging fixture must contain explicitly tracked root artifacts');
    const ignoredByRule = spawnSync('git', ['-C', repo, 'check-ignore', '--no-index', '-q', 'artifacts/README.md'], { encoding: 'utf8', env: gitEnv() });
    assert.equal(ignoredByRule.status, 0, 'root ignore rule exists even though fixture content was force-added');

    // 1. install.sh --dry-run and real local promotion succeed and exclude artifacts/.
    const home = freshHome();
    const dry = install(home, ['--dry-run'], { script: path.join(repo, 'adapters/install.sh') });
    assert.equal(dry.status, 0, dry.out);

    const promoted = install(home, ['--from-local'], { script: path.join(repo, 'adapters/install.sh') });
    assert.equal(promoted.status, 0, promoted.out);
    const rc = path.join(home, '.rcstack');
    assert.equal(
      snapshot(rc).some((entry) => /^dist\/artifacts|retry-explainer|escape-link/.test(entry)),
      false,
      'nothing from custom root artifacts/ reached dist/',
    );
    assert.equal(fs.existsSync(path.join(rc, 'dist/skills/rc-router/playbooks/engineering/artifact-build.md')), true);
    assert.equal(fs.existsSync(path.join(rc, 'dist/skills/rc-router/playbooks/research/acquire-taste.md')), true);
    assert.equal(fs.existsSync(path.join(rc, 'dist/skills/rc-router/playbooks/research/consensus.md')), true);

    // 2. build-release.sh packages the tagged fixture cleanly, excludes root artifacts/, and includes the 3 new playbooks.
    const outDir = freshDir('release-v036-out');
    const buildRes = spawnSync(
      'bash',
      [path.join(repo, 'adapters/build-release.sh'), '--tag', TAG, '--out-dir', outDir, '--source-repo', repo],
      { encoding: 'utf8', env: gitEnv() },
    );
    assert.equal(buildRes.status, 0, `${buildRes.stdout}\n${buildRes.stderr}`);
    const archive = path.join(outDir, `rcstack-${VERSION}.tar.gz`);
    assert.equal(fs.existsSync(archive), true);
    const listing = spawnSync('tar', ['-tzf', archive], { encoding: 'utf8', env: gitEnv() });
    assert.equal(listing.status, 0, listing.stderr);
    assert.doesNotMatch(listing.stdout, /(?:^|\/)artifacts\//, 'release archive excludes custom root artifacts/');
    assert.match(listing.stdout, /skills\/rc-router\/playbooks\/engineering\/artifact-build\.md/);
    assert.match(listing.stdout, /skills\/rc-router\/playbooks\/research\/acquire-taste\.md/);
    assert.match(listing.stdout, /skills\/rc-router\/playbooks\/research\/consensus\.md/);
  });
});

test('installation metadata fields cannot shift into one another in shell diagnostics', () => {
  const { rc, run } = shellFixture();
  const file = path.join(rc, 'install-meta.json');
  const valid = JSON.parse(fs.readFileSync(file, 'utf8'));
  const write = (meta) => fs.writeFileSync(file, JSON.stringify(meta));
  assert.equal(run(['doctor']).status, 0);
  for (const change of [
    { commit_sha: undefined }, { commit_sha: '' }, { commit_sha: 22 }, { source: undefined },
    { source: 'local\tother' }, { version: '9.8.7\ninvalid' }, { version: ' ' }, { version: undefined },
  ]) {
    write({ ...valid, ...change });
    const doctor = run(['doctor']);
    assert.equal(doctor.status, 1, JSON.stringify(change) + doctor.stdout);
    assert.match(doctor.stdout, /\[FAIL\] install-meta.json/);
    for (const cmd of ['status', 'version']) {
      const result = run([cmd]);
      assert.equal(result.status, 1, cmd + ' ' + result.stdout);
      assert.match(result.stderr, /invalid.*(install|metadata)|install.*invalid/);
    }
  }
  for (const source of ['local', 'release']) {
    write({ ...valid, source, dirty: undefined });
    const status = run(['status']);
    assert.equal(status.status, 0, status.stderr);
    assert.ok(status.stdout.includes(source + ', commit ' + valid.commit_sha + ', dirty: unknown'));
    assert.equal(run(['doctor']).status, 0);
  }
  const release = path.join(rc, 'latest.json');
  fs.writeFileSync(release, JSON.stringify({
    tag_name: 'v9.8.7',
    assets: [{ name: 'install.sh', browser_download_url: 'https://github.com/RobinChiam/rcstack/releases/download/v9.8.7/install.sh' }],
  }));
  const check = ['update', '--check', '--rcstack-home', rc, '--release-json', release];
  assert.match(run(check).stdout, /up to date/);
  write({ ...valid, source: 'invalid' });
  for (const args of [check, ['uninstall', '--dry-run'], ['status'], ['version'], ['doctor']]) {
    const result = run(args);
    assert.equal(result.status, 1, args.join(' ') + result.stdout);
  }
  write({ ...valid, commit_sha: 'unknown' });
  assert.equal(run(['doctor']).status, 0, 'local archive without Git metadata');
});

test('installation metadata cannot turn an uncomparable version into an automatic update', () => {
  const { rc, run } = shellFixture();
  const file = path.join(rc, 'install-meta.json');
  const valid = JSON.parse(fs.readFileSync(file, 'utf8'));
  const release = path.join(rc, 'older.json');
  fs.writeFileSync(release, JSON.stringify({
    tag_name: 'v9.8.6',
    assets: [{ name: 'install.sh', browser_download_url: 'https://github.com/RobinChiam/rcstack/releases/download/v9.8.6/install.sh' }],
  }));
  const update = mode => run(['update', mode, '--rcstack-home', rc, '--release-json', release]);
  const write = extra => fs.writeFileSync(file, JSON.stringify({ ...valid, ...extra }));
  assert.match(update('--check').stdout, /ahead/);
  assert.match(update('--dry-run').stdout, /ahead.*--force/);
  for (const version of ['unknown', 'none', 'symlink', 'invalid', ' 9.8.7', '9.8.7 ', 'corrupt', '9.8.7-local']) {
    write({ version });
    for (const mode of ['--check', '--dry-run']) {
      const result = update(mode);
      assert.equal(result.status, 1, version + ' ' + result.stdout);
      assert.match(result.stderr, /invalid|cannot compare/i);
      assert.doesNotMatch(result.stdout, /update available|would run install/);
    }
    if (version !== 'corrupt' && version !== '9.8.7-local') {
      for (const command of ['version', 'status', 'doctor']) assert.equal(run([command]).status, 1, version);
    }
  }
  for (const extra of [{ dirty: 'false' }, { source: 'release', commit_sha: 'unknown' }]) {
    write(extra);
    assert.equal(run(['doctor']).status, 1);
    assert.equal(update('--dry-run').status, 1);
  }
  write({ commit_sha: 'unknown', dirty: true });
  assert.match(run(['status']).stdout, /local, commit unknown, dirty: true/);
  assert.match(run(['version']).stdout, /local, commit unknown/);
  assert.match(update('--check').stdout, /ahead/);
  write({ version: '9.8.7-local' });
  for (const command of ['version', 'doctor', 'status']) {
    const result = run([command]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /9\.8\.7-local/);
  }
  fs.renameSync(file, file + '.saved');
  assert.match(run(['version']).stdout, /not installed/);
  assert.match(update('--check').stdout, /installed:\s+none/);
  fs.symlinkSync(file + '.saved', file);
  assert.equal(run(['version']).status, 1);
  assert.equal(update('--dry-run').status, 1);
});

test('installation metadata distinguishes a missing file from a directory or pipe', () => {
  const { rc, run } = shellFixture();
  const file = path.join(rc, 'install-meta.json');
  fs.unlinkSync(file);
  const release = path.join(rc, 'current.json');
  fs.writeFileSync(release, JSON.stringify({
    tag_name: 'v9.8.6',
    assets: [{ name: 'install.sh', browser_download_url: 'https://github.com/RobinChiam/rcstack/releases/download/v9.8.6/install.sh' }],
  }));
  const update = mode => run(['update', mode, '--rcstack-home', rc, '--release-json', release]);
  assert.match(run(['version']).stdout, /not installed/);
  for (const kind of ['directory', 'fifo']) {
    if (kind === 'directory') fs.mkdirSync(file);
    else assert.equal(spawnSync('mkfifo', [file], { env: gitEnv() }).status, 0);
    for (const result of [run(['version']), update('--check'), update('--dry-run')]) {
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stderr, /invalid install metadata/);
      assert.doesNotMatch(result.stdout, /update available|would run install/);
    }
    if (kind === 'directory') fs.rmdirSync(file);
    else fs.unlinkSync(file);
  }
});

test('doctor requires a successful remote check on the actual shadow repository', () => {
  const { rc, run } = shellFixture();
  const runtime = path.join(rc, 'runtime');
  const git = path.join(runtime, '.git');
  const saved = path.join(rc, 'saved-git');
  assert.equal(run(['doctor']).status, 0);
  const withRemote = run(['doctor'], {
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'remote.fixture.url', GIT_CONFIG_VALUE_0: 'https://example.invalid/repo',
  });
  assert.equal(withRemote.status, 1, withRemote.stdout);
  assert.match(withRemote.stdout, /has configured remote.*fixture/);
  fs.renameSync(git, saved);
  fs.mkdirSync(git);
  for (const parent of [false, true]) {
    if (parent) {
      const init = spawnSync('git', ['init', '-q', '-b', 'fixture', rc], { encoding: 'utf8', env: gitEnv({ HOME: rc }) });
      assert.equal(init.status, 0, init.stderr);
    }
    const before = snapshot(runtime);
    const broken = run(['doctor']);
    assert.equal(broken.status, 1, broken.stdout);
    assert.match(broken.stdout, /\[FAIL\] runtime shadow git/);
    assert.doesNotMatch(broken.stdout, /initialized with no remotes/);
    assert.deepEqual(snapshot(runtime), before);
  }
  fs.rmdirSync(git);
  fs.renameSync(saved, git);
  assert.equal(run(['doctor']).status, 0);
});

test('doctor checks the exact visible and hidden skill names', () => {
  const { dist, run } = shellFixture();
  const dir = path.join(dist, 'skills');
  assert.equal(run(['doctor']).status, 0);
  for (const name of ['.extra', '..extra', 'extra', 'rc-router rc-setup']) {
    const entry = path.join(dir, name);
    fs.mkdirSync(entry);
    const before = snapshot(dist);
    const broken = run(['doctor']);
    assert.equal(broken.status, 1, name + ' ' + broken.stdout);
    assert.match(broken.stdout, /\[FAIL\] dist\/skills invalid/);
    assert.ok(broken.stdout.includes(name));
    assert.deepEqual(snapshot(dist), before);
    fs.rmdirSync(entry);
  }
  const extra = path.join(dir, '.unknown');
  fs.writeFileSync(extra, 'extra file');
  assert.equal(run(['doctor']).status, 1);
  fs.unlinkSync(extra);
  assert.equal(run(['doctor']).status, 0);
});

test('doctor rejects links inside the installed skills instead of following them', () => {
  const { rc, dist, run } = shellFixture();
  const outside = path.join(rc, 'outside');
  copyTree(path.join(dist, 'skills'), outside); // Valid skills, so only the link itself is wrong.
  const healthy = run(['doctor']);
  assert.equal(healthy.status, 0, healthy.stdout);
  const playbook = 'rc-router/playbooks/TEMPLATE.md';
  for (const [name, target, throughLinks] of [
    ['rc-doctor', path.join(outside, 'rc-doctor'), 5],
    ['rc-setup', 'rc-doctor', 5], // Stays inside dist, but it is another skill.
    ['rc-init/SKILL.md', path.join(outside, 'rc-init/SKILL.md'), 0],
    [playbook, path.join(outside, playbook), 0],
    ['rc-router/playbooks', path.join(outside, 'rc-router/playbooks'), 0],
    ['.', outside, 25],
  ]) {
    const entry = path.join(dist, 'skills', name); // '.' is the whole directory.
    fs.chmodSync(dist, 0o755);
    fs.renameSync(entry, `${rc}/moved`);
    fs.symlinkSync(target, entry);
    fs.chmodSync(dist, 0o555);
    const before = snapshot(rc);
    const res = run(['doctor']);
    assert.equal(res.status, 1, `${name}\n${res.stdout}`);
    const reason = name === '.' ? `${dist}/skills is a symbolic link` : `symbolic link "${name}"`;
    assert.ok(res.stdout.includes(`[FAIL] dist/skills invalid: ${reason} (fix: `), `${name}\n${res.stdout}`);
    assert.equal((res.stdout.match(/\[FAIL\] harness link leads through a symbolic link inside dist: /g) ?? []).length, throughLinks, res.stdout);
    assert.equal(res.stdout.includes('all 25 harness skill symlinks point cleanly'), throughLinks === 0, res.stdout);
    assert.deepEqual(snapshot(rc), before, `${name}: doctor changes nothing`);
    fs.chmodSync(dist, 0o755);
    fs.unlinkSync(entry);
    fs.renameSync(`${rc}/moved`, entry);
    fs.chmodSync(dist, 0o555);
  }
  // A link with nothing behind it, and a link that loops back into the tree.
  const loop = path.join(dist, 'skills/rc-retro/loop');
  fs.symlinkSync('..', loop);
  assert.match(run(['doctor']).stdout, /dist\/skills invalid: symbolic link "rc-retro\/loop" \(fix/);
  fs.unlinkSync(loop);
  const document = path.join(dist, 'skills/rc-retro/SKILL.md');
  const text = fs.readFileSync(document);
  fs.unlinkSync(document);
  fs.symlinkSync('/nonexistent/SKILL.md', document);
  assert.match(run(['doctor']).stdout, /dist\/skills invalid: missing rc-retro\/SKILL\.md; symbolic link "rc-retro\/SKILL\.md"/);
  fs.unlinkSync(document);
  fs.writeFileSync(document, text);
  assert.equal(run(['doctor']).stdout, healthy.stdout);
});

test('profile diff returns failure on comparison errors but succeeds for ordinary changes', () => {
  const { rc, dist, run } = shellFixture();
  const shipped = path.join(dist, 'defaults/profiles', MAIN_PROFILE);
  const original = fs.readFileSync(shipped);
  const args = ['profile', 'diff'];
  const equal = run(args);
  assert.equal(equal.status, 0);
  assert.equal(equal.stderr, '');
  assert.match(equal.stdout, /no drift/);
  const file = path.join(rc, 'profiles', MAIN_PROFILE);
  fs.appendFileSync(file, '\n# local change\n');
  const before = fs.readFileSync(file);
  const changed = run(args);
  assert.equal(changed.status, 0);
  assert.equal(changed.stderr, '');
  assert.match(changed.stdout, /\+# local change/);
  fs.writeFileSync(file, original.subarray(0, original.length - 5));
  const shorter = run(args);
  assert.equal(shorter.status, 0);
  assert.equal(shorter.stderr, '');
  assert.match(shorter.stdout, /^--- /);
  fs.writeFileSync(file, before);
  const bin = freshDir('comparison-bin');
  fs.writeFileSync(path.join(bin, 'diff'), '#!/bin/sh\necho "comparison failed" >&2\nexit 2\n', { mode: 0o755 });
  const failed = run(args, { PATH: bin + path.delimiter + process.env.PATH });
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /comparison failed/);
  assert.doesNotMatch(failed.stdout, /no drift/);
  assert.deepEqual(fs.readFileSync(file), before);
  const cmpBin = freshDir('cmp-bin');
  fs.writeFileSync(path.join(cmpBin, 'cmp'), '#!/bin/sh\necho "cmp read failed" >&2\nexit 2\n', { mode: 0o755 });
  const cmpFailed = run(args, { PATH: cmpBin + path.delimiter + process.env.PATH });
  assert.equal(cmpFailed.status, 1, cmpFailed.stderr);
  assert.match(cmpFailed.stderr, /cmp read failed/);
  assert.doesNotMatch(cmpFailed.stdout, /no drift|\+# local change/);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(fs.readFileSync(shipped), original);
});

test('profile validate refuses links and special files at once, named or discovered', () => {
  const { home, rc, dist, run } = shellFixture();
  const profiles = path.join(rc, 'profiles');
  const outside = path.join(freshDir('valid-profile'), 'valid.yaml');
  fs.copyFileSync(path.join(profiles, MAIN_PROFILE), outside);
  const pipe = file => assert.equal(spawnSync('mkfifo', [file], { env: gitEnv() }).status, 0);
  const entry = path.join(profiles, 'other.yaml');
  for (const [kind, make] of [
    ['link to a valid profile', file => fs.symlinkSync(outside, file)],
    ['dangling link', file => fs.symlinkSync(`${outside}.gone`, file)],
    ['pipe', pipe],
    ['link to a pipe', file => { pipe(`${outside}.pipe`); fs.symlinkSync(`${outside}.pipe`, file); }],
    ['directory', file => fs.mkdirSync(file)],
  ]) {
    make(entry);
    const before = snapshot(rc);
    for (const args of [[entry], [path.relative(home, entry)], []]) {
      const res = run(['profile', 'validate', ...args]); // A hang ends in the fixture's timeout, without a status.
      assert.equal(res.status, 1, `${kind} ${args}\n${res.stdout}${res.stderr}`);
      assert.ok(res.stdout.includes(`${entry} is not a regular file`), `${kind} ${args}\n${res.stdout}`);
      // The other profiles are still checked.
      assert.equal(res.stdout.includes(`[PASS] profile ${path.join(profiles, MAIN_PROFILE)} `), args.length === 0, res.stdout);
    }
    assert.deepEqual(snapshot(rc), before, kind);
    fs.rmSync(entry, { recursive: true });
  }

  // Real files stay valid: consolidated, outside the runtime and through a linked parent.
  // The report and status are exactly those of the installed verifier.
  const linkedParent = path.join(home, 'linked-profiles');
  fs.symlinkSync(profiles, linkedParent);
  const invalid = (name, text) => {
    const file = path.join(path.dirname(outside), name);
    fs.writeFileSync(file, text);
    return [file, 1];
  };
  const valid = fs.readFileSync(outside, 'utf8');
  for (const [file, status] of [[outside, 0], [path.join(linkedParent, MAIN_PROFILE), 0], [`${outside}.missing`, 1],
    invalid('syntax.yaml', 'broken: [1, 2]\n'), invalid('schema.yaml', valid.replace('require_verify: true', 'require_verify: "yes"')),
    invalid('empty.yaml', ''), invalid('truncated.yaml', valid.slice(0, valid.length / 2))]) {
    const direct = spawnSync(process.execPath, [path.join(dist, 'scripts/verify.mjs'), '--profile', file, '--schema', path.join(dist, 'defaults/profiles/schema.json')], { encoding: 'utf8', env: gitEnv() });
    const res = run(['profile', 'validate', file]);
    assert.deepEqual([res.status, res.stderr], [status, ''], file);
    assert.equal(res.status, direct.status);
    assert.equal(res.stdout, direct.stdout);
  }
});

test('profile validate refuses a link however the verifier reads files', () => {
  const { rc, dist, home, run } = shellFixture();
  const verifier = path.join(dist, 'scripts/verify.mjs');
  const source = fs.readFileSync(verifier, 'utf8');
  const changed = source.replace("import fs from 'node:fs';", "import fs, { readFileSync as readDirectly } from 'node:fs';")
    .replace("checkProfileDocument(fs.readFileSync(profilePath, 'utf8')", "checkProfileDocument(readDirectly(profilePath, 'utf8')");
  assert.equal(changed.split('readDirectly').length, 3, 'the verifier now reads the profile through its own binding');
  fs.writeFileSync(verifier, changed);
  const entry = path.join(rc, 'profiles/other.yaml');
  fs.symlinkSync(path.join(ROOT, 'profiles', MAIN_PROFILE), entry);
  const linked = run(['profile', 'validate', entry]);
  assert.equal(linked.status, 1, linked.stdout);
  assert.ok(linked.stdout.includes(`${entry} is not a regular file`), linked.stdout);

  // A verifier without the expected functions is an error, never a pass.
  fs.writeFileSync(verifier, source.replace('export function checkProfileDocument', 'function checkProfileDocument'));
  const main = path.join(rc, 'profiles', MAIN_PROFILE);
  assert.notEqual(run(['profile', 'validate', main]).status, 0);
  fs.writeFileSync(verifier, source);

  // An entry named "-" in the working directory does not make the verifier run its own command line.
  fs.symlinkSync(verifier, path.join(home, '-'));
  const named = run(['profile', 'validate', main]);
  assert.deepEqual([named.status, named.stderr], [0, '']);
});

test('profile validate never reads an entry swapped in while it opens the profile', () => {
  for (const kind of ['link', 'pipe', 'after the open']) {
    const { rc, run } = shellFixture();
    const main = path.join(rc, 'profiles', MAIN_PROFILE);
    const special = path.join(freshDir('validate-swap'), 'special');
    if (kind === 'pipe') assert.equal(spawnSync('mkfifo', [special], { env: gitEnv() }).status, 0);
    else if (kind === 'link') fs.symlinkSync(path.join(ROOT, 'profiles', MAIN_PROFILE), special);
    else fs.writeFileSync(special, 'broken: [1, 2]\n');
    const preload = path.join(path.dirname(special), 'swap.cjs');
    fs.writeFileSync(preload, `
const fs = require('node:fs');
const { openSync } = fs;
fs.openSync = (file, ...rest) => {
  if (file !== ${JSON.stringify(main)}) return openSync(file, ...rest);
  const swap = () => { fs.renameSync(file, file + '.previous'); fs.renameSync(${JSON.stringify(special)}, file); };
  if (${kind !== 'after the open'}) swap();
  const fd = openSync(file, ...rest);
  if (${kind === 'after the open'}) swap();
  return fd;
};
`);
    const res = run(['profile', 'validate', main], { NODE_OPTIONS: `--require ${preload}` });
    assert.ok(fs.existsSync(`${main}.previous`), 'the swap ran');
    assert.equal(res.status, kind === 'after the open' ? 0 : 1, `${kind}\n${res.stdout}${res.stderr}`);
    assert.match(res.stdout, kind === 'after the open' ? /\[PASS\] profile / : /\[FAIL\] profile /);
  }
});

test('rollback selectors conflict even when listing or previewing', () => {
  const { rc, run } = shellFixture();
  const name = '.' + MAIN_PROFILE + '.bak-20261226T010000Z';
  const directory = path.join(rc, 'profiles');
  fs.copyFileSync(path.join(directory, MAIN_PROFILE), path.join(directory, name));
  fs.appendFileSync(path.join(directory, name), '\n# distinct backup\n');
  const before = snapshot(rc);
  const local = fs.readFileSync(path.join(directory, MAIN_PROFILE));
  for (const selector of [
    ['--list', '--latest'], ['--latest', '--list'], ['--list', '--profile', name],
    ['--profile=' + name, '--list'], ['--list', '--profile', '../outside', '--latest'],
    ['--latest', '--profile', name], ['--profile', name, '--latest'],
  ]) {
    for (const flags of [[], ['--dry-run']]) {
      const result = run(['rollback', ...selector, ...flags]);
      assert.equal(result.status, 1, JSON.stringify(selector) + result.stdout);
      assert.match(result.stderr, /cannot be combined|mutually exclusive/);
      assert.doesNotMatch(result.stdout, /would validate/);
      assert.equal(result.stdout, '');
      assert.deepEqual(fs.readFileSync(path.join(directory, MAIN_PROFILE)), local);
    }
  }
  for (const args of [['--profile='], ['--profile', '']]) {
    const result = run(['rollback', ...args, '--dry-run']);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /needs a backup filename/);
    assert.equal(result.stdout, '');
  }
  for (const args of [[], ['--list'], ['--latest', '--dry-run'], ['--profile', name, '--dry-run']]) {
    const result = run(['rollback', ...args]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(name));
  }
  assert.deepEqual(snapshot(rc), before);
});

test('status reports real task route, tier and floor on clean and dirty targets', () => {
  const { home, rc, run } = shellFixture();
  const repo = freshDir('status-target');
  const env = gitEnv({ HOME: home });
  for (const args of [['init', '-q', '-b', 'topic'], ['commit', '--allow-empty', '-qm', 'base']]) {
    const git = spawnSync('git', ['-C', repo, ...args], { env, encoding: 'utf8' });
    assert.equal(git.status, 0, git.stderr);
  }
  const status = () => run(['status', '--repo', repo]);
  const idle = status();
  assert.equal(idle.status, 0);
  assert.match(idle.stdout, /task state:\s+none/);
  const start = run(['state', 'init', '--repo', repo, '--runtime-dir', path.join(rc, 'runtime'),
    '--profile', 'rcstack-research', '--playbook', 'research-report', '--tier', '2',
    '--required-assurance', 'A3', '--goal', 'private fixture goal']);
  assert.equal(start.status, 0, start.stderr);
  const before = snapshot(path.join(rc, 'runtime'));
  for (const dirty of [false, true]) {
    if (dirty) fs.writeFileSync(path.join(repo, 'pending'), 'pending');
    const result = status();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /TRIAGE \(rcstack-research\/research-report, T2, achieved A0 \/ floor A3,/);
    assert.match(result.stdout, dirty ? /DRIFT/ : /in_sync/);
    assert.doesNotMatch(result.stdout, /undefined|private fixture goal/);
    assert.deepEqual(snapshot(path.join(rc, 'runtime')), before);
  }
});

test('status fails safely when the full task view is unavailable or inconsistent', () => {
  const { home, rc, dist, run } = shellFixture();
  const repo = freshDir('status-target');
  const env = gitEnv({ HOME: home });
  for (const args of [['init', '-q', '-b', 'topic'], ['commit', '--allow-empty', '-qm', 'base']]) {
    const git = spawnSync('git', ['-C', repo, ...args], { env, encoding: 'utf8' });
    assert.equal(git.status, 0, git.stderr);
  }
  const start = run(['state', 'init', '--repo', repo, '--runtime-dir', path.join(rc, 'runtime'),
    '--profile', 'rcstack-research', '--playbook', 'research-report', '--tier', '2',
    '--required-assurance', 'A3', '--goal', 'private fixture goal']);
  assert.equal(start.status, 0, start.stderr);
  // Wrap the installed state script so reconcile stays real while show is perturbed.
  const scripts = path.join(dist, 'scripts');
  fs.chmodSync(dist, 0o755);
  fs.chmodSync(scripts, 0o755);
  fs.renameSync(path.join(scripts, 'rc-state.mjs'), path.join(scripts, 'rc-state-real.mjs'));
  fs.writeFileSync(path.join(scripts, 'rc-state.mjs'), `import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const real = fileURLToPath(new URL('./rc-state-real.mjs', import.meta.url));
const res = spawnSync(process.execPath, [real, ...process.argv.slice(2)], { encoding: 'utf8' });
const mode = process.env.FAKE_SHOW;
if (process.argv[2] !== 'show' || !mode) {
  process.stdout.write(res.stdout); process.stderr.write(res.stderr); process.exit(res.status);
}
if (mode === 'fail') { process.stderr.write('private fixture goal'); process.exit(1); }
const d = JSON.parse(res.stdout);
if (mode === 'rev') d.rev += 1;
if (mode === 'head') d.head_sha = 'f'.repeat(40);
if (mode === 'route') delete d.required_assurance;
if (mode === 'garbage') { process.stdout.write('private fixture goal {'); process.exit(0); }
process.stdout.write(JSON.stringify(d));
`);
  const before = snapshot(path.join(rc, 'runtime'));
  const control = run(['status', '--repo', repo]);
  assert.equal(control.status, 0, control.stderr);
  assert.match(control.stdout, /research-report, T2, achieved A0 \/ floor A3, in_sync/);
  for (const mode of ['fail', 'rev', 'head', 'route', 'garbage']) {
    const result = run(['status', '--repo', repo], { FAKE_SHOW: mode });
    assert.notEqual(result.status, 0, mode);
    assert.match(result.stderr, /task details unavailable/, mode);
    assert.doesNotMatch(result.stdout, /task state:|undefined/, mode);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /private fixture goal/, mode);
  }
  assert.deepEqual(snapshot(path.join(rc, 'runtime')), before);
});

test('profile availability distinguishes an unrelated YAML file from an active routing profile', () => {
  const { rc, dist, run } = shellFixture();
  const main = path.join(rc, 'profiles', MAIN_PROFILE);
  const custom = path.join(rc, 'profiles', 'custom.yaml');
  const shipped = path.join(dist, 'defaults/profiles', MAIN_PROFILE);
  const contents = fs.readFileSync(main);
  fs.renameSync(main, custom);
  const fallback = run(['profile', 'list']);
  assert.equal(fallback.status, 0);
  assert.match(fallback.stdout, /shipped default/);
  assert.equal(run(['doctor']).status, 0);
  fs.unlinkSync(shipped);
  const before = snapshot(rc);
  const list = run(['profile', 'list']);
  assert.equal(list.status, 0);
  assert.match(list.stdout, /custom\.yaml/);
  assert.match(list.stdout, /active:\s+unavailable/i);
  assert.doesNotMatch(list.stdout, /active:\s+shipped default/);
  const dashboard = run(['status']);
  assert.equal(dashboard.status, 1);
  assert.match(dashboard.stderr, /no routing profile|profile.*unavailable/i);
  const diagnostic = run(['doctor']);
  assert.equal(diagnostic.status, 1, diagnostic.stdout);
  assert.match(diagnostic.stdout, /\[FAIL\].*shipped default/);
  assert.deepEqual(snapshot(rc), before);
  fs.unlinkSync(custom);
  const empty = run(['profile', 'list']);
  assert.equal(empty.status, 0);
  assert.match(empty.stdout, /active:\s+unavailable/);
  assert.doesNotMatch(empty.stdout, /using shipped default/);
  fs.writeFileSync(main, contents);
  const restored = run(['status']);
  assert.equal(restored.status, 0);
  assert.match(restored.stdout, /local consolidated/);
  assert.equal(run(['doctor']).status, 0);
});

test('profile availability never marks an ignored linked name as the active primary', () => {
  const { rc, run } = shellFixture();
  const local = path.join(rc, 'profiles', MAIN_PROFILE);
  const other = path.join(rc, 'profiles', 'copy.yaml');
  fs.renameSync(local, other);
  fs.symlinkSync(other, local);
  const list = run(['profile', 'list']);
  assert.equal(list.status, 0);
  assert.match(list.stdout, /active:\s+shipped default/);
  assert.doesNotMatch(list.stdout, /rcstack-main\.yaml \(active primary\)/);
});

test('profile availability checks the shipped default for domains missing a legacy profile', () => {
  const { rc, dist, run } = shellFixture();
  const local = path.join(rc, 'profiles', MAIN_PROFILE);
  const shipped = path.join(dist, 'defaults/profiles', MAIN_PROFILE);
  fs.unlinkSync(local);
  const yaml = (value, indent = '') => {
    if (Array.isArray(value)) return value.map(v => indent + '- ' + JSON.stringify(v) + '\n').join('');
    return Object.entries(value).map(([key, v]) => {
      const prefix = indent + JSON.stringify(key) + ':';
      if (Array.isArray(v) && v.length === 0) return prefix + ' []\n';
      if (v && typeof v === 'object') return prefix + '\n' + yaml(v, indent + '  ');
      return prefix + ' ' + JSON.stringify(v) + '\n';
    }).join('');
  };
  for (const domain of ['study', 'research', 'engineering']) {
    const result = run(['verify', '--profile', path.join(ROOT, 'profiles', MAIN_PROFILE),
      '--schema', path.join(ROOT, 'profiles/schema.json'), '--domain', domain]);
    assert.equal(result.status, 0, result.stderr);
    const legacy = JSON.parse(result.stdout);
    assert.equal(legacy.domain, domain);
    fs.writeFileSync(path.join(rc, 'profiles', 'rcstack-' + domain + '.yaml'), yaml(legacy));
    assert.equal(run(['profile', 'validate']).status, 0, 'legacy profiles stay valid');
    if (domain === 'study') {
      assert.equal(run(['doctor']).status, 0);
      for (const cmd of [['status'], ['profile', 'list']]) {
        const partial = run(cmd);
        assert.equal(partial.status, 0);
        assert.match(partial.stdout, /legacy domain.*rcstack-study.*and shipped default/);
      }
      fs.unlinkSync(shipped);
      const incomplete = run(['status']);
      assert.equal(incomplete.status, 1);
      assert.match(incomplete.stderr, /unavailable for one or more domains/);
      const list = run(['profile', 'list']);
      assert.equal(list.status, 0);
      assert.match(list.stdout, /active:\s+unavailable/);
      assert.match(list.stdout, /rcstack-study[.]yaml/);
    }
    if (domain !== 'engineering') {
      const diagnosis = run(['doctor']);
      assert.equal(diagnosis.status, 1, diagnosis.stdout);
      assert.match(diagnosis.stdout, /\[FAIL\].*shipped default/);
      assert.equal(run(['route', 'feature-build', '--json']).status, 1);
      assert.equal(run(['route', 'topic-deep-dive', '--json']).status, 0);
      if (domain === 'study') fs.writeFileSync(shipped, 'invalid: true\n');
    }
  }
  assert.equal(run(['doctor']).status, 0, 'local coverage now spans all domains');
  fs.unlinkSync(shipped);
  assert.equal(run(['doctor']).status, 0, 'fully covered without a default');
  for (const cmd of [['status'], ['profile', 'list']]) {
    const complete = run(cmd);
    assert.equal(complete.status, 0);
    assert.match(complete.stdout, /legacy domain/);
    assert.doesNotMatch(complete.stdout, /unavailable|shipped default/);
    for (const name of LEGACY_PROFILES) assert.ok(complete.stdout.includes(name));
  }
  for (const name of ['feature-build', 'topic-deep-dive', 'research-report']) {
    assert.equal(run(['route', name, '--json']).status, 0);
  }
});

test('update guidance preserves both inspected roots when they differ from defaults', () => {
  const { home, rc, run } = shellFixture();
  const release = path.join(home, 'release.json');
  fs.writeFileSync(release, JSON.stringify({ tag_name: 'v10.0.0', assets: [{
    name: 'install.sh', browser_download_url: 'https://github.com/RobinChiam/rcstack/releases/download/v10.0.0/install.sh',
  }] }));
  const check = ['--release-json', release];
  const status = ['status', '--check-update', ...check];
  const escape = s => spawnSync('bash', ['-c', 'printf "%q" "$1"', 'quote', s], {
    cwd: home, env: gitEnv({ HOME: home }), encoding: 'utf8',
  }).stdout;
  const expectHint = (args, harness, runtime) => {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    const hint = result.stdout.split('\n').find(line => line.includes('next:'));
    assert.ok(hint?.includes('rcstack update --home ' + escape(harness) + ' --rcstack-home ' + escape(runtime)), result.stdout);
  };
  expectHint(status, home, rc);
  const other = path.join(home, "other ' $home");
  const runtime = path.join(home, 'other runtime; $chosen');
  fs.mkdirSync(other);
  fs.renameSync(rc, runtime);
  const args = ['--home', other, '--rcstack-home', runtime];
  const direct = spawnSync(path.join(runtime, 'dist/bin/rcstack'), ['update', '--check', ...args, ...check], {
    cwd: home, env: gitEnv({ HOME: home, RCSTACK_HOME: rc }), encoding: 'utf8',
  });
  assert.equal(direct.status, 0, direct.stderr);
  assert.ok(direct.stdout.includes('rcstack update --home ' + escape(other) + ' --rcstack-home ' + escape(runtime)), direct.stdout);
  const normal = spawnSync(path.join(runtime, 'dist/bin/rcstack'), ['update', '--check', ...check], {
    cwd: home, env: gitEnv({ HOME: home }), encoding: 'utf8',
  });
  assert.equal(normal.status, 0, normal.stderr);
  assert.match(normal.stdout, /run 'rcstack update'/);
});

test('profile display refuses blocked main and legacy choices without hiding valid precedence', () => {
  const { rc, run } = shellFixture();
  const main = path.join(rc, 'profiles', MAIN_PROFILE);
  const legacy = path.join(rc, 'profiles', 'rcstack-engineering.yaml');
  const assertBlocked = () => {
    const status = run(['status']);
    assert.equal(status.status, 1, status.stdout);
    assert.match(status.stderr, /unavailable/);
    const list = run(['profile', 'list']);
    assert.match(list.stdout, /active:\s+unavailable/);
    assert.doesNotMatch(list.stdout, /active:.*shipped default \(/);
  };
  fs.mkdirSync(legacy);
  assert.equal(run(['status']).status, 0);
  assert.match(run(['profile', 'list']).stdout, /active:\s+local consolidated/);
  fs.unlinkSync(main);
  assertBlocked();
  fs.rmdirSync(legacy);
  fs.mkdirSync(main);
  assertBlocked();
  fs.rmdirSync(main);
  assert.equal(run(['status']).status, 0);
  assert.match(run(['profile', 'list']).stdout, /active:\s+shipped default/);
});

test('update source hint carries the repository and both selected directories', () => {
  const { home, rc, run } = shellFixture();
  const release = path.join(home, 'hint.json');
  for (const source of ['fixture/channel', 'RobinChiam/rcstack']) {
    fs.writeFileSync(release, JSON.stringify({ tag_name: 'v10.0.1', assets: [{
      name: 'install.sh', browser_download_url: 'https://github.com/' + source + '/releases/download/v10.0.1/install.sh',
    }] }));
    for (const args of [['--repo', source], ['--repo=' + source]]) {
      const result = run(['update', '--check', ...args, '--rcstack-home', rc, '--release-json', release]);
      assert.equal(result.status, 0, result.stderr);
      const hint = result.stdout.split('\n').find(line => line.includes('next:'));
      assert.match(hint, /--home /);
      assert.match(hint, /--rcstack-home /);
      if (source === 'fixture/channel') assert.match(hint, /--repo fixture\/channel/);
      else assert.doesNotMatch(hint, /--repo/);
    }
  }
});

test('metadata lookup errors cannot masquerade as a fresh installation', () => {
  const { home, run } = shellFixture();
  const release = path.join(home, 'check-release.json');
  fs.writeFileSync(release, JSON.stringify({ tag_name: 'v1.0.0', assets: [{
    name: 'install.sh', browser_download_url: 'https://github.com/RobinChiam/rcstack/releases/download/v1.0.0/install.sh',
  }] }));
  const root = path.join(home, 'unavailable');
  const check = () => run(['update', '--check', '--rcstack-home', root, '--release-json', release]);
  const fresh = check();
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.match(fresh.stdout, /installed:\s+none/);
  fs.writeFileSync(root, 'preserve');
  const invalid = check();
  assert.equal(invalid.status, 1, invalid.stdout);
  assert.doesNotMatch(invalid.stdout, /update available|installed:\s+none/);
  assert.equal(fs.readFileSync(root, 'utf8'), 'preserve');
});

test('structured wrapper preserves JSON when home values are missing', () => {
  const { run, rc } = shellFixture();
  for (const command of ['route', 'who-reviews', 'stats', 'gate']) {
    for (const flag of ['--rcstack-home', '--home']) {
      const result = run([command, flag, '--json']);
      assert.equal(result.status, 1);
      assert.equal(result.stderr, '');
      const body = JSON.parse(result.stdout);
      assert.equal(body.status, 'ERROR');
      assert.ok(body.error.includes(flag + ' needs a value'), body.error);
    }
  }
  const valid = run(['stats', '--rcstack-home', rc, '--json']);
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(valid.stdout).file, path.join(rc, 'runtime/telemetry.jsonl'));
});

test('structured wrapper preserves usage errors and honors explicit roots under conflicting defaults', () => {
  const { run, rc } = shellFixture();
  const alternate = freshHome();
  for (const flag of ['--home', '--rcstack-home']) {
    for (const args of [[flag + '='], [flag + '=--json'], [flag], [flag, ''], [flag, '--unknown']]) {
      const plain = run(['stats', ...args]);
      assert.equal(plain.status, 1);
      assert.equal(plain.stdout, '');
      assert.ok(plain.stderr.includes(flag + ' needs a value'), plain.stderr);
      const json = run(['stats', '--json', ...args]);
      assert.equal(json.status, 1);
      assert.equal(json.stderr, '');
      assert.equal(JSON.parse(json.stdout).error, flag + ' needs a value');
    }
  }
  for (const args of [['--rcstack-home', rc], ['--rcstack-home=' + rc]]) {
    const explicit = run(['stats', '--json', ...args], { RCSTACK_HOME: alternate });
    assert.equal(explicit.status, 0, explicit.stderr);
    assert.equal(JSON.parse(explicit.stdout).file, path.join(rc, 'runtime/telemetry.jsonl'));
  }
  const selected = path.join(alternate, '.rcstack');
  fs.renameSync(rc, selected);
  const viaHome = spawnSync(path.join(selected, 'dist/bin/rcstack'), ['stats', '--home', alternate, '--json'], {
    env: gitEnv({ HOME: freshHome() }), encoding: 'utf8', cwd: alternate,
  });
  assert.equal(viaHome.status, 0, viaHome.stderr);
  assert.equal(JSON.parse(viaHome.stdout).file, path.join(selected, 'runtime/telemetry.jsonl'));
});

test('path options never swallow a following option in uninstall, rollback and update', () => {
  const { home, rc, run } = shellFixture();
  const directory = path.join(rc, 'profiles');
  const main = path.join(directory, MAIN_PROFILE);
  const backup = path.join(directory, '.' + MAIN_PROFILE + '.bak-20261226T010000Z');
  fs.copyFileSync(main, backup);
  fs.appendFileSync(backup, '\n# distinct backup\n');
  const url = 'https://github.com/RobinChiam/rcstack/releases/download/v10.0.0/install.sh';
  const scratch = freshDir('swallowed-option');
  const release = path.join(scratch, 'release.json');
  fs.writeFileSync(release, JSON.stringify({ tag_name: 'v10.0.0', assets: [{ name: 'install.sh', browser_download_url: url }] }));
  const ran = path.join(scratch, 'installer-ran');
  const stub = path.join(scratch, 'stub-install.sh');
  fs.writeFileSync(stub, `printf '%s\\n' "$*" > ${JSON.stringify(ran)}\n`);
  const bin = createMockCurl({ expectedUrl: url, serveFile: stub });
  const env = { PATH: `${bin}:${process.env.PATH}` };
  const state = () => ({ home: snapshot(home), rc: snapshot(rc), profile: fs.readFileSync(main, 'utf8') });
  const before = state();

  const commands = [['uninstall', '--purge-profiles', '--purge-runtime'], ['rollback', '--latest'], ['update', '--release-json', release]];
  for (const command of commands) {
    for (const [flag, otherFlag, other] of [['--home', '--rcstack-home', rc], ['--rcstack-home', '--home', home]]) {
      for (const bad of [[flag, '--dry-run'], [flag + '=--dry-run'], [flag, '', '--dry-run'], [flag + '=', '--dry-run'], [flag, '-h'], ['--dry-run', flag]]) {
        const result = run([...command, otherFlag, other, ...bad], env);
        const label = JSON.stringify([...command, otherFlag, other, ...bad]);
        assert.equal(result.status, 1, `${label}\n${result.stdout}\n${result.stderr}`);
        assert.ok(result.stderr.includes(flag + ' needs a value'), `${label}\n${result.stderr}`);
        assert.equal(result.stdout, '', label);
        assert.deepEqual(state(), before, `${label}: the installation is untouched`);
        assert.equal(fs.existsSync(ran), false, `${label}: no installer ran`);
      }
    }
    const control = run([...command, '--rcstack-home', rc, '--home', home, '--dry-run'], env);
    assert.equal(control.status, 0, control.stderr);
    assert.match(control.stdout, /dry run complete/);
    assert.deepEqual(state(), before);
    assert.equal(fs.existsSync(ran), false);
  }
});

test('path options need a value in every other shell command', () => {
  const { home, rc, run } = shellFixture();
  const cases = [
    ...['--home', '--rcstack-home'].flatMap(flag => [['version'], ['status'], ['doctor'], ['profile', 'list']].map(command => [command, flag])),
    [['status'], '--repo'], [['status'], '--release-json'], [['update', '--check'], '--release-json'],
  ];
  for (const [command, flag] of cases) {
    for (const bad of [[flag, '--home', home], [flag, ''], [flag + '='], [flag + '=--home'], [flag]]) {
      const result = run([...command, ...bad]);
      assert.equal(result.status, 1, JSON.stringify([...command, ...bad]) + result.stdout);
      assert.ok(result.stderr.includes(flag + ' needs a value'), JSON.stringify([...command, ...bad]) + result.stderr);
      assert.equal(result.stdout, '');
    }
  }
  for (const args of [['version'], ['status'], ['doctor'], ['profile', 'list']]) {
    const control = run([...args, '--home', home, '--rcstack-home=' + rc]);
    assert.equal(control.status, 0, control.stdout + control.stderr);
  }
});

test('version and uninstall name a missing node instead of blaming the installation', () => {
  const { home, rc, run } = shellFixture();
  const bin = freshDir('no-node-bin');
  for (const tool of ['bash', 'env', 'readlink', 'rm', 'chmod', 'cat', 'uname']) {
    const found = process.env.PATH.split(path.delimiter).map(dir => path.join(dir, tool)).find(file => fs.existsSync(file));
    assert.ok(found, `${tool} is available`);
    fs.symlinkSync(found, path.join(bin, tool));
  }
  const before = { home: snapshot(home), rc: snapshot(rc) };
  const args = ['--home', home, '--rcstack-home', rc];
  for (const command of [['version'], ['uninstall', '--dry-run'], ['uninstall']]) {
    const result = run([...command, ...args], { PATH: bin });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.equal(result.stderr, 'rcstack: error: required command not found: node\n');
    assert.equal(result.stdout, '');
    assert.deepEqual({ home: snapshot(home), rc: snapshot(rc) }, before, 'nothing was removed');
  }
  // The same PATH with node added works, so only node was missing.
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  for (const command of [['version'], ['uninstall', '--dry-run']]) {
    const control = run([...command, ...args], { PATH: bin });
    assert.equal(control.status, 0, control.stderr);
  }
  assert.deepEqual({ home: snapshot(home), rc: snapshot(rc) }, before);
});

test('update fails unless the installer leaves the target version installed', () => {
  const { home, rc, run } = shellFixture();
  const url = 'https://github.com/RobinChiam/rcstack/releases/download/v10.0.0/install.sh';
  const scratch = freshDir('installer-outcome');
  const release = path.join(scratch, 'release.json');
  fs.writeFileSync(release, JSON.stringify({ tag_name: 'v10.0.0', assets: [{ name: 'install.sh', browser_download_url: url }] }));
  const metaFile = path.join(rc, 'install-meta.json');
  const metaWith = version => JSON.stringify({ version, source: 'release', commit_sha: 'b'.repeat(40), dirty: false });
  const record = version => `printf '%s' '${metaWith(version)}' > ${JSON.stringify(metaFile)}\n`;
  const stub = path.join(scratch, 'stub-install.sh');
  const bin = createMockCurl({ expectedUrl: url, serveFile: stub });
  const update = body => {
    fs.writeFileSync(metaFile, metaWith('9.8.7'));
    fs.writeFileSync(stub, body);
    return run(['update', '--home', home, '--rcstack-home', rc, '--release-json', release], { PATH: `${bin}:${process.env.PATH}` });
  };

  const cases = [
    ['empty body', '', 1, /records version 9\.8\.7, expected 10\.0\.0/],
    ['no-op body', 'true\n', 1, /records version 9\.8\.7, expected 10\.0\.0/],
    ['another version', record('9.9.9'), 1, /records version 9\.9\.9, expected 10\.0\.0/],
    ['metadata removed', `rm -f ${JSON.stringify(metaFile)}\n`, 1, /records version none, expected 10\.0\.0/],
    ['malformed metadata', `printf '{' > ${JSON.stringify(metaFile)}\n`, 1, /records version invalid, expected 10\.0\.0/],
    ['installer failure', 'exit 7\n', 7, /release installer failed with exit status 7/],
    ['failure after recording the version', `${record('10.0.0')}exit 7\n`, 7, /release installer failed with exit status 7/],
  ];
  for (const [label, body, status, message] of cases) {
    const result = update(body);
    assert.equal(result.status, status, `${label}\n${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, message, label);
  }
  const control = update(record('10.0.0'));
  assert.equal(control.status, 0, control.stderr);
  assert.equal(control.stderr, '');
});

test('fixture git commands never reach a repository named by an inherited GIT_DIR', () => {
  const decoy = freshDir('decoy');
  for (const args of [['init', '-q', '-b', 'main'], ['commit', '-q', '--allow-empty', '-m', 'decoy']]) {
    assert.equal(spawnSync('git', ['-C', decoy, ...args], { env: gitEnv() }).status, 0);
  }
  const state = () => ({
    entries: snapshot(decoy),
    config: fs.readFileSync(path.join(decoy, '.git/config'), 'utf8'),
    head: fs.readFileSync(path.join(decoy, '.git/refs/heads/main'), 'utf8'),
  });
  const before = state();
  const names = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX'];
  assert.deepEqual(names.filter(name => Object.hasOwn(process.env, name)), [], 'dropped when this file loads');
  const old = names.map(name => [name, process.env[name]]);
  try {
    process.env.GIT_DIR = path.join(decoy, '.git');
    const { repo } = createTaggedRepo();
    assert.deepEqual(state(), before, 'the decoy repository is untouched');
    assert.ok(fs.existsSync(path.join(repo, '.git/refs/tags', TAG)), 'the fixture repository holds its own tag');
    for (const name of names) process.env[name] = path.join(decoy, '.git');
    const env = gitEnv();
    assert.deepEqual(names.filter(name => Object.hasOwn(env, name)), []);
  } finally {
    for (const [name, value] of old) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('every subprocess in this file gets an environment built by gitEnv', () => {
  for (const options of [undefined, {}, { env: process.env }, { env: { ...process.env } }, { env: { ...gitEnv() } }]) {
    assert.throws(() => spawnSync(process.execPath, ['-e', ''], options), /needs env: gitEnv/);
  }
  assert.equal(spawnSync(process.execPath, ['-e', ''], { env: gitEnv() }).status, 0);

  // Nothing may go around the wrapper. The names are split so that this test does not match itself.
  const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').map(line => line.trim());
  const using = name => lines.filter(line => line.includes(name));
  assert.deepEqual(using('child' + '_process'), [
    // Allowed: the one import, under a name that only the wrapper uses.
    "import { spawnSync as raw" + "SpawnSync } from 'node:child" + "_process';",
    // Allowed: text of the rc-state.mjs stand-in, which runs inside a child started with gitEnv().
    "fs.writeFileSync(path.join(scripts, 'rc-state.mjs'), `import { spawnSync } from 'node:child" + "_process';",
  ]);
  assert.deepEqual(using('raw' + 'SpawnSync'), [
    "import { spawnSync as raw" + "SpawnSync } from 'node:child" + "_process';",
    'return raw' + 'SpawnSync(command, args, options);',
  ]);
});

test('update refuses untrusted release metadata without printing it raw', () => {
  const { home, rc, run } = shellFixture();
  const body = path.join(freshDir('hostile-release'), 'release.json');
  const bin = createMockCurl({ expectedUrl: 'https://api.github.com/repos/RobinChiam/rcstack/releases/latest', serveFile: body });
  const url = 'https://github.com/RobinChiam/rcstack/releases/download/v10.0.0/install.sh';
  const release = (tag, assetUrl = url) => JSON.stringify({ tag_name: tag, assets: [{ name: 'install.sh', browser_download_url: assetUrl }] });
  const forged = '\u001b[2K\r\u009b1A\u007f\n  status:        up to date (9.8.7)';
  const update = mode => run(['update', ...mode, '--home', home, '--rcstack-home', rc], { PATH: `${bin}:${process.env.PATH}` });
  const before = snapshot(rc);

  const cases = [
    ['tag', release('v10.0.0' + forged), /invalid or missing tag_name: "v10\.0\.0\\u001b\[2K/],
    ['asset URL', release('v10.0.0', url + forged), /unexpected installer asset URL: "https:.*install\.sh\\u001b\[2K/],
    ['long tag', release('x'.repeat(100000)), /invalid or missing tag_name: "x+"\.\.\./],
    ['long numeric tag', release(`v1.0.${'9'.repeat(100000)}`), /invalid or missing tag_name: "v1\.0\.9+"\.\.\./],
    ['long asset URL', release('v10.0.0', url + 'x'.repeat(100000)), /unexpected installer asset URL: /],
    ['not JSON', forged, /unexpected release response/],
    ['truncated JSON', '{"tag_name": "v1' + forged, /unexpected release response/],
    ...['null', '[]', '7', '"text"', ''].map(text => [`body ${text}`, text, /unexpected release response/]),
  ];
  for (const [label, text, message] of cases) {
    fs.writeFileSync(body, text);
    for (const mode of [['--check'], ['--dry-run'], []]) {
      const result = update(mode);
      const out = `${label} ${mode}: ${JSON.stringify(result.stdout + result.stderr).slice(0, 2000)}`;
      assert.equal(result.status, 1, out);
      assert.equal(result.stdout, '', out);
      assert.match(result.stderr, message, out);
      assert.doesNotMatch(result.stderr, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, out);
      assert.equal(result.stderr.trimEnd().split('\n').length, 1, `${out}: one line, no stack trace or forged line`);
      assert.ok(result.stderr.length < 1000, `${out}: bounded`);
    }
  }
  fs.writeFileSync(body, release('v10.0.0'));
  const control = update(['--check']);
  assert.equal(control.status, 0, control.stderr);
  assert.match(control.stdout, /update available \(9\.8\.7 -> 10\.0\.0\)/);
  assert.deepEqual(snapshot(rc), before);
});

test('status reads task state while node writes warnings to stderr', () => {
  const { home, rc, run } = shellFixture();
  const repo = freshDir('noisy-status-target');
  for (const args of [['init', '-q', '-b', 'topic'], ['commit', '--allow-empty', '-qm', 'base']]) {
    const git = spawnSync('git', ['-C', repo, ...args], { env: gitEnv({ HOME: home }), encoding: 'utf8' });
    assert.equal(git.status, 0, git.stderr);
  }
  const bin = freshDir('noisy-node');
  const warning = '(node:1) ExperimentalWarning: fixture notice';
  fs.writeFileSync(path.join(bin, 'node'),
    `#!/usr/bin/env bash\nprintf '%s\\n' ${JSON.stringify(warning)} >&2\nexec ${JSON.stringify(process.execPath)} "$@"\n`, { mode: 0o755 });
  const noisy = { PATH: `${bin}:${process.env.PATH}` };
  const idle = run(['status', '--repo', repo], noisy);
  assert.equal(idle.status, 0, idle.stdout + idle.stderr);
  assert.match(idle.stdout, /task state:\s+none/);
  assert.ok(!idle.stdout.includes(warning), idle.stdout);

  const start = run(['state', 'init', '--repo', repo, '--runtime-dir', path.join(rc, 'runtime'),
    '--profile', 'rcstack-research', '--playbook', 'research-report', '--tier', '2',
    '--required-assurance', 'A3', '--goal', 'private fixture goal']);
  assert.equal(start.status, 0, start.stderr);
  for (const drift of [false, true]) {
    if (drift) fs.writeFileSync(path.join(repo, 'pending'), 'pending');
    const active = run(['status', '--repo', repo], noisy);
    assert.equal(active.status, 0, active.stdout + active.stderr);
    assert.match(active.stdout, /task state:\s+TRIAGE \(rcstack-research\/research-report, T2,/);
    assert.match(active.stdout, drift ? /DRIFT/ : /in_sync/);
  }

  const broken = run(['status', '--repo', freshDir('not-a-repository')], noisy);
  assert.equal(broken.status, 1, broken.stdout);
  assert.match(broken.stderr, /rc-state: \w+: /, 'the reason given by rc-state is shown');
  assert.match(broken.stderr, /rcstack: error: rc-state reconcile failed for .*not-a-repository/);
});

test('rollback preview names every file the real run creates or changes', () => {
  // Every file with its mode and content, so that a permission change counts too.
  const files = root => Object.fromEntries(fs.readdirSync(root, { recursive: true }).sort()
    .map(name => [name, fs.lstatSync(path.join(root, name))]).filter(([, st]) => st.isFile())
    .map(([name, st]) => [name, `${(st.mode & 0o777).toString(8)} ${sha256File(path.join(root, name))}`]));
  const saved = `.${MAIN_PROFILE}.bak-20261226T010000Z`;
  for (const current of ['edited', 'identical', 'missing']) {
    const [preview, real] = [shellFixture(), shellFixture()];
    for (const { rc } of [preview, real]) {
      const main = path.join(rc, 'profiles', MAIN_PROFILE);
      fs.copyFileSync(main, path.join(rc, 'profiles', saved));
      if (current === 'edited') fs.appendFileSync(main, '\n# local edit\n');
      fs.chmodSync(main, 0o644);
      if (current === 'missing') fs.unlinkSync(main);
    }
    const before = files(preview.rc);
    assert.deepEqual(files(real.rc), before, 'the two copies start identical');

    const plan = preview.run(['rollback', '--latest', '--dry-run']);
    assert.equal(plan.status, 0, plan.stderr);
    assert.deepEqual(files(preview.rc), before, `${current}: the preview changes nothing`);

    const result = real.run(['rollback', '--latest']);
    assert.equal(result.status, 0, result.stderr);
    const after = files(real.rc);
    assert.deepEqual(Object.keys(before).filter(name => !Object.hasOwn(after, name)), []);
    const touched = Object.keys(after).filter(name => after[name] !== before[name]);
    // The new backup carries the time and process id of the real run.
    const generic = name => name.replace(/\.bak-\d{8}T\d{6}Z-\d+$/, '.bak-<timestamp>-<pid>');
    const expected = [`profiles/${MAIN_PROFILE}`];
    if (current === 'edited') expected.unshift(`profiles/.${MAIN_PROFILE}.bak-<timestamp>-<pid>`);
    assert.deepEqual(touched.map(generic), expected, current);
    const steps = plan.stdout.split('\n').filter(line => line.startsWith('[dry-run] '));
    for (const name of expected) {
      assert.ok(steps.some(line => line.includes(` to ${path.join(preview.rc, name)}`)), `${current}: ${name}\n${plan.stdout}`);
    }
    assert.equal(steps.some(line => line.includes('would back up')), current === 'edited', plan.stdout);
    const mode = after[`profiles/${MAIN_PROFILE}`].split(' ')[0];
    assert.ok(steps.at(-1).endsWith(`${MAIN_PROFILE} with mode 0${mode}`), `${mode}\n${plan.stdout}`);
  }
});

// Runs `hook` once inside a rollback, right after the current profile was moved aside (or, when there
// is none, right before the staged one is published). A command that still uses mv runs it before mv.
function rollbackWithHook({ home, rc, dist, run }, hook, during = null, ownGroup = false) {
  const dir = freshDir('rollback-hook');
  const script = path.join(dir, 'hook.cjs');
  fs.writeFileSync(script, `
const fs = require('node:fs');
const { renameSync, linkSync } = fs;
const real = { renameSync, linkSync };
const target = ${JSON.stringify(path.join(rc, 'profiles', MAIN_PROFILE))};
let ran = false;
function hook(displaced) {
  if (ran || fs.existsSync(${JSON.stringify(path.join(dir, 'ran'))})) return;
  ran = true;
  fs.writeFileSync(${JSON.stringify(path.join(dir, 'ran'))}, '');
  ${hook}
}
if (process.argv[2] === 'mv') hook(null);
else {
  fs.renameSync = (from, to) => { renameSync(from, to); if (from === target) hook(to); };
  fs.linkSync = (from, to) => { if (to === target) hook(null); return linkSync(from, to); };
}
`);
  const mv = spawnSync('sh', ['-c', 'command -v mv'], { encoding: 'utf8', env: gitEnv() }).stdout.trim();
  fs.writeFileSync(path.join(dir, 'mv'), `#!/bin/sh\n'${process.execPath}' '${script}' mv\nexec '${mv}' "$@"\n`, { mode: 0o755 });
  const env = { PATH: dir + path.delimiter + process.env.PATH, NODE_OPTIONS: `--require ${script}` };
  // `during` is a second rollback that starts and ends while the first one is stopped in its hook.
  // `ownGroup` runs the rollback as its own process group and records its process id for the hook.
  const wrapper = ownGroup ? `
set -m
"$1" rollback --latest & echo $! >"$2/pid"
wait $!` : `
"$1" rollback --latest & first=$!
for _ in $(seq 600); do [ ! -e "$2/ran" ] || break; sleep 0.05; done
NODE_OPTIONS= "$1" rollback --profile "$3" >"$2/during.log" 2>&1 || cat "$2/during.log" >&2
: >"$2/continue"
wait "$first"`;
  const result = during === null && !ownGroup ? run(['rollback', '--latest'], env) : spawnSync('bash',
    ['-c', wrapper, 'overlap', path.join(dist, 'bin/rcstack'), dir, during ?? ''], {
    encoding: 'utf8', cwd: home, timeout: 120000, env: gitEnv({ HOME: home, RCSTACK_HOME: rc, ...env }),
  });
  assert.ok(fs.existsSync(path.join(dir, 'ran')), `the hook never ran\n${result.stdout}${result.stderr}`);
  return result;
}

function rollbackFixture(current = '\n# before rollback\n') {
  const fixture = shellFixture();
  const profiles = path.join(fixture.rc, 'profiles');
  const main = path.join(profiles, MAIN_PROFILE);
  const saved = path.join(profiles, `.${MAIN_PROFILE}.bak-20261226T010000Z`);
  fs.copyFileSync(main, saved);
  if (current === null) fs.unlinkSync(main);
  else fs.appendFileSync(main, current);
  const read = () => Object.fromEntries(fs.readdirSync(profiles).sort().map(name => [name, fs.readFileSync(path.join(profiles, name), 'utf8')]));
  return { ...fixture, profiles, main, saved, read };
}

test('a profile saved during rollback stays current or is kept in a named backup', () => {
  const edit = '# concurrent edit';
  for (const [how, current, hook] of [
    ['replaced', undefined, `fs.writeFileSync(target + '.new', '${edit}\\n'); real.renameSync(target + '.new', target);`],
    ['written in place', undefined, `fs.appendFileSync(displaced ?? target, '${edit}\\n');`],
    ['created', null, `fs.writeFileSync(target, '${edit}\\n');`],
  ]) {
    const fixture = rollbackFixture(current);
    const before = fixture.read();
    const result = rollbackWithHook(fixture, hook);
    const after = fixture.read();
    const holding = Object.keys(after).filter(name => after[name].includes(edit));
    assert.equal(holding.length, 1, `${how}: ${Object.keys(after)}\n${result.stdout}${result.stderr}`);
    assert.equal(after[path.basename(fixture.saved)], before[path.basename(fixture.saved)], how);
    assert.deepEqual(Object.keys(after).filter(name => name.startsWith('.rollback.')), [], how);
    if (how === 'written in place') {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(after[MAIN_PROFILE], after[path.basename(fixture.saved)]);
      assert.ok(result.stdout.includes(holding[0]), result.stdout);
      continue;
    }
    assert.equal(result.status, 1, `${how}: ${result.stdout}`);
    assert.deepEqual(holding, [MAIN_PROFILE], how);
    assert.match(result.stderr, /changed during the rollback; the new version was kept/);
    assert.doesNotMatch(result.stdout, /restored/);
    if (current === undefined) {
      const [own] = Object.keys(after).filter(name => after[name] === before[MAIN_PROFILE]);
      assert.ok(own && result.stderr.includes(path.join(fixture.profiles, own)), `${how}: the displaced version is named\n${result.stderr}`);
    }
  }
});

test('an interrupted, failing or overlapping rollback never loses the current profile', () => {
  // The publishing step fails: the current profile goes back and nothing is left over.
  const failing = rollbackFixture();
  const before = failing.read();
  const failed = rollbackWithHook(failing, `const broken = () => { throw Object.assign(new Error('EIO: injected'), { code: 'EIO' }); };
  fs.linkSync = (from, to) => (from.includes('.rollback.') ? broken() : linkSync(from, to)); fs.copyFileSync = broken;`);
  assert.equal(failed.status, 1, failed.stdout);
  assert.match(failed.stderr, /EIO: injected/);
  assert.deepEqual(failing.read(), before);

  // A signal between the two steps, and a file system without hard links: the rollback completes.
  for (const hook of [`process.kill(process.pid, 'SIGTERM'); process.kill(process.pid, 'SIGHUP'); process.kill(process.pid, 'SIGINT');`,
    `fs.linkSync = () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); };`]) {
    const fixture = rollbackFixture();
    const old = fixture.read()[MAIN_PROFILE];
    const result = rollbackWithHook(fixture, hook);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const after = fixture.read();
    assert.equal(after[MAIN_PROFILE], after[path.basename(fixture.saved)]);
    assert.equal(fs.statSync(fixture.main).mode & 0o777, 0o600);
    assert.equal(Object.values(after).filter(text => text === old).length, 1);
    assert.equal(Object.keys(after).length, 3);
  }

  // A second rollback runs while the first one is between its two steps: its result stays, and the first one says so.
  const outer = rollbackFixture();
  const old = outer.read()[MAIN_PROFILE];
  const other = `.${MAIN_PROFILE}.bak-20261225T010000Z`;
  fs.writeFileSync(path.join(outer.profiles, other), `${fs.readFileSync(outer.saved, 'utf8')}\n# other backup\n`);
  const overlapping = rollbackWithHook(outer, `for (let i = 0; i < 600 && !fs.existsSync(__dirname + '/continue'); i += 1) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }`, other);
  assert.equal(overlapping.status, 1, overlapping.stdout);
  assert.match(overlapping.stderr, /changed during the rollback; the new version was kept/);
  const after = outer.read();
  assert.equal(after[MAIN_PROFILE], after[other]);
  assert.equal(Object.values(after).filter(text => text === old).length, 1);
});

test('a signal to the rollback or its process group between the two steps never leaves the profile missing', () => {
  for (const [signal, status] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) {
    for (const [whom, pid] of [['the process', 'wrapper'], ['the group', '-wrapper']]) {
      const fixture = rollbackFixture();
      const old = fixture.read()[MAIN_PROFILE];
      // The replacement stands still until the signal is delivered and a cleanup had time to run.
      const result = rollbackWithHook(fixture, `
  const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  const recorded = () => (fs.existsSync(__dirname + '/pid') ? fs.readFileSync(__dirname + '/pid', 'utf8') : '');
  while (!recorded().endsWith('\\n')) pause();
  const wrapper = Number(recorded());
  process.kill(${pid}, '${signal}');
  const staged = () => fs.readdirSync(require('node:path').dirname(target)).some(name => name.startsWith('.rollback.'));
  for (let i = 0; i < 50 && staged(); i += 1) pause();`, null, true);
      const label = `${signal} to ${whom}\n${result.stdout}${result.stderr}`;
      const after = fixture.read();
      assert.equal(after[MAIN_PROFILE], after[path.basename(fixture.saved)], label);
      assert.equal(Object.values(after).filter(text => text === old).length, 1, label);
      assert.equal(Object.keys(after).length, 3, label);
      assert.equal(result.status, status, label);
      assert.match(result.stdout, /backed up current[^]*restored/, label);
      assert.equal(result.stderr.replace(/^\[1\].*\n/m, ''), 'rcstack: a signal arrived during the replacement; the rollback was completed first\n', label);
    }
  }
});

test('a rollback that can neither publish nor put back names both errors and the only copy', () => {
  const failure = (code) => `() => { throw Object.assign(new Error('${code}: injected'), { code: '${code}' }); }`;
  const fixture = rollbackFixture();
  const old = fixture.read()[MAIN_PROFILE];
  const result = rollbackWithHook(fixture, `fs.linkSync = fs.copyFileSync = ${failure('ENOSPC')}; fs.renameSync = ${failure('EROFS')};`);
  const after = fixture.read();
  const [copy] = Object.keys(after).filter(name => after[name] === old);
  assert.equal(result.status, 1, result.stdout);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, `rcstack: error: ENOSPC: injected; putting the previous profile back failed too (EROFS: injected): move ${path.join(fixture.profiles, copy)} back to ${fixture.main}\n`);
  assert.deepEqual(Object.keys(after).sort(), [path.basename(fixture.saved), copy].sort());

  // Only removing the second name fails: the profile is back, so nothing is reported as missing.
  const linked = rollbackFixture();
  const current = linked.read()[MAIN_PROFILE];
  const kept = rollbackWithHook(linked, `fs.linkSync = (from, to) => (from.includes('.rollback.') ? fs.copyFileSync() : linkSync(from, to));
  fs.copyFileSync = ${failure('ENOSPC')}; fs.unlinkSync = ${failure('EROFS')};`);
  assert.equal(kept.status, 1);
  assert.equal(kept.stderr, 'rcstack: error: ENOSPC: injected\n');
  assert.equal(linked.read()[MAIN_PROFILE], current);
});

// Everything a refused rollback must leave alone, with each entry's type, identity, mode and content.
function profileEntries(profiles) {
  return Object.fromEntries(fs.readdirSync(profiles).sort().map(name => {
    const file = path.join(profiles, name);
    const st = fs.lstatSync(file);
    return [name, [st.mode, st.ino, st.isFile() ? fs.readFileSync(file, 'utf8') : st.isSymbolicLink() ? fs.readlinkSync(file) : '']];
  }));
}

test('rollback refuses every target that is not a regular file, in the preview too', () => {
  const pipe = file => assert.equal(spawnSync('mkfifo', [file], { env: gitEnv() }).status, 0);
  const aside = path.join(freshDir('rollback-aside'), 'aside.yaml');
  fs.copyFileSync(path.join(ROOT, 'profiles', MAIN_PROFILE), aside);
  for (const [kind, make] of [
    ['pipe', pipe],
    ['directory', file => fs.mkdirSync(file)],
    ['link to a valid profile', file => fs.symlinkSync(aside, file)],
    ['dangling link', file => fs.symlinkSync(`${aside}.gone`, file)],
  ]) {
    const { main, saved, profiles, run } = rollbackFixture(null);
    make(main);
    const before = profileEntries(profiles);
    for (const args of [['--latest', '--dry-run'], ['--latest'], ['--profile', path.basename(saved), '--dry-run'], ['--profile', path.basename(saved)]]) {
      const res = run(['rollback', ...args]);
      assert.equal(res.status, 1, `${kind} ${args}\n${res.stdout}`);
      assert.equal(res.stderr, `rcstack: error: refusing to overwrite non-regular target: ${main}\n`);
      assert.equal(res.stdout, '');
      assert.deepEqual(profileEntries(profiles), before, `${kind} ${args}`);
    }
  }
  // An absent target is still restored.
  const absent = rollbackFixture(null);
  assert.equal(absent.run(['rollback', '--latest']).status, 0);
  assert.equal(fs.readFileSync(absent.main, 'utf8'), fs.readFileSync(absent.saved, 'utf8'));
});

test('rollback puts back a pipe or link that appears after its last check', () => {
  for (const kind of ['pipe', 'link']) {
    const { main, profiles, run } = rollbackFixture();
    const special = path.join(profiles, 'special');
    if (kind === 'link') fs.symlinkSync('/nonexistent/profile', special);
    else assert.equal(spawnSync('mkfifo', [special], { env: gitEnv() }).status, 0);
    const before = profileEntries(profiles);
    const preload = path.join(freshDir('rollback-swap'), 'swap.cjs');
    fs.writeFileSync(preload, `
const fs = require('node:fs');
const { renameSync } = fs;
const target = ${JSON.stringify(main)};
fs.renameSync = (from, to) => {
  if (from === target) {
    renameSync(target, ${JSON.stringify(path.join(profiles, 'previous'))});
    renameSync(${JSON.stringify(special)}, target);
  }
  return renameSync(from, to);
};
`);
    const res = run(['rollback', '--latest'], { NODE_OPTIONS: `--require ${preload}` });
    assert.equal(res.status, 1, res.stdout);
    assert.equal(res.stderr, `rcstack: error: refusing to overwrite non-regular target: ${main}\n`);
    const { special: swapped, [MAIN_PROFILE]: current, ...others } = before;
    assert.deepEqual(profileEntries(profiles), { ...others, previous: current, [MAIN_PROFILE]: swapped }, kind);
  }
});

test('version and the structured commands refuse an empty home like the other commands', () => {
  const { home, rc, run } = shellFixture();
  const local = path.join(home, '.rcstack');
  const message = 'no home directory: set $HOME or pass --home <dir>';
  const empty = { HOME: '', RCSTACK_HOME: '' };
  const structured = [['route', 'quick-fix'], ['who-reviews', 'nobody'], ['stats'], ['gate']];
  for (const args of [['status'], ['version'], ...structured]) {
    const refused = run(args, empty);
    assert.equal(refused.status, 1, args.join(' ') + refused.stdout);
    assert.equal(refused.stderr, `rcstack: error: ${message}\n`, args.join(' '));
    assert.equal(refused.stdout, '');
  }
  for (const args of structured) {
    const refused = run([...args, '--json'], empty);
    assert.equal(refused.status, 1, args.join(' ') + refused.stdout);
    assert.equal(refused.stderr, '');
    assert.deepEqual(JSON.parse(refused.stdout), { status: 'ERROR', error: message });
  }
  // Every explicit selector gives the same result as a normal home does.
  fs.symlinkSync(rc, local);
  for (const args of [['version'], ...structured]) {
    const expected = run(args);
    assert.doesNotMatch(expected.stderr, /no home directory|not installed/);
    if (args[0] === 'version') assert.match(expected.stdout, /rcstack 9\.8\.7/);
    for (const [flags, env] of [
      [['--home', home], empty], [['--home=' + home], empty], [['--rcstack-home', rc], empty],
      [['--rcstack-home=' + rc], empty], [[], { HOME: '', RCSTACK_HOME: rc }],
    ]) {
      const selected = run([...args, ...flags], env);
      const label = JSON.stringify([...args, ...flags]);
      assert.equal(selected.status, expected.status, label + selected.stdout + selected.stderr);
      const plain = text => text.replaceAll(local, rc);
      assert.equal(plain(selected.stdout), plain(expected.stdout), label);
      assert.equal(plain(selected.stderr), plain(expected.stderr), label);
    }
  }
});
