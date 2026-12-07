// Hermetic unit tests for scripts/rc-cli.mjs (route, who-reviews, stats, gate).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { globToRegExp, parseYaml } from '../scripts/verify.mjs';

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
