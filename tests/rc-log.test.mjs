// Hermetic tests for scripts/rc-log.mjs. Every telemetry file lives under os.tmpdir().
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { appendLine, semanticErrors, validateEvent, DEFAULT_SCHEMA } from '../scripts/rc-log.mjs';
import { TELEMETRY_REQUIRED_FIELDS, validateSchema } from '../scripts/verify.mjs';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/rc-log.mjs');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-log-'));
const FAKE_HOME = path.join(SANDBOX, 'home');
fs.mkdirSync(FAKE_HOME);
const ENV = { ...process.env, HOME: FAKE_HOME };
const SCHEMA = JSON.parse(fs.readFileSync(DEFAULT_SCHEMA, 'utf8'));

after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

function event(overrides = {}) {
  return {
    schema_version: 1,
    ts: '2026-11-23T14:05:09Z',
    repo: 'widgets',
    branch: 'feature/export',
    profile: 'rcstack-engineering',
    playbook: 'feature-build',
    risk_tier: 2,
    required_assurance: 'A2',
    achieved_assurance: 'A2',
    builders: ['Builder One'],
    reviewers: ['Reviewer One'],
    degraded_single_harness: false,
    verify_attempts: 2,
    audit_accepted: { 'Reviewer One': 3 },
    audit_dismissed: { 'Reviewer One': 1 },
    overridden: false,
    escalated_from_tier: null,
    ...overrides,
  };
}

let counter = 0;
function tmpFile() {
  counter += 1;
  return path.join(SANDBOX, `case-${counter}`, 'telemetry.jsonl');
}

function cli(args, input) {
  const res = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: ENV, input });
  let json = null;
  try {
    json = JSON.parse(res.stdout);
  } catch {
    // --help prints plain text
  }
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json };
}

const errorsOf = (overrides) => validateEvent(event(overrides), SCHEMA).join('\n');

describe('append', () => {
  test('validates and appends one compact JSONL row', () => {
    const file = tmpFile();
    const res = cli(['--file', file, '--json', JSON.stringify(event())]);
    assert.equal(res.status, 0, res.stdout + res.stderr);
    assert.equal(res.json.status, 'APPENDED');
    assert.equal(res.json.file, file);
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text.endsWith('\n'), true);
    assert.equal(text.split('\n').length, 2, 'exactly one line');
    assert.equal(text.includes(': '), false, 'compact JSON');
    assert.deepEqual(JSON.parse(text), event());
    assert.deepEqual(Object.keys(JSON.parse(text)), [...TELEMETRY_REQUIRED_FIELDS], 'canonical key order');
    assert.equal(res.json.bytes, Buffer.byteLength(text));
  });

  test('appends rows in order, reading the payload from stdin and reordering keys', () => {
    const file = tmpFile();
    const shuffled = Object.fromEntries(Object.entries(event({ verify_attempts: 1 })).reverse());
    assert.equal(cli(['--file', file], JSON.stringify(shuffled)).status, 0);
    assert.equal(cli([`--file=${file}`, `--json=${JSON.stringify(event({ verify_attempts: 5 }))}`]).status, 0);
    const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(rows.map((r) => r.verify_attempts), [1, 5]);
    assert.deepEqual(Object.keys(rows[0]), [...TELEMETRY_REQUIRED_FIELDS]);
  });

  test('writes to <runtime-dir>/telemetry.jsonl, and by default under HOME/.rcstack/runtime', () => {
    const runtime = path.join(SANDBOX, 'runtime-a');
    assert.equal(cli(['--runtime-dir', runtime, '--json', JSON.stringify(event())]).status, 0);
    assert.equal(fs.readFileSync(path.join(runtime, 'telemetry.jsonl'), 'utf8').trim().split('\n').length, 1);

    const home = path.join(SANDBOX, 'home-b');
    fs.mkdirSync(home);
    const res = spawnSync(process.execPath, [SCRIPT, '--json', JSON.stringify(event())], { encoding: 'utf8', env: { ...ENV, HOME: home } });
    assert.equal(res.status, 0, res.stdout);
    assert.ok(fs.existsSync(path.join(home, '.rcstack', 'runtime', 'telemetry.jsonl')));
  });

  test('--dry-run validates and prints the row without writing', () => {
    const file = tmpFile();
    const res = cli(['--file', file, '--dry-run', '--json', JSON.stringify(event())]);
    assert.equal(res.status, 0);
    assert.equal(res.json.status, 'DRY_RUN');
    assert.deepEqual(JSON.parse(res.json.line), event());
    assert.equal(fs.existsSync(path.dirname(file)), false, 'not even the directory is created');
    assert.equal(cli(['--file', file, '--dry-run', '--json', JSON.stringify(event({ risk_tier: 7 }))]).status, 1);
    assert.deepEqual(fs.readdirSync(FAKE_HOME), [], 'nothing was written under HOME');
  });

  test('repairs a missing trailing newline instead of corrupting the previous row', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"truncated":true}');
    appendLine(file, '{"next":1}');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"truncated":true}\n{"next":1}\n');
  });

  test('refuses to append through a symlink', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const elsewhere = path.join(path.dirname(file), 'elsewhere.txt');
    fs.writeFileSync(elsewhere, 'do not touch\n');
    fs.symlinkSync(elsewhere, file);
    const res = cli(['--file', file, '--json', JSON.stringify(event())]);
    assert.equal(res.status, 1);
    assert.match(res.json.errors[0], /cannot append/);
    assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'do not touch\n');
  });
});

describe('schema rejection', () => {
  test('rejects project planning telemetry without creating a log', () => {
    const file = tmpFile();
    const planning = event({
      playbook: 'project-planning',
      risk_tier: 0,
      required_assurance: 'A0',
      achieved_assurance: 'A0',
      reviewers: [],
      audit_accepted: {},
      audit_dismissed: {},
      verify_attempts: 0,
    });
    const result = cli(['--file', file, '--json', JSON.stringify(planning)]);
    assert.equal(result.status, 1);
    assert.equal(result.json.status, 'REJECTED');
    assert.match(result.json.errors.join('\n'), /\$\.playbook: must be one of/);
    assert.equal(fs.existsSync(file), false);
  });

  test('rejects a row missing any required field', () => {
    for (const field of TELEMETRY_REQUIRED_FIELDS) {
      const payload = event();
      delete payload[field];
      assert.match(validateEvent(payload, SCHEMA).join('\n'), new RegExp(`missing required property "${field}"`));
    }
  });

  const malformed = {
    'a wrong schema_version': [{ schema_version: 2 }, /schema_version: must equal 1/],
    'a non-UTC timestamp': [{ ts: '2026-11-23T14:05:09+08:00' }, /\$\.ts: must match/],
    'a date-only timestamp': [{ ts: '2026-11-23' }, /\$\.ts: must match/],
    'an impossible date': [{ ts: '2026-13-45T25:61:00Z' }, /is not a real date-time/],
    'a calendar date that does not exist': [{ ts: '2026-02-31T00:00:00Z' }, /is not a real date-time/],
    'February 29 in a common year': [{ ts: '2026-02-29T12:00:00Z' }, /is not a real date-time/],
    'a filesystem path as repo': [{ repo: '/home/someone/widgets' }, /\$\.repo: must match/],
    'an unknown profile': [{ profile: 'rcstack-cooking' }, /\$\.profile: must be one of/],
    'an unknown playbook': [{ playbook: 'yolo-deploy' }, /\$\.playbook: must be one of/],
    'a tier out of range': [{ risk_tier: 4 }, /\$\.risk_tier: must be <= 3/],
    'a non-integer tier': [{ risk_tier: '2' }, /expected integer, got string/],
    'an unknown assurance level': [{ achieved_assurance: 'A4' }, /\$\.achieved_assurance: must be one of/],
    'no builders': [{ builders: [] }, /\$\.builders: must have at least 1 item/],
    'duplicate builders': [{ builders: ['Builder One', 'Builder One'] }, /items must be unique/],
    'negative verify attempts': [{ verify_attempts: -1 }, /must be >= 0/],
    'a non-integer audit count': [{ audit_accepted: { 'Reviewer One': 'many' } }, /audit_accepted\.Reviewer One: expected integer/],
    'a non-boolean flag': [{ overridden: 'no' }, /\$\.overridden: expected boolean/],
    'a bad escalation value': [{ escalated_from_tier: 5 }, /escalated_from_tier: must be <= 3/],
    'an extra property': [{ prompt: 'secret text' }, /\$\.prompt: unknown property/],
  };
  for (const [label, [overrides, pattern]] of Object.entries(malformed)) {
    test(`rejects ${label}`, () => assert.match(errorsOf(overrides), pattern));
  }

  test('rejects non-object and non-JSON payloads through the CLI, writing nothing', () => {
    const file = tmpFile();
    for (const payload of ['[]', '"text"', 'null', '{not json']) {
      const res = cli(['--file', file, '--json', payload]);
      assert.equal(res.status, 1, payload);
      assert.equal(res.json.status, 'REJECTED');
    }
    const res = cli(['--file', file, '--json', JSON.stringify(event({ risk_tier: 9, repo: 'a/b' }))]);
    assert.equal(res.status, 1);
    assert.equal(res.json.errors.length, 2, 'every schema error is reported');
    assert.equal(fs.existsSync(file), false);
  });
});

describe('reviewer != builder', () => {
  test('rejects a sole builder listed as its own reviewer', () => {
    assert.match(errorsOf({ builders: ['Solo'], reviewers: ['Solo'], audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }), /self-review: "Solo" is the sole builder and is also listed as a reviewer/);
    assert.match(errorsOf({ builders: ['Solo'], reviewers: ['Solo', 'Other'], audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }), /self-review/);
    const file = tmpFile();
    const res = cli(['--file', file, '--json', JSON.stringify(event({ builders: ['Solo'], reviewers: ['Solo'], audit_accepted: {}, audit_dismissed: {} }))]);
    assert.equal(res.status, 1);
    assert.match(res.json.errors.join('\n'), /self-review/);
    assert.equal(fs.existsSync(file), false);
  });

  test('accepts honest degraded A0/A1 rows with empty reviewers and audit counts, and rejects reviewers, counts, or A2/A3', () => {
    const honestDegraded = { builders: ['Solo'], reviewers: [], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {} };
    assert.equal(errorsOf({ ...honestDegraded, achieved_assurance: 'A0' }), '');
    assert.equal(errorsOf({ ...honestDegraded, achieved_assurance: 'A1' }), '');
    assert.deepEqual(validateSchema(event({ ...honestDegraded, achieved_assurance: 'A0' }), SCHEMA), []);
    assert.deepEqual(validateSchema(event({ ...honestDegraded, achieved_assurance: 'A1' }), SCHEMA), []);

    // Reviewer identities on degraded runs are always rejected (self-review or any reviewer).
    assert.match(errorsOf({ ...honestDegraded, reviewers: ['Solo'], achieved_assurance: 'A1' }), /degraded_single_harness run must have empty reviewers/);
    assert.match(errorsOf({ ...honestDegraded, reviewers: ['Solo', 'Other'], achieved_assurance: 'A1' }), /degraded_single_harness run must have empty reviewers/);
    assert.match(errorsOf({ ...honestDegraded, reviewers: ['Other'], achieved_assurance: 'A0' }), /degraded_single_harness run must have empty reviewers/);
    assert.notEqual(validateSchema(event({ ...honestDegraded, reviewers: ['Solo'], achieved_assurance: 'A1' }), SCHEMA).length, 0);

    // Non-empty audit counts on degraded runs are always rejected.
    assert.match(errorsOf({ ...honestDegraded, audit_accepted: { Other: 1 }, achieved_assurance: 'A1' }), /degraded_single_harness run must have empty audit_accepted/);
    assert.match(errorsOf({ ...honestDegraded, audit_dismissed: { Other: 0 }, achieved_assurance: 'A1' }), /degraded_single_harness run must have empty audit_dismissed/);
    assert.notEqual(validateSchema(event({ ...honestDegraded, audit_accepted: { Other: 1 }, achieved_assurance: 'A1' }), SCHEMA).length, 0);

    // A2 and A3 are impossible on degraded runs.
    assert.match(errorsOf({ ...honestDegraded, achieved_assurance: 'A2' }), /achieved_assurance A2 is impossible for a degraded_single_harness run/);
    assert.match(errorsOf({ ...honestDegraded, achieved_assurance: 'A3' }), /achieved_assurance A3 is impossible for a degraded_single_harness run/);
    assert.notEqual(validateSchema(event({ ...honestDegraded, achieved_assurance: 'A2' }), SCHEMA).length, 0);
  });

  test('CLI rejects invalid degraded rows without altering existing log bytes, and appends valid rows intact', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Pre-existing historical degraded row (with legacy reviewer attribution) stays untouched.
    const historicalLine = JSON.stringify(event({ builders: ['Solo'], reviewers: ['Solo'], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }));
    fs.writeFileSync(file, `${historicalLine}\n`);
    const beforeBytes = fs.readFileSync(file);

    const invalidCases = [
      event({ builders: ['Solo'], reviewers: ['Solo'], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }),
      event({ builders: ['Solo'], reviewers: [], degraded_single_harness: true, audit_accepted: { Other: 1 }, audit_dismissed: {}, achieved_assurance: 'A1' }),
      event({ builders: ['Solo'], reviewers: [], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: { Other: 2 }, achieved_assurance: 'A0' }),
      event({ builders: ['Solo'], reviewers: [], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A2' }),
    ];
    for (const bad of invalidCases) {
      const res = cli(['--file', file, '--json', JSON.stringify(bad)]);
      assert.equal(res.status, 1);
      assert.equal(res.json.status, 'REJECTED');
      assert.deepEqual(fs.readFileSync(file), beforeBytes, 'rejected degraded row preserves log bytes');
    }

    const honest = event({ builders: ['Solo'], reviewers: [], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' });
    const appended = cli(['--file', file, '--json', JSON.stringify(honest)]);
    assert.equal(appended.status, 0, appended.stdout + appended.stderr);
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    assert.equal(lines.length, 2);
    assert.equal(lines[0], historicalLine, 'earlier historical row stays intact');
    assert.deepEqual(JSON.parse(lines[1]), honest);
  });

  test('sees through a different spelling of the same model', () => {
    const base = { audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A2' };
    assert.match(errorsOf({ ...base, builders: ['Gemini 4 Neon'], reviewers: ['gemini-4-neon'] }), /self-review: "Gemini 4 Neon" is the sole builder/);
    assert.match(errorsOf({ ...base, builders: ['claude_opus_5_5'], reviewers: ['Claude Opus 5.5'] }), /self-review/);
    assert.match(errorsOf({ ...base, builders: ['Grok 4.7'], reviewers: ['Cursor Grok 4.7'] }), /self-review/);
    assert.match(errorsOf({ ...base, builders: ['Alpha One', 'alpha-one'], reviewers: ['Beta'] }), /builders lists the same model twice under different spellings/);
    assert.equal(errorsOf({ ...base, builders: ['Gemini 4 Neon'], reviewers: ['claude-opus-5-5'], audit_accepted: { 'Claude Opus 5.5': 2 } }), '');
    // A catalog id with the version in front of the model name is still the same model.
    for (const [builder, reviewer] of [['Claude Opus 5.5', 'claude-5-5-opus'], ['Gemini 4 Neon', 'gemini-neon-4'], ['GPT 6.2 Astra', 'gpt-astra-6.2']]) {
      assert.match(errorsOf({ ...base, achieved_assurance: 'A3', builders: [builder], reviewers: [reviewer] }), /self-review/, `${builder} / ${reviewer}`);
    }
  });

  test('does not mistake a different model for the builder because one name ends with the other', () => {
    const base = { audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A3' };
    for (const [builder, reviewer] of [['Llama 3', 'CodeLlama 3'], ['Gemma 3', 'CodeGemma 3'], ['2.5 Pro', '12.5 Pro'], ['Solo', 'NotSolo'], ['GPT 4', 'MiniGPT 4']]) {
      assert.equal(errorsOf({ ...base, builders: [builder], reviewers: [reviewer] }), '', `${builder} / ${reviewer}`);
    }
  });

  test('allows valid multi-slice cross-pairing and rejects a builder with no other reviewer', () => {
    const crossed = { builders: ['Alpha', 'Beta'], reviewers: ['Beta', 'Alpha'], audit_accepted: { Alpha: 1, Beta: 2 }, audit_dismissed: {} };
    assert.equal(errorsOf(crossed), '');
    assert.match(errorsOf({ builders: ['Alpha', 'Beta'], reviewers: ['Alpha'], audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }), /self-review: no reviewer other than itself for builder\(s\) "Alpha"/);
  });

  test('A2 and A3 require a reviewer; lower levels may have none', () => {
    const unreviewed = { reviewers: [], audit_accepted: {}, audit_dismissed: {} };
    assert.match(errorsOf({ ...unreviewed, achieved_assurance: 'A2' }), /requires an independent audit/);
    assert.equal(errorsOf({ ...unreviewed, achieved_assurance: 'A1' }), '');
    assert.equal(errorsOf({ ...unreviewed, achieved_assurance: 'A0', required_assurance: 'A0', risk_tier: 0 }), '');
  });
});

describe('other cross-field rules', () => {
  test('an assurance gap is a valid row: it is logged, not hidden', () => {
    assert.equal(errorsOf({ achieved_assurance: 'A1', required_assurance: 'A3', risk_tier: 3, overridden: true }), '');
  });
  test('escalation must go upward', () => {
    assert.equal(errorsOf({ risk_tier: 3, required_assurance: 'A3', escalated_from_tier: 2 }), '');
    assert.match(errorsOf({ risk_tier: 2, escalated_from_tier: 2 }), /escalated_from_tier 2 must be below risk_tier 2/);
  });
  test('a playbook must belong to its profile', () => {
    assert.match(errorsOf({ profile: 'rcstack-study' }), /playbook "feature-build" belongs to rcstack-engineering, not rcstack-study/);
    assert.equal(errorsOf({ profile: 'rcstack-study', playbook: 'topic-deep-dive' }), '');
    assert.equal(errorsOf({ profile: 'rcstack-research', playbook: 'behavior-to-spec' }), '');
    assert.match(errorsOf({ profile: 'rcstack-engineering', playbook: 'behavior-to-spec' }), /belongs to rcstack-research/);
    assert.equal(errorsOf({ profile: 'rcstack-engineering', playbook: 'tradeoff-review' }), '');
    assert.match(errorsOf({ profile: 'rcstack-research', playbook: 'tradeoff-review' }), /belongs to rcstack-engineering/);
    assert.equal(errorsOf({ profile: 'rcstack-engineering', playbook: 'artifact-build' }), '');
    assert.match(errorsOf({ profile: 'rcstack-research', playbook: 'artifact-build' }), /belongs to rcstack-engineering/);
    assert.equal(errorsOf({ profile: 'rcstack-research', playbook: 'acquire-taste' }), '');
    assert.match(errorsOf({ profile: 'rcstack-engineering', playbook: 'acquire-taste' }), /belongs to rcstack-research/);
    assert.equal(
      errorsOf({
        profile: 'rcstack-research',
        playbook: 'consensus',
        builders: ['Gemini 4 Neon', 'GPT 6.2 Astra', 'Claude Fable 5.2'],
        reviewers: ['Claude Opus 5.5'],
        audit_accepted: { 'Claude Opus 5.5': 1 },
        audit_dismissed: {},
      }),
      '',
    );
    assert.match(
      errorsOf({
        profile: 'rcstack-engineering',
        playbook: 'consensus',
        builders: ['Gemini 4 Neon', 'GPT 6.2 Astra', 'Claude Fable 5.2'],
        reviewers: ['Claude Opus 5.5'],
        audit_accepted: { 'Claude Opus 5.5': 1 },
        audit_dismissed: {},
      }),
      /belongs to rcstack-research/,
    );
    assert.match(errorsOf({ profile: 'rcstack-research', playbook: 'council' }), /must be one of/);
    assert.match(
      errorsOf({ profile: 'rcstack-engineering', playbook: 'tradeoff-review', builders: ['Claude Fable 5.2'], reviewers: ['Claude Fable 5.2'], audit_accepted: {}, audit_dismissed: {} }),
      /self-review/,
    );
  });
  test('audit counts may only name listed reviewers', () => {
    assert.match(errorsOf({ audit_dismissed: { Stranger: 2 } }), /audit_dismissed counts findings for "Stranger", which is not listed in reviewers/);
  });
  test('semanticErrors is exported for a schema-valid event', () => {
    assert.deepEqual(semanticErrors(event()), []);
  });
  test('accepts real timestamps, including a leap day and fractional seconds', () => {
    for (const ts of ['2028-02-29T23:59:59Z', '2026-11-23T14:05:09.123Z', '2026-12-31T00:00:00Z']) assert.equal(errorsOf({ ts }), '', ts);
  });
});

describe('CLI', () => {
  test('prints usage, and rejects unknown flags and an unusable schema', () => {
    const help = cli(['--help']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage: node scripts\/rc-log\.mjs/);
    assert.equal(cli(['--bogus']).status, 1);
    const valued = cli(['--dry-run=false', '--file', tmpFile(), '--json', JSON.stringify(event())]);
    assert.equal(valued.status, 1);
    assert.match(valued.json.errors[0], /--dry-run takes no value/);
    const badSchema = path.join(SANDBOX, 'bad-schema.json');
    fs.writeFileSync(badSchema, JSON.stringify({ type: 'object', required: [], format: 'x' }));
    const res = cli(['--schema', badSchema, '--file', tmpFile(), '--json', JSON.stringify(event())]);
    assert.equal(res.status, 1);
    assert.match(res.json.errors[0], /unsupported JSON Schema keyword "format"/);
    assert.equal(cli(['--schema', path.join(SANDBOX, 'missing.json'), '--json', '{}']).status, 1);
  });
});

describe('v0.3.5 walkthrough telemetry fixtures (behavior-to-spec, tradeoff-review)', () => {
  test('appends behavior-to-spec and single-auditor tradeoff-review rows through CLI, and enforces degraded/missing-perspective caps', () => {
    const file = tmpFile();

    // Walkthrough 2: behavior-to-spec under rcstack-research with simulated audit counts and distinct reviewer.
    const b2sRow = event({
      repo: 'sync-client',
      branch: 'main',
      profile: 'rcstack-research',
      playbook: 'behavior-to-spec',
      risk_tier: 2,
      required_assurance: 'A2',
      achieved_assurance: 'A2',
      builders: ['Claude Fable 5.2'],
      reviewers: ['Gemini 4 Neon'],
      verify_attempts: 2,
      audit_accepted: { 'Gemini 4 Neon': 1 },
      audit_dismissed: {},
    });
    const b2sRes = cli(['--file', file, '--json', JSON.stringify(b2sRow)]);
    assert.equal(b2sRes.status, 0, b2sRes.stdout + b2sRes.stderr);
    assert.equal(b2sRes.json.status, 'APPENDED');

    // Walkthrough 3: tradeoff-review records report builder and sole formal adversarial auditor (mediation adds no auditor).
    const toRow = event({
      repo: 'cache-tradeoff',
      branch: 'main',
      profile: 'rcstack-engineering',
      playbook: 'tradeoff-review',
      risk_tier: 2,
      required_assurance: 'A2',
      achieved_assurance: 'A2',
      builders: ['Claude Fable 5.2'],
      reviewers: ['Gemini 4 Neon'],
      verify_attempts: 2,
      audit_accepted: { 'Gemini 4 Neon': 1 },
      audit_dismissed: {},
    });
    const toRes = cli(['--file', file, '--json', JSON.stringify(toRow)]);
    assert.equal(toRes.status, 0, toRes.stdout + toRes.stderr);
    assert.equal(toRes.json.status, 'APPENDED');

    // Missing adversarial perspective / degraded single-harness run: honest A1 gap with empty reviewers is accepted.
    const degradedToRow = event({
      repo: 'cache-tradeoff',
      branch: 'degraded-check',
      profile: 'rcstack-engineering',
      playbook: 'tradeoff-review',
      risk_tier: 2,
      required_assurance: 'A2',
      achieved_assurance: 'A1',
      builders: ['Claude Fable 5.2'],
      reviewers: [],
      degraded_single_harness: true,
      verify_attempts: 1,
      audit_accepted: {},
      audit_dismissed: {},
      overridden: true,
    });
    const degradedRes = cli(['--file', file, '--json', JSON.stringify(degradedToRow)]);
    assert.equal(degradedRes.status, 0, degradedRes.stdout + degradedRes.stderr);
    assert.equal(degradedRes.json.status, 'APPENDED');

    // Rejects invalid degraded A2 claim, self-review, and cross-profile misuse without modifying existing log bytes.
    const beforeBytes = fs.readFileSync(file);
    for (const badRow of [
      { ...degradedToRow, achieved_assurance: 'A2' },
      { ...toRow, reviewers: ['Claude Fable 5.2'], audit_accepted: { 'Claude Fable 5.2': 1 } },
      { ...b2sRow, profile: 'rcstack-engineering' },
      { ...toRow, audit_accepted: { 'Gemini 4 Neon': 1, Mediator: 1 } },
    ]) {
      const rej = cli(['--file', file, '--json', JSON.stringify(badRow)]);
      assert.equal(rej.status, 1);
      assert.equal(rej.json.status, 'REJECTED');
    }
    assert.deepEqual(fs.readFileSync(file), beforeBytes, 'rejected rows must not alter telemetry log');

    const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((r) => r.playbook), ['behavior-to-spec', 'tradeoff-review', 'tradeoff-review']);
    assert.deepEqual(rows[1].reviewers, ['Gemini 4 Neon']);
    assert.deepEqual(rows[2].reviewers, []);
  });
});

describe('v0.3.6 telemetry fixtures and consensus semantic guards (DEC-035, AC8)', () => {
  const consensusEvent = (overrides = {}) =>
    event({
      repo: 'consensus-fixture',
      branch: 'main',
      profile: 'rcstack-research',
      playbook: 'consensus',
      risk_tier: 2,
      required_assurance: 'A2',
      achieved_assurance: 'A2',
      builders: ['Gemini 4 Neon', 'GPT 6.2 Astra', 'Claude Fable 5.2'],
      reviewers: ['Claude Opus 5.5'],
      degraded_single_harness: false,
      verify_attempts: 1,
      audit_accepted: { 'Claude Opus 5.5': 1 },
      audit_dismissed: {},
      ...overrides,
    });

  test('validates audited consensus rows (3+ distinct contributors, 1 non-overlapping auditor) and degraded consensus caps', () => {
    assert.equal(errorsOf(consensusEvent()), '');
    // Four contributors + one distinct sole formal auditor is valid.
    assert.equal(
      errorsOf(
        consensusEvent({
          builders: ['Gemini 4 Neon', 'GPT 6.2 Astra', 'Claude Fable 5.2', 'Claude Sonnet 5.5'],
          reviewers: ['Claude Opus 5.5'],
        }),
      ),
      '',
    );
    // Degraded consensus run: 3 distinct contributors completed deliberation, no eligible 4th auditor reachable -> A1 cap, reviewers [].
    assert.equal(
      errorsOf(
        consensusEvent({
          achieved_assurance: 'A1',
          reviewers: [],
          degraded_single_harness: true,
          audit_accepted: {},
          audit_dismissed: {},
          overridden: true,
        }),
      ),
      '',
    );
  });

  test('rejects below-minimum contributors, alias collisions, multiple/zero non-degraded auditors, and any builder/reviewer overlap for consensus', () => {
    // 1 contributor (audited or degraded) -> rejected.
    assert.match(
      errorsOf(consensusEvent({ builders: ['Claude Fable 5.2'] })),
      /consensus requires at least 3 identity-distinct contributors in builders \(got 1\)/,
    );
    // 2 contributors (audited) -> rejected.
    assert.match(
      errorsOf(consensusEvent({ builders: ['Claude Fable 5.2', 'GPT 6.2 Astra'] })),
      /consensus requires at least 3 identity-distinct contributors in builders \(got 2\)/,
    );
    // 2 contributors (degraded) -> rejected: below-minimum attempt is incomplete and must not be logged as completed consensus.
    assert.match(
      errorsOf(
        consensusEvent({
          builders: ['Claude Fable 5.2', 'GPT 6.2 Astra'],
          reviewers: [],
          degraded_single_harness: true,
          achieved_assurance: 'A1',
          audit_accepted: {},
          audit_dismissed: {},
          overridden: true,
        }),
      ),
      /consensus requires at least 3 identity-distinct contributors in builders \(got 2\)/,
    );
    // 3 strings with alias collision -> rejected as duplicate spelling and < 3 distinct contributors.
    const aliasErr = errorsOf(consensusEvent({ builders: ['Claude Fable 5.2', 'claude-fable-5-2', 'GPT 6.2 Astra'] }));
    assert.match(aliasErr, /different spellings/);
    assert.match(aliasErr, /consensus requires at least 3 identity-distinct contributors in builders \(got 2\)/);

    // Non-degraded run with 2 formal reviewers -> rejected.
    assert.match(
      errorsOf(consensusEvent({ reviewers: ['Claude Opus 5.5', 'GPT 6.2 Sol'] })),
      /consensus requires exactly 1 formal reviewer on a non-degraded audited run \(got 2\)/,
    );
    // Non-degraded run with 0 formal reviewers (even at A1) -> rejected.
    assert.match(
      errorsOf(consensusEvent({ reviewers: [], achieved_assurance: 'A1', audit_accepted: {}, audit_dismissed: {}, overridden: true })),
      /consensus requires exactly 1 formal reviewer on a non-degraded audited run \(got 0\)/,
    );
    // Contributor serving as sole auditor (exact match and catalog-id alias) -> rejected.
    assert.match(
      errorsOf(consensusEvent({ reviewers: ['GPT 6.2 Astra'], audit_accepted: { 'GPT 6.2 Astra': 1 } })),
      /consensus forbids contributor\/reviewer overlap/,
    );
    assert.match(
      errorsOf(consensusEvent({ reviewers: ['claude-fable-5-2'], audit_accepted: { 'claude-fable-5-2': 1 } })),
      /consensus forbids contributor\/reviewer overlap/,
    );
    // Contributor listed alongside another auditor (would pass general cross-review on other playbooks) -> rejected for consensus.
    const crossErr = errorsOf(consensusEvent({ reviewers: ['GPT 6.2 Astra', 'Claude Opus 5.5'] }));
    assert.match(crossErr, /consensus requires exactly 1 formal reviewer/);
    assert.match(crossErr, /consensus forbids contributor\/reviewer overlap/);

    // Invalid degraded consensus rows (claiming A2, listing reviewers, or listing audit counts) -> rejected.
    assert.match(
      errorsOf(consensusEvent({ degraded_single_harness: true, reviewers: [], audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A2' })),
      /impossible for a degraded_single_harness run/,
    );
    assert.match(
      errorsOf(consensusEvent({ degraded_single_harness: true, achieved_assurance: 'A1', reviewers: ['Claude Opus 5.5'], audit_accepted: {} })),
      /must have empty reviewers/,
    );
    assert.match(
      errorsOf(consensusEvent({ degraded_single_harness: true, achieved_assurance: 'A1', reviewers: [], audit_accepted: { 'Claude Opus 5.5': 1 } })),
      /must have empty audit_accepted/,
    );
  });

  test('effort suffixes cannot inflate a consensus panel or disguise its own auditor (DEC-037)', () => {
    for (const effort of ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultrathink']) {
      const alias = `gemini-4-neon-${effort}`;
      const duplicates = errorsOf(consensusEvent({ builders: ['Gemini 4 Neon', alias, 'GPT 6.2 Astra'] }));
      assert.match(duplicates, /different spellings/);
      assert.match(duplicates, /at least 3 identity-distinct contributors in builders \(got 2\)/);
      assert.match(errorsOf(consensusEvent({ reviewers: [alias], audit_accepted: { [alias]: 1 } })), /forbids contributor\/reviewer overlap/);
      assert.match(errorsOf(consensusEvent({ builders: ['Gemini 4 Neon', alias, 'GPT 6.2 Astra'], reviewers: [], degraded_single_harness: true, achieved_assurance: 'A1', audit_accepted: {}, audit_dismissed: {} })), /at least 3 identity-distinct contributors/);
    }
    for (const alias of ['Gemini_4_Neon_HIGH', 'Gemini 4 Neon (xhigh)', 'gemini-4-neon-high-high']) {
      assert.match(errorsOf(consensusEvent({ reviewers: [alias], audit_accepted: { [alias]: 1 } })), /forbids contributor\/reviewer overlap/);
    }
    // A duplicate alias cannot hide in a larger panel that otherwise meets the numeric floor.
    assert.match(errorsOf(consensusEvent({ builders: ['Gemini 4 Neon', 'gemini-4-neon-high', 'GPT 6.2 Astra', 'Claude Fable 5.2'] })), /different spellings/);
  });

  test('consensus effort matching preserves version order and consistent audit ownership', () => {
    assert.equal(errorsOf(consensusEvent({
      builders: ['Gemini 4 Neon HIGH', 'GPT 6.2 Astra (medium)', 'claude-fable-5-2-xhigh'],
      reviewers: ['claude-opus-5-5-high'],
      audit_accepted: { 'Claude Opus 5.5': 1 },
    })), '');
    assert.equal(errorsOf(consensusEvent({
      builders: ['Model 5.2 Alpha high', 'Model 2.5 Alpha high', 'Gemini 4 Neon high'],
    })), '', 'different version-token order must remain distinct');
    assert.equal(errorsOf(consensusEvent({
      builders: ['Model 5.2 Alpha high', 'Model 5.2 Alphahigh', 'Gemini 4 Neon high'],
    })), '', 'effort words inside a model-name token must not be stripped');
    assert.match(errorsOf(consensusEvent({
      reviewers: ['claude-opus-5-5-high'], audit_accepted: { 'Claude Fable 5.2 high': 1 },
    })), /not listed in reviewers/);
  });

  test('appends artifact-build, acquire-taste, and consensus rows through CLI without breaking other-playbook behavior or altering log bytes on rejection', () => {
    const file = tmpFile();
    const artifactRow = event({
      repo: 'retry-explainer',
      branch: 'main',
      profile: 'rcstack-engineering',
      playbook: 'artifact-build',
      risk_tier: 2,
      required_assurance: 'A2',
      achieved_assurance: 'A2',
      builders: ['Claude Opus 5.5'],
      reviewers: ['Gemini 4 Neon'],
      verify_attempts: 2,
      audit_accepted: { 'Gemini 4 Neon': 1 },
      audit_dismissed: {},
    });
    const tasteRow = event({
      repo: 'dashboard-taste',
      branch: 'main',
      profile: 'rcstack-research',
      playbook: 'acquire-taste',
      risk_tier: 2,
      required_assurance: 'A2',
      achieved_assurance: 'A2',
      builders: ['Claude Fable 5.2'],
      reviewers: ['Gemini 4 Neon'],
      verify_attempts: 1,
      audit_accepted: { 'Gemini 4 Neon': 0 },
      audit_dismissed: {},
    });
    const consensusRow = consensusEvent();
    const degradedConsensusRow = consensusEvent({
      branch: 'degraded-consensus',
      achieved_assurance: 'A1',
      reviewers: [],
      degraded_single_harness: true,
      audit_accepted: {},
      audit_dismissed: {},
      overridden: true,
    });
    // Existing multi-builder cross-review on non-consensus playbooks remains valid.
    const crossFeatureRow = event({
      repo: 'existing-app',
      branch: 'multi-builder',
      profile: 'rcstack-engineering',
      playbook: 'feature-build',
      builders: ['Claude Opus 5.5', 'Gemini 4 Neon'],
      reviewers: ['Gemini 4 Neon', 'Claude Opus 5.5'],
      audit_accepted: { 'Gemini 4 Neon': 1, 'Claude Opus 5.5': 1 },
      audit_dismissed: {},
    });

    for (const row of [artifactRow, tasteRow, consensusRow, degradedConsensusRow, crossFeatureRow]) {
      const res = cli(['--file', file, '--json', JSON.stringify(row)]);
      assert.equal(res.status, 0, res.stdout + res.stderr);
      assert.equal(res.json.status, 'APPENDED');
    }

    const beforeBytes = fs.readFileSync(file);
    for (const badRow of [
      consensusEvent({ builders: ['Claude Fable 5.2', 'GPT 6.2 Astra'] }),
      consensusEvent({ builders: ['Claude Fable 5.2', 'claude-fable-5-2', 'GPT 6.2 Astra'] }),
      consensusEvent({ builders: ['Gemini 4 Neon', 'gemini-4-neon-high', 'GPT 6.2 Astra'] }),
      consensusEvent({ reviewers: ['Claude Opus 5.5', 'GPT 6.2 Sol'] }),
      consensusEvent({ reviewers: ['Gemini 4 Neon'], audit_accepted: { 'Gemini 4 Neon': 1 } }),
      consensusEvent({ reviewers: ['gemini-4-neon-high'], audit_accepted: { 'gemini-4-neon-high': 1 } }),
      consensusEvent({ audit_accepted: { 'Claude Opus 5.5': 1, Participant: 1 } }),
      event({ profile: 'rcstack-research', playbook: 'council' }),
    ]) {
      const rej = cli(['--file', file, '--json', JSON.stringify(badRow)]);
      assert.equal(rej.status, 1);
      assert.equal(rej.json.status, 'REJECTED');
    }
    assert.deepEqual(fs.readFileSync(file), beforeBytes, 'rejected v0.3.6 rows must not alter telemetry log');

    const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(rows.length, 5);
    assert.deepEqual(
      rows.map((r) => r.playbook),
      ['artifact-build', 'acquire-taste', 'consensus', 'consensus', 'feature-build'],
    );
  });
});
