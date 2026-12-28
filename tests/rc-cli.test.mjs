// Hermetic unit tests for scripts/rc-cli.mjs (route, who-reviews, stats, gate).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync as spawnChild } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { globToRegExp, parseYaml } from '../scripts/verify.mjs';
import { contributorConflict } from '../scripts/rc-receipt.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SANDBOX = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rcstack-rc-cli-'));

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

let n = 0;
function freshDir(prefix) {
  n += 1;
  const dir = path.join(SANDBOX, `${prefix}-${n}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// git exports its location to hooks and `rebase --exec`, and a child that inherits it writes to that
// repository instead of its fixture. Every child in this file starts here, without those variables.
const GIT_LOCATION = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX',
];
function spawnSync(file, args, options = {}) {
  const env = { ...(options.env ?? process.env) };
  for (const name of GIT_LOCATION) delete env[name];
  return spawnChild(file, args, { ...options, env });
}

// The limit of a child that must not wait on a named pipe. A blocked child never finishes, so it fails at any
// limit; a long one only keeps an ordinary call on a busy machine from being taken for a blocked one.
const BLOCKED_MS = 60000;

function gitEnv() {
  const { RCSTACK_HOME: _inherited, ...inherited } = process.env;
  return {
    ...inherited,
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'rcstack-test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'rcstack-test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
}

function installSandbox() {
  const home = freshDir('home');
  const res = spawnSync('bash', [path.join(ROOT, 'adapters/install.sh'), '--home', home], {
    encoding: 'utf8',
    env: { ...gitEnv(), HOME: home },
  });
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  return { home, rc: path.join(home, '.rcstack'), cli: path.join(home, '.local/bin/rcstack') };
}

function runCli(cli, home, args) {
  return spawnSync(cli, args, { encoding: 'utf8', env: { ...gitEnv(), HOME: home } });
}

test('fixture children never write to a repository named by inherited git location variables', () => {
  const decoy = freshDir('decoy');
  const git = (...args) => {
    const result = spawnSync('git', ['-C', decoy, ...args], { encoding: 'utf8', env: gitEnv() });
    assert.equal(result.status, 0, result.stderr);
  };
  git('init', '-q', '-b', 'decoy');
  fs.writeFileSync(path.join(decoy, 'kept'), 'kept');
  git('add', 'kept');
  git('commit', '-qm', 'decoy');
  const snapshot = () => fs.readdirSync(decoy, { recursive: true }).sort().map((name) => {
    const file = path.join(decoy, name);
    return [name, fs.statSync(file).isFile() ? fs.readFileSync(file).toString('base64') : null];
  });
  const before = snapshot();
  const dir = path.join(decoy, '.git');
  const location = {
    GIT_DIR: dir, GIT_WORK_TREE: decoy, GIT_COMMON_DIR: dir, GIT_INDEX_FILE: path.join(dir, 'index'),
    GIT_OBJECT_DIRECTORY: path.join(dir, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(dir, 'objects'),
    GIT_NAMESPACE: 'decoy', GIT_CEILING_DIRECTORIES: SANDBOX, GIT_PREFIX: 'decoy/',
  };
  const old = Object.fromEntries(Object.keys(location).map((name) => [name, process.env[name]]));
  const cases = [['GIT_DIR'], ['GIT_DIR', 'GIT_WORK_TREE'], ['GIT_INDEX_FILE'], ['GIT_OBJECT_DIRECTORY'], Object.keys(location)];
  try {
    for (const names of cases) {
      for (const name of Object.keys(location)) delete process.env[name];
      for (const name of names) process.env[name] = location[name];
      const f = gateFixture();
      assert.deepEqual(snapshot(), before, `${names}: the decoy is unchanged`);
      f.state('init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'test');
      assert.equal(f.gate().data.status, 'FAIL', `${names}: the gate reads the fixture`);
      const inherited = spawnSync(process.execPath, ['-p', 'JSON.stringify(Object.keys(process.env))'], { encoding: 'utf8' });
      assert.deepEqual(JSON.parse(inherited.stdout).filter((name) => Object.hasOwn(location, name)), []);
      assert.deepEqual(snapshot(), before, `${names}: the decoy is unchanged`);
    }
  } finally {
    for (const [name, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('fixture runtime isolation keeps structured commands under the test home', () => {
  const home = freshDir('isolated-home');
  const old = process.env.RCSTACK_HOME;
  try {
    process.env.RCSTACK_HOME = freshDir('inherited-runtime');
    assert.equal(Object.hasOwn(gitEnv(), 'RCSTACK_HOME'), false);
    const direct = runCli(process.execPath, home, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'stats', '--json']);
    assert.equal(direct.status, 0, direct.stderr);
    assert.equal(JSON.parse(direct.stdout).file, path.join(home, '.rcstack/runtime/telemetry.jsonl'));
    const result = runCli(path.join(ROOT, 'adapters/rcstack.sh'), home, ['stats', '--json']);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(path.join(home, '.rcstack/dist')), result.stderr);
  } finally {
    if (old === undefined) delete process.env.RCSTACK_HOME;
    else process.env.RCSTACK_HOME = old;
  }
});

describe('rcstack route & who-reviews (scripts/rc-cli.mjs)', () => {
  test('route projects tier, floor, capability chains, and reviewers and rejects tier downgrade', () => {
    const { home, cli } = installSandbox();
    const res = runCli(cli, home, ['route', 'feature-build', '--home', home, '--json']);
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    const data = JSON.parse(res.stdout);
    assert.equal(data.profile, 'rcstack-engineering');
    assert.equal(data.playbook, 'engineering/feature-build');
    assert.equal(data.tier, 2);
    assert.equal(data.required_assurance, 'A2');
    assert.equal(data.capabilities.primary_builder.primary, 'Claude Opus 5.5');
    assert.equal(data.reviewers['Claude Opus 5.5'].primary, 'Gemini 4 Neon');
    assert.equal(data.reviewers['Claude Opus 5.5'].fallback, 'GPT 6.2 Sol');

    const downgrade = runCli(cli, home, ['route', 'feature-build', '--tier', '1', '--home', home]);
    assert.equal(downgrade.status, 1);
    assert.match(downgrade.stderr, /cannot lower tier/);

    const unknown = runCli(cli, home, ['route', 'nonexistent', '--home', home]);
    assert.equal(unknown.status, 1);
  });

  test('route resolves all three v0.3.5 playbooks with expected domains, tiers, floors, gates, and reviewers', () => {
    const { home, cli } = installSandbox();

    // 1. engineering/tool-iterate (T1/A1, default T1 gates only)
    const toolRes = runCli(cli, home, ['route', 'tool-iterate', '--home', home, '--json']);
    assert.equal(toolRes.status, 0, `${toolRes.stdout}\n${toolRes.stderr}`);
    const toolData = JSON.parse(toolRes.stdout);
    assert.equal(toolData.profile, 'rcstack-engineering');
    assert.equal(toolData.playbook, 'engineering/tool-iterate');
    assert.equal(toolData.tier, 1);
    assert.equal(toolData.required_assurance, 'A1');
    assert.equal(toolData.gates.require_verify, true);
    assert.equal(toolData.gates.require_spec, false);
    assert.equal(toolData.gates.require_state_file, false);
    assert.equal(toolData.gates.require_receipt_gate, false);
    assert.equal(toolData.gates.require_cross_model_audit, false);
    assert.equal(toolData.gates.require_review_map, false);
    assert.equal(toolData.gates.log_telemetry, false);
    assert.equal(toolData.capabilities.vibe_executor.primary, 'Claude Fable 5.2');
    assert.equal(runCli(cli, home, ['route', 'tool-iterate', '--tier', '0', '--home', home]).status, 1);

    // 2. research/behavior-to-spec (T2/A2, all T2 gates true)
    const b2sRes = runCli(cli, home, ['route', 'behavior-to-spec', '--home', home, '--json']);
    assert.equal(b2sRes.status, 0, `${b2sRes.stdout}\n${b2sRes.stderr}`);
    const b2sData = JSON.parse(b2sRes.stdout);
    assert.equal(b2sData.profile, 'rcstack-research');
    assert.equal(b2sData.playbook, 'research/behavior-to-spec');
    assert.equal(b2sData.tier, 2);
    assert.equal(b2sData.required_assurance, 'A2');
    for (const gate of ['require_spec', 'require_state_file', 'require_verify', 'require_receipt_gate', 'require_cross_model_audit', 'require_review_map', 'log_telemetry']) {
      assert.equal(b2sData.gates[gate], true, `behavior-to-spec gate ${gate}`);
    }
    assert.ok(b2sData.capabilities.deep_grounding);
    assert.ok(b2sData.capabilities.systems_research);
    assert.ok(b2sData.capabilities.architect_blueprint);
    assert.equal(b2sData.reviewers['Claude Fable 5.2'].primary, 'Gemini 4 Neon');
    assert.equal(runCli(cli, home, ['route', 'behavior-to-spec', '--tier', '1', '--home', home]).status, 1);

    // 3. engineering/tradeoff-review (T2/A2, architect_blueprint as advocate/report author, distinct adversarial reviewer)
    const toRes = runCli(cli, home, ['route', 'tradeoff-review', '--home', home, '--json']);
    assert.equal(toRes.status, 0, `${toRes.stdout}\n${toRes.stderr}`);
    const toData = JSON.parse(toRes.stdout);
    assert.equal(toData.profile, 'rcstack-engineering');
    assert.equal(toData.playbook, 'engineering/tradeoff-review');
    assert.equal(toData.tier, 2);
    assert.equal(toData.required_assurance, 'A2');
    for (const gate of ['require_spec', 'require_state_file', 'require_verify', 'require_receipt_gate', 'require_cross_model_audit', 'require_review_map', 'log_telemetry']) {
      assert.equal(toData.gates[gate], true, `tradeoff-review gate ${gate}`);
    }
    assert.equal(toData.capabilities.architect_blueprint.primary, 'Claude Fable 5.2');
    assert.equal(toData.reviewers['Claude Fable 5.2'].primary, 'Gemini 4 Neon');
    assert.equal(toData.reviewers['Claude Fable 5.2'].fallback, 'GPT 6.2 Sol');
    assert.equal(runCli(cli, home, ['route', 'tradeoff-review', '--tier', '1', '--home', home]).status, 1);
  });

  test('route resolves all three v0.3.6 playbooks with expected domains, tiers, floors, gates, and reviewers, and rejects council', () => {
    const { home, cli } = installSandbox();
    const allT2Gates = ['require_spec', 'require_state_file', 'require_verify', 'require_receipt_gate', 'require_cross_model_audit', 'require_review_map', 'log_telemetry'];

    // 1. engineering/artifact-build (T2/A2)
    const artRes = runCli(cli, home, ['route', 'artifact-build', '--home', home, '--json']);
    assert.equal(artRes.status, 0, `${artRes.stdout}\n${artRes.stderr}`);
    const artData = JSON.parse(artRes.stdout);
    assert.equal(artData.profile, 'rcstack-engineering');
    assert.equal(artData.playbook, 'engineering/artifact-build');
    assert.equal(artData.tier, 2);
    assert.equal(artData.required_assurance, 'A2');
    for (const gate of allT2Gates) assert.equal(artData.gates[gate], true, `artifact-build gate ${gate}`);
    assert.ok(artData.capabilities.systems_research);
    assert.ok(artData.capabilities.architect_blueprint);
    assert.ok(artData.capabilities.primary_builder);
    assert.equal(runCli(cli, home, ['route', 'artifact-build', '--tier', '1', '--home', home]).status, 1);

    // 2. research/acquire-taste (T2/A2)
    const tasteRes = runCli(cli, home, ['route', 'acquire-taste', '--home', home, '--json']);
    assert.equal(tasteRes.status, 0, `${tasteRes.stdout}\n${tasteRes.stderr}`);
    const tasteData = JSON.parse(tasteRes.stdout);
    assert.equal(tasteData.profile, 'rcstack-research');
    assert.equal(tasteData.playbook, 'research/acquire-taste');
    assert.equal(tasteData.tier, 2);
    assert.equal(tasteData.required_assurance, 'A2');
    for (const gate of allT2Gates) assert.equal(tasteData.gates[gate], true, `acquire-taste gate ${gate}`);
    assert.ok(tasteData.capabilities.deep_grounding);
    assert.ok(tasteData.capabilities.systems_research);
    assert.ok(tasteData.capabilities.architect_blueprint);
    assert.equal(runCli(cli, home, ['route', 'acquire-taste', '--tier', '1', '--home', home]).status, 1);

    // 3. research/consensus (T2/A2) — offline route description only (does not claim live 3-model preflight)
    const conRes = runCli(cli, home, ['route', 'consensus', '--home', home, '--json']);
    assert.equal(conRes.status, 0, `${conRes.stdout}\n${conRes.stderr}`);
    const conData = JSON.parse(conRes.stdout);
    assert.equal(conData.profile, 'rcstack-research');
    assert.equal(conData.playbook, 'research/consensus');
    assert.equal(conData.tier, 2);
    assert.equal(conData.required_assurance, 'A2');
    for (const gate of allT2Gates) assert.equal(conData.gates[gate], true, `consensus gate ${gate}`);
    assert.ok(conData.capabilities.deep_grounding);
    assert.ok(conData.capabilities.systems_research);
    assert.ok(conData.capabilities.architect_blueprint);
    assert.equal(conData.reviewers['Claude Fable 5.2'].primary, 'Gemini 4 Neon');
    assert.equal(runCli(cli, home, ['route', 'consensus', '--tier', '1', '--home', home]).status, 1);

    // 4. council is NOT a registered playbook
    const councilRes = runCli(cli, home, ['route', 'council', '--home', home]);
    assert.equal(councilRes.status, 1);
  });

  test('route projects the registered Socratic require_verify exemption only at its default T1/A0 (DEC-018, DEC-047)', () => {
    const { home, rc, cli } = installSandbox();
    const quietGates = ['require_spec', 'require_state_file', 'require_receipt_gate', 'require_cross_model_audit', 'require_review_map', 'log_telemetry'];
    const allGates = [...quietGates, 'require_verify'];

    // Default and explicit T1 both project T1/A0 with no verify gate.
    for (const args of [['route', 'socratic-session'], ['route', 'study/socratic-session', '--tier', '1']]) {
      const res = runCli(cli, home, [...args, '--home', home, '--json']);
      assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
      const data = JSON.parse(res.stdout);
      assert.equal(data.profile, 'rcstack-study');
      assert.equal(data.playbook, 'study/socratic-session');
      assert.equal(data.tier, 1);
      assert.equal(data.required_assurance, 'A0', `${args.join(' ')} floor`);
      for (const gate of allGates) assert.equal(data.gates[gate], false, `${args.join(' ')} gate ${gate}`);

      const human = runCli(cli, home, [...args, '--home', home]);
      assert.equal(human.status, 0, `${human.stdout}\n${human.stderr}`);
      assert.match(human.stdout, /tier\/floor:\s+T1 \(A0\)/);
      assert.match(human.stdout, /gates:\s+none\n/);
    }

    // Escalation restores the tier floor and every tier gate, including verify.
    for (const tier of [2, 3]) {
      const data = JSON.parse(runCli(cli, home, ['route', 'socratic-session', '--tier', String(tier), '--home', home, '--json']).stdout);
      assert.equal(data.tier, tier);
      assert.equal(data.required_assurance, `A${tier}`);
      for (const gate of allGates) assert.equal(data.gates[gate], true, `T${tier} socratic gate ${gate}`);
      const human = runCli(cli, home, ['route', 'socratic-session', '--tier', String(tier), '--home', home]);
      assert.match(human.stdout, new RegExp(`tier/floor:\\s+T${tier} \\(A${tier}\\)`));
      assert.match(human.stdout, /gates:\s+.*require_verify/);
    }
    assert.equal(runCli(cli, home, ['route', 'socratic-session', '--tier', '0', '--home', home]).status, 1);

    // Neighboring T1 playbooks keep their floor and verify gate.
    for (const neighbor of ['vibe-iterate', 'tool-iterate']) {
      const data = JSON.parse(runCli(cli, home, ['route', neighbor, '--home', home, '--json']).stdout);
      assert.equal(data.tier, 1);
      assert.equal(data.required_assurance, 'A1');
      assert.equal(data.gates.require_verify, true, `${neighbor} keeps require_verify`);
    }

    // Installed metadata that no longer matches the registered exception is never relaxed.
    const pbPath = path.join(rc, 'dist/skills/rc-router/playbooks/study/socratic-session.md');
    const original = fs.readFileSync(pbPath, 'utf8');
    const mode = fs.statSync(pbPath).mode;
    fs.chmodSync(path.dirname(pbPath), 0o755);
    fs.chmodSync(pbPath, 0o644);
    for (const [from, to] of [['required_assurance: A0', 'required_assurance: A1'], ['name: socratic-session', 'name: socratic-other'], ['profile: rcstack-study', 'profile: rcstack-research']]) {
      assert.ok(original.includes(from), `fixture contains ${from}`);
      fs.writeFileSync(pbPath, original.replace(from, to));
      const res = runCli(cli, home, ['route', 'socratic-session', '--home', home, '--json']);
      assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
      const data = JSON.parse(res.stdout);
      assert.equal(data.required_assurance, 'A1', `${to} floor`);
      assert.equal(data.gates.require_verify, true, `${to} keeps require_verify`);
    }
    // An explicit tier must not mask a different default in the installed playbook.
    fs.writeFileSync(pbPath, original.replace('default_tier: 1', 'default_tier: 0'));
    const forced = runCli(cli, home, ['route', 'socratic-session', '--tier', '1', '--home', home, '--json']);
    assert.equal(forced.status, 0, forced.stderr);
    const projected = JSON.parse(forced.stdout);
    assert.equal(projected.required_assurance, 'A1');
    assert.equal(projected.gates.require_verify, true);
    fs.writeFileSync(pbPath, original);
    fs.chmodSync(pbPath, mode);
  });

  test('who-reviews matches catalog spellings via sameModel, respects tier1_primary, and rejects exclusive models', () => {
    const { home, cli } = installSandbox();
    const sol = runCli(cli, home, ['who-reviews', 'gpt-6.2-sol', '--tier', '1', '--home', home, '--json']);
    assert.equal(sol.status, 0, `${sol.stdout}\n${sol.stderr}`);
    const data = JSON.parse(sol.stdout);
    assert.equal(data.builder, 'GPT 6.2 Sol');
    assert.equal(data.primary, 'Claude Opus 5.5');
    assert.equal(data.tier1_primary, 'Gemini 4 Neon');
    assert.equal(data.active_primary, 'Gemini 4 Neon');
    assert.equal(data.fallback, 'Gemini 4 Neon');

    const excl = runCli(cli, home, ['who-reviews', 'gemini-4-hydrogen', '--home', home]);
    assert.equal(excl.status, 1);
    assert.match(excl.stderr, /exclusive capability/);
  });
});

describe('rcstack stats (scripts/rc-cli.mjs)', () => {
  test('aggregates telemetry, excludes degraded rows from reviewer metrics (DEC-017), and warns on malformed lines', () => {
    const { home, rc, cli } = installSandbox();
    const empty = runCli(cli, home, ['stats', '--home', home, '--json']);
    assert.equal(empty.status, 0, empty.stderr);
    assert.equal(JSON.parse(empty.stdout).total_runs, 0);

    const rows = [
      JSON.stringify({
        schema_version: 1, ts: '2026-11-28T10:00:00Z', repo: 'app', branch: 'main',
        profile: 'rcstack-engineering', playbook: 'feature-build', risk_tier: 2,
        required_assurance: 'A2', achieved_assurance: 'A2',
        builders: ['Claude Opus 5.5'], reviewers: ['Gemini 4 Neon'],
        degraded_single_harness: false, verify_attempts: 2,
        audit_accepted: { 'Gemini 4 Neon': 3 }, audit_dismissed: { 'Gemini 4 Neon': 1 },
        overridden: false, escalated_from_tier: null,
      }),
      JSON.stringify({
        schema_version: 1, ts: '2026-11-28T11:00:00Z', repo: 'app', branch: 'feat',
        profile: 'rcstack-engineering', playbook: 'feature-build', risk_tier: 2,
        required_assurance: 'A2', achieved_assurance: 'A1',
        builders: ['Claude Opus 5.5'], reviewers: ['Ghost Reviewer'],
        degraded_single_harness: true, verify_attempts: 1,
        audit_accepted: { 'Ghost Reviewer': 5 }, audit_dismissed: {},
        overridden: true, escalated_from_tier: 1,
      }),
      '{not-valid-json',
    ];
    fs.writeFileSync(path.join(rc, 'runtime/telemetry.jsonl'), `${rows.join('\n')}\n`);

    const res = runCli(cli, home, ['stats', '--home', home, '--json']);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stderr, /warning: line 3 is invalid JSON/);
    const stats = JSON.parse(res.stdout);
    assert.equal(stats.total_runs, 2);
    assert.equal(stats.malformed_rows, 1);
    assert.equal(stats.floor_met, 1);
    assert.equal(stats.assurance_gaps, 1);
    assert.equal(stats.degraded_runs, 1);
    assert.equal(stats.overridden_runs, 1);
    assert.equal(stats.escalated_runs, 1);
    assert.equal(stats.reviewers['Gemini 4 Neon'].accepted, 3);
    assert.equal(stats.reviewers['Ghost Reviewer'], undefined, 'degraded rows must never supply reviewer metrics');
  });
});

describe('rcstack gate (scripts/rc-cli.mjs)', () => {
  test('checks active shadow-git state, fails on drift or assurance gap, and honours --require-state', () => {
    const { home, rc, cli } = installSandbox();
    const repo = freshDir('gate-repo');
    const runGit = (args) => assert.equal(spawnSync('git', ['-C', repo, ...args], { env: gitEnv() }).status, 0);
    runGit(['init', '-q', '-b', 'main']);
    fs.writeFileSync(path.join(repo, 'f.txt'), 'v1\n');
    runGit(['add', 'f.txt']);
    runGit(['commit', '-q', '-m', 'init']);

    // Idle repo: passes by default, fails with --require-state
    const idle = runCli(cli, home, ['gate', '--repo', repo, '--home', home, '--json']);
    assert.equal(idle.status, 0, idle.stdout);
    assert.equal(JSON.parse(idle.stdout).status, 'PASS');

    const reqIdle = runCli(cli, home, ['gate', '--repo', repo, '--home', home, '--require-state', '--json']);
    assert.equal(reqIdle.status, 1);

    // Open Tier 2 state (achieved A0 < floor A2) -> gate fails
    const init = runCli(cli, home, [
      'state', 'init', '--repo', repo, '--runtime-dir', path.join(rc, 'runtime'),
      '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'gate test',
    ]);
    assert.equal(init.status, 0, init.stderr);

    const lowAssurance = runCli(cli, home, ['gate', '--repo', repo, '--home', home, '--json']);
    assert.equal(lowAssurance.status, 1);
    assert.match(lowAssurance.stdout, /below required floor A2/);

    // Dirty tree causes drift -> gate reports drift
    fs.writeFileSync(path.join(repo, 'f.txt'), 'dirty\n');
    const drift = runCli(cli, home, ['gate', '--repo', repo, '--home', home, '--json']);
    assert.equal(drift.status, 1);
    assert.match(drift.stdout, /git drift detected/);
  });

  test('gate --receipt works with both file path and piped stdin (-) and enforces --min-assurance', () => {
    const { home, cli } = installSandbox();
    const repo = freshDir('gate-receipt-repo');
    const runGit = (args) => {
      const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: gitEnv() });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    runGit(['init', '-q', '-b', 'main']);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'v1\n');
    runGit(['add', 'a.txt']);
    runGit(['commit', '-q', '-m', 'base']);
    const baseSha = runGit(['rev-parse', 'HEAD']);

    fs.writeFileSync(path.join(repo, 'a.txt'), 'v2\n');
    runGit(['add', 'a.txt']);
    runGit(['commit', '-q', '-m', 'change']);
    const headSha = runGit(['rev-parse', 'HEAD']);

    const receiptText = [
      'slice: "update a.txt"',
      `base_sha: "${baseSha}"`,
      `head_sha: "${headSha}"`,
      'files_touched:',
      '  - "a.txt"',
      'verify_cmd: "true"',
      'verify_exit_code: 0',
      'checks_passed:',
      '  - "mechanical"',
      'audit_blockers: null',
      'audit_majors: null',
      'assumptions: []',
      'review_hotspot:',
      '  - "a.txt:1"',
      '',
    ].join('\n');

    const receiptFile = path.join(freshDir('receipt'), 'work-receipt.yaml');
    fs.writeFileSync(receiptFile, receiptText);

    // File mode: A1 meets default floor A1, fails floor A2
    const fileOk = runCli(cli, home, ['gate', '--repo', repo, '--receipt', receiptFile, '--home', home, '--json']);
    assert.equal(fileOk.status, 0, `${fileOk.stdout}\n${fileOk.stderr}`);
    assert.equal(JSON.parse(fileOk.stdout).achieved_assurance, 'A1');

    const fileLow = runCli(cli, home, ['gate', '--repo', repo, '--receipt', receiptFile, '--min-assurance', 'A2', '--home', home, '--json']);
    assert.equal(fileLow.status, 1);
    assert.match(fileLow.stdout, /below required floor A2/);

    // Piped stdin mode (`--receipt -`): must forward stdin to rc-receipt.mjs
    const stdinOk = spawnSync(cli, ['gate', '--repo', repo, '--receipt', '-', '--home', home, '--json'], {
      encoding: 'utf8',
      input: receiptText,
      env: { ...gitEnv(), HOME: home },
    });
    assert.equal(stdinOk.status, 0, `${stdinOk.stdout}\n${stdinOk.stderr}`);
    assert.equal(JSON.parse(stdinOk.stdout).achieved_assurance, 'A1');

    const audited = receiptText.replace('audit_blockers: null','audit_blockers: 0')
      .replace('audit_majors: null','audit_majors: 0').replace('checks_passed:', 'checks_passed:\n  - "behavioral"');
    fs.writeFileSync(receiptFile, audited);
    const auditFile = path.join(path.dirname(receiptFile), 'audit.json');
    fs.writeFileSync(auditFile, JSON.stringify({
      schema_version: 1, base_sha: baseSha, head_sha: headSha, verified_head: headSha,
      contributors: ['writer 1', 'author 1'], reviewer: 'independent 1', fresh_context: true,
      verdict: 'APPROVE', cross_family: false, audit_blockers: 0, audit_majors: 0,
    }));
    const gate = ['gate', '--repo', repo, '--min-assurance', 'A2', '--json'];
    const proof = ['--audit', auditFile, '--contributor','author 1','--contributor','writer 1'];
    const file = [...gate, '--receipt', receiptFile];
    assert.equal(runCli(cli,home,file).status, 1);
    assert.equal(runCli(cli,home,[...file,...proof]).status, 0);
    assert.equal(runCli(cli,home,[...gate,...proof]).status, 1);
    assert.equal(runCli(cli,home,[...file,...proof,'--audit',auditFile]).status, 1);
    assert.equal(runCli(cli,home,[...file,...proof.slice(0,-2)]).status, 1);
    const stdin = spawnSync(cli,[...gate,'--receipt','-',...proof],{
      encoding:'utf8',input:audited,env:{...gitEnv(),HOME:home},
    });
    assert.equal(stdin.status,0,stdin.stderr + stdin.stdout);
    runGit(['commit','--allow-empty','-qm','new head']);
    const stale = runCli(cli,home,[...file,...proof]);
    assert.equal(stale.status,1);
    assert.match(stale.stdout,/current HEAD/);
  });
});

// Test-only fixture helper for Walkthrough 1 documentation checks.
// Procedural conventions in engineering/tool-iterate.md are verified here on the fixture;
// rcstack itself enforces only T1 route/gate rules mechanically.
function validateToolFixtureDocs(repo, toolRel, helpText) {
  const errors = [];
  const agentsPath = path.join(repo, 'AGENTS.md');
  const readmePath = path.join(repo, 'tools/README.md');
  if (!fs.existsSync(agentsPath) || !fs.readFileSync(agentsPath, 'utf8').includes('tools/README.md')) {
    errors.push('root AGENTS.md must point to tools/README.md');
  }
  if (fs.existsSync(path.join(repo, 'tools/AGENTS.md'))) {
    errors.push('tools/AGENTS.md should not be added when tools/ needs no distinct rules');
  }
  if (!fs.existsSync(readmePath)) {
    errors.push('missing tools/README.md index');
  } else {
    const readme = fs.readFileSync(readmePath, 'utf8');
    for (const token of [toolRel, 'Purpose:', 'When to use:', 'Invocation help:']) {
      if (!readme.includes(token)) errors.push(`tools/README.md missing "${token}"`);
    }
  }
  for (const section of ['Usage:', 'Inputs:', 'Outputs:', 'Side effects:', 'Prerequisites:', 'Verify:']) {
    if (!helpText.includes(section)) errors.push(`--help output missing "${section}"`);
  }
  return errors;
}

const SAMPLE_TOOL_SOURCE = [
  "import fs from 'node:fs';",
  "import process from 'node:process';",
  '',
  'const HELP = [',
  "  'Usage: node tools/summarize-csv.mjs --left <a.csv> --right <b.csv> [--key <col>] [--format table|json]',",
  "  'Inputs: --left, --right CSV paths; --key (default id); --format (table|json, default table)',",
  "  'Outputs: diff summary to stdout (table text or JSON object)',",
  "  'Side effects: read-only; writes only to stdout/stderr',",
  "  'Prerequisites: Node.js >= 20',",
  "  'Verify: node --check tools/summarize-csv.mjs',",
  "].join('\\n');",
  '',
  'function parseCsv(filePath, keyCol) {',
  '  if (!fs.existsSync(filePath)) {',
  '    console.error(`input file not found: ${filePath}`);',
  '    process.exit(1);',
  '  }',
  "  const lines = fs.readFileSync(filePath, 'utf8').trim().split(/\\r?\\n/);",
  "  const headers = lines[0].split(',');",
  '  const keyIdx = headers.indexOf(keyCol);',
  '  if (keyIdx === -1) {',
  '    console.error(`missing key column: ${keyCol}`);',
  '    process.exit(1);',
  '  }',
  '  const map = new Map();',
  '  for (const line of lines.slice(1)) {',
  "    const cols = line.split(',');",
  '    const row = Object.fromEntries(headers.map((h, i) => [h, cols[i] ?? ""]));',
  '    map.set(cols[keyIdx], row);',
  '  }',
  '  return map;',
  '}',
  '',
  'const args = process.argv.slice(2);',
  "if (args.includes('--help') || args.includes('-h')) {",
  '  console.log(HELP);',
  '  process.exit(0);',
  '}',
  "const opts = { key: 'id', format: 'table' };",
  'for (let i = 0; i < args.length; i += 2) {',
  '  const flag = args[i];',
  '  const val = args[i + 1];',
  "  if (flag === '--left') opts.left = val;",
  "  else if (flag === '--right') opts.right = val;",
  "  else if (flag === '--key') opts.key = val;",
  "  else if (flag === '--format') opts.format = val;",
  '  else {',
  '    console.error(`unknown argument: ${flag}`);',
  '    process.exit(1);',
  '  }',
  '}',
  'if (!opts.left || !opts.right) {',
  "  console.error('both --left and --right are required');",
  '  process.exit(1);',
  '}',
  "if (!['table', 'json'].includes(opts.format)) {",
  '  console.error(`unsupported format: ${opts.format}`);',
  '  process.exit(1);',
  '}',
  'const left = parseCsv(opts.left, opts.key);',
  'const right = parseCsv(opts.right, opts.key);',
  'const changed = [];',
  'for (const [key, lRow] of left) {',
  '  const rRow = right.get(key);',
  '  if (!rRow || JSON.stringify(lRow) !== JSON.stringify(rRow)) {',
  '    changed.push({ key, left: lRow, right: rRow ?? null });',
  '  }',
  '}',
  "if (opts.format === 'json') {",
  '  console.log(JSON.stringify({ key: opts.key, differences: changed.length, changed }));',
  '} else {',
  '  console.log(`${changed.length} difference(s)`);',
  '}',
  '',
].join('\n');

describe('v0.3.5 tool-iterate fixture walkthrough (AC2, AC3)', () => {
  test('executes a small project-owned tool with two input variations, a failure case, mechanical check, and zero T1 state/telemetry', () => {
    const { home, rc, cli } = installSandbox();
    const repo = freshDir('tool-iterate-project');
    const runGit = (args) => assert.equal(spawnSync('git', ['-C', repo, ...args], { env: gitEnv() }).status, 0);
    runGit(['init', '-q', '-b', 'main']);

    // Default T1 route gates: mechanical verify only; no spec, state, receipt, audit, review map, or telemetry.
    const routeRes = runCli(cli, home, ['route', 'tool-iterate', '--home', home, '--json']);
    assert.equal(routeRes.status, 0, `${routeRes.stdout}\n${routeRes.stderr}`);
    const route = JSON.parse(routeRes.stdout);
    assert.equal(route.profile, 'rcstack-engineering');
    assert.equal(route.playbook, 'engineering/tool-iterate');
    assert.equal(route.tier, 1);
    assert.equal(route.required_assurance, 'A1');
    assert.equal(route.gates.require_verify, true);
    for (const offGate of ['require_spec', 'require_state_file', 'require_receipt_gate', 'require_cross_model_audit', 'require_review_map', 'log_telemetry']) {
      assert.equal(route.gates[offGate], false, `tool-iterate T1 gate ${offGate} must stay false`);
    }

    // Build target project layout: root AGENTS.md pointer, tools/README.md index, and executable tool.
    fs.mkdirSync(path.join(repo, 'tools'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'fixtures'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Sample Project\n\nSee `tools/README.md` for project helper tools.\n');
    fs.writeFileSync(
      path.join(repo, 'tools/README.md'),
      [
        '# Project Tools',
        '',
        '## `tools/summarize-csv.mjs`',
        '- Purpose: Compare two CSV exports by key column in table or JSON format.',
        '- When to use: Comparing staging vs. production exports across releases.',
        '- Invocation help: `node tools/summarize-csv.mjs --help`',
        '',
      ].join('\n'),
    );
    const toolPath = path.join(repo, 'tools/summarize-csv.mjs');
    fs.writeFileSync(toolPath, SAMPLE_TOOL_SOURCE);
    fs.writeFileSync(path.join(repo, 'fixtures/left.csv'), 'id,line_id,amount\n1,42,10.00\n2,43,25.00\n');
    fs.writeFileSync(path.join(repo, 'fixtures/right-same.csv'), 'id,line_id,amount\n1,42,10.00\n2,43,25.00\n');
    fs.writeFileSync(path.join(repo, 'fixtures/right-diff.csv'), 'id,line_id,amount\n1,42,11.50\n2,43,25.00\n');

    // Help output and fixture documentation contract (positive + negative checks).
    const help = spawnSync(process.execPath, [toolPath, '--help'], { encoding: 'utf8', cwd: repo, env: gitEnv() });
    assert.equal(help.status, 0, help.stderr);
    assert.deepEqual(validateToolFixtureDocs(repo, 'tools/summarize-csv.mjs', help.stdout), []);
    assert.ok(
      validateToolFixtureDocs(repo, 'tools/summarize-csv.mjs', 'Usage: minimal').some((e) => /Side effects:/.test(e)),
      'missing required help metadata must fail fixture doc validation',
    );
    const brokenRepo = freshDir('tool-iterate-missing-index');
    fs.writeFileSync(path.join(brokenRepo, 'AGENTS.md'), '# Missing pointer\n');
    assert.ok(
      validateToolFixtureDocs(brokenRepo, 'tools/summarize-csv.mjs', help.stdout).length >= 2,
      'missing root pointer and tools/README.md index must fail fixture doc validation',
    );

    // Input variation 1: table summary on matching CSVs.
    const var1 = spawnSync(
      process.execPath,
      [toolPath, '--left', 'fixtures/left.csv', '--right', 'fixtures/right-same.csv', '--format', 'table'],
      { encoding: 'utf8', cwd: repo, env: gitEnv() },
    );
    assert.equal(var1.status, 0, var1.stderr);
    assert.equal(var1.stdout.trim(), '0 difference(s)');

    // Input variation 2: JSON diff keyed by line_id on modified CSVs.
    const var2 = spawnSync(
      process.execPath,
      [toolPath, '--left', 'fixtures/left.csv', '--right', 'fixtures/right-diff.csv', '--key', 'line_id', '--format', 'json'],
      { encoding: 'utf8', cwd: repo, env: gitEnv() },
    );
    assert.equal(var2.status, 0, var2.stderr);
    const diff = JSON.parse(var2.stdout);
    assert.equal(diff.key, 'line_id');
    assert.equal(diff.differences, 1);
    assert.equal(diff.changed[0].key, '42');
    assert.equal(diff.changed[0].left.amount, '10.00');
    assert.equal(diff.changed[0].right.amount, '11.50');

    // Failing case: missing input file exits non-zero with actionable stderr (does not swallow failure).
    const failMissing = spawnSync(
      process.execPath,
      [toolPath, '--left', 'fixtures/left.csv', '--right', 'fixtures/missing.csv'],
      { encoding: 'utf8', cwd: repo, env: gitEnv() },
    );
    assert.equal(failMissing.status, 1);
    assert.match(failMissing.stderr, /input file not found: fixtures\/missing\.csv/);

    // Second failing case: unsupported format exits non-zero.
    const failFormat = spawnSync(
      process.execPath,
      [toolPath, '--left', 'fixtures/left.csv', '--right', 'fixtures/right-same.csv', '--format', 'xml'],
      { encoding: 'utf8', cwd: repo, env: gitEnv() },
    );
    assert.equal(failFormat.status, 1);
    assert.match(failFormat.stderr, /unsupported format: xml/);

    // Mechanical verify command on the fixture tool.
    const syntax = spawnSync(process.execPath, ['--check', toolPath], { encoding: 'utf8', cwd: repo, env: gitEnv() });
    assert.equal(syntax.status, 0, syntax.stderr);

    // T1 boundary: rcstack gate passes idle and no state file or telemetry log was created.
    runGit(['add', '-A']);
    runGit(['commit', '-q', '-m', 'add project csv summary tool']);
    const gate = runCli(cli, home, ['gate', '--repo', repo, '--home', home, '--json']);
    assert.equal(gate.status, 0, `${gate.stdout}\n${gate.stderr}`);
    assert.equal(JSON.parse(gate.stdout).status, 'PASS');
    const stateEntries = fs.existsSync(path.join(rc, 'runtime/state')) ? fs.readdirSync(path.join(rc, 'runtime/state')) : [];
    assert.deepEqual(stateEntries, [], 'default T1 tool-iterate creates no task state file');
    assert.equal(fs.existsSync(path.join(rc, 'runtime/telemetry.jsonl')), false, 'default T1 tool-iterate creates no telemetry log');
  });

  test('reclassifies persistent writes and CI reliance to feature-build (T2) and auth/** paths to security-critical (T3)', () => {
    const { home, rc, cli } = installSandbox();

    // Persistent data writes / CI reliance -> T2 feature-build.
    const t2Res = runCli(cli, home, ['route', 'feature-build', '--home', home, '--json']);
    assert.equal(t2Res.status, 0, `${t2Res.stdout}\n${t2Res.stderr}`);
    const t2 = JSON.parse(t2Res.stdout);
    assert.equal(t2.profile, 'rcstack-engineering');
    assert.equal(t2.playbook, 'engineering/feature-build');
    assert.equal(t2.tier, 2);
    assert.equal(t2.required_assurance, 'A2');
    assert.equal(t2.gates.require_spec, true);
    assert.equal(t2.gates.require_cross_model_audit, true);

    // Protected paths matching tier3_path_patterns (e.g. auth/**) -> T3 security-critical.
    const t3Res = runCli(cli, home, ['route', 'security-critical', '--home', home, '--json']);
    assert.equal(t3Res.status, 0, `${t3Res.stdout}\n${t3Res.stderr}`);
    const t3 = JSON.parse(t3Res.stdout);
    assert.equal(t3.profile, 'rcstack-engineering');
    assert.equal(t3.playbook, 'engineering/security-critical');
    assert.equal(t3.tier, 3);
    assert.equal(t3.required_assurance, 'A3');
    assert.equal(t3.gates.require_spec, true);
    assert.equal(t3.gates.require_cross_model_audit, true);

    // Verify shipped profile tier3_path_patterns distinguish auth/** (T3) from persistent ledger writes (T2).
    const profileDoc = parseYaml(fs.readFileSync(path.join(rc, 'dist/defaults/profiles/rcstack-main.yaml'), 'utf8'));
    const patterns = profileDoc.tier3_path_patterns;
    assert.ok(patterns.includes('auth/**'), 'auth/** must be in tier3_path_patterns');
    const matchesTier3 = (rel) => patterns.some((pat) => globToRegExp(pat).test(rel));
    assert.equal(matchesTier3('auth/token-store.mjs'), true, 'auth/** path triggers Tier 3');
    assert.equal(matchesTier3('db/billing-ledger.mjs'), false, 'persistent ledger path stays Tier 2 unless a protected path is touched');
  });
});

// ------------------------------------------------------------------------------------------
// Reproducible HTML/SVG artifact fixture + test-only verification helpers for v0.3.6
// (AC2, AC3, AC4, AC5). These helpers validate fixture behavior and document conventions in
// tests only; they are NOT production scripts shipped to target repositories, and automated
// execution here does NOT replace real browser/renderer inspection or independent model audit.
// ------------------------------------------------------------------------------------------

const RETRY_ARTIFACT_DEFAULTS = Object.freeze({ baseMs: 200, factor: 2, attempts: 5, capMs: 2000 });

function buildRetryDelayArtifactHtml({ brokenOverflow = false } = {}) {
  const brokenCss = brokenOverflow
    ? `
    /* Deliberate visual defects for narrow-viewport renderer detection (AC4): */
    body { min-width: 780px; }
    .controls-grid { width: 780px; grid-template-columns: repeat(4, 190px); }
    .chart-card { position: relative; }
    .defect-overlap-badge {
      position: absolute;
      top: 12px;
      left: 16px;
      background: #b91c1c;
      color: #ffffff;
      padding: 6px 10px;
      font-weight: 700;
      border-radius: 4px;
      z-index: 5;
    }`
    : '';
  const brokenBadge = brokenOverflow
    ? '<div id="defect-overlap-badge" class="defect-overlap-badge">DELIBERATE OVERLAP DEFECT</div>'
    : '';
  const titleSuffix = brokenOverflow ? ' (Broken Visual Variant)' : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Exponential Backoff Retry-Delay Explainer${titleSuffix}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #f8fafc;
      --card: #ffffff;
      --ink: #0f172a;
      --muted: #475569;
      --border: #cbd5e1;
      --accent: #1d4ed8;
      --cap: #b45309;
      --danger-bg: #fef2f2;
      --danger-border: #dc2626;
      --danger-ink: #991b1b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: var(--bg);
      color: var(--ink);
      line-height: 1.5;
    }
    main {
      max-width: 920px;
      margin: 0 auto;
      display: grid;
      gap: 16px;
    }
    header, section {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px;
      min-width: 0;
    }
    h1 { margin: 0 0 6px; font-size: 1.35rem; overflow-wrap: break-word; }
    h2 { margin: 0 0 10px; font-size: 1.05rem; }
    p { margin: 0 0 8px; color: var(--muted); overflow-wrap: break-word; }
    code { overflow-wrap: anywhere; }
    .controls-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 12px;
      margin-bottom: 12px;
    }
    .field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    label { font-size: 0.875rem; font-weight: 600; color: var(--ink); }
    input[type="number"] {
      width: 100%;
      min-width: 44px;
      min-height: 44px;
      padding: 10px 12px;
      border: 1px solid var(--border);
      border-radius: 6px;
      font-size: 1rem;
      line-height: 1.25;
      color: var(--ink);
      background: #ffffff;
      touch-action: manipulation;
    }
    input[aria-invalid="true"] { border-color: var(--danger-border); background: var(--danger-bg); }
    input:focus-visible, button:focus-visible {
      outline: 3px solid var(--accent);
      outline-offset: 2px;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    button {
      min-height: 44px;
      min-width: 44px;
      padding: 10px 14px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: #f1f5f9;
      color: var(--ink);
      font-size: 0.9375rem;
      font-weight: 600;
      line-height: 1.25;
      text-align: center;
      cursor: pointer;
      touch-action: manipulation;
      transition: background-color 120ms ease;
    }
    button:active { background: #cbd5e1; }
    button.primary { background: var(--accent); color: #ffffff; border-color: var(--accent); }
    button.primary:active { background: #1e3a8a; }
    @media (hover: hover) {
      button:hover { background: #e2e8f0; }
      button.primary:hover { background: #1e40af; }
    }
    .error-banner {
      margin-top: 12px;
      padding: 10px 12px;
      border-radius: 6px;
      border: 1px solid var(--danger-border);
      background: var(--danger-bg);
      color: var(--danger-ink);
      font-weight: 600;
    }
    .error-banner[hidden] { display: none; }
    .summary-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 10px;
      margin-bottom: 12px;
    }
    .metric {
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
      background: #f8fafc;
    }
    .metric-label { font-size: 0.78rem; color: var(--muted); display: block; }
    .metric-value { font-size: 1.1rem; font-weight: 700; color: var(--ink); }
    .chart-wrap { width: 100%; overflow: hidden; }
    svg#delay-chart { width: 100%; max-width: 400px; height: auto; display: block; margin: 0 auto; }
    .table-wrap { width: 100%; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid var(--border); white-space: nowrap; }
    th { color: var(--muted); font-weight: 600; }
    .note { font-size: 0.82rem; color: var(--muted); }
    @media (max-width: 600px) {
      body { padding: 12px; }
      header, section { padding: 12px; }
      .table-wrap { overflow: visible; }
      table, tbody, tr { display: block; }
      thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
      tbody tr { margin: 0 0 12px; padding: 8px; border: 1px solid var(--border); border-radius: 6px; }
      td { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; white-space: normal; overflow-wrap: anywhere; }
      td::before { font-weight: 600; color: var(--muted); }
      td:nth-child(1)::before { content: "Retry"; }
      td:nth-child(2)::before { content: "Raw delay"; }
      td:nth-child(3)::before { content: "Effective delay"; }
      td:nth-child(4)::before { content: "Cumulative wait"; }
      td:nth-child(5)::before { content: "Capped"; }
    }
    @media (max-width: 480px) {
      .actions { flex-direction: column; }
      .actions button { width: 100%; }
    }
    @media (prefers-reduced-motion: reduce) {
      button { transition: none; }
    }${brokenCss}
  </style>
</head>
<body>
  <main>
    <header>
      <h1>Exponential Backoff Retry-Delay Explainer</h1>
      <p>Illustrative deterministic simulation (not measured production latency). Formula: <code>delay(k) = min(cap, round(base * factor^(k-1)))</code> for retry <code>k = 1..attempts</code>.</p>
      <p class="note">Cumulative wait sums the delays through that retry. Execution time, jitter, networking, and scheduling overhead are excluded.</p>
    </header>

    <section aria-labelledby="controls-heading">
      <h2 id="controls-heading">Parameters</h2>
      <div class="controls-grid">
        <div class="field">
          <label for="base-ms">Base delay (ms, 50-5000)</label>
          <input id="base-ms" name="base" type="number" inputmode="numeric" min="50" max="5000" step="50" value="200">
        </div>
        <div class="field">
          <label for="factor">Multiplier (1.0-4.0)</label>
          <input id="factor" name="factor" type="number" inputmode="decimal" min="1" max="4" step="0.5" value="2">
        </div>
        <div class="field">
          <label for="attempts">Retries (1-8)</label>
          <input id="attempts" name="attempts" type="number" inputmode="numeric" min="1" max="8" step="1" value="5">
        </div>
        <div class="field">
          <label for="cap-ms">Cap delay (ms, 100-60000)</label>
          <input id="cap-ms" name="cap" type="number" inputmode="numeric" min="100" max="60000" step="100" value="2000">
        </div>
      </div>
      <div class="actions">
        <button id="preset-aggressive" type="button">Preset: Aggressive Cap (100ms x3)</button>
        <button id="preset-gentle" type="button">Preset: Gentle Growth (500ms x1.5)</button>
        <button id="preset-invalid" type="button">Trigger Boundary Error (base=0)</button>
        <button id="reset-btn" class="primary" type="button">Reset Defaults</button>
      </div>
      <div id="error-banner" class="error-banner" role="alert" aria-live="assertive" hidden></div>
    </section>

    <section class="chart-card" aria-labelledby="chart-heading">
      ${brokenBadge}
      <h2 id="chart-heading">Delay Schedule &amp; Cap Effect</h2>
      <div class="summary-grid">
        <div class="metric"><span class="metric-label">Total cumulative wait</span><span id="summary-total" class="metric-value">5000 ms</span></div>
        <div class="metric"><span class="metric-label">Peak effective delay</span><span id="summary-peak" class="metric-value">2000 ms</span></div>
        <div class="metric"><span class="metric-label">Capped retries</span><span id="summary-capped" class="metric-value">1 of 5</span></div>
      </div>
      <p id="summary-status" class="note" aria-live="polite"></p>
      <div class="chart-wrap">
        <svg id="delay-chart" viewBox="0 0 320 200" role="img" aria-label="Horizontal bar chart of effective retry delays in milliseconds; each bar starts at zero">
          <g id="chart-bars"></g>
        </svg>
      </div>
    </section>

    <section aria-labelledby="table-heading">
      <h2 id="table-heading">Per-Retry Breakdown</h2>
      <div class="table-wrap">
        <table role="table">
          <thead>
            <tr><th>Retry</th><th>Raw delay</th><th>Effective delay</th><th>Cumulative wait</th><th>Capped</th></tr>
          </thead>
          <tbody id="schedule-body"></tbody>
        </table>
      </div>
      <p class="note">Query parameters supported for reproducible snapshots: <code>?preset=default</code>, <code>?preset=aggressive</code>, <code>?preset=gentle</code>, <code>?preset=invalid</code>, or <code>?base=100&amp;factor=3&amp;attempts=4&amp;cap=1000</code>.</p>
    </section>
  </main>

  <script>
    (function () {
      const DEFAULTS = { baseMs: 200, factor: 2, attempts: 5, capMs: 2000 };
      const PRESETS = {
        default: DEFAULTS,
        aggressive: { baseMs: 100, factor: 3, attempts: 4, capMs: 1000 },
        gentle: { baseMs: 500, factor: 1.5, attempts: 6, capMs: 5000 },
        invalid: { baseMs: 0, factor: 2, attempts: 5, capMs: 2000 },
      };

      const el = {
        base: document.getElementById('base-ms'),
        factor: document.getElementById('factor'),
        attempts: document.getElementById('attempts'),
        cap: document.getElementById('cap-ms'),
        error: document.getElementById('error-banner'),
        total: document.getElementById('summary-total'),
        peak: document.getElementById('summary-peak'),
        capped: document.getElementById('summary-capped'),
        status: document.getElementById('summary-status'),
        bars: document.getElementById('chart-bars'),
        chart: document.getElementById('delay-chart'),
        tbody: document.getElementById('schedule-body'),
        presetAggressive: document.getElementById('preset-aggressive'),
        presetGentle: document.getElementById('preset-gentle'),
        presetInvalid: document.getElementById('preset-invalid'),
        reset: document.getElementById('reset-btn'),
      };

      function computeSchedule(params) {
        const errors = [];
        const badFields = [];
        if (!Number.isInteger(params.baseMs) || params.baseMs < 50 || params.baseMs > 5000) {
          errors.push('Base delay must be an integer between 50 and 5000 ms.');
          badFields.push('base');
        }
        if (!Number.isFinite(params.factor) || params.factor < 1 || params.factor > 4) {
          errors.push('Multiplier must be between 1 and 4.');
          badFields.push('factor');
        }
        if (!Number.isInteger(params.attempts) || params.attempts < 1 || params.attempts > 8) {
          errors.push('Retries must be an integer between 1 and 8.');
          badFields.push('attempts');
        }
        if (!Number.isInteger(params.capMs) || params.capMs < 100 || params.capMs > 60000) {
          errors.push('Cap delay must be an integer between 100 and 60000 ms.');
          badFields.push('cap');
        }
        if (errors.length === 0 && params.capMs < params.baseMs) {
          errors.push('Cap delay must be greater than or equal to base delay.');
          badFields.push('cap');
        }
        if (errors.length > 0) return { ok: false, errors, badFields, rows: [], totalMs: 0, peakMs: 0, cappedCount: 0 };

        const rows = [];
        let cumulativeMs = 0;
        let peakMs = 0;
        let cappedCount = 0;
        for (let k = 1; k <= params.attempts; k += 1) {
          const rawMs = Math.round(params.baseMs * Math.pow(params.factor, k - 1));
          const effectiveMs = Math.min(rawMs, params.capMs);
          const capped = rawMs > params.capMs;
          cumulativeMs += effectiveMs;
          if (effectiveMs > peakMs) peakMs = effectiveMs;
          if (capped) cappedCount += 1;
          rows.push({ attempt: k, rawMs, effectiveMs, cumulativeMs, capped });
        }
        return { ok: true, errors: [], badFields: [], rows, totalMs: cumulativeMs, peakMs, cappedCount };
      }

      function readParams() {
        return {
          baseMs: Number(el.base.value),
          factor: Number(el.factor.value),
          attempts: Number(el.attempts.value),
          capMs: Number(el.cap.value),
        };
      }

      function setParams(p) {
        el.base.value = String(p.baseMs);
        el.factor.value = String(p.factor);
        el.attempts.value = String(p.attempts);
        el.cap.value = String(p.capMs);
      }

      function render() {
        const result = computeSchedule(readParams());
        for (const key of ['base', 'factor', 'attempts', 'cap']) {
          el[key].setAttribute('aria-invalid', result.badFields.includes(key) ? 'true' : 'false');
        }
        if (!result.ok) {
          el.error.hidden = false;
          el.error.textContent = result.errors.join(' ');
          el.total.textContent = 'Invalid';
          el.peak.textContent = 'Invalid';
          el.capped.textContent = '0 of 0';
          el.status.textContent = 'Input error: ' + result.errors.join(' ');
          el.bars.innerHTML = '';
          el.tbody.innerHTML = '';
          return result;
        }
        el.error.hidden = true;
        el.error.textContent = '';
        el.total.textContent = result.totalMs + ' ms';
        el.peak.textContent = result.peakMs + ' ms';
        el.capped.textContent = result.cappedCount + ' of ' + result.rows.length;
        el.status.textContent =
          'Computed ' + result.rows.length + ' retries: total cumulative wait ' + result.totalMs + ' ms, peak ' + result.peakMs + ' ms, ' + result.cappedCount + ' capped.';

        const plotWidth = 150;
        const maxVal = Math.max(1, result.peakMs);
        el.chart.setAttribute('viewBox', '0 0 320 ' + (result.rows.length * 36 + 20));
        const barsMarkup = result.rows
          .map((row, idx) => {
            const width = (row.effectiveMs / maxVal) * plotWidth;
            const y = 20 + idx * 36;
            const fill = row.capped ? '#b45309' : '#1d4ed8';
            const label = row.effectiveMs + 'ms' + (row.capped ? ' cap' : '');
            return (
              '<rect data-attempt="' + row.attempt + '" x="34" y="' + y + '" width="' + width + '" height="18" fill="' + fill + '"></rect>' +
              '<text x="192" y="' + (y + 14) + '" font-size="16" fill="#0f172a">' + label + '</text>' +
              '<text x="4" y="' + (y + 14) + '" font-size="16" fill="#475569">#' + row.attempt + '</text>'
            );
          })
          .join('');
        el.bars.innerHTML = barsMarkup;

        el.tbody.innerHTML = result.rows
          .map(
            (row) =>
              '<tr><td>#' + row.attempt + '</td><td>' + row.rawMs + ' ms</td><td>' + row.effectiveMs + ' ms</td><td>' + row.cumulativeMs + ' ms</td><td>' + (row.capped ? 'Yes' : 'No') + '</td></tr>',
          )
          .join('');
        return result;
      }

      function applyQueryParams() {
        const search = typeof window !== 'undefined' && window.location ? window.location.search : '';
        if (!search) return;
        const query = new URLSearchParams(search);
        const preset = query.get('preset');
        if (preset && Object.prototype.hasOwnProperty.call(PRESETS, preset)) {
          setParams(PRESETS[preset]);
          return;
        }
        const next = { ...DEFAULTS };
        let changed = false;
        for (const [param, key] of [['base', 'baseMs'], ['factor', 'factor'], ['attempts', 'attempts'], ['cap', 'capMs']]) {
          if (query.has(param)) {
            next[key] = Number(query.get(param));
            changed = true;
          }
        }
        if (changed) setParams(next);
      }

      for (const input of [el.base, el.factor, el.attempts, el.cap]) {
        input.addEventListener('input', render);
        input.addEventListener('change', render);
      }
      el.presetAggressive.addEventListener('click', () => { setParams(PRESETS.aggressive); render(); });
      el.presetGentle.addEventListener('click', () => { setParams(PRESETS.gentle); render(); });
      el.presetInvalid.addEventListener('click', () => { setParams(PRESETS.invalid); render(); });
      el.reset.addEventListener('click', () => { setParams(DEFAULTS); render(); });

      applyQueryParams();
      render();
    })();
  </script>
</body>
</html>
`;
}

/** Execute the exact inline `<script>` inside `html` using a minimal DOM harness in `node:vm`. */
function executeArtifactHtmlInDom(html, { search = '' } = {}) {
  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(scriptMatch, 'artifact HTML must contain an inline <script> block');

  const makeEl = (id, initialValue = '') => {
    const attrs = new Map();
    const listeners = new Map();
    return {
      id,
      value: initialValue,
      textContent: '',
      innerHTML: '',
      hidden: id === 'error-banner',
      setAttribute(name, val) { attrs.set(name, String(val)); },
      getAttribute(name) { return attrs.get(name) ?? null; },
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      trigger(type) {
        for (const fn of listeners.get(type) ?? []) fn({ target: this });
      },
    };
  };

  const elements = new Map([
    ['base-ms', makeEl('base-ms', String(RETRY_ARTIFACT_DEFAULTS.baseMs))],
    ['factor', makeEl('factor', String(RETRY_ARTIFACT_DEFAULTS.factor))],
    ['attempts', makeEl('attempts', String(RETRY_ARTIFACT_DEFAULTS.attempts))],
    ['cap-ms', makeEl('cap-ms', String(RETRY_ARTIFACT_DEFAULTS.capMs))],
    ['error-banner', makeEl('error-banner')],
    ['summary-total', makeEl('summary-total')],
    ['summary-peak', makeEl('summary-peak')],
    ['summary-capped', makeEl('summary-capped')],
    ['summary-status', makeEl('summary-status')],
    ['chart-bars', makeEl('chart-bars')],
    ['delay-chart', makeEl('delay-chart')],
    ['schedule-body', makeEl('schedule-body')],
    ['preset-aggressive', makeEl('preset-aggressive')],
    ['preset-gentle', makeEl('preset-gentle')],
    ['preset-invalid', makeEl('preset-invalid')],
    ['reset-btn', makeEl('reset-btn')],
  ]);

  const sandbox = {
    document: { getElementById: (id) => elements.get(id) ?? null },
    window: { location: { search } },
    URLSearchParams,
    Number,
    Math,
    String,
    Object,
  };
  vm.runInNewContext(scriptMatch[1], sandbox, { filename: 'retry-delay-explainer.inline.js' });
  return elements;
}

/** Test-only helper checking artifact verification record & project index conventions (NOT shipped runtime code). */
function validateArtifactProjectFixture(repo, { artifactRel, specDir }) {
  const errors = [];
  const artifactAbs = path.join(repo, artifactRel);
  const indexAbs = path.join(repo, 'artifacts/README.md');
  const agentsAbs = path.join(repo, 'AGENTS.md');
  const verificationAbs = path.join(repo, specDir, 'artifact-verification.md');
  if (!fs.existsSync(artifactAbs)) errors.push(`missing artifact ${artifactRel}`);
  if (!fs.existsSync(indexAbs)) errors.push('missing artifacts/README.md');
  if (!fs.existsSync(agentsAbs) || !fs.readFileSync(agentsAbs, 'utf8').includes('artifacts/README.md')) {
    errors.push('AGENTS.md missing pointer to artifacts/README.md');
  }
  if (fs.existsSync(indexAbs)) {
    const indexText = fs.readFileSync(indexAbs, 'utf8');
    for (const needle of [artifactRel, `${specDir}/spec.md`, `${specDir}/artifact-verification.md`]) {
      if (!indexText.includes(needle)) errors.push(`artifacts/README.md missing reference to ${needle}`);
    }
  }
  if (!fs.existsSync(verificationAbs)) {
    errors.push(`missing ${specDir}/artifact-verification.md`);
  } else if (fs.existsSync(artifactAbs)) {
    const record = fs.readFileSync(verificationAbs, 'utf8');
    const actualSha = crypto.createHash('sha256').update(fs.readFileSync(artifactAbs)).digest('hex');
    if (!record.includes(`output_sha256: ${actualSha}`)) {
      errors.push('stale or missing output_sha256 in artifact-verification.md');
    }
    if (!/^renderer_evidence:[ \t]*recorded\b/im.test(record)) {
      errors.push('incomplete artifact: renderer inspection evidence missing or pending');
    }
    if (!/^browser_matrix:[ \t]*\S+/im.test(record)) {
      errors.push('incomplete artifact: declared browser/engine matrix missing');
    }
    if (!/^mobile_touch_evidence:[ \t]*recorded\b/im.test(record)) {
      errors.push('incomplete artifact: mobile touch interaction evidence missing or resized-desktop-only');
    }
    if (!/^independent_review:[ \t]*completed\b/im.test(record)) {
      errors.push('incomplete artifact: independent reviewer sign-off missing or pending');
    }
  }
  return errors;
}

/** Task-local fixture export; refuse known symlink escapes before making directories or files. */
function exportRetryArtifactFixture(exportDir, files, tempRoot = os.tmpdir()) {
  const resolved = path.resolve(exportDir);
  const root = fs.realpathSync(tempRoot);
  const inside = (candidate) => candidate.startsWith(`${root}${path.sep}`);
  let ancestor = resolved;
  while (!fs.existsSync(ancestor)) {
    // existsSync follows links, so a dangling link also needs an explicit refusal.
    try { assert.ok(!fs.lstatSync(ancestor).isSymbolicLink(), 'fixture export cannot traverse a dangling symlink'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    ancestor = path.dirname(ancestor);
  }
  const canonical = path.resolve(fs.realpathSync(ancestor), path.relative(ancestor, resolved));
  assert.ok(inside(canonical), 'fixture export must remain inside os.tmpdir() after resolving symlinks');
  fs.mkdirSync(canonical, { recursive: true });
  for (const name of Object.keys(files)) {
    assert.equal(path.basename(name), name, 'fixture output name must be a basename');
    const dest = path.join(canonical, name);
    try {
      const stat = fs.lstatSync(dest);
      assert.ok(stat.isFile(), 'fixture export refuses non-regular output files');
      assert.equal(stat.nlink, 1, 'fixture export refuses hard-linked output files');
    }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(canonical, name), content, {
      flag: fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW,
    });
  }
}

describe('v0.3.6 artifact-build fixture walkthrough and vibe-iterate exception (AC2, AC3, AC4, AC5)', () => {
  test('executes real HTML/SVG retry-delay fixture across default, two variations, boundary failure, reset, query params, and broken-variant comparison', () => {
    const cleanHtml = buildRetryDelayArtifactHtml({ brokenOverflow: false });
    const brokenHtml = buildRetryDelayArtifactHtml({ brokenOverflow: true });

    // Clean artifact is self-contained (zero external http/https resources), responsive, zoom-preserving,
    // and declares mobile-friendly hit-area/label CSS invariants. These checks verify fixture markup/DOM
    // behavior only — they do NOT replace real-browser desktop/mobile/touch inspection or claim touch ran in node:vm.
    assert.doesNotMatch(cleanHtml, /https?:\/\//, 'self-contained HTML fixture must not fetch external URLs');
    assert.match(cleanHtml, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.doesNotMatch(cleanHtml, /user-scalable\s*=\s*no|maximum-scale/i, 'viewport meta must preserve browser zoom');
    assert.match(cleanHtml, /input\[type="number"\][\s\S]*?min-width:\s*44px;[\s\S]*?min-height:\s*44px;[\s\S]*?font-size:\s*1rem;/);
    assert.match(cleanHtml, /\bbutton\s*\{[\s\S]*?min-height:\s*44px;[\s\S]*?min-width:\s*44px;[\s\S]*?touch-action:\s*manipulation;/);
    assert.match(cleanHtml, /@media \(hover: hover\)/, 'cosmetic hover rules must not be required for touch use');
    assert.match(cleanHtml, /code\s*\{\s*overflow-wrap:\s*anywhere;\s*\}/);
    assert.match(cleanHtml, /id="base-ms"[^>]*inputmode="numeric"/);
    assert.match(cleanHtml, /id="factor"[^>]*inputmode="decimal"/);
    assert.match(cleanHtml, /prefers-reduced-motion:\s*reduce/);
    assert.match(cleanHtml, /Illustrative deterministic simulation \(not measured production latency\)/);
    assert.doesNotMatch(cleanHtml, /defect-overlap-badge/);
    assert.match(brokenHtml, /min-width:\s*780px/, 'broken.html intentionally introduces narrow-viewport overflow');
    assert.match(brokenHtml, /defect-overlap-badge/, 'broken.html intentionally introduces heading overlap');

    // 1. Default state: base=200, factor=2, attempts=5, cap=2000 -> [200, 400, 800, 1600, 2000], total=5000ms, peak=2000ms, 1 capped.
    const dom = executeArtifactHtmlInDom(cleanHtml);
    assert.equal(dom.get('error-banner').hidden, true);
    assert.equal(dom.get('summary-total').textContent, '5000 ms');
    assert.equal(dom.get('summary-peak').textContent, '2000 ms');
    assert.equal(dom.get('summary-capped').textContent, '1 of 5');
    assert.equal((dom.get('chart-bars').innerHTML.match(/<rect /g) ?? []).length, 5);
    assert.match(dom.get('schedule-body').innerHTML, /<tr><td>#5<\/td><td>3200 ms<\/td><td>2000 ms<\/td><td>5000 ms<\/td><td>Yes<\/td><\/tr>/);

    // 2. Variation 1 (Aggressive Cap): base=100, factor=3, attempts=4, cap=1000 -> [100, 300, 900, 1000], total=2300ms, 1 capped.
    dom.get('preset-aggressive').trigger('click');
    assert.equal(dom.get('error-banner').hidden, true);
    assert.equal(dom.get('summary-total').textContent, '2300 ms');
    assert.equal(dom.get('summary-peak').textContent, '1000 ms');
    assert.equal(dom.get('summary-capped').textContent, '1 of 4');
    assert.equal((dom.get('chart-bars').innerHTML.match(/<rect /g) ?? []).length, 4);
    assert.match(dom.get('schedule-body').innerHTML, /<tr><td>#4<\/td><td>2700 ms<\/td><td>1000 ms<\/td><td>2300 ms<\/td><td>Yes<\/td><\/tr>/);

    // 3. Variation 2 (Gentle Growth): base=500, factor=1.5, attempts=6, cap=5000 -> [500, 750, 1125, 1688, 2531, 3797], total=10391ms, 0 capped.
    dom.get('preset-gentle').trigger('click');
    assert.equal(dom.get('error-banner').hidden, true);
    assert.equal(dom.get('summary-total').textContent, '10391 ms');
    assert.equal(dom.get('summary-peak').textContent, '3797 ms');
    assert.equal(dom.get('summary-capped').textContent, '0 of 6');
    assert.equal((dom.get('chart-bars').innerHTML.match(/<rect /g) ?? []).length, 6);
    assert.match(dom.get('schedule-body').innerHTML, /<tr><td>#6<\/td><td>3797 ms<\/td><td>3797 ms<\/td><td>10391 ms<\/td><td>No<\/td><\/tr>/);

    // 4. Boundary / failure cases: base=0 via preset button, plus cap < base via direct input edit.
    dom.get('preset-invalid').trigger('click');
    assert.equal(dom.get('error-banner').hidden, false);
    assert.match(dom.get('error-banner').textContent, /Base delay must be an integer between 50 and 5000 ms/);
    assert.equal(dom.get('base-ms').getAttribute('aria-invalid'), 'true');
    assert.equal(dom.get('chart-bars').innerHTML, '');
    assert.doesNotMatch(dom.get('summary-total').textContent, /NaN/);

    dom.get('base-ms').value = '500';
    dom.get('cap-ms').value = '200';
    dom.get('cap-ms').trigger('input');
    assert.equal(dom.get('error-banner').hidden, false);
    assert.match(dom.get('error-banner').textContent, /Cap delay must be greater than or equal to base delay/);
    assert.equal(dom.get('cap-ms').getAttribute('aria-invalid'), 'true');

    // 4b. Standard change event updates schedule alongside input event (DOM contract only; not touch proof).
    dom.get('base-ms').value = '300';
    dom.get('cap-ms').value = '2000';
    dom.get('base-ms').trigger('change');
    assert.equal(dom.get('error-banner').hidden, true);
    assert.equal(dom.get('summary-total').textContent, '6100 ms');

    // 5. Reset restores defaults cleanly and clears aria-invalid + error banner.
    dom.get('reset-btn').trigger('click');
    assert.equal(dom.get('error-banner').hidden, true);
    assert.equal(dom.get('base-ms').getAttribute('aria-invalid'), 'false');
    assert.equal(dom.get('cap-ms').getAttribute('aria-invalid'), 'false');
    assert.equal(dom.get('summary-total').textContent, '5000 ms');
    assert.equal((dom.get('chart-bars').innerHTML.match(/<rect /g) ?? []).length, 5);

    // 6. Query-parameter snapshot initialization works for convenient parent browser captures.
    const qGentle = executeArtifactHtmlInDom(cleanHtml, { search: '?preset=gentle' });
    assert.equal(qGentle.get('summary-total').textContent, '10391 ms');
    const qInvalid = executeArtifactHtmlInDom(cleanHtml, { search: '?preset=invalid' });
    assert.equal(qInvalid.get('error-banner').hidden, false);

    // Keep tiny bars proportional rather than inflating them to a decorative minimum.
    const extreme = executeArtifactHtmlInDom(cleanHtml, { search: '?base=50&factor=4&attempts=8&cap=60000' });
    const widths = [...extreme.get('chart-bars').innerHTML.matchAll(/<rect [^>]*width="([^"]+)"/g)].map((match) => Number(match[1]));
    assert.equal(widths.length, 8);
    assert.equal(widths[0], 0.125); // 50 / 60000 * 150 plot units.
    assert.equal(widths.at(-1), 150);
    assert.equal(extreme.get('delay-chart').getAttribute('viewBox'), '0 0 320 308');
    // SVG chart text stays >= 12 CSS px even at 320px viewport (~270px SVG width: 16 * 270 / 320 = 13.5px).
    const svgFontSizes = [...extreme.get('chart-bars').innerHTML.matchAll(/<text [^>]*font-size="([^"]+)"/g)].map((match) => Number(match[1]));
    assert.equal(svgFontSizes.length, 16);
    assert.ok(svgFontSizes.every((size) => size >= 16), 'SVG text unit font-size must keep 320px rendered labels >= 12 CSS px');

    // Optional reproducible export for parent browser inspection (guarded strictly to os.tmpdir()).
    const exportDir = process.env.RCSTACK_WRITE_ARTIFACT_FIXTURE_DIR;
    if (exportDir) {
      const manifest = {
        clean_sha256: crypto.createHash('sha256').update(cleanHtml).digest('hex'),
        broken_sha256: crypto.createHash('sha256').update(brokenHtml).digest('hex'),
        presets: {
          default: { query: '?preset=default', delaysMs: [200, 400, 800, 1600, 2000], totalMs: 5000, peakMs: 2000, capped: '1 of 5' },
          aggressive: { query: '?preset=aggressive', delaysMs: [100, 300, 900, 1000], totalMs: 2300, peakMs: 1000, capped: '1 of 4' },
          gentle: { query: '?preset=gentle', delaysMs: [500, 750, 1125, 1688, 2531, 3797], totalMs: 10391, peakMs: 3797, capped: '0 of 6' },
          invalid: { query: '?preset=invalid', error: 'Base delay must be an integer between 50 and 5000 ms.', bars: 0 },
        },
      };
      exportRetryArtifactFixture(exportDir, {
        'index.html': cleanHtml,
        'broken.html': brokenHtml,
        'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
      });
    }
  });

  test('refuses fixture-export directory escapes and symlink outputs without modifying outside files', () => {
    const tempRoot = freshDir('artifact-export-root');
    const outside = freshDir('artifact-export-outside');
    const sentinel = path.join(outside, 'sentinel.html');
    fs.writeFileSync(sentinel, 'unchanged');
    fs.symlinkSync(outside, path.join(tempRoot, 'escape'), 'dir');
    assert.throws(() => exportRetryArtifactFixture(path.join(tempRoot, 'escape/new'), { 'index.html': 'wrong' }, tempRoot), /inside os.tmpdir/);
    assert.equal(fs.existsSync(path.join(outside, 'new')), false);
    const dest = path.join(tempRoot, 'safe');
    fs.mkdirSync(dest);
    fs.symlinkSync(sentinel, path.join(dest, 'index.html'));
    assert.throws(() => exportRetryArtifactFixture(dest, { 'index.html': 'wrong' }, tempRoot), /non-regular output/);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'unchanged');
    fs.unlinkSync(path.join(dest, 'index.html'));
    fs.linkSync(sentinel, path.join(dest, 'index.html'));
    assert.throws(() => exportRetryArtifactFixture(dest, { 'index.html': 'wrong' }, tempRoot), /hard-linked output/);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'unchanged');
    fs.unlinkSync(path.join(dest, 'index.html'));
    exportRetryArtifactFixture(dest, { 'index.html': 'safe' }, tempRoot);
    assert.equal(fs.readFileSync(path.join(dest, 'index.html'), 'utf8'), 'safe');
  });

  test('verifies project-owned artifact index/digest traceability, incomplete states, vibe-iterate sketch exception, and reclassification', () => {
    const { home, rc, cli } = installSandbox();
    const repo = freshDir('artifact-project');
    const cleanHtml = buildRetryDelayArtifactHtml({ brokenOverflow: false });
    const cleanSha = crypto.createHash('sha256').update(cleanHtml).digest('hex');

    // 1. Explicitly selected vibe-iterate exploratory visual sketch: T1/A1, no state/telemetry, disclosed non-audited status.
    const vibeRoute = runCli(cli, home, ['route', 'vibe-iterate', '--home', home, '--json']);
    assert.equal(vibeRoute.status, 0);
    const vibeData = JSON.parse(vibeRoute.stdout);
    assert.equal(vibeData.tier, 1);
    assert.equal(vibeData.required_assurance, 'A1');
    assert.equal(vibeData.gates.require_cross_model_audit, false);
    assert.equal(vibeData.gates.require_state_file, false);
    assert.equal(vibeData.gates.log_telemetry, false);
    assert.equal(fs.existsSync(path.join(rc, 'runtime/telemetry.jsonl')), false);

    // 2. Relied-on / shared deliverable reclassifies to artifact-build (T2/A2 with independent review), and protected paths to security-critical (T3/A3).
    const artRoute = JSON.parse(runCli(cli, home, ['route', 'artifact-build', '--home', home, '--json']).stdout);
    assert.equal(artRoute.tier, 2);
    assert.equal(artRoute.required_assurance, 'A2');
    assert.equal(artRoute.gates.require_cross_model_audit, true);
    const secRoute = JSON.parse(runCli(cli, home, ['route', 'security-critical', '--home', home, '--json']).stdout);
    assert.equal(secRoute.tier, 3);
    assert.equal(secRoute.required_assurance, 'A3');

    // 3. Project-owned artifacts/ layout + feature-local specs/ verification traceability and incomplete-state detection (test-only helper).
    fs.mkdirSync(path.join(repo, 'artifacts/retry-delay-explainer'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'specs/retry-explainer'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Project Law\nSee `artifacts/README.md` for visual deliverables.\n');
    fs.writeFileSync(
      path.join(repo, 'artifacts/README.md'),
      '# Project Artifacts\n- `artifacts/retry-delay-explainer/index.html` — Spec: `specs/retry-explainer/spec.md`, Verification: `specs/retry-explainer/artifact-verification.md`\n',
    );
    fs.writeFileSync(path.join(repo, 'artifacts/retry-delay-explainer/index.html'), cleanHtml);
    fs.writeFileSync(path.join(repo, 'specs/retry-explainer/spec.md'), '# Spec: Retry Explainer\n');
    const writeVerification = ({
      sha = cleanSha,
      renderer = 'recorded',
      browserMatrix = 'Chromium desktop + mobile emulation (Firefox, Safari/WebKit, physical devices unverified)',
      mobileTouch = 'recorded (Chromium mobile emulation with trusted touch)',
      review = 'completed',
    }) => {
      fs.writeFileSync(
        path.join(repo, 'specs/retry-explainer/artifact-verification.md'),
        [
          '# Artifact Verification',
          `output_sha256: ${sha}`,
          `browser_matrix: ${browserMatrix}`,
          `renderer_evidence: ${renderer}`,
          `mobile_touch_evidence: ${mobileTouch}`,
          `independent_review: ${review}`,
          '',
        ].join('\n'),
      );
    };
    writeVerification({});
    assert.deepEqual(validateArtifactProjectFixture(repo, { artifactRel: 'artifacts/retry-delay-explainer/index.html', specDir: 'specs/retry-explainer' }), []);

    // Missing renderer evidence -> incomplete (AC5).
    writeVerification({ renderer: 'pending' });
    assert.match(
      validateArtifactProjectFixture(repo, { artifactRel: 'artifacts/retry-delay-explainer/index.html', specDir: 'specs/retry-explainer' }).join('\n'),
      /renderer inspection evidence missing or pending/,
    );
    // Resized desktop only / missing mobile touch evidence -> incomplete (AC11, DEC-038).
    writeVerification({ mobileTouch: 'resized-desktop-only' });
    assert.match(
      validateArtifactProjectFixture(repo, { artifactRel: 'artifacts/retry-delay-explainer/index.html', specDir: 'specs/retry-explainer' }).join('\n'),
      /mobile touch interaction evidence missing or resized-desktop-only/,
    );
    // Missing declared browser matrix -> incomplete (AC11, DEC-038).
    writeVerification({ browserMatrix: '' });
    assert.match(
      validateArtifactProjectFixture(repo, { artifactRel: 'artifacts/retry-delay-explainer/index.html', specDir: 'specs/retry-explainer' }).join('\n'),
      /declared browser\/engine matrix missing/,
    );
    // Missing independent reviewer -> incomplete (AC5).
    writeVerification({ review: 'unavailable' });
    assert.match(
      validateArtifactProjectFixture(repo, { artifactRel: 'artifacts/retry-delay-explainer/index.html', specDir: 'specs/retry-explainer' }).join('\n'),
      /independent reviewer sign-off missing or pending/,
    );
    // Stale candidate output digest after modifying HTML -> caught (AC5).
    writeVerification({});
    fs.writeFileSync(path.join(repo, 'artifacts/retry-delay-explainer/index.html'), `${cleanHtml}\n<!-- edited -->\n`);
    assert.match(
      validateArtifactProjectFixture(repo, { artifactRel: 'artifacts/retry-delay-explainer/index.html', specDir: 'specs/retry-explainer' }).join('\n'),
      /stale or missing output_sha256/,
    );
  });
});

test('structured CLI runs through a directory alias and stays inert on import', () => {
  const dir = freshDir('cli-entry');
  const real = path.join(dir, 'real');
  const alias = path.join(dir, 'alias');
  const scripts = path.join(real, 'dist/scripts');
  fs.mkdirSync(scripts, { recursive: true });
  for (const name of fs.readdirSync(path.join(ROOT, 'scripts'))) {
    fs.copyFileSync(path.join(ROOT, 'scripts', name), path.join(scripts, name));
  }
  fs.symlinkSync(real, alias, 'dir');
  const repo = freshDir('entry-repo');
  const env = { ...gitEnv(), HOME: dir };
  const git = (...args) => {
    const cmd = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env });
    assert.equal(cmd.status, 0, cmd.stderr);
    return cmd.stdout.trim();
  };
  git('init', '-q', '-b', 'fixture');
  git('commit', '--allow-empty', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(repo, 'note'), 'change');
  git('add', 'note');
  git('commit', '-qm', 'measured');
  const receipt = path.join(dir, 'receipt.json');
  fs.writeFileSync(receipt, JSON.stringify({
    slice: 'note', base_sha: base, head_sha: git('rev-parse', 'HEAD'), files_touched: ['note'],
    verify_cmd: 'test -s note', verify_exit_code: 0, checks_passed: ['mechanical'],
    audit_blockers: null, audit_majors: null, assumptions: [], review_hotspot: ['note:1'],
  }));
  git('commit', '--allow-empty', '-qm', 'advance');
  for (const root of [real, alias]) {
    const result = spawnSync(path.join(ROOT, 'adapters/rcstack.sh'),
      ['gate', '--require-state', '--repo', repo, '--json'], {
        encoding: 'utf8', cwd: dir, env: { ...env, RCSTACK_HOME: root },
      });
    assert.equal(result.status, 1, result.stderr + result.stdout);
    const gate = JSON.parse(result.stdout);
    assert.equal(gate.status, 'FAIL');
    assert.match(gate.reasons[0], /no active rcstack task state/);
    const stale = spawnSync(path.join(ROOT, 'adapters/rcstack.sh'),
      ['gate', '--repo', repo, '--receipt', receipt, '--json'], {
        encoding: 'utf8', cwd: dir, env: { ...env, RCSTACK_HOME: root },
      });
    assert.equal(stale.status, 1, stale.stderr + stale.stdout);
    assert.match(JSON.parse(stale.stdout).reasons[0], /current HEAD/);
  }
  const host = path.join(dir, 'host.mjs');
  fs.writeFileSync(host, '');
  const imported = spawnSync(process.execPath, ['--import=./alias/dist/scripts/rc-cli.mjs', host],
    { encoding: 'utf8', cwd: dir, env });
  assert.equal(imported.status, 0, imported.stderr);
  assert.equal(imported.stdout, '');
  assert.equal(imported.stderr, '');
});

function gateFixture() {
  const home = freshDir('gate-home');
  const repo = freshDir('gate-target');
  const cwd = freshDir('outside-target');
  const rc = path.join(home, '.rcstack');
  const runtime = path.join(rc, 'runtime');
  const env = { ...gitEnv(), HOME: home };
  const exec = (file, argv, extra = {}) => spawnSync(file, argv, {
    encoding: 'utf8', cwd, env: { ...env, ...extra },
  });
  const git = (...args) => {
    const cmd = exec('git', ['-C', repo, ...args]);
    assert.equal(cmd.status, 0, cmd.stderr);
    return cmd.stdout.trim();
  };
  const state = (verb, ...args) => {
    const result = exec(process.execPath, [path.join(ROOT, 'scripts/rc-state.mjs'), verb,
      '--repo', repo, '--runtime-dir', runtime, ...args]);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const gate = (args = [], extra = {}) => {
    const result = exec(process.execPath, [path.join(ROOT, 'scripts/rc-cli.mjs'),
      'gate', '--repo', repo, '--json', ...args], extra);
    assert.ok(result.stdout, result.stderr);
    return { exit: result.status, data: JSON.parse(result.stdout) };
  };
  git('init', '-q', '-b', 'fixture');
  fs.writeFileSync(path.join(repo, 'note'), 'original');
  git('add', 'note');
  git('commit', '-qm', 'initial');
  return { repo, cwd, home, rc, runtime, git, state, gate };
}

test('gate treats an empty RCSTACK_HOME as unset outside the target repository', () => {
  const { repo, home, rc, runtime, state, gate } = gateFixture();
  const empty = { RCSTACK_HOME: '' };
  assert.equal(gate([], empty).exit, 0, 'genuinely idle');
  state('init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'test');
  fs.appendFileSync(path.join(repo, 'note'), ' changed');
  const expected = gate();
  assert.equal(expected.exit, 1);
  assert.equal(expected.data.in_sync, false);
  assert.equal(expected.data.required_assurance, 'A2');
  assert.deepEqual(gate([], empty), expected);
  assert.deepEqual(gate(['--home', home], empty), expected);
  assert.deepEqual(gate(['--rcstack-home', rc], empty), expected);
  assert.deepEqual(gate(['--runtime-dir', runtime], empty), expected);
  const other = freshDir('intentionally-idle');
  assert.equal(gate([], { RCSTACK_HOME: other }).exit, 0);
  assert.deepEqual(gate([], { HOME: other, RCSTACK_HOME: rc }), expected);
  assert.equal(gate(['--home', home], { RCSTACK_HOME: other }).exit, 0);
  assert.equal(gate(['--rcstack-home', other], empty).exit, 0);
  const conflict = { HOME: freshDir('other-home'), RCSTACK_HOME: other };
  assert.equal(gate([], conflict).exit, 0);
  assert.deepEqual(gate(['--home', home], { ...empty, HOME: other }), expected);
  assert.deepEqual(gate(['--rcstack-home', rc], conflict), expected);
  assert.deepEqual(gate(['--rcstack-home', other, '--runtime-dir', runtime], conflict), expected);
});

test('gate reports a runtime directory it cannot inspect as an error, never as an idle repository', () => {
  const { home, runtime, state, gate } = gateFixture();
  const at = (dir, ...extra) => gate(['--runtime-dir', dir, ...extra]);
  const refused = (dir, label) => {
    for (const extra of [[], ['--require-state']]) {
      const result = at(dir, ...extra);
      assert.equal(result.exit, 1, `${label}: ${JSON.stringify(result.data)}`);
      assert.equal(result.data.status, 'ERROR', label);
      assert.ok(result.data.error.includes(dir), `${label}: ${result.data.error}`);
    }
  };
  // Controls: a missing runtime and one that only holds telemetry have no active task.
  const telemetryOnly = path.join(home, 'telemetry-only');
  fs.mkdirSync(telemetryOnly);
  fs.writeFileSync(path.join(telemetryOnly, 'telemetry.jsonl'), '');
  const linkedIdle = path.join(home, 'linked-idle');
  fs.symlinkSync(telemetryOnly, linkedIdle);
  for (const dir of [path.join(home, 'absent'), telemetryOnly, linkedIdle]) {
    const idle = at(dir);
    assert.equal(idle.exit, 0, JSON.stringify(idle.data));
    assert.equal(idle.data.status, 'PASS');
    const required = at(dir, '--require-state');
    assert.equal(required.exit, 1);
    assert.equal(required.data.status, 'FAIL');
  }

  state('init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'test');
  const failing = at(runtime);
  assert.equal(failing.exit, 1);
  assert.equal(failing.data.status, 'FAIL');
  const linked = path.join(home, 'linked-runtime');
  fs.symlinkSync(runtime, linked);
  assert.deepEqual(at(linked), failing, 'a linked runtime reads the same task');

  const file = path.join(home, 'regular-file');
  fs.writeFileSync(file, '');
  refused(file, 'regular file');
  refused(path.join(file, 'runtime'), 'path below a regular file');
  const loop = path.join(home, 'loop');
  fs.symlinkSync(loop, loop);
  refused(loop, 'link loop');
  // Permission bits do not restrict root.
  if (process.getuid?.() !== 0) {
    for (const [target, mode] of [[runtime, 0o000], [runtime, 0o600], [path.dirname(runtime), 0o000]]) {
      const before = fs.statSync(target).mode & 0o777;
      fs.chmodSync(target, mode);
      try {
        refused(runtime, `${path.basename(target)} mode ${mode.toString(8)}`);
      } finally {
        fs.chmodSync(target, before);
      }
    }
  }
  assert.deepEqual(at(runtime), failing);
});

test('gate judges the checkout git opens for --repo, not the sibling its collapsed path names', () => {
  const f = gateFixture();
  const { base, receipt, proof } = gateEvidence(f);
  const near = freshDir('linked-repo');
  // near/link/../target: the file system opens near/far/target, the collapsed text names near/target.
  fs.mkdirSync(path.join(near, 'far/deep'), { recursive: true });
  fs.symlinkSync(path.join(near, 'far/deep'), path.join(near, 'link'));
  const opened = path.join(near, 'far/target');
  const sibling = path.join(near, 'target');
  for (const dir of [opened, sibling]) {
    f.git('clone', '-q', '--no-hardlinks', f.repo, dir);
    fs.mkdirSync(path.join(dir, 'sub'));
  }
  const cli = (...args) => {
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'gate', ...args, '--json'],
      { encoding: 'utf8', cwd: near, env: { ...gitEnv(), HOME: f.home } });
    return { exit: res.status, data: JSON.parse(res.stdout) };
  };
  const task = (repo, ...args) => {
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-state.mjs'), ...args, '--repo', repo, '--runtime-dir', f.runtime],
      { encoding: 'utf8', cwd: near, env: { ...gitEnv(), HOME: f.home } });
    assert.equal(res.status, 0, res.stderr);
  };
  task(opened, 'init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--base-sha', base, '--goal', 'g');
  task(opened, 'transition', '--expected-rev', '1', '--admit-receipt', receipt, ...proof);
  const state = ['--runtime-dir', f.runtime];
  const spellings = [`${near}/link/../target`, 'link/../target', `${near}/link/../target/sub/..`, './link/.././target/', opened];
  const modes = [[...state, '--require-state'], state, ['--receipt', receipt, ...proof, '--min-assurance', 'A2']];
  const each = (check) => { for (const repo of spellings) for (const mode of modes) check(cli('--repo', repo, ...mode), `${repo} ${mode[0]}`); };
  fs.writeFileSync(path.join(sibling, 'scratch'), 'uncommitted');
  each((res, label) => assert.equal(res.exit, 0, `${label}: ${JSON.stringify(res.data)}`));
  fs.rmSync(path.join(sibling, 'scratch'));
  fs.writeFileSync(path.join(opened, 'scratch'), 'uncommitted');
  each((res, label) => {
    assert.equal(res.exit, 1, `${label}: ${JSON.stringify(res.data)}`);
    assert.match(res.data.reasons.join(' '), /DIRTY_TREE|not clean/, label);
  });
  // The sibling is still the one its own name selects, and has no task.
  assert.equal(cli('--repo', sibling, ...modes[2]).exit, 0);
  assert.match(cli('--repo', 'target', ...modes[0]).data.reasons[0], /no active rcstack task state/);
  // A component that rc-state refuses is no longer cancelled before rc-state sees it.
  fs.symlinkSync(path.join(near, 'far/deep'), path.join(near, 'bad\tlink'));
  for (const mode of modes.slice(0, 2)) assert.match(cli('--repo', `${near}/bad\tlink/../target`, ...mode).data.error, /UNSUPPORTED_PATH/);
  fs.mkdirSync(path.join(near, 'bad\tdir'));
  assert.match(cli('--repo', sibling, '--rcstack-home', `${near}/bad\tdir/../rc`).data.error, /UNSUPPORTED_PATH/);
  const badHome = `${near}/bad\tdir/../home`;
  assert.match(cli('--repo', sibling, '--home', badHome).data.error, /UNSUPPORTED_PATH/);
  const inherited = spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'gate', '--repo', sibling, '--json'],
    { encoding: 'utf8', cwd: near, env: { ...gitEnv(), HOME: badHome } });
  assert.match(JSON.parse(inherited.stdout).error, /UNSUPPORTED_PATH/);
  // An empty HOME still means the working directory, not the file system root.
  const empty = spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'stats', '--json'], { encoding: 'utf8', cwd: near, env: { ...gitEnv(), HOME: '' } });
  assert.equal(JSON.parse(empty.stdout).file, '.rcstack/runtime/telemetry.jsonl');
});

test('gate and status never pass or call idle a branch whose task is filed under the old name-only layout', () => {
  const { home, rc, cli } = installSandbox();
  const f = gateFixture();
  const { base, receipt, proof } = gateEvidence(f);
  const runtime = path.join(rc, 'runtime');
  const name = path.basename(f.repo);
  const run = (...args) => runCli(cli, home, args);
  const state = (verb, ...args) => {
    const res = run('state', verb, '--repo', f.repo, '--runtime-dir', runtime, ...args);
    assert.equal(res.status, 0, res.stderr);
    return res;
  };
  const start = ['--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--base-sha', base, '--goal', 'g'];
  const modes = [[], ['--require-state'], ['--receipt', receipt, ...proof, '--min-assurance', 'A2']];
  const gate = (...args) => run('gate', '--repo', f.repo, ...args);
  assert.deepEqual(modes.map((args) => gate(...args).status), [0, 1, 0], 'control: idle, and a receipt that passes');

  // A task that would pass every other check, so only its place in the old layout can stop the gate.
  state('init', ...start, '--repo-name', name);
  state('transition', '--expected-rev', '1', '--admit-receipt', receipt, ...proof, '--repo-name', name);
  let close;
  for (const args of [...modes].reverse()) {
    const [plain, json] = [gate(...args), gate(...args, '--json')];
    for (const res of [plain, json]) assert.equal(res.status, 1, `${args[0]}: ${res.stdout}`);
    const data = JSON.parse(json.stdout);
    assert.notEqual(data.status, 'PASS');
    for (const text of [plain.stdout + plain.stderr, data.error ?? data.reasons.join(' ')]) {
      assert.ok(text.includes(`LEGACY_STATE: state/${name}/fixture.md`), text);
      assert.doesNotMatch(text, /no active/);
      close = /--abandon if it is unfinished\): (node .*?)\. If it does not/.exec(text)[1];
      assert.ok(close.includes(`--expected-rev 2 --repo-name='${name}'`), close);
    }
  }
  const status = run('status', '--repo', f.repo);
  assert.equal(status.status, 1, status.stdout);
  assert.doesNotMatch(status.stdout, /task state/);
  assert.match(status.stderr, /LEGACY_STATE/);
  // Another branch has no such task, and a detached HEAD has no branch: a receipt is judged alone there.
  f.git('checkout', '-q', '--detach');
  assert.equal(gate(...modes[2]).status, 0);
  f.git('checkout', '-qb', 'other');
  assert.deepEqual(modes.map((args) => gate(...args).status), [0, 1, 0]);
  f.git('checkout', '-q', 'fixture');

  // The printed command closes the task, and then the gate is free again.
  const closed = spawnSync('bash', ['-c', `${close} --abandon`], { encoding: 'utf8', env: { ...gitEnv(), HOME: home } });
  assert.equal(closed.status, 0, `${close}\n${closed.stderr}`);
  assert.deepEqual(modes.map((args) => gate(...args).status), [0, 1, 0]);
  // The repository's own task does not decide in receipt mode, but a runtime that cannot be read may hide an old one.
  state('init', ...start);
  assert.deepEqual(modes.map((args) => gate(...args).status), [1, 1, 0]);
  fs.renameSync(path.join(runtime, '.git'), path.join(runtime, 'moved'));
  fs.writeFileSync(path.join(runtime, '.git'), 'damaged');
  const unreadable = gate(...modes[2]);
  assert.equal(unreadable.status, 1, unreadable.stdout);
  assert.match(unreadable.stdout, /RUNTIME_NOT_A_REPO/);
});

test('a receipt passes only when task state could be asked, whatever kept it from answering', () => {
  const f = gateFixture();
  const { base, receipt, proof } = gateEvidence(f);
  const args = ['--receipt', receipt, ...proof, '--min-assurance', 'A2'];
  const passes = (label) => assert.equal(f.gate(args).exit, 0, label);
  const refused = (result, code, label = code) => {
    assert.equal(result.exit, 1, `${label}: ${JSON.stringify(result.data)}`);
    assert.equal(result.data.status, 'FAIL', label);
    assert.match(result.data.reasons.join(' '), code, label);
  };
  passes('control: idle');
  refused(f.gate([...args, '--rcstack-home', path.join(f.repo, '.git/rc')]), /RUNTIME_IN_REPO/);
  // Failures nobody listed: an exception, a crash without a message and a killed child.
  for (const [what, code] of [
    ["require('node:child_process').spawnSync = () => { throw new Error('unforeseen'); }; require('node:module').syncBuiltinESMExports();", /UNEXPECTED: .*unforeseen/],
    ['process.exit(7);', /rc-state did not finish: exit status 7/],
    ["process.kill(process.pid, 'SIGKILL');", /rc-state did not finish: SIGKILL/],
  ]) {
    fs.writeFileSync(path.join(f.cwd, 'fault.cjs'), `if (process.argv[2] === 'reconcile') { ${what} }`);
    refused(f.gate(args, { NODE_OPTIONS: '--require ./fault.cjs' }), code);
  }

  const start = ['init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--base-sha', base, '--goal', 'g'];
  f.state(...start);
  passes('an open task of the repository does not decide');
  const shadow = (...argv) => {
    const res = spawnSync('git', ['-C', f.runtime, ...argv], { encoding: 'utf8', env: gitEnv() });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout.trim();
  };
  const record = shadow('ls-files');
  // A record of another branch in this one's place, then a damaged one: neither shows whose task it is.
  shadow('mv', record, record.replace(/fixture\.md$/, 'other.md'));
  shadow('commit', '-qm', 'moved');
  f.git('checkout', '-qb', 'other');
  refused(f.gate(args), /SLUG_COLLISION/);
  fs.writeFileSync(path.join(f.runtime, shadow('ls-files')), 'damaged\n');
  shadow('commit', '-qam', 'damaged');
  refused(f.gate(args), /CORRUPT_STATE/);
  // Without a branch there is no task to ask about, damaged or not.
  f.git('checkout', '-q', '--detach');
  passes('detached');

  // A legacy task behind a path that rc-state cannot use: refused, and the path is exact in JSON and escaped once in plain.
  const g = gateFixture();
  const evidence = gateEvidence(g);
  g.state(...start.map((arg) => (arg === base ? evidence.base : arg)), '--repo-name', 'widgets');
  const odd = path.join(freshDir('odd'), 'tab\tdir');
  fs.mkdirSync(odd);
  const repo = path.join(odd, 'widgets');
  fs.renameSync(g.repo, repo);
  const gate = (...extra) => runCli(process.execPath, g.home, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'gate', '--repo', repo, '--receipt', evidence.receipt, ...evidence.proof, ...extra]);
  const [plain, json] = [gate(), gate('--json')];
  refused({ exit: json.status, data: JSON.parse(json.stdout) }, /UNSUPPORTED_PATH/);
  assert.ok(JSON.parse(json.stdout).reasons[0].endsWith(`: ${repo}`), json.stdout);
  assert.equal(plain.status, 1);
  assert.ok(plain.stdout.endsWith(`: ${repo.replace('\t', '\\u0009')}\n`), plain.stdout);
});

test('gate ignores inherited git locations and replace refs, so a decoy never vouches for the target', () => {
  const f = gateFixture();
  const { base, head, receipt, proof } = gateEvidence(f);
  const decoy = path.join(freshDir('decoys'), 'decoy');
  f.git('clone', '-q', '--no-hardlinks', f.repo, decoy);
  const snapshot = () => fs.readdirSync(decoy, { recursive: true }).sort().map((name) => {
    const file = path.join(decoy, name);
    return [name, fs.statSync(file).isFile() ? fs.readFileSync(file).toString('base64') : null];
  });
  const before = snapshot();
  const dir = path.join(decoy, '.git');
  const each = {
    GIT_DIR: dir, GIT_WORK_TREE: decoy, GIT_COMMON_DIR: dir, GIT_INDEX_FILE: path.join(dir, 'index'),
    GIT_OBJECT_DIRECTORY: path.join(dir, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(dir, 'objects'),
    GIT_NAMESPACE: 'decoy', GIT_CEILING_DIRECTORIES: path.dirname(f.repo), GIT_PREFIX: 'decoy/',
  };
  const cases = [...Object.entries(each).map(([name, value]) => ({ [name]: value })), { GIT_DIR: dir, GIT_WORK_TREE: decoy }, each];
  // The helper of this file drops these variables, so env sets them again for the gate alone.
  const gate = (file, vars) => {
    const res = spawnSync('env', [...Object.entries(vars).map(([k, v]) => `${k}=${v}`), process.execPath, path.join(ROOT, 'scripts/rc-cli.mjs'),
      'gate', '--repo', f.repo, '--receipt', file, '--json', ...(file === receipt ? proof : [])], { encoding: 'utf8', cwd: f.cwd, env: { ...gitEnv(), HOME: f.home } });
    return { exit: res.status, data: JSON.parse(res.stdout) };
  };
  // The target moves on; the decoy stays at the commit the receipt covers.
  fs.writeFileSync(path.join(f.repo, 'note'), 'never verified');
  f.git('commit', '-qam', 'unverified');
  const current = path.join(f.home, 'current.json');
  fs.writeFileSync(current, JSON.stringify({ ...JSON.parse(fs.readFileSync(receipt, 'utf8')), head_sha: f.git('rev-parse', 'HEAD'), audit_blockers: null, audit_majors: null }));
  for (const [file, exit, reasons] of [[receipt, 1, ['receipt does not cover current HEAD']], [current, 0, []]]) {
    const clean = gate(file, {});
    assert.deepEqual([clean.exit, clean.data.reasons], [exit, reasons]);
    for (const vars of cases) assert.deepEqual(gate(file, vars), clean, `${path.basename(file)} ${Object.keys(vars)}`);
  }
  assert.deepEqual(snapshot(), before, 'the decoy is unchanged');

  // A replacement for the checked-out commit is a local overlay: the real one is what was verified.
  f.git('replace', f.git('rev-parse', 'HEAD'), f.git('commit-tree', `${base}^{tree}`, '-p', head, '-m', 'overlay'));
  assert.equal(f.git('status', '--porcelain') === '', false, 'control: plain git compares with the overlay');
  assert.equal(gate(current, {}).exit, 0);
});

test('structured commands refuse a runtime location that could mean two installations', () => {
  const root = freshDir('two-installations');
  const [good, bad] = ['good', 'bad'].map((side) => path.join(root, side));
  const { event } = statsFixture();
  for (const [side, rows] of [[good, 1], [bad, 2]]) {
    fs.mkdirSync(path.join(side, 'inner/deep'), { recursive: true });
    for (const rc of ['rc', '.rcstack']) {
      fs.mkdirSync(path.join(side, rc, 'runtime'), { recursive: true });
      fs.writeFileSync(path.join(side, rc, 'runtime/telemetry.jsonl'), `${JSON.stringify(event())}\n`.repeat(rows));
    }
  }
  fs.symlinkSync(path.join(bad, 'inner'), path.join(good, 'alias'));
  fs.symlinkSync(path.join(good, 'inner'), path.join(good, 'same'));
  const repo = gateFixture().repo;
  const run = (args, env = {}) => {
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-cli.mjs'), ...args, '--json'],
      { encoding: 'utf8', cwd: good, env: { ...gitEnv(), HOME: freshDir('unused-home'), ...env } });
    return { exit: res.status, data: JSON.parse(res.stdout) };
  };
  const runtimeCommands = [['stats'], ['gate', '--repo', repo]];
  const allCommands = [...runtimeCommands, ['route', 'feature-build'], ['who-reviews', 'Writer 1']];
  const refused = (res, label, given) => {
    assert.equal(res.exit, 1, `${given}: ${JSON.stringify(res.data)}`);
    assert.equal(res.data.status, 'ERROR');
    assert.ok(res.data.error.startsWith(`${label} is ambiguous: ${given} does not`), res.data.error);
  };
  for (const prefix of [`${good}/alias/..`, 'alias/..', `${good}/missing/..`, `${good}/alias/deep/../..`]) {
    const rc = `${prefix}/rc`;
    for (const command of runtimeCommands) refused(run([...command, '--runtime-dir', `${rc}/runtime`]), '--runtime-dir', `${rc}/runtime`);
    for (const command of allCommands) {
      refused(run([...command, '--rcstack-home', rc]), '--rcstack-home', rc);
      refused(run(command, { RCSTACK_HOME: rc }), 'RCSTACK_HOME', rc);
      refused(run([...command, '--home', prefix]), 'the home directory', prefix);
      refused(run(command, { HOME: prefix }), 'the home directory', prefix);
    }
  }
  // Every other spelling reads the same runtime as before, and a location that is not used is not judged.
  for (const rc of [`${good}/rc`, `${good}/rc/`, 'rc', './rc', `${good}/inner/../rc`, `${good}/same/../rc`, `${good}/alias/../../good/rc`]) {
    for (const res of [run(['stats', '--runtime-dir', `${rc}/runtime`], { RCSTACK_HOME: 'alias/../rc' }), run(['stats', '--rcstack-home', rc], { HOME: 'alias/..' })]) {
      assert.equal(res.exit, 0, `${rc}: ${JSON.stringify(res.data)}`);
      assert.equal(res.data.total_runs, 1, rc);
    }
    assert.equal(run(['gate', '--repo', repo, '--rcstack-home', rc]).exit, 0, rc);
  }
  assert.equal(run(['stats', '--runtime-dir', 'alias/../../good/absent']).data.total_runs, 0, 'a missing runtime is empty');
  fs.symlinkSync(path.join(bad, 'rc'), path.join(good, 'direct'));
  assert.equal(run(['stats', '--rcstack-home', 'direct']).data.total_runs, 2, 'a link used directly is an ordinary name');
});

// These fixtures schedule a real Git change after a child takes a snapshot. They
// leave the child's result untouched and check that the scheduling point ran.
function gateAfterChange(f, script, change, args = []) {
  const hook = path.join(f.cwd, 'after-snapshot.cjs');
  const marker = path.join(f.cwd, 'changed');
  fs.writeFileSync(hook, `
    const fs = require('node:fs');
    const { spawnSync } = require('node:child_process');
    const { basename } = require('node:path');
    if (basename(process.argv[1]) === ${JSON.stringify(script)} &&
        (process.argv[2] === 'reconcile' || process.argv[2] === '--receipt')) {
      process.on('exit', () => {
        if (fs.existsSync('changed')) return;
        const res = spawnSync('git', ['-C', ${JSON.stringify(f.repo)}, ...${JSON.stringify(change)}]);
        fs.writeFileSync('changed', String(res.status));
      });
    }
  `);
  const result = f.gate(args, { NODE_OPTIONS: '--require ./after-snapshot.cjs' });
  assert.equal(fs.readFileSync(marker, 'utf8'), '0');
  return result;
}

function gateEvidence(f) {
  const base = f.git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(f.repo, 'note'), 'revision under review');
  f.git('commit', '-qam', 'change');
  const head = f.git('rev-parse', 'HEAD');
  const range = { base_sha: base, head_sha: head, audit_blockers: 0, audit_majors: 0 };
  const receipt = path.join(f.home, 'receipt.json');
  const audit = path.join(f.home, 'audit.json');
  fs.writeFileSync(receipt, JSON.stringify({
    ...range, slice: 'edit note', files_touched: ['note'], verify_cmd: 'test -s note', verify_exit_code: 0,
    checks_passed: ['mechanical', 'behavioral'], assumptions: [], review_hotspot: ['note:1'],
  }));
  fs.writeFileSync(audit, JSON.stringify({
    ...range, schema_version: 1, verified_head: head, contributors: ['Writer 1'],
    reviewer: 'Reader 2', fresh_context: true, cross_family: false, verdict: 'APPROVE',
  }));
  return { base, head, receipt, proof: ['--audit', audit, '--contributor', 'Writer 1'] };
}

test('gate state snapshot rejects a branch switch between two failing tasks with equal revisions', () => {
  const f = gateFixture();
  const { base, receipt, proof } = gateEvidence(f);
  const init = ['init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build',
    '--tier', '2', '--base-sha', base, '--goal', 'gate'];
  f.state(...init);
  f.state('transition', '--expected-rev', '1', '--blocker', 'pending change');
  f.git('checkout', '-qb', 'alternate');
  f.state(...init);
  f.state('transition', '--expected-rev', '1', '--admit-receipt', receipt, ...proof);
  assert.equal(f.gate().exit, 0);
  f.git('commit', '--allow-empty', '-qm', 'advance');
  assert.equal(f.gate().exit, 1, 'alternate is stale');
  f.git('checkout', '-q', 'fixture');
  assert.equal(f.gate().exit, 1, 'first task has a blocker');
  const mixed = gateAfterChange(f, 'rc-state.mjs', ['checkout', '-q', 'alternate']);
  assert.equal(f.gate().exit, 1, 'alternate still fails');
  assert.equal(mixed.exit, 1, JSON.stringify(mixed.data));
  assert.equal(mixed.data.status, 'FAIL');
});

test('gate state snapshot rejects a new commit during the two state reads', () => {
  const f = gateFixture();
  const { base, receipt, proof } = gateEvidence(f);
  f.state('init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build',
    '--tier', '2', '--base-sha', base, '--goal', 'gate');
  f.state('transition', '--expected-rev', '1', '--admit-receipt', receipt, ...proof);
  assert.equal(f.gate().exit, 0);
  const result = gateAfterChange(f, 'rc-state.mjs', ['commit', '--allow-empty', '-qm', 'advance']);
  assert.equal(f.gate().exit, 1);
  assert.equal(result.exit, 1, JSON.stringify(result.data));
  assert.equal(result.data.in_sync, false);
});

test('gate state snapshot rejects a working change on the same HEAD during the state reads', () => {
  const f = gateFixture();
  const { base, receipt, proof } = gateEvidence(f);
  f.state('init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build',
    '--tier', '2', '--base-sha', base, '--goal', 'gate');
  f.state('transition', '--expected-rev', '1', '--admit-receipt', receipt, ...proof);
  assert.equal(f.gate().exit, 0);
  const head = f.git('rev-parse', 'HEAD');
  const result = gateAfterChange(f, 'rc-state.mjs', ['rm', '-q', '--cached', 'note']);
  assert.equal(f.git('rev-parse', 'HEAD'), head);
  assert.equal(f.gate().exit, 1);
  assert.equal(result.exit, 1, JSON.stringify(result.data));
  assert.equal(result.data.status, 'FAIL');
  assert.equal(result.data.in_sync, false);
});

test('gate receipt snapshot rejects a stale-to-dirty switch between validation and the HEAD check', () => {
  const f = gateFixture();
  const { head, receipt, proof } = gateEvidence(f);
  const args = ['--receipt', receipt, ...proof, '--min-assurance', 'A2'];
  assert.equal(f.gate(args).exit, 0, 'clean and current');
  f.git('branch', 'measured', head);
  fs.writeFileSync(path.join(f.repo, 'note'), 'later change');
  f.git('commit', '-qam', 'advance');
  const start = f.gate(args);
  assert.equal(start.exit, 1);
  assert.match(start.data.reasons[0], /current HEAD/);
  const result = gateAfterChange(f, 'rc-receipt.mjs', ['symbolic-ref', 'HEAD', 'refs/heads/measured'], args);
  assert.equal(f.git('rev-parse', 'HEAD'), head);
  assert.ok(f.git('status', '--porcelain'), 'changed index is dirty against the measured commit');
  assert.equal(f.gate(args).exit, 1, 'current but dirty');
  assert.equal(result.exit, 1, JSON.stringify(result.data));
  assert.equal(result.data.status, 'FAIL');
  assert.equal(result.data.achieved_assurance, null);
  assert.match(result.data.reasons.join(' '), /changed|current HEAD|dirty|clean/i);
});

test('gate receipt snapshot rejects a new staged change even if HEAD never moves', () => {
  const f = gateFixture();
  const { head, receipt, proof } = gateEvidence(f);
  const args = ['--receipt', receipt, ...proof];
  assert.equal(f.gate(args).exit, 0);
  const result = gateAfterChange(f, 'rc-receipt.mjs', ['rm', '--cached', '-q', 'note'], args);
  assert.equal(f.git('rev-parse', 'HEAD'), head);
  assert.equal(f.gate(args).exit, 1);
  assert.equal(result.exit, 1, JSON.stringify(result.data));
  assert.equal(result.data.achieved_assurance, null);
});

test('gate refuses an edit that git status does not show, in both modes, and accepts a sparse checkout', () => {
  const f = gateFixture();
  fs.mkdirSync(path.join(f.repo, 'src'));
  fs.writeFileSync(path.join(f.repo, 'src/kept'), 'kept');
  fs.mkdirSync(path.join(f.repo, 'docs'));
  fs.writeFileSync(path.join(f.repo, 'docs/left-out'), 'left out');
  f.git('add', '-A');
  f.git('commit', '-qm', 'more files');
  const { base, receipt, proof } = gateEvidence(f);
  f.state('init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build',
    '--tier', '2', '--base-sha', base, '--goal', 'gate');
  f.state('transition', '--expected-rev', '1', '--admit-receipt', receipt, ...proof);
  const modes = [['--require-state'], ['--receipt', receipt, ...proof, '--min-assurance', 'A2']];
  for (const args of modes) assert.equal(f.gate(args).exit, 0, 'control: clean');
  for (const bit of ['assume-unchanged', 'skip-worktree']) {
    f.git('update-index', `--${bit}`, 'note');
    for (const args of modes) assert.equal(f.gate(args).exit, 0, `control: ${bit}, not edited`);
    fs.writeFileSync(path.join(f.repo, 'note'), 'never reviewed');
    assert.equal(f.git('status', '--porcelain'), '', 'git status does not show it');
    for (const args of modes) {
      const result = f.gate(args);
      assert.equal(result.exit, 1, JSON.stringify(result.data));
      assert.equal(result.data.status, 'FAIL');
      assert.match(result.data.reasons.join(' '), new RegExp(`"note" differs from the index, hidden by its ${bit} bit`));
    }
    f.git('update-index', `--no-${bit}`, 'note');
    f.git('checkout', '-q', '--', 'note');
  }
  // Hidden and edited after the receipt child has judged the checkout.
  const late = ['-c', 'alias.late=!git update-index --assume-unchanged note && echo later > note', 'late'];
  const result = gateAfterChange(f, 'rc-receipt.mjs', late, modes[1]);
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(result.exit, 1, JSON.stringify(result.data));
  assert.equal(result.data.achieved_assurance, null);
  assert.match(result.data.reasons.join(' '), /"note" differs from the index.* after admission/);
  f.git('update-index', '--no-assume-unchanged', 'note');
  f.git('checkout', '-q', '--', 'note');

  f.git('sparse-checkout', 'set', '--cone', 'src');
  assert.equal(fs.existsSync(path.join(f.repo, 'docs/left-out')), false);
  for (const args of modes) assert.equal(f.gate(args).exit, 0, 'a sparse checkout without edits passes');
});

test('gate receipt snapshot keeps stdin receipts and rejects an untracked file on the measured head', () => {
  const f = gateFixture();
  const { receipt, proof } = gateEvidence(f);
  const viaStdin = () => {
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'gate', '--repo', f.repo,
      '--receipt', '-', ...proof, '--min-assurance', 'A2', '--json'], {
      encoding: 'utf8', cwd: f.cwd, env: { ...gitEnv(), HOME: f.home }, input: fs.readFileSync(receipt, 'utf8'),
    });
    return { exit: res.status, data: JSON.parse(res.stdout) };
  };
  const clean = viaStdin();
  assert.equal(clean.exit, 0, JSON.stringify(clean.data));
  assert.equal(clean.data.achieved_assurance, 'A2');
  fs.writeFileSync(path.join(f.repo, 'untracked'), 'new');
  const dirty = viaStdin();
  assert.equal(dirty.exit, 1);
  assert.equal(dirty.data.achieved_assurance, null);
  assert.equal(f.gate(['--receipt', receipt, ...proof]).exit, 1, 'file input agrees');
});

test('gate receipt stdin waits for a slow producer and reads past the pipe buffer', () => {
  const f = gateFixture();
  const { receipt, proof } = gateEvidence(f);
  const large = path.join(f.home, 'large-receipt.json');
  const padded = { ...JSON.parse(fs.readFileSync(receipt, 'utf8')), assumptions: ['x'.repeat(400 * 1024)] };
  fs.writeFileSync(large, JSON.stringify(padded));
  const tmp = path.join(f.home, 'tmp');
  fs.mkdirSync(tmp);
  const viaShell = (producer, file, TMPDIR = tmp) => {
    const res = spawnSync('bash', ['-c', `${producer} | "\${@:2}"`, 'fixture', file, process.execPath,
      path.join(ROOT, 'scripts/rc-cli.mjs'), 'gate', '--repo', f.repo, '--receipt', '-', ...proof,
      '--min-assurance', 'A2', '--json'], {
      encoding: 'utf8', cwd: f.cwd, env: { ...gitEnv(), HOME: f.home, TMPDIR }, timeout: 60000,
    });
    assert.ok(res.stdout, res.stderr);
    return { exit: res.status, data: JSON.parse(res.stdout) };
  };
  for (const file of [receipt, large]) {
    const expected = f.gate(['--receipt', file, ...proof, '--min-assurance', 'A2']);
    assert.equal(expected.exit, 0, JSON.stringify(expected.data));
    assert.deepEqual(viaShell('cat "$1"', file), expected);
    assert.deepEqual(viaShell('{ sleep 2; head -c 100 "$1"; sleep 1; tail -c +101 "$1"; }', file), expected);
  }
  assert.deepEqual(fs.readdirSync(tmp), [], 'no receipt copy is left behind');
  // A temporary directory inside the target must not make the measured tree dirty.
  assert.equal(viaShell('cat "$1"', large, f.repo).exit, 0);
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(viaShell('true', receipt).data.status, 'FAIL', 'empty input is still refused');
});

test('gate refuses a receipt with an invalid byte on both inputs and keeps valid text exact', () => {
  const f = gateFixture();
  const { receipt } = gateEvidence(f);
  const original = JSON.parse(fs.readFileSync(receipt, 'utf8'));
  const file = path.join(f.home, 'bytes.json');
  const both = (command) => {
    const [before, after] = JSON.stringify({ ...original, audit_blockers: null, audit_majors: null, verify_cmd: 'MARK' }).split('MARK');
    const bytes = Buffer.concat([Buffer.from(before), command, Buffer.from(after)]);
    fs.writeFileSync(file, bytes);
    const stdin = spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'gate', '--repo', f.repo, '--receipt', '-', '--json'],
      { encoding: 'utf8', cwd: f.cwd, env: { ...gitEnv(), HOME: f.home }, input: bytes });
    return [f.gate(['--receipt', file]), { exit: stdin.status, data: JSON.parse(stdin.stdout) }];
  };
  for (const invalid of [[0xff], [0xc3], [0xed, 0xa0, 0x80], [0xc0, 0xaf]]) {
    for (const [i, result] of both(Buffer.from([0x61, ...invalid])).entries()) {
      const label = `${i ? 'stdin' : 'file'} ${invalid}: ${JSON.stringify(result.data)}`;
      assert.equal(result.exit, 1, label);
      assert.equal(result.data.achieved_assurance, null, label);
      assert.match(result.data.reasons.join(' '), /receipt is not valid UTF-8/, label);
    }
  }
  // A replacement character that the author wrote is ordinary text.
  for (const result of both(Buffer.from('caf\u00e9 \ufffd \u{1f600}'))) assert.equal(result.exit, 0, JSON.stringify(result.data));
  // Too much input is refused without waiting for all of it, and closed input is an empty receipt.
  const viaShell = (producer) => spawnSync('bash', ['-c', `${producer} "$@"`, 'fixture', process.execPath, path.join(ROOT, 'scripts/rc-cli.mjs'),
    'gate', '--repo', f.repo, '--receipt', '-', '--json'], { encoding: 'utf8', cwd: f.cwd, env: { ...gitEnv(), HOME: f.home }, timeout: 60000 });
  const endless = viaShell('yes |');
  assert.equal(endless.error, undefined);
  assert.equal(endless.status, 1);
  assert.match(JSON.parse(endless.stdout).reasons.join(' '), /receipt exceeds maximum size/);
  assert.match(JSON.parse(viaShell('</dev/null').stdout).reasons.join(' '), /receipt is empty/);
});

test('gate admits a receipt whose admission output exceeds 1 MiB and reports truncated output as an error', () => {
  const f = gateFixture();
  const base = f.git('rev-parse', 'HEAD');
  // Long paths reach the size of a very large change with few files.
  const deep = Array.from({ length: 12 }, () => 'd'.repeat(200)).join('/');
  const files = Array.from({ length: 600 }, (_, i) => `${deep}/file-${i}`);
  fs.mkdirSync(path.join(f.repo, deep), { recursive: true });
  for (const name of files) fs.writeFileSync(path.join(f.repo, name), 'x');
  f.git('add', '-A');
  f.git('commit', '-qm', 'large change');
  const receipt = path.join(f.home, 'receipt.json');
  fs.writeFileSync(receipt, JSON.stringify({
    base_sha: base, head_sha: f.git('rev-parse', 'HEAD'), audit_blockers: null, audit_majors: null,
    slice: 'large change', files_touched: files, verify_cmd: 'true', verify_exit_code: 0,
    checks_passed: ['mechanical'], assumptions: [], review_hotspot: [`${files[0]}:1`],
  }));
  const direct = spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-receipt.mjs'), '--receipt', receipt, '--repo', f.repo], {
    encoding: 'utf8', env: { ...gitEnv(), HOME: f.home }, maxBuffer: 16 * 1024 * 1024,
  });
  assert.equal(direct.status, 0, direct.stderr);
  assert.ok(direct.stdout.length > 1024 * 1024);
  const large = f.gate(['--receipt', receipt]);
  assert.equal(large.exit, 0, JSON.stringify(large.data).slice(0, 300));
  assert.equal(large.data.status, 'PASS');
  assert.equal(large.data.achieved_assurance, 'A1');

  // Past any cap, a complete JSON prefix must not be judged as if the child had finished.
  fs.writeFileSync(path.join(f.cwd, 'flood.cjs'), `
    const fs = require('node:fs');
    if (require('node:path').basename(process.argv[1]) === 'rc-receipt.mjs') {
      process.on('exit', () => {
        const chunk = Buffer.alloc(1024 * 1024, ' ');
        for (let left = 65 * chunk.length; left > 0;) {
          try { left -= fs.writeSync(1, chunk); } catch (err) { if (err.code !== 'EAGAIN') throw err; }
        }
      });
    }
  `);
  const flooded = f.gate(['--receipt', receipt], { NODE_OPTIONS: '--require ./flood.cjs' });
  assert.equal(flooded.exit, 1);
  assert.equal(flooded.data.status, 'ERROR', JSON.stringify(flooded.data).slice(0, 300));
  assert.match(flooded.data.error, /rc-receipt\.mjs did not finish/);
  assert.ok(flooded.data.error.length < 1000);
});

function projectionFixture() {
  const home = freshDir('projection-home');
  const rc = path.join(home, '.rcstack');
  const dist = path.join(rc, 'dist');
  const profiles = path.join(dist, 'defaults/profiles');
  const playbooks = path.join(dist, 'skills/rc-router/playbooks');
  fs.mkdirSync(path.dirname(profiles), { recursive: true });
  fs.mkdirSync(path.dirname(playbooks), { recursive: true });
  fs.cpSync(path.join(ROOT, 'profiles'), profiles, { recursive: true });
  fs.cpSync(path.join(ROOT, 'skills/rc-router/playbooks'), playbooks, { recursive: true });
  const profile = path.join(profiles, 'rcstack-main.yaml');
  const run = (...args) => {
    const res = runCli(process.execPath, home, [path.join(ROOT, 'scripts/rc-cli.mjs'), ...args, '--json']);
    assert.ok(res.stdout, res.stderr);
    return { exit: res.status, data: JSON.parse(res.stdout) };
  };
  return { home, rc, profiles, profile, playbooks, run };
}

test('reviewer lookup uses the configured identity for effort labels and exclusive models', () => {
  const { run } = projectionFixture();
  for (const tier of ['1', '2']) {
    const lookup = (name) => run('who-reviews', name, '--tier', tier);
    const plain = lookup('GPT 6.2 Sol');
    assert.equal(plain.exit, 0);
    assert.equal(plain.data.listed, true);
    for (const name of ['GPT 6.2 Sol high', 'gpt-6.2-sol-xhigh', 'GPT 6.2 Sol (medium)']) {
      const choice = lookup(name);
      assert.equal(choice.exit, 0, JSON.stringify(choice.data));
      assert.deepEqual(choice.data, plain.data);
    }
    for (const name of ['Gemini 4 Hydrogen', 'Gemini 4 Hydrogen max']) {
      const exclusive = lookup(name);
      assert.equal(exclusive.exit, 1);
      assert.match(exclusive.data.error, /exclusive/);
    }
    const unknown = lookup('Unlisted 8');
    assert.equal(unknown.exit, 0);
    assert.equal(unknown.data.listed, false);
    assert.equal(unknown.data.fallback, 'GPT 6.2 Sol');
  }
});

test('reviewer lookup rejects an ambiguous name regardless of matrix order', () => {
  const { profile, run } = projectionFixture();
  const text = fs.readFileSync(profile, 'utf8')
    .replaceAll('Gemini 4 Neon', 'North Team 8').replaceAll('Claude Opus 5.5', 'South Team 8');
  const reversed = text.replace('  neon:\n    primary: "opus"\n  opus:\n    primary: "neon"',
    '  opus:\n    primary: "neon"\n  neon:\n    primary: "opus"');
  assert.notEqual(reversed, text);
  for (const content of [text, reversed]) {
    fs.writeFileSync(profile, content);
    assert.equal(run('who-reviews', 'North Team 8').exit, 0);
    assert.equal(run('who-reviews', 'South Team 8').exit, 0);
    const result = run('who-reviews', 'Team 8');
    assert.equal(result.exit, 1, JSON.stringify(result.data));
    assert.match(result.data.error, /ambiguous/i);
    assert.equal(result.data.active_primary, undefined);
  }
});

test('reviewer lookup checks the actual builder against each proposed reviewer', () => {
  const { profile, run } = projectionFixture();
  const original = fs.readFileSync(profile, 'utf8');
  const aliases = original.replace('\ninvariants:', '\n  lookup:\n    driver_kind: "codex"\n    model: "gpt62astra"\n  other:\n    driver_kind: "codex"\n    model: "gpt-astra-6.2"\ninvariants:');
  for (const entry of ['primary: "other"', 'primary: "opus"\n    fallback: "other"']) {
    const changed = aliases.replace('  astra:\n    primary: "opus"', '  lookup:\n    ' + entry);
    assert.notEqual(changed, aliases);
    fs.writeFileSync(profile, changed);
    for (const args of [['who-reviews', 'GPT 6.2 Astra'], ['route', 'feature-build']]) {
      const result = run(...args);
      assert.equal(result.exit, 1, JSON.stringify(result.data));
      assert.match(result.data.error, /review|conflict/i);
    }
  }
});

test('reviewer lookup checks tier1 and default fallback slots and keeps the shipped route', () => {
  const { profile, run } = projectionFixture();
  const shipped = run('route', 'feature-build');
  assert.equal(shipped.exit, 0, JSON.stringify(shipped.data));
  assert.ok(Object.keys(shipped.data.reviewers).length > 0);
  for (const name of ['GPT 6.2', 'GPT 6.2 high']) {
    const unlisted = run('who-reviews', name);
    assert.equal(unlisted.exit, 1, JSON.stringify(unlisted.data));
    assert.match(unlisted.data.error, /conflict/);
  }
  const original = fs.readFileSync(profile, 'utf8');
  const changed = original
    .replace('\ninvariants:', '\n  solalias:\n    driver_kind: "codex"\n    model: "GPT 6.2 Sol high"\ninvariants:')
    .replace('    tier1_primary: "neon"', '    tier1_primary: "solalias"');
  assert.notEqual(changed, original);
  fs.writeFileSync(profile, changed);
  for (const tier of ['1', '2']) {
    const result = run('who-reviews', 'GPT 6.2 Sol', '--tier', tier);
    assert.equal(result.exit, 1, JSON.stringify(result.data));
    assert.match(result.data.error, /tier1_primary.*conflict/);
  }
});

test('reviewer lookup preserves exact catalog names even when effort normalization removes every word', () => {
  const { profile, run } = projectionFixture();
  const original = fs.readFileSync(profile, 'utf8');
  for (const name of ['2081', 'Xhigh', '7 Max']) {
    fs.writeFileSync(profile, original.replace('GPT 6.2 Sol', name));
    const result = run('who-reviews', name);
    assert.equal(result.exit, 0);
    assert.equal(result.data.listed, true, name);
    assert.equal(result.data.active_primary, 'Claude Opus 5.5');
    const route = run('route', 'feature-build');
    assert.equal(route.exit, 0);
    assert.equal(route.data.reviewers[name].fallback, 'Gemini 4 Neon');
    fs.writeFileSync(profile, original.replace('Gemini 4 Hydrogen', name));
    const denied = run('who-reviews', name);
    assert.equal(denied.exit, 1);
    assert.match(denied.data.error, /exclusive/);
  }
});

test('route lists the reviewer of a model named like an inherited object property', () => {
  const { home, profile, run } = projectionFixture();
  const original = fs.readFileSync(profile, 'utf8');
  const control = run('route', 'feature-build');
  assert.equal(control.exit, 0, JSON.stringify(control.data));
  const builder = control.data.capabilities.primary_builder.primary;
  for (const name of ['__proto__', 'constructor', 'toString']) {
    fs.writeFileSync(profile, original.replace(`"${builder}"`, `"${name}"`));
    const renamed = run('route', 'feature-build');
    assert.equal(renamed.exit, 0, JSON.stringify(renamed.data));
    assert.equal(renamed.data.capabilities.primary_builder.primary, name);
    assert.deepEqual(Object.keys(renamed.data.reviewers),
      Object.keys(control.data.reviewers).map((model) => (model === builder ? name : model)));
    const row = Object.entries(renamed.data.reviewers).find(([model]) => model === name)[1];
    assert.deepEqual(row, { ...control.data.reviewers[builder], builder: name });
    const text = runCli(process.execPath, home, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'route', 'feature-build']);
    assert.ok(text.stdout.includes(`    - ${name} -> primary: ${row.primary}`), text.stdout);
  }
});

test('route ignores a required capability named like an inherited object property', () => {
  const { home, playbooks, run } = projectionFixture();
  const cli = path.join(ROOT, 'scripts/rc-cli.mjs');
  const text = () => runCli(process.execPath, home, [cli, 'route', 'feature-build']).stdout;
  const file = path.join(playbooks, 'engineering/feature-build.md');
  const original = fs.readFileSync(file, 'utf8');
  const control = run('route', 'feature-build');
  const plain = text();
  assert.equal(control.exit, 0, JSON.stringify(control.data));
  // An unbound ordinary name has always been left out; inherited names must act the same.
  for (const name of ['unbound_capability', 'toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    const changed = original.replace('\nrequired_capabilities:\n', `\nrequired_capabilities:\n  - ${name}\n`);
    assert.notEqual(changed, original);
    fs.writeFileSync(file, changed);
    assert.deepEqual(run('route', 'feature-build'), control, name);
    assert.equal(text(), plain, name);
  }
});

test('reviewer lookup excludes aliases of exclusive models from every reviewer slot', () => {
  const { profile, run } = projectionFixture();
  const original = fs.readFileSync(profile, 'utf8');
  const alias = original.replace('\ninvariants:',
    '\n  candidate:\n    driver_kind: "antigravity"\n    model: "Gemini 4 Hydrogen high"\ninvariants:');
  const row = '  opus:\n    primary: "neon"';
  for (const slot of ['primary', 'tier1_primary', 'fallback', 'default_fallback']) {
    const invalid = slot === 'default_fallback' ? alias.replace('default_fallback: "sol"', 'default_fallback: "candidate"')
      : alias.replace(row, slot === 'primary' ? '  opus:\n    primary: "candidate"' : row + '\n    ' + slot + ': "candidate"');
    assert.notEqual(invalid, alias);
    fs.writeFileSync(profile, invalid);
    for (const args of [['who-reviews', 'Claude Opus 5.5'], ['route', 'feature-build']]) {
      const result = run(...args);
      assert.equal(result.exit, 1, slot);
      assert.match(result.data.error, /exclusive/);
    }
    if (slot === 'default_fallback') assert.equal(run('who-reviews', 'Unlisted 8').exit, 1);
    fs.writeFileSync(profile, invalid.replace('Gemini 4 Hydrogen high', 'Gemini 5 Hydrogen high'));
    assert.equal(run('who-reviews', 'Claude Opus 5.5').exit, 0);
  }
});

test('route preserves registered risk floors if the installed default tier is lower', () => {
  const { playbooks, run } = projectionFixture();
  for (const [domain, name, tier] of [
    ['engineering', 'security-critical', 3], ['research', 'research-report', 2], ['study', 'socratic-session', 1],
  ]) {
    const file = path.join(playbooks, domain, name + '.md');
    const source = fs.readFileSync(file, 'utf8');
    const original = run('route', name);
    assert.equal(original.exit, 0);
    assert.equal(original.data.tier, tier);
    const lower = tier - 1;
    const damaged = source.replace('default_tier: ' + tier, 'default_tier: ' + lower);
    assert.notEqual(damaged, source);
    fs.writeFileSync(file, damaged);
    const downgrade = run('route', name, '--tier', String(lower));
    assert.equal(downgrade.exit, 1, JSON.stringify(downgrade.data));
    assert.match(downgrade.data.error, /cannot lower tier/i);
    for (const args of [[], ['--tier', String(tier)]]) {
      const projected = run('route', name, ...args);
      assert.equal(projected.exit, 0, JSON.stringify(projected.data));
      assert.equal(projected.data.tier, tier);
      assert.equal(projected.data.required_assurance, 'A' + tier);
      assert.equal(projected.data.gates.require_verify, true);
      if (tier >= 2) assert.deepEqual(projected.data.gates, original.data.gates);
    }
    fs.writeFileSync(file, source.replace('default_tier: ' + tier, 'default_tier: invalid'));
    assert.equal(run('route', name).exit, 1);
    fs.writeFileSync(file, source);
    assert.deepEqual(run('route', name), original);
  }
});

test('route preserves a stronger installed tier without extending the Socratic exception', () => {
  const { playbooks, run } = projectionFixture();
  const file = path.join(playbooks, 'study/socratic-session.md');
  const source = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, source.replace('default_tier: 1', 'default_tier: 2'));
  assert.equal(run('route', 'socratic-session', '--tier', '1').exit, 1);
  const actual = run('route', 'socratic-session');
  assert.equal(actual.exit, 0);
  assert.equal(actual.data.tier, 2);
  assert.equal(actual.data.required_assurance, 'A2');
  assert.equal(actual.data.gates.require_verify, true);
});

test('route preserves only valid assurance levels and the intact T1 Socratic exemption', () => {
  const { playbooks, run } = projectionFixture();
  for (const [domain, name, assurance] of [
    ['engineering', 'security-critical', 'A3'], ['research', 'research-report', 'A2'], ['study', 'socratic-session', 'A0'],
  ]) {
    const file = path.join(playbooks, domain, name + '.md');
    const source = fs.readFileSync(file, 'utf8');
    const projected = run('route', name);
    assert.equal(projected.exit, 0);
    assert.equal(projected.data.required_assurance, assurance);
    if (name === 'socratic-session') {
      assert.equal(projected.data.gates.require_verify, false);
      assert.deepEqual(run('route', name, '--tier', '1'), projected);
    }
    for (const invalid of ['', 'required_assurance: A9', 'required_assurance: 1', 'required_assurance: constructor']) {
      const damaged = source.replace('required_assurance: ' + assurance, invalid);
      assert.notEqual(damaged, source);
      fs.writeFileSync(file, damaged);
      for (const args of [[], ['--tier', '3']]) {
        const bad = run('route', name, ...args);
        assert.equal(bad.exit, 1, JSON.stringify(bad.data));
        assert.match(bad.data.error, /required_assurance/);
      }
    }
    fs.writeFileSync(file, source);
  }
});

for (const change of ['close', 'new revision', 'lost evidence', 'blocker', 'higher floor']) {
  test('gate task replacement detects ' + change + ' after the state read', () => {
    const f = gateFixture();
    const { base, receipt, proof } = gateEvidence(f);
    const start = ['init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build',
      '--tier', '2', '--base-sha', base, '--goal', 'inspect'];
    const approve = ['transition', '--expected-rev', '1', '--admit-receipt', receipt, ...proof];
    f.state(...start);
    f.state(...approve);
    assert.equal(f.gate().exit, 0, 'stable approved task');
    const before = f.state('reconcile');
    const replace = [['close', '--abandon', '--expected-rev', '2']];
    if (change === 'new revision') {
      replace[0] = ['transition', '--expected-rev', '2', '--blocker', 'open'];
    } else if (change !== 'close') {
      replace.push([...start, ...(change === 'higher floor' ? ['--required-assurance', 'A3'] : [])]);
      replace.push(change === 'lost evidence' ? ['transition', '--expected-rev', '1', '--next', 'check']
        : [...approve, ...(change === 'blocker' ? ['--blocker', 'open'] : [])]);
    }
    // Run real state changes once, after show has emitted the original task.
    fs.writeFileSync(path.join(f.cwd, 'replace.cjs'), `
      const fs = require('node:fs');
      if (process.argv[2] === 'show') process.on('exit', () => {
        if (fs.existsSync('applied')) return;
        const { spawnSync } = require('node:child_process');
        for (const cmd of ${JSON.stringify(replace)}) {
          const result = spawnSync(process.execPath, [process.argv[1], ...cmd,
            '--repo', ${JSON.stringify(f.repo)}, '--runtime-dir', ${JSON.stringify(f.runtime)}],
            { env: { ...process.env, NODE_OPTIONS: '' } });
          if (result.status !== 0) throw Error(String(result.stderr));
        }
        fs.writeFileSync('applied', 'once');
      });
    `);
    const mixed = f.gate(['--require-state'], { NODE_OPTIONS: '--require ./replace.cjs' });
    assert.equal(fs.readFileSync(path.join(f.cwd, 'applied'), 'utf8'), 'once');
    assert.equal(f.gate(['--require-state']).exit, 1, 'replacement must fail independently');
    if (change === 'blocker' || change === 'higher floor') {
      assert.deepEqual(f.state('reconcile'), before, 'summaries alone omit the changed field');
    }
    assert.equal(mixed.exit, 1, JSON.stringify(mixed.data));
    assert.equal(mixed.data.status, 'FAIL');
    assert.equal(mixed.data.in_sync, false);
    assert.ok(mixed.data.reasons.some(reason => /state changed/i.test(reason)));
  });
}

function statsFixture() {
  const home = freshDir('stats-home');
  const runtime = freshDir('stats-runtime');
  const file = path.join(runtime, 'telemetry.jsonl');
  const event = (extra = {}) => ({
    schema_version: 1, ts: '2026-02-28T00:00:00Z', repo: 'sample', branch: 'topic',
    profile: 'rcstack-engineering', playbook: 'feature-build', risk_tier: 2,
    required_assurance: 'A2', achieved_assurance: 'A2', builders: ['Writer 1'], reviewers: ['Reader 2'],
    degraded_single_harness: false, verify_attempts: 2, audit_accepted: { 'Reader 2': 3 },
    audit_dismissed: { 'Reader 2': 1 }, overridden: false, escalated_from_tier: null, ...extra,
  });
  const write = (rows) => fs.writeFileSync(file, rows.map(row => JSON.stringify(row) + '\n').join(''));
  const run = (...args) => runCli(process.execPath, home, [
    path.join(ROOT, 'scripts/rc-cli.mjs'), 'stats', '--runtime-dir', runtime, '--json', ...args,
  ]);
  return { home, file, runtime, event, write, run };
}

test('stats rejects malformed rows before changing totals and continues at the next valid event', () => {
  const { file, event, write, run } = statsFixture();
  const malformed = [
    { ts: event().ts, builders: ['Writer 1'] }, event({ reviewers: {} }), event({ reviewers: 'Reader 2' }),
    event({ audit_accepted: { 'Reader 2': 'three' } }), event({ verify_attempts: -1 }), event({ builders: [] }),
    event({ risk_tier: 8 }), event({ achieved_assurance: 'invalid' }), event({ ts: '2026-02-30T00:00:00Z' }),
    event({ degraded_single_harness: 'no' }), event({ overridden: null }), null,
    event({ branch: 'topic\u001b[2K' }), event({ builders: ['Writer\u202e 1'] }),
  ];
  write([event(), ...malformed, event({ verify_attempts: 4 })]);
  const before = fs.readFileSync(file);
  const result = run();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const stats = JSON.parse(result.stdout);
  assert.equal(stats.malformed_rows, malformed.length);
  assert.equal(stats.total_runs, 2);
  assert.equal(stats.floor_met, 2);
  assert.deepEqual(stats.by_tier, { T2: 2 });
  assert.equal(stats.verify_attempts_total, 6);
  assert.equal(stats.verify_attempts_avg, 3);
  assert.deepEqual(stats.reviewers, { 'Reader 2': { runs: 2, accepted: 6, dismissed: 2 } });
  for (let i = 0; i < malformed.length; i++) assert.match(result.stderr, new RegExp('warning: line ' + (i + 2) + '\\b'));
  assert.deepEqual(fs.readFileSync(file), before);
});

test('stats rejects malformed rows but preserves historical degraded records without reviewer credit', () => {
  const { event, write, run } = statsFixture();
  const historical = event({
    degraded_single_harness: true, reviewers: ['Former 5'], audit_accepted: { 'Former 5': 7 },
    audit_dismissed: { 'Former 5': 2 }, achieved_assurance: 'A3',
  });
  write([historical, { ...historical, verify_attempts: 'wrong' }, event()]);
  const result = run('--repo', 'sample');
  assert.equal(result.status, 0, result.stderr);
  const stats = JSON.parse(result.stdout);
  assert.equal(stats.total_runs, 2);
  assert.equal(stats.degraded_runs, 1);
  assert.equal(stats.malformed_rows, 1);
  assert.equal(stats.floor_met, 2);
  assert.equal(stats.verify_attempts_total, 4);
  assert.deepEqual(stats.reviewers, { 'Reader 2': { runs: 1, accepted: 3, dismissed: 1 } });
  assert.match(result.stderr, /warning: line 2\b/);
});

test('stats rejects malformed rows under additional constraints without ignoring the legacy exception', () => {
  const { home, file, runtime, event, write } = statsFixture();
  const dist = path.join(home, 'dist');
  fs.mkdirSync(path.join(dist, 'contracts'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(dist, 'scripts'), { recursive: true });
  const schemaName = 'contracts/telemetry-event.schema.json';
  const contract = JSON.parse(fs.readFileSync(path.join(ROOT, schemaName), 'utf8'));
  contract.allOf.push({ properties: { verify_attempts: { maximum: 2 } } });
  fs.writeFileSync(path.join(dist, schemaName), JSON.stringify(contract));
  const legacy = event({ degraded_single_harness: true });
  write([event(), legacy, event({ verify_attempts: 3 }), { ...legacy, verify_attempts: 4 }]);
  const before = fs.readFileSync(file);
  const result = runCli(process.execPath, home, [
    path.join(dist, 'scripts/rc-cli.mjs'), 'stats', '--runtime-dir', runtime, '--json',
  ]);
  assert.equal(result.status, 0, result.stderr);
  const stats = JSON.parse(result.stdout);
  assert.equal(stats.total_runs, 2);
  assert.equal(stats.degraded_runs, 1);
  assert.equal(stats.malformed_rows, 2);
  assert.equal(stats.reviewers['Reader 2'].runs, 1);
  assert.deepEqual(fs.readFileSync(file), before);
});

test('stats skips rows whose own counts are not safe integers and keeps their neighbors', () => {
  const { file, event, write, run } = statsFixture();
  const max = Number.MAX_SAFE_INTEGER;
  const summary = (rows, skipped) => {
    write(rows);
    const before = fs.readFileSync(file);
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    const warned = [...result.stderr.matchAll(/^rcstack stats: warning: line (\d+) is not a well-formed telemetry event \(.*count.*\)$/gm)];
    assert.deepEqual(warned.map((match) => Number(match[1])), skipped, result.stderr);
    assert.deepEqual(fs.readFileSync(file), before);
    const stats = JSON.parse(result.stdout);
    assert.equal(stats.malformed_rows, skipped.length);
    assert.equal(stats.total_runs, rows.length - skipped.length);
    return stats;
  };
  const degraded = event({ degraded_single_harness: true, audit_accepted: { 'Reader 2': 1e308 } });
  const stats = summary([
    event(), event({ verify_attempts: 1.2e308 }), event({ verify_attempts: 1.1e308 }),
    event({ audit_accepted: { 'Reader 2': 2 ** 53 } }), event({ audit_dismissed: { 'Reader 2': 1e308 } }), degraded, event(),
  ], [2, 3, 4, 5, 6]);
  assert.equal(stats.verify_attempts_total, 4);
  assert.equal(stats.verify_attempts_avg, 2);
  assert.deepEqual(stats.reviewers, { 'Reader 2': { runs: 2, accepted: 6, dismissed: 2 } });
});

test('stats saturates each overflowing total on its own, counts every valid row and ignores row order', () => {
  const { event, write, run } = statsFixture();
  const max = Number.MAX_SAFE_INTEGER;
  const both = (extra) => event({ reviewers: ['Reader 2', 'Judge 3'], audit_accepted: {}, audit_dismissed: {}, verify_attempts: 0, ...extra });
  const summary = (rows) => {
    write(rows);
    const { status, stdout, stderr } = run();
    assert.equal(status, 0, stderr);
    const data = JSON.parse(stdout);
    assert.equal(data.malformed_rows, 0, stderr);
    assert.equal(data.total_runs, rows.length);
    assert.equal(data.by_tier.T2, rows.length);
    assert.equal(data.builders['Writer 1'], rows.length);
    return { data, stdout, stderr };
  };
  const warning = (counter) => `rcstack stats: warning: ${counter} exceeds ${max} and is reported as that maximum\n`;

  // Large, but every total is exact: in one row, and across rows.
  const half = 5e15;
  const exact = summary([
    both({ audit_accepted: { 'Reader 2': half }, audit_dismissed: { 'Judge 3': half } }),
    both({ audit_accepted: { 'Judge 3': half }, audit_dismissed: { 'Reader 2': half }, verify_attempts: max }),
  ]);
  assert.equal(exact.stderr, '');
  assert.equal(exact.data.verify_attempts_total, max);
  assert.deepEqual(exact.data.reviewers, {
    'Reader 2': { runs: 2, accepted: half, dismissed: half }, 'Judge 3': { runs: 2, accepted: half, dismissed: half },
  });

  // Two totals overflow, one of them inside a single row that spells its reviewer in two ways.
  const rows = [
    both({ verify_attempts: 1, audit_accepted: { 'Judge 3': 4 } }),
    both({ verify_attempts: max }),
    both({ verify_attempts: 3, audit_accepted: { 'Reader 2': max, 'reader-2': 1 }, audit_dismissed: { 'Reader 2': 6 } }),
    both({ verify_attempts: 2, audit_accepted: { 'Reader 2': 1 }, audit_dismissed: { 'Judge 3': 5 } }),
  ];
  const first = summary(rows);
  assert.equal(first.data.verify_attempts_total, max);
  assert.deepEqual(first.data.reviewers, {
    'Reader 2': { runs: 4, accepted: max, dismissed: 6 }, 'Judge 3': { runs: 4, accepted: 4, dismissed: 5 },
  });
  assert.equal(first.stderr, warning('accepted total of reviewer Reader 2') + warning('verify_attempts_total'));
  for (const order of [[1, 0, 2, 3], [3, 2, 1, 0], [2, 3, 0, 1]]) {
    const other = summary(order.map((i) => rows[i]));
    assert.equal(other.stdout, first.stdout, String(order));
    assert.equal(other.stderr, first.stderr, String(order));
  }
});

test('structured output reaches a pipe in full before exit', () => {
  const { home, runtime, event, write } = statsFixture();
  const count = 2500;
  write(Array.from({ length: count }, (_, i) => event({
    builders: ['Writer ' + i], reviewers: ['Reviewer ' + i], audit_accepted: {}, audit_dismissed: {},
  })));
  const args = [process.execPath, path.join(ROOT, 'scripts/rc-cli.mjs'), 'stats', '--runtime-dir', runtime, '--json'];
  const options = { cwd: home, env: { ...gitEnv(), HOME: home }, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 };
  const direct = spawnSync('bash', ['-c', '"$@" > report.json', 'fixture', ...args], options);
  assert.equal(direct.status, 0, direct.stderr);
  const expected = fs.readFileSync(path.join(home, 'report.json'), 'utf8');
  assert.equal(JSON.parse(expected).total_runs, count);
  assert.ok(expected.length > 128 * 1024);
  const piped = spawnSync('bash', ['-c', 'set -o pipefail; "$@" | cat', 'fixture', ...args], options);
  assert.equal(piped.status, 0, piped.stderr);
  assert.equal(piped.stdout.length, expected.length);
  assert.equal(piped.stdout, expected);
  const invalid = spawnSync('bash', ['-c', 'set -o pipefail; "$@" --since invalid | cat', 'fixture', ...args], options);
  assert.equal(invalid.status, 1);
  assert.equal(JSON.parse(invalid.stdout).status, 'ERROR');
});

test('stats calendar filters reject rollovers and keep a valid UTC cutoff inclusive', () => {
  const { event, write, run } = statsFixture();
  write([event({ ts: '2024-02-28T23:59:59Z' }), event({ ts: '2024-02-29T00:00:00Z' }), event({ ts: '2024-03-01T00:00:00Z' })]);
  for (const since of ['2026-02-29', '2026-02-31', '2024-02-30', '2026-04-31', '2026-00-01', '2026-13-01', '2026-01-00']) {
    const result = run('--since', since);
    assert.equal(result.status, 1, since + ' ' + result.stdout);
    assert.match(JSON.parse(result.stdout).error, /invalid --since/);
  }
  for (const [since, expected] of [['2024-02-28', 3], ['2024-02-29', 2], ['2024-03-01', 1], ['2024-03-02', 0]]) {
    const result = run('--since=' + since);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).total_runs, expected);
  }
  assert.equal(run('--since', '3d').status, 0);
  assert.equal(run('--since', '2h').status, 0);
});

test('stats file inspection distinguishes a missing log from a broken path and a FIFO', () => {
  const { file, home, runtime, write, event, run } = statsFixture();
  const inspect = (dir) => spawnSync(process.execPath, [
    path.join(ROOT, 'scripts/rc-cli.mjs'), 'stats', '--runtime-dir', dir, '--json',
  ], { env: { ...gitEnv(), HOME: home }, cwd: home, timeout: BLOCKED_MS, encoding: 'utf8' });
  const absent = run();
  assert.equal(absent.status, 0, absent.stderr);
  assert.equal(JSON.parse(absent.stdout).total_runs, 0);
  assert.equal(fs.existsSync(file), false);
  fs.writeFileSync(file, '');
  const empty = run();
  assert.equal(empty.status, 0);
  assert.equal(JSON.parse(empty.stdout).total_runs, 0);
  assert.equal(fs.statSync(file).size, 0);
  const missing = inspect(path.join(home, 'absent-runtime'));
  assert.equal(missing.status, 0);
  assert.equal(JSON.parse(missing.stdout).total_runs, 0);
  write([event()]);
  const broken = inspect(file);
  assert.equal(broken.status, 1, broken.stdout);
  assert.equal(JSON.parse(broken.stdout).status, 'ERROR');
  assert.equal(JSON.parse(run().stdout).total_runs, 1);
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  const directory = inspect(runtime);
  assert.equal(directory.status, 1);
  assert.match(JSON.parse(directory.stdout).error, /regular file/);
  assert.deepEqual(fs.readdirSync(file), []);
  fs.rmdirSync(file);
  assert.equal(spawnSync('mkfifo', [file]).status, 0);
  const fifo = inspect(runtime);
  assert.equal(fifo.error, undefined);
  assert.equal(fifo.status, 1, fifo.stdout);
  assert.match(JSON.parse(fifo.stdout).error, /regular file/);
  assert.ok(fs.lstatSync(file).isFIFO());
});

test('stats file inspection preserves refusal of linked telemetry', () => {
  const { home, file, run } = statsFixture();
  const other = path.join(home, 'other');
  fs.writeFileSync(other, '');
  fs.symlinkSync(other, file);
  for (const dangling of [false, true]) {
    if (dangling) fs.unlinkSync(other);
    const result = run();
    assert.equal(result.status, 1, result.stdout);
    assert.match(JSON.parse(result.stdout).error, /symlink/i);
  }
});

test('stats file inspection propagates permission errors at lookup and open', async (t) => {
  const { file, home, runtime, write, event } = statsFixture();
  write([event()]);
  const before = fs.readFileSync(file);
  const { main } = await import('../scripts/rc-cli.mjs');
  const messages = [];
  const output = t.mock.method(console, 'log', (message) => messages.push(JSON.parse(message)));
  // Inject EACCES deterministically, including when tests run with elevated filesystem access.
  for (const name of ['lstatSync', 'openSync']) {
    const original = fs[name];
    const denied = t.mock.method(fs, name, (target, ...args) => {
      if (target === file) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      return original(target, ...args);
    });
    const code = main(['stats', '--home', home, '--runtime-dir', runtime, '--json']);
    denied.mock.restore();
    assert.equal(code, 1, name);
    const result = messages.pop();
    assert.equal(result.status, 'ERROR');
    assert.match(result.error, /EACCES/);
  }
  output.mock.restore();
  assert.deepEqual(fs.readFileSync(file), before);
});

test('statistics attribute accepted aliases to the reviewer actually declared in each event', () => {
  const { home, event, write, run } = statsFixture();
  const rows = [
    event({ audit_accepted: { 'reader-2': 3 }, audit_dismissed: { 'READER 2': 1 } }),
    event({ reviewers: ['Reader 2', 'Judge 3'], audit_accepted: { 'Judge 3': 4 }, audit_dismissed: { 'reader-2': 2 } }),
    event({ profile: 'rcstack-research', playbook: 'consensus', builders: ['Writer 1', 'Guest 4', 'Guest 5'],
      reviewers: ['Observer 9 medium'], audit_accepted: { 'observer-9': 8 }, audit_dismissed: { 'Observer 9 high': 2 } }),
  ];
  for (const row of rows) {
    const accepted = spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-log.mjs'), '--dry-run', '--file', path.join(home, 'test')],
      { env: { ...gitEnv(), HOME: home }, input: JSON.stringify(row), encoding: 'utf8' });
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
  }
  write([...rows, event({ degraded_single_harness: true, reviewers: ['Reader 2'], audit_accepted: { 'reader-2': 99 } })]);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.total_runs, 4);
  assert.equal(data.malformed_rows, 0);
  assert.deepEqual(data.reviewers, {
    'Reader 2': { runs: 2, accepted: 3, dismissed: 3 },
    'Judge 3': { runs: 1, accepted: 4, dismissed: 0 },
    'Observer 9 medium': { runs: 1, accepted: 8, dismissed: 2 },
  });
});

test('statistics attribute exact keys first and exclude ambiguous or unowned counts with a warning', () => {
  const { home, event, write, run } = statsFixture();
  const logger = (row) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/rc-log.mjs'), '--dry-run', '--file', path.join(home, 'test')],
    { env: { ...gitEnv(), HOME: home }, input: JSON.stringify(row), encoding: 'utf8' });
  const exact = event({ reviewers: ['Acme Reader 2', 'Beta Reader 2'],
    audit_accepted: { 'Acme Reader 2': 5, 'beta-reader-2': 1 }, audit_dismissed: { 'Beta Reader 2': 2 } });
  const ambiguous = event({ reviewers: ['Acme Reader 2', 'Beta Reader 2'], audit_accepted: { 'Reader 2': 7 }, audit_dismissed: {} });
  const unowned = event({ audit_accepted: { 'Reader 2': 1, 'Ghost 6': 9 } });
  const historicalTwins = event({ reviewers: ['Reader 2', 'Acme Reader 2'],
    audit_accepted: { 'Reader 2': 4 }, audit_dismissed: { 'Acme Reader 2': 3 } });
  for (const row of [exact, ambiguous]) assert.equal(logger(row).status, 0);
  for (const row of [unowned, historicalTwins]) assert.notEqual(logger(row).status, 0);
  write([exact, ambiguous, unowned, historicalTwins, event()]);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.total_runs, 3);
  assert.equal(data.malformed_rows, 2);
  assert.deepEqual(data.reviewers, {
    'Acme Reader 2': { runs: 2, accepted: 5, dismissed: 3 },
    'Beta Reader 2': { runs: 1, accepted: 1, dismissed: 2 },
    'Reader 2': { runs: 2, accepted: 7, dismissed: 1 },
  });
  assert.match(result.stderr, /warning: line 2\b.*"Reader 2" matches several/);
  assert.match(result.stderr, /warning: line 3\b.*"Ghost 6" matches no/);
  assert.doesNotMatch(result.stderr, /warning: line [145]\b/);
});

test('gate drift reasons name the actual Git changes in JSON and plain text', () => {
  const f = gateFixture();
  f.state('init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'unchanged');
  const clean = f.gate();
  assert.equal(clean.exit, 1, 'the assurance floor still applies');
  assert.ok(clean.data.reasons.every(reason => !reason.includes('git drift')));
  f.git('commit', '--allow-empty', '-qm', 'advance');
  fs.appendFileSync(path.join(f.repo, 'note'), 'updated');
  const drift = f.gate();
  assert.equal(drift.exit, 1);
  assert.equal(drift.data.in_sync, false);
  const human = runCli(process.execPath, f.home, [
    path.join(ROOT, 'scripts/rc-cli.mjs'), 'gate', '--repo', f.repo,
  ]);
  assert.equal(human.status, 1);
  for (const text of [drift.data.reasons.join(' '), human.stdout]) {
    assert.match(text, /git drift detected/);
    assert.match(text, /HEAD_MOVED/);
    assert.match(text, /DIRTY_TREE/);
    assert.match(text, /uncommitted or untracked/);
    assert.doesNotMatch(text, /\[object Object\]/);
  }
});

test('routing input types cannot hang the structured CLI on a named pipe', () => {
  const { home, rc, profiles, profile, playbooks } = projectionFixture();
  const invoke = (...args) => spawnSync(process.execPath,
    [path.join(ROOT, 'scripts/rc-cli.mjs'), ...args, '--json'], {
      cwd: home, env: { ...gitEnv(), HOME: home }, encoding: 'utf8', timeout: BLOCKED_MS,
    });
  const local = path.join(rc, 'profiles', 'rcstack-main.yaml');
  fs.mkdirSync(path.dirname(local), { recursive: true });
  const route = ['route', 'feature-build'];
  const who = ['who-reviews', 'GPT 6.2 Sol'];
  for (const [file, args] of [
    [local, who], [profile, route], [path.join(profiles, 'schema.json'), who],
    [path.join(playbooks, 'engineering', 'feature-build.md'), route],
  ]) {
    const saved = file + '.saved';
    assert.equal(invoke(...args).status, 0);
    if (file !== local) fs.renameSync(file, saved);
    assert.equal(spawnSync('mkfifo', [file]).status, 0);
    const blocked = invoke(...args);
    assert.equal(blocked.error, undefined, file);
    assert.equal(blocked.status, 1, blocked.stdout);
    assert.match(JSON.parse(blocked.stdout).error, /regular file/);
    assert.ok(fs.lstatSync(file).isFIFO());
    fs.unlinkSync(file);
    if (file !== local) fs.renameSync(saved, file);
    assert.equal(invoke(...args).status, 0);
  }
});

test('statistics schema inspection refuses a pipe without blocking or changing the log', () => {
  const { home, runtime, file, event, write } = statsFixture();
  const copy = path.join(home, 'distribution');
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(copy, 'scripts'), { recursive: true });
  const schema = path.join(copy, 'contracts', 'telemetry-event.schema.json');
  fs.mkdirSync(path.dirname(schema));
  const normal = () => fs.copyFileSync(path.join(ROOT, 'contracts', 'telemetry-event.schema.json'), schema);
  const read = () => spawnSync(process.execPath, [path.join(copy, 'scripts/rc-cli.mjs'),
    'stats', '--runtime-dir', runtime, '--json'], {
    env: { ...gitEnv(), HOME: home }, cwd: home, encoding: 'utf8', timeout: BLOCKED_MS,
  });
  normal();
  for (const rows of [[], [event()]]) {
    write(rows);
    const prior = fs.readFileSync(file);
    assert.equal(JSON.parse(read().stdout).total_runs, rows.length);
    fs.unlinkSync(schema);
    assert.equal(spawnSync('mkfifo', [schema]).status, 0);
    const failed = read();
    assert.equal(failed.error, undefined);
    assert.equal(failed.status, 1);
    assert.match(JSON.parse(failed.stdout).error, /regular file/);
    assert.ok(fs.lstatSync(schema).isFIFO());
    assert.deepEqual(fs.readFileSync(file), prior);
    fs.unlinkSync(schema);
    normal();
    assert.equal(JSON.parse(read().stdout).total_runs, rows.length);
  }
});

test('JSON usage errors preserve the selected output channel on every structured command', () => {
  const home = freshDir('usage-home');
  const invoke = args => runCli(process.execPath, home, [path.join(ROOT, 'scripts/rc-cli.mjs'), ...args]);
  for (const cmd of ['route', 'who-reviews', 'stats', 'gate']) {
    for (const invalid of [['--json', '--home'], ['--unknown', '--json'], ['--json', '--unknown']]) {
      const result = invoke([cmd, ...invalid]);
      assert.equal(result.status, 1);
      assert.equal(result.stderr, '');
      const body = JSON.parse(result.stdout);
      assert.equal(body.status, 'ERROR');
      assert.match(body.error, /unknown flag|needs a value/);
    }
    const plain = invoke([cmd, '--unknown']);
    assert.equal(plain.status, 1);
    assert.match(plain.stderr, /unknown flag/);
    assert.equal(plain.stdout, '');
  }
});

test('reviewer lookup protects numeric and effort-only catalog labels with extra effort', () => {
  const { profile, run } = projectionFixture();
  const original = fs.readFileSync(profile, 'utf8');
  for (const name of ['2081', '7 Max', 'Xhigh']) {
    fs.writeFileSync(profile, original.replace('GPT 6.2 Sol', name));
    for (const suffix of [' high', ' high max']) {
      const result = run('who-reviews', name + suffix);
      assert.equal(result.exit, 0, name);
      assert.equal(result.data.listed, true, name);
      assert.equal(result.data.active_primary, 'Claude Opus 5.5');
      assert.equal(result.data.builder, name);
    }
    fs.writeFileSync(profile, original.replace('Gemini 4 Hydrogen', name));
    const denied = run('who-reviews', name + ' high');
    assert.equal(denied.exit, 1);
    assert.match(denied.data.error, /exclusive/);
  }
});

test('reviewer lookup rejects ambiguous effort aliases and conflicts in reviewer slots', () => {
  const { profile, run } = projectionFixture();
  const original = fs.readFileSync(profile, 'utf8');
  const extra = label => original.replace('\ninvariants:',
    '\n  extra:\n    driver_kind: "codex"\n    model: "' + label + '"\ninvariants:');
  const reject = (source, label, reason) => {
    fs.writeFileSync(profile, source);
    const result = run('who-reviews', label);
    assert.equal(result.exit, 1, JSON.stringify(result.data));
    assert.match(result.data.error, reason);
  };
  reject(extra('2081').replace('default_fallback: "sol"', 'default_fallback: "extra"'),
    '2081 high', /conflict/);
  const slot = extra('2081 high').replace('tier1_primary: "neon"', 'tier1_primary: "extra"');
  reject(slot.replace('GPT 6.2 Sol', '2081'), '2081', /conflict/);
  reject(slot.replace('Gemini 4 Hydrogen', '2081'), 'GPT 6.2 Sol', /exclusive/);
  const ambiguous = original.replace('GPT 6.2 Astra', '7').replace('GPT 6.2 Sol', '7 Max');
  reject(ambiguous, '7 Max high', /ambiguous/);
  reject(ambiguous, '7 Max', /ambiguous/);
});

test('statistics malformed participants never interrupt subsequent rows', () => {
  const { event, file, run } = statsFixture();
  const valid = JSON.stringify(event());
  const nested = '{"value":'.repeat(3500) + '1' + '}'.repeat(3500);
  for (const field of ['builders', 'reviewers']) {
    const bad = JSON.stringify(event({ [field]: 'replace-list' })).replace('"replace-list"', '[' + nested + ',' + nested + ']');
    const input = [valid, bad, valid, ''].join('\n');
    fs.writeFileSync(file, input);
    const result = run();
    assert.equal(result.status, 0, result.stdout);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.total_runs, 2);
    assert.equal(parsed.malformed_rows, 1);
    assert.match(result.stderr, /warning: line 2 /);
    assert.equal(result.stderr.trim().split('\n').length, 1);
    assert.equal(fs.readFileSync(file, 'utf8'), input);
  }
});

test('statistics plain profiles match the filtered JSON breakdown', () => {
  const { event, write, home, runtime } = statsFixture();
  const summary = (...args) => runCli(process.execPath, home, [
    path.join(ROOT, 'scripts/rc-cli.mjs'), 'stats', '--runtime-dir', runtime, ...args,
  ]);
  const empty = summary();
  assert.equal(empty.status, 0);
  assert.doesNotMatch(empty.stdout, /by profile:/);
  write([event(), event(), event({ profile: 'rcstack-research', playbook: 'research-report' })]);
  for (const flags of [[], ['--profile', 'rcstack-research']]) {
    const human = summary(...flags);
    const json = summary(...flags, '--json');
    assert.equal(human.status, 0);
    assert.equal(json.status, 0);
    const counts = JSON.parse(json.stdout).by_profile;
    assert.equal(counts['rcstack-research'], 1);
    const line = human.stdout.split('\n').find(x => x.includes('by profile:'));
    assert.ok(line, human.stdout);
    for (const [profile, count] of Object.entries(counts)) assert.ok(line.includes(profile + '=' + count));
    if (flags.length) assert.doesNotMatch(line, /rcstack-engineering/);
    else assert.match(line, /rcstack-engineering=2/);
    assert.match(human.stdout, /by tier:/);
  }
});

test('reviewer lookup refuses profile aliases and partial names instead of offering self-review', () => {
  const { profile, run } = projectionFixture();
  const original = fs.readFileSync(profile, 'utf8');
  const models = Object.entries(parseYaml(original).models);
  assert.ok(models.some(([alias]) => alias === 'carbon') && models.length >= 8);
  const refused = (name, model, domain = 'engineering') => {
    const result = run('who-reviews', name, '--domain', domain);
    assert.equal(result.exit, 1, `${domain} ${name}: ${JSON.stringify(result.data)}`);
    assert.match(result.data.error, /full model name/);
    assert.ok(result.data.error.includes(`"${model}"`), result.data.error);
  };
  for (const [alias, { model }] of models) {
    for (const domain of ['engineering', 'study', 'research']) refused(alias, model, domain);
    refused(`${alias.toUpperCase()} high`, model);
    refused(model.replace(/[\d.]+ ?/g, '').trim(), model);
    // Control: the full name still resolves to another model, or is refused as exclusive.
    const full = run('who-reviews', model);
    if (alias === 'hydrogen') {
      assert.equal(full.exit, 1);
      assert.match(full.data.error, /exclusive capability/);
    } else {
      assert.equal(full.exit, 0, JSON.stringify(full.data));
      assert.equal(full.data.builder, model);
      for (const slot of ['active_primary', 'fallback']) assert.notEqual(full.data[slot], model);
    }
  }
  // Ordinary unlisted names keep the default fallback, with or without a version.
  for (const name of ['Unlisted 8', 'Unlisted']) {
    const unlisted = run('who-reviews', name);
    assert.equal(unlisted.exit, 0, JSON.stringify(unlisted.data));
    assert.equal(unlisted.data.active_primary, 'GPT 6.2 Sol');
  }
  // An alias need not resemble the model it names.
  fs.writeFileSync(profile, original.replace('\ninvariants:',
    '\n  lead:\n    driver_kind: "codex"\n    model: "GPT 6.2 Sol"\ninvariants:'));
  refused('lead', 'GPT 6.2 Sol');
});

test('reviewer lookup accepts only full catalog names and builders unrelated to the profile', async (t) => {
  const { home, profile } = projectionFixture();
  const original = fs.readFileSync(profile, 'utf8');
  const { main } = await import('../scripts/rc-cli.mjs');
  const captured = { log: [], error: [] };
  for (const stream of ['log', 'error']) t.mock.method(console, stream, (line) => captured[stream].push(line));
  const lookup = (name, ...extra) => {
    captured.log.length = 0;
    captured.error.length = 0;
    const exit = main(['who-reviews', name, '--home', home, '--rcstack-home', path.join(home, '.rcstack'), ...extra]);
    return { exit, out: captured.log.join('\n'), err: captured.error.join('\n') };
  };
  const refused = (name, reason) => {
    const plain = lookup(name);
    assert.equal(plain.exit, 1, `"${name}": ${plain.out}`);
    assert.equal(plain.out, '', 'no reviewer line');
    assert.match(plain.err, reason);
    const json = lookup(name, '--json');
    assert.equal(json.exit, 1);
    assert.deepEqual(Object.keys(JSON.parse(json.out)), ['status', 'error']);
  };
  const accepted = (name) => {
    const result = lookup(name, '--json');
    assert.equal(result.exit, 0, `"${name}": ${result.out}`);
    const data = JSON.parse(result.out);
    for (const slot of ['active_primary', 'primary', 'tier1_primary', 'fallback']) {
      if (data[slot]) assert.equal(contributorConflict(data[slot], name), false, `"${name}" is offered "${data[slot]}"`);
    }
    return data;
  };

  const related = [
    // Provider words before an alias or codename.
    'OpenAI Sol', 'Codex Sol', 'OpenAI Sol high', 'Google Hydrogen', 'Google Hydrogen high', 'Anthropic Opus',
    'Google Neon', 'Google Carbon', 'Codex Hydrogen 4', 'Sol GPT 6.2', 'sol62',
    // Partial names with some or all of the version, and bare codenames.
    'Hydrogen 4', '4 Hydrogen', 'Gemini 4', 'Neon 4', '4 Neon', 'Carbon 4', 'Opus 5', '5.5 Opus',
    'Gemini 4 Hydrogen preview', 'Sol', 'Hydrogen',
  ];
  const nameless = ['', '   ', '...', '-'.padStart(3), 'high', 'max', 'high 4', 'preview', 'thinking', '4', '6.2'];
  const versionless = original.replace(/^(    model: "[A-Za-z]+) [\d.]+ /gm, '$1 ')
    .replace(/^(    model: "Claude \w+) [\d.]+"/gm, '$1"');
  // The same versionless models under alias keys that do not repeat the codename.
  const rekeyed = Object.keys(parseYaml(original).models)
    .reduce((text, key, i) => text.replaceAll(`"${key}"`, `"slot_${i}"`).replaceAll(`  ${key}:`, `  slot_${i}:`), versionless);
  assert.match(rekeyed, /slot_1:\n    driver_kind: "codex"\n    model: "GPT Sol"/);
  for (const text of [original, versionless, rekeyed]) {
    fs.writeFileSync(profile, text);
    for (const name of related) refused(name, /full model name/);
    for (const name of nameless) refused(name, /model name/);
    const { models } = parseYaml(text);
    for (const { model } of Object.values(models)) {
      for (const name of [model, `${model} high`]) {
        if (/Hydrogen/.test(model)) refused(name, /exclusive capability/);
        else assert.equal(accepted(name).builder, model.includes('Carbon') ? name : model);
      }
    }
    for (const name of ['Unlisted 8', 'Unlisted', 'Llama 3.1 70B', 'Mistral Large', 'Solaris', 'Hydrogenic 4']) {
      const data = accepted(name);
      assert.equal(data.listed, false);
      assert.equal(data.active_primary, models[text === rekeyed ? 'slot_1' : 'sol'].model);
    }
  }

  // Whatever the spelling, an accepted name never conflicts with a printed reviewer, and nothing
  // that could be the exclusive model is accepted.
  fs.writeFileSync(profile, original);
  refused('gptsol', /full model name/);
  let passed = 0;
  for (const lead of ['', 'OpenAI', 'GPT', 'Gemini']) {
    for (const code of ['', 'Sol', 'Hydrogen', 'Other']) {
      for (const version of ['', '4', '6', '6.2', '7']) {
        for (const parts of [[lead, version, code], [lead, code, version], [version, code, lead]]) {
          for (const suffix of ['', 'preview']) {
            const name = [...parts, suffix].filter(Boolean).join(' ');
            if (lookup(name).exit !== 0) continue;
            passed += 1;
            accepted(name);
            assert.ok(code !== 'Hydrogen' || !['', '4'].includes(version), `"${name}" could be the exclusive model`);
            assert.ok(code !== 'Sol' || !['', '6', '6.2'].includes(version) || (lead === 'GPT' && suffix === ''), `"${name}" could be its own reviewer`);
          }
        }
      }
    }
  }
  assert.ok(passed > 0);
  // Another version of a bound model is a different, fully qualified name.
  for (const name of ['Sol 7', 'GPT 7 Sol', 'Claude Opus 6']) assert.equal(accepted(name).listed, false);
});

test('plain gate and stats lines show control characters escaped, so a value cannot forge a line', () => {
  const cli = path.join(ROOT, 'scripts/rc-cli.mjs');
  const forged = 'rcstack gate: PASS (receipt achieved A3 / required A1)';
  const control = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/;
  const plainAndJson = (home, args, script = cli) => [[], ['--json']].map((extra) =>
    runCli(process.execPath, home, [script, ...args, ...extra]));

  const f = gateFixture();
  const { receipt } = gateEvidence(f);
  const original = JSON.parse(fs.readFileSync(receipt, 'utf8'));
  const refused = (name, shown) => {
    const [plain, json] = plainAndJson(f.home, ['gate', '--repo', f.repo, '--receipt', receipt]);
    assert.equal(plain.status, 1, plain.stdout);
    assert.equal(plain.stdout.trimEnd().split('\n').length, 1, plain.stdout);
    assert.match(plain.stdout, /^rcstack gate: FAIL /);
    assert.ok(plain.stdout.includes(shown), plain.stdout);
    assert.doesNotMatch(plain.stdout, control);
    assert.equal(json.status, 1);
    const data = JSON.parse(json.stdout);
    assert.equal(json.stdout, `${JSON.stringify(data, null, 2)}\n`);
    assert.ok(data.reasons.some((reason) => reason.includes(name)), 'JSON keeps the exact value');
  };
  // A receipt reason that repeats an unknown field, then a listed path that was never touched.
  const field = `note\n${forged}\r\u001b[1A\u007f\u0085\u009b\u2028\u2029`;
  const escapedField = `note\\u000a${forged}\\u000d\\u001b[1A\\u007f\\u0085\\u009b\\u2028\\u2029`;
  fs.writeFileSync(receipt, JSON.stringify({ ...original, [field]: 1 }));
  refused(field, escapedField);
  fs.writeFileSync(receipt, JSON.stringify({ ...original, files_touched: ['note', `x\n${forged}`] }));
  refused(`x\n${forged}`, `x\\u000a${forged}`);
  // The same through an error, whose path is untrusted too.
  const notDirectory = path.join(f.home, `runtime\n${forged}`.replaceAll('/', '-'));
  fs.writeFileSync(notDirectory, '');
  const [error, errorJson] = plainAndJson(f.home, ['gate', '--repo', f.repo, '--runtime-dir', notDirectory]);
  assert.equal(error.status, 1);
  assert.equal(error.stdout, '');
  assert.equal(error.stderr.trimEnd().split('\n').length, 1, error.stderr);
  assert.match(error.stderr, /^rcstack: error: .*runtime\\u000arcstack gate: PASS/);
  assert.ok(JSON.parse(errorJson.stdout).error.includes(notDirectory));

  // The reader must not rely on the contract to refuse such a name, so loosen it in a copy.
  const { home, file, runtime, event, write } = statsFixture();
  const dist = path.join(home, 'dist');
  const schemaName = 'contracts/telemetry-event.schema.json';
  fs.mkdirSync(path.join(dist, 'contracts'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'scripts'), path.join(dist, 'scripts'), { recursive: true });
  const contract = JSON.parse(fs.readFileSync(path.join(ROOT, schemaName), 'utf8'));
  delete contract.$defs.model_name.pattern;
  fs.writeFileSync(path.join(dist, schemaName), JSON.stringify(contract));
  const fakeRow = '    - Rival 9: runs=99, accepted=99, dismissed=0';
  const reviewer = `Reader 2\u001b[1A\u001b[2K\n${fakeRow}`;
  const builder = `Writer 1\u001b[8m\n${forged}`;
  write([event({ builders: [builder], reviewers: [reviewer], audit_accepted: { [reviewer]: 3 }, audit_dismissed: {} })]);
  fs.appendFileSync(file, '\u001b[2K\r oops\n');
  const [text, json] = plainAndJson(home, ['stats', '--runtime-dir', runtime], path.join(dist, 'scripts/rc-cli.mjs'));
  assert.equal(text.status, 0, text.stderr);
  for (const output of [text.stdout, text.stderr]) assert.doesNotMatch(output, control);
  const lines = text.stdout.split('\n');
  assert.ok(!lines.includes(fakeRow) && !lines.some((line) => line.startsWith(forged)), text.stdout);
  assert.ok(lines.includes(`  builders:        "Writer 1\\u001b[8m\\u000a${forged}"=1`), text.stdout);
  assert.ok(lines.includes(`    - "Reader 2\\u001b[1A\\u001b[2K\\u000a${fakeRow}": runs=1, accepted=3, dismissed=0`), text.stdout);
  assert.match(text.stderr, /^rcstack stats: warning: line 2 is invalid JSON \(.*\\u001b.*\)\n$/);
  const data = JSON.parse(json.stdout);
  assert.equal(json.stdout, `${JSON.stringify(data, null, 2)}\n`);
  assert.deepEqual(data.builders, { [builder]: 1 });
  assert.deepEqual(data.reviewers, { [reviewer]: { runs: 1, accepted: 3, dismissed: 0 } });
});

test('statistics repository filter counts only the named repository in JSON and plain output', () => {
  const { event, write, home, runtime, run } = statsFixture();
  write([
    event({ repo: 'wanted', builders: ['Writer 1'], verify_attempts: 2 }),
    event({ repo: 'other', builders: ['Stranger 7'], reviewers: ['Judge 8'], verify_attempts: 5,
      audit_accepted: { 'Judge 8': 9 }, audit_dismissed: {} }),
    event({ repo: 'wanted', builders: ['Writer 1'], verify_attempts: 1 }),
    event({ repo: 'wanted-too', builders: ['Stranger 7'], verify_attempts: 5 }),
  ]);
  const json = (...args) => {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  assert.equal(json().total_runs, 4, 'control: no filter');
  const wanted = json('--repo', 'wanted');
  assert.equal(wanted.total_runs, 2);
  assert.equal(wanted.verify_attempts_total, 3);
  assert.deepEqual(wanted.builders, { 'Writer 1': 2 });
  assert.deepEqual(wanted.reviewers, { 'Reader 2': { runs: 2, accepted: 6, dismissed: 2 } });
  assert.equal(json('--repo', 'absent').total_runs, 0);
  const plain = runCli(process.execPath, home, [
    path.join(ROOT, 'scripts/rc-cli.mjs'), 'stats', '--runtime-dir', runtime, '--repo', 'wanted',
  ]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /^ {2}runs: +2 \(/m);
  assert.match(plain.stdout, /^ {2}verify attempts: total 3, avg 1\.5$/m);
  assert.match(plain.stdout, /^ {2}builders: +Writer 1=2$/m);
  assert.doesNotMatch(plain.stdout, /Stranger 7|Judge 8/);
});

test('plain output escapes backslashes, so literal text never looks like an escaped control character', () => {
  const { event, write, home, runtime, run } = statsFixture();
  const literal = 'Writer\\u000a 1\\';
  write([event({ builders: [literal] })]);
  const text = runCli(process.execPath, home, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'stats', '--runtime-dir', runtime]);
  assert.equal(text.status, 0, text.stderr);
  assert.ok(!text.stdout.includes('Writer\\u000a 1'), text.stdout);
  assert.ok(text.stdout.includes('  builders:        Writer\\\\u000a 1\\\\=1\n'), text.stdout);
  assert.deepEqual(JSON.parse(run().stdout).builders, { [literal]: 1 });

  const f = gateFixture();
  const { receipt } = gateEvidence(f);
  const original = JSON.parse(fs.readFileSync(receipt, 'utf8'));
  const gate = (field) => {
    fs.writeFileSync(receipt, JSON.stringify({ ...original, [field]: 1 }));
    return runCli(process.execPath, f.home, [path.join(ROOT, 'scripts/rc-cli.mjs'), 'gate', '--repo', f.repo, '--receipt', receipt]).stdout;
  };
  assert.ok(gate('k\nv').includes('"k\\u000av"'));
  assert.ok(gate('k\\u000av').includes('"k\\\\u000av"'));
});

test('plain gate and stats output escapes bidirectional controls', () => {
  const cli = path.join(ROOT, 'scripts/rc-cli.mjs');
  const controls = ['\u061c', '\u200e', '\u200f', '\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069'];
  const raw = `a${controls.join('b')}c\u009bd`;
  const shown = raw.replace(/[^a-d]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const bidi = /[\u009b\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

  // A state blocker, a receipt field, and a telemetry warning on stderr.
  const f = gateFixture();
  const { receipt } = gateEvidence(f);
  const original = JSON.parse(fs.readFileSync(receipt, 'utf8'));
  fs.writeFileSync(receipt, JSON.stringify({ ...original, [raw]: 1 }));
  const started = f.state('init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--goal', 'test');
  f.state('transition', '--to', 'BLOCKED', '--blocker', raw, '--expected-rev', String(started.rev));
  for (const args of [[], ['--receipt', receipt]]) {
    const plain = runCli(process.execPath, f.home, [cli, 'gate', '--repo', f.repo, ...args]);
    assert.equal(plain.status, 1);
    assert.ok(plain.stdout.includes(shown), plain.stdout + plain.stderr);
    assert.doesNotMatch(plain.stdout, bidi);
    assert.equal(plain.stdout.trimEnd().split('\n').length, 1);
    assert.ok(f.gate(args).data.reasons.some((reason) => reason.includes(raw)), 'JSON keeps the exact value');
  }
  const { event, write, run } = statsFixture();
  write([event({ audit_accepted: { [`Reader 2${raw}`]: 1 } }), event()]);
  const stats = run();
  assert.equal(JSON.parse(stats.stdout).malformed_rows, 1);
  assert.ok(stats.stderr.includes(shown), stats.stderr);
  assert.doesNotMatch(stats.stderr, bidi);
});

test('plain lines quote names that hold a delimiter, so one name cannot look like several entries', () => {
  const { event, write, home, runtime, run } = statsFixture();
  const cli = path.join(ROOT, 'scripts/rc-cli.mjs');
  const builders = ['Writer 1=41, Phantom 9', 'Pair, 3', 'Sum=4', 'Say "5"', 'Ordinary 6 (high)', 'acme/model-7:free'];
  const reviewer = 'Reader 2: runs=99, accepted=99, dismissed=0\\';
  write([event({ builders, reviewers: [reviewer], audit_accepted: {}, audit_dismissed: {} })]);
  const text = runCli(process.execPath, home, [cli, 'stats', '--runtime-dir', runtime]);
  assert.equal(text.status, 0, text.stderr);
  assert.ok(!text.stdout.includes('  Writer 1=41, Phantom 9=1'), text.stdout);
  assert.ok(text.stdout.includes('  builders:        "Writer 1=41, Phantom 9"=1, "Pair, 3"=1, "Sum=4"=1, "Say \\"5\\""=1, ' +
    'Ordinary 6 (high)=1, acme/model-7:free=1\n'), text.stdout);
  assert.ok(!text.stdout.includes('    - Reader 2: runs=99'), text.stdout);
  assert.ok(text.stdout.includes('    - "Reader 2: runs=99, accepted=99, dismissed=0\\\\": runs=1, accepted=0, dismissed=0\n'), text.stdout);
  const json = run();
  const data = JSON.parse(json.stdout);
  assert.equal(json.stdout, `${JSON.stringify(data, null, 2)}\n`);
  assert.deepEqual(Object.keys(data.builders), builders);
  assert.deepEqual(Object.keys(data.reviewers), [reviewer]);

  // The route joins names with other delimiters.
  const projection = projectionFixture();
  const builder = projection.run('route', 'feature-build').data.capabilities.primary_builder.primary;
  const forged = 'Maker 7 | fb: Phantom 9 -> primary: Phantom 8, fallback: Phantom 9';
  fs.writeFileSync(projection.profile, fs.readFileSync(projection.profile, 'utf8').replace(`"${builder}"`, `"${forged}"`));
  const route = projection.run('route', 'feature-build');
  assert.equal(route.exit, 0, JSON.stringify(route.data));
  assert.equal(route.data.capabilities.primary_builder.primary, forged);
  const lines = runCli(process.execPath, projection.home, [cli, 'route', 'feature-build']).stdout.split('\n');
  assert.ok(lines.some((line) => line.startsWith(`    - primary_builder: "${forged}"`)), lines.join('\n'));
  assert.ok(lines.some((line) => line.startsWith(`    - "${forged}" -> primary: `)), lines.join('\n'));
  assert.ok(!lines.some((line) => line.replaceAll(`"${forged}"`, '').includes('Phantom')), lines.join('\n'));
});
