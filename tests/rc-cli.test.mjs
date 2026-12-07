// Hermetic unit tests for scripts/rc-cli.mjs (route, who-reviews, stats, gate).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-rc-cli-'));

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

function gitEnv() {
  return {
    ...process.env,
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
  });
});
