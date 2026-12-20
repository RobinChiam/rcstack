// Hermetic unit tests for scripts/rc-cli.mjs (route, who-reviews, stats, gate).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { globToRegExp, parseYaml } from '../scripts/verify.mjs';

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
