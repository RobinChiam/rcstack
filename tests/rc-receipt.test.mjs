// Hermetic tests for scripts/rc-receipt.mjs. Every git repository lives under os.tmpdir().
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  AUDIT_FIELDS,
  IDENTITY_WORDS,
  MAX_AUDIT_BYTES,
  MAX_RECEIPT_BYTES,
  RECEIPT_FIELDS,
  computeAssurance,
  evaluateReceipt,
  parseAllowedPaths,
  parseReceipt,
  sameContributor,
  contributorConflict,
  expandSystemAlias,
  headCommit,
  matchesGlob,
  modelIdentityError,
  schemaErrors,
  workTreeErrors,
  validateContributors,
} from '../scripts/rc-receipt.mjs';
import { globToRegExp } from '../scripts/verify.mjs';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/rc-receipt.mjs');
const SANDBOX = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rcstack-receipt-'));

// Isolate git (and anything that reads HOME) from the real machine, in this process and children.
Object.assign(process.env, {
  HOME: path.join(SANDBOX, 'home'),
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'rcstack-test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'rcstack-test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_TERMINAL_PROMPT: '0',
});
for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete process.env[key];
fs.mkdirSync(process.env.HOME);

after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

function git(repo, ...args) {
  const res = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout.trim();
}

function write(repo, rel, content) {
  const file = path.join(repo, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

let counter = 0;
/** A repo with a base commit and one slice commit touching src/a.js and tests/a.test.js. */
function makeRepo() {
  counter += 1;
  const repo = path.join(SANDBOX, `repo-${counter}`);
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  write(repo, 'README.md', '# fixture\n');
  write(repo, 'src/a.js', 'export const a = 1;\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
  const base = git(repo, 'rev-parse', 'HEAD');
  write(repo, 'src/a.js', 'export const a = 2;\n');
  write(repo, 'tests/a.test.js', '// test\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'slice');
  const head = git(repo, 'rev-parse', 'HEAD');
  return { repo, base, head };
}

function receipt(base, head, overrides = {}) {
  return {
    slice: 'S1 change a',
    base_sha: base,
    head_sha: head,
    files_touched: ['src/a.js', 'tests/a.test.js'],
    verify_cmd: 'node --test',
    verify_exit_code: 0,
    checks_passed: ['mechanical'],
    audit_blockers: null,
    audit_majors: null,
    assumptions: [],
    review_hotspot: ['src/a.js:1'],
    ...overrides,
  };
}

function auditRecord(base, head, overrides = {}) {
  return {
    schema_version: 1,
    base_sha: base,
    head_sha: head,
    verified_head: head,
    contributors: ['Claude Opus 5.5'],
    reviewer: 'Gemini 4 Neon',
    fresh_context: true,
    verdict: 'APPROVE',
    audit_blockers: 0,
    audit_majors: 0,
    cross_family: true,
    ...overrides,
  };
}

let auditCounter = 0;
function writeAudit(data, dir = SANDBOX) {
  auditCounter += 1;
  const file = path.join(dir, `audit-${auditCounter}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = typeof data === 'string' || Buffer.isBuffer(data) ? data : `${JSON.stringify(data, null, 2)}\n`;
  fs.writeFileSync(file, body);
  return file;
}

function gate(fixture, overrides = {}, allowedPaths = null, opts = {}) {
  const data = receipt(fixture.base, fixture.head, overrides);
  for (const [key, value] of Object.entries(data)) if (value === undefined) delete data[key];
  return evaluateReceipt({
    receiptText: JSON.stringify(data),
    repo: fixture.repo,
    allowedPaths,
    auditPath: opts.auditPath ?? null,
    contributors: opts.contributors ?? [],
  });
}

function toYaml(data) {
  const lines = [];
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      if (value.length === 0) lines.push(`${key}: []`);
      else lines.push(`${key}:`, ...value.map((v) => `  - ${JSON.stringify(v)}`));
    } else {
      lines.push(`${key}: ${typeof value === 'string' ? JSON.stringify(value) : value}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function cli(args, input) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', input });
}

describe('assurance tagging', () => {
  const mkAudit = (audit_blockers, audit_majors, extra = {}) =>
    auditRecord('a'.repeat(40), 'b'.repeat(40), {
      audit_blockers,
      audit_majors,
      verdict: audit_blockers > 0 ? 'CHANGES_REQUESTED' : 'APPROVE',
      ...extra,
    });
  const tag = (checks_passed, audit_blockers, audit_majors, verify_exit_code = 0, audit = null) =>
    computeAssurance({ checks_passed, audit_blockers, audit_majors, verify_exit_code }, audit);

  test('follows the ladder strictly from validated evidence and caps unaudited counts at A1', () => {
    assert.equal(tag([], null, null), 'A0');
    assert.equal(tag(['behavioral', 'hardened'], 0, 0, 0, mkAudit(0, 0)), 'A0', 'no mechanical pass means A0');
    assert.equal(tag(['mechanical'], null, null), 'A1');
    assert.equal(tag(['mechanical'], 0, 0, 0, mkAudit(0, 0)), 'A1', 'an audit without behavioral tests is still A1');
    assert.equal(tag(['mechanical', 'behavioral'], null, null), 'A1', 'un-audited work tops out at A1');
    assert.equal(tag(['mechanical', 'behavioral'], 0, 0), 'A1', 'old receipt counts without audit evidence cap at A1');
    assert.equal(tag(['mechanical', 'behavioral', 'hardened'], 0, 0), 'A1', 'old A3 receipt counts without audit evidence cap at A1');
    assert.equal(tag(['mechanical', 'behavioral'], 1, 0, 0, mkAudit(1, 0)), 'A1', 'an open Blocker caps at A1');
    assert.equal(
      tag(['mechanical', 'behavioral', 'hardened'], 0, 1, 0, mkAudit(0, 1, { verdict: 'CHANGES_REQUESTED' })),
      'A1',
      'CHANGES_REQUESTED with open Majors caps at A1',
    );
    assert.equal(tag(['mechanical', 'behavioral'], 0, 3, 0, mkAudit(0, 3)), 'A2');
    assert.equal(tag(['mechanical', 'behavioral', 'hardened'], 0, 1, 0, mkAudit(0, 1)), 'A2', 'APPROVE with open Majors caps at A2');
    assert.equal(tag(['mechanical', 'behavioral', 'hardened'], 0, 0, 0, mkAudit(0, 0, { cross_family: false })), 'A2', 'A3 requires cross_family: true');
    assert.equal(tag(['mechanical', 'hardened'], 0, 0, 0, mkAudit(0, 0)), 'A1', 'hardened without behavioral is still A1');
    assert.equal(tag(['mechanical', 'behavioral', 'hardened'], 0, 0, 0, mkAudit(0, 0, { fresh_context: false })), 'A1', 'non-fresh audit caps at A1');
    assert.equal(tag(['mechanical', 'behavioral', 'hardened'], 0, 0, 0, mkAudit(0, 0)), 'A3');
    assert.equal(tag(['mechanical', 'behavioral', 'hardened'], 0, 0, 1, mkAudit(0, 0)), 'A0', 'a failing verify means A0');
  });
});

describe('admission', () => {
  test('admits a valid clean-tree receipt as A1', () => {
    const f = makeRepo();
    const result = gate(f);
    assert.equal(result.status, 'ADMITTED', result.reasons.join('\n'));
    assert.equal(result.assurance, 'A1');
    assert.deepEqual(result.reasons, []);
    assert.deepEqual(result.checks, { schema_completeness: 'pass', git_boundary: 'pass', command_proof: 'pass', assurance_tagging: 'pass' });
    assert.equal(result.base_sha, f.base);
    assert.equal(result.head_sha, f.head);
    assert.deepEqual(result.files_touched, ['src/a.js', 'tests/a.test.js']);
    assert.equal(result.verify_cmd, 'node --test');
    assert.equal(result.audit_blockers, null);
    assert.equal(result.audit_majors, null);
    assert.equal(result.audit, null);
    assert.deepEqual(result.contributors, []);
  });

  test('admits legacy numeric counts without an audit file at A1 with null audit outputs', () => {
    const f = makeRepo();
    const result = gate(f, {
      checks_passed: ['mechanical', 'behavioral', 'hardened'],
      audit_blockers: 0,
      audit_majors: 0,
    });
    assert.equal(result.status, 'ADMITTED', result.reasons.join('\n'));
    assert.equal(result.assurance, 'A1');
    assert.equal(result.audit, null);
    assert.equal(result.audit_blockers, null);
    assert.equal(result.audit_majors, null);
    assert.deepEqual(result.contributors, []);
  });

  test('admits as A2 with behavioral evidence and a validated APPROVE audit (including open Majors or cross_family: false)', () => {
    const f1 = makeRepo();
    const auditFile1 = writeAudit(auditRecord(f1.base, f1.head, { audit_blockers: 0, audit_majors: 2, cross_family: false }));
    const res1 = gate(
      f1,
      { checks_passed: ['mechanical', 'behavioral'], audit_blockers: 0, audit_majors: 2 },
      null,
      { auditPath: auditFile1, contributors: ['Claude Opus 5.5'] },
    );
    assert.equal(res1.status, 'ADMITTED', res1.reasons.join('\n'));
    assert.equal(res1.assurance, 'A2');
    assert.equal(res1.audit_blockers, 0);
    assert.equal(res1.audit_majors, 2);
    assert.deepEqual(res1.contributors, ['Claude Opus 5.5']);
    assert.equal(res1.audit.verdict, 'APPROVE');
    assert.equal(res1.audit.reviewer, 'Gemini 4 Neon');
    assert.equal(Object.hasOwn(res1.audit, 'path'), false, 'validated audit summary must not store machine paths');

    // APPROVE with open Majors stays A2 even with hardened checks and cross_family: true.
    const f2 = makeRepo();
    const auditFile2 = writeAudit(auditRecord(f2.base, f2.head, { audit_blockers: 0, audit_majors: 1, cross_family: true }));
    const res2 = gate(
      f2,
      { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 1 },
      null,
      { auditPath: auditFile2, contributors: ['claude-opus-5-5-high'] },
    );
    assert.equal(res2.status, 'ADMITTED', res2.reasons.join('\n'));
    assert.equal(res2.assurance, 'A2');

    // Hardened + 0 majors without cross_family stays A2.
    const f3 = makeRepo();
    const auditFile3 = writeAudit(auditRecord(f3.base, f3.head, { audit_blockers: 0, audit_majors: 0, cross_family: false }));
    const res3 = gate(
      f3,
      { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 },
      null,
      { auditPath: auditFile3, contributors: ['Claude Opus 5.5'] },
    );
    assert.equal(res3.status, 'ADMITTED', res3.reasons.join('\n'));
    assert.equal(res3.assurance, 'A2');
  });

  test('admits as A3 with hardened evidence, cross_family: true, and 0 open Blockers or Majors', () => {
    const f = makeRepo();
    const auditFile = writeAudit(
      auditRecord(f.base, f.head, {
        contributors: ['Claude Opus 5.5', 'GPT 6.2 Astra'],
        reviewer: 'Gemini 4 Neon',
        audit_blockers: 0,
        audit_majors: 0,
        cross_family: true,
      }),
    );
    const result = gate(
      f,
      { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 },
      null,
      { auditPath: auditFile, contributors: ['gpt-6-2-astra-xhigh', 'claude-5-5-opus (medium)'] },
    );
    assert.equal(result.status, 'ADMITTED', result.reasons.join('\n'));
    assert.equal(result.assurance, 'A3');
    assert.equal(result.audit_blockers, 0);
    assert.equal(result.audit_majors, 0);
    assert.deepEqual(result.contributors, ['gpt-6-2-astra-xhigh', 'claude-5-5-opus (medium)']);
    assert.deepEqual(result.audit, {
      schema_version: 1,
      base_sha: f.base,
      head_sha: f.head,
      verified_head: f.head,
      contributors: ['Claude Opus 5.5', 'GPT 6.2 Astra'],
      reviewer: 'Gemini 4 Neon',
      fresh_context: true,
      verdict: 'APPROVE',
      audit_blockers: 0,
      audit_majors: 0,
      cross_family: true,
    });
  });

  test('admits matching CHANGES_REQUESTED audit with blockers or majors but caps assurance at A1', () => {
    const f1 = makeRepo();
    const auditBlockers = writeAudit(
      auditRecord(f1.base, f1.head, { verdict: 'CHANGES_REQUESTED', audit_blockers: 1, audit_majors: 0, cross_family: true }),
    );
    const r1 = gate(
      f1,
      { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 1, audit_majors: 0 },
      null,
      { auditPath: auditBlockers, contributors: ['Claude Opus 5.5'] },
    );
    assert.equal(r1.status, 'ADMITTED', r1.reasons.join('\n'));
    assert.equal(r1.assurance, 'A1');
    assert.equal(r1.audit_blockers, 1);
    assert.equal(r1.audit_majors, 0);
    assert.equal(r1.audit.verdict, 'CHANGES_REQUESTED');

    const f2 = makeRepo();
    const auditMajors = writeAudit(
      auditRecord(f2.base, f2.head, { verdict: 'CHANGES_REQUESTED', audit_blockers: 0, audit_majors: 2, cross_family: true }),
    );
    const r2 = gate(
      f2,
      { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 2 },
      null,
      { auditPath: auditMajors, contributors: ['Claude Opus 5.5'] },
    );
    assert.equal(r2.status, 'ADMITTED', r2.reasons.join('\n'));
    assert.equal(r2.assurance, 'A1');
    assert.equal(r2.audit_blockers, 0);
    assert.equal(r2.audit_majors, 2);
    assert.equal(r2.audit.verdict, 'CHANGES_REQUESTED');
  });

  test('admits unaudited receipt with valid supplied contributors and keeps audit null', () => {
    const f = makeRepo();
    const result = gate(f, {}, null, { contributors: ['Claude Opus 5.5', 'GPT 6.2 Astra'] });
    assert.equal(result.status, 'ADMITTED', result.reasons.join('\n'));
    assert.equal(result.assurance, 'A1');
    assert.equal(result.audit, null);
    assert.deepEqual(result.contributors, ['Claude Opus 5.5', 'GPT 6.2 Astra']);
  });

  test('admits as A0 when no mechanical check passed', () => {
    const result = gate(makeRepo(), { checks_passed: [] });
    assert.equal(result.status, 'ADMITTED');
    assert.equal(result.assurance, 'A0');
  });

  test('accepts abbreviated SHAs in receipt and matches full SHAs in audit', () => {
    const f = makeRepo();
    const result = gate(f, { base_sha: f.base.slice(0, 10), head_sha: f.head.slice(0, 10) });
    assert.equal(result.status, 'ADMITTED', result.reasons.join('\n'));
    assert.equal(result.head_sha, f.head);

    const auditFile = writeAudit(auditRecord(f.base, f.head));
    const audited = gate(
      f,
      { base_sha: f.base.slice(0, 10), head_sha: f.head.slice(0, 10), checks_passed: ['mechanical', 'behavioral'], audit_blockers: 0, audit_majors: 0 },
      null,
      { auditPath: auditFile, contributors: ['Claude Opus 5.5'] },
    );
    assert.equal(audited.status, 'ADMITTED', audited.reasons.join('\n'));
    assert.equal(audited.assurance, 'A2');
  });

  test('accepts files inside --allowed-paths', () => {
    const result = gate(makeRepo(), {}, ['src/**', 'tests/*.test.js']);
    assert.equal(result.status, 'ADMITTED', result.reasons.join('\n'));
  });

  test('admits a receipt whose head is an ancestor of the checked-out HEAD (unaudited and audited)', () => {
    const f = makeRepo();
    write(f.repo, 'later.txt', 'later\n');
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'later slice');
    assert.equal(gate(f).status, 'ADMITTED');

    const auditFile = writeAudit(auditRecord(f.base, f.head));
    const audited = gate(
      f,
      { checks_passed: ['mechanical', 'behavioral'], audit_blockers: 0, audit_majors: 0 },
      null,
      { auditPath: auditFile, contributors: ['Claude Opus 5.5'] },
    );
    assert.equal(audited.status, 'ADMITTED', audited.reasons.join('\n'));
    assert.equal(audited.assurance, 'A2');
  });
});

describe('rejection', () => {
  const rejects = (result, pattern) => {
    assert.equal(result.status, 'REJECTED');
    assert.equal(result.assurance, null);
    assert.match(result.reasons.join('\n'), pattern);
  };

  test('rejects a dirty working tree (untracked or modified)', () => {
    const untracked = makeRepo();
    write(untracked.repo, 'scratch.txt', 'left behind\n');
    rejects(gate(untracked), /git_boundary: working tree is not clean \(1 uncommitted or untracked path/);

    const modified = makeRepo();
    write(modified.repo, 'src/a.js', 'export const a = 3;\n');
    const result = gate(modified);
    rejects(result, /working tree is not clean/);
    assert.equal(result.checks.git_boundary, 'fail');
  });

  /** A repo whose slice commit also has a link, an executable and names that need quoting. */
  function hiddenRepo() {
    const f = makeRepo();
    write(f.repo, 'conf/local.ini', 'shipped\n');
    write(f.repo, 'conf/run.sh', '#!/bin/sh\n');
    fs.chmodSync(path.join(f.repo, 'conf/run.sh'), 0o755);
    fs.symlinkSync('local.ini', path.join(f.repo, 'conf/link'));
    write(f.repo, 'conf/tab\tand\nline', 'odd\n');
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'conf');
    const auditPath = writeAudit(auditRecord(f.base, f.head));
    const audited = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    return { ...f, run: () => gate(f, audited, null, { auditPath, contributors: ['Claude Opus 5.5'] }) };
  }
  const HIDING = [['--assume-unchanged', 'assume-unchanged'], ['--skip-worktree', 'skip-worktree']];

  test('an edit to a tracked file marked assume-unchanged or skip-worktree is rejected, naming file and bit', () => {
    for (const [flag, bit] of HIDING) {
      for (const [file, change] of [
        ['src/a.js', (p) => fs.writeFileSync(p, 'uncommitted\n')],
        ['conf/local.ini', (p) => fs.writeFileSync(p, 'SHIPPED\n')], // the same size
        ['conf/run.sh', (p) => fs.chmodSync(p, 0o644)],
        ['conf/link', (p) => { fs.unlinkSync(p); fs.symlinkSync('../src/a.js', p); }],
        ['conf/link', (p) => { fs.unlinkSync(p); fs.writeFileSync(p, 'shipped\n'); }], // what the link pointed to
        ['conf/tab\tand\nline', (p) => fs.writeFileSync(p, 'edited\n')],
        ['conf/local.ini', (p) => fs.unlinkSync(p)], // removed, and no sparse checkout explains it
      ]) {
        const f = hiddenRepo();
        git(f.repo, 'update-index', flag, file);
        assert.equal(f.run().assurance, 'A3', `control: unmodified ${file} with ${flag}`);
        change(path.join(f.repo, file));
        assert.equal(git(f.repo, 'status', '--porcelain'), '', 'git status does not show it');
        const index = fs.readFileSync(path.join(f.repo, '.git/index'));
        const result = f.run();
        assert.equal(result.status, 'REJECTED', `${flag} ${file} admitted at ${result.assurance}`);
        assert.deepEqual(result.reasons, [`git_boundary: working tree is not clean: ${JSON.stringify(file)} differs from the index, hidden by its ${bit} bit`]);
        assert.deepEqual(fs.readFileSync(path.join(f.repo, '.git/index')), index, 'the index is only read');
      }
    }
  });

  test('unmodified hidden files, sparse checkouts and line-ending conversion stay admitted', () => {
    const f = hiddenRepo();
    for (const file of ['src/a.js', 'conf/link', 'conf/run.sh', 'conf/tab\tand\nline']) for (const [flag] of HIDING) git(f.repo, 'update-index', flag, file);
    fs.utimesSync(path.join(f.repo, 'src/a.js'), 1, 1);
    assert.equal(f.run().assurance, 'A3', 'both bits, and a new file time');

    for (const mode of ['--cone', '--no-cone']) {
      const g = hiddenRepo();
      git(g.repo, 'sparse-checkout', 'init', mode, ...(mode === '--cone' ? ['--sparse-index'] : []));
      git(g.repo, 'sparse-checkout', 'set', mode === '--cone' ? 'src' : '/src/');
      assert.equal(fs.existsSync(path.join(g.repo, 'conf/local.ini')), false, 'files are absent');
      const sparse = g.run();
      assert.equal(sparse.assurance, 'A3', `${mode}: ${sparse.reasons.join('\n')}`);
      // An edited copy at an absent path is not explained by the sparse checkout, nor is any other hidden bit.
      git(g.repo, 'update-index', '--assume-unchanged', 'src/a.js');
      write(g.repo, 'src/a.js', 'uncommitted\n');
      assert.match(g.run().reasons.join('\n'), /"src\/a\.js" differs from the index, hidden by its assume-unchanged bit/);
      write(g.repo, 'src/a.js', 'export const a = 2;\n');
      write(g.repo, 'conf/local.ini', 'edited\n');
      assert.match(g.run().reasons.join('\n'), /working tree is not clean/);
    }

    const h = makeRepo();
    write(h.repo, '.gitattributes', '*.txt text eol=crlf\n');
    write(h.repo, 'note.txt', 'one\ntwo\n');
    git(h.repo, 'add', '-A');
    git(h.repo, 'commit', '-q', '-m', 'text');
    write(h.repo, 'note.txt', 'one\r\ntwo\r\n');
    git(h.repo, 'update-index', '--skip-worktree', 'note.txt');
    assert.equal(gate(h).assurance, 'A1');
  });

  test('the hidden-file check depends on no hook, refresh setting or temporary directory, and leaves nothing behind', () => {
    const f = hiddenRepo();
    const ran = `${f.repo}-hook-ran`;
    write(f.repo, '.git/hooks/post-index-change', `#!/bin/sh\necho ran >> '${ran}'\n`);
    fs.chmodSync(path.join(f.repo, '.git/hooks/post-index-change'), 0o755);
    git(f.repo, 'config', 'diff.autoRefreshIndex', 'false');
    git(f.repo, 'config', 'core.ignoreStat', 'true');
    git(f.repo, 'config', 'core.splitIndex', 'true');
    git(f.repo, 'update-index', '--skip-worktree', 'src/a.js');
    fs.rmSync(ran, { force: true });
    const parent = `${f.repo}-parent`;
    fs.mkdirSync(path.join(parent, 'tmp'), { recursive: true });
    const run = (TMPDIR) => {
      const res = spawnSync(process.execPath, [SCRIPT, '--receipt', '-', '--repo', f.repo],
        { encoding: 'utf8', cwd: parent, input: JSON.stringify(receipt(f.base, f.head)), env: { ...process.env, TMPDIR } });
      return { exit: res.status, ...JSON.parse(res.stdout) };
    };
    for (const dir of [path.join(parent, 'tmp'), 'tmp', f.repo]) {
      const result = run(dir);
      assert.equal(result.exit, 0, `${dir}: ${result.reasons.join('\n')}`);
    }
    assert.match(run(path.join(parent, 'missing')).reasons.join('\n'), /git_boundary: cannot compare the files that the index marks as unchanged/);
    write(f.repo, 'src/a.js', 'uncommitted\n');
    assert.match(run('tmp').reasons.join('\n'), /"src\/a\.js" differs from the index/);
    assert.deepEqual(fs.readdirSync(path.join(parent, 'tmp')), []);
    assert.equal(fs.existsSync(ran), false, 'no hook of the target ran');
  });

  test('a file-system monitor cannot hide an edit, and the gate never starts its program', () => {
    const f = hiddenRepo();
    const ran = `${f.repo}-monitor-ran`;
    const monitor = `${f.repo}-monitor`;
    fs.writeFileSync(monitor, `#!/bin/sh\necho ran >> '${ran}'\nprintf 'token\\0'\n`, { mode: 0o755 });
    git(f.repo, 'config', 'core.fsmonitor', monitor);
    git(f.repo, 'config', 'core.fsmonitorHookVersion', '2');
    git(f.repo, 'update-index', '--fsmonitor');
    assert.equal(spawnSync('git', ['-C', f.repo, 'status', '--porcelain'], { encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '1' } }).stdout, '');
    assert.equal(f.run().assurance, 'A3', 'control: a clean checkout with a monitor');
    write(f.repo, 'src/a.js', 'uncommitted\n');
    assert.equal(git(f.repo, 'status', '--porcelain'), '', 'the monitor hides the edit from git status');
    fs.rmSync(ran);
    const result = f.run();
    assert.equal(result.status, 'REJECTED', `admitted at ${result.assurance}`);
    assert.match(result.reasons.join('\n'), /working tree is not clean/);
    assert.equal(fs.existsSync(ran), false);
  });

  test('workTreeErrors calls clean what the gate calls clean, for the whole work tree and without a commit', () => {
    const cases = [
      ['clean', () => {}, 0],
      ['untracked', (r) => write(r, 'src/new.js', 'x\n'), 1],
      ['edited', (r) => write(r, 'src/a.js', 'uncommitted\n'), 1],
      ['staged', (r) => { write(r, 'src/a.js', 'uncommitted\n'); git(r, 'add', '-A'); }, 1],
      ['marked but unmodified', (r) => git(r, 'update-index', '--skip-worktree', 'src/a.js'), 0],
      ...HIDING.map(([flag, bit]) => [bit, (r) => { git(r, 'update-index', flag, 'src/a.js', 'conf/run.sh'); write(r, 'src/a.js', 'uncommitted\n'); write(r, 'conf/run.sh', 'x\n'); }, 2]),
      ['monitor', (r) => {
        const monitor = `${r}-hides`;
        fs.writeFileSync(monitor, "#!/bin/sh\nprintf 'token\\0'\n", { mode: 0o755 });
        for (const args of [['config', 'core.fsmonitor', monitor], ['config', 'core.fsmonitorHookVersion', '2'], ['update-index', '--fsmonitor']]) git(r, ...args);
        spawnSync('git', ['-C', r, 'status'], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '1' } });
        write(r, 'src/a.js', 'uncommitted\n');
        assert.equal(git(r, 'status', '--porcelain'), '', 'control: hidden');
      }, 1],
    ];
    for (const [label, change, count] of cases) {
      const f = hiddenRepo();
      change(f.repo);
      const fromGate = f.run().reasons.map((reason) => reason.replace(/^git_boundary: /, ''));
      assert.equal(fromGate.length, count, label);
      // A subdirectory stands for the whole work tree, also for a file outside it.
      for (const repo of [f.repo, path.join(f.repo, 'tests')]) assert.deepEqual(workTreeErrors(repo), fromGate, `${label} ${repo}`);
    }
    // It asks nothing about commits, and a place that cannot be judged is never clean.
    const unborn = `${makeRepo().repo}-unborn`;
    fs.mkdirSync(unborn);
    assert.deepEqual(workTreeErrors(unborn), [`"${unborn}" is not a git work tree`]);
    git(unborn, 'init', '-q');
    assert.deepEqual(workTreeErrors(unborn), []);
  });

  test('headCommit names the checked-out commit as the gate does, whatever the environment or a replace ref says', () => {
    const f = makeRepo();
    const fromGate = (repo) => evaluateReceipt({ receiptText: JSON.stringify(receipt(f.base, f.head)), repo }).head_sha;
    assert.equal(headCommit(f.repo), f.head);
    assert.equal(headCommit(path.join(f.repo, 'src')), fromGate(f.repo));
    const decoy = makeRepo();
    git(decoy.repo, 'commit', '-q', '--allow-empty', '-m', 'elsewhere');
    git(f.repo, 'replace', f.head, git(f.repo, 'commit-tree', `${f.base}^{tree}`, '-m', 'overlay'));
    const saved = [process.env.GIT_DIR, process.env.GIT_WORK_TREE];
    try {
      Object.assign(process.env, { GIT_DIR: path.join(decoy.repo, '.git'), GIT_WORK_TREE: decoy.repo });
      assert.deepEqual([headCommit(f.repo), fromGate(f.repo)], [f.head, f.head]);
    } finally {
      for (const [i, name] of ['GIT_DIR', 'GIT_WORK_TREE'].entries()) {
        if (saved[i] === undefined) delete process.env[name];
        else process.env[name] = saved[i];
      }
    }
    // No commit is an empty string, never an exception or another repository's commit.
    fs.mkdirSync(`${f.repo}-unborn`);
    git(`${f.repo}-unborn`, 'init', '-q');
    for (const repo of [`${f.repo}-unborn`, `${f.repo}-missing`]) assert.equal(headCommit(repo), '');
  });

  test('rejects a diff that touches a file the receipt does not list', () => {
    rejects(gate(makeRepo(), { files_touched: ['src/a.js'], review_hotspot: ['src/a.js:1'] }), /changed but not listed in files_touched: tests\/a\.test\.js/);
  });

  test('rejects a receipt listing a file that did not change', () => {
    rejects(gate(makeRepo(), { files_touched: ['src/a.js', 'tests/a.test.js', 'README.md'] }), /listed in files_touched but not changed: README\.md/);
  });

  test('rejects files outside --allowed-paths', () => {
    rejects(gate(makeRepo(), {}, ['src/**']), /git_boundary: outside --allowed-paths: tests\/a\.test\.js/);
  });

  test('rejects a non-zero verify exit code or an empty verify command', () => {
    const failed = gate(makeRepo(), { verify_exit_code: 1 });
    rejects(failed, /command_proof: verify_exit_code is 1, not 0/);
    assert.equal(failed.checks.command_proof, 'fail');
    rejects(gate(makeRepo(), { verify_cmd: '   ' }), /command_proof: verify_cmd is empty/);
  });

  test('rejects missing fields, naming each one', () => {
    for (const field of RECEIPT_FIELDS) {
      const result = gate(makeRepo(), { [field]: undefined });
      rejects(result, new RegExp(`schema_completeness: missing field "${field}"`));
      assert.equal(result.checks.schema_completeness, 'fail');
      assert.equal(result.checks.git_boundary, 'skipped');
    }
  });

  test('rejects wrongly typed or unknown fields', () => {
    const f = makeRepo();
    rejects(gate(f, { confidence: 'very high' }), /unknown field "confidence"/);
    rejects(gate(f, { verify_exit_code: '0' }), /verify_exit_code must be an integer/);
    rejects(gate(f, { checks_passed: ['mechanical', 'vibes'] }), /checks_passed must be a list drawn from/);
    rejects(gate(f, { checks_passed: ['mechanical', 'mechanical'] }), /without repeats/);
    rejects(gate(f, { audit_blockers: -1, audit_majors: 0 }), /audit_blockers must be an integer >= 0/);
    rejects(gate(f, { audit_blockers: 0, audit_majors: null }), /must both be null \(no audit yet\) or both be counts/);
    rejects(gate(f, { files_touched: [] }), /files_touched must be a non-empty list/);
    rejects(gate(f, { files_touched: ['../outside.js'] }), /repo-relative paths/);
    rejects(gate(f, { files_touched: ['/etc/passwd'] }), /repo-relative paths/);
    rejects(gate(f, { slice: 'two\nlines' }), /slice must be a non-empty one-line string/);
    rejects(gate(f, { assumptions: 'none' }), /assumptions must be a list of strings/);
    rejects(gate(f, { review_hotspot: [] }), /review_hotspot must list 1 or 2/);
    rejects(gate(f, { review_hotspot: ['src/a.js'] }), /review_hotspot must list 1 or 2 "file:line" anchors/);
    rejects(gate(f, { review_hotspot: ['README.md:1'] }), /does not point into files_touched/);
    rejects(gate(f, { base_sha: 12345678 }), /base_sha must be a double-quoted commit SHA/);
    rejects(gate(f, { head_sha: '--output=/tmp/x' }), /head_sha must be a double-quoted commit SHA/);
  });

  test('rejects commits that do not exist, are equal, reversed, or off the checked-out branch', () => {
    const f = makeRepo();
    rejects(gate(f, { head_sha: 'f'.repeat(40) }), /head_sha f{40} is not a commit in this repository/);
    rejects(gate(f, { base_sha: f.head }), /the receipt covers no work/);
    rejects(gate(f, { base_sha: f.head, head_sha: f.base }), /base_sha is not an ancestor of head_sha/);

    git(f.repo, 'checkout', '-q', '-b', 'side', f.base);
    write(f.repo, 'side.txt', 'side\n');
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'side work');
    rejects(gate(f), /head_sha [0-9a-f]{12} is not contained in the checked-out branch/);
  });

  test('a branch or tag whose name looks like a commit ID cannot stand in for one', () => {
    const f = makeRepo();
    const full = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const opts = { auditPath: writeAudit(auditRecord(f.base, f.head)), contributors: ['Claude Opus 5.5'] };
    const run = (overrides) => gate(f, { ...full, ...overrides }, null, opts);
    // No object in this small repository starts with these; 64 digits is not this repository's ID width.
    const names = ['deadbeef', 'abcdef0123', 'c'.repeat(64)];
    const objects = git(f.repo, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname)');
    for (const name of names) assert.equal(objects.split('\n').some((id) => id.startsWith(name)), false);
    for (const [field, commit] of [['head_sha', f.head], ['base_sha', f.base]]) {
      for (const name of names) {
        for (const kind of ['heads', 'tags']) {
          git(f.repo, 'update-ref', `refs/${kind}/${name}`, commit);
          rejects(run({ [field]: name }), new RegExp(`${field} ${name} is not a commit in this repository`));
          git(f.repo, 'update-ref', '-d', `refs/${kind}/${name}`);
        }
      }
    }
    // The ID of an annotated tag, tree or file is a real object, but not the commit.
    git(f.repo, 'tag', '-a', 'v1', '-m', 'release', f.head);
    for (const rev of ['refs/tags/v1', `${f.head}^{tree}`, `${f.head}:src/a.js`]) {
      const id = git(f.repo, 'rev-parse', rev);
      rejects(run({ head_sha: id }), /is not a commit in this repository/);
      rejects(run({ head_sha: id.slice(0, 12) }), /is not a commit in this repository/);
    }
  });

  test('a commit prefix must be unique and must not also name a ref for something else', () => {
    const f = makeRepo();
    // Two sibling commits whose IDs share their first seven digits, found without git.
    const tree = git(f.repo, 'rev-parse', `${f.head}^{tree}`);
    const seen = new Map();
    let pair = null;
    for (let n = 0; pair === null; n += 1) {
      const body = `tree ${tree}\nparent ${f.base}\nauthor a <a@example.invalid> 1 +0000\ncommitter a <a@example.invalid> 1 +0000\n\nslice ${n}\n`;
      const id = createHash('sha1').update(`commit ${body.length}\0${body}`).digest('hex');
      const twin = seen.get(id.slice(0, 7));
      if (twin) pair = [twin, { id, body }];
      else seen.set(id.slice(0, 7), { id, body });
    }
    const [{ id: head }, { id: other }] = pair;
    const store = ({ id, body }) => {
      const res = spawnSync('git', ['-C', f.repo, 'hash-object', '-t', 'commit', '-w', '--stdin'], { encoding: 'utf8', input: body });
      assert.equal(res.stdout.trim(), id);
    };
    store(pair[0]);
    git(f.repo, 'reset', '-q', '--hard', head);
    const run = (sha) => gate({ ...f, head: sha });
    const short = head.slice(0, 7);
    assert.equal(run(short).head_sha, head, 'control: a unique prefix is admitted');

    git(f.repo, 'update-ref', `refs/heads/${short}`, head);
    assert.equal(run(short).head_sha, head, 'a ref for the same commit leaves no doubt');
    git(f.repo, 'update-ref', `refs/heads/${short}`, f.base);
    rejects(run(short), /head_sha [0-9a-f]{7} does not identify one commit; use the full commit SHA/);
    assert.equal(run(head).status, 'ADMITTED', 'a full ID is never read as a ref');

    store(pair[1]);
    git(f.repo, 'update-ref', `refs/heads/${short}`, head);
    rejects(run(short), /does not identify one commit; use the full commit SHA/);
    git(f.repo, 'update-ref', '-d', `refs/heads/${short}`);
    rejects(run(short), /does not identify one commit; use the full commit SHA/);
    const unique = [...head].findIndex((c, i) => c !== other[i]) + 1;
    assert.equal(run(head.slice(0, unique)).head_sha, head);
    assert.equal(run(head).head_sha, head);
  });

  test('commit IDs keep the width of the repository they name', (t) => {
    const f = makeRepo();
    const wide = `${f.repo}-sha256`;
    const init = spawnSync('git', ['init', '-q', '-b', 'main', '--object-format=sha256', wide], { encoding: 'utf8' });
    if (init.status !== 0) return t.skip('this git has no SHA-256 repositories');
    for (const message of ['base', 'slice']) {
      write(wide, 'src/a.js', `// ${message}\n`);
      write(wide, 'tests/a.test.js', `// ${message}\n`);
      git(wide, 'add', '-A');
      git(wide, 'commit', '-q', '-m', message);
    }
    const [head, base] = [git(wide, 'rev-parse', 'HEAD'), git(wide, 'rev-parse', 'HEAD^')];
    assert.equal(head.length, 64);
    for (const width of [64, 40, 10]) {
      const result = gate({ repo: wide, base: base.slice(0, width), head: head.slice(0, width) });
      assert.equal(result.head_sha, head, result.reasons.join('\n'));
    }
    rejects(gate({ ...f, head: `${f.head}${'0'.repeat(24)}` }), /is not a commit in this repository/);
  });

  test('rejects when --repo is not a git work tree', () => {
    const f = makeRepo();
    const notRepo = path.join(SANDBOX, 'plain-dir');
    fs.mkdirSync(notRepo, { recursive: true });
    rejects(evaluateReceipt({ receiptText: JSON.stringify(receipt(f.base, f.head)), repo: notRepo }), /is not a git work tree/);
  });

  /** A repository whose slice commit adds exactly these byte-for-byte names, or null where it cannot. */
  function repoWithNames(names) {
    counter += 1;
    const repo = path.join(SANDBOX, `repo-${counter}`);
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'base');
    const base = git(repo, 'rev-parse', 'HEAD');
    try {
      for (const name of names) fs.writeFileSync(Buffer.concat([Buffer.from(`${repo}/`), Buffer.from(name)]), 'x\n');
    } catch (err) {
      if (err.code === 'EILSEQ') return null; // this file system stores only valid Unicode names
      throw err;
    }
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'slice');
    return { repo, base, head: git(repo, 'rev-parse', 'HEAD') };
  }
  /** Claim the listed files with full A3 evidence, inside an allowlist of the same names. */
  function claimNames(f, files) {
    const claim = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    return gate(f, { ...claim, files_touched: files, review_hotspot: [`${files[0]}:1`] }, files.some((n) => /\s/.test(n)) ? null : files,
      { auditPath: writeAudit(auditRecord(f.base, f.head)), contributors: ['Claude Opus 5.5'] });
  }

  test('a changed file whose name is not valid UTF-8 is rejected, never read as another name', (t) => {
    const shown = 'src/\ufffd.js';
    const bad = Buffer.concat([Buffer.from('src/'), Buffer.from([0xff]), Buffer.from('.js')]);
    const other = Buffer.concat([Buffer.from('src/'), Buffer.from([0xc3]), Buffer.from('.js')]);
    for (const names of [[bad, shown], [bad], [bad, other]]) {
      const f = repoWithNames(names);
      if (f === null) return t.skip('the file system refuses names that are not valid UTF-8');
      const result = claimNames(f, [shown]);
      rejects(result, /git_boundary: .*name that is not valid UTF-8/);
      assert.deepEqual(result.files_touched, []);
      assert.equal(git(f.repo, 'rev-parse', 'HEAD'), f.head);
    }
    // The checkout's own directory name must be exact too.
    const twin = Buffer.concat([Buffer.from(`${SANDBOX}/`), Buffer.from([0xff])]);
    const f = makeRepo();
    fs.renameSync(f.repo, twin);
    fs.symlinkSync(twin, f.repo);
    rejects(gate(f), /name that is not valid UTF-8/);
  });

  test('valid names that look alike stay distinct, and each is admitted under its exact name', () => {
    for (const [real, lookalike] of [
      ['src/\ufffd.js', null], ['\ufeffa.js', 'a.js'], ['src/a b.js', 'src/a  b.js'], ['src/a.js ', 'src/a.js'],
      ['src/\u00e9.js', 'src/e\u0301.js'], ['src/\u{1f600}.js', 'src/\ufffd.js'],
    ]) {
      const f = repoWithNames([real]);
      const exact = claimNames(f, [real]);
      assert.equal(exact.assurance, 'A3', `${JSON.stringify(real)}: ${exact.reasons.join('\n')}`);
      assert.deepEqual(exact.files_touched, [real]);
      if (lookalike !== null) rejects(claimNames(f, [lookalike]), /changed but not listed in files_touched/);
    }
    // A backslash is an ordinary character in a git path; the receipt format cannot name it.
    rejects(claimNames(repoWithNames(['src\\a.js']), ['src/a.js']), /changed but not listed in files_touched: src\\a\.js/);
  });

  test('rejects unparseable or empty receipts without throwing', () => {
    const f = makeRepo();
    rejects(evaluateReceipt({ receiptText: '', repo: f.repo }), /receipt is empty/);
    rejects(evaluateReceipt({ receiptText: '{"slice": ', repo: f.repo }), /not valid JSON/);
    rejects(evaluateReceipt({ receiptText: 'slice: [a, b]', repo: f.repo }), /not valid strict YAML/);
    rejects(evaluateReceipt({ receiptText: '- just\n- a list', repo: f.repo }), /must be a mapping of fields/);
  });

  test('reports every failure at once', () => {
    const f = makeRepo();
    write(f.repo, 'scratch.txt', 'x\n');
    const result = gate(f, { verify_exit_code: 2, files_touched: ['src/a.js'], review_hotspot: ['src/a.js:1'] }, ['docs/**']);
    assert.equal(result.status, 'REJECTED');
    assert.ok(result.reasons.length >= 4, result.reasons.join('\n'));
  });
});

describe('independence from the machine git configuration', () => {
  // A hostile or merely unusual ~/.gitconfig must not be able to hide a changed or untracked file.
  const gitconfig = path.join(SANDBOX, 'hostile.gitconfig');
  fs.writeFileSync(gitconfig, '[diff]\n\trelative = true\n\tignoreSubmodules = all\n[status]\n\tshowUntrackedFiles = no\n');
  const hostile = (args, input) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', input, env: { ...process.env, GIT_CONFIG_GLOBAL: gitconfig } });

  /** One commit that changes sub/a.js and, outside that directory, auth.js. */
  function twoAreaRepo() {
    counter += 1;
    const repo = path.join(SANDBOX, `repo-${counter}`);
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    write(repo, 'sub/a.js', '1\n');
    write(repo, 'auth.js', 'safe\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'base');
    const base = git(repo, 'rev-parse', 'HEAD');
    write(repo, 'sub/a.js', '2\n');
    write(repo, 'auth.js', 'BACKDOOR\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'slice');
    return { repo, base, head: git(repo, 'rev-parse', 'HEAD') };
  }

  test('status.showUntrackedFiles=no cannot hide an untracked file', () => {
    const f = makeRepo();
    write(f.repo, 'secret.txt', 'left behind\n');
    const res = hostile(['--receipt', '-', '--repo', f.repo], JSON.stringify(receipt(f.base, f.head)));
    assert.equal(res.status, 1, res.stdout);
    assert.match(JSON.parse(res.stdout).reasons.join('\n'), /working tree is not clean/);
  });

  test('diff.relative and a --repo inside a subdirectory cannot hide files changed elsewhere', () => {
    const f = twoAreaRepo();
    const subdirOnly = receipt(f.base, f.head, { files_touched: ['a.js'], review_hotspot: ['a.js:1'] });
    const hidden = hostile(['--receipt', '-', '--repo', path.join(f.repo, 'sub'), '--allowed-paths', 'a.js'], JSON.stringify(subdirOnly));
    assert.equal(hidden.status, 1, hidden.stdout);
    const reasons = JSON.parse(hidden.stdout).reasons.join('\n');
    assert.match(reasons, /changed but not listed in files_touched: auth\.js/);
    assert.match(reasons, /changed but not listed in files_touched: sub\/a\.js/);

    const honest = receipt(f.base, f.head, { files_touched: ['auth.js', 'sub/a.js'], review_hotspot: ['auth.js:1'] });
    const admitted = hostile(['--receipt', '-', '--repo', path.join(f.repo, 'sub')], JSON.stringify(honest));
    assert.equal(admitted.status, 0, admitted.stdout);
    assert.deepEqual(JSON.parse(admitted.stdout).files_touched, ['auth.js', 'sub/a.js'], 'paths are always relative to the repository root');
    const bounded = hostile(['--receipt', '-', '--repo', path.join(f.repo, 'sub'), '--allowed-paths', 'sub/**'], JSON.stringify(honest));
    assert.equal(bounded.status, 1);
    assert.match(JSON.parse(bounded.stdout).reasons.join('\n'), /outside --allowed-paths: auth\.js/);
  });

  /** `link/../work`: git opens far/work, while collapsing the name first selects the sibling work. */
  function twoCheckouts() {
    const f = makeRepo();
    const dir = `${f.repo}-linked-parent`;
    fs.mkdirSync(path.join(dir, 'far/deep'), { recursive: true });
    fs.symlinkSync(path.join(dir, 'far/deep'), path.join(dir, 'link'));
    const [named, sibling] = [path.join(dir, 'far/work'), path.join(dir, 'work')];
    for (const copy of [named, sibling]) git(dir, 'clone', '-q', '--no-hardlinks', f.repo, copy);
    return { repo: f.repo, first: f.base, head: f.head, dir, named, sibling, supplied: `${dir}/link/../work` };
  }

  test('--repo selects the checkout git opens, not a clean sibling with a similar path', () => {
    const f = twoCheckouts();
    const text = JSON.stringify(receipt(f.first, f.head));
    write(f.named, 'scratch.txt', 'uncommitted\n');
    assert.ok(fs.existsSync(`${f.supplied}/scratch.txt`), 'the supplied name opens the dirty checkout');
    const relative = `${path.relative(process.cwd(), f.dir)}/link/../work`;
    for (const repo of [f.supplied, relative, `${f.supplied}/src`]) {
      const res = cli(['--receipt', '-', '--repo', repo], text);
      assert.equal(res.status, 1, res.stdout);
      assert.match(JSON.parse(res.stdout).reasons.join('\n'), /working tree is not clean/);
      assert.match(evaluateReceipt({ receiptText: text, repo }).reasons.join('\n'), /working tree is not clean/);
    }
    // The opposite: only the sibling is dirty, or there is no sibling at all.
    fs.rmSync(path.join(f.named, 'scratch.txt'));
    write(f.sibling, 'scratch.txt', 'uncommitted\n');
    assert.equal(cli(['--receipt', '-', '--repo', f.supplied], text).status, 0);
    fs.rmSync(f.sibling, { recursive: true });
    assert.equal(cli(['--receipt', '-', '--repo', f.supplied], text).status, 0);
  });

  test('ordinary --repo spellings still work, and audit containment follows the checkout they open', () => {
    const f = twoCheckouts();
    const claim = JSON.stringify(receipt(f.first, f.head, { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 }));
    const record = auditRecord(f.first, f.head);
    const run = (repo, audit) => {
      const res = cli(['--receipt', '-', '--repo', repo, '--audit', audit, '--contributor', 'Claude Opus 5.5'], claim);
      return { exit: res.status, ...JSON.parse(res.stdout) };
    };
    const outside = writeAudit(record);
    const linkedTree = `${f.repo}-tree`;
    git(f.repo, 'worktree', 'add', '-q', '--detach', linkedTree, f.head);
    const alias = `${f.repo}-alias`;
    fs.symlinkSync(f.repo, alias);
    for (const repo of [`${f.repo}/src`, linkedTree, `${f.repo}/src/..`, `${f.repo}/src/../tests`, alias, `${alias}/src/`, path.relative(process.cwd(), f.repo), f.supplied]) {
      const result = run(repo, outside);
      assert.equal(result.assurance, 'A3', `${repo}: ${result.reasons.join('\n')}`);
    }
    write(f.named, '.git/info/exclude', 'audit-*.json\n');
    const inside = writeAudit(record, f.named);
    const refused = run(f.supplied, inside);
    assert.equal(refused.exit, 1, `admitted at ${refused.assurance}`);
    assert.match(refused.reasons.join('\n'), /audit file must live outside the target repository/);
    assert.match(run(`${f.dir}/missing/../work`, outside).reasons.join('\n'), /is not a git work tree/);
  });

  test('inherited git location variables cannot make the gate inspect another repository', () => {
    const f = makeRepo();
    const linked = `${f.repo}-linked`;
    git(f.repo, 'worktree', 'add', '-q', '--detach', linked, f.head);
    // A clean clone with the same commits, whose index also hides edits to src/a.js, and one more commit.
    const decoy = `${f.repo}-decoy`;
    git(SANDBOX, 'clone', '-q', '--no-hardlinks', f.repo, decoy);
    git(decoy, 'update-index', '--skip-worktree', 'src/a.js');
    const foreign = git(decoy, 'commit-tree', `${f.base}^{tree}`, '-m', 'only in the decoy');
    write(SANDBOX, 'decoy-shallow', `${f.head}\n`);
    const snapshot = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory())
      .map((e) => path.join(e.parentPath, e.name)).sort()
      .map((file) => `${file} ${fs.statSync(file).mtimeMs} ${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`);
    const before = snapshot(decoy);
    const each = {
      GIT_DIR: path.join(decoy, '.git'),
      GIT_WORK_TREE: decoy,
      GIT_COMMON_DIR: path.join(decoy, '.git'),
      GIT_INDEX_FILE: path.join(decoy, '.git/index'),
      GIT_OBJECT_DIRECTORY: path.join(SANDBOX, 'home'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(decoy, '.git/objects'),
      GIT_NAMESPACE: 'decoy',
      GIT_CEILING_DIRECTORIES: [f.repo, linked].join(path.delimiter),
      GIT_PREFIX: 'decoy/',
      GIT_SHALLOW_FILE: path.join(SANDBOX, 'decoy-shallow'),
    };
    const pair = { GIT_DIR: each.GIT_DIR, GIT_WORK_TREE: decoy };
    const environments = [pair, each, ...Object.entries(each).map(([name, value]) => ({ [name]: value }))];
    const audit = writeAudit(auditRecord(f.base, f.head));
    const audited = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const flags = ['--audit', audit, '--contributor', 'Claude Opus 5.5'];
    const run = (repo, base, env) => {
      const res = spawnSync(process.execPath, [SCRIPT, '--receipt', '-', '--repo', path.join(repo, 'src'), ...flags],
        { encoding: 'utf8', input: JSON.stringify(receipt(base, f.head, audited)), env: { ...process.env, ...env } });
      return { exit: res.status, ...JSON.parse(res.stdout) };
    };
    for (const repo of [f.repo, linked]) {
      for (const [label, base, prepare] of [
        ['edited', f.base, () => write(repo, 'src/a.js', 'uncommitted\n')],
        ['clean', f.base, () => git(repo, 'checkout', '-q', '--', 'src/a.js')],
        ['commit only in the decoy', foreign, () => {}],
      ]) {
        prepare();
        const expected = run(repo, base, {});
        assert.equal(expected.exit, label === 'clean' ? 0 : 1, expected.reasons.join('\n'));
        assert.equal(expected.assurance, label === 'clean' ? 'A3' : null);
        for (const env of environments) {
          assert.deepEqual(run(repo, base, env), expected, `${label} ${repo} with ${Object.keys(env)}`);
        }
      }
    }
    assert.deepEqual(snapshot(decoy), before, 'the decoy is untouched');
  });

  /** Admits only what the commit objects say: `honest` lists the real diff, `claimed` hides auth.js. */
  function auditedPair(f) {
    const audited = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const auditPath = writeAudit(auditRecord(f.base, f.head));
    const run = (files, allowed) => evaluateReceipt({
      receiptText: JSON.stringify(receipt(f.base, f.head, { ...audited, files_touched: files, review_hotspot: ['sub/a.js:1'] })),
      repo: f.repo, allowedPaths: allowed, auditPath, contributors: ['Claude Opus 5.5'],
    });
    return { claimed: () => run(['sub/a.js'], ['sub/**']), honest: () => run(['auth.js', 'sub/a.js'], null) };
  }

  test('a replace ref cannot substitute the head or base commit of the receipt', () => {
    // The substitute head has the same parent but leaves auth.js untouched.
    const f = twoAreaRepo();
    const gates = auditedPair(f);
    const real = git(f.repo, 'rev-parse', `${f.head}^{tree}`);
    git(f.repo, 'checkout', '-q', f.base, '--', 'auth.js');
    const decoy = git(f.repo, 'commit-tree', git(f.repo, 'write-tree'), '-p', f.base, '-m', 'decoy');
    git(f.repo, 'reset', '-q', '--hard', f.head);
    assert.equal(gates.claimed().status, 'REJECTED', 'control: no replace ref');
    git(f.repo, 'update-ref', `refs/replace/${f.head}`, decoy);
    git(f.repo, 'reset', '-q', '--hard', 'HEAD');
    const hidden = gates.claimed();
    assert.equal(hidden.status, 'REJECTED', `admitted at ${hidden.assurance}`);
    assert.equal(hidden.assurance, null);
    assert.match(hidden.reasons.join('\n'), /changed but not listed in files_touched: auth\.js/);
    assert.match(hidden.reasons.join('\n'), /outside --allowed-paths: auth\.js/);

    // The substitute base already contains the hidden edit, so the work tree needs no refresh.
    const g = twoAreaRepo();
    const baseGates = auditedPair(g);
    git(g.repo, 'checkout', '-q', g.base, '--', 'sub/a.js');
    const decoyBase = git(g.repo, 'commit-tree', git(g.repo, 'write-tree'), '-m', 'decoy base');
    git(g.repo, 'reset', '-q', '--hard', g.head);
    git(g.repo, 'update-ref', `refs/replace/${g.base}`, decoyBase);
    const rebased = baseGates.claimed();
    assert.equal(rebased.status, 'REJECTED', `admitted at ${rebased.assurance}`);
    assert.match(rebased.reasons.join('\n'), /changed but not listed in files_touched: auth\.js/);
    assert.equal(git(f.repo, '--no-replace-objects', 'rev-parse', `${f.head}^{tree}`), real);
  });

  test('a graft file cannot forge ancestry, and honest receipts still pass beside replace refs and grafts', () => {
    const f = twoAreaRepo();
    // An unrelated root commit is not an ancestor of the head until a graft says so.
    const orphan = git(f.repo, 'commit-tree', `${f.base}^{tree}`, '-m', 'unrelated root');
    const forged = auditedPair({ ...f, base: orphan });
    assert.match(forged.honest().reasons.join('\n'), /base_sha is not an ancestor of head_sha/, 'control: no graft');
    write(f.repo, '.git/info/grafts', `${f.head} ${orphan}\n`);
    assert.equal(git(f.repo, 'merge-base', orphan, f.head), orphan, 'the fixture graft is in effect for plain git');
    const grafted = forged.honest();
    assert.equal(grafted.status, 'REJECTED', `admitted at ${grafted.assurance}`);
    assert.match(grafted.reasons.join('\n'), /base_sha is not an ancestor of head_sha/);

    // Local replace refs and grafts do not block a receipt that describes the real commits.
    git(f.repo, 'update-ref', `refs/replace/${f.head}`, orphan);
    const honest = auditedPair(f).honest();
    assert.equal(honest.status, 'ADMITTED', honest.reasons.join('\n'));
    assert.equal(honest.assurance, 'A3');
    assert.deepEqual(honest.files_touched, ['auth.js', 'sub/a.js']);
  });
});

describe('receipt formats and CLI', () => {
  test('parses bare YAML, fenced YAML inside prose, and JSON alike', () => {
    const data = receipt('a'.repeat(40), 'b'.repeat(40), { assumptions: ['Rows stay local.'] });
    const yaml = toYaml(data);
    assert.deepEqual(parseReceipt(yaml), data);
    assert.deepEqual(parseReceipt(`Finished the slice.\n\n\`\`\`yaml\n${yaml}\`\`\`\n\nThanks.`), data);
    assert.deepEqual(parseReceipt(`\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\``), data);
    assert.deepEqual(schemaErrors(data), []);
  });

  test('a document with two receipts is rejected in either order, from a file and from stdin', () => {
    const f = makeRepo();
    const audited = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const passing = toYaml(receipt(f.base, f.head, audited));
    const failing = toYaml(receipt(f.base, f.head, { ...audited, verify_exit_code: 1 }));
    const fenced = (body, open = '```yaml', close = '```') => `${open}\n${body}${close}\n`;
    const auditFile = writeAudit(auditRecord(f.base, f.head));
    const flags = ['--repo', f.repo, '--audit', auditFile, '--contributor', 'Claude Opus 5.5'];
    const run = (doc) => {
      const file = path.join(SANDBOX, 'receipt-document.md');
      fs.writeFileSync(file, doc);
      const fromFile = cli(['--receipt', file, ...flags]);
      const fromStdin = cli(['--receipt', '-', ...flags], doc);
      assert.deepEqual(fromStdin.stdout, fromFile.stdout);
      assert.equal(fromStdin.status, fromFile.status);
      return { exit: fromFile.status, ...JSON.parse(fromFile.stdout) };
    };
    const control = run(`Done.\n\n${fenced(passing)}\nThanks.\n`);
    assert.equal(control.exit, 0, control.reasons.join('\n'));
    assert.equal(control.assurance, 'A3');
    for (const doc of [
      `${fenced(passing)}\n${fenced(failing)}`,
      `${fenced(failing)}\n${fenced(passing)}`,
      `${fenced(passing)}\n${fenced(passing)}`,
      `${fenced(passing)}\n${fenced(failing, '~~~receipt', '~~~')}`,
      `${fenced(passing)}\n${fenced(`${JSON.stringify({ verify_exit_code: 1 })}\n`, '```json')}`,
    ]) {
      const result = run(doc);
      assert.equal(result.exit, 1, `admitted at ${result.assurance}: ${doc}`);
      assert.equal(result.assurance, null);
      assert.match(result.reasons.join('\n'), /schema_completeness: .*more than one receipt/);
    }
  });

  test('a second receipt counts however it is fenced, while other blocks and prose do not', () => {
    const data = receipt('a'.repeat(40), 'b'.repeat(40));
    const yaml = toYaml(data);
    const failing = toYaml({ ...data, verify_exit_code: 1 });
    const first = `\`\`\`yaml\n${yaml}\`\`\`\n`;
    const indented = failing.replace(/^/gm, '  ');
    for (const second of [
      `\`\`\`\n${failing}\`\`\`\n`,
      `\`\`\`YAML title="final"\n${failing}\`\`\`\n`,
      `\`\`\`\`yaml\n${failing}\`\`\`\`\n`,
      `- \`\`\`yaml\n${indented}  \`\`\`\n`,
      `> \`\`\`yaml\n${failing.replace(/^/gm, '> ')}\`\`\`\n`,
      `\`\`\`yaml\n${failing}`, // never closed
      `\`\`\`json\n{"verify\\u005fexit_code": 1}\n\`\`\`\n`,
      `\`\`\`yaml\r\n${failing.replaceAll('\n', '\r\n')}\`\`\`\r\n`,
      failing, // a complete mapping with no fence at all
    ]) {
      for (const doc of [`${first}\n${second}`, `${second}\n${first}`]) {
        assert.throws(() => parseReceipt(doc), Error, doc);
      }
      assert.throws(() => parseReceipt(`${first}\n${second}`), /more than one receipt/, second);
    }
    for (const other of [
      '```\n# pass 41\n# fail 0\n```\n',
      '```json\n{"status": "ok", "count": 2}\n```\n',
      '```js\nconst options = { slice: 2, assumptions: [] };\n```\n',
      'The base_sha: line above is the merge base, and verify_exit_code: 0 is from the last run.\n',
    ]) {
      assert.deepEqual(parseReceipt(`${first}\n${other}`), data, other);
    }
  });

  test('prose that begins with a brace does not hide the one fenced receipt after it', () => {
    const f = makeRepo();
    const data = receipt(f.base, f.head);
    const fences = [`\`\`\`yaml\n${toYaml(data)}\`\`\`\n`, `~~~json\n${JSON.stringify(data, null, 2)}\n~~~\n`];
    const file = path.join(SANDBOX, 'receipt-prose.md');
    for (const prose of ['', 'Done.\n\n', '{Done} The slice is finished.\n\n', '{\n', '{"status": "ok"}\n\n', '  {note: see below}\n', '{ "unfinished": \n\n']) {
      for (const fenced of fences) {
        for (const doc of [`${prose}${fenced}`, `${prose}${fenced}\nThanks. {bye}\n`]) {
          assert.deepEqual(parseReceipt(doc), data, doc);
        }
      }
      fs.writeFileSync(file, `${prose}${fences[0]}`);
      const fromFile = cli(['--receipt', file, '--repo', f.repo]);
      assert.equal(fromFile.status, 0, fromFile.stdout);
      assert.equal(cli(['--receipt', '-', '--repo', f.repo], `${prose}${fences[0]}`).stdout, fromFile.stdout);
    }
  });

  test('a broken raw JSON receipt is never replaced by a fence near or inside it', () => {
    const data = receipt('a'.repeat(40), 'b'.repeat(40));
    const failing = JSON.stringify({ ...data, verify_exit_code: 1 });
    const fence = `\`\`\`yaml\n${toYaml(data)}\`\`\`\n`;
    for (const doc of [
      `${failing.slice(0, -1)},}\n\n${fence}`, // a trailing comma
      `${failing.slice(0, 200)}\n\n${fence}`, // cut off
      `{"verify_exit_code": 1\n${fence}`,
      `{"slice": "S1",\n${fence}`,
      `{"verify\\u005fexit_code": 1\n${fence}`,
      `{"note": "\n${fence}", "verify_exit_code": 1}`, // the fence sits in a broken string
      `{"slice": "x"}\n{"verify_exit_code": 1}\n${fence}`,
      '{"status": \n```\n# pass 41\n```\n', // no receipt in the fence
    ]) {
      assert.throws(() => parseReceipt(doc), /receipt is not valid JSON/, doc);
    }
    // A complete receipt outside the fence, or a second fence, stays a second receipt.
    assert.throws(() => parseReceipt(`${failing}\n\n${fence}`), /not valid JSON/);
    for (const second of [fence, `\`\`\`json\n${failing}\n\`\`\`\n`]) {
      assert.throws(() => parseReceipt(`{Done}\n${fence}\n${second}`), Error);
    }
    // A valid raw JSON receipt is still read whole, whatever its strings hold.
    const quoting = { ...data, assumptions: [`{see}\n${fence}`] };
    assert.deepEqual(parseReceipt(JSON.stringify(quoting)), quoting);
  });

  test('a JSON receipt that repeats a field is rejected in either order, from a file and from stdin', () => {
    const f = makeRepo();
    const audited = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const json = JSON.stringify(receipt(f.base, f.head, audited), null, 2);
    const flags = ['--repo', f.repo, '--audit', writeAudit(auditRecord(f.base, f.head)), '--contributor', 'Claude Opus 5.5'];
    const run = (doc) => {
      const file = path.join(SANDBOX, 'receipt-repeated.json');
      fs.writeFileSync(file, doc);
      const fromFile = cli(['--receipt', file, ...flags]);
      assert.equal(cli(['--receipt', '-', ...flags], doc).stdout, fromFile.stdout);
      return { exit: fromFile.status, ...JSON.parse(fromFile.stdout) };
    };
    const control = run(json);
    assert.equal(control.exit, 0, control.reasons.join('\n'));
    assert.equal(control.assurance, 'A3');
    for (const [field, first, second] of [
      ['verify_exit_code', '"verify_exit_code": 1', '"verify_exit_code": 0'],
      ['verify_exit_code', '"verify_exit_code": 0', '"verify_exit_code": 1'],
      ['verify_exit_code', '"verify\\u005fexit_code": 1', '"verify_exit_code": 0'],
      ['audit_majors', '"audit_majors": 2', '"audit_majors": 0'],
      ['audit_majors', '"audit_majors": 0', '"audit_majors": 2'],
      ['audit_blockers', '"audit_blockers": 0', '"audit_blockers": 0'],
    ]) {
      const repeated = json.replace(new RegExp(`"${field}": 0`), () => `${first},\n  ${second}`);
      for (const doc of [repeated, `Done.\n\n\`\`\`json\n${repeated}\n\`\`\`\n`]) {
        const result = run(doc);
        assert.equal(result.exit, 1, `admitted at ${result.assurance}: ${doc}`);
        assert.equal(result.assurance, null);
        assert.match(result.reasons.join('\n'), new RegExp(`schema_completeness: receipt JSON contains duplicate key "${field}"`));
      }
    }
  });

  test('field names and JSON punctuation inside string values are not repeated fields', () => {
    const data = receipt('a'.repeat(40), 'b'.repeat(40), {
      verify_cmd: 'echo "verify_exit_code": 1, {"slice": "x"} \\',
      assumptions: ['"verify_exit_code": 1,', '{', '\\"', 'verify_exit_code', 'verify_exit_code'],
    });
    assert.deepEqual(parseReceipt(JSON.stringify(data)), data);
    assert.deepEqual(parseReceipt(`\`\`\`receipt\n${JSON.stringify(data, null, 2)}\n\`\`\``), data);
    assert.deepEqual(parseReceipt(toYaml(data)), data);
    assert.throws(() => parseReceipt(`${toYaml(data)}verify_exit_code: 0\n`), /not valid strict YAML: .*duplicate/);
  });

  test('a JSON count that would be rounded to an integer is rejected, from a file and from stdin', () => {
    const f = makeRepo();
    const audited = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const json = JSON.stringify(receipt(f.base, f.head, audited), null, 2);
    const record = JSON.stringify(auditRecord(f.base, f.head), null, 2);
    const run = (receiptDoc, auditDoc) => {
      const file = path.join(SANDBOX, 'receipt-number.json');
      fs.writeFileSync(file, receiptDoc);
      const flags = ['--repo', f.repo, '--audit', writeAudit(auditDoc), '--contributor', 'Claude Opus 5.5'];
      const fromFile = cli(['--receipt', file, ...flags]);
      assert.equal(cli(['--receipt', '-', ...flags], receiptDoc).stdout, fromFile.stdout);
      return { exit: fromFile.status, ...JSON.parse(fromFile.stdout) };
    };
    const control = run(json, record);
    assert.equal(control.assurance, 'A3', control.reasons.join('\n'));
    const put = (doc, field, token) => doc.replace(new RegExp(`"${field}": \\d`), () => `"${field}": ${token}`);
    for (const token of ['1e-400', '1e-324', '-1e-400', '0.0000001E-500', `0.${'0'.repeat(400)}1`]) {
      assert.equal(Math.abs(Number(token)), 0, 'the fixture rounds to zero');
      for (const field of ['verify_exit_code', 'audit_blockers', 'audit_majors']) {
        const result = run(put(json, field, token), record);
        assert.equal(result.exit, 1, `${field}: ${token} admitted at ${result.assurance}`);
        assert.match(result.reasons.join('\n'), new RegExp(`schema_completeness: receipt JSON value of "${field}" is not an exact integer`));
      }
      for (const field of ['audit_blockers', 'audit_majors']) {
        const result = run(json, put(record, field, token));
        assert.equal(result.exit, 1, `audit ${field}: ${token} admitted at ${result.assurance}`);
        assert.match(result.reasons.join('\n'), new RegExp(`audit_evidence: audit JSON value of "${field}" is not an exact integer`));
      }
    }
    assert.match(run(json, put(record, 'schema_version', '1.00000000000000000001')).reasons.join('\n'), /"schema_version" is not an exact integer/);
    const spelled = json.replace('"verify_exit_code": 0', '"verify\\u005fexit_code" : 1e-400');
    assert.match(run(`Done.\n\n\`\`\`json\n${spelled}\n\`\`\`\n`, record).reasons.join('\n'), /"verify_exit_code" is not an exact integer/);
  });

  test('exact integers keep every JSON spelling, and digits inside strings are not numbers', () => {
    const data = receipt('a'.repeat(40), 'b'.repeat(40), { audit_blockers: 0, audit_majors: 0 });
    const withMajors = (token) => parseReceipt(JSON.stringify(data).replace('"audit_majors":0', () => `"audit_majors":${token}`));
    for (const [token, value] of [
      ['0', 0], ['0.0', 0], ['0e-400', 0], ['0.000e5', 0], ['2.0', 2], ['1e2', 100], ['1.5e1', 15], ['1200e-2', 12], ['100E-2', 1],
      ['9007199254740991', Number.MAX_SAFE_INTEGER],
    ]) {
      assert.equal(withMajors(token).audit_majors, value, token);
      assert.deepEqual(schemaErrors(withMajors(token)), [], token);
    }
    for (const token of ['0.99999999999999999999', '9007199254740990.9999', '12e-400', '1200e-3000']) {
      assert.throws(() => withMajors(token), /"audit_majors" is not an exact integer/, token);
    }
    // Values that no rounding hides keep their ordinary reason.
    for (const token of ['1.5', '1e-3', '9007199254740992', '9007199254740993', '1e400', '-1']) {
      assert.match(schemaErrors(withMajors(token)).join('\n'), /audit_majors must be an integer >= 0/, token);
    }
    const quoted = { ...data, slice: '1e-400', verify_cmd: 'echo "\\": 1e-400, " 1e-400', assumptions: ['1e-400', '"audit_majors": 1e-400'] };
    assert.deepEqual(parseReceipt(JSON.stringify(quoted)), quoted);
    assert.throws(() => parseReceipt(toYaml(data).replace('verify_exit_code: 0', 'verify_exit_code: 1e-400')), /not valid strict YAML/);
  });

  test('an unquoted all-digit SHA is rejected with a hint to quote it', () => {
    const data = receipt('a'.repeat(40), 'b'.repeat(40));
    const yaml = toYaml(data).replace(`"${'a'.repeat(40)}"`, '1234567');
    assert.match(schemaErrors(parseReceipt(yaml)).join('\n'), /base_sha must be a double-quoted commit SHA/);
  });

  test('a YAML receipt must double-quote its commit IDs, whatever characters they hold', () => {
    const f = makeRepo();
    const audited = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const data = receipt(f.base, f.head, audited);
    const yaml = toYaml(data);
    const flags = ['--repo', f.repo, '--audit', writeAudit(auditRecord(f.base, f.head)), '--contributor', 'Claude Opus 5.5'];
    const run = (doc) => {
      const res = cli(['--receipt', '-', ...flags], doc);
      return { exit: res.status, ...JSON.parse(res.stdout) };
    };
    for (const doc of [yaml, JSON.stringify(data), yaml.replace('base_sha: ', '"base_sha":   '), yaml.replace(`"${f.head}"`, `"${f.head}"  # tip`)]) {
      assert.equal(run(doc).assurance, 'A3', doc);
    }
    for (const [field, sha] of [['base_sha', f.base], ['head_sha', f.head]]) {
      for (const bare of [sha, 'abcdefa', '1234567', `${sha} # "${sha}"`]) {
        const unquoted = yaml.replace(`${field}: "${sha}"`, () => `${field}: ${bare}`);
        for (const doc of [unquoted, `Done.\n\n\`\`\`yaml\n${unquoted}\`\`\`\n`, unquoted.replace(field, `"${field}"`)]) {
          const result = run(doc);
          assert.equal(result.exit, 1, `admitted at ${result.assurance}: ${doc}`);
          assert.match(result.reasons.join('\n'), new RegExp(`schema_completeness: ${field} must be a double-quoted commit SHA`));
          assert.equal(result.checks.git_boundary, 'skipped');
        }
      }
      for (const bad of [`'${sha}'`, `"${sha}`, `${sha}"`, `"${sha}" x`, `\n  - "${sha}"`, `\n  id: "${sha}"`]) {
        assert.equal(run(yaml.replace(`"${sha}"`, () => bad)).status, 'REJECTED', bad);
      }
    }
    // A quoted decoy elsewhere does not stand in for the field itself.
    const decoy = yaml.replace(`base_sha: "${f.base}"`, `base_sha: ${f.base}`).replace('assumptions: []', `assumptions:\n  - "base_sha: \\"${f.base}\\""`);
    assert.match(run(decoy).reasons.join('\n'), /base_sha must be a double-quoted commit SHA/);
  });

  test('the receipt example in the contract parses with its commit IDs quoted', () => {
    const contract = fs.readFileSync(path.resolve(path.dirname(SCRIPT), '../contracts/work-receipt.md'), 'utf8');
    const example = /^```yaml\n[\s\S]*?\n```$/m.exec(contract)[0];
    assert.deepEqual(schemaErrors(parseReceipt(example)), []);
  });

  test('parseAllowedPaths rejects an empty or invalid list', () => {
    assert.deepEqual(parseAllowedPaths('src/**, tests/*.js'), ['src/**', 'tests/*.js']);
    assert.throws(() => parseAllowedPaths(' , '), /at least one glob/);
    assert.throws(() => parseAllowedPaths('/abs/**'), /invalid glob/);
  });

  test('a malformed allowed-path list given to the evaluator is a rejection, never an exception or a wider scope', () => {
    const f = makeRepo();
    const auditPath = writeAudit(auditRecord(f.base, f.head));
    const audited = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const run = (allowed) => gate(f, audited, allowed, { auditPath, contributors: ['Claude Opus 5.5'] });
    assert.equal(run(null).assurance, 'A3', 'control: no list');
    assert.equal(run(['src/**', 'tests/**']).assurance, 'A3', 'control: a valid list');
    for (const [allowed, pattern] of [
      [['/src/**'], /git_boundary: allowed paths: invalid glob "\/src\/\*\*"/],
      [['src/**', 'tests/**', '/abs/**'], /allowed paths: invalid glob/], // the valid globs alone would admit
      [['**', '../**'], /allowed paths: invalid glob/],
      [['src/../**'], /allowed paths: invalid glob/],
      [['**', ''], /allowed paths: invalid glob/],
      [['**', null], /allowed paths: invalid glob/],
      ['src/**', /allowed paths must be a list of globs/],
      ['', /allowed paths must be a list of globs/],
      [false, /allowed paths must be a list of globs/],
      [{ 0: '**' }, /allowed paths must be a list of globs/],
    ]) {
      const result = run(allowed);
      assert.equal(result.status, 'REJECTED', JSON.stringify(allowed));
      assert.equal(result.assurance, null);
      assert.equal(result.checks.git_boundary, 'fail');
      assert.match(result.reasons.join('\n'), pattern);
    }
    // Valid lists that do not cover the change keep their reason, and an empty list covers nothing.
    for (const allowed of [['docs/**'], []]) {
      assert.deepEqual(run(allowed).reasons, ['git_boundary: outside --allowed-paths: src/a.js', 'git_boundary: outside --allowed-paths: tests/a.test.js']);
    }
    // The command line keeps its own usage diagnostic.
    const usage = cli(['--receipt', '-', '--repo', f.repo, '--allowed-paths', '/src/**'], JSON.stringify(receipt(f.base, f.head)));
    assert.equal(usage.status, 1);
    assert.match(JSON.parse(usage.stdout).reasons.join('\n'), /^usage: invalid glob "\/src\/\*\*"/);
  });

  test('CLI prints JSON and exits 0 on ADMITTED, from a file and from stdin', () => {
    const f = makeRepo();
    const yaml = toYaml(receipt(f.base, f.head));
    const file = path.join(SANDBOX, 'receipt-ok.yaml');
    fs.writeFileSync(file, yaml);

    const fromFile = cli(['--receipt', file, '--repo', f.repo, '--allowed-paths', 'src/**,tests/**']);
    assert.equal(fromFile.status, 0, fromFile.stdout + fromFile.stderr);
    assert.equal(JSON.parse(fromFile.stdout).status, 'ADMITTED');
    assert.equal(JSON.parse(fromFile.stdout).assurance, 'A1');

    const fromStdin = cli(['--receipt=-', `--repo=${f.repo}`], `Done.\n\n\`\`\`yaml\n${yaml}\`\`\`\n`);
    assert.equal(fromStdin.status, 0, fromStdin.stdout + fromStdin.stderr);
    assert.equal(JSON.parse(fromStdin.stdout).status, 'ADMITTED');
  });

  /** The CLI with stdin from a shell pipe: `producer` is a shell command that writes the file "$1". */
  function piped(producer, file, args) {
    const res = spawnSync('bash', ['-c', `${producer} | "\${@:2}"`, 'fixture', file, process.execPath, SCRIPT, '--receipt', '-', ...args],
      { encoding: 'utf8', timeout: 60000 });
    assert.ok(res.stdout, `${res.error ?? ''}${res.stderr}`);
    return { exit: res.status, ...JSON.parse(res.stdout) };
  }

  test('receipt stdin waits for a slow producer and reads past the pipe buffer', () => {
    const f = makeRepo();
    const flags = ['--repo', f.repo];
    const small = path.join(SANDBOX, 'stdin-small.json');
    const large = path.join(SANDBOX, 'stdin-large.json');
    // The passing verify result is last: a truncated or partial read could not be admitted.
    const { verify_exit_code, ...rest } = receipt(f.base, f.head);
    fs.writeFileSync(small, JSON.stringify({ ...rest, verify_exit_code }));
    fs.writeFileSync(large, JSON.stringify({ ...rest, assumptions: ['x'.repeat(400 * 1024)], verify_exit_code }));
    for (const file of [small, large]) {
      const fromFile = cli(['--receipt', file, ...flags]);
      const expected = { exit: 0, ...JSON.parse(fromFile.stdout) };
      assert.equal(expected.status, 'ADMITTED', expected.reasons.join('\n'));
      assert.deepEqual(piped('cat "$1"', file, flags), expected);
      assert.deepEqual(piped('{ sleep 2; head -c 100 "$1"; sleep 1; tail -c +101 "$1"; }', file, flags), expected);
    }
  });

  test('receipt stdin that is empty, closed or cut short is refused after its end, never admitted', () => {
    const f = makeRepo();
    const file = path.join(SANDBOX, 'stdin-cut.json');
    fs.writeFileSync(file, JSON.stringify(receipt(f.base, f.head)));
    const flags = ['--repo', f.repo];
    assert.match(piped('sleep 1', file, flags).reasons.join('\n'), /receipt is empty/);
    const cut = piped('{ head -c 100 "$1"; sleep 1; }', file, flags);
    assert.equal(cut.exit, 1);
    assert.match(cut.reasons.join('\n'), /not valid JSON/);
    const closed = spawnSync('bash', ['-c', '"$@" <&-', 'fixture', process.execPath, SCRIPT, '--receipt', '-', ...flags], { encoding: 'utf8', timeout: 60000 });
    assert.equal(closed.status, 1, closed.stdout);
    assert.equal(JSON.parse(closed.stdout).status, 'REJECTED');
  });

  test('a receipt that is not valid UTF-8 is rejected, from a file and from stdin, in YAML and JSON', () => {
    const f = makeRepo();
    const file = path.join(SANDBOX, 'receipt-bytes');
    const run = (bytes) => {
      fs.writeFileSync(file, bytes);
      const fromFile = cli(['--receipt', file, '--repo', f.repo]);
      const fromStdin = cli(['--receipt', '-', '--repo', f.repo], bytes);
      assert.equal(fromStdin.stdout, fromFile.stdout);
      assert.equal(fromStdin.status, fromFile.status);
      return { exit: fromFile.status, ...JSON.parse(fromFile.stdout) };
    };
    const data = receipt(f.base, f.head, { verify_cmd: 'node --test @@' });
    for (const text of [toYaml(data), `Done.\n\n\`\`\`yaml\n${toYaml(data)}\`\`\`\n`, JSON.stringify(data)]) {
      const withBytes = (bytes) => {
        const [head, tail] = text.split('@@');
        return Buffer.concat([Buffer.from(head), Buffer.from(bytes), Buffer.from(tail)]);
      };
      // A stray byte, Latin-1, an overlong slash, half a character, an encoded surrogate, and beyond U+10FFFF.
      for (const bytes of [[0xff], [0xe9], [0xc0, 0xaf], [0xe2, 0x82], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80]]) {
        const result = run(withBytes(bytes));
        assert.equal(result.exit, 1, `admitted "${result.verify_cmd}"`);
        assert.equal(result.assurance, null);
        assert.equal(result.verify_cmd, null);
        assert.deepEqual(result.reasons, ['schema_completeness: receipt is not valid UTF-8']);
      }
      // Valid text stays exact, including a replacement character the author wrote.
      for (const written of ['\u00e9', '\ufffd', '\u20ac', '\u{1f600}']) {
        const result = run(withBytes(Buffer.from(written)));
        assert.equal(result.exit, 0, result.reasons.join('\n'));
        assert.equal(result.verify_cmd, `node --test ${written}`);
      }
    }
    // Bytes that are not in the receipt itself are part of the same document.
    assert.equal(run(Buffer.concat([Buffer.from([0xff, 0x0a]), Buffer.from(`\`\`\`yaml\n${toYaml(data)}\`\`\`\n`)])).exit, 1);
    // Valid UTF-8 split between two reads of the pipe is still one character.
    fs.writeFileSync(file, JSON.stringify({ ...data, assumptions: ['x', '\u20ac'.repeat(100000)] }));
    assert.equal(piped('cat "$1"', file, ['--repo', f.repo]).exit, 0);
  });

  // Generous on purpose: linear work takes well under a second, the former quadratic work minutes or hours.
  const HANG_MS = 60000;
  function rejectedInTime(label, args, input) {
    const res = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', input, timeout: HANG_MS, maxBuffer: 256 * 1024 * 1024 });
    assert.equal(res.error, undefined, `${label}: ${res.error?.message}`);
    assert.equal(res.status, 1, `${label}: ${res.stderr}`);
    const result = JSON.parse(res.stdout);
    assert.equal(result.status, 'REJECTED', label);
    assert.ok(result.reasons.length > 0, label);
    return result;
  }

  test('a hostile receipt of the maximum size is rejected without repeated scans', () => {
    const f = makeRepo();
    const fill = (text) => text.repeat(Math.floor(MAX_RECEIPT_BYTES / Buffer.byteLength(text)));
    const room = MAX_RECEIPT_BYTES - 200;
    const first = '```yaml\nslice: "x"\n```\n';
    for (const [label, text] of Object.entries({
      'unclosed fences': fill('```yaml\n'),
      'unclosed tilde fences': fill('~~~json\n'),
      'one opener with a long run of spaces': `\`\`\`${' '.repeat(room)}x\n`,
      'a long run of backticks beside a receipt': `${first}${'`'.repeat(room)}\u2028`,
      'a long nesting prefix beside a receipt': `${first}${'> '.repeat(room / 2)}x`,
      'a bare value of digits': `slice: ${'1'.repeat(room)}x`,
      'a bare list item of digits': `assumptions:\n  - -${'1'.repeat(room)}x`,
      'digits after a double-quoted key': `"slice": ${'1'.repeat(room)}x`,
      'digits after a quoted key in a fence': `\`\`\`yaml\n"slice":  -${'1'.repeat(room)}x\n\`\`\`\n`,
      'digits after a key with escaped quotes': `"a\\"b\\\\": ${'1'.repeat(room)}x`,
      'digits after a quoted key in a list': `assumptions:\n  - "a # b": ${'1'.repeat(room)}x`,
      'digits after a single-quoted key': `'slice': ${'1'.repeat(room)}x`,
      'digits after an unusual space': `"slice": \u00a0${'1'.repeat(room)}x`,
      'digits in a flow list': `assumptions: [${'1'.repeat(room)}x]`,
      'digits in a list of a list': `assumptions:\n  - - ${'1'.repeat(room)}x`,
      'escaped quotes that never close': `slice: "${'\\"'.repeat(room / 2)}`,
      'escaped quotes before an escaped line separator': `slice: "${'\\"'.repeat(room / 2 - 4)}\\\u2028`,
      'many quoted keys': fill('"a": "b" "\n'),
      'one unknown field per few bytes': `{${Array.from({ length: Math.floor(room / 10) }, (_, i) => `"${i.toString(36)}":1`).join(',')}}`,
      'repeated field names': `${first}${fill('slice\n\n\n').slice(0, room)}`,
    })) {
      assert.ok(Buffer.byteLength(text) <= MAX_RECEIPT_BYTES, label);
      const result = rejectedInTime(label, ['--receipt', '-', '--repo', f.repo], text);
      assert.doesNotMatch(result.reasons[0], /maximum size/, label);
    }
  });

  test('long digits inside quotes, comments or the middle of a value stay valid in a YAML receipt', () => {
    const digits = '7'.repeat(5000);
    const data = receipt('a'.repeat(40), 'b'.repeat(40), { verify_cmd: `check ${digits} "${digits}" # ${digits}`, assumptions: [` ${digits}x`] });
    const yaml = toYaml(data);
    assert.deepEqual(parseReceipt(yaml), data);
    assert.deepEqual(parseReceipt(yaml.replace(/^(\w+):/gm, '"$1":')), data);
    assert.deepEqual(parseReceipt(yaml.replace(/^slice: .*$/m, (line) => `${line} # a comment, ${digits}x`)), data);
    assert.throws(() => parseReceipt(yaml.replace(/^slice: .*$/m, `"slice": ${digits}x`)), /100 or more digits; double-quote it/);
  });

  test('a receipt over the maximum size is rejected, and one of exactly that size is admitted', () => {
    const f = makeRepo();
    const text = JSON.stringify(receipt(f.base, f.head));
    const file = path.join(SANDBOX, 'receipt-size.json');
    for (const [size, status] of [[MAX_RECEIPT_BYTES, 0], [MAX_RECEIPT_BYTES + 1, 1], [MAX_RECEIPT_BYTES * 3, 1]]) {
      fs.writeFileSync(file, text.padEnd(size));
      for (const res of [cli(['--receipt', file, '--repo', f.repo]), piped('cat "$1"', file, ['--repo', f.repo])]) {
        const result = res.stdout ? { exit: res.status, ...JSON.parse(res.stdout) } : res;
        assert.equal(result.exit, status, `${size}: ${result.reasons.join('\n')}`);
        if (status === 1) assert.deepEqual(result.reasons, [`schema_completeness: receipt exceeds maximum size of ${MAX_RECEIPT_BYTES} bytes`]);
      }
      // The evaluator counts bytes too, whichever form it is given.
      const euros = `{"slice":"${'\u20ac'.repeat(Math.ceil(size / 3))}"}`;
      assert.throws(() => parseReceipt(euros), /exceeds maximum size/);
      assert.throws(() => parseReceipt(Buffer.from(euros)), /exceeds maximum size/);
    }
    // An endless source is cut off instead of being read to its end.
    rejectedInTime('endless file', ['--receipt', '/dev/zero', '--repo', f.repo]);
    assert.match(piped('yes', file, ['--repo', f.repo]).reasons.join('\n'), /exceeds maximum size/);
  });

  test('--allowed-paths with many wildcards decides a long path without backtracking', () => {
    const f = makeRepo();
    const run = (files, globs) => rejectedInTime(globs, ['--receipt', '-', '--repo', f.repo, '--allowed-paths', globs],
      JSON.stringify(receipt(f.base, f.head, { files_touched: ['src/a.js', 'tests/a.test.js', ...files] }))).reasons.join('\n');
    const name = `src/${'_'.repeat(250)}`;
    assert.ok(run([name], 'src/*_*_*_*_*.ts,**').includes(`listed in files_touched but not changed: ${name}`));
    assert.match(run([name], 'src/*_*_*_*_*.ts'), /outside --allowed-paths: src\/_+/);
    assert.match(run([`docs/${'-'.repeat(900000)}`], 'src/**,tests/**,docs/*-*.md'), /outside --allowed-paths: docs/);
    assert.match(run([`${'d/'.repeat(400000)}y`], 'src/**,tests/**,**/**/**/**/x'), /outside --allowed-paths: d/);
  });

  test('path matching agrees with the shared glob compiler on every small case', () => {
    const cases = [
      ['src/**', 'src/a'], ['src/**', 'src'], ['**', 'a/b/c'], ['**/a', 'a'], ['**/a', 'b/a'], ['a/**/b', 'a/b'], ['a/**/b', 'a/x/y/b'],
      ['a/**/**', 'a/b'], ['a/**/**', 'a'], ['a/*', 'a/b/c'], ['a**b', 'axxb'], ['a**b', 'a/b'], ['***', 'a'], ['***', 'a/b'], ['?', 'a'], ['?', 'ab'],
      ['a.b', 'axb'], ['[ab]', 'a'], ['[ab]', '[ab]'], ['{a,b}', 'a'], ['a+', 'aa'], ['(a|b)$^', '(a|b)$^'], ['*.{js}', 'x.{js}'], ['a', 'A'],
      ['*\u20ac', 'x\u20ac'], ['?', '\u{1f600}'], ['??', '\u{1f600}'], ['*', '.hidden'], ['a/*', 'a/b\nc'],
    ];
    const words = (letters, length) => (length === 0 ? [''] : words(letters, length - 1).flatMap((w) => [w, ...letters.map((c) => w + c)]));
    const files = [...new Set(words(['a', 'b', '/'], 5))].filter((p) => p !== '' && !p.split('/').includes(''));
    const globs = [...new Set([...words(['a', '*', '?', '/'], 4), ...['a', 'b', '*', '**', 'a*'].flatMap((x, _, all) => all.flatMap((y) => all.flatMap((z) => [`${x}/${y}/${z}`, `**/${x}/${y}/${z}`])))])]
      .filter((g) => g !== '' && !g.split('/').includes(''));
    assert.ok(files.length > 80 && globs.length > 250, `${files.length} ${globs.length}`);
    let matched = 0;
    for (const [glob, file] of [...cases, ...globs.flatMap((g) => files.map((p) => [g, p]))]) {
      const expected = globToRegExp(glob).test(file);
      matched += Number(expected);
      if (matchesGlob(glob, file) !== expected) assert.fail(`${JSON.stringify(glob)} on ${JSON.stringify(file)}: expected ${expected}`);
    }
    assert.ok(matched > 1000, String(matched));
    // A line break is an ordinary character of a name, for "**" as for "*".
    for (const glob of ['a/*', 'a/**', '**']) assert.equal(matchesGlob(glob, 'a/b\nc'), true, glob);
  });

  test('CLI exits 1 on REJECTED with exact reasons, and on usage errors', () => {
    const f = makeRepo();
    const rejected = cli(['--receipt', '-', '--repo', f.repo, '--allowed-paths', 'docs/**'], toYaml(receipt(f.base, f.head, { verify_exit_code: 3 })));
    assert.equal(rejected.status, 1);
    const out = JSON.parse(rejected.stdout);
    assert.equal(out.status, 'REJECTED');
    assert.ok(out.reasons.includes('command_proof: verify_exit_code is 3, not 0'));
    assert.ok(out.reasons.includes('git_boundary: outside --allowed-paths: src/a.js'));

    for (const args of [[], ['--receipt', path.join(SANDBOX, 'missing.yaml')], ['--receipt', '-', '--allowed-paths', ''], ['--bogus']]) {
      const res = cli(args, '');
      assert.equal(res.status, 1, args.join(' '));
      assert.equal(JSON.parse(res.stdout).status, 'REJECTED');
    }
    assert.equal(cli(['--help']).status, 0);
  });

  test('CLI supports --audit and repeatable --contributor for file and stdin receipts, and rejects duplicate/conflicting flags', () => {
    const f = makeRepo();
    const rec = receipt(f.base, f.head, {
      checks_passed: ['mechanical', 'behavioral', 'hardened'],
      audit_blockers: 0,
      audit_majors: 0,
    });
    const recFile = path.join(SANDBOX, 'receipt-audited.yaml');
    fs.writeFileSync(recFile, toYaml(rec));
    const auditFile = writeAudit(
      auditRecord(f.base, f.head, {
        contributors: ['Claude Opus 5.5', 'GPT 6.2 Astra'],
        reviewer: 'Gemini 4 Neon',
        cross_family: true,
      }),
    );

    const fromFile = cli([
      '--receipt', recFile,
      '--repo', f.repo,
      '--audit', auditFile,
      '--contributor', 'Claude Opus 5.5',
      '--contributor', 'gpt-6-2-astra-high',
    ]);
    assert.equal(fromFile.status, 0, fromFile.stdout + fromFile.stderr);
    const outFile = JSON.parse(fromFile.stdout);
    assert.equal(outFile.status, 'ADMITTED');
    assert.equal(outFile.assurance, 'A3');
    assert.equal(outFile.audit.reviewer, 'Gemini 4 Neon');
    assert.deepEqual(outFile.contributors, ['Claude Opus 5.5', 'gpt-6-2-astra-high']);

    const fromStdin = cli(
      [
        '--receipt=-',
        `--repo=${f.repo}`,
        `--audit=${auditFile}`,
        '--contributor=GPT 6.2 Astra',
        '--contributor=claude-5-5-opus (xhigh)',
      ],
      JSON.stringify(rec),
    );
    assert.equal(fromStdin.status, 0, fromStdin.stdout + fromStdin.stderr);
    const outStdin = JSON.parse(fromStdin.stdout);
    assert.equal(outStdin.status, 'ADMITTED');
    assert.equal(outStdin.assurance, 'A3');

    // Duplicate and conflicting CLI flags must be rejected.
    const badArgSets = [
      [['--receipt', recFile, '--receipt', recFile, '--repo', f.repo], /duplicate flag "--receipt"/],
      [['--receipt', recFile, '--repo', f.repo, `--repo=${f.repo}`], /duplicate flag "--repo"/],
      [['--receipt', recFile, '--repo', f.repo, '--allowed-paths', 'src/**', '--allowed-paths', 'tests/**'], /duplicate flag "--allowed-paths"/],
      [['--receipt', recFile, '--repo', f.repo, '--audit', auditFile, `--audit=${auditFile}`], /duplicate flag "--audit"/],
      [['--receipt', recFile, '--repo', f.repo, '--audit', '-'], /separate regular file, not stdin/],
      [['--receipt', recFile, '--repo', f.repo, '--audit', recFile], /--audit must be separate from --receipt/],
      [['--receipt', recFile, '--help'], /cannot be combined/],
      [['--receipt', '', '--repo', f.repo], /--receipt needs a non-empty value/],
      [['--receipt', recFile, '--repo', ''], /--repo needs a non-empty value/],
      [['--receipt', recFile, '--repo', f.repo, '--audit', ''], /--audit needs a non-empty value/],
      [['--receipt', recFile, '--repo', f.repo, '--contributor', '   '], /--contributor needs a non-empty identity/],
      [['--receipt', recFile, '--repo', f.repo, '--contributor'], /--contributor needs a value/],
      [['--receipt', recFile, '--repo', f.repo, '--contributor', '--audit'], /malformed or ambiguous/],
    ];
    for (const [args, pattern] of badArgSets) {
      const res = cli(args, '');
      assert.equal(res.status, 1, `expected exit 1 for ${args.join(' ')}`);
      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.status, 'REJECTED');
      assert.match(parsed.reasons.join('\n'), pattern, args.join(' '));
    }
  });
});

describe('contributor identity matching and validation', () => {
  test('sameContributor matches spelling, version order, provider prefix, and DEC-037 effort markers', () => {
    for (const effort of ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultrathink']) {
      assert.equal(sameContributor('Gemini 4 Neon', `gemini-4-neon-${effort}`), true, effort);
      assert.equal(sameContributor(`Gemini 4 Neon (${effort})`, 'gemini_4_neon'), true, effort);
    }
    assert.equal(sameContributor('Gemini 4 Neon', 'Gemini_4_Neon_HIGH'), true);
    assert.equal(sameContributor('Gemini 4 Neon', 'gemini-4-neon-high-high'), true);
    assert.equal(sameContributor('Claude Opus 5.5', 'claude-5-5-opus-ultrathink'), true);
    assert.equal(sameContributor('GPT 6.2 Astra', 'openai/gpt-6.2-astra-medium'), true);
    assert.equal(sameContributor('Cursor Grok 4.7', 'grok-4-7-low'), true);

    assert.equal(sameContributor('Model 5.2 Alpha high', 'Model 2.5 Alpha high'), false, 'version order preserved');
    assert.equal(sameContributor('Model 5.2 Alpha high', 'Model 5.2 Alphahigh'), false, 'whole-word effort only');
    assert.equal(sameContributor('Gemini 4 Neon', 'Gemini 4 Carbon'), false);
    assert.equal(sameContributor('Gemini 4 Neon', 'Neon'), false);
    assert.equal(sameContributor('high', 'low'), false);
    assert.equal(sameContributor('high', 'high'), false, 'effort-only string is not a model identity');
    assert.equal(sameContributor('4 high', '4'), false);
    assert.equal(sameContributor('', ''), false);
    assert.equal(sameContributor(null, 'Gemini 4 Neon'), false);
  });

  test('explicit version components separate authors but never clear a reviewer', () => {
    for (const [a, b] of [
      ['Violet 1.21', 'Violet 12.1'], ['Violet 1.21', 'violet-12-1-high'], ['1.21 Violet', 'acme/violet-12.1'],
      ['Violet 1.21', 'Violet 121'], ['GPT 6.2 Sol', 'gpt62sol'],
    ]) {
      assert.equal(sameContributor(a, b), false, `${a} / ${b}`);
      assert.equal(sameContributor(b, a), false, `${b} / ${a}`);
      assert.deepEqual(validateContributors([a, b]), [a, b]);
    }
    for (const [a, b] of [['Violet 1.21', 'Violet 12.1'], ['Violet 1.21', 'Violet 121'], ['GPT 6.2 Sol', 'gpt62sol high'], ['Claude Opus 5.5', 'claudeopus55'], ['Violet 4', 'Violet 04']]) {
      assert.equal(contributorConflict(a, b), true, `${a} / ${b}`);
      assert.equal(contributorConflict(b, a), true, `${b} / ${a}`);
    }
    for (const [a, b] of [['Violet 1.21', 'violet_1_21-xhigh'], ['Acme Violet 1.21', 'acme-1-21-violet'], ['Acme Violet 1.21', 'acme/violet-1.21'], ['Violet 4 2025-09-29', 'violet-4-20250929']]) {
      assert.equal(sameContributor(a, b), true, `${a} / ${b}`);
    }
  });

  test('names outside printable ASCII are refused, never normalized into another name', () => {
    const control = /must not contain control or invisible formatting characters/;
    const foreign = /outside printable ASCII and cannot be verified/;
    for (const [name, reason] of [
      ['Vio\u200blet 4', control], ['Vio\u200dlet 4', control], ['Vio\u00adlet 4', control], ['Violet 4\u2060', control],
      ['\ufeffViolet 4', control], ['Violet 4\u009b2K', control], ['Violet 4\u0085', control], ['Violet \u202e4', control],
      ['Violet\u2028 4', control], ['Violet 4\u001b[2K', control], ['Violet\t4', control],
      ['V\u0456olet 4', foreign], ['\uff36iolet 4', foreign], ['Violet \uff14.1', foreign], ['Viol\u00e9t 4', foreign],
      ['Viole\u0301t 4', foreign], ['Violet\u00a04', foreign], ['\u00a0Violet 4', foreign], ['Vio\u3164let 4', foreign],
    ]) {
      const shown = JSON.stringify(name);
      let message = null;
      try { validateContributors([name]); } catch (err) { message = err.message; }
      assert.match(message ?? 'accepted', reason, shown);
      assert.match(message, /^[\x20-\x7e]+$/, 'the refusal never repeats the character');
      for (const other of [name, 'Violet 4', 'Nova 7']) {
        assert.equal(sameContributor(name, other), false, `${shown} is no proof of authorship`);
        assert.equal(sameContributor(other, name), false);
        assert.equal(contributorConflict(name, other), true, `${shown} cannot be shown independent`);
        assert.equal(contributorConflict(other, name), true);
      }
    }
  });

  test('validateContributors accepts empty or distinct lists and throws on malformed, ambiguous, or duplicate identities', () => {
    assert.deepEqual(validateContributors([]), []);
    assert.deepEqual(validateContributors(['Claude Opus 5.5', 'GPT 6.2 Astra']), ['Claude Opus 5.5', 'GPT 6.2 Astra']);
    assert.deepEqual(validateContributors(['  openai/gpt-6.2-astra  ']), ['openai/gpt-6.2-astra']);

    assert.throws(() => validateContributors(null), /must be a list/);
    assert.throws(() => validateContributors('Claude Opus 5.5'), /must be a list/);

    for (const bad of [
      '',
      '   ',
      'Model A\nModel B',
      'Model\tA',
      'Model\0A',
      'Model A, Model B',
      'Model A; Model B',
      'Model A | Model B',
      'Model A / Model B',
      '<author identity>',
      'Model *',
      '---',
      '12345',
      'high',
      'low-high',
      '4 high',
      'unknown',
      'unknown-high',
      'none',
      'null',
      'N/A',
      'TBD',
      'self',
      '--flag',
      'a'.repeat(161),
      42,
    ]) {
      assert.throws(() => validateContributors([bad]), `expected throw for ${JSON.stringify(bad)}`);
    }

    assert.throws(() => validateContributors(['Claude Opus 5.5', 'Claude Opus 5.5']), /duplicate contributor/);
    assert.throws(() => validateContributors(['Gemini 4 Neon', 'gemini-4-neon-high']), /duplicate contributor/);
    assert.throws(() => validateContributors(['Claude Opus 5.5', 'claude-5-5-opus (xhigh)']), /duplicate contributor/);
  });

  test('validates supplied contributors even without an audit file', () => {
    const f = makeRepo();
    const malformed = gate(f, {}, null, { contributors: ['Model A, Model B'] });
    assert.equal(malformed.status, 'REJECTED');
    assert.equal(malformed.assurance, null);
    assert.match(malformed.reasons.join('\n'), /audit_evidence:.*malformed or ambiguous/);

    const duplicate = gate(f, {}, null, { contributors: ['Gemini 4 Neon', 'gemini-4-neon-xhigh'] });
    assert.equal(duplicate.status, 'REJECTED');
    assert.match(duplicate.reasons.join('\n'), /audit_evidence:.*duplicate contributor/);
  });
});

describe('audit evidence trust boundary and hardened checks', () => {
  const rejects = (result, pattern) => {
    assert.equal(result.status, 'REJECTED');
    assert.equal(result.assurance, null);
    assert.equal(result.audit, null);
    assert.equal(result.audit_blockers, null);
    assert.equal(result.audit_majors, null);
    assert.match(result.reasons.join('\n'), pattern);
  };

  test('rejects missing, unknown, and wrongly typed audit fields', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };

    for (const field of AUDIT_FIELDS) {
      const data = auditRecord(f.base, f.head);
      delete data[field];
      rejects(
        gate(f, recOverrides, null, { auditPath: writeAudit(data), contributors: ['Claude Opus 5.5'] }),
        new RegExp(`audit_evidence: missing field "${field}"`),
      );
    }

    const withUnknown = writeAudit({ ...auditRecord(f.base, f.head), extra: 'nope' });
    rejects(gate(f, recOverrides, null, { auditPath: withUnknown, contributors: ['Claude Opus 5.5'] }), /unknown field "extra"/);

    const withProto = writeAudit(`{"__proto__":{},"schema_version":1,"base_sha":"${f.base}","head_sha":"${f.head}","verified_head":"${f.head}","contributors":["Claude Opus 5.5"],"reviewer":"Gemini 4 Neon","fresh_context":true,"verdict":"APPROVE","audit_blockers":0,"audit_majors":0,"cross_family":true}`);
    rejects(gate(f, recOverrides, null, { auditPath: withProto, contributors: ['Claude Opus 5.5'] }), /unknown field "__proto__"/);

    const badVariants = [
      [{ schema_version: 2 }, /schema_version must be 1/],
      [{ schema_version: '1' }, /schema_version must be 1/],
      [{ base_sha: f.base.slice(0, 12) }, /base_sha must be a full lowercase commit SHA/],
      [{ head_sha: f.head.toUpperCase() }, /head_sha must be a full lowercase commit SHA/],
      [{ verified_head: f.head.slice(0, 12) }, /verified_head must be a full lowercase commit SHA/],
      [{ contributors: [] }, /contributors must be a non-empty list/],
      [{ contributors: ['unknown'] }, /ambiguous/],
      [{ reviewer: 'high' }, /malformed or ambiguous/],
      [{ fresh_context: false }, /fresh_context must be true/],
      [{ fresh_context: 'true' }, /fresh_context must be true/],
      [{ verdict: 'APPROVED' }, /verdict must be "APPROVE" or "CHANGES_REQUESTED"/],
      [{ audit_blockers: -1 }, /audit_blockers must be a nonnegative safe integer/],
      [{ audit_majors: 1.5 }, /audit_majors must be a nonnegative safe integer/],
      [{ audit_blockers: '0' }, /audit_blockers must be a nonnegative safe integer/],
      [{ cross_family: 'true' }, /cross_family must be a boolean/],
    ];
    for (const [override, pattern] of badVariants) {
      const file = writeAudit(auditRecord(f.base, f.head, override));
      rejects(gate(f, recOverrides, null, { auditPath: file, contributors: ['Claude Opus 5.5'] }), pattern);
    }
  });

  test('rejects inconsistent verdict/counts and receipt-vs-audit count mismatches', () => {
    const f = makeRepo();
    const approveWithBlocker = writeAudit(auditRecord(f.base, f.head, { verdict: 'APPROVE', audit_blockers: 1, audit_majors: 0 }));
    rejects(
      gate(f, { checks_passed: ['mechanical', 'behavioral'], audit_blockers: 1, audit_majors: 0 }, null, {
        auditPath: approveWithBlocker,
        contributors: ['Claude Opus 5.5'],
      }),
      /verdict "APPROVE" is inconsistent with audit_blockers/,
    );

    const changesWithZero = writeAudit(auditRecord(f.base, f.head, { verdict: 'CHANGES_REQUESTED', audit_blockers: 0, audit_majors: 0 }));
    rejects(
      gate(f, { checks_passed: ['mechanical', 'behavioral'], audit_blockers: 0, audit_majors: 0 }, null, {
        auditPath: changesWithZero,
        contributors: ['Claude Opus 5.5'],
      }),
      /verdict "CHANGES_REQUESTED" requires at least one open Blocker or Major/,
    );

    const cleanAudit = writeAudit(auditRecord(f.base, f.head, { audit_blockers: 0, audit_majors: 0 }));
    rejects(
      gate(f, { checks_passed: ['mechanical', 'behavioral'], audit_blockers: null, audit_majors: null }, null, {
        auditPath: cleanAudit,
        contributors: ['Claude Opus 5.5'],
      }),
      /receipt audit_blockers and audit_majors must be integer counts matching the supplied audit/,
    );

    rejects(
      gate(f, { checks_passed: ['mechanical', 'behavioral'], audit_blockers: 0, audit_majors: 1 }, null, {
        auditPath: cleanAudit,
        contributors: ['Claude Opus 5.5'],
      }),
      /receipt audit_majors \(1\) does not match audit \(0\)/,
    );
  });

  test('rejects stale audits and mismatched base_sha, head_sha, or verified_head', () => {
    const f = makeRepo();
    const staleAudit = writeAudit(auditRecord(f.base, f.head));

    write(f.repo, 'src/a.js', 'export const a = 3;\n');
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'post-audit edit');
    const head2 = git(f.repo, 'rev-parse', 'HEAD');

    const resStale = evaluateReceipt({
      receiptText: JSON.stringify(
        receipt(f.base, head2, {
          checks_passed: ['mechanical', 'behavioral', 'hardened'],
          audit_blockers: 0,
          audit_majors: 0,
        }),
      ),
      repo: f.repo,
      auditPath: staleAudit,
      contributors: ['Claude Opus 5.5'],
    });
    rejects(resStale, /audit head_sha .* does not match receipt head_sha/);

    const wrongVerifiedHead = writeAudit(auditRecord(f.base, head2, { verified_head: f.head }));
    rejects(
      evaluateReceipt({
        receiptText: JSON.stringify(
          receipt(f.base, head2, {
            checks_passed: ['mechanical', 'behavioral', 'hardened'],
            audit_blockers: 0,
            audit_majors: 0,
          }),
        ),
        repo: f.repo,
        auditPath: wrongVerifiedHead,
        contributors: ['Claude Opus 5.5'],
      }),
      /verified_head .* does not match head_sha/,
    );

    const wrongBase = writeAudit(auditRecord(f.head, head2));
    rejects(
      evaluateReceipt({
        receiptText: JSON.stringify(
          receipt(f.base, head2, {
            checks_passed: ['mechanical', 'behavioral'],
            audit_blockers: 0,
            audit_majors: 0,
          }),
        ),
        repo: f.repo,
        auditPath: wrongBase,
        contributors: ['Claude Opus 5.5'],
      }),
      /audit base_sha .* does not match receipt base_sha/,
    );
  });

  test('rejects missing contributor roster, roster mismatch, ambiguous bijection, and reviewer/contributor alias overlap', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral'], audit_blockers: 0, audit_majors: 0 };
    const cleanAudit = writeAudit(auditRecord(f.base, f.head, { contributors: ['Claude Opus 5.5', 'GPT 6.2 Astra'], reviewer: 'Gemini 4 Neon' }));

    // Audited submission without --contributor
    rejects(gate(f, recOverrides, null, { auditPath: cleanAudit, contributors: [] }), /requires at least one --contributor/);

    // Missing contributor in supplied roster
    rejects(gate(f, recOverrides, null, { auditPath: cleanAudit, contributors: ['Claude Opus 5.5'] }), /audit contributor "GPT 6.2 Astra" is missing from supplied contributors/);

    // Extra contributor in supplied roster
    rejects(
      gate(f, recOverrides, null, { auditPath: cleanAudit, contributors: ['Claude Opus 5.5', 'GPT 6.2 Astra', 'Claude Sonnet 5.5'] }),
      /supplied contributor "Claude Sonnet 5.5" is missing from audit contributors/,
    );

    // Ambiguous many-to-one mapping via provider prefix must be rejected.
    const prefixAudit = writeAudit(auditRecord(f.base, f.head, { contributors: ['Model 4 Alpha'], reviewer: 'Beta 2' }));
    rejects(
      gate(f, recOverrides, null, { auditPath: prefixAudit, contributors: ['Acme Model 4 Alpha', 'Zeta Model 4 Alpha'] }),
      /ambiguously matches multiple supplied contributors/,
    );

    for (const alias of ['Claude','Claude Opus','Opus','opus','Opus 5','claude-opus-5-5-thinking','Claude Opus 5.5 Preview','opus-5-5-preview']) {
      if (!/\d/.test(alias)) assert.throws(() => validateContributors(['Claude Opus 5.5', alias]));
      const auditPath = writeAudit(auditRecord(f.base, f.head, { reviewer: alias, contributors: ['Claude Opus 5.5'] }));
      rejects(gate(f, recOverrides, null, { auditPath, contributors: ['Claude Opus 5.5'] }), /ambiguous|reviewer != builder/);
    }

    // Reviewer overlap via exact match, effort alias, version reorder, and provider prefix.
    for (const reviewerAlias of [
      'Claude Opus 5.5',
      'claude-opus-5-5-high',
      'Claude 5.5 Opus (xhigh)',
      'anthropic/claude-opus-5-5-ultrathink',
      'gpt-6-2-astra-medium',
    ]) {
      const overlapAudit = writeAudit(
        auditRecord(f.base, f.head, { contributors: ['Claude Opus 5.5', 'GPT 6.2 Astra'], reviewer: reviewerAlias }),
      );
      rejects(
        gate(f, recOverrides, null, { auditPath: overlapAudit, contributors: ['Claude Opus 5.5', 'GPT 6.2 Astra'] }),
        /reviewer != builder/,
      );
    }
  });

  test('rejects a roster that differs from the audit only in version components, in receipt and gate modes', () => {
    const f = makeRepo();
    const body = JSON.stringify(receipt(f.base, f.head, { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 }));
    const auditFile = writeAudit(auditRecord(f.base, f.head, { contributors: ['Violet 12.1'] }));
    const gateScript = path.resolve(path.dirname(SCRIPT), 'rc-cli.mjs');
    const run = (contributor) => {
      const flags = ['--receipt', '-', '--repo', f.repo, '--audit', auditFile, '--contributor', contributor];
      const direct = cli(flags, body);
      const viaGate = spawnSync(process.execPath, [gateScript, 'gate', ...flags, '--home', process.env.HOME,
        '--rcstack-home', path.join(process.env.HOME, '.rcstack'), '--json'], { encoding: 'utf8', input: body });
      return { direct, viaGate };
    };
    for (const same of ['Violet 12.1', 'violet-12-1-high']) {
      const { direct, viaGate } = run(same);
      assert.equal(direct.status, 0, direct.stdout);
      assert.equal(JSON.parse(direct.stdout).assurance, 'A3');
      assert.equal(viaGate.status, 0, viaGate.stdout + viaGate.stderr);
    }
    for (const other of ['Violet 1.21', 'violet-1-21-high', 'Violet 121']) {
      const { direct, viaGate } = run(other);
      assert.equal(direct.status, 1, `${other}: ${direct.stdout}`);
      const { reasons } = JSON.parse(direct.stdout);
      assert.ok(reasons.includes(`audit_evidence: supplied contributor "${other}" is missing from audit contributors`), reasons.join('\n'));
      assert.ok(reasons.includes('audit_evidence: audit contributor "Violet 12.1" is missing from supplied contributors'), reasons.join('\n'));
      assert.equal(viaGate.status, 1, `${other}: ${viaGate.stdout}`);
      assert.match(viaGate.stdout, /is missing from audit contributors/);
    }
  });

  test('rejects a reviewer or author name with invisible, control or look-alike characters', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const run = (reviewer, contributor = 'Violet 4', audited = contributor) => gate(f, recOverrides, null, {
      auditPath: writeAudit(auditRecord(f.base, f.head, { contributors: [audited], reviewer })), contributors: [contributor],
    });
    assert.equal(run('Nova 7').assurance, 'A3', 'control');
    for (const name of ['Vio\u200blet 4', 'Vio\u00adlet 4', 'V\u0456olet 4', '\uff36iolet 4', 'Viol\u00e9t 4', 'Nova 7\u009b2K', 'Nova 7 \u202e4']) {
      rejects(run(name), /audit_evidence: reviewer identity (?:must not contain control|contains a character outside)/);
      rejects(run('Nova 7', name), /audit_evidence: contributor identity (?:must not contain control|contains a character outside)/);
      rejects(run('Nova 7', 'Violet 4', name), /audit_evidence: audit contributor identity (?:must not contain control|contains a character outside)/);
    }
    rejects(run('Violet 04'), /reviewer != builder/);
  });

  test('modelIdentityError judges one name as the gate does, and never repeats an identifier', () => {
    const shipped = fs.readFileSync(path.resolve(path.dirname(SCRIPT), '../profiles/rcstack-main.yaml'), 'utf8');
    const bound = [...shipped.matchAll(/^ {4}model: "(.*)"$/gm)].map((m) => m[1]);
    assert.equal(bound.length, 8);
    const gate = (name) => evaluateReceipt({ receiptText: '', repo: SANDBOX, contributors: [name] }).reasons.filter((r) => r.startsWith('audit_evidence: '));
    for (const name of [...bound, 'openai/gpt-6.2-astra', 'gemini-4-neon-high', 'Gemma 3 27B', '  Claude Opus 5.5  ', 'reviewer 1']) {
      assert.equal(modelIdentityError(name), null, name);
      assert.deepEqual(gate(name), [], name);
    }
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    const digits = '12345678-1234-1234-1234-123456789012';
    const refused = {
      'model identity contains a character outside printable ASCII and cannot be verified': ['\u901a\u4e49 4', 'Cl\u0430ude Opus 5.5', `\u901a\u4e49 ${uuid}`],
      'model identity must not contain control or invisible formatting characters': ['Claude Opus\u200b 5.5', 'Claude\n5'],
      'model identity must not be empty': ['', '  '],
      'model identity must be a string': [null, undefined, 5, ['Claude Opus 5.5']],
      'model identity contains an opaque identifier; name the model and its version only': [
        uuid, digits, `Claude Opus 5.5 ${uuid}`, `${uuid}?`, `Atlas ${uuid}, 4`, 'Atlas 0x1f', '0x1f', 'Atlas 0X1F', 'Atlas 0x1f?', 'Atlas 3f2a9c1b'],
    };
    for (const [reason, names] of Object.entries(refused)) {
      for (const name of names) {
        // An identifier is reported first in a plain ASCII name; no reason repeats one either way.
        const actual = modelIdentityError(name);
        if (name !== `\u901a\u4e49 ${uuid}`) assert.equal(actual, reason, JSON.stringify(name));
        assert.doesNotMatch(String(actual), /550e8400|12345678|0x1f|3f2a9c1b/i);
        assert.notDeepEqual(gate(name), [], JSON.stringify(name));
      }
    }
    for (const [name, reason] of [['?', 'is malformed or ambiguous'], ['Claude Opus', 'is malformed or ambiguous'], ['5.5', 'is malformed or ambiguous'],
      ['v1', 'names no model; give the model name and its version'], ['high 4', 'names no model; give the model name and its version'], ['openai 1', 'names no model; give the model name and its version'],
      ['unknown 1', 'is a numbered placeholder, not a versioned model name']]) {
      assert.equal(modelIdentityError(name), `model identity "${name}" ${reason}`);
      assert.equal(modelIdentityError(name, 'reviewer'), `reviewer identity "${name}" ${reason}`);
      assert.notDeepEqual(gate(name), [], name);
    }
  });
  test('an opaque identifier or a numbered placeholder is no reviewer or author evidence', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const run = (reviewer, contributor = 'Violet 4', audited = contributor) => gate(f, recOverrides, null, {
      auditPath: writeAudit(auditRecord(f.base, f.head, { contributors: [audited], reviewer })), contributors: [contributor],
    });
    const uuid = '3f2b8c1e-9d4a-4c7b-8e21-a1b2c3d4e5f6';
    const opaque = [
      uuid, uuid.toUpperCase(), uuid.replaceAll('-', ''), uuid.replaceAll('-', '_'), uuid.replaceAll('-', ' '), `openai/${uuid}`,
      `urn:uuid:${uuid}`, `session-2:${uuid}`, `conn${uuid}`, `agent 7 (${uuid})`, uuid.slice(0, 23),
      `Violet ${uuid}`, `Nova 7 (session ${uuid})`, `${uuid} Violet 4`, 'nova-7-abcdef12',
      '9f1c2ab77d0e4c1f8a3b5d6e7f8091a2b3c4d5e6', '9f1c2ab7', 'azure/9f1c2ab7', '01arz3ndektsv4rrffq69g5fav', 'req_011CaBcDeFgHiJkLmNoPq',
    ];
    const numbered = [
      'unknown 2', 'unknown2', 'Unknown-3-high', 'unknown high 2', 'openai/unknown-2', 'unknown model 2', 'Unknown Reviewer 1',
      'UnknownModel 2', 'unknown (v2)', 'unknown mini 4', 'N/A 1', 'n.a. 1', 'TBD 1', 'todo-1', 'none 0', 'null 1', 'anonymous reviewer 3',
      'redacted 4.5', 'default 1', 'auto 2', 'self 1', 'undefined 1', 'placeholder 1',
    ];
    for (const name of [...opaque, ...numbered]) {
      const reason = opaque.includes(name) ? 'identity contains an opaque identifier' : 'identity ".*" is a numbered placeholder, not a versioned model name';
      const asReviewer = run(name);
      rejects(asReviewer, new RegExp(`audit_evidence: reviewer ${reason}`));
      if (opaque.includes(name)) assert.doesNotMatch(asReviewer.reasons.filter((m) => /opaque/.test(m)).join('\n'), /abcdef12|[0-9a-f]{8}|011C|01arz/i, 'that reason never repeats the identifier');
      const asAuthor = run('Nova 7', name);
      rejects(asAuthor, new RegExp(`audit_evidence: contributor ${reason}`));
      assert.deepEqual(asAuthor.contributors, []);
      rejects(run('Nova 7', 'Violet 4', name), new RegExp(`audit_evidence: audit contributor ${reason}`));
      const unaudited = gate(f, {}, null, { contributors: [name] });
      rejects(unaudited, new RegExp(`audit_evidence: contributor ${reason}`));
    }
  });

  test('a version beside only provider, effort, mode, tier or tag words, or a 0x number, names no model', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const run = (reviewer, contributor = 'Violet 4', audited = contributor) => gate(f, recOverrides, null, {
      auditPath: writeAudit(auditRecord(f.base, f.head, { contributors: [audited], reviewer })), contributors: [contributor],
    });
    const { wrappers, efforts, modes, tags, tiers } = IDENTITY_WORDS;
    // "codex" is a wrapper and also a model family, as in "Codex 5".
    const listed = [...wrappers.filter((w) => w !== 'codex'), ...efforts, ...modes, ...tags, ...tiers];
    const nameless = ['v1', 'v2.0', 'v1 high', 'high 1', 'preview 1', 'free 1', 'mini 1', 'openai 1', 'openai/mini-1', 'aws high preview 2', '1 v', 'Pro 4 (high)'];
    const numbers = ['0xdeadbeef', '0x12345678', '0x550e8400e29b', '0XDEADBEEF', '0x1f', 'Violet 4 0xdeadbeef', 'openai/0xdeadbeef', 'conn0xdeadbeef'];
    for (const name of [...nameless, ...numbers]) {
      const reason = numbers.includes(name) ? 'contains an opaque identifier' : 'names no model';
      rejects(run(name), new RegExp(`audit_evidence: reviewer identity .*${reason}`));
      rejects(run('Nova 7', name), new RegExp(`audit_evidence: contributor identity .*${reason}`));
      rejects(run('Nova 7', 'Violet 4', name), new RegExp(`audit_evidence: audit contributor identity .*${reason}`));
      rejects(gate(f, {}, null, { contributors: [name] }), new RegExp(`audit_evidence: contributor identity .*${reason}`));
    }
    const refused = (name) => evaluateReceipt({ receiptText: '', repo: f.repo, contributors: [name] }).reasons.some((m) => m.startsWith('audit_evidence:'));
    for (const word of listed) {
      for (const name of [`${word} 1`, `${word}-2`, `openai/${word}-3`, `v4 ${word}`]) assert.ok(refused(name), name);
      assert.ok(!refused(`Violet 4 ${word}`), `a real name keeps the label valid beside "${word}"`);
    }
  });

  test('versioned names stay valid beside date stamps, providers, placeholders and ordinary words', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const shipped = fs.readFileSync(path.resolve(path.dirname(SCRIPT), '../profiles/rcstack-main.yaml'), 'utf8');
    const bound = [...new Set([...shipped.matchAll(/^ {4}model: "([^"]+)"$/gm)].map((m) => m[1]))];
    assert.ok(bound.length >= 8);
    for (const name of [
      ...bound, 'o3', 'openai/o3', 'gpt62sol', 'Codex 5', 'unknown Codex 5', 'reviewer 1', 'Reader 2',
      'independent 1', 'us.anthropic.claude-sonnet-4-5-20250929-v1:0', 'vertex/claude-sonnet-4-5@20250929', 'Llama 3 70B',
      'arn:aws:bedrock:us-east-1:123456789012:nova-7', 'Nova 7 (unknown effort)', 'Auto Violet 7', 'ada-002', 'DeepSeek 4 Coder',
    ]) {
      const result = gate(f, recOverrides, null, {
        auditPath: writeAudit(auditRecord(f.base, f.head, { contributors: ['Zinnia 99'], reviewer: name })), contributors: ['Zinnia 99'],
      });
      assert.equal(result.assurance, 'A3', `${name}: ${result.reasons.join('\n')}`);
      assert.equal(result.audit.reviewer, name);
      assert.equal(gate(f, {}, null, { contributors: [name] }).assurance, 'A1', name);
    }
  });

  test('task history that already holds such a label can still be read, but earns no new credit', () => {
    const f = makeRepo();
    const dir = fs.mkdtempSync(path.join(SANDBOX, 'state-'));
    const runtime = path.join(dir, 'runtime');
    const claim = path.join(dir, 'receipt.json');
    fs.writeFileSync(claim, JSON.stringify(receipt(f.base, f.head, { checks_passed: ['mechanical', 'behavioral'], audit_blockers: 0, audit_majors: 0 })));
    const state = (...args) => spawnSync(process.execPath, [path.resolve(path.dirname(SCRIPT), 'rc-state.mjs'), ...args,
      '--repo', f.repo, '--runtime-dir', runtime], { encoding: 'utf8' });
    const admit = (rev, reviewer) => state('transition', '--expected-rev', String(rev), '--admit-receipt', claim,
      '--audit', writeAudit(auditRecord(f.base, f.head, { reviewer }), dir), '--contributor', 'Claude Opus 5.5');
    assert.equal(state('init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--base-sha', f.base, '--goal', 'gate').status, 0);
    assert.equal(admit(1, 'Nova 7').status, 0);
    // Rewrite the committed state as an earlier release could have left it.
    const rel = git(runtime, 'ls-files', 'state');
    const file = path.join(runtime, rel);
    const bytes = fs.readFileSync(file, 'utf8').replaceAll('Nova 7', 'unknown 2');
    assert.match(bytes, /unknown 2/);
    fs.writeFileSync(file, bytes);
    git(runtime, 'commit', '-qam', 'legacy label');
    const before = git(runtime, 'rev-parse', 'HEAD');
    const shown = state('show', '--json');
    assert.equal(shown.status, 0, shown.stderr);
    assert.equal(JSON.parse(shown.stdout).audit.reviewer, 'unknown 2');
    const refused = admit(2, 'unknown 2');
    assert.equal(refused.status, 1, refused.stdout);
    assert.match(refused.stderr, /RECEIPT_REJECTED[\s\S]*reviewer identity "unknown 2" is a numbered placeholder/);
    assert.equal(git(runtime, 'rev-parse', 'HEAD'), before);
    assert.equal(fs.readFileSync(file, 'utf8'), bytes);
  });

  test('rejects a reviewer that is a contributor under another provider or harness label', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const run = (contributors, reviewer) => gate(f, recOverrides, null, {
      auditPath: writeAudit(auditRecord(f.base, f.head, { contributors, reviewer })), contributors,
    });
    for (const [a, b] of [
      ['openai/gpt-6.2-astra', 'azure/gpt-6.2-astra'],
      ['openai/gpt-6.2-astra', 'azure/gpt-6-2-astra-high'],
      ['openai/gpt-6.2', 'azure/gpt-6.2'],
      ['openai/gpt-5-mini', 'azure/gpt-5-mini'],
      ['Claude Sonnet 4.5', 'Sonnet 4.5 (Claude Code)'],
      ['Claude Sonnet 4.5', 'claude-code:sonnet-4.5'],
      ['Claude Sonnet 4.5 (Copilot)', 'Sonnet 4.5 (Cursor)'],
      ['bedrock/claude-opus-5-5[1m]', 'vertex/claude-opus-5.5[1m]'],
      ['us.anthropic.claude-sonnet-4-5-20250929-v1:0', 'vertex/claude-sonnet-4-5@20250929'],
      ['us.anthropic.claude-sonnet-4-5-v1:0', 'eu.anthropic.claude-sonnet-4-5'],
      ['openrouter/anthropic/claude-opus-5.5:free', 'azure/claude-opus-5.5'],
      ['azure/gpt-62-astra', 'openai/gpt-6.2-astra'],
      ['Acme GPT 6.2 Astra', 'Zeta GPT 6.2 Astra'],
      ['OpenAI GPT 6.2', 'Azure GPT 6.2'],
      ['Cursor Sonnet 4.5', 'Claude Sonnet 4.5'],
    ]) {
      for (const [builder, reviewer] of [[a, b], [b, a]]) {
        const result = run([builder], reviewer);
        assert.equal(result.status, 'REJECTED', `${reviewer} reviewed ${builder} at ${result.assurance}`);
        assert.match(result.reasons.join('\n'), /reviewer != builder/);
      }
    }
    // Both labels stay in the roster as separate coauthors (DEC-057), and a real third model reviews them.
    const coauthors = ['openai/gpt-6.2-astra', 'azure/gpt-6.2-astra'];
    assert.deepEqual(validateContributors(coauthors), coauthors);
    const reviewed = run(coauthors, 'google/gemini-4-neon');
    assert.equal(reviewed.assurance, 'A3', reviewed.reasons.join('\n'));
    assert.deepEqual(reviewed.contributors, coauthors);
  });

  test('version digits, tags and notes around a model name never clear it to review itself', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    for (const [a, b] of [
      // Digits in a harness, region, endpoint, note or deployment are not the model's version.
      ['t3-code:claude-opus-5.5', 'Claude Opus 5.5'],
      ['T3 Code Claude Opus 5.5', 'Claude Opus 5.5'],
      ['Cursor 2 Claude Opus 5.5', 'Copilot 3 Claude Opus 5.5'],
      ['aws-us-east-1/claude-opus-5.5', 'anthropic/claude-opus-5.5'],
      ['vertex-v1/claude-sonnet-4-5', 'anthropic/claude-sonnet-4-5'],
      ['bedrock/claude-opus-5.5[1m]', 'vertex/claude-opus-5.5[200k]'],
      ['Claude Sonnet 4.5 (Cursor 2)', 'Claude Sonnet 4.5 (Copilot 3)'],
      ['Claude Opus 5.5 via Cursor 2', 'Claude Opus 5.5 via Copilot 3'],
      ['openrouter/anthropic/claude-opus-5.5[1m]', 'bedrock/anthropic.claude-opus-5-5-20250929-v1:0'],
      ['bedrock/anthropic.claude-sonnet-4-5-v1:0', 'vertex/claude-sonnet-4-5@20250929'],
      ['arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-opus-5-5-v1:0', 'Claude Opus 5.5'],
      // A tag after the name is not the name, whether or not it holds a digit.
      ['openrouter/anthropic/claude-opus-5.5:free', 'openrouter/anthropic/claude-opus-5.5:nitro'],
      ['openrouter/anthropic/claude-opus-5.5:free', 'openrouter/anthropic/claude-opus-5.5:extended'],
      ['openrouter/openai/gpt-6.2:free', 'azure/gpt-6.2:beta'],
      ['ollama/gpt-6.2-astra:q4_k_m', 'vllm/gpt-6.2-astra:fp8'],
      ['gpt-6.2-astra:build12', 'gpt-6.2-astra:rev9'],
      ['ollama/llama3:8b', 'vllm/llama-3-8b'],
      // Earlier challenge strings, and one-word families behind unlisted providers.
      ['Sonnet 4.5 (Claude Code)', 'Claude Sonnet 4.5'],
      ['claude-code:sonnet-4.5', 'Claude Sonnet 4.5'],
      ['Acme GPT 6.2', 'Zeta GPT 6.2'],
      ['Aider Sonnet 4.5', 'Windsurf Sonnet 4.5'],
      ['Together Llama 3', 'Fireworks Llama 3'],
      ['Google Flash 4', 'Gemini 4 Flash'],
    ]) {
      for (const [builder, reviewer] of [[a, b], [b, a]]) {
        assert.equal(contributorConflict(builder, reviewer), true, `${reviewer} may review ${builder}`);
        const result = gate(f, recOverrides, null, {
          auditPath: writeAudit(auditRecord(f.base, f.head, { contributors: [builder], reviewer })), contributors: [builder],
        });
        assert.equal(result.status, 'REJECTED', `${reviewer} reviewed ${builder} at ${result.assurance}`);
        assert.match(result.reasons.join('\n'), /reviewer != builder/);
      }
    }
  });

  test('effort, mode, routing and release words after a name never clear it to review itself', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    for (const [a, b] of [
      ['Claude Opus 5.5 High Thinking', 'Claude Opus 5.5 Low Thinking'],
      ['Claude Opus 5.5-high-thinking', 'Claude Opus 5.5-low-thinking'],
      ['GPT 6.2 Astra High Preview', 'GPT 6.2 Astra Low Preview'],
      ['Gemini 4 Neon High Thinking', 'Gemini 4 Neon Medium Thinking'],
      ['anthropic/claude-opus-5.5-free', 'anthropic/claude-opus-5.5-nitro'],
      ['claude-opus-5.5-latest', 'claude-opus-5.5-stable'],
      ['claude-opus-5.5-beta', 'claude-opus-5.5-latest'],
      ['claude-opus-5.5-extended', 'claude-opus-5.5-fast'],
      ['gpt-6.2-astra-online', 'gpt-6.2-astra-free'],
      ['gemini-4-neon-exp', 'gemini-4-neon-latest'],
      ['claude-opus-5.5-reasoning', 'claude-opus-5.5-exp'],
      ['gemini-4-neon-preview-05-06', 'gemini-4-neon-exp-03-25'],
      ['claude-opus-high-5.5', 'claude-opus-low-5.5'],
      ['Claude Opus 5.5 (max effort)', 'Claude Opus 5.5 medium effort'],
      ['azure-eastus2/claude-opus-5.5', 'westus3/claude-opus-5.5'],
      ['claude-opus-5.5/cursor-2', 'claude-opus-5.5/copilot-3'],
      ['Aider 2 Claude Opus 5.5', 'Windsurf 3 Claude Opus 5.5'],
      // Listed families and codenames behind unlisted providers.
      ['Together O3 Mini', 'Fireworks O3 Mini'], ['openai/o3-mini', 'azure/o3-mini'], ['OpenAI Mini 5', 'GPT 5 Mini'],
      ['Acme Astra 6.2', 'Zeta Astra 6.2'], ['Acme Sol 6.2', 'Zeta Sol 6.2'], ['Acme Neon 4', 'Zeta Neon 4'],
      ['Foundry GPT 6.2', 'Cloudflare GPT 6.2'], ['Claude Code Sonnet 4.5', 'Aider Sonnet 4.5'],
      ['us.anthropic.sonnet-4-5-v1:0', 'global.bedrock.sonnet-4-5-v1:0'], ['Codex 5', 'GPT 5 Codex'], ['codex:gpt-5-mini', 'Codex GPT 5 Mini'],
    ]) {
      for (const [builder, reviewer] of [[a, b], [b, a]]) {
        assert.equal(contributorConflict(builder, reviewer), true, `${reviewer} may review ${builder}`);
        const result = gate(f, recOverrides, null, {
          auditPath: writeAudit(auditRecord(f.base, f.head, { contributors: [builder], reviewer })), contributors: [builder],
        });
        assert.equal(result.status, 'REJECTED', `${reviewer} reviewed ${builder} at ${result.assurance}`);
        assert.match(result.reasons.join('\n'), /reviewer != builder/);
      }
    }
  });

  test('a shared cloud region, gateway or proxy with a number in its name does not make two models one', () => {
    for (const [a, b] of [
      ['azure-eastus2/claude-opus-5.5', 'azure-eastus2/gpt-6.2-astra'], ['westus3/claude-opus-5.5', 'westus3/gemini-4-neon'],
      ['api-v2/claude-opus-5.5', 'api-v2/gpt-5.5-astra'], ['gateway-1/claude-opus-5.5', 'gateway-1/gemini-4-neon'],
      ['proxy2/claude-opus-5.5', 'proxy2/gemini-4-neon'], ['proxy2:claude-opus-5.5', 'proxy2:gemini-4-neon'],
      ['api-v2/violet-4', 'api-v2/zinnia-4'], ['gw-1/openrouter/claude-opus-5.5:free', 'gw-1/openrouter/gemini-4-neon:free'],
      ['Claude Opus 5.5 High Thinking', 'Gemini 4 Neon High Thinking'], ['claude-opus-5.5-free', 'gpt-5.5-astra-free'],
      ['GPT 4.5 Mini', 'Claude 4.5 Mini'], ['GPT 5 Codex', 'GPT 5 Mini'], ['Mistral Medium 3', 'Mistral Small 3'],
      ['Beta 2', 'Stable 2'], ['Alpha Claude', 'Beta Llama'],
    ]) {
      assert.equal(contributorConflict(a, b), false, `${a} / ${b}`);
      assert.equal(contributorConflict(b, a), false, `${b} / ${a}`);
    }
  });

  test('a provider or harness with its own number after a name never clears the model to review itself', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    const run = (contributor, reviewer) => gate(f, recOverrides, null, {
      auditPath: writeAudit(auditRecord(f.base, f.head, { contributors: [contributor], reviewer })), contributors: [contributor],
    });
    for (const [a, b] of [
      ['Claude Opus 5.5 Cursor 2', 'Claude Opus 5.5 Copilot 3'],
      ['claude-opus-5.5-vertex-1', 'claude-opus-5.5-bedrock-2'],
      ['GPT 6.2 Astra AWS 1', 'GPT 6.2 Astra Azure 2'],
      ['claude-opus-5.5-us-1', 'claude-opus-5.5-eu-2'],
      ['Gemini 4 Neon Google 1', 'Gemini 4 Neon Vertex 2'],
      ['Claude Opus 5.5 T3 Code 2', 'Claude Opus 5.5 Claude Code 3'],
      ['Cursor 2 Claude Opus 5.5', 'Claude Opus 5.5 Codex 3'],
      ['Violet 4 Cursor 2', 'Violet 4 Copilot 3'],
      ['Claude Opus 5.5 Azure 2 Cursor 1.4', 'Claude Opus 5.5 high Bedrock 3'],
      ['gpt-6.2-astra-awq', 'gpt-6.2-astra-gptq'],
      ['Claude Opus 5.5 Cursor v2.1', 'Claude Opus 5.5 Copilot v3.2'],
      ['claude-opus-5.5-bedrock-v1.0', 'claude-opus-5.5-vertex-v2.0'],
      ['claude-opus-5.5-bedrock-v1-0', 'claude-opus-5.5-vertex-v2-0'],
      ['GPT 6.2 Astra AWS v1.2', 'GPT 6.2 Astra Azure v2.3'],
      ['Claude Opus 5.5 T3 Code v2.1', 'Claude Opus 5.5 Codex v3.2'],
      ['claude-opus-5.5-v1.0', 'claude-opus-5.5-v2.0'],
      ['claude-code2 claude-opus-5.5', 'Claude Opus 5.5'],
      ['cursor@2.1-claude-opus-5.5', 'Claude Opus 5.5 @bedrock 3.2'],
    ]) {
      for (const [author, reviewer] of [[a, b], [b, a]]) rejects(run(author, reviewer), /reviewer != builder/);
    }
    for (const [a, b] of [
      ['Claude Opus 5.5 Cursor 2', 'Gemini 4 Neon Cursor 2'], ['Claude Opus 4 Cursor 2', 'Claude Opus 5 Cursor 2'],
      ['GPT 5 Codex', 'GPT 5 Mini'], ['Violet 4 Cursor 2', 'Zinnia 4 Cursor 2'], ['Claude Code 4 Sonnet', 'Claude Code 5 Sonnet'],
      ['Claude Opus 5.5 Codex', 'Claude Sonnet 5.5 Codex'],
      ['Violet v1.0', 'Violet v2.0'], ['Claude Opus v5.5', 'Claude Opus v4.5'], ['deepseek-v3.1', 'deepseek-v3.2'],
    ]) {
      for (const [author, reviewer] of [[a, b], [b, a]]) {
        const result = run(author, reviewer);
        assert.equal(result.assurance, 'A3', `${author} / ${reviewer}: ${result.reasons.join('\n')}`);
      }
    }
  });

  test('every spelling built from the word lists keeps one model one and different models apart', () => {
    const models = [
      ['Claude Opus 5.5', 'claude-5-5-opus'], ['GPT 6.2 Astra', 'gpt-6.2-astra'], ['GPT 6.2 Sol', 'gpt_6_2_sol'], ['Claude Sonnet 5.5', 'sonnet-5.5'],
      ['Claude Fable 5.2', 'claude-fable-5-2'], ['Gemini 4 Neon', 'gemini-4-neon'], ['Gemini 4 Carbon', 'carbon-gemini-4'],
    ];
    const shipped = fs.readFileSync(path.resolve(path.dirname(SCRIPT), '../profiles/rcstack-main.yaml'), 'utf8');
    for (const [name] of models) assert.ok(shipped.includes(`model: "${name}"`), `${name} is bound by the shipped profile`);

    const { wrappers, efforts, modes, tags } = IDENTITY_WORDS;
    const prefixes = ['', ...wrappers.flatMap((w) => [`${w}/`, `${w}:`, `${w} `, `${w}-`, `${w}.`, `${w} 2 `, `${w}-2/`]),
      't3-code:', 'T3 Code ', 'claude-code:', 'aws-us-east-1/', 'azure-eastus2/', 'api-v2/', 'gateway-1/', 'proxy2:', 'openrouter/acme/'];
    const run = [...efforts, ...modes, ...tags];
    const tails = ['', ' (Cursor 2)'];
    for (const w of run) {
      tails.push(` ${w}`, `-${w}`, `:${w}`, ` (${w})`, `-${w}-20250929`);
      for (const other of run) tails.push(` ${w} ${other}`, `-${other}_${w}`);
      tails.push(` ${w} thinking low latest`, `-free-${w}-high-preview`);
    }
    // Each step pairs a prefix and a tail with others far away in the lists; the strides share no factor with the lengths.
    // Wrappers written after the name count like those before it, with or without a number of their own.
    const trailing = [...wrappers, 'T3 Code', 'Claude Code'];
    tails.push(...trailing.flatMap((w) => [` ${w}`, `-${w}`, ` ${w} 2`, `-${w}-1`, ` ${w} 2.1 high`, ` high ${w} v3`]));
    const spell = (m, i) => prefixes[(i * 7 + m) % prefixes.length] + models[m][i % 2] + tails[(i * 11 + m * 5) % tails.length];
    assert.notEqual(prefixes.length % 7, 0);
    assert.notEqual(tails.length % 11, 0);
    let pairs = 0;
    const check = (a, b, expected) => {
      pairs += 1;
      if (contributorConflict(a, b) !== expected || contributorConflict(b, a) !== expected) {
        assert.fail(expected ? `"${b}" may review "${a}"` : `"${a}" and "${b}" count as one model`);
      }
    };
    for (let m = 0; m < models.length; m += 1) {
      for (const prefix of prefixes) check(prefix + models[m][0], models[m][1], true);
      for (const x of run) for (const y of run) check(`${models[m][0]} ${x}`, `${models[m][1]}-${y}`, true);
      for (const x of trailing) for (const y of trailing) check(`${models[m][0]} ${x} 2`, `${models[m][1]}-${y}-3`, true);
      for (let i = 0; i < tails.length; i += 1) {
        check(spell(m, i), spell(m, i * 3 + 1), true);
        const n = (m + 1 + (i % (models.length - 1))) % models.length;
        check(spell(m, i), spell(n, i * 3 + 1), false);
        // The same wrapper and the same tail on both sides is no evidence either way.
        const [prefix, tail] = [prefixes[i % prefixes.length], tails[i]];
        check(prefix + models[m][1] + tail, prefix + models[n][1] + tail, false);
      }
    }
    assert.ok(pairs > 40000, String(pairs));
  });

  test('wrappers, versions, revisions and run words in any place and spelling never separate a model from itself', () => {
    const models = [
      ['Claude Opus 5.5', 'claude-opus-5-5', 'claude_opus_5.5', 'claude-5-5-opus'], ['GPT 6.2 Astra', 'gpt-6.2-astra', 'gpt_6_2_astra'],
      ['GPT 6.2 Sol', 'gpt-6-2-sol'], ['Claude Sonnet 5.5', 'claude-sonnet-5.5', 'sonnet-5.5'], ['Claude Fable 5.2', 'claude-fable-5-2'],
      ['Gemini 4 Neon', 'gemini-4-neon', 'neon-gemini-4'], ['Gemini 4 Carbon', 'gemini_4_carbon'], ['Gemini 4 Hydrogen', 'gemini-4-hydrogen'],
    ];
    const shipped = fs.readFileSync(path.resolve(path.dirname(SCRIPT), '../profiles/rcstack-main.yaml'), 'utf8');
    const names = new Set([...shipped.matchAll(/^ {4}model: "([^"]+)"$/gm)].map((m) => m[1]));
    for (const name of names) assert.ok(models.some((m) => m[0] === name), `add ${name} to this test`);

    let pairs = 0;
    const spellings = new Set();
    const check = (a, b, expected) => {
      pairs += 1;
      spellings.add(a).add(b);
      if (contributorConflict(a, b) !== expected || contributorConflict(b, a) !== expected) {
        assert.fail(expected ? `"${b}" may review "${a}"` : `"${a}" and "${b}" count as one model`);
      }
    };
    const { wrappers, efforts, modes, tags } = IDENTITY_WORDS;
    const allWrappers = [...wrappers, 'T3 Code', 'claude-code'];
    const run = [...efforts, ...modes, ...tags];
    // "#" stands for a digit that differs between the two labels of a pair.
    const versions = ['', ' #', '-#', ' v#', '-v#', '_v#', ' v #', ' #.#', '-#.#', '-#-#', '_#_#', ' v#.#', '-v#.#', '-v#-#', '_v#_#', ' v#.#.#',
      '#', '#.#', 'v#', 'v#.#', 'v#-#', '@#.#', '@v#', '/#.#', ' (#.#)'];
    const revisions = ['-v#', '-v#.#', '-v#-#', '_v#_#', ' v#.#', '-v#.#.#', '-v#:#', ':#', ':latest', '@#', '@2025092#', '@2025-09-2#', '-2025092#', '-2025-09-2#',
      '[#m]', '-12#k', ':q#_k_m', '-fp#', '-#bit', '-us-east-#', ' (Cursor #)', ' [Copilot v#.#]', ' via Cursor v#.#', ' using Bedrock #', ' on AWS #', ' in Codex v#'];
    const fill = (text, digit) => text.replaceAll('#', () => String((digit += 4) % 9 + 1));

    // Every wrapper with every version form, before and after the name, and every revision, against each other.
    const forms = [
      ...allWrappers.flatMap((w, i) => versions.flatMap((v, k) => [[`${w}${v}${[' ', '-', '/', ':', '_', '.'][(i + k) % 6]}`, ''], ['', `${[' ', '-', '_', '/', ':', ' - ', '+', '@'][(i + k) % 8]}${w}${v}`]])),
      ...revisions.map((r) => ['', r]),
      ...revisions.flatMap((r, i) => versions.map((v, k) => ['', `${r} ${allWrappers[(i * 7 + k) % allWrappers.length]}${v}`])),
      ...allWrappers.flatMap((x, i) => allWrappers.map((y, k) => ['', ` ${x}${versions[(i + k * 3) % versions.length]} ${y}${versions[(i * 5 + k) % versions.length]}`])),
    ];
    for (let m = 0; m < models.length; m += 1) {
      const spell = ([before, after], i, digit) => fill(before, digit) + models[m][i % models[m].length] + fill(after, digit);
      forms.forEach((form, i) => {
        const [mine, other] = [spell(form, i, 1), spell(forms[(i * 389 + m) % forms.length], i + 1, 2)];
        check(mine, other, true);
        check(mine, spell(form, i + 1, 3), true); // the same words, other numbers
        const n = (m + 1 + (i % (models.length - 1))) % models.length;
        check(mine, fill(form[0], 1) + models[n][0] + fill(form[1], 1), false);
      });
    }

    // Any mixture: up to two wrappers in front and up to three parts behind. A fixed seed keeps failures repeatable.
    let state = 20251227;
    const random = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (list) => list[Math.floor(random() * list.length)];
    const joints = [' ', '-', '_', ':', '/', '.', '+', ' - '];
    const parts = [
      () => pick(joints) + pick(allWrappers) + pick(versions),
      () => pick(joints) + pick(run) + pick(['', '', '', '-0#-0#', ' #', ' v#.#', 'v#', '.#']),
      () => pick(revisions),
    ];
    const label = (m) => {
      let text = pick(models[m]);
      for (let i = Math.floor(random() * 2.6); i > 0; i -= 1) text = pick(allWrappers) + pick(versions) + pick(joints) + text;
      for (let i = Math.floor(random() * 4); i > 0; i -= 1) text += pick(parts)();
      text = fill(text, Math.floor(random() * 9));
      return random() < 0.2 ? text.toUpperCase() : text;
    };
    for (let i = 0; i < 40000; i += 1) {
      const m = i % models.length;
      const n = i % 2 === 0 ? m : Math.floor(random() * models.length);
      check(label(m), label(n), m === n);
    }
    assert.ok(pairs > 80000 && spellings.size > 80000, `${pairs} pairs, ${spellings.size} spellings`);
  });

  test('a shared tier word, tag or harness alone does not make two models one', () => {
    for (const [a, b] of [
      ['Codex Mini 5', 'GPT 5 Mini'], ['Codex 5 Mini', 'Gemini 5 Mini'],
      ['Google Flash 4', 'Nova 4 Flash'], ['OpenAI Pro 4', 'Gemini 4 Pro'], ['Anthropic Code 4', 'Qwen 4 Code'],
      ['Gemini 2.5 Flash Lite', 'Nova 2.5 Flash Lite'], ['Qwen 2.5 Coder Instruct', 'DeepSeek 2.5 Coder Instruct'],
      ['Llama 3 Instruct Turbo', 'Qwen 3 Instruct Turbo'], ['Llama 3.1 Mini Instruct', 'Mistral 3.1 Mini Instruct'],
      ['t3-code:claude-opus-5.5', 't3-code:gpt-5.5-astra'], ['aws-us-east-1/claude-opus-5.5', 'aws-us-east-1/nova-5.5'],
      ['ollama/llama-3:q4_k_m', 'ollama/qwen-3:q4_k_m'], ['ollama/llama3:8b', 'ollama/qwen3:8b'],
      ['Claude Opus 4.5 [1m]', 'Claude Sonnet 4.5 [1m]'], ['Claude Opus 4.5', 'Claude Opus 5'],
    ]) {
      assert.equal(contributorConflict(a, b), false, `${a} / ${b}`);
      assert.equal(contributorConflict(b, a), false, `${b} / ${a}`);
    }
  });

  test('genuinely different models still review one another, including every pair the shipped profile binds', () => {
    const shipped = fs.readFileSync(path.resolve(path.dirname(SCRIPT), '../profiles/rcstack-main.yaml'), 'utf8');
    const names = [...new Set([...shipped.matchAll(/^ {4}model: "([^"]+)"$/gm)].map((m) => m[1]))];
    assert.ok(names.length >= 8, names.join(', '));
    assert.deepEqual(validateContributors(names), names);
    const pairs = names.flatMap((a, i) => names.slice(i + 1).map((b) => [a, b]));
    for (const [a, b] of [
      ...pairs,
      ['openai/gpt-6.2-astra', 'openai/gpt-6.2-sol'],
      ['openai/gpt-6.2-astra', 'azure/gpt-6.1-astra'],
      ['Claude Sonnet 4.5 (Cursor)', 'GPT 4.5 Sol (Cursor)'],
      ['GPT 4 Mini', 'Gemini 4 Mini'],
      ['gpt-5-mini', 'gpt-5-nano'],
      ['Llama 3 70B', 'Qwen 3 70B'],
      ['North Team 8', 'South Team 8'],
      ['acme/north-team-8', 'acme/south-team-8'],
    ]) {
      assert.equal(contributorConflict(a, b), false, `${a} / ${b}`);
      assert.equal(contributorConflict(b, a), false, `${b} / ${a}`);
    }
  });

  test('rejects unsafe audit file inputs: inside repo, symlinks (file & ancestor), non-regular files, oversized, malformed, duplicate JSON keys', () => {
    const f = makeRepo();
    const recOverrides = { checks_passed: ['mechanical', 'behavioral'], audit_blockers: 0, audit_majors: 0 };
    const validBody = JSON.stringify(auditRecord(f.base, f.head), null, 2);

    // Inside target repository (direct, nested, .git, and via subdirectory --repo).
    const insidePath = path.join(f.repo, 'audit-in-repo.json');
    fs.writeFileSync(insidePath, validBody);
    rejects(gate(f, recOverrides, null, { auditPath: insidePath, contributors: ['Claude Opus 5.5'] }), /outside the target repository/);
    fs.rmSync(insidePath);

    const insideGit = path.join(f.repo, '.git', 'audit-in-git.json');
    fs.writeFileSync(insideGit, validBody);
    rejects(gate(f, recOverrides, null, { auditPath: insideGit, contributors: ['Claude Opus 5.5'] }), /outside the target repository/);
    fs.rmSync(insideGit);

    // Audit placed at repo root while --repo points at repo/src subdirectory.
    fs.writeFileSync(insidePath, validBody);
    const subRepoRes = evaluateReceipt({
      receiptText: JSON.stringify(receipt(f.base, f.head, recOverrides)),
      repo: path.join(f.repo, 'src'),
      auditPath: insidePath,
      contributors: ['Claude Opus 5.5'],
    });
    rejects(subRepoRes, /outside the target repository/);
    fs.rmSync(insidePath);

    // Relative traversal into repo.
    const outsideDir = path.join(SANDBOX, 'outside-dir');
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(insidePath, validBody);
    const traversal = path.join(outsideDir, '..', path.basename(f.repo), 'audit-in-repo.json');
    rejects(gate(f, recOverrides, null, { auditPath: traversal, contributors: ['Claude Opus 5.5'] }), /outside the target repository/);
    fs.rmSync(insidePath);

    // Direct symlink to external audit file.
    const realFile = writeAudit(auditRecord(f.base, f.head), outsideDir);
    const fileLink = path.join(SANDBOX, 'audit-link.json');
    fs.symlinkSync(realFile, fileLink);
    rejects(gate(f, recOverrides, null, { auditPath: fileLink, contributors: ['Claude Opus 5.5'] }), /refusing symlinked audit file/);

    // Symlinked ancestor directory.
    const dirLink = path.join(SANDBOX, 'dir-link');
    fs.symlinkSync(outsideDir, dirLink);
    rejects(
      gate(f, recOverrides, null, { auditPath: path.join(dirLink, path.basename(realFile)), contributors: ['Claude Opus 5.5'] }),
      /refusing symlinked audit ancestor/,
    );

    // Directory, stdin "-", /dev/null, missing file.
    rejects(gate(f, recOverrides, null, { auditPath: outsideDir, contributors: ['Claude Opus 5.5'] }), /must be a regular file/);
    rejects(gate(f, recOverrides, null, { auditPath: '-', contributors: ['Claude Opus 5.5'] }), /separate regular file, not stdin/);
    if (fs.existsSync('/dev/null')) {
      rejects(gate(f, recOverrides, null, { auditPath: '/dev/null', contributors: ['Claude Opus 5.5'] }), /must be a regular file/);
    }
    rejects(gate(f, recOverrides, null, { auditPath: path.join(SANDBOX, 'does-not-exist.json'), contributors: ['Claude Opus 5.5'] }), /cannot access audit file/);

    // FIFO (named pipe) must be rejected immediately without blocking.
    const fifoPath = path.join(SANDBOX, 'audit.fifo');
    const mkfifo = spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' });
    if (!mkfifo.error && mkfifo.status === 0) {
      rejects(gate(f, recOverrides, null, { auditPath: fifoPath, contributors: ['Claude Opus 5.5'] }), /must be a regular file/);
    }

    // Oversized audit file.
    const oversized = writeAudit(`${' '.repeat(MAX_AUDIT_BYTES + 16)}${validBody}`);
    rejects(gate(f, recOverrides, null, { auditPath: oversized, contributors: ['Claude Opus 5.5'] }), /exceeds maximum size/);

    // Empty, NUL byte, invalid UTF-8, YAML-instead-of-JSON, JSON array, duplicate JSON key.
    rejects(gate(f, recOverrides, null, { auditPath: writeAudit(''), contributors: ['Claude Opus 5.5'] }), /audit file is empty/);
    rejects(gate(f, recOverrides, null, { auditPath: writeAudit(Buffer.from(`${validBody}\0`)), contributors: ['Claude Opus 5.5'] }), /without NUL bytes/);
    rejects(gate(f, recOverrides, null, { auditPath: writeAudit(Buffer.from([0xff, 0xfe, 0xfd])), contributors: ['Claude Opus 5.5'] }), /not valid UTF-8/);
    rejects(gate(f, recOverrides, null, { auditPath: writeAudit('schema_version: 1\n'), contributors: ['Claude Opus 5.5'] }), /not valid JSON/);
    rejects(gate(f, recOverrides, null, { auditPath: writeAudit('null'), contributors: ['writer 1'] }), /must be a JSON object/);
    rejects(gate(f, recOverrides, null, { auditPath: writeAudit('[]'), contributors: ['Claude Opus 5.5'] }), /must be a JSON object/);

    const dupKeyJson = `{"schema_version":1,"base_sha":"${f.base}","head_sha":"${f.head}","verified_head":"${f.head}","contributors":["Claude Opus 5.5"],"reviewer":"Gemini 4 Neon","fresh_context":true,"verdict":"CHANGES_REQUESTED","verdict":"APPROVE","audit_blockers":0,"audit_majors":0,"cross_family":true}`;
    rejects(gate(f, recOverrides, null, { auditPath: writeAudit(dupKeyJson), contributors: ['Claude Opus 5.5'] }), /duplicate key "verdict"/);
  });

  /** One repository, a real A3 claim, and the gate run against any audit path. */
  function auditGate(f = makeRepo()) {
    const claim = { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 };
    return { ...f, check: (auditPath) => gate(f, claim, null, { auditPath, contributors: ['Claude Opus 5.5'] }) };
  }

  test('an ignored audit whose name starts with two dots is still inside the target', () => {
    const f = auditGate();
    const record = JSON.stringify(auditRecord(f.base, f.head));
    write(f.repo, '.git/info/exclude', '..*\n');
    for (const name of ['..audit.json', '..history/document.json', 'src/..audit.json', '...', '.git/..audit.json']) {
      write(f.repo, name, record);
      assert.equal(git(f.repo, 'status', '--porcelain'), '', 'the fixture file is ignored');
      const result = f.check(path.join(f.repo, name));
      rejects(result, /audit file must live outside the target repository/);
      assert.equal(fs.readFileSync(path.join(f.repo, name), 'utf8'), record);
      fs.rmSync(path.join(f.repo, name));
    }
  });

  test('two-dot names stay eligible outside the target, and linked worktree metadata counts as inside', () => {
    const f = auditGate();
    const record = auditRecord(f.base, f.head);
    for (const dir of [`${f.repo}-sibling`, path.join(SANDBOX, '..outside'), `${f.repo}..`]) {
      const result = f.check(writeAudit(record, dir));
      assert.equal(result.status, 'ADMITTED', `${dir}: ${result.reasons.join('\n')}`);
      assert.equal(result.assurance, 'A3');
    }
    const linked = `${f.repo}-linked`;
    git(f.repo, 'worktree', 'add', '-q', '--detach', linked, f.head);
    const fromLinked = auditGate({ repo: linked, base: f.base, head: f.head });
    assert.equal(fromLinked.check(writeAudit(record)).assurance, 'A3');
    const ownGitDir = git(linked, 'rev-parse', '--absolute-git-dir');
    for (const dir of [ownGitDir, path.join(ownGitDir, '..logs'), path.join(f.repo, '.git', '..shared')]) {
      rejects(fromLinked.check(writeAudit(record, dir)), /audit file must live outside the target repository/);
    }
  });

  /** `link/../audit.json`: opening it reads far/audit.json, while collapsing it first names audit.json. */
  function linkedParent(base, opened, collapsed) {
    fs.mkdirSync(path.join(base, 'far/deep'), { recursive: true });
    fs.symlinkSync(path.join(base, 'far/deep'), path.join(base, 'link'));
    fs.writeFileSync(path.join(base, 'far/audit.json'), JSON.stringify(opened));
    fs.writeFileSync(path.join(base, 'audit.json'), JSON.stringify(collapsed));
    return `${base}/link/../audit.json`;
  }

  test('an audit path with a parent step after a link is rejected before any record is read', () => {
    const f = auditGate();
    const approving = auditRecord(f.base, f.head);
    const adverse = auditRecord(f.base, f.head, { verdict: 'CHANGES_REQUESTED', audit_blockers: 1 });
    const text = JSON.stringify(receipt(f.base, f.head, { checks_passed: ['mechanical', 'behavioral', 'hardened'], audit_blockers: 0, audit_majors: 0 }));
    for (const [name, opened, collapsed] of [['order-a', adverse, approving], ['order-b', approving, adverse]]) {
      const supplied = linkedParent(path.join(SANDBOX, name), opened, collapsed);
      assert.equal(fs.readFileSync(supplied, 'utf8'), JSON.stringify(opened), 'the fixture opens the far record');
      for (const spelling of [supplied, `${path.relative(process.cwd(), path.join(SANDBOX, name))}/link/../audit.json`]) {
        const result = f.check(spelling);
        rejects(result, /refusing symlinked audit ancestor/);
        assert.equal(result.reasons.length, 1, 'neither record was judged');
        const res = cli(['--receipt', '-', '--repo', f.repo, '--audit', spelling, '--contributor', 'Claude Opus 5.5'], text);
        assert.equal(res.status, 1, res.stdout);
        assert.match(JSON.parse(res.stdout).reasons.join('\n'), /refusing symlinked audit ancestor/);
      }
    }
  });

  test('ordinary audit spellings still work, and a name the system cannot open is not repaired', () => {
    const f = auditGate();
    const dir = path.join(SANDBOX, 'spellings');
    const file = writeAudit(auditRecord(f.base, f.head), dir);
    const name = path.basename(file);
    fs.mkdirSync(path.join(dir, 'sub'));
    for (const spelling of [`${dir}/sub/../${name}`, `${dir}//./${name}`, `${f.repo}/src/../../spellings/${name}`,
      path.relative(process.cwd(), file), `./${path.relative(process.cwd(), dir)}/sub/../${name}`]) {
      const result = f.check(spelling);
      assert.equal(result.assurance, 'A3', `${spelling}: ${result.reasons.join('\n')}`);
    }
    for (const spelling of [`${file}/../${name}`, `${file}/`, `${file}/.`, `${dir}/missing/../${name}`]) {
      assert.throws(() => fs.readFileSync(spelling), Error, spelling);
      rejects(f.check(spelling), /is not a directory|cannot access audit file/);
    }
  });

  test('a trusted system alias is followed once, and the rest of the path is still walked in order', (t) => {
    const f = auditGate();
    const base = path.join(SANDBOX, 'aliased');
    linkedParent(base, auditRecord(f.base, f.head), auditRecord(f.base, f.head));
    fs.mkdirSync(path.join(base, 'plain'));
    // Pretend /home is a system link into the sandbox; every other path is the real one.
    let owner = 0;
    let target = base.slice(1);
    const real = { lstat: fs.lstatSync, readlink: fs.readlinkSync };
    t.mock.method(fs, 'lstatSync', (p, ...rest) => {
      if (p === '/home') return { uid: owner, isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false };
      if (p === '/') return Object.assign(real.lstat(p), { uid: 0, mode: 0o40755 });
      return real.lstat(p, ...rest);
    });
    t.mock.method(fs, 'readlinkSync', (p, ...rest) => (p === '/home' ? target : real.readlink(p, ...rest)));
    for (const good of ['/home/audit.json', '/home/plain/../audit.json', '/home/plain/.././far/audit.json']) {
      const result = f.check(good);
      assert.equal(result.assurance, 'A3', `${good}: ${result.reasons.join('\n')}`);
    }
    rejects(f.check('/home/link/../audit.json'), /refusing symlinked audit ancestor/);
    target = `${base}/link/..`;
    rejects(f.check('/home/audit.json'), /refusing symlinked audit ancestor/);
    target = '/home';
    rejects(f.check('/home/audit.json'), /refusing symlinked audit ancestor/);
    target = f.repo;
    write(f.repo, '.git/audit.json', '{}');
    rejects(f.check('/home/.git/audit.json'), /outside the target repository/);
    target = base;
    owner = 1000;
    rejects(f.check('/home/audit.json'), /refusing symlinked audit ancestor/);
  });

  /** Run `change` once, at the moment the gate opens `file`: after its first look at git, before the audit is read. */
  function whenOpened(t, file, change) {
    const real = fs.openSync;
    let fired = 0;
    const mocked = t.mock.method(fs, 'openSync', (name, ...rest) => {
      if (name === file && (fired += 1) === 1) change();
      return real(name, ...rest);
    });
    return () => {
      mocked.mock.restore();
      assert.ok(fired > 0, 'the scheduled change ran');
    };
  }

  test('an edit or HEAD move after the first git check is rejected, even when the audit turns valid with it', (t) => {
    const commit = (repo) => {
      write(repo, 'later.txt', 'later\n');
      git(repo, 'add', '-A');
      git(repo, 'commit', '-q', '-m', 'later');
    };
    for (const [change, pattern] of [
      [(f) => write(f.repo, 'src/a.js', 'export const a = 3;\n'), /git_boundary: working tree is not clean \(1 .*\) after the evidence was read/],
      [(f) => write(f.repo, 'scratch.txt', 'x\n'), /git_boundary: working tree is not clean \(1 .*\) after the evidence was read/],
      [(f) => { write(f.repo, 'src/a.js', 'staged\n'); git(f.repo, 'add', '-A'); }, /working tree is not clean/],
      [(f) => commit(f.repo), /git_boundary: HEAD moved while the receipt was being checked/],
      [(f) => git(f.repo, 'reset', '-q', '--hard', f.base), /git_boundary: HEAD moved while the receipt was being checked/],
    ]) {
      const f = auditGate();
      const approving = JSON.stringify(auditRecord(f.base, f.head));
      const file = writeAudit(auditRecord(f.base, f.head, { reviewer: 'Claude Opus 5.5' }));
      rejects(f.check(file), /reviewer != builder/);
      const done = whenOpened(t, file, () => {
        change(f);
        fs.writeFileSync(file, approving);
      });
      const result = f.check(file);
      done();
      rejects(result, pattern);
      assert.equal(result.checks.git_boundary, 'fail');
      assert.equal(fs.readFileSync(file, 'utf8'), approving);
    }
  });

  test('a stable checkout and a clean ancestor slice still pass the final git check', () => {
    const f = auditGate();
    const file = writeAudit(auditRecord(f.base, f.head));
    assert.equal(f.check(file).assurance, 'A3');
    write(f.repo, 'later.txt', 'later\n');
    git(f.repo, 'add', '-A');
    git(f.repo, 'commit', '-q', '-m', 'later');
    const ancestor = f.check(file);
    assert.equal(ancestor.assurance, 'A3', ancestor.reasons.join('\n'));
    assert.equal(ancestor.head_sha, f.head);
    git(f.repo, 'checkout', '-q', '--detach');
    assert.equal(f.check(file).assurance, 'A3', 'a detached checkout has a HEAD too');
  });

  test('state admission refuses an edit made while the audit is read and leaves its history unchanged', () => {
    const f = makeRepo();
    const dir = fs.mkdtempSync(path.join(SANDBOX, 'state-'));
    const audit = writeAudit(auditRecord(f.base, f.head), dir);
    const claim = path.join(dir, 'receipt.json');
    fs.writeFileSync(claim, JSON.stringify(receipt(f.base, f.head, { checks_passed: ['mechanical', 'behavioral'], audit_blockers: 0, audit_majors: 0 })));
    const hook = path.join(dir, 'edit.cjs');
    fs.writeFileSync(hook, `const fs = require('node:fs'); const real = fs.openSync;
      fs.openSync = (name, ...rest) => {
        if (name === ${JSON.stringify(audit)}) fs.writeFileSync(${JSON.stringify(path.join(f.repo, 'src/a.js'))}, 'edited\\n');
        return real(name, ...rest);
      };`);
    const runtime = path.join(dir, 'runtime');
    const state = (args, env = {}) => spawnSync(process.execPath, [path.resolve(path.dirname(SCRIPT), 'rc-state.mjs'), ...args,
      '--repo', f.repo, '--runtime-dir', runtime], { encoding: 'utf8', env: { ...process.env, ...env } });
    const init = state(['init', '--profile', 'rcstack-engineering', '--playbook', 'feature-build', '--tier', '2', '--base-sha', f.base, '--goal', 'gate']);
    assert.equal(init.status, 0, init.stderr);
    const admit = ['transition', '--expected-rev', '1', '--admit-receipt', claim, '--audit', audit, '--contributor', 'Claude Opus 5.5'];
    const before = git(runtime, 'rev-parse', 'HEAD');
    const raced = state(admit, { NODE_OPTIONS: `--require ${JSON.stringify(hook)}` });
    assert.equal(raced.status, 1, raced.stdout);
    assert.match(raced.stderr, /RECEIPT_REJECTED[\s\S]*working tree is not clean .* after the evidence was read/);
    assert.equal(git(runtime, 'rev-parse', 'HEAD'), before);
    assert.equal(git(runtime, 'status', '--porcelain'), '');
    write(f.repo, 'src/a.js', 'export const a = 2;\n');
    const admitted = state(admit);
    assert.equal(admitted.status, 0, admitted.stderr);
    assert.equal(JSON.parse(admitted.stdout).achieved_assurance, 'A2');
  });

  /** Two rejected records of equal size: the first half of one and the second half of the other approve. */
  function halves(f) {
    const pad = (data) => JSON.stringify(data).replace(',"audit_majors"', () => `,${' '.repeat(8000)}"audit_majors"`).padEnd(12288);
    const before = pad(auditRecord(f.base, f.head, { cross_family: 0 }));
    const after = pad(auditRecord(f.base, f.head, { reviewer: 'Claude Opus 5.5' }));
    assert.equal(before.length, after.length);
    assert.equal(JSON.parse(before.slice(0, 4096) + after.slice(4096)).reviewer, 'Gemini 4 Neon');
    assert.equal(JSON.parse(before.slice(0, 4096) + after.slice(4096)).cross_family, true);
    return { before, after };
  }
  /** Run `change` before the numbered read of the audit; every read still returns the real bytes. */
  function beforeRead(t, wanted, change) {
    const real = fs.readSync;
    let reads = 0;
    const mocked = t.mock.method(fs, 'readSync', (...args) => {
      if ((reads += 1) === wanted) change();
      return real(...args);
    });
    return () => {
      mocked.mock.restore();
      assert.ok(reads >= wanted, 'the scheduled change ran');
    };
  }

  test('an audit rewritten between two reads never combines into an approval', (t) => {
    const f = auditGate();
    const { before, after } = halves(f);
    const inPlace = (file, text) => fs.writeFileSync(file, text);
    const patched = (file, text) => { const fd = fs.openSync(file, 'r+'); fs.writeSync(fd, text, 0); fs.closeSync(fd); };
    const renamed = (file, text) => { fs.writeFileSync(`${file}.new`, text); fs.renameSync(`${file}.new`, file); };
    for (const [name, change] of Object.entries({ inPlace, patched, renamed })) {
      const file = writeAudit(before);
      rejects(f.check(file), /cross_family must be a boolean/);
      const done = beforeRead(t, 2, () => change(file, after));
      const result = f.check(file);
      done();
      rejects(result, /audit_evidence: audit file changed while it was being read/);
      assert.equal(result.reasons.length, 1, `${name}: no part of the record is judged`);
      assert.equal(fs.readFileSync(file, 'utf8'), after);
      rejects(f.check(file), /reviewer != builder/);
    }
    // The same bytes written again are refused too, and accepted once the file is at rest.
    const good = JSON.stringify(auditRecord(f.base, f.head)).padEnd(12288);
    const file = writeAudit(good);
    const done = beforeRead(t, 2, () => fs.writeFileSync(file, good));
    const touched = f.check(file);
    done();
    rejects(touched, /audit file changed while it was being read/);
    assert.equal(f.check(file).assurance, 'A3');
  });

  test('a rewrite that file times are too coarse to show is still refused', (t) => {
    const f = auditGate();
    const { before, after } = halves(f);
    const file = writeAudit(before);
    const real = fs.fstatSync;
    const frozen = t.mock.method(fs, 'fstatSync', (...args) => Object.assign(real(...args), { mtimeNs: 0n, ctimeNs: 0n }));
    const done = beforeRead(t, 2, () => fs.writeFileSync(file, after));
    const result = f.check(file);
    done();
    rejects(result, /audit file changed while the receipt was being checked/);
    assert.equal(f.check(writeAudit(auditRecord(f.base, f.head))).assurance, 'A3', 'control');
    frozen.mock.restore();
  });

  test('an audit that changes after it was read is refused before any credit is granted', (t) => {
    const f = auditGate();
    const good = JSON.stringify(auditRecord(f.base, f.head));
    const adverse = JSON.stringify(auditRecord(f.base, f.head, { verdict: 'CHANGES_REQUESTED', audit_blockers: 1 }));
    for (const [change, pattern] of [
      [(file) => fs.writeFileSync(file, adverse), /audit file changed while the receipt was being checked/],
      [(file) => { fs.writeFileSync(`${file}.new`, adverse); fs.renameSync(`${file}.new`, file); }, /audit file changed while the receipt was being checked/],
      [(file) => fs.rmSync(file), /cannot resolve audit file/],
      [(file) => { fs.renameSync(file, `${file}.old`); fs.symlinkSync(`${file}.old`, file); }, /refusing symlinked audit path/],
    ]) {
      const file = writeAudit(good);
      const close = fs.closeSync;
      let changed = false;
      const mocked = t.mock.method(fs, 'closeSync', (fd) => {
        close(fd);
        if (!changed) { changed = true; change(file); }
      });
      const result = f.check(file);
      mocked.mock.restore();
      assert.equal(changed, true, 'the scheduled change ran');
      rejects(result, pattern);
      assert.equal(result.checks.assurance_tagging, 'fail');
    }
  });

  test('an audit of several reads and one of exactly the maximum size are still admitted', () => {
    const f = auditGate();
    const record = JSON.stringify(auditRecord(f.base, f.head));
    for (const size of [4096, 4097, 12288, MAX_AUDIT_BYTES]) {
      const result = f.check(writeAudit(record.padEnd(size)));
      assert.equal(result.assurance, 'A3', `${size}: ${result.reasons.join('\n')}`);
    }
    rejects(f.check(writeAudit(record.padEnd(MAX_AUDIT_BYTES + 1))), /exceeds maximum size/);
  });

  test('never executes verify_cmd strings from receipts', () => {
    const f = makeRepo();
    const marker = path.join(SANDBOX, 'must-not-exist.marker');
    const maliciousCmd = `touch ${JSON.stringify(marker)}`;
    const direct = gate(f, { verify_cmd: maliciousCmd });
    assert.equal(direct.status, 'ADMITTED', direct.reasons.join('\n'));
    assert.equal(fs.existsSync(marker), false, 'evaluateReceipt must never execute verify_cmd');

    const viaCli = cli(['--receipt', '-', '--repo', f.repo], JSON.stringify(receipt(f.base, f.head, { verify_cmd: maliciousCmd })));
    assert.equal(viaCli.status, 0, viaCli.stdout + viaCli.stderr);
    assert.equal(fs.existsSync(marker), false, 'CLI must never execute verify_cmd');
  });
});

test('related identities can coauthor but cannot independently review one another', () => {
  for (const pair of [
    ['gpt-5', 'gpt-5-mini'], ['GPT 6.3', 'GPT 6.3 Mini'],
    ['Claude Opus 5', 'Claude Opus 5.5'], ['Gemini 4 Neon', 'Gemini 4 Neon Flash'],
  ]) {
    assert.deepEqual(validateContributors(pair), pair);
    assert.equal(sameContributor(...pair), false);
    assert.equal(contributorConflict(...pair), true);
    assert.equal(contributorConflict(pair[1], pair[0]), true);
  }
});

test('system aliases expand only below a trusted root and for root-owned directory links', () => {
  const root = { uid: 0, mode: 0o755 };
  const link = { uid: 0, isSymbolicLink: () => true };
  for (const name of ['var', 'tmp', 'home']) {
    const file = '/' + name + '/work/audit.json';
    for (const target of ['/private/' + name, 'private/' + name]) {
      assert.equal(expandSystemAlias(file, root, link, target), '/private' + file);
    }
    for (const bad of [{ uid: 1, mode: 0o755 }, { uid: 0, mode: 0o775 }, { uid: 0, mode: 0o757 }]) {
      assert.equal(expandSystemAlias(file, bad, link, '/private'), file);
    }
    assert.equal(expandSystemAlias(file, root, { ...link, uid: 1 }, '/private'), file);
    assert.equal(expandSystemAlias(file, root, { ...link, isSymbolicLink: () => false }, '/private'), file);
  }
  assert.equal(expandSystemAlias('/other/audit', root, link, '/private'), '/other/audit');
});
