// Hermetic tests for scripts/rc-log.mjs. Every telemetry file lives under os.tmpdir().
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { appendLine, modelComparator, selectedPath, semanticErrors, validateEvent, DEFAULT_SCHEMA } from '../scripts/rc-log.mjs';
import { parseYaml, TELEMETRY_REQUIRED_FIELDS, validateSchema } from '../scripts/verify.mjs';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/rc-log.mjs');
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-log-'));
const FAKE_HOME = path.join(SANDBOX, 'home');
fs.mkdirSync(FAKE_HOME);
// A live runtime override in the parent must never redirect these children (DEC-072).
const ENV = { ...process.env, HOME: FAKE_HOME };
delete ENV.RCSTACK_HOME;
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
    builders: ['Builder 1'],
    reviewers: ['Reviewer 1'],
    degraded_single_harness: false,
    verify_attempts: 2,
    audit_accepted: { 'Reviewer 1': 3 },
    audit_dismissed: { 'Reviewer 1': 1 },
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

  test('waits for a slow stdin producer and reads a payload larger than the pipe buffer', () => {
    const small = event();
    // Insignificant whitespace makes an ordinary event exceed the 64 KiB pipe buffer.
    const payloads = [JSON.stringify(small), `${' '.repeat(400 * 1024)}${JSON.stringify(small)}`];
    for (const payload of payloads) {
      const source = tmpFile();
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.writeFileSync(source, payload);
      for (const producer of ['cat "$1"', '{ sleep 2; head -c 100 "$1"; sleep 1; tail -c +101 "$1"; }']) {
        const file = tmpFile();
        const res = spawnSync('bash', ['-c', `${producer} | "\${@:2}"`, 'fixture', source, process.execPath, SCRIPT, '--file', file], {
          encoding: 'utf8', env: ENV, timeout: 60000,
        });
        assert.equal(res.status, 0, res.stdout + res.stderr);
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), small);
      }
    }
    assert.equal(cli(['--file', tmpFile()], '').status, 1, 'empty input is still rejected');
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
    'duplicate builders': [{ builders: ['Builder 1', 'Builder 1'] }, /items must be unique/],
    'negative verify attempts': [{ verify_attempts: -1 }, /must be >= 0/],
    'a non-integer audit count': [{ audit_accepted: { 'Reviewer 1': 'many' } }, /audit_accepted\.Reviewer 1: expected integer/],
    'a non-boolean flag': [{ overridden: 'no' }, /\$\.overridden: expected boolean/],
    'a bad escalation value': [{ escalated_from_tier: 5 }, /escalated_from_tier: must be <= 3/],
    'an extra property': [{ prompt: 'secret text' }, /\$\.prompt: unknown property/],
  };
  for (const [label, [overrides, pattern]] of Object.entries(malformed)) {
    test(`rejects ${label}`, () => assert.match(errorsOf(overrides), pattern));
  }

  test('rejects control characters and bidirectional embeddings, overrides and isolates in repo, branch and model names only', () => {
    const file = tmpFile();
    const log = (overrides) => cli(['--file', file, '--json', JSON.stringify(event(overrides))]);
    const positions = {
      repo: (text) => ({ repo: text }),
      branch: (text) => ({ branch: text }),
      builders: (text) => ({ builders: [text] }),
      reviewers: (text) => ({ reviewers: [text], audit_accepted: {}, audit_dismissed: {} }),
      audit_accepted: (text) => ({ reviewers: ['Reviewer 1', text], audit_accepted: { [text]: 1 } }),
      audit_dismissed: (text) => ({ reviewers: ['Reviewer 1', text], audit_dismissed: { [text]: 1 } }),
    };
    for (const [field, at] of Object.entries(positions)) {
      for (const char of ['\u001b', '\n', '\u0000', '\u202e', '\t', '\u007f', '\u009b',
        '\u202a', '\u202b', '\u202c', '\u202d', '\u2066', '\u2067', '\u2068', '\u2069']) {
        const label = `${field} U+${char.codePointAt(0).toString(16)}`;
        const errors = validateEvent(event(at(`One${char}2`)), SCHEMA);
        assert.ok(errors.some((error) => error.startsWith(`$.${field}`) && error.includes('must match')), `${label}: ${errors}`);
      }
      assert.equal(log(at('One\u001b[2K2')).status, 1, field);
    }
    assert.equal(fs.existsSync(file), false, 'nothing is written');

    // Controls: ordinary names stay valid, also those that need a joiner or a direction mark.
    const profile = path.resolve(path.dirname(SCRIPT), '../profiles/rcstack-main.yaml');
    const bound = Object.values(parseYaml(fs.readFileSync(profile, 'utf8')).models).map(({ model }) => model);
    assert.ok(bound.length >= 8);
    const names = [...bound, 'acme/Model-7.1 (preview)', 'Acme: Model_7 [beta]'];
    // The schema also reads older rows, so it keeps accepting what the appender now refuses (DEC-251).
    const readable = ['acme/Model-7.1 (preview, x86)', '\u901a\u4e49\u5343\u95ee 3',
      '\u0645\u062f\u0644\u200c\u0647\u0627 4', '\u05de\u05d5\u05d3\u05dc\u200f 5'];
    for (const name of [...names, ...readable]) {
      for (const field of ['builders', 'reviewers', 'audit_accepted', 'audit_dismissed']) {
        const other = field === 'builders' ? {} : { builders: ['Unrelated 99'] };
        const row = event({ ...other, ...positions[field](name) });
        assert.deepEqual(validateSchema(row, SCHEMA), [], `${field} ${name}`);
        if (names.includes(name)) assert.deepEqual(validateEvent(row, SCHEMA), [], `${field} ${name}`);
        else assert.match(validateEvent(row, SCHEMA).join('\n'), new RegExp(`${field}: model identity `), `${field} ${name}`);
      }
    }
    const joined = 'fix/\u{1f469}\u200d\u{1f4bb}-login';
    for (const branch of [joined, 'topic/\u6d4b\u8bd5', 'release/2.4_(rc-1)']) assert.equal(errorsOf({ branch }), '', branch);
    assert.equal(errorsOf({ repo: 'widgets-2.0_\u6d4b\u8bd5' }), '');
    assert.equal(log({ branch: joined }).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).branch, joined);
  });

  test('rejects verify attempts and audit counts that are not safe integers, writing nothing', () => {
    const file = tmpFile();
    const max = Number.MAX_SAFE_INTEGER;
    const fields = {
      verify_attempts: (count) => `"verify_attempts":${count}`,
      audit_accepted: (count) => `"audit_accepted":{"Reviewer 1":${count}}`,
      audit_dismissed: (count) => `"audit_dismissed":{"Reviewer 1":${count}}`,
    };
    for (const [field, text] of Object.entries(fields)) {
      // Send the digits as text: a JavaScript literal would already be rounded.
      const log = (count) => cli(['--file', file, '--json', JSON.stringify({ ...event(), [field]: 0 }).replace(`"${field}":0`, () => text(count))]);
      for (const count of ['9007199254740992', '9007199254740993', '1e308']) {
        const refused = log(count);
        assert.equal(refused.status, 1, `${field} ${count}`);
        assert.deepEqual(refused.json.errors, [`${field} count is too large to store exactly (maximum ${max})`]);
      }
      assert.equal(fs.existsSync(file), false);
      const exact = log(max);
      assert.equal(exact.status, 0, exact.stdout);
      assert.ok(fs.readFileSync(file, 'utf8').includes(text(max)));
      fs.unlinkSync(file);
    }
    const degraded = event({ degraded_single_harness: true, reviewers: [], audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1', verify_attempts: 2 ** 53 });
    assert.match(validateEvent(degraded, SCHEMA).join('\n'), /^verify_attempts count is too large/);
  });

  test('bounds the participants of one row, in the logger and in statistics', () => {
    const names = (count) => Array.from({ length: count }, (_, i) => `Model x${i.toString(26).replace(/\d/g, (d) => 'qrstuvwxyz'[d])}y ${i + 1}`);
    const counts = (count) => Object.fromEntries(names(count).map((name) => [name, 1]));
    const base = { builders: ['Unrelated 99'], reviewers: names(32), audit_accepted: {}, audit_dismissed: {} };
    const at = {
      builders: (count) => ({ ...base, builders: names(count), reviewers: ['Unrelated 99'] }),
      reviewers: (count) => ({ ...base, reviewers: names(count) }),
      audit_accepted: (count) => ({ ...base, audit_accepted: counts(count) }),
      audit_dismissed: (count) => ({ ...base, audit_dismissed: counts(count) }),
    };
    const file = tmpFile();
    for (const [field, row] of Object.entries(at)) {
      assert.equal(errorsOf(row(32)), '', `${field} at the bound`);
      const refused = cli(['--file', file, '--json', JSON.stringify(event(row(33)))]);
      assert.equal(refused.status, 1, field);
      assert.ok(refused.json.errors.includes(`$.${field}: must have at most 32 ${field.startsWith('audit') ? 'properties' : 'item(s)'}`), `${field}: ${refused.json.errors}`);
    }
    assert.equal(fs.existsSync(file), false, 'nothing is written');

    // Thousands of names are refused by their number alone: no name is compared or repeated.
    assert.deepEqual(validateEvent(event(at.builders(2000)), SCHEMA), ['$.builders: must have at most 32 item(s)']);
    const mixed = { ...base, builders: [...names(2000), ...names(2000), ' '] };
    assert.deepEqual(validateEvent(event(mixed), SCHEMA), ['$.builders: must have at most 32 item(s)'], 'a duplicate or an invalid name adds nothing');

    // Statistics read stored rows with the same schema, so a longer row counts as malformed.
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, [at.builders(32), at.builders(33), {}].map((row) => `${JSON.stringify(event(row))}\n`).join(''));
    const res = spawnSync(process.execPath, [path.join(path.dirname(SCRIPT), 'rc-cli.mjs'), 'stats', '--json', '--runtime-dir', path.dirname(file)], { encoding: 'utf8', env: ENV });
    assert.equal(res.status, 0, res.stderr);
    const stats = JSON.parse(res.stdout);
    assert.deepEqual([stats.total_runs, stats.malformed_rows], [2, 1]);
    assert.match(res.stderr, /line 2 is not a well-formed telemetry event \(\$\.builders: must have at most 32 item\(s\)\)/);
  });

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
    assert.match(errorsOf({ builders: ['Solo 1'], reviewers: ['Solo 1'], audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }), /self-review: "Solo 1" is the sole builder and is also listed as a reviewer/);
    assert.match(errorsOf({ builders: ['Solo 1'], reviewers: ['Solo 1', 'Other 2'], audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }), /self-review/);
    const file = tmpFile();
    const res = cli(['--file', file, '--json', JSON.stringify(event({ builders: ['Solo 1'], reviewers: ['Solo 1'], audit_accepted: {}, audit_dismissed: {} }))]);
    assert.equal(res.status, 1);
    assert.match(res.json.errors.join('\n'), /self-review/);
    assert.equal(fs.existsSync(file), false);
  });

  test('accepts honest degraded A0/A1 rows with empty reviewers and audit counts, and rejects reviewers, counts, or A2/A3', () => {
    const honestDegraded = { builders: ['Solo 1'], reviewers: [], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {} };
    assert.equal(errorsOf({ ...honestDegraded, achieved_assurance: 'A0' }), '');
    assert.equal(errorsOf({ ...honestDegraded, achieved_assurance: 'A1' }), '');
    assert.deepEqual(validateSchema(event({ ...honestDegraded, achieved_assurance: 'A0' }), SCHEMA), []);
    assert.deepEqual(validateSchema(event({ ...honestDegraded, achieved_assurance: 'A1' }), SCHEMA), []);

    // Reviewer identities on degraded runs are always rejected (self-review or any reviewer).
    assert.match(errorsOf({ ...honestDegraded, reviewers: ['Solo 1'], achieved_assurance: 'A1' }), /degraded_single_harness run must have empty reviewers/);
    assert.match(errorsOf({ ...honestDegraded, reviewers: ['Solo 1', 'Other 2'], achieved_assurance: 'A1' }), /degraded_single_harness run must have empty reviewers/);
    assert.match(errorsOf({ ...honestDegraded, reviewers: ['Other 2'], achieved_assurance: 'A0' }), /degraded_single_harness run must have empty reviewers/);
    assert.notEqual(validateSchema(event({ ...honestDegraded, reviewers: ['Solo 1'], achieved_assurance: 'A1' }), SCHEMA).length, 0);

    // Non-empty audit counts on degraded runs are always rejected.
    assert.match(errorsOf({ ...honestDegraded, audit_accepted: { 'Other 2': 1 }, achieved_assurance: 'A1' }), /degraded_single_harness run must have empty audit_accepted/);
    assert.match(errorsOf({ ...honestDegraded, audit_dismissed: { 'Other 2': 0 }, achieved_assurance: 'A1' }), /degraded_single_harness run must have empty audit_dismissed/);
    assert.notEqual(validateSchema(event({ ...honestDegraded, audit_accepted: { 'Other 2': 1 }, achieved_assurance: 'A1' }), SCHEMA).length, 0);

    // A2 and A3 are impossible on degraded runs.
    assert.match(errorsOf({ ...honestDegraded, achieved_assurance: 'A2' }), /achieved_assurance A2 is impossible for a degraded_single_harness run/);
    assert.match(errorsOf({ ...honestDegraded, achieved_assurance: 'A3' }), /achieved_assurance A3 is impossible for a degraded_single_harness run/);
    assert.notEqual(validateSchema(event({ ...honestDegraded, achieved_assurance: 'A2' }), SCHEMA).length, 0);
  });

  test('CLI rejects invalid degraded rows without altering existing log bytes, and appends valid rows intact', () => {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Pre-existing historical degraded row (with legacy reviewer attribution) stays untouched.
    const historicalLine = JSON.stringify(event({ builders: ['Solo 1'], reviewers: ['Solo 1'], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }));
    fs.writeFileSync(file, `${historicalLine}\n`);
    const beforeBytes = fs.readFileSync(file);

    const invalidCases = [
      event({ builders: ['Solo 1'], reviewers: ['Solo 1'], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }),
      event({ builders: ['Solo 1'], reviewers: [], degraded_single_harness: true, audit_accepted: { 'Other 2': 1 }, audit_dismissed: {}, achieved_assurance: 'A1' }),
      event({ builders: ['Solo 1'], reviewers: [], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: { 'Other 2': 2 }, achieved_assurance: 'A0' }),
      event({ builders: ['Solo 1'], reviewers: [], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A2' }),
    ];
    for (const bad of invalidCases) {
      const res = cli(['--file', file, '--json', JSON.stringify(bad)]);
      assert.equal(res.status, 1);
      assert.equal(res.json.status, 'REJECTED');
      assert.deepEqual(fs.readFileSync(file), beforeBytes, 'rejected degraded row preserves log bytes');
    }

    const honest = event({ builders: ['Solo 1'], reviewers: [], degraded_single_harness: true, audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' });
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
    assert.match(errorsOf({ ...base, builders: ['Alpha One 1', 'alpha-one-1'], reviewers: ['Delta 2'] }), /builders lists the same model twice under different spellings/);
    assert.equal(errorsOf({ ...base, builders: ['Gemini 4 Neon'], reviewers: ['claude-opus-5-5'], audit_accepted: { 'Claude Opus 5.5': 2 } }), '');
    // A catalog id with the version in front of the model name is still the same model.
    for (const [builder, reviewer] of [['Claude Opus 5.5', 'claude-5-5-opus'], ['Gemini 4 Neon', 'gemini-neon-4'], ['GPT 6.2 Astra', 'gpt-astra-6.2']]) {
      assert.match(errorsOf({ ...base, achieved_assurance: 'A3', builders: [builder], reviewers: [reviewer] }), /self-review/, `${builder} / ${reviewer}`);
    }
  });

  test('does not mistake a different model for the builder because one name ends with the other', () => {
    const base = { audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A3' };
    for (const [builder, reviewer] of [['Llama 3', 'CodeLlama 3'], ['Gemma 3', 'CodeGemma 3'], ['Nova 2.5 Pro', 'SuperNova 12.5 Pro'], ['Solo 1', 'NotSolo 1'], ['GPT 4', 'MiniGPT 4']]) {
      assert.equal(errorsOf({ ...base, builders: [builder], reviewers: [reviewer] }), '', `${builder} / ${reviewer}`);
    }
    // These two name no model (DEC-251), but they are still not one and the same.
    assert.doesNotMatch(errorsOf({ ...base, builders: ['2.5 Pro'], reviewers: ['12.5 Pro'] }), /self-review|independent audit/);
  });

  test('refuses a name that the receipt gate refuses, in every field and for every playbook', () => {
    const file = tmpFile();
    const playbooks = {
      'rcstack-engineering': ['feature-build', 'security-critical'], 'rcstack-study': ['topic-deep-dive'], 'rcstack-research': ['research-report', 'consensus'],
    };
    const panel = ['Atlas 1', 'Iris 2', 'Sage 3'];
    const row = (profile, playbook, extra = {}) => event({
      profile, playbook, builders: panel, reviewers: ['Delta 4'], audit_accepted: {}, audit_dismissed: {}, ...extra });
    const refused = ['?', '-', '\u901a\u4e49\u5343\u95ee', '\u901a\u4e49 4', '\u041c\u043e\u0434\u0435\u043b\u044c 4', 'Atl\u0430s 1', 'v1', '4.2', 'high 4', 'openai 1',
      'unknown 1', 'Builder One', 'Atlas 550e8400-e29b-41d4-a716-446655440000', 'Atlas 0x1f'];
    for (const [profile, names] of Object.entries(playbooks)) {
      for (const playbook of names) {
        assert.deepEqual(validateEvent(row(profile, playbook), SCHEMA), [], playbook);
        for (const name of refused) {
          for (const [field, extra] of Object.entries({
            builders: { builders: [...panel, name] },
            reviewers: { reviewers: [name] },
            audit_accepted: { audit_accepted: { [name]: 1 } },
            audit_dismissed: { audit_dismissed: { [name]: 0 } },
          })) {
            const errors = validateEvent(row(profile, playbook, extra), SCHEMA);
            assert.ok(errors.some((e) => e.startsWith(`${field}: model identity `)), `${playbook} ${field} ${name}: ${errors}`);
          }
        }
      }
    }
    const [leak] = validateEvent(event({ reviewers: ['Atlas 550e8400-e29b-41d4-a716-446655440000'], audit_accepted: {}, audit_dismissed: {} }), SCHEMA);
    assert.equal(leak, 'reviewers: model identity contains an opaque identifier; name the model and its version only');
    // The appender itself: a reviewer without an identity certifies nothing, a degraded row is held to the same rule.
    for (const bad of [
      event({ reviewers: ['?'], audit_accepted: { '!': 9 }, audit_dismissed: {} }),
      event({ builders: ['\u901a\u4e49\u5343\u95ee'], reviewers: ['\u6587\u5fc3\u4e00\u8a00'], audit_accepted: {}, audit_dismissed: {} }),
      event({ builders: ['\u901a\u4e49\u5343\u95ee 4'], reviewers: [], audit_accepted: {}, audit_dismissed: {}, degraded_single_harness: true, achieved_assurance: 'A1' }),
    ]) {
      const res = cli(['--file', file, '--json', JSON.stringify(bad)]);
      assert.equal(res.status, 1);
      assert.match(res.json.errors.join('\n'), /model identity/);
    }
    assert.equal(fs.existsSync(file), false, 'nothing is written');
    const profile = parseYaml(fs.readFileSync(path.resolve(path.dirname(SCRIPT), '../profiles/rcstack-main.yaml'), 'utf8'));
    for (const { model } of Object.values(profile.models)) {
      assert.equal(errorsOf({ builders: [model], reviewers: ['Unrelated 99'], audit_accepted: {}, audit_dismissed: {} }), '', model);
    }
    assert.equal(errorsOf({ builders: ['openai/gpt-6.2-astra', 'Claude Opus 5.5 (high)', 'Gemma 3 27B'], reviewers: ['gemini-4-neon-preview'], audit_accepted: {}, audit_dismissed: {} }), '');
  });

  test('an opaque identifier in a refused row is printed nowhere, wherever it stands', () => {
    const file = tmpFile();
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    const bad = `Atlas ${uuid}`;
    const twin = `atlas-${uuid}`;
    const none = { audit_accepted: {}, audit_dismissed: {} };
    const consensus = { profile: 'rcstack-research', playbook: 'consensus', builders: ['Iris 2', 'Sage 3', bad], reviewers: ['Delta 4'], ...none };
    const rows = {
      builder: { builders: [bad], ...none },
      reviewer: { reviewers: [bad], ...none },
      'accepted key': { audit_accepted: { [bad]: 1 } },
      'dismissed key': { audit_dismissed: { [bad]: 1 } },
      'all three': { builders: [bad], reviewers: [bad], audit_accepted: { [bad]: 1 }, audit_dismissed: { [twin]: 1 } },
      'two spellings': { builders: [bad, twin], reviewers: [twin, bad], ...none },
      'one of several builders': { builders: ['Iris 2', bad], reviewers: ['Iris 2', twin], ...none },
      'a degraded row': { builders: [bad], reviewers: [bad], audit_accepted: { [bad]: 1 }, audit_dismissed: {}, degraded_single_harness: true, achieved_assurance: 'A1' },
      'a consensus panel': consensus,
      'a consensus overlap': { ...consensus, reviewers: [bad], audit_accepted: { [twin]: 1 } },
      'a malformed name': { builders: [`${bad}?`], reviewers: [uuid, `${uuid}, 1`], ...none },
      'a count of the wrong type': { audit_accepted: { [bad]: 'many' } },
    };
    for (const [label, row] of Object.entries(rows)) {
      const res = cli(['--file', file, '--json', JSON.stringify(event(row))]);
      assert.equal(res.status, 1, label);
      assert.equal((res.stdout + res.stderr).includes('550e8400'), false, `${label}: ${res.stdout}`);
      assert.match(res.stdout, /opaque identifier/, label);
    }
    assert.equal(fs.existsSync(file), false);
    // A refused name is reported once per field and compared with nothing; accepted names still are.
    assert.deepEqual(validateEvent(event({ builders: ['Iris 2'], reviewers: [bad, 'iris-2'], audit_accepted: { 'Sage 3': 1 }, audit_dismissed: {} }), SCHEMA), [
      'reviewers: model identity contains an opaque identifier; name the model and its version only',
      'self-review: "Iris 2" is the sole builder and is also listed as a reviewer (reviewer != builder)',
      'audit_accepted counts findings for "Sage 3", which is not listed in reviewers',
    ]);
    assert.match(errorsOf({ reviewers: [], ...none }), /requires an independent audit/);
  });

  test('schema errors about count keys never hold any part of an opaque identifier, however keys overlap', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    const refusal = 'model identity contains an opaque identifier; name the model and its version only';
    const wrong = ['bad', -1];
    // Text of the messages themselves; a key may hold the same words without being repeated.
    const ownText = `$.audit_accepted. $.audit_dismissed. expected integer, got string must be >= 0 (opaque identifier, key 1): expected (opaque identifier, key 1): must ${refusal} "status": "REJECTED" "errors": `;
    const check = (row, opaque, label, { args = [], direct = false } = {}) => {
      const file = tmpFile();
      // The command prints exactly this list; most of the combinations below need no process of their own.
      const res = direct ? { status: 1, stdout: '', stderr: '', json: { errors: validateEvent(event(row), SCHEMA) } }
        : cli([...args, '--file', file, '--json', JSON.stringify(event(row))]);
      assert.equal(res.status, 1, label);
      const out = res.stdout + res.stderr;
      const text = `${out}\n${res.json.errors.join('\n')}`;
      for (const key of opaque) {
        for (let i = 0; i + 6 <= Math.max(key.length, 6); i += 1) {
          const part = key.slice(i, i + 6);
          if (part.length === 6 && !ownText.includes(part)) assert.equal(text.includes(part), false, `${label}: ${JSON.stringify(part)} in ${text}`);
        }
      }
      assert.equal(fs.existsSync(file), false);
      return res.json.errors;
    };
    const pairs = [
      ['0x1f', `0x1f-${uuid}`], ['3f2a9c1b', `3f2a9c1b-${uuid}`], ['3f2a9c1b', '3f2a9c1b-e29b-41d4-a716-446655440000'], // prefix
      ['0x1f', '0x1fdeadbeef'], [uuid, `Atlas ${uuid}`], ['0xdeadbeef', `${uuid} 0xdeadbeef`], // suffix
      ['0x1f', `Atlas 0x1f ${uuid}`], ['3f2a9c1b', `Atlas-3f2a9c1b-${uuid} 4`], // infix
      ['$.audit_accepted.0x1f', '0x1fdeadbeef'], ['0x1f: expected', `0x1f: expected integer ${uuid}`], // text of a path or message
    ];
    for (const pair of pairs) {
      for (const keys of [pair, [...pair].reverse()]) {
        for (const [one, two] of [[1, 'bad'], ['bad', 1], ['bad', 'bad'], [-1, 'bad'], ['bad', -1]]) {
          const label = `${JSON.stringify(keys)} ${one} ${two}`;
          const direct = one !== 'bad' || two !== 'bad';
          const same = check({ audit_accepted: { [keys[0]]: one, [keys[1]]: two, 'Iris 2': 'bad' } }, keys, label, { direct });
          assert.ok(same.includes('$.audit_accepted.Iris 2: expected integer, got string'), `${label}: an ordinary key is still named`);
          assert.ok(same.includes(`audit_accepted: ${refusal}`), label);
          for (const [i, count] of [one, two].entries()) {
            const at = `$.audit_accepted.(opaque identifier, key ${i + 1}): `;
            assert.equal(same.some((e) => e.startsWith(at)), wrong.includes(count), `${label}: ${same}`);
          }
          const across = check({ audit_accepted: { [keys[0]]: one }, audit_dismissed: { [keys[1]]: two, 'Iris 2': -1 } }, keys, `${label}, two maps`, { direct });
          assert.ok(across.includes('$.audit_dismissed.Iris 2: must be >= 0'), label);
        }
      }
    }

    // Regular-expression characters, replacement patterns, message words, and a key the schema refuses as a name.
    for (const key of [`.*+?^$\{}()|[\\] ${uuid}`, `$& $1 $\` ${uuid}`, `a.c ${uuid}`, `expected integer 0x1fdeadbeef`, `audit_accepted ${uuid}`, `errors ${uuid}`, `$.audit_accepted ${uuid}`,
      ` ${uuid}`, `${uuid}\n`, `${uuid} ${'q'.repeat(100)}`, `\u901a\u4e49 ${uuid}`]) {
      const errors = check({ audit_accepted: { [key]: 'bad', abc: 'bad', 'Iris 2': 'bad' } }, [key], JSON.stringify(key));
      assert.deepEqual(errors, [
        '$.audit_accepted.(opaque identifier, key 1): expected integer, got string',
        '$.audit_accepted.abc: expected integer, got string', '$.audit_accepted.Iris 2: expected integer, got string', `audit_accepted: ${refusal}`,
      ]);
    }
    // A key refused only as a name leaves the refusal, never an empty list; so does a stricter schema of the caller.
    assert.deepEqual(check({ audit_accepted: { [` ${uuid}`]: 1 } }, [uuid], 'a name with a blank'), [`audit_accepted: ${refusal}`]);
    const strict = path.join(SANDBOX, 'strict-counts.json');
    fs.writeFileSync(strict, JSON.stringify({ properties: { audit_accepted: { required: [`Atlas ${uuid}`], additionalProperties: { maximum: 0 } } } }));
    assert.deepEqual(check({ audit_accepted: { '0x1f': 1, [`Atlas ${uuid}`]: 1 } }, [`Atlas ${uuid}`], 'a schema of the caller', { args: ['--schema', strict] }), [
      '$.audit_accepted.(opaque identifier, key 1): must be <= 0', '$.audit_accepted.(opaque identifier, key 2): must be <= 0', `audit_accepted: ${refusal}`,
    ]);
    // Without an identifier the schema errors are unchanged.
    assert.deepEqual(validateEvent(event({ audit_accepted: { 'opaque identifier ?': 'bad' } }), SCHEMA), ['$.audit_accepted.opaque identifier ?: expected integer, got string']);
  });

  test('statistics still read rows whose names the appender now refuses, and tell foreign names apart', () => {
    const runtime = path.dirname(tmpFile());
    fs.mkdirSync(runtime);
    const [first, second] = ['\u901a\u4e49 4', '\u6587\u5fc3 4'];
    const rows = [
      event({ builders: ['Solo'], reviewers: ['?'], audit_accepted: { '?': 9 }, audit_dismissed: {} }),
      event({ profile: 'rcstack-research', playbook: 'consensus', builders: ['Alpha', 'Beta', 'Gamma'],
        reviewers: [first, second], audit_accepted: { [`${first} high`]: 2 }, audit_dismissed: { [`${second} (max)`]: 3 } }),
    ];
    for (const row of rows) assert.notDeepEqual(validateEvent(row, SCHEMA), []);
    fs.writeFileSync(path.join(runtime, 'telemetry.jsonl'), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    const res = spawnSync(process.execPath, [path.join(path.dirname(SCRIPT), 'rc-cli.mjs'), 'stats', '--json', '--runtime-dir', runtime], { encoding: 'utf8', env: ENV });
    assert.equal(res.status, 0, res.stderr);
    const stats = JSON.parse(res.stdout);
    assert.deepEqual([stats.total_runs, stats.malformed_rows], [2, 0]);
    assert.deepEqual(stats.reviewers, {
      '?': { runs: 1, accepted: 9, dismissed: 0 },
      [first]: { runs: 1, accepted: 2, dismissed: 0 },
      [second]: { runs: 1, accepted: 0, dismissed: 3 },
    });
    const same = modelComparator('consensus');
    assert.equal(same('Gemini 4 N\u0435on high', 'gemini-4-neon'), true, 'a look-alike letter still hides no model');
    assert.equal(same('\u901a\u4e49\u5343\u95ee', '\u6587\u5fc3\u4e00\u8a00'), false);
    assert.equal(same('\u901a\u4e49\u5343\u95ee ultra', '\u901a\u4e49\u5343\u95ee'), true);
  });

  test('allows valid multi-slice cross-pairing and rejects a builder with no other reviewer', () => {
    const crossed = { builders: ['Alpha 1', 'Delta 2'], reviewers: ['Delta 2', 'Alpha 1'], audit_accepted: { 'Alpha 1': 1, 'Delta 2': 2 }, audit_dismissed: {} };
    assert.equal(errorsOf(crossed), '');
    assert.match(errorsOf({ builders: ['Alpha 1', 'Delta 2'], reviewers: ['Alpha 1'], audit_accepted: {}, audit_dismissed: {}, achieved_assurance: 'A1' }), /self-review: no reviewer other than itself for builder\(s\) "Alpha 1"/);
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
    assert.match(errorsOf({ audit_dismissed: { 'Stranger 5': 2 } }), /audit_dismissed counts findings for "Stranger 5", which is not listed in reviewers/);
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

test('option values cannot swallow dry-run or default to the working directory', () => {
  const cwd = path.dirname(tmpFile());
  fs.mkdirSync(cwd);
  const invoke = (args) => spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd, env: { ...ENV, HOME: cwd }, input: JSON.stringify(event()), encoding: 'utf8',
  });
  for (const flag of ['--runtime-dir', '--file', '--schema', '--json']) {
    for (const args of [[flag], [flag, '--dry-run'], [flag, ''], [flag + '=']]) {
      const result = invoke(args);
      assert.equal(result.status, 1, JSON.stringify({ args, output: result.stdout }));
      const rejected = JSON.parse(result.stdout);
      assert.equal(rejected.status, 'REJECTED');
      assert.ok(rejected.errors.some(e => e.includes('usage:') && e.includes(flag)), rejected.errors.join('\n'));
      assert.deepEqual(fs.readdirSync(cwd), [], 'no writes for ' + JSON.stringify(args));
    }
  }
  const dry = invoke(['--file', './--dry-run', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).status, 'DRY_RUN');
  assert.deepEqual(fs.readdirSync(cwd), []);
  const valid = invoke(['--runtime-dir=logs with spaces']);
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cwd, 'logs with spaces/telemetry.jsonl'), 'utf8')), event());
});

test('a short telemetry append cannot report a complete row', (t) => {
  const file = tmpFile();
  const prior = '{"earlier":1}\n';
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, prior);
  const line = '{"text":"café"}';
  const write = fs.writeSync;
  const bytes = Buffer.from(line + '\n');
  // Simulate a short write which still writes as many bytes as there are JS characters.
  const limit = (line + '\n').length;
  assert.ok(limit < bytes.length);
  t.mock.method(fs, 'writeSync', (fd, data) => write(fd, Buffer.from(data).subarray(0, limit)), { times: 1 });
  assert.throws(() => appendLine(file, line), /short|incomplete|partial/i);
  assert.ok(fs.readFileSync(file, 'utf8').startsWith(prior), 'earlier entries stay intact');
  const next = appendLine(file, line);
  assert.equal(next, bytes.length + 1, 'byte count includes the repaired separator');
  assert.equal(fs.readFileSync(file, 'utf8').trimEnd().split('\n').at(-1), line);
});

test('a zero-byte append reports an error and retains prior bytes', (t) => {
  const file = tmpFile();
  const line = JSON.stringify(event());
  appendLine(file, line);
  const before = fs.readFileSync(file);
  t.mock.method(fs, 'writeSync', () => 0, { times: 1 });
  assert.throws(() => appendLine(file, line), /short|incomplete|partial/i);
  assert.deepEqual(fs.readFileSync(file), before);
});

for (const trailingNewline of [true, false]) {
  test('telemetry rotation uses the incoming file separator, previous LF = ' + trailingNewline, (t) => {
    const file = tmpFile();
    const next = file + '.next';
    const prior = file + '.previous';
    fs.mkdirSync(path.dirname(file));
    const original = JSON.stringify(event({ branch: 'previous' })) + (trailingNewline ? '\n' : '');
    const incoming = JSON.stringify(event({ branch: 'incoming' })) + (trailingNewline ? '' : '\n');
    const line = JSON.stringify(event({ branch: 'appended' }));
    fs.writeFileSync(file, original);
    fs.writeFileSync(next, incoming);
    const open = fs.openSync;
    let rotated = false;
    t.mock.method(fs, 'openSync', (target, flags, ...rest) => {
      if (!rotated && target === file && (flags & fs.constants.O_APPEND)) {
        rotated = true;
        fs.renameSync(file, prior);
        fs.renameSync(next, file);
      }
      return open(target, flags, ...rest);
    });
    const count = appendLine(file, line);
    assert.equal(rotated, true);
    assert.equal(fs.readFileSync(prior, 'utf8'), original);
    const result = fs.readFileSync(file, 'utf8');
    assert.deepEqual(result.trimEnd().split('\n').map(row => JSON.parse(row).branch), ['incoming', 'appended']);
    assert.equal(count, Buffer.byteLength(result) - Buffer.byteLength(incoming));
  });
}

test('telemetry append inspects and writes through one descriptor', (t) => {
  for (const initial of [null, '', '{"a":1}', '{"a":1}\n']) {
    const file = tmpFile();
    fs.mkdirSync(path.dirname(file));
    if (initial !== null) fs.writeFileSync(file, initial);
    const opened = [];
    const open = fs.openSync;
    const spy = t.mock.method(fs, 'openSync', (target, flags, ...rest) => {
      if (target === file) opened.push(flags);
      return open(target, flags, ...rest);
    });
    const line = '{"b":2}';
    const count = appendLine(file, line);
    spy.mock.restore();
    assert.equal(opened.length, 1, 'the log is opened once for ' + JSON.stringify(initial));
    for (const flag of ['O_RDWR', 'O_APPEND', 'O_CREAT', 'O_NOFOLLOW', 'O_NONBLOCK']) {
      assert.ok(opened[0] & fs.constants[flag], flag);
    }
    const expected = (initial ?? '') + (initial && !initial.endsWith('\n') ? '\n' : '') + line + '\n';
    assert.equal(fs.readFileSync(file, 'utf8'), expected);
    assert.equal(count, Buffer.byteLength(expected) - Buffer.byteLength(initial ?? ''));
  }
});

test('a newly created telemetry log is private to its owner', () => {
  const file = tmpFile();
  const mask = process.umask();
  appendLine(file, '{"a":1}');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600 & ~mask);
});

test('telemetry append refuses non-regular entries without hanging', () => {
  const dirCase = tmpFile();
  fs.mkdirSync(dirCase, { recursive: true });
  assert.throws(() => appendLine(dirCase, '{"a":1}'), /not a regular file/);
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file));
  const fifo = spawnSync('mkfifo', [file]);
  assert.equal(fifo.status, 0, fifo.error?.message ?? String(fifo.stderr));
  assert.throws(() => appendLine(file, '{"a":1}'), /not a regular file/);
  // A pipe swapped in after the name check is rejected through the opened descriptor. The race
  // runs in a child with a timeout, so a blocking open fails the test instead of hanging it.
  const swapped = tmpFile();
  fs.mkdirSync(path.dirname(swapped));
  fs.writeFileSync(swapped, '{"kept":1}\n');
  const moved = swapped + '.moved';
  const child = `
    import fs from 'node:fs';
    import { appendLine } from ${JSON.stringify(SCRIPT)};
    const [swapped, moved, fifo] = process.argv.slice(1);
    const open = fs.openSync;
    let raced = false;
    fs.openSync = (target, flags, ...rest) => {
      if (!raced && target === swapped) {
        raced = true;
        fs.renameSync(swapped, moved);
        fs.renameSync(fifo, swapped);
      }
      return open(target, flags, ...rest);
    };
    try { appendLine(swapped, '{"a":1}'); console.log('appended'); } catch (err) { console.log(raced + ' ' + err.message); }
  `;
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', child, swapped, moved, file], { encoding: 'utf8', timeout: 10000 });
  assert.equal(res.error, undefined, 'the append must not block on a pipe');
  assert.match(res.stdout, /^true .*not a regular file/);
  assert.ok(fs.lstatSync(swapped).isFIFO());
  assert.equal(fs.readFileSync(moved, 'utf8'), '{"kept":1}\n');
});

test('a vanished telemetry tail cannot supply the separator for a shorter file', (t) => {
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, '{"previous":"longer"}\n');
  const read = fs.readSync;
  t.mock.method(fs, 'readSync', (...args) => {
    fs.writeFileSync(file, '{"next":1}');
    return read(...args);
  }, { times: 1 });
  assert.throws(() => appendLine(file, '{"added":2}'), /changed|tail/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"next":1}');
});

test('schema layout never selects which telemetry fields are serialized', () => {
  const file = tmpFile();
  const schemaPath = path.join(SANDBOX, 'equivalent-schema.json');
  const reordered = Object.fromEntries(Object.entries(event()).reverse());
  const payload = JSON.stringify(reordered);
  for (const required of [undefined, ['schema_version'], [...TELEMETRY_REQUIRED_FIELDS].reverse()]) {
    // Round-trip so the in-memory schema is the file the CLI reads (an undefined `required` is absent).
    const schema = JSON.parse(JSON.stringify({ ...SCHEMA, required, allOf: [...SCHEMA.allOf, { required: SCHEMA.required }] }));
    fs.writeFileSync(schemaPath, JSON.stringify(schema));
    const args = ['--schema', schemaPath, '--file', file];
    const invalid = cli(args, JSON.stringify({ ...event(), repo: undefined }));
    assert.equal(invalid.status, 1);
    assert.equal(invalid.json.status, 'REJECTED');
    assert.equal(fs.existsSync(file), false);
    const preview = cli([...args, '--dry-run'], payload);
    assert.equal(preview.status, 0, preview.stderr + preview.stdout);
    assert.equal(preview.json.line, JSON.stringify(event()));
    assert.equal(fs.existsSync(file), false);
    const write = cli(args, payload);
    assert.equal(write.status, 0, write.stderr + write.stdout);
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text, preview.json.line + '\n');
    assert.deepEqual(validateEvent(JSON.parse(text), SCHEMA), []);
    assert.deepEqual(validateEvent(JSON.parse(text), schema), []);
    fs.unlinkSync(file);
  }
});

test('schema layout cannot discard or synthesize event fields', () => {
  const file = tmpFile();
  const schemaPath = path.join(SANDBOX, 'incomplete-schema.json');
  fs.writeFileSync(schemaPath, JSON.stringify({ type: 'object' }));
  for (const changed of [{ ...event(), repo: undefined }, { ...event(), extra: 'unrecognized' }]) {
    const result = cli(['--schema', schemaPath, '--file', file], JSON.stringify(changed));
    assert.equal(result.status, 1);
    assert.equal(result.json?.status, 'REJECTED', result.stderr);
    assert.equal(fs.existsSync(file), false);
  }
});

test('schema layout still enforces a more restrictive custom schema', () => {
  const file = tmpFile();
  const schemaPath = path.join(SANDBOX, 'narrower.json');
  fs.writeFileSync(schemaPath, JSON.stringify({ type: 'object', properties: { verify_attempts: { maximum: 1 } } }));
  const args = ['--schema', schemaPath, '--file', file];
  const rejected = cli(args, JSON.stringify(event({ verify_attempts: 2 })));
  assert.equal(rejected.status, 1);
  assert.equal(rejected.json.status, 'REJECTED');
  assert.equal(fs.existsSync(file), false);
  const good = event({ verify_attempts: 1 });
  const payload = JSON.stringify(Object.fromEntries(Object.entries(good).reverse()));
  const preview = cli([...args, '--dry-run'], payload);
  assert.equal(preview.status, 0);
  assert.equal(preview.json.line, JSON.stringify(good));
  assert.equal(fs.existsSync(file), false);
  const accepted = cli(args, payload);
  assert.equal(accepted.status, 0, accepted.stderr + accepted.stdout);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), good);
  assert.equal(fs.readFileSync(file, 'utf8'), preview.json.line + '\n');
});

test('schema layout retains actionable degraded diagnostics under equivalent constraints', () => {
  const file = tmpFile();
  const payload = JSON.stringify(event({ degraded_single_harness: true }));
  const canonical = cli(['--file', file], payload);
  assert.equal(canonical.status, 1);
  assert.match(canonical.json.errors.join(' '), /degraded_single_harness/);
  const extra = path.join(SANDBOX, 'equivalent-constraints.json');
  fs.writeFileSync(extra, JSON.stringify({ ...SCHEMA, allOf: [...SCHEMA.allOf, { required: SCHEMA.required }] }));
  for (const schema of [DEFAULT_SCHEMA, path.relative(process.cwd(), DEFAULT_SCHEMA), extra]) {
    const result = cli(['--schema', schema, '--file', file], payload);
    assert.equal(result.status, 1);
    assert.deepEqual(result.json.errors, canonical.json.errors);
    assert.equal(fs.existsSync(file), false);
  }
});

test('schema layout validates complete payloads before direct semantic checks', () => {
  for (const schema of [{ type: 'object' }, { anyOf: [{ required: ['extra'] }] }, { required: ['branch'] }]) {
    for (const input of [null, [], {}, { ...event(), extra: 1 }, { ...event(), repo: undefined }]) {
      assert.ok(validateEvent(input, schema).length > 0);
    }
  }
  const file = tmpFile();
  const override = path.join(SANDBOX, 'invalid-shape.json');
  for (const schema of [null, [], { required: 'repo' }]) {
    fs.writeFileSync(override, JSON.stringify(schema));
    const result = cli(['--schema', override, '--file', file], JSON.stringify(event()));
    assert.equal(result.status, 1);
    assert.equal(result.json.status, 'REJECTED');
    assert.equal(fs.existsSync(file), false);
  }
});

test('consensus rejects empty and effort-only participant identities before append', () => {
  const base = event({ profile: 'rcstack-research', playbook: 'consensus',
    builders: ['Atlas 1', 'Iris 2', 'Sage 3'], reviewers: ['Delta 4'], audit_accepted: {}, audit_dismissed: {} });
  const file = tmpFile();
  const append = row => cli(['--file', file], JSON.stringify(row));
  assert.equal(append(base).status, 0);
  const before = fs.readFileSync(file);
  for (const value of ['---', '???', 'high', 'HIGH_xhigh', '(max)', 'ultra ultrathink']) {
    for (const row of [
      { ...base, builders: ['Atlas 1', 'Iris 2', value] },
      { ...base, builders: [...base.builders, value] },
      { ...base, reviewers: [value] },
      { ...base, builders: ['Atlas 1', 'Iris 2', value], degraded_single_harness: true,
        achieved_assurance: 'A1', reviewers: [] },
    ]) {
      const result = append(row);
      assert.equal(result.status, 1, JSON.stringify(row));
      assert.equal(result.json.status, 'REJECTED');
      assert.match(result.json.errors.join(' '), /identity|model name/i);
      assert.deepEqual(fs.readFileSync(file), before);
    }
  }
  for (const value of ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultrathink', '???']) {
    const invalid = { ...base, builders: [...base.builders, value], degraded_single_harness: true,
      achieved_assurance: 'A1', reviewers: [] };
    assert.match(validateEvent(invalid, SCHEMA).join(' '), /no model identity/);
  }
  const emptySeats = { ...base, builders: ['Atlas 1', 'high', '???'] };
  const reasons = validateEvent(emptySeats, SCHEMA).join(' ');
  assert.match(reasons, /at least 3 identity-distinct contributors.*got 1/);
  for (const key of ['audit_accepted', 'audit_dismissed']) {
    const invalidReviewer = { ...base, reviewers: ['---'], [key]: { '???': 2 } };
    const result = append(invalidReviewer);
    assert.equal(result.status, 1);
    // A refused key is reported by the name rule and compared with no reviewer (DEC-251).
    assert.ok(result.json.errors.includes(`${key}: model identity "???" is malformed or ambiguous`));
    assert.deepEqual(fs.readFileSync(file), before);
  }
  const labeled = { ...base, builders: ['Atlas 1 High', 'Iris 2', 'Sage 3'], reviewers: ['Delta 4 medium'],
    audit_accepted: { 'Delta 4': 1 } };
  assert.equal(append(labeled).status, 0);
  assert.equal(append({ ...base, degraded_single_harness: true, reviewers: [], achieved_assurance: 'A1' }).status, 0);
});

test('logger and statistics use the same nonempty runtime override unless a destination is explicit', () => {
  const home = path.join(SANDBOX, 'home-for-overrides');
  const rc = path.join(SANDBOX, 'selected runtime');
  const dist = path.join(rc, 'dist');
  const source = path.dirname(path.dirname(SCRIPT));
  const log = path.join(rc, 'runtime/telemetry.jsonl');
  const fallback = path.join(home, '.rcstack/runtime/telemetry.jsonl');
  const explicit = path.join(SANDBOX, 'specific-data');
  fs.mkdirSync(home);
  fs.mkdirSync(dist, { recursive: true });
  for (const name of ['scripts', 'contracts']) {
    fs.cpSync(path.join(source, name), path.join(dist, name), { recursive: true });
  }
  const env = { ...ENV, HOME: home, RCSTACK_HOME: rc };
  const run = (args, extra = {}) => spawnSync(path.join(source, 'adapters/rcstack.sh'), args, {
    cwd: home, encoding: 'utf8', env: { ...env, ...extra }, input: JSON.stringify(event()),
  });
  const dry = run(['log', '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.equal(JSON.parse(dry.stdout).file, log);
  assert.equal(fs.existsSync(log), false);
  const write = run(['log']);
  assert.equal(write.status, 0, write.stderr + write.stdout);
  assert.equal(JSON.parse(write.stdout).file, log);
  assert.deepEqual(JSON.parse(fs.readFileSync(log, 'utf8')), event());
  assert.equal(fs.existsSync(fallback), false);
  const summary = run(['stats', '--json']);
  assert.equal(summary.status, 0, summary.stderr + summary.stdout);
  assert.equal(JSON.parse(summary.stdout).total_runs, 1);
  const target = tmpFile();
  assert.equal(run(['log', '--runtime-dir', explicit, '--file', target]).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), event());
  assert.equal(fs.existsSync(explicit), false);
  const redirected = run(['log', '--runtime-dir', explicit]);
  assert.equal(redirected.status, 0, redirected.stderr);
  assert.equal(JSON.parse(redirected.stdout).file, path.join(explicit, 'telemetry.jsonl'));
  for (const empty of ['', undefined]) {
    const direct = spawnSync(process.execPath, [SCRIPT, '--dry-run'], {
      cwd: home, encoding: 'utf8', env: { ...env, RCSTACK_HOME: empty }, input: JSON.stringify(event()),
    });
    assert.equal(direct.status, 0, direct.stderr);
    assert.equal(JSON.parse(direct.stdout).file, fallback);
  }
  assert.equal(fs.existsSync(fallback), false);
  // Explicit flags still win over the override on the direct CLI.
  const pinned = spawnSync(process.execPath, [SCRIPT, '--dry-run', '--runtime-dir', explicit], {
    cwd: home, encoding: 'utf8', env, input: JSON.stringify(event()),
  });
  assert.equal(pinned.status, 0, pinned.stderr);
  assert.equal(JSON.parse(pinned.stdout).file, path.join(explicit, 'telemetry.jsonl'));
  // A selected override with a newline is refused before any write; an explicit file bypasses it.
  for (const bad of [`${rc}\nevil`, `${rc}\r`]) {
    for (const dryRun of [true, false]) {
      const res = spawnSync(process.execPath, [SCRIPT, ...(dryRun ? ['--dry-run'] : [])], {
        cwd: home, encoding: 'utf8', env: { ...env, RCSTACK_HOME: bad }, input: JSON.stringify(event()),
      });
      assert.equal(res.status, 1, res.stdout);
      assert.equal(JSON.parse(res.stdout).status, 'REJECTED');
      assert.match(JSON.parse(res.stdout).errors[0], /RCSTACK_HOME must not contain a newline/);
    }
  }
  const bypass = tmpFile();
  const ok = spawnSync(process.execPath, [SCRIPT, '--file', bypass], {
    cwd: home, encoding: 'utf8', env: { ...env, RCSTACK_HOME: `${rc}\nevil` }, input: JSON.stringify(event()),
  });
  assert.equal(ok.status, 0, ok.stderr + ok.stdout);
  assert.deepEqual(JSON.parse(fs.readFileSync(bypass, 'utf8')), event());
  assert.deepEqual(fs.readdirSync(home), []);
  assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1);
});

/** good/rc and bad/rc are two installations; good/alias leads into bad, so good/alias/../rc is ambiguous. */
function twoRuntimes(name) {
  const root = path.join(SANDBOX, name);
  const source = path.dirname(path.dirname(SCRIPT));
  const [good, bad] = ['good', 'bad'].map((side) => path.join(root, side));
  for (const side of [good, bad]) {
    for (const dir of ['scripts', 'contracts']) fs.cpSync(path.join(source, dir), path.join(side, 'rc/dist', dir), { recursive: true });
    fs.mkdirSync(path.join(side, 'inner/deep'), { recursive: true });
    fs.mkdirSync(path.join(side, 'rc/runtime'));
    fs.writeFileSync(path.join(side, 'rc/runtime/telemetry.jsonl'), `${JSON.stringify(event({ repo: path.basename(side) }))}\n`);
  }
  fs.symlinkSync(path.join(bad, 'inner'), path.join(good, 'alias'));
  fs.symlinkSync(path.join(good, 'inner'), path.join(good, 'same'));
  const run = (command, args, env = {}) => spawnSync(command, args, {
    cwd: good, encoding: 'utf8', env: { ...ENV, ...env }, input: JSON.stringify(event()),
  });
  return { good, bad, run, cli: path.join(source, 'adapters/rcstack.sh') };
}

test('a runtime path whose parent segment follows a link never logs into a neighboring installation', () => {
  const { good, bad, run, cli: shell } = twoRuntimes('linked-parent-segment');
  const listing = () => [good, bad].map((dir) => fs.readdirSync(dir, { recursive: true }).sort()
    .map((name) => [name, fs.statSync(path.join(dir, name)).size]));
  const before = listing();
  for (const spelling of [`${good}/alias/../rc`, 'alias/../rc', `${good}/missing/../rc`, `${good}/alias/deep/../../rc`, `${good}/missing/../new`]) {
    for (const [label, command, args, env] of [
      ['RCSTACK_HOME', process.execPath, [SCRIPT], { RCSTACK_HOME: spelling }],
      ['--runtime-dir', process.execPath, [SCRIPT, '--runtime-dir', `${spelling}/runtime`], {}],
      ['--file', process.execPath, [SCRIPT, `--file=${spelling}/runtime/telemetry.jsonl`], {}],
      ['the home directory', process.execPath, [SCRIPT], { HOME: spelling }],
      // The wrapper finds its scripts physically, so a missing component stops it earlier.
      ...(spelling.includes('missing') ? [] : [['RCSTACK_HOME', shell, ['log'], { RCSTACK_HOME: spelling }]]),
    ]) {
      for (const dry of [['--dry-run'], []]) {
        const res = run(command, [...args, ...dry], env);
        assert.equal(res.status, 1, `${label} ${spelling}\n${res.stdout}${res.stderr}`);
        const json = JSON.parse(res.stdout);
        assert.equal(json.status, 'REJECTED');
        assert.ok(json.errors[0].startsWith(`${label} is ambiguous: ${spelling}`), json.errors[0]);
        assert.deepEqual(listing(), before, `${label} ${spelling}: nothing was written`);
      }
    }
  }
});

test('selectedPath judges a location as the logger does', () => {
  const { good, run } = twoRuntimes('exported-path-rule');
  const logged = (runtime) => JSON.parse(run(process.execPath, [SCRIPT, '--dry-run', '--runtime-dir', runtime]).stdout);
  for (const spelling of [`${good}/rc`, `${good}/rc/`, `${good}/inner/../rc`, `${good}/same/../rc`, `${good}/alias`, `${good}/absent/new`]) {
    assert.equal(selectedPath(spelling, 'x'), path.resolve(spelling));
    assert.equal(logged(spelling).file, path.join(selectedPath(spelling, 'x'), 'telemetry.jsonl'));
  }
  assert.equal(selectedPath('some/dir', 'x'), path.resolve('some/dir'), 'a relative path belongs to the working directory');
  for (const spelling of [`${good}/alias/../rc`, `${good}/missing/../rc`, `${good}/alias/deep/../../rc`]) {
    let message;
    assert.throws(() => selectedPath(spelling, '--runtime-dir'), (err) => { message = err.message; return true; });
    assert.deepEqual(logged(spelling).errors, [message]);
    assert.ok(message.startsWith(`--runtime-dir is ambiguous: ${spelling} does not`), message);
  }
});

test('every unambiguous runtime spelling logs where statistics read', () => {
  const { good, bad, run, cli: shell } = twoRuntimes('agreeing-spellings');
  const other = fs.readFileSync(path.join(bad, 'rc/runtime/telemetry.jsonl'));
  let rows = 1;
  for (const spelling of [`${good}/rc`, `${good}/rc/`, `${good}//./rc`, 'rc', './rc', `${good}/inner/../rc`, `${good}/rc/runtime/..`,
    '../good/rc', `${good}/same/../rc`, `${good}/alias/../../good/rc`]) {
    for (const [command, log, stats] of [
      [process.execPath, [SCRIPT], [path.join(path.dirname(SCRIPT), 'rc-cli.mjs'), 'stats', '--json']],
      [shell, ['log'], ['stats', '--json']],
    ]) {
      const env = { RCSTACK_HOME: spelling };
      const res = run(command, log, env);
      assert.equal(res.status, 0, `${spelling}\n${res.stdout}${res.stderr}`);
      assert.equal(JSON.parse(res.stdout).file, path.join(good, 'rc/runtime/telemetry.jsonl'), spelling);
      rows += 1;
      const summary = run(command, stats, env);
      assert.equal(summary.status, 0, summary.stderr);
      assert.equal(JSON.parse(summary.stdout).total_runs, rows, spelling);
    }
  }
  // A link used directly is an ordinary name for the runtime behind it.
  fs.symlinkSync(path.join(good, 'rc'), path.join(bad, 'direct'));
  assert.equal(run(process.execPath, [SCRIPT], { RCSTACK_HOME: path.join(bad, 'direct') }).status, 0);
  assert.equal(fs.readFileSync(path.join(good, 'rc/runtime/telemetry.jsonl'), 'utf8').trim().split('\n').length, rows + 1);
  assert.deepEqual(fs.readFileSync(path.join(bad, 'rc/runtime/telemetry.jsonl')), other);
});

test('consensus version components distinguish digit boundaries without splitting compact aliases', () => {
  const row = event({ profile: 'rcstack-research', playbook: 'consensus',
    builders: ['Orchid 1.11 Pro', 'Orchid 11.1 Pro', 'Lotus 4'],
    reviewers: ['Iris 2'], audit_accepted: {}, audit_dismissed: {} });
  const file = tmpFile();
  const submit = value => cli(['--file', file], JSON.stringify(value));
  const valid = submit(row);
  assert.equal(valid.status, 0, valid.stdout);
  const alternate = { ...row, builders: ['Orchid 1.11 Pro', 'Violet 3', 'Lotus 4'],
    reviewers: ['Orchid 11.1 Pro'], audit_accepted: { 'orchid-pro-11-1-high': 1 } };
  assert.equal(submit(alternate).status, 0);
  const before = fs.readFileSync(file);
  for (const alias of ['Orchid 1.11 Pro high', 'Orchid-111-Pro', 'Vendor Orchid Pro 1.11']) {
    const duplicate = submit({ ...row, builders: ['Orchid 1.11 Pro', alias, 'Lotus 4'] });
    assert.equal(duplicate.status, 1, alias);
    assert.match(duplicate.json.errors.join(' '), /distinct|same model/);
    const overlap = submit({ ...alternate, reviewers: [alias], audit_accepted: {} });
    assert.equal(overlap.status, 1, alias);
    assert.match(overlap.json.errors.join(' '), /overlap/);
  }
  const mismatch = submit({ ...alternate, audit_accepted: { 'Orchid 1.11 Pro': 1 } });
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.json.errors.join(' '), /not listed/);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.match(errorsOf({ builders: ['Orchid 1.11 Pro', 'Orchid 11.1 Pro'] }), /same model/);
});

test('consensus version components stay conservative when another group is a date', () => {
  const row = event({ profile: 'rcstack-research', playbook: 'consensus',
    builders: ['Iris 2', 'Violet 3', 'Lotus 4'], reviewers: ['Delta 5'],
    audit_accepted: {}, audit_dismissed: {} });
  const pairs = [
    ['Orchid 1.11 Pro 20261224', 'Orchid 111 Pro 20261224 high'],
    ['Orchid 1.11 Pro 2026-12-24', 'Orchid 1.11 Pro 20261224'],
    ['Orchid 1.11 Pro 2026-12-24', 'Orchid 111 Pro 20261224'],
    ['Orchid 1.11-20261224', 'Orchid 111-20261224'],
    ['Orchid 1.11-2026-12-24', 'Orchid 111-20261224'],
    ['Orchid 1.11-2026-12-24-preview', 'Orchid 1.11-20261224-preview'],
    ['Orchid 1.11-2026-12-24-preview', 'Orchid 111-20261224-preview high'],
    ['Orchid 2026-12-24-1.11-preview', 'Orchid 20261224-1.11-preview'],
    ['Orchid 2026-12-24 1.11', 'Orchid 20261224 111'],
    ['Orchid 1.11 20261224 preview', 'Orchid 111 20261224 preview'],
    ['Vendor2 Orchid 1.11', 'Vendor2 Orchid 111'],
    ['Orchid 3.5 Mini 2.1 2026-12-24', 'Orchid 3.5 2.1 Mini 2026-12-24'],
  ];
  for (const pair of pairs) {
    for (const [name, alias] of [pair, [...pair].reverse()]) {
      const duplicate = { ...row, builders: [name, alias, 'Lotus 4'] };
      assert.match(validateEvent(duplicate, SCHEMA).join(' '), /distinct|same model/, name);
      assert.match(validateEvent({ ...duplicate, reviewers: [], degraded_single_harness: true,
        achieved_assurance: 'A1' }, SCHEMA).join(' '), /distinct|same model/);
      const self = { ...row, builders: [name, 'Iris 2', 'Lotus 4'], reviewers: [alias] };
      assert.match(validateEvent(self, SCHEMA).join(' '), /overlap/);
      assert.deepEqual(validateEvent({ ...row, reviewers: [name],
        audit_accepted: { [alias]: 1 }, audit_dismissed: { [alias]: 2 } }, SCHEMA), []);
    }
  }
  const first = 'Orchid 1.11 Pro 20261224';
  const second = 'Orchid 11.1 Pro 20261224';
  assert.deepEqual(validateEvent({ ...row, builders: [first, second, 'Lotus 4'] }, SCHEMA), []);
  assert.deepEqual(validateEvent({ ...row, builders: ['Orchid 1.11', 'Orchid 1.1.1', 'Lotus 4'] }, SCHEMA), []);
  const file = tmpFile();
  const result = cli(['--file', file], JSON.stringify({ ...row, builders: [first, 'Lotus 4', 'Violet 3'],
    reviewers: ['Orchid 111 Pro 20261224'] }));
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.json.errors.join(' '), /overlap/);
  assert.equal(fs.existsSync(file), false);
});

test('consensus version components never shift across words beside compact dates', () => {
  const row = event({ profile: 'rcstack-research', playbook: 'consensus',
    builders: ['Iris 2', 'Violet 3', 'Lotus 4'], reviewers: ['Delta 5'],
    audit_accepted: {}, audit_dismissed: {} });
  for (const [a, b, same] of [
    ['Orchid 2026-12-24 1.11 Pro 11.1', 'Orchid 20261224111 Pro 11.1', true],
    ['Orchid 2026-12-24 1.11 Pro 11.1', 'Orchid 2026-1224 1.11 Pro 11.1', true],
    ['Orchid 1.11-2026-12-24 Pro 2.11', 'Orchid 11120261224 Pro 21.1', false],
    ['Orchid 2026-12-24-1.11-preview', 'Orchid 20261224-11.1-preview', false],
    ['Orchid 1.11-2026-12-24-preview', 'Orchid 11.1-20261224-preview', false],
  ]) {
    for (const [first, second] of [[a, b], [b, a]]) {
      const panel = { ...row, builders: [first, second, 'Lotus 4'] };
      const reviewed = { ...row, builders: [first, 'Violet 3', 'Lotus 4'], reviewers: [second] };
      const credited = { ...row, reviewers: [first], audit_accepted: { [second]: 1 } };
      if (same) {
        assert.match(validateEvent(panel, SCHEMA).join(' '), /distinct|same model/, first);
        assert.match(validateEvent(reviewed, SCHEMA).join(' '), /overlap/, first);
        assert.deepEqual(validateEvent(credited, SCHEMA), [], first);
      } else {
        assert.deepEqual(validateEvent(panel, SCHEMA), [], first);
        assert.deepEqual(validateEvent(reviewed, SCHEMA), [], first);
        assert.match(validateEvent(credited, SCHEMA).join(' '), /not listed/, first);
      }
    }
  }
});

test('telemetry branch labels cannot expose absolute filesystem locations', () => {
  const file = tmpFile();
  for (const branch of ['topic', 'feature/widget', 'release/2.4', 'team/topic/detail']) {
    const valid = cli(['--file', file], JSON.stringify(event({ branch })));
    assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  }
  const before = fs.readFileSync(file);
  for (const branch of ['/tmp/fixture/project', 'C:/fixture/project', 'C:\\fixture\\project', '\\\\host\\share\\directory']) {
    const payload = JSON.stringify(event({ branch }));
    for (const extra of [[], ['--dry-run']]) {
      const result = cli(['--file', file, ...extra], payload);
      assert.equal(result.status, 1, result.stdout);
      assert.equal(result.json.status, 'REJECTED');
      assert.match(result.json.errors.join(' '), /branch.*(absolute|path)/i);
      assert.ok(!result.stdout.includes(branch), 'the diagnostic must not echo the path');
      assert.deepEqual(fs.readFileSync(file), before);
    }
  }
});
