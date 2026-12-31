// Hermetic tests for scripts/verify.mjs. Every mutation happens in a copy under os.tmpdir().
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  parseYaml,
  YamlError,
  validateSchema,
  checkSchemaKeywords,
  globToRegExp,
  findModelNames,
  extractPathRefs,
  parseSections,
  checkProfileText,
  checkProfileDocument,
  checkProfileInvariants,
  checkSpecsTree,
  checkPlaybookGates,
  isGateExempt,
  SYSTEM_SPEC,
  OWNED_DIRS,
  FORBIDDEN_ROOT_ENTRIES,
  gitIgnoredPaths,
  runSpecsCheck,
  sameModel,
  normalizeModelName,
  runVerify,
  APPROVED_SKILLS,
  PLAYBOOKS,
  ROUTER_ONLY_RULE,
  splitFrontmatter,
} from '../scripts/verify.mjs';
import { semanticErrors } from '../scripts/rc-log.mjs';

// Git exports these to hooks and rebase --exec; inherited, they aim a fixture command at the developer's own checkout.
const GIT_LOCATION_ENV = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX',
];
// Gone for the whole process, so children that scripts/verify.mjs starts in-process never see them either.
for (const key of GIT_LOCATION_ENV) delete process.env[key];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDirs = [];

after(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * The only way this file starts a child process: spawnSync without the git location variables, which
 * a test may have set in process.env for its duration.
 */
function spawnChild(command, args, options = {}) {
  const env = { ...(options.env ?? process.env) };
  for (const key of GIT_LOCATION_ENV) delete env[key];
  return spawnSync(command, args, { ...options, env });
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    if (src === ROOT && ent.name === 'artifacts') continue; // Source-local workspace, not fixture input (DEC-039).
    const from = path.join(src, ent.name);
    const to = path.join(dest, ent.name);
    if (ent.isDirectory()) copyTree(from, to);
    else if (ent.isFile()) fs.copyFileSync(from, to);
  }
}

/** A private copy of the repository under os.tmpdir(). */
function copyRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-verify-'));
  tmpDirs.push(dir);
  copyTree(ROOT, dir);
  return dir;
}

function edit(root, rel, fn) {
  const file = path.join(root, rel);
  const before = fs.readFileSync(file, 'utf8');
  const afterText = fn(before);
  assert.notEqual(afterText, before, `mutation of ${rel} changed nothing`);
  fs.writeFileSync(file, afterText);
}

function failures(root, slice = 3) {
  return runVerify({ root, slice })
    .failures.map((f) => `${f.name}\n${f.errors.join('\n')}`)
    .join('\n');
}

/** Copy the repo, apply `mutate`, and assert verify fails with a message matching `pattern`. */
function expectFailure(mutate, pattern, slice = 3) {
  const root = copyRepo();
  mutate(root);
  const report = failures(root, slice);
  assert.notEqual(report, '', 'verify unexpectedly passed');
  assert.match(report, pattern);
}

function cli(root, args = []) {
  return spawnChild(process.execPath, [path.join(root, 'scripts/verify.mjs'), ...args], { encoding: 'utf8' });
}

const PLAYBOOK = 'skills/rc-router/playbooks/engineering/feature-build.md';

describe('parseYaml: strict subset', () => {
  test('parses mappings, sequences, scalars and comments', () => {
    const doc = [
      '# leading comment',
      'name: rc-router            # trailing comment',
      'version: 0.1.0',
      'count: 42',
      'negative: -7',
      'enabled: true',
      'disabled: false',
      'nothing: null',
      'empty: []',
      'quoted: "a: b # not a comment"',
      'escaped: "say \\"hi\\"\\n"',
      'glob: "**/Dockerfile*"',
      'nested:',
      '  deeper:',
      '    key: value',
      'list:',
      '  - contracts/spec.md',
      '  - "scripts/rc-log.mjs:88"',
      'records:',
      '  - driver_kind: codex',
      '    model: "Some Model"',
      '  - driver_kind: other',
      '"Quoted Key":',
      '  primary: "x"',
      '"0":',
      '  name: lookup',
    ].join('\n');
    assert.deepEqual(parseYaml(doc), {
      name: 'rc-router',
      version: '0.1.0',
      count: 42,
      negative: -7,
      enabled: true,
      disabled: false,
      nothing: null,
      empty: [],
      quoted: 'a: b # not a comment',
      escaped: 'say "hi"\n',
      glob: '**/Dockerfile*',
      nested: { deeper: { key: 'value' } },
      list: ['contracts/spec.md', 'scripts/rc-log.mjs:88'],
      records: [{ driver_kind: 'codex', model: 'Some Model' }, { driver_kind: 'other' }],
      'Quoted Key': { primary: 'x' },
      0: { name: 'lookup' },
    });
  });

  const rejected = {
    'a tab': 'a:\n\tb: 1',
    'odd indentation': 'a:\n   b: 1',
    'an indentation jump': 'a:\n    b: 1',
    'a stray indent': 'a: 1\n  b: 2',
    'an anchor': 'a: &x 1',
    'an alias': 'a: *x',
    'a tag': 'a: !!str 1',
    'a literal block scalar': 'a: |\n  text',
    'a folded block scalar': 'a: >\n  text',
    'a flow sequence': 'a: [1, 2]',
    'a flow mapping': 'a: {b: 1}',
    'a single-quoted string': "a: 'x'",
    'a duplicate key': 'a: 1\na: 2',
    'a float': 'a: 1.5',
    'an exponent that could be a SHA': 'a: 1234e56',
    'a leading-zero number': 'a: 007',
    'a YAML 1.1 boolean': 'a: yes',
    'a tilde null': 'a: ~',
    'a document marker': '---\na: 1',
    'a carriage return': 'a: 1\r\nb: 2',
    'an unterminated quote': 'a: "x',
    'an unsupported escape': 'a: "\\x41"',
    'an empty document': '# only a comment\n',
    'a key without a value': 'a:\nb: 1',
    'a plain scalar holding a mapping': 'a: b: c',
    'a nested sequence': 'a:\n  - - 1',
    'an indentless sequence': 'a:\n- 1',
    'a missing space after the colon': '"a":b',
    'a prototype key': '__proto__: 1',
    'a bare scalar document': 'just text',
  };
  for (const [label, doc] of Object.entries(rejected)) {
    test(`rejects ${label}`, () => {
      assert.throws(() => parseYaml(doc), YamlError);
    });
  }

  test('only the ASCII space indents, and other blanks stay what they are inside a value', () => {
    const blanks = ['\u00a0', '\u2002', '\u2009', '\u202f', '\u3000', '\ufeff', '\u000b', '\u000c', '\u2028'];
    for (const blank of blanks) {
      const code = `U+${blank.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
      for (const [doc, line] of [
        [`a:\n${blank}${blank}b: 1`, 2], [`a:\n ${blank}b: 1`, 2], [`a:\n${blank} b: 1`, 2], [`a:\n  ${blank}${blank}b: 1`, 2], [`a:\n${blank}${blank}- 1`, 2],
        [`a:\n  - b: 1\n  ${blank}${blank}c: 2`, 3], [`${blank}${blank}a: 1`, 1], [`a: 1\n${blank}${blank}`, 2], [`a: 1\n  ${blank}\nb: 2`, 2], [`a: 1\n${blank}${blank}# note`, 2],
      ]) {
        if (blank === '\ufeff' && line === 1) continue; // a byte-order mark, which has its own message
        assert.throws(() => parseYaml(doc), (err) => err instanceof YamlError && err.line === line && err.message.includes(code), JSON.stringify(doc));
      }
      assert.deepEqual(parseYaml(`a: "${blank}x${blank}"\nb:\n  - "${blank}"\nc: x${blank}y # ${blank}\n"${blank}k": 1`), { a: `${blank}x${blank}`, b: [blank], c: `x${blank}y`, [`${blank}k`]: 1 });
    }
    // Lines of spaces, comments at any depth and spaces after a value are as valid as before.
    assert.deepEqual(parseYaml('  \n# c\n   # odd\na:  \n    # deep\n  b: 1   \n\n  c:\n    - x  # y\n '), { a: { b: 1, c: ['x'] } });
    assert.throws(() => parseYaml('a:\n   b: 1'), /line 2: indentation of 3 spaces is not a multiple of 2/);
    assert.throws(() => parseYaml('a:\n\tb: 1'), /line 2: tab characters are not allowed/);
  });
  test('reports the offending line', () => {
    assert.throws(() => parseYaml('a: 1\nb:\n\tc: 2'), /line 3: tab characters are not allowed/);
  });
});

describe('validateSchema: fails closed', () => {
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['name', 'tier'],
    properties: {
      name: { type: 'string', minLength: 1, pattern: '^[a-z-]+$' },
      tier: { type: 'integer', minimum: 0, maximum: 3 },
      level: { $ref: '#/$defs/level' },
      tags: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string' } },
      maybe: { type: ['integer', 'null'] },
      fixed: { const: true },
      counts: { type: 'object', propertyNames: { pattern: '^\\S+$' }, additionalProperties: { type: 'integer', minimum: 0 } },
      shape: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
      narrowed: { allOf: [{ type: 'string' }, { enum: ['a', 'b'] }] },
      exclusive: { oneOf: [{ type: 'integer', minimum: 5 }, { type: 'integer', maximum: 1 }] },
      never: { not: { const: 'forbidden' } },
    },
    $defs: { level: { enum: ['A0', 'A1'] } },
  };

  test('accepts a valid document', () => {
    const doc = { name: 'ok', tier: 2, level: 'A1', tags: ['x'], maybe: null, fixed: true, counts: { m: 1 }, shape: 3, narrowed: 'a', exclusive: 7, never: 'fine' };
    assert.deepEqual(validateSchema(doc, schema), []);
  });

  const invalid = {
    'a missing required property': [{ name: 'ok' }, /missing required property "tier"/],
    'an unknown property': [{ name: 'ok', tier: 1, extra: 1 }, /\$\.extra: unknown property/],
    'a wrong type': [{ name: 'ok', tier: '1' }, /\$\.tier: expected integer, got string/],
    'a non-integer number': [{ name: 'ok', tier: 1.5 }, /expected integer, got number/],
    'a value above maximum': [{ name: 'ok', tier: 4 }, /must be <= 3/],
    'a pattern mismatch': [{ name: 'Not OK', tier: 1 }, /must match/],
    'an enum violation through $ref': [{ name: 'ok', tier: 1, level: 'A9' }, /\$\.level: must be one of/],
    'duplicate array items': [{ name: 'ok', tier: 1, tags: ['x', 'x'] }, /items must be unique/],
    'an empty array': [{ name: 'ok', tier: 1, tags: [] }, /at least 1 item/],
    'a const violation': [{ name: 'ok', tier: 1, fixed: false }, /must equal true/],
    'a bad property name': [{ name: 'ok', tier: 1, counts: { 'a b': 1 } }, /invalid property name/],
    'a bad additional property': [{ name: 'ok', tier: 1, counts: { m: -1 } }, /\$\.counts\.m: must be >= 0/],
    'no anyOf match': [{ name: 'ok', tier: 1, shape: true }, /at least one allowed shape/],
    'an allOf violation': [{ name: 'ok', tier: 1, narrowed: 'c' }, /\$\.narrowed: must be one of/],
    'no oneOf match': [{ name: 'ok', tier: 1, exclusive: 3 }, /exactly one allowed shape/],
    'a not violation': [{ name: 'ok', tier: 1, never: 'forbidden' }, /forbidden shape/],
  };
  for (const [label, [doc, pattern]] of Object.entries(invalid)) {
    test(`rejects ${label}`, () => {
      assert.match(validateSchema(doc, schema).join('\n'), pattern);
    });
  }

  test('throws on a keyword it does not enforce', () => {
    assert.throws(() => validateSchema({}, { type: 'object', dependentRequired: {} }), /unsupported JSON Schema keyword "dependentRequired"/);
    assert.throws(() => checkSchemaKeywords({ properties: { a: { format: 'email' } } }), /unsupported JSON Schema keyword "format"/);
  });

  test('throws on a constraint of the wrong type, which would otherwise be skipped', () => {
    assert.throws(() => validateSchema(['m', 'm'], { uniqueItems: 'true' }), /#: "uniqueItems" must be a boolean/);
    const wrong = {
      uniqueItems: [1, null, 'false'],
      minLength: ['3', -1, 1.5, null],
      maxLength: ['3', -1],
      minItems: [true, -1],
      maxItems: ['0'],
      minProperties: [[]],
      maxProperties: [{}],
      minimum: ['0', null, Infinity],
      maximum: ['9', NaN],
      pattern: [1, null, ['a']],
      type: [[], null, 1, ['string', 'string'], ['string', null]],
      required: ['name', [1], ['a', 'a']],
      enum: ['a', null],
    };
    for (const [key, values] of Object.entries(wrong)) {
      for (const value of values) {
        assert.throws(() => checkSchemaKeywords({ properties: { a: { [key]: value } } }), /^Error: #\/properties\/a: /, `${key}: ${JSON.stringify(value)}`);
      }
    }
    // The same mistake in a shipped schema fails the repository, and boundary values stay valid.
    expectFailure(
      (root) => edit(root, 'profiles/schema.json', (t) => t.replace('"uniqueItems": true', '"uniqueItems": "true"')),
      /profiles\/schema\.json is valid[\s\S]*"uniqueItems" must be a boolean/,
      2,
    );
    checkSchemaKeywords({
      type: ['string', 'null'], enum: [], const: 'true', required: [], uniqueItems: false, minLength: 0, maxLength: 0, minItems: 0, maxItems: 0,
      minProperties: 0, maxProperties: 0, minimum: -1.5, maximum: 0, pattern: '',
    });
  });

  test('checks what a $ref reaches, wherever it is, and leaves other annotations alone', () => {
    const hidden = { minLength: 2, unsupportedRule: true };
    assert.throws(() => validateSchema('ok', { $ref: '#/default', default: hidden }), /^Error: #\/default: unsupported JSON Schema keyword "unsupportedRule"/);
    // Behind a second reference, below the target, and in an annotation value that is no schema at all.
    assert.throws(() => checkSchemaKeywords({ items: { $ref: '#/$defs/a' }, $defs: { a: { $ref: '#/default/x' } }, default: { x: hidden } }), /"unsupportedRule"/);
    assert.throws(() => checkSchemaKeywords({ $ref: '#/default', default: { items: { uniqueItems: 'true' } } }), /#\/default\/items: "uniqueItems" must be a boolean/);
    assert.throws(() => checkSchemaKeywords({ $ref: '#/title', title: 'Name' }), /#\/title: a schema must be an object or a boolean/);
    assert.throws(() => checkSchemaKeywords({ $ref: '#/default/missing', default: {} }), /unresolvable \$ref/);

    checkSchemaKeywords({ type: 'string', default: hidden, examples: [hidden], $comment: 'x', title: 'y' });
    assert.deepEqual(validateSchema('ok', { $ref: '#/default', default: { minLength: 2 } }), []);
    assert.match(validateSchema('o', { $ref: '#/default', default: { minLength: 2 } }).join('\n'), /at least 2 characters/);
  });

  test('refuses a $ref cycle that never leaves the value, and accepts a recursive schema', () => {
    const cycles = [
      { $ref: '#' },
      { $defs: { a: { $ref: '#/$defs/b' }, b: { $ref: '#/$defs/a' } } },
      { $defs: { a: { anyOf: [{ type: 'null' }, { not: { $ref: '#/$defs/a' } }] } } },
      // The second node of the cycle is first met below "items", where the value has changed.
      { $defs: { a: { items: { $ref: '#/$defs/b' }, $ref: '#/$defs/b' }, b: { $ref: '#/$defs/a' } } },
    ];
    for (const schema of cycles) assert.throws(() => checkSchemaKeywords(schema), /cycle/, JSON.stringify(schema));

    const tree = { type: 'object', required: ['name'], additionalProperties: { $ref: '#' }, properties: { name: { type: 'string' }, children: { type: 'array', items: { $ref: '#' } } } };
    assert.deepEqual(validateSchema({ name: 'a', children: [{ name: 'b', extra: { name: 'c' } }] }, tree), []);
    assert.match(validateSchema({ name: 'a', children: [{ name: 'b', children: [{}] }] }, tree).join('\n'), /\$\.children\[0\]\.children\[0\]: missing required property "name"/);
  });

  test('throws on an unresolvable or remote $ref', () => {
    assert.throws(() => validateSchema(1, { $ref: '#/$defs/missing' }), /unresolvable \$ref/);
    assert.throws(() => validateSchema(1, { $ref: 'https://example.invalid/schema.json' }), /unsupported \$ref/);
  });
  test('an array or object over its size limit is refused by that limit alone, whatever it holds', () => {
    const list = { type: 'array', maxItems: 32, uniqueItems: true, items: { type: 'string' } };
    const map = { type: 'object', maxProperties: 32, propertyNames: { pattern: '^x' }, additionalProperties: { type: 'integer' } };
    const keyed = (count, value) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, value]));
    const started = performance.now();
    assert.deepEqual(validateSchema(Array(100000).fill('same'), list), ['$: must have at most 32 item(s)']);
    assert.deepEqual(validateSchema(Array.from({ length: 100000 }, (_, i) => `n${i}`), list), ['$: must have at most 32 item(s)']);
    assert.deepEqual(validateSchema(keyed(100000, 'no number'), map), ['$: must have at most 32 properties']);
    assert.ok(performance.now() - started < 5000, 'no entry is compared or judged');
    assert.deepEqual(validateSchema(Array(33).fill(1), list), ['$: must have at most 32 item(s)']);

    // At the limit every entry is still judged, and so is everything beside an oversized node.
    assert.deepEqual(validateSchema([...Array(31).fill('same'), 1], list), ['$: items must be unique', '$[31]: expected string, got integer']);
    assert.equal(validateSchema(keyed(32, 'no number'), map).length, 64);
    assert.deepEqual(validateSchema({ a: Array(33).fill(1), b: 'x' }, { properties: { a: list, b: { type: 'integer' } }, required: ['c'] }),
      ['$: missing required property "c"', '$.a: must have at most 32 item(s)', '$.b: expected integer, got string']);
    assert.deepEqual(validateSchema(keyed(2, 1), { maxProperties: 1, required: ['c'], anyOf: [{ minProperties: 3 }] }),
      ['$: missing required property "c"', '$: must have at most 1 properties', '$: must match at least one allowed shape']);
  });
});

describe('globToRegExp', () => {
  const cases = [
    ['auth/**', 'auth/login.ts', true],
    ['auth/**', 'auth/deep/er/x.ts', true],
    ['auth/**', 'auth', false],
    ['auth/**', 'src/auth/x.ts', false],
    ['**/Dockerfile*', 'Dockerfile', true],
    ['**/Dockerfile*', 'svc/api/Dockerfile.dev', true],
    ['**/Dockerfile*', 'svc/Dockerfile/x', false],
    ['scripts/verify.mjs', 'scripts/verify.mjs', true],
    ['scripts/verify.mjs', 'scripts/verifyXmjs', false],
    ['src/*.ts', 'src/a.ts', true],
    ['src/*.ts', 'src/sub/a.ts', false],
    ['src/?.ts', 'src/ab.ts', false],
    ['**', 'anything/at/all', true],
  ];
  for (const [glob, file, expected] of cases) {
    test(`${glob} ${expected ? 'matches' : 'does not match'} ${file}`, () => {
      assert.equal(globToRegExp(glob).test(file), expected);
    });
  }
  test('a recursive wildcard matches every file name, line terminators included', () => {
    for (const end of ['\n', '\r', '\u2028', '\u2029']) {
      for (const file of [`auth/a${end}b.ts`, `auth/${end}`, `auth/deep${end}er/x.ts`]) {
        for (const glob of ['auth/**', '**', '**/auth/**', 'auth/**/*', '**/*']) assert.equal(globToRegExp(glob).test(file), true, JSON.stringify([glob, file]));
        for (const glob of ['auth/*', 'auth/?*']) assert.equal(globToRegExp(glob).test(file), !file.includes('/x.ts'), JSON.stringify([glob, file]));
        // Both ends of the pattern stay anchored: no line of a name passes for the whole path.
        for (const glob of ['auth', 'auth/a', 'b.ts', '**/b.ts', 'auth/**/a']) assert.equal(globToRegExp(glob).test(file), false, JSON.stringify([glob, file]));
      }
    }
  });
  test('several wildcards in one pattern give the result of trying every split', () => {
    // The plain translation is the reference; it is slow only on long input.
    const reference = (glob) => {
      const segments = glob.split('/');
      const source = segments.map((segment, i) => {
        const last = i === segments.length - 1;
        if (segment === '**') return last ? '[^]+' : '(?:[^/]+/)*';
        return segment.replace(/[.]/g, '\\.').replace(/\*+/g, '[^/]*').replace(/\?/g, '[^/]') + (last ? '' : '/');
      }).join('');
      return new RegExp(`^${source}$`);
    };
    let texts = [''];
    const names = [];
    for (let length = 1; length <= 7; length += 1) {
      texts = texts.flatMap((text) => ['a', 'b', '/'].map((c) => text + c));
      names.push(...texts.filter((text) => !/^\/|\/\/|\/$/.test(text)));
    }
    let matched = 0;
    for (const glob of [
      '*a*b', '*a*a*b*', 'a*b*a', '*ab*ab', '?*a*?', '*?a?*b', 'a**b', '*a*/*b*', '**/*a*b*/a', '**/a/**', '**/a/**/b', 'a/**/b/**/a', '**/a/b/**/*b', '**/**/a', '**/*/*/**/b', '**/?/**/a*b', 'a/**/*',
    ]) {
      const [actual, expected] = [globToRegExp(glob), reference(glob)];
      for (const name of names) {
        assert.equal(actual.test(name), expected.test(name), `${glob} against ${name}`);
        matched += expected.test(name) ? 1 : 0;
      }
    }
    assert.ok(matched > 1000, `${matched} matches`);
    for (const [glob, file, expected] of [['v1*1*2', 'v1012', true], ['*(a)*[b]*$', 'x(a)y[b]z$', true], ['*.a.*.b', 'xaxab', false]]) assert.equal(globToRegExp(glob).test(file), expected, glob);
  });
  test('several wildcards against a long path cannot stall the match', () => {
    const child = `
      import { globToRegExp } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/verify.mjs')).href)};
      const [name, dirs] = ['a'.repeat(50000), 'a/'.repeat(50000)];
      const cases = [['*a*a*a*a*b', name], ['*a*a*a*a*a*a*a*a*b', name], ['*' + '?*'.repeat(50) + 'x', name], ['src/*a*a*a*b/**', 'src/' + name + '/x'],
        ['**/a/**/a/**/a/**/a/**/b', dirs + 'c'], ['**/*a*a*b/**/*a*a*c', dirs + 'd'], ['**/' + 'a/'.repeat(20) + '**/b', dirs + 'c']];
      for (const [glob, file] of cases) if (globToRegExp(glob).test(file)) throw new Error(glob);
      for (const [glob, file] of [['*a*a*a*a*b', name + 'b'], ['**/a/**/a/**/a/**/b', dirs + 'b']]) if (!globToRegExp(glob).test(file)) throw new Error(glob);
      console.log('done');`;
    const res = spawnChild(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8', timeout: 60000 });
    assert.equal(res.signal, null, 'the match was still running after 60 seconds');
    assert.equal(res.stdout, 'done\n', res.stderr);
  });
  const tier3Patterns = () => parseYaml(fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8')).tier3_path_patterns;
  test('the shipped Tier 3 patterns match a protected directory at any depth', () => {
    const matched = (file) => tier3Patterns().some((glob) => globToRegExp(glob).test(file));
    for (const dir of ['auth', 'sandbox', 'infra']) {
      for (const file of [`${dir}/x.ts`, `${dir}/deep/er/x.ts`, `services/${dir}/x.ts`, `services/api/${dir}/x.ts`, `a/b/c/${dir}/deep/x`, `.hidden/${dir}/.env`]) {
        assert.equal(matched(file), true, file);
      }
    }
    for (const file of ['Dockerfile', 'services/api/Dockerfile.prod', 'adapters/install.sh', 'scripts/verify.mjs', 'scripts/rc-receipt.mjs', 'scripts/rc-state.mjs', 'profiles/schema.json']) {
      assert.equal(matched(file), true, file);
    }
  });
  test('the shipped Tier 3 patterns match whole directory names only', () => {
    const matched = (file) => tier3Patterns().filter((glob) => globToRegExp(glob).test(file));
    for (const file of [
      'docs/authentication-guide.md', 'src/author/x.ts', 'src/oauth/x.ts', 'src/auth.ts', 'src/auth', 'src/auth-helpers/x.ts',
      'src/sandboxes/x.ts', 'lib/my-sandbox/x.ts', 'src/infrared/x.ts', 'src/infrastructure.md', 'db/billing-ledger.mjs', 'services/adapters/install.sh',
    ]) assert.deepEqual(matched(file), [], file);
  });
  test('rejects absolute, empty, traversing and whitespace globs', () => {
    for (const bad of ['', '/etc/passwd', 'a/../b', 'a//b', 'a b', 'a\\b', 'src/']) {
      assert.throws(() => globToRegExp(bad), /invalid glob/);
    }
  });
});

describe('model-name detection', () => {
  test('flags concrete model names and catalog ids', () => {
    for (const text of ['GPT 6.2 Astra', 'ask Claude Opus to review', 'claude-sonnet-5-5', 'Gemini 4 Neon', 'gemini-4-hydrogen', 'Gemini Notebook', 'Cursor Grok 4.7', 'Opus 5.5']) {
      assert.notEqual(findModelNames(text).length, 0, `missed "${text}"`);
    }
  });
  test('does not flag harness names, directories or abstract capabilities', () => {
    const text = 'T3 Code, Claude Code, Codex CLI, Cursor, Antigravity, ~/.gemini/skills, ~/.claude/skills, primary_builder, independent_reviewer';
    assert.deepEqual(findModelNames(text), []);
  });
  test('flags any model name bound in a profile, with its line number', () => {
    const hits = findModelNames('first line\nroute this to Nova Nine please', ['Nova Nine']);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].line, 2);
  });
  test('flags catalog ids, snake_case, version-first and versionless spellings', () => {
    const spellings = [
      'claude-5-5-opus', 'claude-5-5-sonnet', 'claude-5-2-fable', 'claude-3-5-sonnet', 'claude_opus_5_5', 'Claude Haiku',
      'gpt_6_2_astra', 'gpt-6.2-sol', 'GPT Astra', 'GPT Sol', 'gemini_4_neon', 'Gemini Neon', 'gemini-pro', 'gemini_notebook',
      'o3-mini', 'grok_4_7', 'sonnet-5',
    ];
    for (const text of spellings) assert.notEqual(findModelNames(`use ${text} here`).length, 0, `missed "${text}"`);
  });
  test('flags a profile-bound name however it is punctuated, reordered or shortened', () => {
    const bound = ['Nova Nine 3.1', 'Vega 2 Pulsar'];
    for (const text of ['nova-nine-3.1', 'nova_nine_3_1', 'NOVA NINE', 'nova-3-1-nine', 'vega-2-pulsar', 'Vega Pulsar', 'vega_pulsar_2']) {
      assert.notEqual(findModelNames(`route to ${text}.`, bound).length, 0, `missed "${text}"`);
    }
    assert.deepEqual(findModelNames('a supernova nineteen times brighter than Vega', bound), []);
  });
  test('flags a model name written with a typographic hyphen, split emphasis or a zero-width character', () => {
    const spellings = [
      'GPT\u20116.2', 'claude\u2011opus\u20115\u20115', 'gemini\u20104\u2010neon', 'Opus\u20135', 'grok\u20124.7', 'Claude\u2212Opus',
      '**GPT** 6.2 Astra', '**Gemini** 4', '***Gemini*** 4 Carbon', '__Gemini__ 4', '_Claude_ Opus', 'Claude *Opus*', '`Claude` `Opus`', '**`GPT`** 6.2',
      '**_Gemini_** 4', '~~Gemini~~ 4', '**G**PT 6.2', 'claude_**5**_opus', 'claude\u2011**opus**\u20115', 'GPT\u200b6.2', 'Ge\u00admini 4', 'Gem\u2060ini 4',
    ];
    for (const text of spellings) assert.equal(findModelNames(`first\nuse ${text} here`)[0]?.line, 2, `missed "${text}"`);
    for (const text of ['**Nova** Nine', 'nova\u2011nine\u20113.1', '`Nova` `Nine`', 'No\u200bva Nine']) {
      assert.equal(findModelNames(`use ${text} here`, ['Nova Nine 3.1']).length, 1, `missed bound "${text}"`);
    }
    // One spelling is one finding: the plain copy of a line never repeats what the line itself shows.
    assert.equal(findModelNames('use **Gemini 4** here').length, 1);
  });
  test('markup and typographic punctuation around ordinary words name no model', () => {
    const lines = [
      '**Claude** Code, `Codex` CLI, _Cursor_ and ~~Antigravity~~', '`~/.gemini/skills` \u2013 4 links', '* opus * 5', 'gemini ~4 files', 'the o2 \u2013 mini sensor',
      '**opus** magnum', 'primary\u2011builder and **independent**_reviewer', 'sol**o3** mini', '__proto__ and snake_case_name',
    ];
    for (const text of lines) assert.deepEqual(findModelNames(text, ['Nova Nine 3.1']), [], text);
  });
  test('flags a model name that wraps across the lines of one paragraph, at the line where it starts', () => {
    const bound = ['Nova Prime Nine 3.1', 'Zeta 9'];
    const wrapped = [
      'use Gemini\n4 here', 'use Gemini 4\nCarbon', 'the Claude\n  Opus reviewer', 'claude-\nopus', '**Claude\nOpus**', '`gpt`\n`6.2`', 'GPT\r\n6.2', 'use Nova\nPrime\nNine now', 'use Zeta\n9 now', 'claude\u2011\nopus',
      '- use Gemini\n  4 here', '- use Gemini\n4 here', '2. use Gemini\n   4 here', '1. one\n\n       use Gemini\n       4 here'.replaceAll('       ', '   '), '> use Gemini\n> 4 here', '> use Gemini\n4 here', '> > use Gemini\n> > 4 here',
      'use Gemini\n4. It is new', 'use Gemini\n    4 here', 'Gemini\n4\n---', '<!-- use Gemini\n4 here -->', '<!--\nuse Claude\nOpus\n-->',
    ];
    for (const text of wrapped) {
      const at = text.split('\n').findIndex((l) => /gemini|claude|gpt|nova|zeta/i.test(l)) + 1;
      const lines = findModelNames(`first\n\n${text}\n\nlast`, bound).map((h) => h.line);
      assert.ok(lines.length > 0, `missed ${JSON.stringify(text)}`);
      assert.deepEqual([...new Set(lines)], [at + 2], JSON.stringify(text));
    }
    assert.deepEqual(findModelNames('use Zeta\n9 now', bound), [{ line: 1, match: 'Zeta 9 (bound in profiles/ as "Zeta 9")' }]);
    // One wrapped spelling is one finding, and a name that is whole on its line is not reported again.
    assert.equal(findModelNames('use **Claude**\nOpus here').length, 1);
    assert.equal(findModelNames('use Gemini 4\n5 times').length, 1);
  });
  test('words of separate blocks are never joined into a model name', () => {
    const separate = [
      'use Gemini\n\n4 files', '- Gemini\n- 4 files', '1. Gemini\n2. Zeta\n9. Last', '# Gemini\n4 files', 'Gemini\n# 4', 'Claude\n---\nOpus magnum', 'Claude\n***\nOpus magnum', '```\nclaude\nopus\n```', 'claude\n```\nopus\n```',
      '    claude\n    opus', '> Claude\n\nOpus magnum', 'Claude\n> Opus magnum', '> Claude\n>\n> Opus magnum', '> - Claude\n> - Opus magnum', '| Claude |\n| Opus magnum |', '<!-- Claude -->\nOpus magnum', '<!--\n- Claude\n- Opus magnum\n-->',
      'the supernova\n9 times', 'Gemini,\n4 files', 'claude\ncode and `primary_builder`',
    ];
    for (const text of separate) assert.deepEqual(findModelNames(text, ['Nova 9', 'Zeta 9']), [], JSON.stringify(text));
  });
  test('does not flag ordinary words that merely contain a family name', () => {
    assert.deepEqual(findModelNames('~/.gemini/profile, gemini-profile, a prosol solution, opus magnum, fable, haiku, the o2 sensor'), []);
    assert.deepEqual(findModelNames('Help the learner grok the architecture; they grokked it.'), []);
  });
  test('a long run of digits after a family word cannot stall the scan', () => {
    // In a child, so that a stalled scan is killed and reported instead of hanging the suite. The
    // limit is far above the few milliseconds the scan needs, to hold on a busy machine.
    const child = `
      import { findModelNames, checkProfileDocument, profileModelNames } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/verify.mjs')).href)};
      import fs from 'node:fs';
      const load = (rel) => fs.readFileSync(${JSON.stringify(ROOT)} + '/profiles/' + rel, 'utf8');
      const { profiles } = checkProfileDocument(load('rcstack-main.yaml'), JSON.parse(load('schema.json')));
      const names = [...new Set(Object.values(profiles).flatMap(profileModelNames))];
      if (names.length < 5) throw new Error('no bound names');
      const runs = ['1'.repeat(44), '1'.repeat(100000), '1 '.repeat(50000), '- _.'.repeat(25000), '1-_'.repeat(30000),
        '2026-12-21 2026-12-22 2026-12-23 2026-12-24 2026-12-25', '10.20.30.40 10.20.30.41 10.20.30.42 10.20.30.43', '18446744073709551615-202612262359'];
      for (const word of ['claude', 'gpt', 'gemini', '**claude**', 'nova']) {
        for (const run of runs) findModelNames(word + '-' + run + ' ended', [...names, 'Nova Prime Nine 3.1']);
        findModelNames(word + ' '.repeat(100000) + 'opus 4', names);
        for (const run of ['\\n1', '\\n- _.', '\\n' + word, '\\n    1-_']) findModelNames(word + run.repeat(20000) + ' ended', [...names, 'Nova Prime Nine 3.1']);
      }
      console.log('done');`;
    const res = spawnChild(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8', timeout: 60000 });
    assert.equal(res.signal, null, 'the scan was still running after 60 seconds');
    assert.equal(res.stdout, 'done\n', res.stderr);
  });
  test('the gap between the words of a bound name accepts exactly the separators and versions it always did', () => {
    // The earlier pattern, exponential on long input and safe on these short gaps, is the reference.
    const reference = /(?<![a-z0-9])nova(?:[\s_.-]*\d+)*[\s_.-]*prime(?![a-z0-9])/i;
    let gaps = [''];
    let matched = 0;
    let total = 0;
    for (let length = 0; length <= 4; length += 1) {
      for (const gap of gaps) {
        const text = `use nova${gap}prime here`;
        const expected = reference.test(text);
        assert.equal(findModelNames(text, ['Nova Prime 3.1']).length > 0, expected, JSON.stringify(text));
        matched += expected ? 1 : 0;
        total += 1;
      }
      gaps = gaps.flatMap((gap) => [' ', '-', '_', '.', '1', ',', 'x'].map((c) => gap + c));
    }
    assert.deepEqual([matched, total], [781, 2801]);
    for (const text of ['supernova 3 prime', 'nova 3 primed', 'nova 3', 'nova and prime']) assert.deepEqual(findModelNames(text, ['Nova Prime 3.1']), [], text);
  });
  test('sameModel compares model identity, not spelling', () => {
    assert.equal(normalizeModelName('Gemini 4 Neon'), 'gemini4neon');
    for (const [a, b] of [['Gemini 4 Neon', 'gemini-4-neon'], ['Claude Opus 5.5', 'claude-opus-5-5'], ['GPT 6.2 Sol', 'gpt_6_2_sol'], ['Cursor Grok 4.7', 'Grok 4.7'], ['grok-4.7', 'Cursor Grok 4.7']]) {
      assert.equal(sameModel(a, b), true, `${a} / ${b}`);
    }
    for (const [a, b] of [['Gemini 4 Neon', 'Gemini 4 Hydrogen'], ['GPT 6.2 Sol', 'GPT 6.2 Astra'], ['Claude Opus 5.5', 'Claude Sonnet 5.5'], ['GPT 6.2 Sol', 'Sol']]) {
      assert.equal(sameModel(a, b), false, `${a} / ${b}`);
    }
  });
  test('sameModel sees through a version placed elsewhere, as catalog ids do', () => {
    const aliases = [
      ['Claude Opus 5.5', 'claude-5-5-opus'], ['Claude Sonnet 5.5', 'claude-5-5-sonnet'], ['Claude Fable 5.2', 'claude-5-2-fable'],
      ['Gemini 4 Neon', 'gemini-neon-4'], ['GPT 6.2 Astra', 'gpt-astra-6.2'], ['GPT 6.2 Sol', 'gpt62sol'], ['Cursor Grok 4.7', 'grok-4-7'],
      ['Cursor Grok 4.7', 'cursor_4_7_grok'],
    ];
    for (const [a, b] of aliases) {
      assert.equal(sameModel(a, b), true, `${a} / ${b}`);
      assert.equal(sameModel(b, a), true, `${b} / ${a}`);
    }
  });
  test('sameModel sees through a moved version when the name is a single word', () => {
    for (const [a, b] of [['Zeta 9', '9 Zeta'], ['Zeta 9', '9_zeta'], ['zeta-9.1', '9.1 ZETA'], ['Zeta 9.1', '9-zeta-1'], ['Cursor Grok 4.7', 'cursor-4.7-grok']]) {
      assert.equal(sameModel(a, b), true, `${a} / ${b}`);
      assert.equal(sameModel(b, a), true, `${b} / ${a}`);
    }
    // Another version, another order of the version parts, another word a missing version and a bare codename stay different.
    for (const [a, b] of [['Zeta 9', '8 Zeta'], ['Zeta 9.1', '1.9 Zeta'], ['Zeta 9', '9 Zetas'], ['Zeta 9', '9.0 Zeta'], ['Zeta', '9 Zeta'], ['Zeta 9', '9'], ['Zeta 91', '9.1 Zeta'], ['Gemini 4 Neon', 'Neon 4']]) {
      assert.equal(sameModel(a, b), false, `${a} / ${b}`);
      assert.equal(sameModel(b, a), false, `${b} / ${a}`);
    }
  });
  test('sameModel tells different names of any script apart', () => {
    const distinct = [
      ['模型甲', '模型乙'], ['文心一言', '通义千问'], ['Qwen 通义', 'Qwen 千问'], ['Модель Альфа', 'Модель Бета'], ['豆包 2', '混元 2'], ['模型 3', '3'], ['Nova é', 'Nova'],
      ['Nova 甲 3', 'Nova 3'], ['通义 Nova 3', '千问 Nova 3'], ['A模B', 'AB模'], ['Nova ٣', 'Nova ٤'], ['Nova ٣', 'Nova 3'], ['मॉडल की', 'मॉडल का'],
      ['模型 3', 'Nova 3'], ['Nová 3', 'Nora 3'], ['Nоvaх 3', 'Prime 3'], ['é', 'Nova'],
      ['!!', '??'], ['', '!!'], ['🚀', '🔥'], ['Nova', ''], ['Nova', '🚀'],
    ];
    for (const [a, b] of distinct) {
      assert.equal(sameModel(a, b), false, `${a} / ${b}`);
      assert.equal(sameModel(b, a), false, `${b} / ${a}`);
    }
    // Spelling, a moved version and a provider in front are seen through as they are in ASCII names.
    for (const [a, b] of [
      ['模型甲', '模型甲'], ['Qwen 通义 3', 'qwen-通义-3'], ['Qwen通义', 'Qwen 通义'], ['МОДЕЛЬ Альфа', 'модель_альфа'], ['通义 3', '3 通义'], ['Alibaba 通义 3', '通义 3'],
      ['Café 3', 'CAFE\u0301 3'], ['!!', '!!'], ['', ''],
      ['通义 Nova 3', 'Nova 3'], ['通义 千问 3', '千问 3'], ['Café 3', 'Cafe 3'], ['Ｎｏｖａ ３', 'Nova 3'], ['Nova™ 3', 'Nova 3'], ['Nova\u3164 3', 'Nova 3'], ['\u0301 \ufe0f', '\u0301 \ufe0f'],
    ]) {
      assert.equal(sameModel(a, b), true, `${a} / ${b}`);
      assert.equal(sameModel(b, a), true, `${b} / ${a}`);
    }
    assert.equal(normalizeModelName('Qwen 通义-3'), 'qwen通义3');
  });
  /** Every way a name can be dressed up without becoming another ASCII name: `[label, variant]`. */
  const disguises = (name) => {
    const spread = (label, text) => Array.from({ length: name.length + 1 }, (_, i) => [`${label} at ${i}`, name.slice(0, i) + text + name.slice(i)]);
    const alike = { a: 'а', c: 'с', e: 'е', i: 'і', o: 'о', p: 'р', s: 'ѕ', t: 'т', n: 'п', d: 'ԁ', l: 'ӏ', g: 'ɡ', r: 'г', b: 'Ь', m: 'м', u: 'υ', h: 'һ', f: 'ƒ', y: 'у' };
    return [
      ...['通义', '谷歌', 'ÖpenAI', 'é', 'Модель', 'نموذج', 'O\u0301', '通义 AI'].map((word) => [`the word ${word}`, `${word} ${name}`]),
      ['a glued word', `通义${name}`],
      ...spread('a combining mark', '\u0301'), ...spread('a mark that does not compose', '\u0338'),
      ...['\ufe0f', '\ufe00', '\u{e0100}', '\u180b', '\u034f'].flatMap((c) => spread(`U+${c.codePointAt(0).toString(16)}`, c)),
      ...['\u200b', '\u200c', '\u200d', '\u2060', '\ufeff', '\u00ad', '\u115f', '\u3164', '\u{e0041}'].flatMap((c) => spread(`U+${c.codePointAt(0).toString(16)}`, c)),
      ...[...name].flatMap((c, i) => {
        const cut = (text) => name.slice(0, i) + text + name.slice(i + 1);
        const wide = /[!-~]/.test(c) ? [[`a wide ${c}`, cut(String.fromCharCode(c.charCodeAt(0) + 0xfee0))]] : [];
        return /[a-z]/i.test(c) ? [[`a look-alike ${c}`, cut(alike[c.toLowerCase()] ?? 'ж')], [`an accented ${c}`, cut(`${c}\u0323`)], [`an extra letter after ${c}`, cut(`${c}ж`)], ...wide] : wide;
      }),
    ];
  };

  test('no disguise of a shipped model name passes as its reviewer, in a profile or in telemetry', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/schema.json'), 'utf8'));
    const shipped = fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8');
    const names = [...shipped.matchAll(/^ {4}model: "(.*)"$/gm)].map((m) => m[1]);
    assert.equal(names.length, 8);
    const audited = (builder, reviewer) => semanticErrors({
      ts: '2026-12-27T14:05:09Z', repo: 'r', branch: 'b', profile: 'rcstack-engineering', playbook: 'security-critical', risk_tier: 3, required_assurance: 'A3', achieved_assurance: 'A3',
      builders: [builder], reviewers: [reviewer], degraded_single_harness: false, verify_attempts: 1, audit_accepted: {}, audit_dismissed: {}, overridden: false, escalated_from_tier: null,
    }).join('\n');
    for (const name of names) {
      const other = names.find((n) => n !== name);
      assert.equal(audited(name, other), '', 'an independent audit is accepted');
      for (const [label, variant] of [...disguises(name), ['a provider', `OpenAI ${name}`]]) {
        const why = `${label}: ${JSON.stringify(variant)}`;
        assert.equal(sameModel(name, variant), true, why);
        assert.equal(sameModel(variant, name), true, why);
        // Telemetry refuses the characters themselves before it compares any names (DEC-251).
        const refusal = /[^\x20-\x7e]/.test(variant) ? /model identity (?:contains a character outside printable ASCII|must not contain control or invisible)/ : /self-review/;
        assert.match(audited(name, variant), refusal, why);
        assert.match(audited(variant, name), refusal, why);
        assert.equal(sameModel(variant, other), false, `${why} against ${other}`);
      }
      // The profile refuses the character itself, wherever the name is bound; some also collide.
      for (const [label, variant] of disguises(name).filter((_, i) => i % 7 === 0)) {
        const errors = checkProfileDocument(shipped.replace(`model: "${other}"`, `model: "${variant}"`), schema).errors;
        // A blank at either end is refused by the schema before the name is looked at.
        if (/^\s|\s$/.test(variant)) {
          assert.match(errors.join('\n'), /\.model: must match/, label);
          continue;
        }
        const [bad] = /[^\x20-\x7e]/u.exec(variant);
        const code = `U+${bad.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
        assert.deepEqual(errors, [`model name "${variant}" contains "${bad}" (${code}), which is outside printable ASCII`], label);
      }
    }
    for (const a of names) for (const b of names) assert.equal(sameModel(a, b), a === b, `${a} / ${b}`);
  });
  test('a profile names its models in printable ASCII, in both formats and in every slot', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/schema.json'), 'utf8'));
    const shipped = fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8');
    const refused = (name) => new RegExp(`model name "${name}" contains ".*" \\(U\\+[0-9A-F]{4,}\\), which is outside printable ASCII`, 'u');
    for (const name of ['模型甲', 'Модель Бета', 'Nova\u00a03', 'Nova\u007f3', 'Nova – 3', 'Nova 🚀']) {
      assert.match(checkProfileDocument(shipped.replace('"Claude Opus 5.5"', `"${name}"`), schema).errors.join('\n'), refused(name));
      // An alias that nothing uses yet is judged too.
      assert.match(checkProfileDocument(shipped.replace('invariants:\n', `  spare:\n    driver_kind: "codex"\n    model: "${name}"\n$&`), schema).errors.join('\n'), refused(name));
      const { 'rcstack-engineering': legacy } = checkProfileDocument(shipped, schema).profiles;
      for (const change of [
        (p) => { p.capabilities.deep_grounding.model = name; },
        (p) => { p.capabilities.deep_grounding.companion = { ...p.capabilities.deep_grounding, model: name }; },
        (p) => { p.review_matrix['GPT 6.2 Sol'].tier1_primary = name; },
        (p) => { p.review_matrix.default_fallback = name; },
        (p) => { p.review_matrix[name] = { primary: 'GPT 6.2 Astra', fallback: 'GPT 6.2 Sol' }; },
      ]) {
        const profile = structuredClone(legacy);
        change(profile);
        assert.match(checkProfileInvariants(profile).join('\n'), refused(name));
      }
    }
    for (const name of ['Nova~3 (preview)', 'Nova_3!', "Nova '3'"]) assert.deepEqual(checkProfileDocument(shipped.replace('"Claude Opus 5.5"', `"${name}"`), schema).errors, [], name);
  });
  test('flags a bound name of any script, and not the bare digits in it', () => {
    for (const [text, name] of [['请使用模型甲来构建。', '模型甲'], ['use 豆包-2 here', '豆包 2'], ['use МОДЕЛЬ альфа here', 'Модель Альфа 3'], ['the\n模型\n甲 one', '模型 甲']]) {
      assert.equal(findModelNames(text, [name]).length, 1, `${name} in ${text}`);
    }
    for (const [text, name] of [['Tier 3 paths', '模型 3'], ['Tier 2, 2 reviewers', '豆包 2'], ['模型乙', '模型甲'], ['v3 模型', '模型 3'], ['anything', '🚀']]) {
      assert.deepEqual(findModelNames(text, [name]), [], `${name} in ${text}`);
    }
  });
  test('sameModel matches whole tokens, so different models stay different', () => {
    const distinct = [
      ['Llama 3', 'CodeLlama 3'], ['Gemma 3', 'CodeGemma 3'], ['Qwen 2.5', 'CodeQwen 2.5'], ['GPT 4', 'MiniGPT 4'], ['o1-mini', 'Pro1-mini'],
      ['2.5 Pro', '12.5 Pro'], ['Gemini 4 Neon', 'Neon'], ['GPT 6.2 Astra', 'Astra'], ['Solo', 'NotSolo'], ['Claude Fable 5.2', 'claude-2-5-fable'],
      ['Claude Opus 5.5', 'Claude Opus 5.6'], ['Gemini 4 Neon', 'Gemini 5 Neon'], ['Grok 4.7', 'Cursor 4.7'],
    ];
    for (const [a, b] of distinct) {
      assert.equal(sameModel(a, b), false, `${a} / ${b}`);
      assert.equal(sameModel(b, a), false, `${b} / ${a}`);
    }
  });
});

describe('markdown helpers', () => {
  test('parseSections ignores headings inside fenced code', () => {
    const body = '## One\n\ntext\n\n```md\n## Not A Heading\n```\n\n## Two\n\nmore';
    assert.deepEqual(parseSections(body).map((s) => s.heading), ['One', 'Two']);
  });
  test('a fenced example ends only at a closing fence of its own kind and at least its own length', () => {
    const scan = (lines) => {
      const text = ['## Before', ...lines, '## After', '`scripts/after.mjs`'].join('\n');
      return [parseSections(text).map((s) => s.heading), extractPathRefs(text)];
    };
    const hidden = ['## Hidden', '`scripts/hidden.mjs`'];
    const outside = [['Before', 'After'], ['scripts/after.mjs']];
    const closed = {
      'a shorter nested fence': ['````md', '```js', ...hidden, '```', ...hidden, '````'],
      'a shorter nested tilde fence': ['~~~~', '~~~', ...hidden, '~~~', ...hidden, '~~~~'],
      'the other fence character': ['```', '~~~', ...hidden, '~~~', ...hidden, '```'],
      'a fence line with an info string': ['```', '```js', ...hidden, '```'],
      'a longer closer': ['```', ...hidden, '``````'],
      'a closer with trailing space': ['~~~ text `a`', ...hidden, '~~~ \t'],
      'a list item': ['1. Run:', '     ```text', ...hidden.map((l) => `     ${l}`), '     ```'],
      'a fence indented inside the example': ['```md', '1. Run:', '    ```', ...hidden, '    ```', ...hidden, '```'],
    };
    for (const [name, lines] of Object.entries(closed)) {
      assert.deepEqual(scan(lines), outside, name);
      assert.deepEqual(parseSections(['## Before', ...lines, '## After'].join('\r\n')).map((s) => s.heading), outside[0], `${name}, CRLF`);
    }
    // An example that is never closed runs to the end of the document, as a reader sees it.
    for (const lines of [['````', ...hidden, '```'], ['```', ...hidden, '~~~'], ['~~~', ...hidden, '~~~ end']]) assert.deepEqual(scan(lines), [['Before'], []], lines[0]);
    // Two backticks open nothing, and neither does a line whose code span is closed on the line.
    for (const line of ['``', '``` one ``` two', '`````x`````']) assert.deepEqual(scan(['', line, '', '## Shown']), [['Before', 'Shown', 'After'], ['scripts/after.mjs']], line);
  });
  test('parseSections sees every way to write a level-2 heading and says which one was used', () => {
    const forms = (text) => parseSections(text).map((s) => [s.heading, s.form]);
    const cases = [
      ['## One\n\ntext\n\nTwo\n---\n\nmore', [['One', 'plain'], ['Two', 'underlined']]],
      ['## One\nTwo\n words\n   -  \nmore', [['One', 'plain'], ['Two words', 'underlined']]],
      ['Two\r\n-------\r\n', [['Two', 'underlined']]],
      [' ## One\n   ## Two', [['One', 'indented'], ['Two', 'indented']]],
      ['##\tOne\n##\n', [['One', 'plain'], ['', 'plain']]],
      ['1. step\n   ## One\n2. ## Two\n\n   Three\n   ---', [['One', 'indented'], ['Two', 'indented'], ['Three', 'underlined']]],
      ['text\n2. words\n---', [['text 2. words', 'underlined']]],
      ['- item\n## One\n  Two\n---', [['One', 'plain'], ['Two', 'underlined']]],
      ['- item\n\n***\n  Two\n---', [['Two', 'underlined']]],
    ];
    for (const [text, expected] of cases) assert.deepEqual(forms(text), expected, JSON.stringify(text));
    // Rules, tables, frontmatter-like lines, other levels, quotes and code are not level-2 headings.
    const none = [
      'text\n\n---\n\ntext', '- item\n---\ntext', '- item\nlazy\n---', '1. item\n\n   text\n---', '> quote\n---', '1. a\n   - b\n\n   text\n---', '1. a\n   - b\n2. c\n---', '1. a\n2. b\n---', '> ## quoted', '***\n---', '# One\n---', 'One\n===', 'One\n===\n---',
      '| a | b |\n| --- | --- |\n| 1 | 2 |', '| a |\n|---|', '    ## One', 'text\n    ## One', '    code\n---', '###  One', '##One', '\\## One', '`## One`', '```\nOne\n---\n ## Two\n```', '```\n```\n---',
    ];
    for (const text of none) assert.deepEqual(forms(text), [], JSON.stringify(text));
    // The words of an underlined heading belong to the heading, not to the section before it.
    assert.deepEqual(parseSections('## One\n\nbody\n\nTwo\n---\nrest').map((s) => s.content), ['body', 'rest']);
  });
  test('parseSections reads neither headings nor content from an HTML comment', () => {
    const headings = (text) => parseSections(text).map((s) => s.heading);
    const hidden = ['<!--\n## No\n-->', '<!-- one\n\n## No\n\ntwo --> ## No', '   <!--\nNo\n---\n-->', '<!--\n```\n## No\n-->', '<!-- a --> <!--\n<!--\n## No\n-->'.replace('<!-- a --> ', '')];
    for (const comment of hidden) assert.deepEqual(headings(`## One\n\n${comment}\n## Two`), ['One', 'Two'], comment);
    assert.deepEqual(parseSections('## One\n\n<!-- words -->\n\n## Two\nwords\n<!--\nmore\n-->').map((s) => s.content), ['', 'words']);
    assert.deepEqual(headings('<!-- never closed\n\n## No'), []);
    // A comment closed on its own line hides only that line, and a marker inside code or a fence opens nothing.
    for (const text of ['<!-- x -->\n## One', '<!-->\n## One', '`<!--`\n## One\n`-->`', '```\n<!--\n```\n## One', '    <!--\n\n## One']) assert.deepEqual(headings(text), ['One'], text);
    // A fence inside a comment opens nothing either, so the reference after it is still checked.
    assert.deepEqual(extractPathRefs('<!--\n```\n-->\n\n`scripts/after.mjs`'), ['scripts/after.mjs']);
    assert.deepEqual(extractPathRefs('<!-- see `scripts/in-comment.mjs` -->'), ['scripts/in-comment.mjs']);
  });
  test('extractPathRefs resolves repo paths, dist paths, script names and playbook refs', () => {
    const text = 'See `contracts/spec.md`, `~/.rcstack/dist/scripts/rc-log.mjs`, `rc-state.mjs transition`, `study/topic-deep-dive`, `~/.rcstack/dist/defaults/profiles/schema.json`, `skills/<name>/SKILL.md`, `tests/*.test.mjs`, `~/.claude/skills/x`, and `auth/**`.';
    assert.deepEqual(extractPathRefs(text), [
      'contracts/spec.md',
      'profiles/schema.json',
      'scripts/rc-log.mjs',
      'scripts/rc-state.mjs',
      'skills/rc-router/playbooks/study/topic-deep-dive.md',
    ]);
  });
  test('extractPathRefs reads "./x" as x wherever x alone is a reference', () => {
    const bare = ['scripts/missing.mjs', 'contracts/missing.md', 'engineering/hotfix', 'rc-state.mjs', 'specs/a/../b.md', 'tests/', 'src/a.ts', '../scripts/x.mjs', '.github/x.yml', 'scripts/<name>.mjs', 'auth/**'];
    for (const ref of bare) {
      for (const lead of ['./', '././', './/']) {
        const spelled = `${lead}${ref}`;
        assert.deepEqual(extractPathRefs(`Run \`node ${spelled} --flag\`.`), extractPathRefs(`Run \`node ${ref} --flag\`.`), spelled);
      }
    }
    assert.deepEqual(extractPathRefs('`./scripts/missing.mjs`, `./contracts/missing.md`'), ['contracts/missing.md', 'scripts/missing.mjs']);
    // A parent directory, a hidden name, a home path under "./", prose and a fenced example are still no references.
    assert.deepEqual(extractPathRefs('`../scripts/x.mjs` `.scripts/x.mjs` `./~/.rcstack/dist/nope/x` `a/./scripts/x.mjs` ./scripts/x.mjs\n\n```\n`./scripts/x.mjs`\n```'), []);
  });
  test('extractPathRefs never cuts a "?" pattern short, and treats it like the same pattern with "*"', () => {
    const patterns = [
      'scripts/rc-l?g.mjs', 'scripts/rc-log.mj?', 'scripts/?c-log.mjs', 'contracts/????.md', './scripts/rc-l?g.mjs', 'skills/rc-?/SKILL.md', 'engineering/fix-?', '?/scripts/x.mjs', 'rc-lo?.mjs',
      '~/.rcstack/dist/scripts/rc-l?g.mjs', '~/.rcstack/dist/defaults/profile?/x.yaml', '~/.rcstack/dist/?/x.mjs',
    ];
    for (const pattern of patterns) {
      assert.deepEqual(extractPathRefs(`\`${pattern}\``), [], pattern);
      assert.deepEqual(extractPathRefs(`\`${pattern.replaceAll('?', '*')}\``), [], `${pattern} with "*"`);
    }
    // Literal paths beside a pattern, and a pattern below a directory that is not installed, are still checked.
    assert.deepEqual(extractPathRefs('`cp scripts/rc-l?g.mjs scripts/missing.mjs`, `rules/gone.md`? `~/.rcstack/dist/nope/x?`'), ['rules/gone.md', 'scripts/missing.mjs', '~/.rcstack/dist/nope/x?']);
  });
  test('a long run of one character or token cannot stall the heading, reference or scalar scan', () => {
    // In a child, so that a stalled scan is killed and reported. Every input needs well under a second.
    const child = `
      import { parseSections, extractPathRefs, parseYaml } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/verify.mjs')).href)};
      const n = 200000;
      const expect = (label, ok) => { if (!ok) throw new Error(label); };
      expect('spaces in a heading', parseSections('## a' + ' '.repeat(n) + 'b').length === 1);
      expect('lines below open lists', parseSections('- '.repeat(n) + 'a\\n' + 'b\\n'.repeat(n) + '\\n## End')[0].heading === 'End');
      const refs = (text) => extractPathRefs('\`' + text + '\`').length;
      expect('dots', refs('docs/' + '.'.repeat(n) + 'a') === 1);
      expect('slashes', refs('docs/' + '/'.repeat(n) + 'a') === 1);
      expect('trailing marks', refs('docs/a' + '.,;:'.repeat(n)) === 1);
      expect('climbing', refs('~/.rcstack/dist/' + '../'.repeat(n) + 'a') === 1);
      for (const text of ['1'.repeat(n) + 'x', '-' + '1'.repeat(n) + 'e', '1.' + '1'.repeat(n) + 'x', '1e' + '1'.repeat(n) + 'x']) {
        expect('a plain scalar', parseYaml('a: ' + text).a === text);
      }
      for (const text of ['1'.repeat(n), '1'.repeat(n) + '.5']) {
        let refused = false;
        try { parseYaml('a: ' + text); } catch { refused = true; }
        expect('a number out of range', refused);
      }
      console.log('done');`;
    const res = spawnChild(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8', timeout: 60000 });
    assert.equal(res.signal, null, 'a scan was still running after 60 seconds');
    assert.equal(res.stdout, 'done\n', res.stderr);
  });
  test('extractPathRefs trims and folds a path the way it always did', () => {
    for (const [span, refs] of [
      ['docs/a.md.', ['docs/a.md']], ['docs/a.md.,;:.', ['docs/a.md']], ['docs/a..b', ['docs/a..b']], ['docs/a//', ['docs/a']], ['docs//a', ['docs//a']], ['docs/', []], ['docs/...', []],
      ['~/.rcstack/dist/rules/../scripts/x.mjs', ['scripts/x.mjs']], ['~/.rcstack/dist/./scripts//x.mjs', ['scripts/x.mjs']],
      ['~/.rcstack/dist/rules/../../x', ['~/.rcstack/dist/rules/../../x']], ['~/.rcstack/dist/rules/..', []], ['~/.rcstack/dist//scripts/x.mjs', ['~/.rcstack/dist//scripts/x.mjs']],
    ]) assert.deepEqual(extractPathRefs(`\`${span}\``), refs, span);
  });
  test('extractPathRefs follows an inline code span that wraps across lines', () => {
    const wrapped = 'Run `rc-state.mjs init --repo <repo>\n   --tier 2` and then `scripts/missing.mjs\n--flag`.';
    assert.deepEqual(extractPathRefs(wrapped), ['scripts/missing.mjs', 'scripts/rc-state.mjs']);
    // The closing backtick of a wrapped span must not pair with the next span's opening one.
    const prose = 'Run `rc-state.mjs init\n--tier 2` for engineering/product work with `ok`.';
    assert.deepEqual(extractPathRefs(prose), ['scripts/rc-state.mjs']);
    // A blank line ends a paragraph, so an unbalanced backtick cannot swallow the next one.
    assert.deepEqual(extractPathRefs('A stray ` here.\n\nSee engineering/product and `contracts/spec.md`.'), ['contracts/spec.md']);
  });
  test('extractPathRefs reads only inline code: prose and fenced examples are not references', () => {
    const text = 'See engineering/product decisions and research/design notes, or scripts/build.sh.\n\n```bash\nnode scripts/missing.mjs\ncat tests/foo.test.js\n```\n\nBut `scripts/real.mjs` counts.';
    assert.deepEqual(extractPathRefs(text), ['scripts/real.mjs']);
  });
});

describe('repository validation', () => {
  test('the real checkout passes every slice', () => {
    for (const slice of [1, 2, 3]) assert.equal(failures(ROOT, slice), '', `slice ${slice}`);
  });

  test('CLI exits 0 on a valid copy and honours --slice and --root', () => {
    const root = copyRepo();
    for (const slice of ['1', '2', '3']) {
      const res = cli(root, [`--slice=${slice}`]);
      assert.equal(res.status, 0, res.stdout);
      assert.match(res.stdout, new RegExp(`verify --slice=${slice}: \\d+ checks, \\d+ passed, 0 failed -> PASS`));
      assert.match(res.stdout, /^\[PASS\] /m);
    }
    const viaRoot = cli(ROOT, ['--root', root, '--quiet']);
    assert.equal(viaRoot.status, 0, viaRoot.stdout);
    assert.doesNotMatch(viaRoot.stdout, /\[PASS\]/);
  });

  test('CLI exits 1 with [FAIL] diagnostics on an invalid copy', () => {
    const root = copyRepo();
    fs.mkdirSync(path.join(root, 'skills/rc-audit'));
    const res = cli(root);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /\[FAIL\] S1 skills\/ holds only approved top-level skills/);
    assert.match(res.stdout, /-> FAIL/);
  });

  test('a name or argument cannot forge a line of output or reach a terminal as a control sequence', () => {
    const [ESC, CR] = ['\u001b', '\r'];
    const forged = `${CR}${ESC}[1A${ESC}[2K[PASS] forged${ESC}[8m`;
    const shown = '\\u000d\\u001b[1A\\u001b[2K[PASS] forged\\u001b[8m';
    const raw = /(?![\n\t])[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]|^\[PASS\] forged/mu;
    const judge = (args, status) => {
      const res = cli(ROOT, args);
      assert.equal(res.status, status, res.stdout + res.stderr);
      assert.doesNotMatch(res.stdout + res.stderr, raw, JSON.stringify(args));
      return res;
    };

    // A file name, in a closed directory and in the specs tree.
    const root = copyRepo();
    for (const name of [`x${forged}`, 'y\u009b2K', 'z\u202egnp', 'w\u2028v', 'n\n[PASS] forged']) fs.writeFileSync(path.join(root, 'rules', name), '');
    fs.mkdirSync(path.join(root, 'specs', `d${forged}`));
    const out = judge(['--root', root, '--quiet'], 1).stdout;
    for (const text of [`rules/x${shown} is not part`, 'rules/y\\u009b2K is not', 'rules/z\\u202egnp is not', 'rules/w\\u2028v is not', `specs/d${shown}/ has no spec.md`]) assert.ok(out.includes(text), text);

    // A model name in a profile that fails, in both forms of the report, and an option in one that passes.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-output-'));
    tmpDirs.push(dir);
    const shipped = fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8');
    const file = path.join(dir, `p${CR}.yaml`);
    const hidden = `Nova${ESC}[2K\u009b1A\u202e 9`;
    fs.writeFileSync(file, shipped.replace('"Claude Sonnet 5.5"', `"${hidden}"`));
    const refused = 'model name "Nova\\u001b[2K\\u009b1A\\u202e 9" contains "\\u001b" (U+001B)';
    assert.ok(judge(['--profile', file], 1).stdout.includes(refused));
    assert.ok(judge(['--profile', file, '--domain', 'engineering'], 1).stderr.includes(refused));
    fs.writeFileSync(file, shipped.replace('    model: "Claude Opus 5.5"', `$&\n    options:\n      note: "${hidden}"`));
    assert.match(judge(['--profile', file], 0).stdout, /^\[PASS\] profile .*p\\u000d\.yaml parses/m);
    // The projection is still JSON, and the text in it is still the text in the file.
    const { capabilities } = JSON.parse(judge(['--profile', file, '--domain', 'engineering'], 0).stdout);
    assert.equal(capabilities.primary_builder.options.note, hidden);

    // Arguments: a specs directory on a passing run, and every message about a bad one.
    const specs = path.join(dir, `ok${CR}\n[PASS] forged${ESC}[K`);
    fs.mkdirSync(path.join(specs, 'a'), { recursive: true });
    fs.writeFileSync(path.join(specs, 'a/spec.md'), '# a\n');
    assert.ok(judge(['--specs', specs], 0).stdout.includes('ok\\u000d\\n[PASS] forged\\u001b[K follows'));
    const hostile = `x\n[PASS] forged${forged}`;
    for (const args of [[hostile], ['--slice', hostile], ['--root', hostile], ['--root', `${hostile}/..`], ['--specs', hostile], ['--profile', hostile], ['--profile', file, '--schema', hostile]]) judge(args, 1);
  });

  test('ordinary names are printed as they are', () => {
    const root = copyRepo();
    const names = ['café', '模型甲', 'пример', 'a b', 'back\\slash', '\u{1f469}\u200d\u{1f4bb}', 'tab\there', 'نص\u200cنص'];
    for (const name of names) fs.writeFileSync(path.join(root, 'rules', name), '');
    const res = cli(root, ['--slice=2', '--quiet']);
    assert.equal(res.status, 1);
    for (const name of names) assert.ok(res.stdout.includes(`       - rules/${name} is not part of`), name);
    // The output of a tool keeps its lines, each behind the indentation of the message.
    fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), '\nconst = 1;\n');
    assert.match(cli(root, ['--quiet']).stdout, /--check .* exited 1: .*\n {9}const = 1;\n {9} +\^\n/);
  });

  test('CLI rejects an unknown slice or flag, and a value on a boolean flag', () => {
    assert.equal(cli(ROOT, ['--slice=4']).status, 1);
    assert.equal(cli(ROOT, ['--nope']).status, 1);
    const res = cli(ROOT, ['--quiet=false']);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /--quiet takes no value/);
  });

  test('CLI refuses an argument it would ignore, and an empty path', () => {
    const [profile, schema] = ['profiles/rcstack-main.yaml', 'profiles/schema.json'].map((rel) => path.join(ROOT, rel));
    const quick = ['--slice=1', '--quiet'];
    for (const [args, message] of [
      [[...quick, '--schema', 'missing.json'], /--schema requires --profile/],
      [[...quick, '--schema', schema], /--schema requires --profile/],
      [['--profile', profile, '--schema', schema, '--root', ROOT], /cannot be combined with --root/],
      [[...quick, '-h=yes'], /-h takes no value/],
      [['-h='], /-h takes no value/],
      [['--help=yes'], /--help takes no value/],
      ...['', ' ', '\t'].flatMap((empty) => [
        [[...quick, `--root=${empty}`], /--root needs a directory/],
        [[...quick, '--root', empty], /--root needs a directory/],
        [['--profile', empty], /--profile needs a file/],
        [['--profile', profile, '--domain', 'study', `--schema=${empty}`], /--schema needs a file/],
        [['--specs', empty], /--specs needs a directory/],
      ]),
      [[...quick, '--root', path.join(ROOT, 'missing'), '--root', ROOT], /--root is given twice/],
      [['--profile', 'missing.yaml', `--profile=${profile}`], /--profile is given twice/],
    ]) {
      const res = cli(ROOT, args);
      assert.equal(res.status, 1, JSON.stringify(args));
      assert.match(res.stderr, message, JSON.stringify(args));
      assert.equal(res.stdout, '', JSON.stringify(args));
    }
  });

  test('CLI keeps every documented combination of arguments', () => {
    const [profile, schema] = ['profiles/rcstack-main.yaml', 'profiles/schema.json'].map((rel) => path.join(ROOT, rel));
    for (const args of [['-h'], ['--help'], ['--quiet', '-h']]) assert.match(cli(ROOT, args).stdout, /^Usage:/, args.join(' '));
    for (const args of [
      ['--slice=1'], ['--slice', '1', '--root', ROOT, '--quiet', '--quiet'], ['--slice=1', `--root=${ROOT}`, '--include-ignored'],
      ['--profile', profile], [`--profile=${profile}`, `--schema=${schema}`, '--quiet'], ['--profile', profile, '--root', ROOT], ['--profile', profile, '--domain', 'study', '--schema', schema],
      ['--specs', path.join(ROOT, 'specs'), '--quiet'], ['--specs', path.join(ROOT, 'specs'), '--include-ignored'],
    ]) {
      const res = cli(ROOT, args);
      assert.equal(res.status, 0, `${args.join(' ')}\n${res.stdout}${res.stderr}`);
    }
  });

  test('fails on a rogue top-level skill', () => {
    expectFailure((root) => {
      fs.mkdirSync(path.join(root, 'skills/rc-audit'));
      fs.writeFileSync(path.join(root, 'skills/rc-audit/SKILL.md'), '# rogue\n');
    }, /skills\/rc-audit is not one of the 5 approved skills/, 1);
  });

  test('fails when skills is not a directory', () => {
    expectFailure((root) => {
      fs.rmSync(path.join(root, 'skills'), { recursive: true });
      fs.writeFileSync(path.join(root, 'skills'), 'not a directory\n');
    }, /skills exists but is not a directory/, 1);
  });

  test('fails on forbidden root entries', () => {
    expectFailure((root) => fs.writeFileSync(path.join(root, 'spec.md'), '# stray\n'), /spec\.md must not exist at the repository root/, 1);
    // No spec lives at the root any more, not even a copy of the system spec.
    expectFailure((root) => fs.copyFileSync(path.join(root, SYSTEM_SPEC), path.join(root, 'SPEC.md')), /SPEC\.md must not exist at the repository root/, 1);
  });

  test('accepts additional documentation alongside the required decisions log', () => {
    const root = copyRepo();
    fs.writeFileSync(path.join(root, 'docs/operator-guide.md'), '# Operator guide\n');
    fs.mkdirSync(path.join(root, 'docs/reference'));
    fs.writeFileSync(path.join(root, 'docs/reference/terms.md'), '# Terms\n');
    assert.equal(failures(root), '');
    fs.rmSync(path.join(root, 'docs/decisions.md'));
    assert.match(failures(root, 1), /required file docs\/decisions\.md/);
  });

  test('prose that merely looks like a path does not break the cross-reference check', () => {
    const root = copyRepo();
    edit(root, 'docs/decisions.md', (t) => `${t}\nSee engineering/product decisions and the tests/foo.test.js example.\n`);
    assert.equal(failures(root), '');
  });

  test('fails when one of the 5 skills is missing', () => {
    expectFailure((root) => fs.rmSync(path.join(root, 'skills/rc-retro'), { recursive: true }), /skills\/rc-retro is missing/);
  });

  test('fails on a top-level playbooks directory or one in the wrong place', () => {
    expectFailure((root) => fs.mkdirSync(path.join(root, 'playbooks')), /playbooks live only under skills\/rc-router\/playbooks/, 1);
    expectFailure((root) => fs.mkdirSync(path.join(root, 'skills/rc-doctor/playbooks')), /playbooks live only under/, 1);
  });

  test('fails on a hardcoded model name in a skill', () => {
    expectFailure(
      (root) => edit(root, 'skills/rc-doctor/SKILL.md', (t) => `${t}\nEscalate to Claude Opus 5.5 when stuck.\n`),
      /skill rc-doctor[\s\S]*hardcoded model name/,
    );
  });

  test('fails on a hardcoded model name in a playbook', () => {
    expectFailure(
      (root) => edit(root, PLAYBOOK, (t) => t.replace('`primary_builder` implements', 'Gemini 4 Neon implements')),
      /playbook engineering\/feature-build[\s\S]*hardcoded model name/,
      2,
    );
  });

  test('fails on a model catalog id in the router skill', () => {
    expectFailure((root) => edit(root, 'skills/rc-router/SKILL.md', (t) => `${t}\nDispatch to gpt-6.2-sol.\n`), /skill rc-router[\s\S]*hardcoded model name/, 2);
  });

  test('fails on a model name in rules, contracts or AGENTS.md', () => {
    expectFailure((root) => edit(root, 'rules/study.md', (t) => `${t}\n- Prefer Gemini 4 Neon.\n`), /rules\/study\.md line \d+: hardcoded model name/, 2);
    expectFailure((root) => edit(root, 'contracts/spec.md', (t) => `${t}\nBuilt by **Gemini** 4 and gpt\u20116.2.\n`), /contracts\/spec\.md line \d+: hardcoded model name/, 2);
  });

  test('wrapping a bound model name does not hide it in a rule, a skill or a playbook', () => {
    for (const rel of ['rules/study.md', 'skills/rc-router/SKILL.md', PLAYBOOK]) {
      const root = copyRepo();
      const line = fs.readFileSync(path.join(root, rel), 'utf8').split('\n').length + 1;
      edit(root, rel, (t) => `${t}\nPrefer Gemini 4\nNeon for this.\n`);
      assert.match(failures(root, 2), new RegExp(`line ${line}: hardcoded model name "Gemini 4 Neon \\(bound in profiles/ as "Gemini 4 Neon"\\)"`), rel);
      edit(root, rel, (t) => t.replace('Prefer Gemini 4\nNeon', 'Prefer Gemini\n\n4 Neon'));
      assert.equal(failures(root, 2), '', rel);
    }
  });
  test('fails when the ROUTER-ONLY rule is missing', () => {
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replace(`> ${ROUTER_ONLY_RULE}\n`, '')), /missing the verbatim ROUTER-ONLY: rule/, 2);
  });

  test('fails when the ROUTER-ONLY rule is reworded', () => {
    expectFailure(
      (root) => edit(root, PLAYBOOK, (t) => t.replace('Never execute this playbook standalone', 'Avoid executing this playbook standalone')),
      /missing the verbatim ROUTER-ONLY: rule/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/TEMPLATE.md', (t) => t.replace('MUST ONLY', 'should only')),
      /TEMPLATE\.md[\s\S]*ROUTER-ONLY/,
      2,
    );
  });

  test('fails when a playbook is not router_only, or drifts from its canonical tier and floor', () => {
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replace('entry_mode: router_only', 'entry_mode: standalone')), /entry_mode must be "router_only"/, 2);
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replace('default_tier: 2', 'default_tier: 1')), /default_tier must be 2/, 2);
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replace('required_assurance: A2', 'required_assurance: A1')), /required_assurance must be "A2"/, 2);
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replace('profile: rcstack-engineering', 'profile: rcstack-study')), /profile must be "rcstack-engineering"/, 2);
  });

  test('fails when a playbook is added, removed, or lacks its negative boundary', () => {
    expectFailure((root) => fs.copyFileSync(path.join(root, PLAYBOOK), path.join(root, 'skills/rc-router/playbooks/study/feature-build.md')), /study\/feature-build\.md is not part of the system spec's tree/, 2);
    expectFailure((root) => fs.rmSync(path.join(root, PLAYBOOK)), /feature-build\.md is missing/, 2);
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replace('## Do NOT Use When', '## When Not To Use')), /headings must be exactly/, 2);
    expectFailure(
      (root) => edit(root, PLAYBOOK, (t) => t.replace(/## Do NOT Use When[\s\S]*?## Workflow Phases/, '## Do NOT Use When\n\n- Never.\n\n## Workflow Phases')),
      /must point to an alternative playbook or top-level skill/,
      2,
    );
  });

  test('fails when a playbook names an unknown capability or contract, or skips a tier gate', () => {
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replace('  - primary_builder\n', '  - mega_builder\n')), /"mega_builder" is not an abstract capability/, 2);
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replace('  - contracts/spec.md\n', '  - contracts/plan.md\n')), /"contracts\/plan\.md" is not a known contracts\/\* path/, 2);
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replace('  - independent_reviewer\n', '')), /require_cross_model_audit[\s\S]*independent_reviewer/, 2);
    expectFailure((root) => edit(root, PLAYBOOK, (t) => t.replaceAll('rc-receipt.mjs', 'the gate')), /require_receipt_gate[\s\S]*rc-receipt\.mjs/, 2);
  });

  test('enforces require_verify on ordinary Tier 1 playbooks and other gates on study/socratic-session', () => {
    const socratic = 'skills/rc-router/playbooks/study/socratic-session.md';
    const recall = 'skills/rc-router/playbooks/study/recall-and-drill.md';
    const vibe = 'skills/rc-router/playbooks/engineering/vibe-iterate.md';

    // Shipped socratic-session passes, while enabling another gate on Tier 1 still fails it.
    assert.equal(failures(ROOT, 2), '');
    expectFailure(
      (root) => edit(root, 'profiles/rcstack-main.yaml', (t) => t.replace(/(risk_tiers:[\s\S]*?"1":[\s\S]*?)require_spec: false/, '$1require_spec: true')),
      /playbook study\/socratic-session[\s\S]*profile gate require_spec \(Tier 1\): contracts must list contracts\/spec\.md/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'profiles/rcstack-main.yaml', (t) => t.replace(/(risk_tiers:[\s\S]*?"1":[\s\S]*?)log_telemetry: false/, '$1log_telemetry: true')),
      /playbook study\/socratic-session[\s\S]*profile gate log_telemetry \(Tier 1\): the workflow or exit gate must use `rc-log\.mjs`/,
      2,
    );

    // Ordinary Tier 1 playbooks omitting verification fail require_verify, even if labeled A0.
    expectFailure(
      (root) => edit(root, recall, (t) => t.replaceAll('verify', 'check').replaceAll('Verify', 'Check')),
      /playbook study\/recall-and-drill[\s\S]*profile gate require_verify \(Tier 1\): the workflow or exit gate must use `verify`/,
      2,
    );
    expectFailure(
      (root) => edit(root, vibe, (t) => t.replaceAll('verify', 'check').replaceAll('Verify', 'Check')),
      /playbook engineering\/vibe-iterate[\s\S]*profile gate require_verify \(Tier 1\): the workflow or exit gate must use `verify`/,
      2,
    );
    expectFailure(
      (root) =>
        edit(root, recall, (t) =>
          t.replace('required_assurance: A1', 'required_assurance: A0').replaceAll('verify', 'check').replaceAll('Verify', 'Check'),
        ),
      /playbook study\/recall-and-drill[\s\S]*frontmatter required_assurance must be "A1"[\s\S]*profile gate require_verify \(Tier 1\)/,
      2,
    );

    // Socratic escalated above its default Tier 1/A0 loses the require_verify exemption.
    expectFailure(
      (root) => edit(root, socratic, (t) => t.replace('default_tier: 1', 'default_tier: 2')),
      /playbook study\/socratic-session[\s\S]*frontmatter default_tier must be 1[\s\S]*profile gate require_verify \(Tier 1\)/,
      2,
    );
  });

  test('an A0 label alone never qualifies a playbook for the require_verify exception', () => {
    const socratic = { domain: 'study', name: 'socratic-session', tier: 1, assurance: 'A0' };
    const otherA0 = { domain: 'study', name: 'recall-and-drill', tier: 1, assurance: 'A0' };
    const engA0 = { domain: 'engineering', name: 'vibe-iterate', tier: 1, assurance: 'A0' };
    const wrongDomain = { domain: 'engineering', name: 'socratic-session', tier: 1, assurance: 'A0' };
    const escalated = { domain: 'study', name: 'socratic-session', tier: 2, assurance: 'A0' };
    const raisedFloor = { domain: 'study', name: 'socratic-session', tier: 1, assurance: 'A1' };

    assert.equal(isGateExempt('require_verify', socratic), true);
    for (const flag of ['require_spec', 'require_state_file', 'require_receipt_gate', 'require_cross_model_audit', 'require_review_map', 'log_telemetry']) {
      assert.equal(isGateExempt(flag, socratic), false, `socratic is not exempt from ${flag}`);
    }
    for (const pb of [otherA0, engA0, wrongDomain, escalated, raisedFloor]) {
      assert.equal(isGateExempt('require_verify', pb), false, `${pb.domain}/${pb.name} T${pb.tier}/${pb.assurance}`);
      const errs = checkPlaybookGates({
        playbook: pb,
        tierConfig: { require_verify: true },
        contracts: [],
        capabilities: ['vibe_executor'],
        workflow: '1. Frame\n2. Close\n',
      });
      assert.match(errs.join('\n'), new RegExp(`profile gate require_verify \\(Tier ${pb.tier}\\): the workflow or exit gate must use \`verify\``));
    }

    // Canonical study/socratic-session T1/A0 skips only require_verify while other enabled gates still fire.
    assert.deepEqual(
      checkPlaybookGates({
        playbook: socratic,
        tierConfig: { require_verify: true },
        contracts: [],
        capabilities: ['vibe_executor'],
        workflow: '1. Frame\n2. Close\n',
      }),
      [],
    );
    const otherGates = checkPlaybookGates({
      playbook: socratic,
      tierConfig: { require_verify: true, require_spec: true, log_telemetry: true },
      contracts: [],
      capabilities: ['vibe_executor'],
      workflow: '1. Frame\n2. Close\n',
    });
    assert.equal(otherGates.length, 2);
    assert.match(otherGates.join('\n'), /profile gate require_spec \(Tier 1\)/);
    assert.match(otherGates.join('\n'), /profile gate log_telemetry \(Tier 1\)/);
  });

  test('a profile cannot switch Tier 1 verification off, so a playbook without it still fails', () => {
    const profile = 'profiles/rcstack-main.yaml';
    const recall = 'skills/rc-router/playbooks/study/recall-and-drill.md';
    const wanted = /risk_tiers\["1"\]\.require_verify must be true \(only study\/socratic-session at its default Tier 1\/A0 is exempt/;
    const root = copyRepo();
    const disable = (tier) => (t) => t.replace(new RegExp(`(risk_tiers:[\\s\\S]*?"${tier}":[\\s\\S]*?)require_verify: true`), '$1require_verify: false');
    edit(root, profile, disable(1));
    const alone = cli(root, ['--profile', path.join(root, profile)]);
    assert.equal(alone.status, 1);
    for (const domain of ['engineering', 'study', 'research']) assert.match(alone.stdout, new RegExp(`${domain}: ${wanted.source}`));
    edit(root, recall, (t) => t.replaceAll('verify', 'check').replaceAll('Verify', 'Check'));
    assert.match(failures(root, 2), wanted);

    // The shipped Tier 0 turns it off and stays valid; a legacy single-domain profile gets the same floor.
    const shipped = checkProfileDocument(fs.readFileSync(path.join(ROOT, profile), 'utf8'), JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/schema.json'), 'utf8')));
    const legacy = structuredClone(shipped.profiles['rcstack-study']);
    assert.equal(legacy.risk_tiers['0'].require_verify, false);
    assert.deepEqual(checkProfileInvariants(legacy), []);
    legacy.risk_tiers['1'].require_verify = false;
    assert.match(checkProfileInvariants(legacy).join('\n'), wanted);
  });

  /** The shipped profile with one gate of one tier set to `value`. */
  function withGate(tier, gate, value) {
    const text = fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8');
    const at = text.indexOf(`  "${tier}":\n    name:`, text.indexOf('\nrisk_tiers:'));
    const line = new RegExp(`(    ${gate}: )(?:true|false)`);
    assert.ok(at > 0 && line.test(text.slice(at)), `Tier ${tier} has ${gate}`);
    return text.slice(0, at) + text.slice(at).replace(line, `$1${value}`);
  }

  const GATE_FLAGS = ['require_spec', 'require_state_file', 'require_verify', 'require_receipt_gate', 'require_cross_model_audit', 'require_review_map', 'log_telemetry'];
  const GATE_FLOOR = { 0: [], 1: ['require_verify'], 2: GATE_FLAGS, 3: GATE_FLAGS };

  test('a profile cannot switch off any gate its tier requires, in either file format', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/schema.json'), 'utf8'));
    const shipped = checkProfileDocument(fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8'), schema).profiles;
    for (const [tier, gates] of Object.entries(GATE_FLOOR)) {
      for (const gate of gates) {
        const wanted = `risk_tiers["${tier}"].${gate} must be true`;
        const { profiles, errors } = checkProfileDocument(withGate(tier, gate, false), schema);
        assert.deepEqual(profiles, {}, wanted);
        for (const domain of ['engineering', 'study', 'research']) {
          assert.equal(errors.filter((e) => e.startsWith(`${domain}: ${wanted}`)).length, 1, `${domain}: ${wanted}`);
        }
        const legacy = structuredClone(shipped['rcstack-research']);
        legacy.risk_tiers[tier][gate] = false;
        assert.equal(checkProfileInvariants(legacy).filter((e) => e.startsWith(wanted)).length, 1, `legacy: ${wanted}`);
      }
    }
    const root = copyRepo();
    fs.writeFileSync(path.join(root, 'profiles/rcstack-main.yaml'), withGate(3, 'require_spec', false));
    const res = cli(root, ['--profile', path.join(root, 'profiles/rcstack-main.yaml'), '--domain', 'engineering']);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, '', 'no projection is printed');
    assert.match(res.stderr, /risk_tiers\["3"\]\.require_spec must be true/);
    assert.match(failures(root, 2), /risk_tiers\["3"\]\.require_spec must be true/);
  });

  test('a profile may raise any gate above its tier floor', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/schema.json'), 'utf8'));
    for (const [tier, gates] of Object.entries(GATE_FLOOR)) {
      for (const gate of GATE_FLAGS.filter((flag) => !gates.includes(flag))) {
        const { profiles, errors } = checkProfileDocument(withGate(tier, gate, true), schema);
        assert.deepEqual(errors, [], `Tier ${tier} ${gate}`);
        assert.equal(profiles['rcstack-study'].risk_tiers[tier][gate], true);
      }
    }
  });

  test('only a real verify instruction satisfies require_verify, not part of another name', () => {
    const recall = 'skills/rc-router/playbooks/study/recall-and-drill.md';
    const gate = /playbook study\/recall-and-drill[\s\S]*profile gate require_verify \(Tier 1\): the workflow or exit gate must use `verify`/;
    const mention = (text) => (t) => `${t.replaceAll('verify', 'check').replaceAll('Verify', 'Check').trimEnd()}\n- ${text}\n`;
    expectFailure((root) => edit(root, recall, mention('Set `verifyLater` when the deck is done.')), gate, 2);
    const root = copyRepo();
    edit(root, recall, mention('Run the canonical `verify` command.'));
    assert.equal(failures(root, 2), '');

    const errors = (workflow, playbook = { domain: 'study', name: 'recall-and-drill', tier: 1, assurance: 'A1' }) =>
      checkPlaybookGates({ playbook, tierConfig: { require_verify: true }, contracts: [], capabilities: [], workflow });
    for (const text of ['verifyLater', 'autoverify', 'verify_later', 'verify-later', 'pre-verify', 'preverify', 'job.verify', 'verify.later', '$verify', 'verifying', 'unverifyable']) {
      assert.equal(errors(`1. Call \`${text}\` and finish.`).length, 1, text);
    }
    for (const text of ['verify', '`verify`', 'verify.', 'verify:ci', 'npm run verify', './verify', 'scripts/verify.mjs', 'verify.sh', '(verify)', 'verifyLater, then verify']) {
      assert.deepEqual(errors(`1. Run ${text}`), [], text);
    }
    // The registered exemption still ends where its default tier does.
    assert.deepEqual(errors('1. Ask.', { domain: 'study', name: 'socratic-session', tier: 1, assurance: 'A0' }), []);
    assert.equal(errors('1. Ask.', { domain: 'study', name: 'socratic-session', tier: 2, assurance: 'A0' }).length, 1);
  });

  test('rejects reviewer overlap in every slot of a consolidated matrix', () => {
    const profile = 'profiles/rcstack-main.yaml';
    expectFailure(
      (root) => edit(root, profile, (t) => t.replace('  neon:\n    primary: "opus"', '  neon:\n    primary: "neon"')),
      /reviewer == builder: review_matrix\["Gemini 4 Neon"\]\.primary/,
      2,
    );
    expectFailure(
      (root) => edit(root, profile, (t) => t.replace('  opus:\n    primary: "neon"', '  opus:\n    primary: "neon"\n    fallback: "opus"')),
      /reviewer == builder: review_matrix\["Claude Opus 5.5"\]\.fallback/,
      2,
    );
    expectFailure((root) => edit(root, profile, (t) => t.replace('tier1_primary: "neon"', 'tier1_primary: "sol"')), /reviewer == builder: review_matrix\["GPT 6.2 Sol"\]\.tier1_primary/, 2);
    expectFailure((root) => edit(root, profile, (t) => t.replace('    tier1_primary: "neon"\n    fallback: "neon"\n', '    tier1_primary: "neon"\n')), /reviewer == builder: review_matrix\["GPT 6.2 Sol"\]\.fallback/, 2);
    expectFailure((root) => edit(root, profile, (t) => t.replace('default_fallback: "sol"', 'default_fallback: "neon"')), /reviewer == builder: review_matrix\["Gemini 4 Neon"\]\.fallback/, 2);
  });

  test('rejects reviewer overlap behind another alias and catalog spelling', () => {
    const profile = 'profiles/rcstack-main.yaml';
    const alias = (text, spelling) => text.replace('\ninvariants:', `\n  alternate:\n    driver_kind: "antigravity"\n    model: "${spelling}"\ninvariants:`);
    expectFailure(
      (root) => edit(root, profile, (t) => alias(t, 'gemini-4-neon').replace('  neon:\n    primary: "opus"', '  neon:\n    primary: "alternate"')),
      /reviewer == builder: review_matrix\["Gemini 4 Neon"\]\.primary/,
      2,
    );
    expectFailure(
      (root) => edit(root, profile, (t) => alias(t, 'claude-opus-5-5').replace('  neon:\n    primary: "opus"', '  neon:\n    primary: "opus"\n    fallback: "alternate"')),
      /review_matrix\["Gemini 4 Neon"\]: primary and fallback reviewer are the same model/,
      2,
    );
    expectFailure(
      (root) => edit(root, profile, (t) => alias(t, 'gemini-4-neon').replace('\nrisk_tiers:', '\n  alternate:\n    primary: "opus"\nrisk_tiers:')),
      /lists the same builder model twice/,
      2,
    );
    expectFailure(
      (root) => edit(root, profile, (t) => alias(t, 'claude-5-5-opus').replace('  opus:\n    primary: "neon"', '  opus:\n    primary: "alternate"')),
      /reviewer == builder: review_matrix\["Claude Opus 5.5"\]\.primary/,
      2,
    );
    expectFailure(
      (root) => edit(root, profile, (t) => alias(t, 'gpt-astra-6.2').replace('default_fallback: "sol"', 'default_fallback: "alternate"')),
      /reviewer == builder: review_matrix\["GPT 6.2 Astra"\]\.fallback/,
      2,
    );
    const root = copyRepo();
    edit(root, profile, (t) => alias(t, 'claude-fable-5-2').replace('primary: "fable"', 'primary: "alternate"'));
    assert.equal(failures(root, 2), '');
  });

  test('rejects a reviewer that is the bound builder even when the matrix key is spelled a third way', () => {
    // Both other spellings are "GPT 6.2 Astra", and yet they do not match each other.
    const [key, reviewer] = ['gpt62astra', 'gpt-astra-6.2'];
    assert.deepEqual([sameModel(key, 'GPT 6.2 Astra'), sameModel(reviewer, 'GPT 6.2 Astra'), sameModel(key, reviewer)], [true, true, false]);
    const profile = 'profiles/rcstack-main.yaml';
    const spell = (t) => t
      .replace('\ninvariants:', `\n  key:\n    driver_kind: "codex"\n    model: "${key}"\n  twin:\n    driver_kind: "codex"\n    model: "${reviewer}"\ninvariants:`)
      .replace('  astra:\n    primary: "opus"', '  key:\n    primary: "opus"');
    const slots = {
      primary: (t) => t.replace('  key:\n    primary: "opus"', '  key:\n    primary: "twin"'),
      tier1_primary: (t) => t.replace('  key:\n    primary: "opus"', '  key:\n    primary: "opus"\n    tier1_primary: "twin"'),
      fallback: (t) => t.replace('  key:\n    primary: "opus"', '  key:\n    primary: "opus"\n    fallback: "twin"'),
      'fallback (default)': (t) => t.replace('default_fallback: "sol"', 'default_fallback: "twin"'),
    };
    const root = copyRepo();
    edit(root, profile, spell);
    assert.equal(cli(root, ['--profile', path.join(root, profile)]).status, 0, 'a key spelled another way, with independent reviewers, stays valid');
    const control = fs.readFileSync(path.join(root, profile), 'utf8');
    for (const [slot, mutate] of Object.entries(slots)) {
      fs.writeFileSync(path.join(root, profile), control);
      edit(root, profile, mutate);
      const wanted = new RegExp(`reviewer == builder: review_matrix\\["gpt62astra"\\]\\.${slot.split(' ')[0]} is "gpt-astra-6\\.2", the builder bound at capabilities\\.`);
      const res = cli(root, ['--profile', path.join(root, profile)]);
      assert.equal(res.status, 1, slot);
      assert.match(res.stdout, wanted, slot);
      assert.match(failures(root, 2), wanted, slot);
    }
  });

  test('checks every spelling a builder is bound under, and refuses a builder that matches two matrix keys', () => {
    const shipped = checkProfileDocument(fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8'), JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/schema.json'), 'utf8')));
    assert.deepEqual(shipped.errors, []);
    const variant = (change) => {
      const profile = structuredClone(shipped.profiles['rcstack-engineering']);
      change(profile.capabilities, profile.review_matrix);
      return checkProfileInvariants(profile);
    };
    const rekey = (matrix, key, entry) => {
      delete matrix['GPT 6.2 Astra'];
      matrix[key] = entry;
    };
    assert.deepEqual(variant(() => {}), []);

    // The first binding matches only the key; the second also matches the reviewer.
    const second = variant((caps, matrix) => {
      caps.primary_builder.fallback.model = 'gpt62astra';
      rekey(matrix, 'gpt62astra', { primary: 'gpt-astra-6.2', fallback: 'GPT 6.2 Sol' });
    });
    assert.match(second.join('\n'), /review_matrix\["gpt62astra"\]\.primary is "gpt-astra-6\.2", the builder bound at capabilities\.security_builder\.fallback/);

    const ambiguous = variant((caps, matrix) => {
      rekey(matrix, 'gpt62astra', { primary: 'Claude Opus 5.5', fallback: 'GPT 6.2 Sol' });
      matrix['gpt-astra-6.2'] = { primary: 'Gemini 4 Neon', fallback: 'GPT 6.2 Sol' };
    });
    assert.match(ambiguous.join('\n'), /builder model "GPT 6\.2 Astra" \(bound at capabilities\.security_builder\.fallback\) matches more than one review_matrix entry: "gpt62astra", "gpt-astra-6\.2"/);

    // A builder may be the default fallback as long as its own entry names another one (DEC-024).
    assert.deepEqual(variant((caps, matrix) => assert.equal(matrix.default_fallback, 'GPT 6.2 Sol')), []);
    assert.match(variant((caps, matrix) => delete matrix['GPT 6.2 Sol'].fallback).join('\n'), /reviewer == builder: review_matrix\["GPT 6\.2 Sol"\]\.fallback/);
  });

  test('rejects a reviewer that is a one-word builder with its version moved', () => {
    const profile = 'profiles/rcstack-main.yaml';
    const reviewedBy = (spelling) => (t) => t
      .replace('model: "Gemini 4 Neon"', 'model: "Zeta 9"')
      .replace('\ninvariants:', `\n  alternate:\n    driver_kind: "antigravity"\n    model: "${spelling}"\ninvariants:`)
      .replace('  neon:\n    primary: "opus"', '  neon:\n    primary: "alternate"');
    for (const spelling of ['9 Zeta', '9_zeta']) {
      const root = copyRepo();
      edit(root, profile, reviewedBy(spelling));
      const res = cli(root, ['--profile', path.join(root, profile)]);
      assert.equal(res.status, 1, spelling);
      assert.match(res.stdout, /reviewer == builder: review_matrix\["Zeta 9"\]\.primary/);
    }
    const root = copyRepo();
    edit(root, profile, reviewedBy('8 Zeta'));
    const res = cli(root, ['--profile', path.join(root, profile)]);
    assert.equal(res.status, 0, res.stdout);
  });

  test('fails when a builder model has no reviewer entry, or self-review is switched on', () => {
    const profile = 'profiles/rcstack-main.yaml';
    expectFailure((root) => edit(root, profile, (t) => t.replace('  sonnet:\n    primary: "neon"\n', '')), /no entry for builder model "Claude Sonnet 5.5"/, 2);
    expectFailure((root) => edit(root, profile, (t) => t.replace('allow_self_review_on_fallback: false', 'allow_self_review_on_fallback: true')), /allow_self_review_on_fallback: must equal false/, 2);
    expectFailure((root) => edit(root, profile, (t) => t.replace('require_reviewer_not_equal_builder: true', 'require_reviewer_not_equal_builder: false')), /require_reviewer_not_equal_builder: must equal true/, 2);
  });

  test('fails on a profile that breaks the strict YAML subset, the schema, or portability', () => {
    const profile = 'profiles/rcstack-main.yaml';
    expectFailure((root) => edit(root, profile, (t) => t.replace('  require_fresh_context_audit', '\trequire_fresh_context_audit')), /tab characters are not allowed/, 2);
    expectFailure((root) => edit(root, profile, (t) => t.replace('    name: "lookup"', '     name: "lookup"')), /not a multiple of 2/, 2);
    expectFailure((root) => edit(root, profile, (t) => t.replace('required_assurance: "A2"', 'required_assurance: "A1"')), /risk_tiers\.2\.required_assurance: must equal "A2"/, 2);
    expectFailure((root) => edit(root, profile, (t) => t.replace(/(risk_tiers:[\s\S]*?"2":[\s\S]*?)require_receipt_gate: true/, '$1require_receipt_gate: false')), /risk_tiers\["2"\]\.require_receipt_gate must be true/, 2);
    expectFailure(
      (root) => edit(root, profile, (t) => t.replace('    model: "Claude Fable 5.2"', '    model: "Claude Fable 5.2"\n    options:\n      session: "3f2a9c1e-5b7d-4e8a-9c1f-0a2b3c4d5e6f"')),
      /machine-specific UUIDs are not portable/,
      2,
    );
    expectFailure((root) => edit(root, profile, (t) => t.replace('    exclusive: true', '    exclusive: true\n  extra_capability:\n    primary: astra')), /capabilities\.extra_capability: unknown property/, 2);
    expectFailure((root) => edit(root, profile, (t) => t.replace('paired: "astra"', 'paired: "absent"')), /unknown model alias "absent"/, 2);
  });

  test('a provider identifier in a profile is found behind any prefix, in any value or key', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/schema.json'), 'utf8'));
    const shipped = fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8');
    const uuid = '3f2a9c1e-5b7d-4e8a-9c1f-0a2b3c4d5e6f'; // synthetic
    const errors = (options) => {
      const text = shipped.replace('    model: "Claude Fable 5.2"', `$&\n    options:\n${options.map((line) => `      ${line}`).join('\n')}`);
      assert.notEqual(text, shipped);
      return checkProfileDocument(text, schema).errors.join('\n');
    };
    const refused = /machine-specific UUIDs are not portable/;
    for (const value of [uuid, uuid.toUpperCase(), `_${uuid}`, `session_${uuid}`, `${uuid}_x`, `s-${uuid}`, `s.${uuid}`, `s:${uuid}/x`, `é${uuid}`, `wfr${uuid}`, `node${uuid}`, `${uuid}0`, `resume ${uuid} later`]) {
      assert.match(errors([`session: "${value}"`]), refused, value);
      assert.match(errors(['nested:', '  deeper:', `    - "${value}"`]), refused, `${value} in a nested sequence`);
      assert.match(errors([`"${value}": true`]), refused, `${value} as a key`);
      assert.match(errors(['nested:', `  "${value}":`, '    a: 1']), refused, `${value} as a nested key`);
    }
    // Aliases, versions and hexadecimal text that is no complete identifier stay valid.
    for (const value of ['astra', 'claude-opus-5-5', 'gpt_6_2_sol', '2026-12-27', 'deadbeef', '841cf48', uuid.slice(0, -1), uuid.slice(1), uuid.replace('-', '_'), 'c'.repeat(40), '3f2a9c1e-5b7d', '12345678-1234-1234-1234-12345678901g']) {
      assert.equal(errors([`session: "${value}"`, `"k_${value.replace(/\W/g, "_")}": true`]), '', value);
    }
  });

  test('fails when an exclusive model is bound to a second capability', () => {
    for (const binding of ['paired: "astra"', 'fallback: "astra"']) {
      expectFailure(
        (root) => edit(root, 'profiles/rcstack-main.yaml', (t) => t.replace(binding, binding.replace(/".*"/, '"hydrogen"'))),
        /quick_lookup is exclusive but "Gemini 4 Hydrogen" is also bound/,
        2,
      );
    }
  });

  test('fails on a skill that breaks the skill contract', () => {
    const skill = 'skills/rc-init/SKILL.md';
    expectFailure((root) => edit(root, skill, (t) => t.replace('## Definition of Done', '## Done')), /skill rc-init[\s\S]*headings must be exactly/);
    expectFailure((root) => edit(root, skill, (t) => t.replace('entry_mode: standalone_or_router', 'entry_mode: front_door')), /entry_mode must be "standalone_or_router"/);
    expectFailure((root) => edit(root, skill, (t) => t.replace('name: rc-init', 'name: rc-bootstrap')), /name "rc-bootstrap" must equal "rc-init"/);
    expectFailure((root) => edit(root, skill, (t) => t.replace('capability: bootstrap\n', '')), /frontmatter is missing "capability"/);
    expectFailure((root) => edit(root, skill, (t) => t.replaceAll('rc-router', 'the router')), /must say when to defer to rc-router/);
    expectFailure((root) => edit(root, 'skills/rc-router/SKILL.md', (t) => t.replaceAll('Tier 0', 'trivial')), /skip heavy ceremony for Tier 0 lookups/, 2);
    expectFailure((root) => edit(root, 'skills/rc-router/SKILL.md', (t) => t.replace('  - scripts/rc-receipt.mjs\n', '')), /rc-router must invoke scripts\/rc-receipt\.mjs/, 2);
    expectFailure((root) => fs.writeFileSync(path.join(root, 'skills/rc-init/NOTES.md'), 'x\n'), /skills\/rc-init\/NOTES\.md is not part of the system spec's tree/);
  });

  test('a heading that joins two required names is one heading, not two sections', () => {
    const root = copyRepo();
    const rejects = (rel, change, found) => {
      const file = path.join(root, rel);
      const old = fs.readFileSync(file, 'utf8');
      edit(root, rel, change);
      const report = failures(root);
      assert.ok(report.includes(found), `${rel}: ${report}`);
      fs.writeFileSync(file, old);
    };
    const joined = (upper, lower) => (t) => t.replace(`## ${upper}\n`, `## ${upper} | ${lower}\n`).replace(`\n## ${lower}\n`, '\n');
    rejects('skills/rc-doctor/SKILL.md', joined('Single Job', 'When to Use'), 'found ["Single Job | When to Use", "Do NOT Use When", ');
    rejects('skills/rc-doctor/SKILL.md', joined('Procedure', 'Definition of Done'), '"Do NOT Use When", "Procedure | Definition of Done"]');
    for (const rel of [PLAYBOOK, 'skills/rc-router/playbooks/TEMPLATE.md']) {
      rejects(rel, joined('Do NOT Use When', 'Workflow Phases'), '"Do NOT Use When | Workflow Phases", "Exit Gate & Definition of Done"]');
    }
    // Swapped, missing and repeated headings fail; subheadings of another level are not counted.
    rejects(PLAYBOOK, (t) => t.replace('## Workflow Phases', '## @').replace('## Do NOT Use When', '## Workflow Phases').replace('## @', '## Do NOT Use When'), '"Workflow Phases", "Do NOT Use When"');
    rejects(PLAYBOOK, (t) => t.replace('## Workflow Phases\n', ''), 'found ["Router-Only Invocation Boundary", "Do NOT Use When", "Exit Gate');
    rejects(PLAYBOOK, (t) => t.replace('## Workflow Phases\n', '## Workflow Phases\n\n1. One.\n\n## Workflow Phases\n'), '"Workflow Phases", "Workflow Phases"');
    edit(root, PLAYBOOK, (t) => t.replace('## Workflow Phases\n', '## Workflow Phases\n\n### Do NOT Use When | Workflow Phases\n'));
    assert.equal(failures(root), '');
  });

  test('a section counts only as a visible "## " heading, and every other level-2 heading is reported', () => {
    const root = copyRepo();
    const report = (rel, change) => {
      const file = path.join(root, rel);
      const old = fs.readFileSync(file, 'utf8');
      edit(root, rel, change);
      const text = failures(root);
      fs.writeFileSync(file, old);
      return text;
    };
    for (const [rel, name] of [['skills/rc-doctor/SKILL.md', 'Definition of Done'], [PLAYBOOK, 'Exit Gate & Definition of Done']]) {
      for (const [how, extra] of [['underlined', 'Extra Section\n-------------'], ['indented', ' ## Extra Section'], ['indented', '1. x\n   ## Extra Section']]) {
        assert.ok(report(rel, (t) => `${t}\n${extra}\n\ntext\n`).includes(`"Extra Section" is an ${how} level-2 heading`), `${rel}: ${extra}`);
      }
      for (const [how, heading] of [['underlined', `${name}\n---`], ['indented', `  ## ${name}`]]) {
        const text = report(rel, (t) => t.replace(`## ${name}`, heading));
        assert.match(text, /headings must be exactly/, heading);
        assert.ok(text.includes(`"${name}" is an ${how} level-2 heading`), text);
      }
      assert.match(report(rel, (t) => `${t.replace(`## ${name}`, `<!--\n## ${name}`)}\n-->\n`), /headings must be exactly/);
      assert.ok(report(rel, (t) => `${t.slice(0, t.indexOf(`## ${name}`))}## ${name}\n\n<!-- later -->\n`).includes(`"## ${name}" is empty`));
      assert.equal(report(rel, (t) => `${t}\n<!--\n## Note to authors\n-->\n\ntext\n\n---\n`), '');
    }
    assert.match(report(PLAYBOOK, (t) => t.replace(ROUTER_ONLY_RULE, `text\n\n<!--\n${ROUTER_ONLY_RULE}\n-->`)), /missing the verbatim ROUTER-ONLY: rule/);
  });

  test('fails on a missing contract, rule, script or test, and on stray files in closed directories', () => {
    expectFailure((root) => fs.rmSync(path.join(root, 'contracts/review-map.md')), /contracts\/review-map\.md is missing/, 2);
    expectFailure((root) => fs.rmSync(path.join(root, 'rules/research.md')), /rules\/research\.md is missing/, 2);
    expectFailure((root) => fs.rmSync(path.join(root, 'scripts/rc-log.mjs')), /scripts\/rc-log\.mjs is missing/);
    expectFailure((root) => fs.rmSync(path.join(root, 'tests/rc-state.test.mjs')), /tests\/rc-state\.test\.mjs is missing/);
    expectFailure((root) => fs.writeFileSync(path.join(root, 'scripts/helper.mjs'), 'export {};\n'), /scripts\/helper\.mjs is not part of the system spec's tree/);
    expectFailure((root) => edit(root, 'contracts/telemetry-event.schema.json', (t) => t.replace('"overridden",\n', '')), /"overridden" is not required/, 2);
    expectFailure((root) => edit(root, 'contracts/work-receipt.md', (t) => t.replaceAll('review_hotspot', 'hotspot')), /missing "review_hotspot"/, 2);
  });

  test('fails on a schema file whose root is not a usable schema object, before anything depends on it', () => {
    const telemetry = 'contracts/telemetry-event.schema.json';
    const profile = 'profiles/schema.json';
    const roots = {
      null: /the schema root must be an object, got null/,
      true: /the schema root must be an object, got boolean/,
      '7.0': /the schema root must be an object, got integer/,
      '"text"': /the schema root must be an object, got string/,
      '[]': /the schema root must be an object, got array/,
      '{}': /the schema root is empty/,
      '{"type": "object",': /invalid JSON/,
      '{"type": "object", "format": "x"}': /unsupported JSON Schema keyword "format"/,
    };
    const root = copyRepo();
    for (const [rel, name] of [[telemetry, /^S2 contracts\/telemetry-event\.schema\.json is valid/], [profile, /^S2 profiles\/schema\.json is valid/]]) {
      const original = fs.readFileSync(path.join(root, rel));
      for (const [text, wanted] of Object.entries(roots)) {
        fs.writeFileSync(path.join(root, rel), text);
        const report = runVerify({ root, slice: 2 });
        const check = report.results.find((res) => name.test(res.name));
        assert.equal(check?.ok, false, `${rel}: ${text}`);
        assert.match(check.errors.join('\n'), wanted, `${rel}: ${text}`);
        const all = report.failures.map((f) => `${f.name}\n${f.errors.join('\n')}`).join('\n');
        assert.doesNotMatch(all, /internal error|TypeError/, `${rel}: ${text}`);
        if (rel === profile) {
          assert.match(all, /cannot validate: profiles\/schema\.json is unusable/, text);
          const alone = cli(root, ['--profile', path.join(root, 'profiles/rcstack-main.yaml')]);
          assert.equal(alone.status, 1, text);
          assert.match(alone.stdout, /\[FAIL\] schema /, text);
          assert.doesNotMatch(alone.stdout, /\[PASS\]/, text);
        }
      }
      fs.writeFileSync(path.join(root, rel), original);
    }
    assert.equal(failures(root, 2), '', 'the shipped schemas keep every check and pass');
  });

  test('a schema object that omits what depends on it fails with a named reason, not an exception', () => {
    const root = copyRepo();
    const telemetry = path.join(root, 'contracts/telemetry-event.schema.json');
    const original = fs.readFileSync(telemetry);
    fs.writeFileSync(telemetry, '{"type": "object", "properties": {"playbook": true}}');
    const report = failures(root, 2);
    assert.match(report, /"schema_version" is not required[\s\S]*playbook\.enum must be an array/);
    assert.doesNotMatch(report, /internal error/);
    fs.writeFileSync(telemetry, original);
    fs.writeFileSync(path.join(root, 'profiles/schema.json'), '{"type": "object"}');
    const profile = failures(root, 2);
    assert.match(profile, /schema has no consolidated profile definition/);
    assert.doesNotMatch(profile, /internal error/);
  });

  test('fails on a script with a syntax error or a non-executable installer', () => {
    expectFailure((root) => fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), '\nconst = ;\n'), /scripts\/rc-log\.mjs passes node --check/);
    expectFailure((root) => fs.chmodSync(path.join(root, 'adapters/install.sh'), 0o644), /is not executable/);
    expectFailure((root) => fs.appendFileSync(path.join(root, 'adapters/install.sh'), '\nif then\n'), /bash -n/);
  });

  test('fails on a third-party import, package dependencies, or node_modules', () => {
    expectFailure((root) => fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), "\nimport yaml from 'js-yaml';\n"), /imports "js-yaml"/, 1);
    expectFailure((root) => fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), "\nimport fs2 from 'fs';\n"), /imports "fs"/, 1);
    expectFailure((root) => fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), '\nimport x\nfrom "lodash";\n'), /imports "lodash"/, 1);
    expectFailure((root) => fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), "\nimport {\n  a,\n  b,\n} from 'left-pad';\n"), /imports "left-pad"/, 1);
    expectFailure((root) => fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), "\nexport * from 'chalk';\n"), /imports "chalk"/, 1);
    const required = ["\nconst r = requ", "ire('ajv');\n"].join('');
    expectFailure((root) => fs.appendFileSync(path.join(root, 'tests/rc-log.test.mjs'), required), /imports "ajv"/, 1);
    const computed = ['\nconst name = "x";\nconst m = await imp', 'ort(name);\n'].join('');
    expectFailure((root) => fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), computed), /computed specifier/, 1);
  });

  test('the dependency scan needs no whitespace or statement boundary and sees through comments', () => {
    // Keywords are assembled at run time: the scan reads this file too, and must not trip on it.
    const IMP = ['imp', 'ort'].join('');
    const EXP = ['exp', 'ort'].join('');
    const REQ = ['requ', 'ire'].join('');
    const cases = {
      'a named load with no spaces': [`${IMP}{readFileSync}from"fs";`, /imports "fs"/],
      'a namespace load with no spaces': [`${IMP}*as x from"lodash";`, /imports "lodash"/],
      'a side-effect load with no space': [`${IMP}"lodash";`, /imports "lodash"/],
      'a re-export with no spaces': [`${EXP}{x}from"lodash";`, /imports "lodash"/],
      'a comment before the statement': [`/* ok */ ${IMP} x from "lodash";`, /imports "lodash"/],
      'a comment inside the statement': [`${IMP} x from /* c */ "lodash";`, /imports "lodash"/],
      'a line comment inside the statement': [`${IMP} x from // c\n "lodash";`, /imports "lodash"/],
      'a statement after a string holding two slashes': [`const u = "http://x"; ${IMP} y from "lodash";`, /imports "lodash"/],
      'a computed legacy load': [`const pkg = "lodash"; const x = ${REQ}(pkg);`, /computed specifier/],
    };
    for (const [label, [code, pattern]] of Object.entries(cases)) {
      const root = copyRepo();
      fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), `\n${code}\n`);
      assert.match(failures(root, 1), pattern, label);
    }
    // Built-ins and relative files stay allowed in every one of those shapes.
    const root = copyRepo();
    fs.appendFileSync(path.join(root, 'scripts/rc-log.mjs'), `\n${IMP}{constants}from"node:os";\n${EXP}{parseYaml}from"./verify.mjs";\n/* c */ ${IMP} "node:path";\n`);
    assert.equal(failures(root, 1), '');
    expectFailure((root) => fs.writeFileSync(path.join(root, 'package.json'), '{"dependencies":{"ajv":"^8.0.0"}}'), /package\.json declares dependencies/, 1);
    expectFailure((root) => fs.mkdirSync(path.join(root, 'node_modules')), /node_modules\/ must not exist/, 1);
  });

  /** Append `code` to one script in `root`, run slice 1, and put the script back. */
  function withCode(root, code, rel = 'scripts/rc-log.mjs') {
    const file = path.join(root, rel);
    const original = fs.readFileSync(file);
    fs.appendFileSync(file, `\n${code}\n`);
    try {
      return failures(root, 1);
    } finally {
      fs.writeFileSync(file, original);
    }
  }

  test('the dependency scan reads any binding name, string export names and comments next to a regex literal', () => {
    // Assembled at run time, as above.
    const [IMP, EXP] = [['imp', 'ort'].join(''), ['exp', 'ort'].join('')];
    const tick = '`';
    const root = copyRepo();
    for (const code of [
      `${IMP} é from "lodash";`,
      `${IMP} * as 变量 from "lodash";`,
      `${IMP} { map as größe, ñ } from "lodash";`,
      `${IMP} \\u{61}b from "lodash";`,
      `${IMP} { "a-b; c" as x } from "lodash";`,
      `${IMP} { "it's" as x } from "lodash";`,
      `${EXP} { "a (b)" as x } from "lodash";`,
      `${EXP} * as é from "lodash";`,
      `${EXP} * as "a.b" from "lodash";`,
      `const f = /${tick}/;\n${IMP} _ /* c */ from /* c */ "lodash";\nconst g = /${tick}/;`,
      `const q = /["']/; const u = "http://x"; ${IMP} _ /* it's */ from "lodash";`,
      `const f = /${tick}/; const u = "http://x"; ${IMP} _ /* c */ from // c\n "lodash";`,
      `${IMP} /* a * b */ "lodash";`,
      `${IMP} { a, // don't\n b } from "lodash";`,
    ]) assert.match(withCode(root, code), /imports "lodash"/, code);
    // The shipped rc-receipt.mjs has a quote in a regex literal, so nothing else is needed there.
    assert.match(withCode(root, `${IMP} z from /* v3 */ "zod";`, 'scripts/rc-receipt.mjs'), /scripts\/rc-receipt\.mjs imports "zod"/);
    // A specifier that holds a quote or an escape is not read as something else.
    assert.match(withCode(root, `${IMP} x from "data:text/javascript,'x'";`), /imports "data:text\/javascript,'x'"/);
    assert.match(withCode(root, `${IMP} x from "\\x6codash";`), /imports "\\x6codash"/);
  });

  test('the dependency scan reads a specifier or name that a line continuation splits', () => {
    const [IMP, EXP] = [['imp', 'ort'].join(''), ['exp', 'ort'].join('')];
    const root = copyRepo();
    fs.writeFileSync(path.join(root, 'docs/helper.mjs'), `${EXP} default 1;\n`);
    const module = path.join(root, 'continued.mjs');
    for (const [name, end] of [['CRLF', '\r\n'], ['LF', '\n'], ['CR', '\r'], ['U+2028', '\u2028'], ['U+2029', '\u2029']]) {
      const cut = `\\${end}`;
      for (const [code, pattern] of [
        [`${IMP} x from "lod${cut}ash";`, /imports "lodash" \(only/],
        [`${IMP} x from 'lod${cut}${cut}ash';`, /imports "lodash" \(only/],
        [`${IMP} "${cut}lodash";`, /imports "lodash" \(only/],
        [`${IMP} { "a${cut}b" as x } from "lodash";`, /imports "lodash" \(only/],
        [`${EXP} { 'a${cut}b' as x } from "lodash";`, /imports "lodash" \(only/],
        [`await ${IMP}("lod${cut}ash");`, /imports "lodash" \(only/],
        [`await ${IMP}(\`lod${cut}ash\`);`, /computed specifier/],
        [`${IMP} x from "node:no${cut}pe";`, /imports "node:nope", which is not a built-in/],
        [`${IMP} x from "../docs/hel${cut}per.mjs";`, /imports "\.\.\/docs\/helper\.mjs", which is outside scripts\//],
      ]) {
        fs.writeFileSync(module, code);
        const valid = spawnChild(process.execPath, ['--check', module], { encoding: 'utf8' });
        assert.equal(valid.status, 0, `${name}: ${JSON.stringify(code)} is valid: ${valid.stderr}`);
        assert.match(withCode(root, code), pattern, `${name}: ${JSON.stringify(code)}`);
      }
      // A split built-in or local file is the same module as the unsplit one.
      assert.equal(withCode(root, `${IMP} * as é from "node:o${cut}s";\n${IMP} "./ver${cut}ify.mjs";`), '', name);
    }
    // Only a continuation is dropped: an escaped backslash before a separator that a string may hold stays.
    assert.match(withCode(root, `${IMP} "lod\\\\\u2028ash";`), /imports "lod\\\\\u2028ash"/);
  });

  test('a repeated keyword, comment or quote cannot stall the dependency scan, or hide a load behind it', () => {
    const [IMP, EXP] = [['imp', 'ort'].join(''), ['exp', 'ort'].join('')];
    const root = copyRepo();
    const file = path.join(root, 'tests/rc-log.test.mjs');
    const original = fs.readFileSync(file, 'utf8');
    const runs = {
      'the keyword': `${IMP} `, 'a re-export': `${EXP} {`, 'an open comment': `${IMP} /* `, 'a line comment': `${IMP} //\n`, 'an open string': `${IMP} " `,
      'an escaped quote': `${IMP} \\" `, 'a clause without a name': `${IMP} from `, 'a loader': `${IMP} . /* `, 'non-Latin names': `${IMP} é, `,
    };
    const load = `\n/* " */\n${IMP} x from "lodash";\n`;
    for (const [label, run] of Object.entries(runs)) {
      fs.writeFileSync(file, `${original}\n${run.repeat(60000)}${load}`);
      // A generous limit in a child that is killed: the scan itself needs well under a second.
      const res = spawnChild(process.execPath, [path.join(root, 'scripts/verify.mjs'), '--slice=1', '--quiet'], { encoding: 'utf8', timeout: 60000 });
      assert.equal(res.signal, null, `${label}: the scan was still running after 60 seconds`);
      assert.match(res.stdout, /tests\/rc-log\.test\.mjs imports "lodash"/, label);
    }
  });

  test('only a built-in that this Node provides counts as one', () => {
    const [IMP, REQ] = [['imp', 'ort'].join(''), ['requ', 'ire'].join('')];
    const root = copyRepo();
    for (const code of [`${IMP} x from "node:nope";`, `await ${IMP}("node:lodash");`, `${REQ}("node:");`, `${IMP} é from "node:fs/nope";`]) {
      assert.match(withCode(root, code), /imports "node:[^"]*", which is not a built-in of Node\.js/, code);
    }
    const valid = ['node:fs', 'node:fs/promises', 'node:test', 'node:test/reporters', 'node:util/types'].map((name, i) => `${IMP} * as é${i} from "${name}";`);
    assert.equal(withCode(root, `${valid.join('\n')}\nawait ${IMP}(/* c */ "node:os");`), '');
  });

  test('a loader the dependency scan cannot follow is refused', () => {
    const IMP = ['imp', 'ort'].join('');
    const CREATE = ['create', 'Require'].join('');
    const BUILTIN = ['getBuiltin', 'Module'].join('');
    const LOAD = ['_lo', 'ad'].join('');
    const root = copyRepo();
    for (const [code, name] of [
      [`${IMP} { ${CREATE} } from "node:module";\nconst load = ${CREATE}(${IMP}.meta.url);\nload("lodash");`, CREATE],
      [`${IMP} { ${CREATE} as make } from "node:module";\nmake(${IMP}.meta.url)("lodash");`, CREATE],
      [`${IMP} m from "node:module";\nm.${LOAD}("lodash");`, LOAD],
      [`process.${BUILTIN}("module");`, BUILTIN],
      [`const u = ${IMP}.meta.resolve("lodash");`, `${IMP}.meta.resolve`],
      [`const u = ${IMP}.meta?.resolve("lodash");`, `${IMP}.meta.resolve`],
      [`const u = ${IMP} /* c */ . meta\n.resolve("lodash");`, `${IMP}.meta.resolve`],
    ]) assert.match(withCode(root, code), new RegExp(`scripts/rc-log\\.mjs uses ${name.replaceAll('.', '\\.')}, which loads modules the scan cannot follow`), code);
  });

  test('comments, strings and metadata that load nothing stay allowed', () => {
    const IMP = ['imp', 'ort'].join('');
    const EXP = ['exp', 'ort'].join('');
    const root = copyRepo();
    for (const code of [
      `// ${IMP} the parser first, then read the rows from the file "rows.txt".`,
      `const s = "an ${IMP} of goods"; const from = "lodash";`,
      `${EXP} const origin = 1; // taken from "lodash"`,
      `const u = ${IMP}.meta.url; const r = u.resolve ?? Array.from("lodash");`,
      `const f = /${'`'}/; // it's a "quote"`,
      `${IMP} { isBuiltin } from "node:module";`,
      `${IMP}{constants}from"node:os"; ${EXP}{parseYaml}from"./verify.mjs";`,
    ]) assert.equal(withCode(root, code), '', code);
  });

  test('a relative load must stay inside scripts/, or inside scripts/ and tests/ for a test', () => {
    const IMP = ['imp', 'ort'].join('');
    const root = copyRepo();
    fs.mkdirSync(path.join(root, 'docs/lib'));
    fs.mkdirSync(path.join(root, 'custom'));
    for (const rel of ['docs/helper.mjs', 'docs/lib/u.mjs', 'custom/u.mjs']) fs.writeFileSync(path.join(root, rel), `${IMP} _ from "lodash";\n`);
    const outside = (rel, spec, dirs) => new RegExp(`${rel.replaceAll('.', '\\.')} imports "${spec.replaceAll('.', '\\.')}", which is outside ${dirs}`);
    for (const spec of ['../docs/helper.mjs', '../docs/lib/u.mjs', './../scripts/../docs/helper.mjs', '../custom/u.mjs', '../tests/rc-log.test.mjs', '../contracts/telemetry-event.schema.json', '../../elsewhere.mjs', '../scripts-extra/x.mjs']) {
      assert.match(withCode(root, `${IMP} "${spec}";`), outside('scripts/rc-log.mjs', spec, 'scripts/'), spec);
    }
    assert.match(withCode(root, `await ${IMP}("../docs/helper.mjs");`), outside('scripts/rc-log.mjs', '../docs/helper.mjs', 'scripts/'));
    assert.match(withCode(root, `${IMP} "../docs/helper.mjs";`, 'tests/rc-log.test.mjs'), outside('tests/rc-log.test.mjs', '../docs/helper.mjs', 'scripts/ and tests/'));

    // Inside those directories the file must still exist, and an encoded ".." is not a way around.
    assert.match(withCode(root, `${IMP} "./missing.mjs";`), /imports "\.\/missing\.mjs", which does not exist/);
    assert.match(withCode(root, `${IMP} "./%2e%2e/docs/helper.mjs";`), /imports "\.\/%2e%2e\/docs\/helper\.mjs", which does not exist/);
    for (const spec of ['./verify.mjs', '../scripts/verify.mjs', './../scripts/./verify.mjs']) assert.equal(withCode(root, `${IMP} "${spec}";`), '', spec);
    for (const spec of ['../scripts/verify.mjs', './rc-cli.test.mjs']) assert.equal(withCode(root, `${IMP} "${spec}";`, 'tests/rc-log.test.mjs'), '', spec);
  });

  test('a root package.json that is not a regular file fails without being read', (t) => {
    const root = copyRepo();
    const file = path.join(root, 'package.json');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-outside-'));
    tmpDirs.push(outside);
    const target = path.join(outside, 'package.json');
    const wanted = /^package\.json must be a regular file/m;

    // The same bytes fail as a file and as a link, and a link fails whatever it leads to.
    fs.writeFileSync(target, '{"dependencies":{"OUTSIDE-SENTINEL":"1"}}');
    fs.copyFileSync(target, file);
    assert.match(failures(root, 1), /package\.json declares dependencies/);
    fs.rmSync(file);
    fs.symlinkSync(target, file);
    for (const text of ['{"dependencies":{"OUTSIDE-SENTINEL":"1"}}', '{}', 'OUTSIDE-SENTINEL']) {
      fs.writeFileSync(target, text);
      const report = failures(root, 1);
      assert.match(report, wanted, text);
      assert.doesNotMatch(report, /OUTSIDE-SENTINEL|declares|valid JSON/, 'the target is not read');
    }
    assert.equal(cli(root, ['--slice=1', '--include-ignored']).status, 1);
    fs.rmSync(target);
    assert.match(failures(root, 1), wanted, 'a dangling link');
    fs.rmSync(file);

    fs.mkdirSync(file);
    assert.match(failures(root, 1), wanted, 'a directory');
    fs.rmdirSync(file);
    fs.writeFileSync(file, '{"private":true,"dependencies":{}}');
    assert.equal(failures(root, 1), '', 'a manifest without dependencies');
    fs.rmSync(file);
    // Other root entries stay outside the check, links included.
    fs.symlinkSync(outside, path.join(root, 'custom'));
    assert.equal(failures(root, 1), '', 'no manifest at all');

    if (spawnChild('mkfifo', [file]).status !== 0) return t.skip('mkfifo is not available');
    const res = spawnChild(process.execPath, [path.join(root, 'scripts/verify.mjs'), '--slice=1'], { encoding: 'utf8', timeout: 60000 });
    assert.equal(res.signal, null, 'verify did not hang on a pipe');
    assert.match(res.stdout, /package\.json must be a regular file/);
  });

  test('fails on workspaces, and on dependencies or node_modules anywhere in the owned tree', () => {
    const root = copyRepo();
    const put = (rel, value) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), typeof value === 'string' ? value : JSON.stringify(value));
    };
    const lodash = { name: 'p', dependencies: { lodash: '1' } };

    put('docs/pkg/package.json', lodash);
    assert.match(failures(root, 1), /^docs\/pkg\/package\.json declares dependencies/m, 'no root manifest at all');
    put('package.json', { private: true, workspaces: ['docs/pkg'] });
    const both = failures(root, 1);
    assert.match(both, /^package\.json declares workspaces/m);
    assert.match(both, /^docs\/pkg\/package\.json declares dependencies/m);

    // A workspace may point where nothing is read, so the declaration alone fails, in either form.
    fs.rmSync(path.join(root, 'docs/pkg'), { recursive: true });
    put('custom/pkg/package.json', lodash);
    for (const workspaces of [['custom/*'], { packages: ['custom/pkg'] }]) {
      put('package.json', { workspaces });
      assert.match(failures(root, 1), /^package\.json declares workspaces/m, JSON.stringify(workspaces));
    }
    put('package.json', { private: true, workspaces: [] });
    assert.equal(failures(root, 1), '', 'a manifest outside the owned tree is not read');

    for (const field of ['devDependencies', 'optionalDependencies', 'peerDependencies']) {
      put('assets/deep/er/package.json', { [field]: { lodash: '1' } });
      assert.match(failures(root, 1), new RegExp(`^assets/deep/er/package\\.json declares ${field}`, 'm'));
    }
    put('assets/deep/er/package.json', '{"dependencies":');
    assert.match(failures(root, 1), /^assets\/deep\/er\/package\.json is not valid JSON/m);
    fs.rmSync(path.join(root, 'assets/deep/er/package.json'));
    fs.mkdirSync(path.join(root, 'assets/deep/er/package.json'));
    assert.match(failures(root, 1), /^assets\/deep\/er\/package\.json must be a regular file/m);
    fs.rmSync(path.join(root, 'assets/deep'), { recursive: true });

    // Manifests inside an installed package are not listed one by one: the directory is the finding.
    put('docs/node_modules/lodash/package.json', lodash);
    const installed = failures(root, 1);
    assert.match(installed, /^docs\/node_modules must not exist/m);
    assert.doesNotMatch(installed, /lodash/);
    fs.rmSync(path.join(root, 'docs/node_modules'), { recursive: true });

    // Harmless manifests and names that only look like one stay valid.
    put('docs/pkg/package.json', { name: 'p', version: '1.0.0', dependencies: {} });
    put('docs/pkg/my-package.json', lodash);
    put('docs/pkg/package.json.md', 'dependencies: lodash\n');
    assert.equal(failures(root, 1), '');
  });

  test('fails on a symbolic link anywhere in the source tree', () => {
    expectFailure((root) => fs.symlinkSync(path.join(root, 'README.md'), path.join(root, 'skills/rc-setup/README.md')), /skills\/rc-setup\/README\.md is a symbolic link/, 1);
  });

  test('fails on a decisions entry without its Rejected Alternative or Guardrail', () => {
    expectFailure((root) => edit(root, 'docs/decisions.md', (t) => t.replace('- **Guardrail:**', '- **Protection:**')), /DEC-001 is missing "Guardrail:"/, 1);
    expectFailure((root) => edit(root, 'docs/decisions.md', (t) => t.replace('- **Rejected Alternative:**', '- **Alternative:**')), /DEC-001 is missing "Rejected Alternative:"/, 1);
    expectFailure((root) => fs.writeFileSync(path.join(root, 'docs/decisions.md'), '# Decisions\n'), /no "## DEC-NNN" entry found/, 1);
  });

  test('fails on a decisions field whose value is only markup, punctuation or a comment', () => {
    const root = copyRepo();
    const file = path.join(root, 'docs/decisions.md');
    const fields = { Date: '2026-12-27', Status: 'Accepted', Decision: 'Do it.', 'Rejected Alternative': 'Not doing it.', Guardrail: 'A test.' };
    const entry = (changed = {}, label = (f) => `- **${f}:**`) => `# Decisions\n\n## DEC-001 \u2014 Title\n\n${Object.entries({ ...fields, ...changed }).map(([f, v]) => `${label(f)}${v === '' ? '' : ` ${v}`}`).join('\n')}\n`;
    const errors = (text) => {
      fs.writeFileSync(file, text);
      return failures(root, 1);
    };
    for (const label of [(f) => `- **${f}:**`, (f) => `${f}:`, (f) => `**${f}:**`, (f) => `* *${f}:*`, (f) => `  - ${f}:`]) {
      assert.equal(errors(entry({}, label)), '', `${label('Date')} is a supported label`);
      for (const field of Object.keys(fields)) {
        for (const value of ['', '  \t', '**', '\u2014', '...', '<!-- later -->', '\u00a0\u200b']) {
          assert.match(errors(entry({ [field]: value }, label)), new RegExp(`DEC-001 is missing "${field}:"`), `${label(field)} ${JSON.stringify(value)}`);
        }
      }
    }
    // A value may be short, start with markup or be in any script; the next field is never read as the value.
    for (const value of ['x', '`rc-state.mjs`', '**No.**', '\u4e0d\u8981']) assert.equal(errors(entry({ Decision: value })), '', value);
    // A mention of the label inside another field is not the field.
    assert.match(errors(entry({ Decision: 'Keep the Guardrail: line.', Guardrail: '' })), /DEC-001 is missing "Guardrail:"/);
    assert.match(errors(entry().replace('- **Guardrail:** A test.\n', '').replace('Do it.', 'Keep the Guardrail: line.')), /DEC-001 is missing "Guardrail:"/);
    assert.match(errors(entry({ Date: 'soon, by 2026-12-27' })), /DEC-001 needs a YYYY-MM-DD date/);
    assert.match(errors(`${entry()}\n${entry().slice(entry().indexOf('## DEC'))}`), /DEC-001 is defined twice/);
  });

  /** Run `check` with `rel` at `mode`, restoring the old permissions afterwards. */
  function withMode(root, rel, mode, check) {
    const target = path.join(root, rel);
    const old = fs.statSync(target).mode & 0o777;
    fs.chmodSync(target, mode);
    try {
      check();
    } finally {
      fs.chmodSync(target, old);
    }
  }

  test('an unreadable owned file or directory fails validation instead of hiding what it holds', (t) => {
    if (process.getuid?.() === 0) return t.skip('root can read everything');
    const root = copyRepo();
    const unreadable = (rel) => new RegExp(`every owned file and directory the checks need can be read[\\s\\S]*^${rel.replaceAll('.', '\\.')} cannot be read: EACCES`, 'm');

    // A malformed decisions log, first readable and then not.
    const decisions = path.join(root, 'docs/decisions.md');
    const log = fs.readFileSync(decisions, 'utf8');
    fs.writeFileSync(decisions, '# Decisions\n');
    assert.match(failures(root, 1), /no "## DEC-NNN" entry found/);
    withMode(root, 'docs/decisions.md', 0o000, () => {
      assert.match(failures(root, 1), unreadable('docs/decisions.md'));
      const res = cli(root, ['--slice=1', '--include-ignored', '--quiet']);
      assert.equal(res.status, 1, res.stdout);
    });
    fs.writeFileSync(decisions, log);

    // A root that can be searched but not listed hides a forbidden entry and a link.
    fs.writeFileSync(path.join(root, 'SPEC.md'), 'x\n');
    fs.symlinkSync('decisions.md', path.join(root, 'docs/copy.md'));
    withMode(root, '.', 0o311, () => assert.match(failures(root, 1), unreadable('.')));
    fs.rmSync(path.join(root, 'SPEC.md'));

    // So does a nested directory, whether it cannot be listed or only cannot be searched.
    fs.mkdirSync(path.join(root, 'docs/guide/inner'), { recursive: true });
    fs.renameSync(path.join(root, 'docs/copy.md'), path.join(root, 'docs/guide/inner/copy.md'));
    assert.match(failures(root, 1), /docs\/guide\/inner\/copy\.md is a symbolic link/);
    for (const mode of [0o000, 0o311]) withMode(root, 'docs/guide', mode, () => assert.match(failures(root, 1), unreadable('docs/guide')));
    withMode(root, 'docs/guide', 0o444, () => assert.match(failures(root, 1), unreadable('docs/guide/inner')));
    fs.rmSync(path.join(root, 'docs/guide'), { recursive: true });

    withMode(root, 'rules/study.md', 0o000, () => assert.match(failures(root, 2), unreadable('rules/study.md')));
    withMode(root, 'tests/rc-log.test.mjs', 0o000, () => assert.match(failures(root, 1), unreadable('tests/rc-log.test.mjs')));
    assert.equal(failures(root), '', 'the restored copy passes');
  });

  test('a missing optional file passes, an unreadable one fails, and custom root entries stay unread', (t) => {
    if (process.getuid?.() === 0) return t.skip('root can read everything');
    const root = copyRepo();
    assert.equal(fs.existsSync(path.join(root, 'package.json')), false);
    fs.mkdirSync(path.join(root, 'custom/inner'), { recursive: true });
    fs.writeFileSync(path.join(root, 'notes.txt'), 'x\n');
    withMode(root, 'custom', 0o000, () => withMode(root, 'notes.txt', 0o000, () => assert.equal(failures(root), '')));
    fs.writeFileSync(path.join(root, 'package.json'), '{"dependencies":{"lodash":"1"}}\n');
    withMode(root, 'package.json', 0o000, () => assert.match(failures(root, 1), /^package\.json cannot be read: EACCES/m));
  });

  test('a required section or a missing reference is judged by where the fenced example really ends', () => {
    const skill = 'skills/rc-retro/SKILL.md';
    const example = '\n````md\n```js\n## Not A Section\n`scripts/not-a-reference.mjs`\n```\n````\n';
    const root = copyRepo();
    fs.appendFileSync(path.join(root, skill), example);
    assert.equal(failures(root), '');
    fs.appendFileSync(path.join(root, skill), '\nSee `scripts/missing.mjs`.\n');
    assert.match(failures(root), /rc-retro\/SKILL\.md refers to scripts\/missing\.mjs/);
    expectFailure((r) => edit(r, skill, (t) => t.replace('## Definition of Done', '````md\n```\n```\n## Definition of Done')), /headings must be exactly/);
  });

  test('fails when AGENTS.md grows to 100 lines or drops the verify command', () => {
    expectFailure((root) => fs.appendFileSync(path.join(root, 'AGENTS.md'), '\n- filler'.repeat(20)), /must be < 100/, 1);
    expectFailure((root) => edit(root, 'AGENTS.md', (t) => t.replaceAll('node scripts/verify.mjs', 'the validator')), /does not name `node scripts\/verify\.mjs`/, 1);
  });

  test('fails when a Tier 3 path of AGENTS.md is matched by no pattern of the shipped profile', () => {
    const profile = 'profiles/rcstack-main.yaml';
    const paths = ['adapters/install.sh', 'scripts/verify.mjs', 'scripts/rc-state.mjs', 'scripts/rc-receipt.mjs', 'profiles/schema.json'];
    const drop = (gone) => (t) => t.split('\n').filter((l) => !gone.some((p) => l === `  - "${p}"`)).join('\n');
    const root = copyRepo();
    const [agents, shipped] = ['AGENTS.md', profile].map((rel) => fs.readFileSync(path.join(root, rel), 'utf8'));
    const judge = (law, patterns) => {
      fs.writeFileSync(path.join(root, 'AGENTS.md'), law(agents));
      fs.writeFileSync(path.join(root, profile), patterns(shipped));
      return failures(root, 2);
    };
    const same = (t) => t;
    const unmatched = (p) => `AGENTS.md lists ${p}, which no tier3_path_patterns entry of ${profile} matches`;
    const all = judge(same, drop(paths));
    for (const p of paths) {
      assert.ok(all.includes(unmatched(p)), p);
      assert.ok(judge(same, drop([p])).endsWith(`\n${unmatched(p)}`), `${p} alone`);
    }
    // The list is read from the document, and a wildcard that covers a path is as good as its name.
    // The blank line under the heading goes, because AGENTS.md is at its length limit.
    const added = (item) => (t) => t.replace('- `profiles/schema.json`\n', `$&${item}\n`).replace('## Tier 3 Paths\n\n', '## Tier 3 Paths\n');
    assert.ok(judge(added('- `scripts/rc-cli.mjs`'), same).includes(unmatched('scripts/rc-cli.mjs')));
    assert.equal(judge(same, (t) => drop(paths.slice(1, 4))(t).replace('  - "adapters/install.sh"', '$&\n  - "scripts/**"')), '');
    assert.equal(judge(added('- `auth/session.ts`'), same), '');
  });

  test('the Tier 3 list of AGENTS.md cannot be emptied, hidden or made unreadable to the check', () => {
    const root = copyRepo();
    const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    const judge = (change) => {
      const text = change(agents);
      assert.notEqual(text, agents);
      fs.writeFileSync(path.join(root, 'AGENTS.md'), text);
      return failures(root, 2);
    };
    const items = /(?:- `[^`\n]+`\n){5}/;
    for (const change of [
      (t) => t.replace('## Tier 3 Paths', '## Protected Paths'),
      (t) => t.replace(items, ''),
      (t) => t.replace(items, '```\n$&```\n'),
      (t) => t.replace(items, '<!--\n$&-->\n'),
    ]) assert.match(judge(change), /AGENTS\.md has no "## Tier 3 Paths" section that lists a path/);
    assert.match(judge((t) => t.replace('- `profiles/schema.json`', '- profiles/schema.json')), /AGENTS\.md: the Tier 3 item "- profiles\/schema\.json" names no path in a code span/);
    // A pattern in the list must be a pattern of the profile: matching its text would prove nothing.
    assert.match(judge((t) => t.replace('- `profiles/schema.json`', '$&\n- `auth/**/*.ts`')), /AGENTS\.md lists auth\/\*\*\/\*\.ts, which no tier3_path_patterns/);
    assert.equal(judge((t) => t.replace('- `profiles/schema.json`', '* `profiles/schema.json`: the profile rules\n- `auth/**`').replace('## Tier 3 Paths\n\n', '## Tier 3 Paths\n')), '');
    // One profile of another project says nothing about this repository's law.
    const file = path.join(root, 'other.yaml');
    fs.writeFileSync(file, fs.readFileSync(path.join(root, 'profiles/rcstack-main.yaml'), 'utf8').replace(/ {2}- "(?:scripts|adapters|profiles)\/.*\n/g, ''));
    assert.equal(cli(root, ['--profile', file]).status, 0);
  });

  test('fails on a cross-reference that does not resolve', () => {
    expectFailure((root) => edit(root, 'skills/rc-retro/SKILL.md', (t) => `${t}\nSee \`contracts/retro-report.md\`.\n`), /skills\/rc-retro\/SKILL\.md refers to contracts\/retro-report\.md/);
    expectFailure((root) => edit(root, 'rules/engineering.md', (t) => `${t}\nRoute to \`engineering/hotfix\`.\n`), /playbooks\/engineering\/hotfix\.md, which does not exist/);
    expectFailure((root) => edit(root, 'skills/rc-retro/SKILL.md', (t) => `${t}\nSee \`./contracts/retro-report.md\` and \`./contracts/spec.md\`.\n`), /SKILL\.md refers to contracts\/retro-report\.md, which does not exist$/);
    const root = copyRepo();
    edit(root, 'skills/rc-retro/SKILL.md', (t) => `${t}\nRead \`scripts/rc-l?g.mjs\`.\n`);
    assert.equal(failures(root), '');
  });
});

describe('feature-local specs', () => {
  /** Build a specs tree under os.tmpdir() from { 'relative/path': 'content' | null (directory) }. */
  function specsTree(files) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-specs-'));
    tmpDirs.push(base);
    const dir = path.join(base, 'specs');
    fs.mkdirSync(dir);
    for (const [rel, content] of Object.entries(files)) {
      const target = path.join(dir, rel);
      if (content === null) fs.mkdirSync(target, { recursive: true });
      else {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
      }
    }
    return dir;
  }
  const SPEC = '# Spec: something\n\nBody.\n';

  test('accepts a spec directory, companion documents, and sub-specs nested inside their parent', () => {
    const dir = specsTree({
      'billing/spec.md': SPEC,
      'billing/requirements.md': 'Needs.\n',
      'billing/planning.md': 'Plan.\n',
      'billing/diagram.png': 'binary',
      'billing/invoices/spec.md': SPEC,
      'billing/invoices/planning.md': 'Sub-plan.\n',
      'billing/invoices/pdf-export/spec.md': '---\nowner: me\n---\n\n# Spec: PDF export\n',
      'onboarding-2/spec.md': SPEC,
    });
    assert.deepEqual(checkSpecsTree(dir), []);
  });

  test('accepts an empty specs directory elsewhere, but this repository always has its system spec', () => {
    // Any other repository may have an empty specs/ directory, or none at all.
    const empty = specsTree({});
    assert.deepEqual(checkSpecsTree(empty), []);
    assert.equal(cli(ROOT, ['--specs', empty]).status, 0);
    // This one keeps its system spec there, so it cannot do without the directory.
    expectFailure((root) => fs.rmSync(path.join(root, 'specs'), { recursive: true }), /S1 required file specs\/initialization-build\/spec\.md\nmissing/, 1);
    expectFailure((root) => fs.rmSync(path.join(root, 'specs/initialization-build'), { recursive: true }), /S1 required file specs\/initialization-build\/spec\.md\nmissing/, 1);
    // The other specs are free to come and go.
    const root = copyRepo();
    fs.rmSync(path.join(root, 'specs/feature-local-specs'), { recursive: true });
    assert.equal(failures(root), '');
  });

  const invalid = {
    'a loose file directly under specs/': [{ 'notes.md': 'x', 'a/spec.md': SPEC }, /^specs\/notes\.md is a loose file: specs\/ holds only spec directories$/],
    'a top-level directory without spec.md': [{ 'a/planning.md': 'x' }, /^specs\/a\/ has no spec\.md/],
    'a sub-directory without spec.md': [{ 'a/spec.md': SPEC, 'a/b/planning.md': 'x' }, /^specs\/a\/b\/ has no spec\.md/],
    'a sub-spec whose parent has no spec.md': [{ 'a/b/spec.md': SPEC }, /^specs\/a\/ has no spec\.md: every directory under specs\/ is a spec directory, and a sub-spec lives inside its parent's$/],
    'a deep sub-spec with a gap in its chain': [{ 'a/spec.md': SPEC, 'a/b/c/spec.md': SPEC }, /^specs\/a\/b\/ has no spec\.md/],
    'an empty directory': [{ 'a/spec.md': SPEC, 'a/empty': null }, /^specs\/a\/empty\/ has no spec\.md/],
    'a capitalized name': [{ 'Billing/spec.md': SPEC }, /^specs\/Billing\/ is not a lowercase kebab-case name$/],
    'a name with a space': [{ 'my feature/spec.md': SPEC }, /^specs\/my feature\/ is not a lowercase kebab-case name$/],
    'a name with an underscore, in a sub-spec': [{ 'a/spec.md': SPEC, 'a/sub_spec/spec.md': SPEC }, /^specs\/a\/sub_spec\/ is not a lowercase kebab-case name$/],
    'a hidden directory': [{ '.cache/spec.md': SPEC }, /^specs\/\.cache\/ is not a lowercase kebab-case name$/],
    'an empty spec.md': [{ 'a/spec.md': '' }, /^specs\/a\/spec\.md is empty$/],
    'a whitespace-only spec.md': [{ 'a/spec.md': ' \n\t\r\n' }, /^specs\/a\/spec\.md is empty$/],
    'a spec.md holding only a byte-order mark': [{ 'a/spec.md': '\uFEFF\n' }, /^specs\/a\/spec\.md is empty$/],
    'a spec.md that is a directory': [{ 'a/spec.md': null }, /^specs\/a\/spec\.md is not a regular file$/],
    'a differently cased SPEC.md': [{ 'a/SPEC.md': SPEC }, /^specs\/a\/ has no spec\.md/],
  };
  for (const [label, [files, pattern]] of Object.entries(invalid)) {
    test(`rejects ${label}`, () => {
      const errors = checkSpecsTree(specsTree(files));
      assert.ok(errors.some((e) => pattern.test(e)), `${label}: ${JSON.stringify(errors)}`);
    });
  }

  test('rejects symbolic links, including a symlinked spec.md and a symlinked specs directory', () => {
    const dir = specsTree({ 'a/spec.md': SPEC, 'real/spec.md': SPEC });
    fs.symlinkSync(path.join(dir, 'a'), path.join(dir, 'alias'));
    fs.symlinkSync(path.join(dir, 'a', 'spec.md'), path.join(dir, 'real', 'linked.md'));
    assert.deepEqual(checkSpecsTree(dir), ['specs/alias is a symbolic link', 'specs/real/linked.md is a symbolic link']);

    const linkedSpec = specsTree({ 'a/spec.md': SPEC, 'b/requirements.md': 'x' });
    fs.symlinkSync(path.join(linkedSpec, 'a', 'spec.md'), path.join(linkedSpec, 'b', 'spec.md'));
    assert.deepEqual(checkSpecsTree(linkedSpec), ['specs/b/spec.md is a symbolic link'], 'a symlink is never a spec');

    const base = path.dirname(dir);
    fs.symlinkSync(dir, path.join(base, 'specs-link'));
    assert.deepEqual(checkSpecsTree(path.join(base, 'specs-link'), 'specs-link'), ['specs-link exists but is not a directory']);
    assert.deepEqual(checkSpecsTree(path.join(base, 'missing')), ['specs/ does not exist']);
  });

  test('a spec directory may be named for its subject, including "playbooks"', () => {
    const root = copyRepo();
    for (const rel of ['specs/playbooks/spec.md', 'specs/feature-local-specs/playbooks/spec.md']) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), SPEC);
    }
    fs.writeFileSync(path.join(root, 'specs/feature-local-specs/playbooks/playbooks'), 'a companion file with that name\n');
    assert.equal(failures(root), '');
    // Outside specs/ the rule is unchanged.
    for (const stray of ['playbooks', 'skills/rc-doctor/playbooks', 'docs/playbooks', 'scripts/playbooks']) {
      const copy = copyRepo();
      fs.mkdirSync(path.join(copy, stray), { recursive: true });
      assert.match(failures(copy, 1), /playbooks live only under skills\/rc-router\/playbooks/, stray);
    }
  });

  test('a trailing slash cannot make a symlinked specs directory look real', () => {
    const dir = specsTree({ 'a/spec.md': SPEC });
    const link = path.join(path.dirname(dir), 'specs-link');
    fs.symlinkSync(dir, link);
    fs.mkdirSync(path.join(path.dirname(link), 'x'));
    for (const form of [link, `${link}/`, `${link}//`, `${link}/.`, `${link}/./`, `${path.dirname(link)}/x/../specs-link/`]) {
      assert.deepEqual(checkSpecsTree(form, 'specs-link'), ['specs-link exists but is not a directory'], form);
    }
    const dangling = path.join(path.dirname(dir), 'dangling');
    fs.symlinkSync(path.join(path.dirname(dir), 'nowhere'), dangling);
    assert.deepEqual(checkSpecsTree(`${dangling}/`, 'dangling'), ['dangling exists but is not a directory']);
    assert.deepEqual(checkSpecsTree(`${dir}/`), [], 'a real directory with a trailing slash is still accepted');
    assert.equal(cli(ROOT, ['--specs', `${link}/`]).status, 1);
  });

  test('--specs, --root, --profile and --schema judge the input that a linked directory and ".." really select', () => {
    // near/alias leads to far/deep, so "near/alias/../x" is far/x to the filesystem and near/x once folded.
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-traversal-')));
    tmpDirs.push(base);
    const [near, far] = ['near', 'far'].map((name) => path.join(base, name));
    fs.mkdirSync(path.join(far, 'deep'), { recursive: true });
    fs.mkdirSync(near);
    fs.symlinkSync(path.join(far, 'deep'), path.join(near, 'alias'));
    const main = path.join(ROOT, 'profiles/rcstack-main.yaml');
    const schema = path.join(ROOT, 'profiles/schema.json');
    const place = (dir, valid) => {
      fs.mkdirSync(path.join(dir, 'specs/a'), { recursive: true });
      if (valid) fs.writeFileSync(path.join(dir, 'specs/a/spec.md'), SPEC);
      fs.writeFileSync(path.join(dir, 'p.yaml'), valid ? fs.readFileSync(main) : 'broken: [\n');
      fs.writeFileSync(path.join(dir, 's.json'), valid ? fs.readFileSync(schema) : '{"format":"x"}');
      if (valid) copyTree(ROOT, path.join(dir, 'repo'));
      else fs.mkdirSync(path.join(dir, 'repo'));
    };
    const run = (dir, cwd) => [
      ['--specs', `${dir}/specs`],
      ['--specs', `${dir}/specs/`],
      ['--profile', `${dir}/p.yaml`],
      ['--profile', main, '--schema', `${dir}/s.json`],
      ['--root', `${dir}/repo`, '--slice=1', '--quiet'],
    ].map((args) => spawnChild(process.execPath, [path.join(ROOT, 'scripts/verify.mjs'), ...args], { encoding: 'utf8', cwd }));
    const statuses = (dir, cwd) => run(dir, cwd).map((res) => res.status);

    place(near, true);
    place(far, false);
    assert.deepEqual(statuses(far), [1, 1, 1, 1, 1], 'the selected inputs are invalid when named directly');
    assert.deepEqual(statuses(`${near}/alias/..`), [1, 1, 1, 1, 1], 'and when reached through the link');
    assert.deepEqual(statuses('alias/..', near), [1, 1, 1, 1, 1], 'also from a relative path');
    assert.match(checkSpecsTree(`${near}/alias/../specs`).join('\n'), /specs\/a\/ has no spec\.md/);

    // The other way round: the folded path is invalid, the selected one is valid.
    for (const dir of [near, far]) for (const name of ['specs', 'p.yaml', 's.json', 'repo']) fs.rmSync(path.join(dir, name), { recursive: true });
    place(near, false);
    place(far, true);
    for (const res of run(`${near}/alias/..`)) assert.equal(res.status, 0, res.stdout + res.stderr);
  });

  test('".." through ordinary directories changes nothing, and through a missing one selects nothing', () => {
    const dir = specsTree({ 'a/spec.md': SPEC });
    const parent = path.dirname(dir);
    const main = path.join(ROOT, 'profiles/rcstack-main.yaml');
    const plain = cli(ROOT, ['--profile', main]);
    const dotted = cli(ROOT, ['--profile', path.join(ROOT, 'tests') + '/../profiles/./rcstack-main.yaml']);
    assert.equal(plain.status, 0, plain.stdout);
    assert.deepEqual([dotted.status, dotted.stdout], [plain.status, plain.stdout]);
    assert.equal(cli(ROOT, ['--specs', `${dir}/a/..`]).status, 0);

    // A link may still be the last component: ".." after it, not the link itself, is what is resolved.
    fs.symlinkSync(dir, path.join(parent, 'linked'));
    assert.deepEqual(checkSpecsTree(`${dir}/../linked`, 'linked'), ['linked exists but is not a directory']);

    assert.match(checkSpecsTree(`${parent}/missing/../specs`).join('\n'), /missing\/\.\.\/specs" cannot be resolved: ENOENT/);
    for (const args of [['--specs', `${parent}/missing/../specs`], ['--profile', `${ROOT}/missing/../profiles/rcstack-main.yaml`], ['--root', `${ROOT}/missing/..`, '--slice=1']]) {
      const res = cli(ROOT, args);
      assert.equal(res.status, 1, args.join(' '));
      assert.match(res.stdout + res.stderr, /cannot be resolved: ENOENT/, args.join(' '));
    }
  });

  test('judges the shape of the tree, never the prose: any non-empty spec.md is accepted', () => {
    const documents = {
      'titled': '# Spec: plain\n',
      'untitled': 'Just prose, no heading at all.\n',
      'byte-order-mark': '\uFEFF# Spec: byte-order mark\n',
      'crlf': 'Intro.\r\n\r\n# Spec: CRLF\r\n',
      'frontmatter': '---\nowner: me\n# a comment\n--- \n\n# Spec\n\n---\n\n## Section\n',
      'yaml-end-marker': '---\nowner: me\n...\n\n# Spec\n\n---\n',
      'nested-fences': '````md\n```bash\n# not a heading\n```\n````\n\n# Spec\n',
      'unclosed-fence': '```\n# still code\n',
      'inline-fence': '```inline``` is a code span.\n\n# Spec\n',
      'indented-fence': 'Example:\n\n    ```bash\n    echo hi\n\n# Spec\n',
      'one-character': 'x',
    };
    const files = {};
    for (const [name, text] of Object.entries(documents)) files[`${name}/spec.md`] = text;
    assert.deepEqual(checkSpecsTree(specsTree(files)), []);
  });

  test('an empty or non-string path is reported as missing and never resolved to another directory', () => {
    for (const bad of ['', undefined, null, 0, {}]) assert.deepEqual(checkSpecsTree(bad), ['specs/ does not exist'], String(bad));
    assert.deepEqual(checkSpecsTree('', 'target/specs'), ['target/specs/ does not exist']);
    // The current directory and the filesystem root are valid-looking trees to a careless check.
    assert.notDeepEqual(checkSpecsTree('.'), ['specs/ does not exist'], 'an explicit "." is honoured, not mistaken for empty');
  });

  test('an unreadable spec.md is reported as unreadable, not as untitled', (t) => {
    if (process.getuid?.() === 0) return t.skip('root can read everything');
    const dir = specsTree({ 'a/spec.md': SPEC });
    fs.chmodSync(path.join(dir, 'a', 'spec.md'), 0o000);
    const errors = checkSpecsTree(dir);
    fs.chmodSync(path.join(dir, 'a', 'spec.md'), 0o644);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^specs\/a\/spec\.md cannot be read: /);
  });

  test('only regular files and spec directories belong in the tree', (t) => {
    const dir = specsTree({ 'a/spec.md': SPEC, 'b/spec.md': null });
    assert.deepEqual(checkSpecsTree(dir), ['specs/b/spec.md is not a regular file'], 'a directory named spec.md is reported once');

    const pipes = specsTree({ 'a/spec.md': SPEC, 'c/planning.md': 'x' });
    const made = ['a/companion-pipe', 'top-level-pipe', 'c/spec.md'].map((rel) => spawnChild('mkfifo', [path.join(pipes, rel)]).status === 0);
    if (!made.every(Boolean)) return t.skip('mkfifo is not available');
    assert.deepEqual(checkSpecsTree(pipes), [
      'specs/a/companion-pipe is not a regular file',
      'specs/c/spec.md is not a regular file',
      'specs/top-level-pipe is not a regular file',
    ]);
    const root = copyRepo();
    assert.equal(spawnChild('mkfifo', [path.join(root, 'specs/feature-local-specs/pipe')]).status, 0);
    assert.match(failures(root, 1), /specs\/feature-local-specs\/pipe is not a regular file/);
  });

  test('a dist path is a valid reference only for what is actually installed', () => {
    const valid = ['~/.rcstack/dist/', '~/.rcstack/dist/skills/', '~/.rcstack/dist/defaults/', '~/.rcstack/dist/defaults/profiles/', '~/.rcstack/dist/scripts/rc-log.mjs',
      '~/.rcstack/dist/defaults/profiles/schema.json', '~/.rcstack/dist/skills/<skill>', '~/.rcstack/dist/contracts/*', '~/.rcstack/dist/rules/<domain>.md',
      '~/.rcstack/dist/defaults/profiles/<profile>.yaml', '~/.rcstack/dist/<dir>/anything', '~/.rcstack/dist/skills/rc-router/../rc-init/SKILL.md'];
    assert.deepEqual(extractPathRefs(valid.map((v) => `\`${v}\``).join(', ')), ['profiles/schema.json', 'scripts/rc-log.mjs', 'skills/rc-init/SKILL.md']);
    // Not installed, so broken: even with placeholders further along, and even when ".." is used to get there.
    const broken = ['~/.rcstack/dist/specs/feature-local-specs/spec.md', '~/.rcstack/dist/tests/verify.test.mjs', '~/.rcstack/dist/specs/<feature>/spec.md',
      '~/.rcstack/dist/skills/../specs/feature-local-specs/spec.md', '~/.rcstack/dist/../profiles/schema.json', '~/.rcstack/dist/defaults/other/x.md', '~/.rcstack/dist/docs/decisions.md'];
    assert.deepEqual(extractPathRefs(broken.map((v) => `\`${v}\``).join(', ')), [...broken].sort());
    expectFailure(
      (root) => edit(root, 'README.md', (t) => `${t}\nSee \`~/.rcstack/dist/specs/feature-local-specs/spec.md\`.\n`),
      /README\.md refers to ~\/\.rcstack\/dist\/specs\/feature-local-specs\/spec\.md, which does not exist/,
    );
  });

  test('reports every violation in one pass, in a stable order', () => {
    const dir = specsTree({ 'b/spec.md': '\n', 'a/x/spec.md': SPEC, 'README.md': 'x' });
    assert.deepEqual(checkSpecsTree(dir), [
      'specs/README.md is a loose file: specs/ holds only spec directories',
      "specs/a/ has no spec.md: every directory under specs/ is a spec directory, and a sub-spec lives inside its parent's",
      'specs/b/spec.md is empty',
    ]);
  });

  test('the repository check runs the layout rules on specs/', () => {
    expectFailure((root) => fs.mkdirSync(path.join(root, 'specs/feature-local-specs/sub-feature')), /S1 specs\/ holds feature-local specs[\s\S]*specs\/feature-local-specs\/sub-feature\/ has no spec\.md/, 1);
    expectFailure((root) => fs.writeFileSync(path.join(root, 'specs/TODO.md'), 'x\n'), /specs\/TODO\.md is a loose file/, 1);
    expectFailure((root) => fs.symlinkSync(path.join(root, SYSTEM_SPEC), path.join(root, 'specs/feature-local-specs/system.md')), /specs\/feature-local-specs\/system\.md is a symbolic link/, 1);
    expectFailure((root) => {
      fs.rmSync(path.join(root, 'specs'), { recursive: true });
      fs.writeFileSync(path.join(root, 'specs'), 'not a directory\n');
    }, /specs exists but is not a directory/, 1);

    // The shape the feature exists for: a parent spec, a sub-spec, and working documents beside both.
    const root = copyRepo();
    for (const rel of ['specs/payments/spec.md', 'specs/payments/refunds/spec.md']) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), SPEC);
    }
    for (const rel of ['specs/payments/requirements.md', 'specs/payments/refunds/planning.md']) fs.writeFileSync(path.join(root, rel), 'notes\n');
    assert.equal(failures(root), '');
  });

  test('a document that points at a spec path must point at one that exists', () => {
    expectFailure((root) => edit(root, 'README.md', (t) => `${t}\nSee \`specs/does-not-exist/spec.md\`.\n`), /README\.md refers to specs\/does-not-exist\/spec\.md, which does not exist/);
    const root = copyRepo();
    edit(root, 'README.md', (t) => `${t}\nSee \`specs/feature-local-specs/spec.md\`.\n`);
    assert.equal(failures(root), '');
  });

  test('the system spec lives in specs/, is required there, and its references must resolve', () => {
    assert.equal(SYSTEM_SPEC, 'specs/initialization-build/spec.md');
    assert.ok(fs.existsSync(path.join(ROOT, SYSTEM_SPEC)));
    assert.equal(fs.existsSync(path.join(ROOT, 'SPEC.md')), false, 'nothing is left at the root');
    expectFailure((root) => fs.rmSync(path.join(root, SYSTEM_SPEC)), /S1 required file specs\/initialization-build\/spec\.md/, 1);
    expectFailure((root) => fs.renameSync(path.join(root, SYSTEM_SPEC), path.join(root, 'SPEC.md')), /S1 required file specs\/initialization-build\/spec\.md[\s\S]*SPEC\.md must not exist at the repository root/, 1);
    expectFailure(
      (root) => edit(root, SYSTEM_SPEC, (t) => `${t}\nSee \`scripts/not-in-the-tree.mjs\`.\n`),
      /specs\/initialization-build\/spec\.md refers to scripts\/not-in-the-tree\.mjs, which does not exist/,
    );
  });

  test('the system spec must be a real file in real directories: nothing else is ever opened', (t) => {
    const system = (root) => path.join(root, SYSTEM_SPEC);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-outside-'));
    tmpDirs.push(outside);
    fs.writeFileSync(path.join(outside, 'secret.md'), '# Outside\n\nSee `scripts/leaked-from-outside.mjs`.\n');
    // Laid out so that either link below leads to a real, readable specs/initialization-build/spec.md.
    fs.mkdirSync(path.join(outside, 'initialization-build'));
    fs.writeFileSync(path.join(outside, 'initialization-build', 'spec.md'), '# Elsewhere\n\nSee `scripts/leaked-from-outside.mjs`.\n');

    // A directory in its place.
    expectFailure((root) => {
      fs.rmSync(system(root));
      fs.mkdirSync(system(root));
    }, /S1 required file specs\/initialization-build\/spec\.md\nmissing[\s\S]*specs\/initialization-build\/spec\.md is not a regular file/);

    // A link to a file outside the checkout: refused, and the outside file is never read.
    const linkedFile = copyRepo();
    fs.rmSync(system(linkedFile));
    fs.symlinkSync(path.join(outside, 'secret.md'), system(linkedFile));
    const linkedFileReport = failures(linkedFile);
    assert.match(linkedFileReport, /S1 required file specs\/initialization-build\/spec\.md\nmissing/);
    assert.match(linkedFileReport, /specs\/initialization-build\/spec\.md is a symbolic link/);
    assert.doesNotMatch(linkedFileReport, /leaked-from-outside/, 'nothing from the outside file reaches the report');

    // The same through a linked parent directory, and through a linked specs/ directory.
    for (const rel of ['specs/initialization-build', 'specs']) {
      const linkedDir = copyRepo();
      fs.rmSync(path.join(linkedDir, rel), { recursive: true });
      fs.symlinkSync(rel === 'specs' ? outside : path.join(outside, 'initialization-build'), path.join(linkedDir, rel));
      assert.ok(fs.readFileSync(path.join(linkedDir, SYSTEM_SPEC), 'utf8').includes('leaked-from-outside'), `${rel}: the outside spec is reachable through the link`);
      const report = failures(linkedDir);
      assert.match(report, /S1 required file specs\/initialization-build\/spec\.md\nmissing/, rel);
      assert.match(report, /S1 no symbolic links in the owned source tree/, rel);
      assert.doesNotMatch(report, /leaked-from-outside/, rel);
    }

    // A named pipe: the full check fails at once instead of blocking on it.
    const piped = copyRepo();
    fs.rmSync(system(piped));
    if (spawnChild('mkfifo', [system(piped)]).status !== 0) return t.skip('mkfifo is not available');
    const res = spawnChild(process.execPath, [path.join(piped, 'scripts/verify.mjs'), '--quiet'], { encoding: 'utf8', timeout: 30000 });
    assert.equal(res.signal, null, 'verify did not hang on the pipe');
    assert.equal(res.status, 1);
    assert.match(res.stdout, /\[FAIL\] S1 required file specs\/initialization-build\/spec\.md/);
    assert.match(res.stdout, /specs\/initialization-build\/spec\.md is not a regular file/);
  });

  test('no document is read through a link or from a pipe, wherever it sits', (t) => {
    // The same guard covers every file the validator opens, not only the system spec.
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-outside-'));
    tmpDirs.push(outside);
    fs.writeFileSync(path.join(outside, 'law.md'), 'node scripts/verify.mjs\n\nSee `scripts/leaked-from-outside.mjs`.\n');
    const linked = copyRepo();
    fs.rmSync(path.join(linked, 'AGENTS.md'));
    fs.symlinkSync(path.join(outside, 'law.md'), path.join(linked, 'AGENTS.md'));
    const report = failures(linked);
    assert.match(report, /S1 required file AGENTS\.md\nmissing/);
    assert.doesNotMatch(report, /leaked-from-outside/);

    for (const rel of ['README.md', 'docs/decisions.md', 'skills/rc-retro/SKILL.md', 'profiles/rcstack-main.yaml', 'contracts/spec.md']) {
      const piped = copyRepo();
      fs.rmSync(path.join(piped, rel));
      if (spawnChild('mkfifo', [path.join(piped, rel)]).status !== 0) return t.skip('mkfifo is not available');
      const res = spawnChild(process.execPath, [path.join(piped, 'scripts/verify.mjs'), '--quiet'], { encoding: 'utf8', timeout: 30000 });
      assert.equal(res.signal, null, `verify did not hang on a pipe at ${rel}`);
      assert.equal(res.status, 1, rel);
    }
  });

  test('a directory replaced by a link is never listed, judged or passed', () => {
    const closed = ['docs', 'rules', 'profiles', 'contracts', 'scripts', 'adapters', 'tests', 'skills', 'skills/rc-router/playbooks', 'skills/rc-router/playbooks/engineering'];
    for (const rel of closed) {
      const root = copyRepo();
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-outside-'));
      tmpDirs.push(outside);
      // The outside directory mirrors the real one's names, with empty files, plus one sentinel.
      for (const ent of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
        if (ent.isDirectory()) fs.mkdirSync(path.join(outside, ent.name));
        else fs.writeFileSync(path.join(outside, ent.name), '');
      }
      fs.writeFileSync(path.join(outside, 'OUTSIDE-SENTINEL.txt'), 'x');
      fs.rmSync(path.join(root, rel), { recursive: true });
      fs.symlinkSync(outside, path.join(root, rel));

      const report = runVerify({ root, slice: 3 });
      const text = report.failures.map((f) => `${f.name}\n${f.errors.join('\n')}`).join('\n');
      assert.match(text, /S1 no symbolic links in the owned source tree/, rel);
      assert.doesNotMatch(text, /OUTSIDE-SENTINEL/, `${rel}: no outside file name reaches the report`);
      const top = rel.split('/')[0];
      const passed = report.results.filter((res) => res.ok && new RegExp(`^S[123] ${rel.replace(/[/]/g, '\\/')}\\/ holds exactly`).test(res.name));
      assert.deepEqual(passed.map((res) => res.name), [], `${rel}: its own contents check does not pass on outside files`);
      assert.ok(report.failures.length >= 2, `${top}: more than the symlink check fails`);
    }
  });

  test('a linked adapters directory never gets an outside script parsed by bash', () => {
    const root = copyRepo();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-outside-'));
    tmpDirs.push(outside);
    fs.writeFileSync(path.join(outside, 'install.sh'), 'set -euo pipefail\necho "hi" ) SECRET_TOKEN_OUTSIDE_REPO\n', { mode: 0o755 });
    fs.rmSync(path.join(root, 'adapters'), { recursive: true });
    fs.symlinkSync(outside, path.join(root, 'adapters'));
    const res = cli(root, ['--quiet']);
    assert.equal(res.status, 1);
    assert.doesNotMatch(res.stdout + res.stderr, /SECRET_TOKEN_OUTSIDE_REPO/);
    assert.match(res.stdout, /\[FAIL\] S3 adapters\/install\.sh is executable, strict-mode bash, and passes bash -n\n\s+- missing/);
    assert.match(res.stdout, /adapters exists but is not a real directory/);
  });

  test('a reference cannot be satisfied from outside the checkout', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-outside-'));
    tmpDirs.push(outside);
    fs.writeFileSync(path.join(outside, 'target.md'), 'x\n');
    const root = copyRepo();
    // Two levels up from docs/ is the directory that holds both the copy and the outside directory.
    const escaping = `docs/../../${path.basename(outside)}/target.md`;
    assert.ok(fs.existsSync(path.join(root, escaping)), 'the traversal really leads to an existing file');
    edit(root, 'README.md', (t) => `${t}\nSee \`${escaping}\`.\n`);
    assert.match(failures(root), new RegExp(`README\\.md refers to docs/\\.\\./\\.\\./${path.basename(outside)}/target\\.md, which does not exist`));

    // A link or a pipe where a referenced file should be does not count as that file either.
    const linked = copyRepo();
    fs.rmSync(path.join(linked, 'contracts/review-map.md'));
    fs.symlinkSync(path.join(outside, 'target.md'), path.join(linked, 'contracts/review-map.md'));
    assert.match(failures(linked), /refers to contracts\/review-map\.md, which does not exist/);

    // The same holds for the files a profile names as Tier 3 paths.
    const tier3 = copyRepo();
    fs.rmSync(path.join(tier3, 'adapters/install.sh'));
    fs.symlinkSync(path.join(root, 'adapters/install.sh'), path.join(tier3, 'adapters/install.sh'));
    assert.match(failures(tier3), /profiles\/rcstack-main\.yaml \(rcstack-engineering\) tier3_path_patterns names adapters\/install\.sh, which does not exist/);
  });

  test('--root may be a link to a checkout, but not a dangling link or a file', () => {
    const real = copyRepo();
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-rootlink-'));
    tmpDirs.push(base);
    const link = path.join(base, 'link-to-repo');
    fs.symlinkSync(real, link);
    for (const form of [link, `${link}/`]) {
      const res = cli(ROOT, ['--root', form, '--quiet']);
      assert.equal(res.status, 0, `${form}\n${res.stdout}${res.stderr}`);
    }
    assert.equal(cli(link).status, 0, 'run from inside the linked checkout');
    fs.symlinkSync(path.join(base, 'nowhere'), path.join(base, 'dangling'));
    fs.writeFileSync(path.join(base, 'a-file'), 'x');
    for (const bad of ['dangling', 'a-file', 'missing']) {
      const res = cli(ROOT, ['--root', path.join(base, bad)]);
      assert.equal(res.status, 1, bad);
      assert.match(res.stderr, /is not a directory/, bad);
    }
  });

  test('a spec may name files that do not exist yet and models by name: its contents are not scanned', () => {
    const root = copyRepo();
    edit(root, 'specs/feature-local-specs/spec.md', (t) => `${t}\nPlanned: \`scripts/not-written-yet.mjs\`. Reviewed by Gemini 4 Neon.\n`);
    assert.equal(failures(root), '');
  });

  test('--specs validates any specs tree and exits 0 or 1', () => {
    const good = specsTree({ 'a/spec.md': SPEC, 'a/b/spec.md': SPEC, 'a/requirements.md': 'x' });
    const passed = cli(ROOT, ['--specs', good]);
    assert.equal(passed.status, 0, passed.stdout);
    assert.match(passed.stdout, /verify --specs: 1 checks, 1 passed, 0 failed -> PASS/);

    const bad = specsTree({ 'a/b/spec.md': SPEC });
    const failed = cli(ROOT, [`--specs=${bad}/`, '--quiet']);
    assert.equal(failed.status, 1);
    assert.match(failed.stdout, /\/specs\/a\/ has no spec\.md/);
    assert.match(failed.stdout, /verify --specs: 1 checks, 0 passed, 1 failed -> FAIL/);

    assert.equal(cli(ROOT, ['--specs', path.join(path.dirname(good), 'missing')]).status, 1);
    assert.equal(cli(ROOT, ['--specs']).status, 1);
    assert.equal(cli(ROOT, ['--specs=']).status, 1, 'an empty value never falls back to the current directory');
    const mixed = cli(ROOT, ['--specs', good, '--root', ROOT]);
    assert.equal(mixed.status, 1);
    assert.match(mixed.stderr, /--specs cannot be combined with --slice, --root, --profile or --schema/);
    for (const extra of [['--slice=1'], ['--profile', path.join(ROOT, 'profiles/rcstack-main.yaml')], ['--schema', path.join(ROOT, 'profiles/schema.json')]]) {
      const res = cli(ROOT, ['--specs', good, ...extra]);
      assert.equal(res.status, 1, extra.join(' '));
      assert.match(res.stderr, /--specs cannot be combined with/);
    }
    const sliced = cli(ROOT, ['--profile', path.join(ROOT, 'profiles/rcstack-main.yaml'), '--slice=2']);
    assert.equal(sliced.status, 1);
    assert.match(sliced.stderr, /--profile cannot be combined with --slice/);
    assert.equal(cli(ROOT, ['--specs', `${good}///`, '--quiet']).status, 0, 'trailing slashes on a real directory are fine');
    assert.equal(cli(ROOT, ['--specs', path.join(ROOT, 'specs')]).status, 0, 'the repository\'s own specs tree is valid');
  });
});

describe('custom top-level paths and git-ignored paths (DEC-015)', () => {
  // Every git call in this suite, in this process or a child, sees no host configuration and no
  // host excludes file: HOME and XDG_CONFIG_HOME point at an empty temporary directory.
  const ISOLATED = ['HOME', 'XDG_CONFIG_HOME', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'];
  const savedEnv = {};
  before(() => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-githome-'));
    tmpDirs.push(home);
    for (const key of ISOLATED) savedEnv[key] = process.env[key];
    Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' });
  });
  after(() => {
    for (const key of ISOLATED) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });
  const git = (root, ...args) => {
    const res = spawnChild('git', ['-C', root, ...args], { encoding: 'utf8' });
    assert.equal(res.status, 0, `git ${args.join(' ')}: ${res.stderr}`);
    return res.stdout;
  };
  const write = (root, rel, text = 'x\n') => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  /** A copy of the repository that is its own git worktree, with everything in it tracked. */
  const gitRepo = (ignore = '') => {
    const root = copyRepo();
    git(root, 'init', '-q');
    if (ignore) write(root, '.gitignore', ignore);
    git(root, 'add', '-A');
    return root;
  };
  /** Everything a hostile archive could hold: stray documents, a playbooks tree, a skill, a link. */
  const fillArchive = (root, dir = '.archive') => {
    write(root, `${dir}/notes.md`, '# old notes\n\nSee `scripts/long-gone.mjs`.\n');
    write(root, `${dir}/SPEC.md`, '# an old spec\n');
    write(root, `${dir}/playbooks/engineering/old-playbook.md`, 'not a playbook\n');
    write(root, `${dir}/skills/rc-seventh/SKILL.md`, 'not a skill\n');
    write(root, `${dir}/specs/No Spec Here/draft.txt`, 'draft\n');
    write(root, `${dir}/package.json`, '{"dependencies":{"left-pad":"1"}}\n');
    fs.symlinkSync(os.tmpdir(), path.join(root, dir, 'link-out'));
  };

  test('the root is open: the owned directories and the forbidden names are the whole rule', () => {
    assert.deepEqual([...OWNED_DIRS].sort(), ['adapters', 'assets', 'contracts', 'docs', 'profiles', 'rules', 'scripts', 'skills', 'specs', 'tests']);
    assert.deepEqual(Object.keys(FORBIDDEN_ROOT_ENTRIES).sort(), ['SPEC.md', 'playbooks', 'spec.md']);
  });

  test('a git-ignored .archive/ with arbitrary content passes', () => {
    const root = gitRepo('.archive/\n');
    fillArchive(root);
    assert.deepEqual([...gitIgnoredPaths(root)], ['.archive/']);
    assert.equal(failures(root), '');
    const res = cli(root, ['--quiet']);
    assert.equal(res.status, 0, res.stdout);
  });

  test('a custom top-level directory passes when tracked, when untracked, and outside any git worktree', () => {
    const tracked = gitRepo();
    fillArchive(tracked);
    write(tracked, 'notes/todo.md');
    write(tracked, 'LICENSE', 'MIT\n');
    write(tracked, '.rcstack-local/state.json', '{}\n');
    assert.equal(failures(tracked), '', 'untracked and not ignored');
    git(tracked, 'add', '-A');
    assert.match(git(tracked, 'ls-files'), /^\.archive\/notes\.md$/m);
    assert.equal(failures(tracked), '', 'tracked');
    assert.equal(runVerify({ root: tracked, includeIgnored: true }).ok, true, 'custom paths are not judged even with --include-ignored');

    const plain = copyRepo();
    fillArchive(plain);
    write(plain, 'drafts/idea/spec.md', '# draft\n');
    assert.deepEqual([...gitIgnoredPaths(plain)], [], 'outside a worktree nothing is ignored');
    assert.equal(failures(plain), '');
  });

  test('owned subtrees stay exact: a rogue skill, playbook, script or root playbooks/ still fails', () => {
    const cases = {
      'skills/rc-rogue/SKILL.md': /skills\/rc-rogue is not one of the 5 approved skills/,
      'skills/rc-router/playbooks/engineering/rogue.md': /playbooks\/engineering\/rogue\.md is not part of the system spec's tree/,
      'skills/rc-router/playbooks/ops/x.md': /playbooks\/ops is not part of the system spec's tree/,
      'skills/rc-init/playbooks/x.md': /playbooks live only under skills\/rc-router\/playbooks/,
      'scripts/helper.mjs': /scripts\/helper\.mjs is not part of the system spec's tree/,
      'profiles/extra.yaml': /profiles\/extra\.yaml/,
      'contracts/extra.md': /contracts\/extra\.md is not part of the system spec's tree/,
      'playbooks/x.md': /playbooks must not exist at the repository root/,
    };
    for (const [rel, pattern] of Object.entries(cases)) {
      for (const tracked of [false, true]) {
        const root = gitRepo();
        write(root, rel);
        if (tracked) git(root, 'add', '-A');
        assert.match(failures(root), pattern, `${rel} (${tracked ? 'tracked' : 'untracked'})`);
      }
    }
  });

  test('a forbidden root entry fails even when git ignores it', () => {
    // SPEC.md and spec.md live in separate repositories: on a filesystem that ignores case
    // (default macOS) writing one would overwrite the other.
    const root = gitRepo('/playbooks/\n/SPEC.md\n/node_modules/\n');
    write(root, 'playbooks/x.md');
    write(root, 'SPEC.md');
    write(root, 'node_modules/left-pad/index.js');
    assert.deepEqual([...gitIgnoredPaths(root)].sort(), ['SPEC.md', 'node_modules/', 'playbooks/']);
    const report = failures(root);
    assert.match(report, /node_modules\/ must not exist/);
    assert.match(report, /playbooks must not exist at the repository root/);
    assert.match(report, /SPEC\.md must not exist at the repository root/);

    const lower = gitRepo('/spec.md\n');
    write(lower, 'spec.md');
    assert.deepEqual([...gitIgnoredPaths(lower)], ['spec.md']);
    assert.match(failures(lower), /^spec\.md must not exist at the repository root/m);
  });

  test('an ignored root package.json that declares dependencies still fails', () => {
    const root = gitRepo('/package.json\n');
    write(root, 'package.json', '{"dependencies":{"left-pad":"1"}}\n');
    assert.deepEqual([...gitIgnoredPaths(root)], ['package.json']);
    assert.match(failures(root), /package\.json declares dependencies/);
    assert.match(failures(root, 1), /package\.json declares dependencies/);
  });

  test('an ignored nested manifest follows the rule for owned subtrees: skipped by default, judged by the installer', () => {
    const root = gitRepo('/docs/pkg/\nnode_modules/\n');
    write(root, 'docs/pkg/package.json', '{"dependencies":{"left-pad":"1"}}\n');
    write(root, 'docs/node_modules/x.js');
    assert.equal(failures(root, 1), '');
    const report = runVerify({ root, slice: 1, includeIgnored: true }).failures.flatMap((f) => f.errors).join('\n');
    assert.match(report, /docs\/pkg\/package\.json declares dependencies/);
    assert.match(report, /docs\/node_modules must not exist/);
  });

  test('an ignored, untracked required file or directory is reported missing; tracked, it is judged', () => {
    const cases = {
      'AGENTS.md': /S1 required file AGENTS\.md\nmissing/,
      'README.md': /S1 required file README\.md\nmissing/,
      'skills/rc-router/SKILL.md': /S2 skill rc-router honours[^\n]*\nmissing/,
      [SYSTEM_SPEC]: /S1 required file specs\/initialization-build\/spec\.md\nmissing/,
      'docs/decisions.md': /S1 required file docs\/decisions\.md\nmissing/,
      'scripts/rc-log.mjs': /scripts\/rc-log\.mjs is missing/,
      'rules/': /rules\/ is missing/,
      'skills/rc-retro/': /skills\/rc-retro is missing/,
    };
    for (const [rel, pattern] of Object.entries(cases)) {
      const root = gitRepo();
      write(root, '.gitignore', `/${rel}\n`);
      assert.equal(failures(root), '', `${rel}: tracked, an ignore pattern matching it changes nothing`);
      git(root, 'rm', '-r', '--cached', '-q', rel.replace(/\/$/, ''));
      // Git may also list the emptied parent directory (as for the system spec), the collapsed form.
      assert.ok(gitIgnoredPaths(root).has(rel), rel);
      const report = failures(root);
      assert.match(report, pattern, `${rel}: ignored and untracked`);
      assert.doesNotMatch(report, /exists but is not a real directory/, rel);
      assert.equal(cli(root, ['--quiet']).status, 1, `${rel}: the CLI fails too`);
      assert.equal(runVerify({ root, includeIgnored: true }).ok, true, `${rel}: judged and valid with includeIgnored`);
    }
  });

  test('an ignored path inside an owned subtree is skipped by default and judged with includeIgnored', () => {
    const root = gitRepo('*.local.md\nscratch/\n.DS_Store\n');
    write(root, 'skills/rc-setup/notes.local.md');
    write(root, 'skills/scratch/anything.txt');
    write(root, 'scripts/.DS_Store');
    write(root, 'specs/.DS_Store');
    write(root, 'specs/feature-local-specs/scratch/no-spec-here.txt');
    assert.equal(failures(root), '');
    const strict = runVerify({ root, includeIgnored: true }).failures.flatMap((f) => f.errors).join('\n');
    assert.match(strict, /skills\/rc-setup\/notes\.local\.md is not part of the system spec's tree/);
    assert.match(strict, /skills\/scratch is not one of the 5 approved skills/);
    assert.match(strict, /scripts\/\.DS_Store is not part of the system spec's tree/);
    assert.match(strict, /specs\/\.DS_Store is a loose file/);
    assert.match(strict, /specs\/feature-local-specs\/scratch\/ has no spec\.md/);
    assert.equal(cli(root, ['--quiet']).status, 0);
    assert.equal(cli(root, ['--include-ignored', '--quiet']).status, 1);
    assert.equal(cli(root, ['--include-ignored=yes']).status, 1, 'the flag takes no value');
    assert.equal(cli(root, ['--profile', path.join(root, 'profiles/rcstack-main.yaml')]).status, 0);
    assert.equal(cli(root, ['--profile', path.join(root, 'profiles/rcstack-main.yaml'), '--include-ignored']).status, 1, 'the flag does not apply to --profile');
  });

  test('listing ignored paths never runs a program named in the repository configuration', () => {
    const root = gitRepo('.archive/\n');
    fillArchive(root);
    const marker = path.join(root, '.archive', 'fsmonitor-ran');
    const hook = path.join(root, '.archive', 'hook.sh');
    fs.writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
    git(root, 'config', 'core.fsmonitor', hook);
    assert.deepEqual([...gitIgnoredPaths(root)], ['.archive/']);
    assert.equal(failures(root), '');
    assert.equal(fs.existsSync(marker), false);
  });

  test('--specs never points git at a directory reached through a link', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-outside-'));
    tmpDirs.push(outside);
    git(outside, 'init', '-q');
    write(outside, '.gitignore', 'evil.txt\n');
    write(outside, 'evil.txt');
    const holder = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-target-'));
    tmpDirs.push(holder);
    fs.symlinkSync(outside, path.join(holder, 'specs'));
    assert.deepEqual([...gitIgnoredPaths(path.join(holder, 'specs'))], ['evil.txt'], 'git itself would follow the link');
    // A stand-in git that leaves a marker: if the check ran git at all, the marker would exist.
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-fakegit-'));
    tmpDirs.push(bin);
    const marker = path.join(bin, 'git-ran');
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 });
    const savedPath = process.env.PATH;
    process.env.PATH = `${bin}${path.delimiter}${savedPath}`;
    try {
      gitIgnoredPaths(holder);
      assert.equal(fs.existsSync(marker), true, 'the stand-in is what a git call would run');
      fs.rmSync(marker);
      const r = runSpecsCheck({ specsPath: path.join(holder, 'specs'), label: 'specs' });
      assert.deepEqual(r.failures.flatMap((f) => f.errors), ['specs exists but is not a directory']);
      assert.equal(fs.existsSync(marker), false, 'git was not run on the linked directory');
    } finally {
      process.env.PATH = savedPath;
    }
  });

  test('a tracked file is never skipped, even when an ignore pattern matches it', () => {
    const root = gitRepo('*.local.md\n');
    write(root, 'skills/rc-setup/notes.local.md');
    assert.equal(failures(root), '', 'untracked and ignored: skipped');
    git(root, 'add', '-f', 'skills/rc-setup/notes.local.md');
    assert.deepEqual([...gitIgnoredPaths(root)], []);
    assert.match(failures(root), /skills\/rc-setup\/notes\.local\.md is not part of the system spec's tree/);
    // An ignore rule added after the fact cannot hide a tracked symbolic link either.
    const linked = gitRepo();
    fs.symlinkSync('SKILL.md', path.join(linked, 'skills/rc-setup/alias.md'));
    git(linked, 'add', '-A');
    write(linked, '.gitignore', 'alias.md\n');
    assert.match(failures(linked), /skills\/rc-setup\/alias\.md is a symbolic link/);
  });

  test('an ignored name never hides a tracked one that decodes to the same text', (t) => {
    // "\xff" and "\xfe" are not valid UTF-8 and both read as U+FFFD, which is also a valid name itself.
    const bytes = (...parts) => Buffer.concat(parts.map((part) => (Buffer.from(typeof part === 'number' ? [part] : part))));
    const names = [bytes('note', 0xff, '.md'), bytes('note', 0xfe, '.md'), bytes('note\ufffd.md')];
    const place = (root, dir, name, asDirectory) => {
      const at = bytes(`${root}/${dir}/`, name);
      if (!asDirectory) return fs.writeFileSync(at, 'x\n');
      fs.mkdirSync(at);
      return fs.writeFileSync(bytes(at, '/file.txt'), 'x\n');
    };
    const ignore = (root, dir, name) => fs.appendFileSync(path.join(root, '.git/info/exclude'), bytes(`/${dir}/`, name, '\n'));
    const fresh = (dir) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-bytes-'));
      tmpDirs.push(root);
      git(root, 'init', '-q');
      write(root, `${dir}/spec.md`, '# Spec\n');
      return root;
    };
    try {
      place(fresh('specs/pay'), 'specs/pay', names[0], false);
    } catch (err) {
      if (err.code !== 'EILSEQ' && err.code !== 'EINVAL') throw err;
      t.skip('the filesystem accepts only valid UTF-8 names');
      return;
    }
    const specErrors = (root) => runSpecsCheck({ specsPath: path.join(root, 'specs'), label: 'specs' }).failures.flatMap((f) => f.errors);
    for (const asDirectory of [false, true]) {
      for (const tracked of names) {
        for (const ignored of names.filter((name) => name !== tracked)) {
          // A loose file, or a directory without a spec.md, is an error whether or not it has a neighbour.
          const root = fresh('specs/pay');
          place(root, 'specs', tracked, asDirectory);
          git(root, 'add', '-A');
          const alone = specErrors(root);
          assert.ok(alone.some((e) => e.startsWith('specs/note\ufffd.md')), JSON.stringify(alone));
          ignore(root, 'specs', ignored);
          assert.deepEqual(specErrors(root), alone);
          place(root, 'specs', ignored, asDirectory);
          const both = specErrors(root);
          // Each of the two is reported by its name; what else is said about a directory depends on which one opens.
          const byName = both.filter((e) => /is a loose file|is not a lowercase kebab-case name/.test(e));
          assert.equal(byName.length, 2, `${ignored.toString('hex')} beside ${tracked.toString('hex')}: ${JSON.stringify(both)}`);
          assert.deepEqual([...gitIgnoredPaths(path.join(root, 'specs'))], []);
        }
      }
    }
    // An ignored entry that has the name to itself is skipped as before, and other ignored names are untouched.
    for (const name of names) {
      const root = fresh('specs/pay');
      ignore(root, 'specs', name);
      ignore(root, 'specs', bytes('caf\u00e9.txt'));
      place(root, 'specs', name, false);
      place(root, 'specs', bytes('caf\u00e9.txt'), false);
      assert.deepEqual(specErrors(root), []);
      assert.deepEqual([...gitIgnoredPaths(path.join(root, 'specs'))].sort(), ['caf\u00e9.txt', 'note\ufffd.md']);
    }
    // The same text further up the path: the ignored file sits in one directory, the tracked one in its double.
    const nested = fresh('specs/pay');
    place(nested, 'specs', names[2], true);
    git(nested, 'add', '-A');
    place(nested, 'specs', names[0], true);
    fs.appendFileSync(path.join(nested, '.git/info/exclude'), bytes('/specs/', names[0], '/file.txt\n'));
    fs.writeFileSync(bytes(`${nested}/specs/`, names[0], '/kept.txt'), 'x\n');
    git(nested, 'add', '-A');
    assert.deepEqual([...gitIgnoredPaths(path.join(nested, 'specs'))], []);
    // The repository check reads the same set.
    const root = gitRepo();
    place(root, 'skills/rc-setup', names[0], false);
    git(root, 'add', '-A');
    ignore(root, 'skills/rc-setup', names[1]);
    place(root, 'skills/rc-setup', names[1], false);
    assert.match(failures(root), /skills\/rc-setup\/note\ufffd\.md is not part of the system spec's tree/);
  });

  test('an ignore rule cannot hide a required file from the missing-file checks', () => {
    const root = gitRepo();
    fs.rmSync(path.join(root, 'skills/rc-retro'), { recursive: true });
    write(root, '.gitignore', 'skills/rc-retro/\n');
    assert.match(failures(root), /skills\/rc-retro is missing/);
  });

  test('git environment variables naming another repository do not change what is ignored', () => {
    const root = gitRepo('.archive/\n');
    fillArchive(root);
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-other-'));
    tmpDirs.push(other);
    git(other, 'init', '-q');
    const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE };
    process.env.GIT_DIR = path.join(other, '.git');
    process.env.GIT_WORK_TREE = other;
    try {
      assert.deepEqual([...gitIgnoredPaths(root)], ['.archive/']);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  /** Run `fn` with `vars` in the environment of this process, and restore it. */
  const withEnv = (vars, fn) => {
    const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
    Object.assign(process.env, vars);
    try {
      return fn();
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  };

  test('no git location variable reaches git or changes what is ignored, alone or with the others', () => {
    const root = gitRepo('.archive/\nspecs/draft/\n');
    fillArchive(root);
    write(root, 'specs/draft/notes.txt');
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-other-'));
    tmpDirs.push(other);
    git(other, 'init', '-q');
    const hostile = {
      GIT_DIR: path.join(other, '.git'), GIT_WORK_TREE: other, GIT_COMMON_DIR: path.join(other, '.git'), GIT_INDEX_FILE: path.join(other, 'index'),
      GIT_OBJECT_DIRECTORY: path.join(other, 'none'), GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(other, 'none'), GIT_NAMESPACE: 'other', GIT_CEILING_DIRECTORIES: root, GIT_PREFIX: 'specs/',
    };
    assert.deepEqual(Object.keys(hostile).sort(), [...GIT_LOCATION_ENV].sort());
    for (const vars of [...Object.entries(hostile).map(([key, value]) => ({ [key]: value })), hostile]) {
      withEnv(vars, () => {
        assert.deepEqual([...gitIgnoredPaths(root)].sort(), ['.archive/', 'specs/draft/'], Object.keys(vars).join(' '));
        // Below the root, git has to climb to the repository, which a ceiling would forbid.
        assert.deepEqual([...gitIgnoredPaths(path.join(root, 'specs'))], ['draft/'], Object.keys(vars).join(' '));
      });
    }
    // What git is given is recorded by a stand-in, so a variable without a visible effect counts too.
    const bin = path.join(other, 'bin');
    write(bin, 'git', `#!/bin/sh\nenv > '${path.join(other, 'seen')}'\nexit 1\n`);
    fs.chmodSync(path.join(bin, 'git'), 0o755);
    withEnv({ ...hostile, GIT_CONFIG_COUNT: '0', GIT_CONFIG_PARAMETERS: "'a.b'='c'", PATH: `${bin}${path.delimiter}${process.env.PATH}` }, () => assert.equal(gitIgnoredPaths(root).size, 0));
    const seen = fs.readFileSync(path.join(other, 'seen'), 'utf8').split('\n').map((line) => line.split('=')[0]);
    assert.deepEqual(seen.filter((key) => key in hostile || /^GIT_CONFIG_(?:COUNT|PARAMETERS)$/.test(key)), []);
    for (const key of ['HOME', 'XDG_CONFIG_HOME', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) assert.ok(seen.includes(key), key);
  });

  test('an excludes file injected through the environment hides nothing, and the configured ones still count', () => {
    const root = gitRepo();
    write(root, 'rules/extra.md');
    const excludes = path.join(root, '.git', 'injected');
    fs.writeFileSync(excludes, 'extra.md\n');
    const refused = /rules\/extra\.md is not part of the system spec's tree/;
    assert.match(failures(root, 2), refused);
    for (const vars of [
      { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.excludesFile', GIT_CONFIG_VALUE_0: excludes },
      { GIT_CONFIG_COUNT: '11', ...Object.fromEntries(Array.from({ length: 11 }, (_, i) => [[`GIT_CONFIG_KEY_${i}`, 'core.excludesfile'], [`GIT_CONFIG_VALUE_${i}`, excludes]]).flat()) },
      { GIT_CONFIG_PARAMETERS: `'core.excludesfile'='${excludes}'` },
    ]) {
      withEnv(vars, () => {
        assert.match(git(root, 'status', '--porcelain', '--ignored'), /^!! rules\/extra\.md$/m, 'git itself honours the injected file');
        assert.match(failures(root, 2), refused, Object.keys(vars).join(' '));
        assert.match(cli(root, ['--slice=2', '--quiet']).stdout, refused);
      });
    }
    // The repository's own exclude file and the user's configuration are documented sources.
    const config = path.join(root, '.git', 'user-config');
    fs.writeFileSync(config, `[core]\n\texcludesFile = ${excludes}\n`);
    withEnv({ GIT_CONFIG_GLOBAL: config }, () => assert.equal(failures(root, 2), ''));
    fs.writeFileSync(path.join(root, '.git/info/exclude'), 'extra.md\n');
    assert.equal(failures(root, 2), '');
  });

  test('fixture commands never write into a repository named by inherited git location variables', () => {
    // Git exports GIT_DIR to hooks and to rebase --exec in a linked worktree; a suite started there inherits it.
    const decoy = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-decoy-'));
    tmpDirs.push(decoy);
    git(decoy, 'init', '-q');
    write(decoy, 'marker.txt', 'decoy\n');
    git(decoy, 'add', '-A');
    const snapshot = () =>
      fs.readdirSync(decoy, { recursive: true, withFileTypes: true })
        .map((ent) => path.join(ent.parentPath ?? ent.path, ent.name))
        .sort()
        .map((file) => [path.relative(decoy, file), fs.statSync(file).isFile() ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'directory']);
    const untouched = snapshot();
    const gitDir = path.join(decoy, '.git');
    const inherited = {
      GIT_DIR: gitDir,
      GIT_WORK_TREE: decoy,
      GIT_COMMON_DIR: gitDir,
      GIT_INDEX_FILE: path.join(gitDir, 'index'),
      GIT_OBJECT_DIRECTORY: path.join(gitDir, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(gitDir, 'objects'),
      GIT_NAMESPACE: 'decoy',
      GIT_CEILING_DIRECTORIES: decoy,
      GIT_PREFIX: 'decoy/',
    };
    assert.deepEqual(Object.keys(inherited).filter((key) => key in process.env), [], 'removed from this process when the file loads');
    const saved = Object.fromEntries(Object.keys(inherited).map((key) => [key, process.env[key]]));
    let tracked;
    let childKeys;
    let error;
    Object.assign(process.env, inherited);
    try {
      const root = gitRepo();
      git(root, 'config', 'core.fsmonitor', 'false');
      tracked = git(root, 'ls-files');
      childKeys = JSON.parse(spawnChild(process.execPath, ['-p', 'JSON.stringify(Object.keys(process.env))']).stdout);
    } catch (err) {
      error = err;
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    assert.deepEqual(snapshot(), untouched, 'the decoy repository is byte-for-byte unchanged');
    assert.ifError(error);
    assert.match(tracked, /^AGENTS\.md$/m, 'the fixture repository got the files instead');
    assert.deepEqual(childKeys.filter((key) => key in inherited), [], 'no child process sees a git location variable');

    // A direct call would bypass all of the above. The one allowed location is the body of spawnChild().
    const source = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').replace(/^[ \t]*(?:\/\/.*|\* .*|\/\*\*.*\*\/)$/gm, '');
    const start = source.indexOf('\nfunction spawnChild(');
    const end = source.indexOf('\n}\n', start);
    assert.ok(start !== -1 && end !== -1, 'spawnChild() is where this check expects it');
    // `.exec(` is RegExp's method here: the import check below leaves no child_process object to call it on.
    const direct = [...source.matchAll(/\b(?:spawnSync|spawn|execSync|execFileSync|execFile|fork)\s*\(|(?<!\.)\bexec\s*\(/g)]
      .filter(({ index }) => index < start || index > end)
      .map(({ index }) => `line ${source.slice(0, index).split('\n').length}: ${source.slice(index).split('\n', 1)[0]}`);
    assert.deepEqual(direct, [], 'child processes start only inside spawnChild()');
    assert.match(source, /^import \{ spawnSync \} from 'node:child[_]process';$/m);
    assert.equal(source.match(/['"`](?:node:)?child_process['"`]/g).length, 1, 'child_process is imported once, for spawnSync alone');
  });

  test('--specs skips ignored entries of a target repository unless asked not to', () => {
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-target-'));
    tmpDirs.push(target);
    git(target, 'init', '-q');
    write(target, '.gitignore', '.DS_Store\ntmp/\n');
    write(target, 'specs/payments/spec.md', '# Spec: payments\n');
    write(target, 'specs/.DS_Store');
    write(target, 'specs/payments/tmp/scratch.txt');
    const specsPath = path.join(target, 'specs');
    assert.equal(runSpecsCheck({ specsPath, label: 'specs' }).ok, true);
    const strict = runSpecsCheck({ specsPath, label: 'specs', includeIgnored: true });
    assert.deepEqual(strict.failures.flatMap((f) => f.errors), [
      'specs/.DS_Store is a loose file: specs/ holds only spec directories',
      'specs/payments/tmp/ has no spec.md: every directory under specs/ is a spec directory, and a sub-spec lives inside its parent\'s',
    ]);
    assert.equal(cli(ROOT, ['--specs', specsPath, '--quiet']).status, 0);
    assert.equal(cli(ROOT, ['--specs', specsPath, '--include-ignored', '--quiet']).status, 1);
    // An ignored spec.md does not count: it would never be committed.
    write(target, '.gitignore', 'spec.md\n');
    write(target, 'specs/payments/requirements.md', 'requirements\n');
    assert.match(runSpecsCheck({ specsPath, label: 'specs' }).failures.flatMap((f) => f.errors).join('\n'), /specs\/payments\/ has no spec\.md/);
  });
});

describe('--profile mode', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/schema.json'), 'utf8'));

  test('validates the consolidated file and prints the selected domain', () => {
    const file = path.join(ROOT, 'profiles/rcstack-main.yaml');
    assert.equal(cli(ROOT, ['--profile', file]).status, 0);
    for (const domain of ['engineering', 'study', 'research']) {
      const res = cli(ROOT, ['--profile', file, '--domain', domain]);
      assert.equal(res.status, 0, res.stdout);
      assert.equal(JSON.parse(res.stdout).profile, `rcstack-${domain}`);
    }
    assert.equal(cli(ROOT, ['--domain', 'study']).status, 1);
  });

  test('a legacy profile round trips through the domain selection CLI', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-legacy-'));
    tmpDirs.push(dir);
    const main = path.join(ROOT, 'profiles/rcstack-main.yaml');
    const selected = JSON.parse(cli(ROOT, ['--profile', main, '--domain', 'study']).stdout);
    const yaml = (values, indent = '') => Object.entries(values).map(([key, value]) => {
      const name = `${indent}${JSON.stringify(key)}:`;
      if (Array.isArray(value)) return `${name}\n${value.map((item) => `${indent}  - ${JSON.stringify(item)}`).join('\n')}`;
      if (value !== null && typeof value === 'object') return `${name}\n${yaml(value, `${indent}  `)}`;
      return `${name} ${JSON.stringify(value)}`;
    }).join('\n');
    const file = path.join(dir, 'rcstack-study.yaml');
    fs.writeFileSync(file, yaml(selected) + '\n');
    const legacy = cli(ROOT, ['--profile', file, '--domain', 'study']);
    assert.equal(legacy.status, 0, legacy.stderr);
    assert.deepEqual(JSON.parse(legacy.stdout), selected);
    assert.equal(cli(ROOT, ['--profile', file, '--domain', 'research']).status, 1);
  });

  test('rejects a machine-local profile that permits self-review', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcstack-profile-'));
    tmpDirs.push(dir);
    const file = path.join(dir, 'rcstack-engineering.yaml');
    const text = fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8');
    fs.writeFileSync(file, text.replace('  astra:\n    primary: "opus"', '  astra:\n    primary: "astra"'));
    const res = cli(ROOT, ['--profile', file]);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /reviewer == builder: review_matrix\["GPT 6\.2 Astra"\]\.primary/);
    assert.equal(cli(ROOT, ['--profile', file, '--schema', path.join(dir, 'missing.json')]).status, 1);

    // Legacy 1.0 profile omitting entry.fallback while default_fallback equals that builder (DEC-024).
    const base = cli(ROOT, ['--profile', path.join(ROOT, 'profiles/rcstack-main.yaml'), '--domain', 'engineering']);
    assert.equal(base.status, 0, base.stderr);
    const legacyObj = JSON.parse(base.stdout);
    delete legacyObj.review_matrix['GPT 6.2 Sol'].fallback;
    legacyObj.review_matrix.default_fallback = 'GPT 6.2 Sol';
    const legacyErrors = checkProfileText(
      Object.entries(legacyObj).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n'),
      schema,
    );
    // Serialize as strict YAML using the same helper pattern via JSON->YAML round-trip:
    const toYaml = (value, indent = 0) => Object.entries(value).map(([k, v]) => {
      const pad = ' '.repeat(indent);
      const key = /^[0-9]+$|[.: ]/.test(k) ? JSON.stringify(k) : k;
      if (Array.isArray(v)) return `${pad}${key}:\n${v.map((item) => `${pad}  - ${JSON.stringify(item)}`).join('\n')}`;
      if (v && typeof v === 'object') return `${pad}${key}:\n${toYaml(v, indent + 2)}`;
      return `${pad}${key}: ${typeof v === 'string' ? JSON.stringify(v) : v}`;
    }).join('\n');
    const legacyFile = path.join(dir, 'legacy-self-review.yaml');
    fs.writeFileSync(legacyFile, `${toYaml(legacyObj)}\n`);
    const legacyRes = cli(ROOT, ['--profile', legacyFile]);
    assert.equal(legacyRes.status, 1, `legacy 1.0 missing fallback must fail; got: ${legacyRes.stdout}`);
    assert.match(legacyRes.stdout, /missing required property "fallback"/);
    assert.ok(legacyErrors.errors.length > 0);
    // Also verify checkProfileInvariants directly catches omitted fallback inheriting builder default_fallback.
    const directErrors = checkProfileInvariants(legacyObj);
    assert.ok(directErrors.some((e) => /reviewer == builder: review_matrix\["GPT 6\.2 Sol"\]\.fallback/.test(e)), `expected direct self-review error, got: ${directErrors.join('; ')}`);
  });

  test('checkProfileText reports YAML errors instead of throwing', () => {
    assert.match(checkProfileText('a: [1]', schema).errors[0], /^YAML: line 1: flow collections/);
  });
});

describe('shipped profiles match the system spec, section 3.3', () => {
  const spec = fs.readFileSync(path.join(ROOT, SYSTEM_SPEC), 'utf8');
  const section = spec.slice(spec.indexOf('### 3.3'), spec.indexOf('### 3.4'));
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/schema.json'), 'utf8'));
  const text = fs.readFileSync(path.join(ROOT, 'profiles/rcstack-main.yaml'), 'utf8');
  const result = checkProfileDocument(text, schema);
  assert.deepEqual(result.errors, []);
  const profiles = Object.fromEntries(Object.values(result.profiles).map((p) => [p.domain, p]));
  const pick = (cell, label) => new RegExp(`${label}: \`([^\`]+)\``).exec(cell)?.[1];

  test('every capability binding equals the specification table', () => {
    const rows = section.split('\n').filter((l) => /^\| `[a-z_]+` \|/.test(l));
    assert.equal(rows.length, 7);
    for (const row of rows) {
      const cells = row.split('|').slice(1, -1).map((c) => c.trim());
      const capability = cells[0].replaceAll('`', '');
      ['engineering', 'study', 'research'].forEach((domain, i) => {
        const cell = cells[i + 1] === 'Same' ? cells[1] : cells[i + 1];
        const binding = profiles[domain].capabilities[capability];
        const where = `${domain}.${capability}`;
        assert.equal(binding.model, /^`([^`]+)`/.exec(cell)[1], `${where} primary`);
        assert.equal(binding.fallback?.model, pick(cell, 'fb'), `${where} fallback`);
        assert.equal(binding.secondary?.model, pick(cell, 'sec'), `${where} secondary`);
        assert.equal(binding.paired?.model, pick(cell, 'paired'), `${where} paired`);
        assert.equal(binding.companion?.model, pick(cell, 'companion'), `${where} companion`);
        assert.equal(binding.exclusive === true, cell.includes('`exclusive: true`'), `${where} exclusive`);
      });
    }
  });

  test('every review matrix equals the specification list', () => {
    const expected = {};
    for (const line of section.split('\n')) {
      const entry = /^- `([^`]+)` → (.+)$/.exec(line);
      if (entry) expected[entry[1]] = Object.fromEntries([...entry[2].matchAll(/`(\w+): ([^`]+)`/g)].map((m) => [m[1], m[2]]));
      const fallback = /^- `default_fallback`: `([^`]+)`/.exec(line);
      if (fallback) expected.default_fallback = fallback[1];
    }
    assert.equal(Object.keys(expected).length, 7);
    for (const domain of Object.keys(profiles)) assert.deepEqual(profiles[domain].review_matrix, expected, domain);
  });

  test('the canonical playbook table has 20 entries across 5 skills', () => {
    assert.equal(PLAYBOOKS.length, 20);
    assert.deepEqual(PLAYBOOKS.find((p) => p.name === 'project-planning'), { domain: 'engineering', name: 'project-planning', tier: 0, assurance: 'A0' });
    assert.deepEqual(PLAYBOOKS.find((p) => p.name === 'tldr-brief'), { domain: 'study', name: 'tldr-brief', tier: 0, assurance: 'A0' });
    assert.deepEqual(PLAYBOOKS.find((p) => p.name === 'tool-iterate'), { domain: 'engineering', name: 'tool-iterate', tier: 1, assurance: 'A1' });
    assert.deepEqual(PLAYBOOKS.find((p) => p.name === 'tradeoff-review'), { domain: 'engineering', name: 'tradeoff-review', tier: 2, assurance: 'A2' });
    assert.deepEqual(PLAYBOOKS.find((p) => p.name === 'artifact-build'), { domain: 'engineering', name: 'artifact-build', tier: 2, assurance: 'A2' });
    assert.deepEqual(PLAYBOOKS.find((p) => p.name === 'behavior-to-spec'), { domain: 'research', name: 'behavior-to-spec', tier: 2, assurance: 'A2' });
    assert.deepEqual(PLAYBOOKS.find((p) => p.name === 'acquire-taste'), { domain: 'research', name: 'acquire-taste', tier: 2, assurance: 'A2' });
    assert.deepEqual(PLAYBOOKS.find((p) => p.name === 'consensus'), { domain: 'research', name: 'consensus', tier: 2, assurance: 'A2' });
    assert.equal(PLAYBOOKS.find((p) => p.name === 'council'), undefined, 'council must not be registered as a playbook');
    assert.equal(PLAYBOOKS.filter((p) => p.domain === 'engineering').length, 11);
    assert.equal(PLAYBOOKS.filter((p) => p.domain === 'study').length, 4);
    assert.equal(PLAYBOOKS.filter((p) => p.domain === 'research').length, 5);
    assert.equal(APPROVED_SKILLS.length, 5);
    for (const pb of PLAYBOOKS) {
      assert.match(spec, new RegExp(`\`${pb.name}\` \\(\`T${pb.tier}\`, \`${pb.assurance}\`\\)`), pb.name);
    }
  });
});

describe('v0.3.5 playbooks, telemetry alignment, and root-anchored /tools/ boundary', () => {
  test('fails on missing new playbooks, wrong tiers/floors, or missing T1 verify on tool-iterate', () => {
    expectFailure((root) => fs.rmSync(path.join(root, 'skills/rc-router/playbooks/engineering/tool-iterate.md')), /tool-iterate\.md is missing/, 2);
    expectFailure((root) => fs.rmSync(path.join(root, 'skills/rc-router/playbooks/engineering/tradeoff-review.md')), /tradeoff-review\.md is missing/, 2);
    expectFailure((root) => fs.rmSync(path.join(root, 'skills/rc-router/playbooks/research/behavior-to-spec.md')), /behavior-to-spec\.md is missing/, 2);

    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/engineering/tool-iterate.md', (t) => t.replace('default_tier: 1', 'default_tier: 2')),
      /default_tier must be 1/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/research/behavior-to-spec.md', (t) => t.replace('default_tier: 2', 'default_tier: 1')),
      /default_tier must be 2/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/engineering/tradeoff-review.md', (t) => t.replace('required_assurance: A2', 'required_assurance: A1')),
      /required_assurance must be "A2"/,
      2,
    );
    // tool-iterate is Tier 1 and must honour require_verify (socratic-session remains the sole exception, DEC-018).
    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/engineering/tool-iterate.md', (t) => t.replaceAll('verify', 'check').replaceAll('Verify', 'Check')),
      /profile gate require_verify \(Tier 1\)/,
      2,
    );
  });

  test('enforces telemetry-event.schema.json playbook.enum alignment with all tier >= 1 playbooks', () => {
    expectFailure(
      (root) => edit(root, 'contracts/telemetry-event.schema.json', (t) => t.replace('        "behavior-to-spec",\n', '')),
      /playbook\.enum is missing "behavior-to-spec"/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'contracts/telemetry-event.schema.json', (t) => t.replace('        "tradeoff-review",\n', '')),
      /playbook\.enum is missing "tradeoff-review"/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'contracts/telemetry-event.schema.json', (t) => t.replace('"behavior-to-spec"', '"behavior-to-spec",\n        "project-planning"')),
      /playbook\.enum lists unexpected playbook "project-planning"/,
      2,
    );
  });

  test('root .gitignore anchors /tools/ at root only; adversarial root tools/ never affects verify and nested tools/ is not ignored', () => {
    const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    assert.match(gitignore, /^\/tools\/$/m, 'root .gitignore must contain root-anchored /tools/');

    const env = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };
    const root = copyRepo();
    const runGit = (...args) => {
      const res = spawnChild('git', ['-C', root, ...args], { encoding: 'utf8', env });
      return res;
    };
    assert.equal(runGit('init', '-q').status, 0);
    assert.equal(runGit('add', '-A').status, 0);

    // Populate adversarial local root tools/ directory (symlinks, stray playbooks, package.json with deps, broken refs).
    const write = (rel, text = 'x\n') => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    };
    write('tools/helper.py', 'print("local")\n');
    write('tools/playbooks/engineering/bad.md', 'not a playbook\n');
    write('tools/SPEC.md', '# not canonical\n');
    write('tools/package.json', '{"dependencies":{"left-pad":"1"}}\n');
    write('tools/broken.md', 'See `scripts/does-not-exist.mjs`.\n');
    fs.symlinkSync(os.tmpdir(), path.join(root, 'tools', 'escape-link'));

    assert.equal(runGit('check-ignore', '-q', 'tools/helper.py').status, 0, 'root tools/ is ignored by git');
    assert.ok(gitIgnoredPaths(root).has('tools/'), 'gitIgnoredPaths sees tools/');
    assert.equal(failures(root), '', 'adversarial root tools/ passes default verify');
    assert.equal(runVerify({ root, includeIgnored: true }).ok, true, 'adversarial root tools/ passes --include-ignored verify');
    assert.equal(cli(root, ['--include-ignored', '--quiet']).status, 0, 'CLI --include-ignored passes with adversarial root tools/');

    // Root anchoring: nested tools/ directories are NOT ignored by /tools/ and stay judged inside owned subtrees.
    write('docs/tools/guide.md', '# nested docs tools guide\n');
    assert.equal(runGit('check-ignore', '-q', 'docs/tools/guide.md').status, 1, 'nested docs/tools/ is NOT ignored by /tools/');
    assert.equal(failures(root), '', 'docs/tools/ is allowed under open docs/ (DEC-021)');

    write('skills/rc-setup/tools/rogue.md', 'rogue\n');
    assert.equal(runGit('check-ignore', '-q', 'skills/rc-setup/tools/rogue.md').status, 1, 'nested skills/.../tools/ is NOT ignored by /tools/');
    assert.match(failures(root), /skills\/rc-setup\/tools is not part of the system spec's tree/);
    fs.rmSync(path.join(root, 'skills/rc-setup/tools'), { recursive: true });

    write('specs/feature-local-specs/tools/draft.txt', 'missing spec.md\n');
    assert.equal(runGit('check-ignore', '-q', 'specs/feature-local-specs/tools/draft.txt').status, 1, 'nested specs/.../tools/ is NOT ignored by /tools/');
    assert.match(failures(root), /specs\/feature-local-specs\/tools\/ has no spec\.md/);
  });

  test('rc-init does not impose /tools/ or .gitignore rules on target repositories', () => {
    const rcInit = fs.readFileSync(path.join(ROOT, 'skills/rc-init/SKILL.md'), 'utf8');
    assert.doesNotMatch(rcInit, /\/tools\/|\.gitignore/i, 'rc-init must not propagate source-only /tools/ ignore rules');
  });
});

describe('v0.3.6 playbooks, telemetry alignment, and custom root artifacts/ boundary', () => {
  test('fails on missing v0.3.6 playbooks, wrong tiers/floors, or missing T2 profile gates', () => {
    expectFailure((root) => fs.rmSync(path.join(root, 'skills/rc-router/playbooks/engineering/artifact-build.md')), /artifact-build\.md is missing/, 2);
    expectFailure((root) => fs.rmSync(path.join(root, 'skills/rc-router/playbooks/research/acquire-taste.md')), /acquire-taste\.md is missing/, 2);
    expectFailure((root) => fs.rmSync(path.join(root, 'skills/rc-router/playbooks/research/consensus.md')), /consensus\.md is missing/, 2);

    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/engineering/artifact-build.md', (t) => t.replace('default_tier: 2', 'default_tier: 1')),
      /default_tier must be 2/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/research/acquire-taste.md', (t) => t.replace('required_assurance: A2', 'required_assurance: A1')),
      /required_assurance must be "A2"/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/research/consensus.md', (t) => t.replace('default_tier: 2', 'default_tier: 1')),
      /default_tier must be 2/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/engineering/artifact-build.md', (t) => t.replace('  - independent_reviewer\n', '')),
      /profile gate require_cross_model_audit \(Tier 2\)/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'skills/rc-router/playbooks/research/consensus.md', (t) => t.replace('  - contracts/audit-findings.md\n', '')),
      /profile gate require_cross_model_audit \(Tier 2\)/,
      2,
    );
  });

  test('enforces telemetry-event.schema.json playbook.enum alignment for v0.3.6 playbooks and rejects council', () => {
    expectFailure(
      (root) => edit(root, 'contracts/telemetry-event.schema.json', (t) => t.replace('        "artifact-build",\n', '')),
      /playbook\.enum is missing "artifact-build"/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'contracts/telemetry-event.schema.json', (t) => t.replace('        "acquire-taste",\n', '')),
      /playbook\.enum is missing "acquire-taste"/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'contracts/telemetry-event.schema.json', (t) => t.replace(',\n        "consensus"\n', '\n')),
      /playbook\.enum is missing "consensus"/,
      2,
    );
    expectFailure(
      (root) => edit(root, 'contracts/telemetry-event.schema.json', (t) => t.replace('"consensus"', '"consensus",\n        "council"')),
      /playbook\.enum lists unexpected playbook "council"/,
      2,
    );
  });

  test('root artifacts/ is ignored only at source root and remains outside owned validation (DEC-039)', () => {
    const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    assert.match(gitignore, /^\/artifacts\/$/m, 'source .gitignore must anchor /artifacts/ at root');
    const rcInit = fs.readFileSync(path.join(ROOT, 'skills/rc-init/SKILL.md'), 'utf8');
    assert.doesNotMatch(rcInit, /\bartifacts\b/i, 'rc-init must not mandate an artifacts directory or ignore rule');

    const env = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' };
    const root = copyRepo();
    const runGit = (...args) => spawnChild('git', ['-C', root, ...args], { encoding: 'utf8', env });
    assert.equal(runGit('init', '-q').status, 0);
    assert.equal(runGit('add', '-A').status, 0);

    const write = (rel, text = 'x\n') => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    };
    write('artifacts/README.md', '# Custom Root Artifacts\n');
    write('artifacts/demo/index.html', '<!doctype html><title>Demo</title>\n');
    write('artifacts/playbooks/engineering/bad.md', 'not a playbook\n');
    write('artifacts/SPEC.md', '# not canonical\n');
    write('artifacts/package.json', '{"dependencies":{"left-pad":"1"}}\n');
    write('artifacts/broken.md', 'See `scripts/does-not-exist.mjs`.\n');
    fs.symlinkSync(os.tmpdir(), path.join(root, 'artifacts', 'escape-link'));

    assert.equal(runGit('check-ignore', '-q', 'artifacts/demo/index.html').status, 0, 'root artifacts/ is ignored');
    assert.ok(gitIgnoredPaths(root).has('artifacts/'), 'ignored-path discovery sees root artifacts/');
    assert.equal(runGit('ls-files', '--others', '--exclude-standard', '--', 'artifacts/').stdout.trim(), '', 'root artifacts do not enter ordinary untracked-file staging');
    assert.equal(failures(root), '', 'hostile custom root artifacts/ passes default verify');
    assert.equal(runVerify({ root, includeIgnored: true }).ok, true, 'hostile custom root artifacts/ passes --include-ignored verify');
    assert.equal(cli(root, ['--include-ignored', '--quiet']).status, 0, 'CLI --include-ignored passes with hostile root artifacts/');

    // Explicitly tracked custom root content stays outside owned validation as before.
    assert.equal(runGit('add', '-f', '--', 'artifacts').status, 0);
    assert.equal(runGit('ls-files', '--error-unmatch', 'artifacts/demo/index.html').status, 0);
    assert.equal(failures(root), '', 'force-added root artifacts remain custom content');
    assert.equal(runVerify({ root, includeIgnored: true }).ok, true);

    write('docs/artifacts/guide.md', '# Nested artifact guide\n');
    assert.equal(runGit('check-ignore', '-q', 'docs/artifacts/guide.md').status, 1, 'nested artifacts are not ignored');
    assert.equal(failures(root), '', 'nested docs remain valid owned content');
    write('skills/rc-setup/artifacts/rogue.md', 'not an allowed skill file\n');
    assert.equal(runGit('check-ignore', '-q', 'skills/rc-setup/artifacts/rogue.md').status, 1);
    assert.match(failures(root), /skills\/rc-setup\/artifacts is not part of the system spec's tree/);
  });

  test('router and adjacent playbooks preserve independent artifact review and the explicit vibe-iterate exception', () => {
    const router = fs.readFileSync(path.join(ROOT, 'skills/rc-router/SKILL.md'), 'utf8');
    assert.match(router, /engineering\/artifact-build/);
    assert.match(router, /research\/acquire-taste/);
    assert.match(router, /research\/consensus/);
    assert.match(router, /vibe-iterate/);
    const vibe = fs.readFileSync(path.join(ROOT, 'skills/rc-router/playbooks/engineering/vibe-iterate.md'), 'utf8');
    assert.match(vibe, /`artifact-build`/);
    assert.match(vibe, /without independent review/);
    const researchReport = fs.readFileSync(path.join(ROOT, 'skills/rc-router/playbooks/research/research-report.md'), 'utf8');
    assert.match(researchReport, /`artifact-build`/);
    assert.match(researchReport, /`acquire-taste`/);
    assert.match(researchReport, /`consensus`/);
  });

  test('router, artifact-build, and vibe-iterate enforce the DEC-038 desktop/mobile baseline without adding audit to T1 vibe-iterate', () => {
    const collapse = (text) => text.replace(/\s+/g, ' ');
    const router = collapse(fs.readFileSync(path.join(ROOT, 'skills/rc-router/SKILL.md'), 'utf8'));
    assert.match(router, /desktop and mobile browsers/i);
    assert.match(router, /320 and approximately 390 CSS pixels[\s\S]*phone landscape/i);
    assert.match(router, /44 by 44 CSS/i);
    assert.match(router, /waive independent review only/i);

    const artifact = collapse(fs.readFileSync(path.join(ROOT, 'skills/rc-router/playbooks/engineering/artifact-build.md'), 'utf8'));
    assert.match(artifact, /browser-viewable entry point/i);
    assert.match(artifact, /browser\/engine matrix and opening method/i);
    assert.match(artifact, /320 and approximately 390 CSS pixels[\s\S]*phone landscape/i);
    assert.match(artifact, /44 by 44 CSS pixels/i);
    assert.match(artifact, /preserve browser zoom|preserved browser zoom/i);
    assert.match(artifact, /orientation/i);
    assert.match(artifact, /hover-only/i);
    assert.match(artifact, /resized desktop page alone is insufficient/i);
    assert.match(artifact, /mobile emulation with trusted touch events/i);
    assert.match(artifact, /unverified/i);

    const vibeRaw = fs.readFileSync(path.join(ROOT, 'skills/rc-router/playbooks/engineering/vibe-iterate.md'), 'utf8');
    const vibe = collapse(vibeRaw);
    assert.match(vibeRaw, /^default_tier:\s*1$/m);
    assert.match(vibeRaw, /^required_assurance:\s*A1$/m);
    assert.match(vibeRaw, /^contracts:\s*\[\]$/m);
    assert.doesNotMatch(vibeRaw, /independent_reviewer/);
    assert.match(vibe, /waive independent review only/i);
    assert.match(vibe, /browser-viewable entry point/i);
    assert.match(vibe, /320 and approximately 390 CSS pixels[\s\S]*phone landscape/i);
    assert.match(vibe, /44 by 44 CSS pixels/i);
    assert.match(vibe, /preserved browser zoom/i);
    assert.match(vibe, /orientation/i);
    assert.match(vibe, /exploratory sketch without independent review[\s\S]*first line/i);
    assert.match(vibe, /second line states the actual checks/i);
    assert.match(vibe, /Keep the same two-line format/);
    assert.match(vibe, /without adding independent audit/i);
  });
});

describe('one playbook per task (DEC-040)', () => {
  const readSource = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const collapse = (text) => text.replace(/\s+/g, ' ');

  // Real metadata: the playbook file's own frontmatter, cross-checked with the canonical roster.
  const playbookMeta = (route) => {
    const [domain, name] = route.split('/');
    const canonical = PLAYBOOKS.find((pb) => pb.domain === domain && pb.name === name);
    assert.ok(canonical, `${route} is a canonical playbook`);
    const split = splitFrontmatter(readSource(`skills/rc-router/playbooks/${domain}/${name}.md`));
    assert.ok(split, `${route} has frontmatter`);
    const fm = parseYaml(split.frontmatter);
    assert.equal(fm.name, name);
    assert.equal(fm.profile, `rcstack-${domain}`);
    assert.equal(fm.default_tier, canonical.tier, `${route} frontmatter tier matches the roster`);
    assert.equal(fm.required_assurance, canonical.assurance, `${route} frontmatter floor matches the roster`);
    return { tier: fm.default_tier, floor: fm.required_assurance };
  };

  test('router keeps one playbook per task with a single-outcome fast path and no extra confirmation', () => {
    const router = collapse(readSource('skills/rc-router/SKILL.md'));
    assert.match(router, /exactly one playbook per independently checkable outcome/);
    assert.match(router, /\*\*Playbook:\*\* exactly one per task\./);
    assert.match(router, /Several outcomes \(DEC-040\)/);
    assert.match(router, /A single outcome keeps one route and skips the task plan/);
    assert.match(router, /a fix with its regression test[^.]*is one task/);
    assert.match(router, /A direct lookup stays direct/);
    assert.match(router, /ID \| Outcome \| Playbook \(provisional\) \| Tier\/Floor \| Needs \| Done when/);
    assert.match(router, /cover every requested outcome and that prerequisites come first/);
    assert.match(router, /not an approval step and adds no confirmation the playbooks do not already require/);
  });

  test('router resolves and gates each task at dispatch without inheritance or approval bypass', () => {
    const router = collapse(readSource('skills/rc-router/SKILL.md'));
    assert.match(router, /Dispatch one task at a time/);
    const context = router.indexOf("reload step 1 with the task's domain rules, profile and applicable specs");
    const dispatch = router.indexOf('At dispatch, run steps 2-4');
    assert.ok(context >= 0 && context < dispatch, 'refresh the selected domain before routing the row');
    assert.match(router, /for that task on this device without repeating the split/);
    assert.match(router, /At dispatch, run steps 2-4 again for that task on this device/);
    assert.match(router, /A Tier 3 match escalates that task and keeps its human sign-off/);
    assert.match(router, /No task inherits another's assurance, approval, or authorization/);
    assert.match(router, /never relaxes a later task's gates/);
    assert.match(router, /every prerequisite met its completion condition and the previous stateful task finished its approval and close-out/);
    assert.match(router, /only when the human permits it and no active state holds this repository and branch/);
  });

  test('a domain change refreshes the final profile before model selection even at the same tier', () => {
    const router = collapse(readSource('skills/rc-router/SKILL.md'));
    const dispatch = router.slice(router.indexOf('Dispatch one task'), router.indexOf('Partial results and refusals'));
    const spec = readSource(SYSTEM_SPEC);
    const section = collapse(spec.slice(spec.indexOf('### 2.2 '), spec.indexOf('### 2.3 ')));
    for (const instructions of [dispatch, section]) {
      assert.match(instructions, /If step 2 changes the domain, reload step 1 for the new domain and recheck the tier and floor before resolving models in step 3/);
    }
    assert.deepEqual(playbookMeta('research/research-report'), playbookMeta('engineering/artifact-build'));
  });

  test('router reports partial work, separates refusal from outage, and persists no queue', () => {
    const router = collapse(readSource('skills/rc-router/SKILL.md'));
    assert.match(router, /hold its dependents, and never mark the request complete or silently drop a task/);
    assert.match(router, /A provider refusal is a limitation, not an outage: never retry it through `secondary`, `fallback`, or another chain/);
    assert.match(router, /`done`, `partial`, `blocked`, `refused`, `not started`/);
    assert.match(router, /The plan lives in chat only: no queue, scheduler, state format, or telemetry event/);
    assert.match(router, /reconcile active state and Git first/);
    assert.match(router, /Never infer completion from a proposed route/);
    assert.match(router, /For several outcomes, the task plan was shown/, 'Definition of Done covers multi-outcome requests');
  });

  test('system spec section 2.2, DEC-040, and the changelog stay aligned', () => {
    const spec = readSource(SYSTEM_SPEC);
    const section = spec.slice(spec.indexOf('### 2.2 '), spec.indexOf('### 2.3 '));
    const s = collapse(section);
    assert.match(s, /One playbook per task \(DEC-040\)/);
    assert.match(s, /For each row reload step 1 in the selected domain/);
    assert.match(s, /single outcome[^.]*keeps the existing one-playbook route/i);
    assert.match(s, /adds no confirmation the playbooks do not already require/);
    assert.match(s, /No task inherits another's assurance, approval or authorization/);
    assert.match(s, /never an outage to retry through a fallback chain/);
    assert.match(s, /no queue, scheduler, state format or telemetry event/);

    const decisions = readSource('docs/decisions.md');
    const start = decisions.indexOf('## DEC-040 ');
    assert.ok(start >= 0, 'DEC-040 exists');
    const next = decisions.indexOf('\n## DEC-', start + 1);
    const dec = decisions.slice(start, next === -1 ? decisions.length : next);
    assert.match(dec, /\*\*Date:\*\* 2026-12-20/);
    assert.match(dec, /specs\/task-routing\/spec\.md/);

    const changelog = readSource('CHANGELOG.md');
    const sections = changelog.split(/^## /m);
    assert.ok(sections.some((text) => text.startsWith('Unreleased\n')), 'keep an Unreleased section');
    const release = sections.find((text) => /^0\.4\.0 — \d{4}-\d{2}-\d{2}\n/.test(text));
    assert.ok(release, '0.4.0 has a dated changelog section');
    assert.match(release, /DEC-040\b/);
    for (const id of ['DEC-041', 'DEC-042']) {
      const entry = decisions.split(/^## /m).find((heading) => heading.startsWith(id + ' '));
      assert.ok(entry, id + ' exists');
      assert.match(entry, /\*\*Date:\*\* 2026-12-20/);
      assert.ok(release.includes(id), id + ' is in the 0.4.0 changelog');
    }
  });

  test('README worked example routes match real playbook metadata and dependencies', () => {
    const readme = readSource('README.md');
    const start = readme.indexOf('## Several outcomes in one request');
    assert.ok(start >= 0, 'README documents several outcomes');
    const section = readme.slice(start, readme.indexOf('\n## ', start + 1));
    assert.match(collapse(section), /Persistence limit:\*\* the plan lives only in chat/);
    const block = section.match(/```text\n([\s\S]*?)```/);
    assert.ok(block, 'worked example has a plan block');
    const [header, ...rows] = block[1].trim().split('\n').map((line) => line.split(' | '));
    assert.deepEqual(header, ['ID', 'Outcome', 'Playbook (provisional)', 'Tier/Floor', 'Needs', 'Done when']);
    assert.equal(rows.length, 2, 'worked example has two independently checkable outcomes');
    const ids = new Set();
    for (const row of rows) {
      assert.equal(row.length, 6, `row ${row[0]} has six columns`);
      const [id, outcome, route, tierFloor, needs, doneWhen] = row;
      const meta = playbookMeta(route);
      assert.equal(tierFloor, `T${meta.tier}/${meta.floor}`, `${route} tier/floor in the README matches its frontmatter`);
      assert.ok(outcome.trim() && doneWhen.trim(), `row ${id} names an outcome and a completion condition`);
      if (needs !== '-') for (const dep of needs.split(/,\s*/)) assert.ok(ids.has(dep), `row ${id} depends only on earlier tasks`);
      ids.add(id);
    }
    assert.deepEqual(rows.map((r) => r[2]), ['engineering/bug-root-cause', 'study/tldr-brief']);
  });

  test('research brief routing trials name real playbooks with their real tier and floor', () => {
    const brief = readSource('specs/task-routing/research-brief.md');
    const trials = brief.slice(brief.indexOf('## Routing trials'));
    const routes = [...trials.matchAll(/`((?:engineering|study|research)\/[a-z-]+)`(?: (T\d)\/(A\d))?/g)];
    assert.ok(routes.length >= 4, 'trials name playbooks');
    let pinned = 0;
    for (const [, route, tier, floor] of routes) {
      const meta = playbookMeta(route);
      if (tier) {
        assert.equal(`${tier}/${floor}`, `T${meta.tier}/${meta.floor}`, `${route} trial tier/floor matches its frontmatter`);
        pinned += 1;
      }
    }
    assert.ok(pinned >= 3, 'trials pin tier and floor for the cross-domain and Tier 3 routes');
  });
});

describe('routing reliability (DEC-043 through DEC-047)', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\s+/g, ' ');
  const router = read('skills/rc-router/SKILL.md');
  const playbook = (name) => read('skills/rc-router/playbooks/' + name + '.md');

  test('delivery closes before publication and the publisher verifies a real pinned range', () => {
    for (const name of ['feature-build', 'bug-root-cause', 'refactor-pinned', 'garden-maintenance']) {
      const flow = playbook('engineering/' + name);
      assert.match(flow, /SHIPPED.*rc-log\.mjs.*rc-state\.mjs close.*ship-and-babysit.*after closeout/, name);
    }
    const publish = playbook('engineering/ship-and-babysit');
    assert.match(publish, /no active task.*--base-sha <approved-base>.*--required-assurance/);
    assert.match(publish, /unchanged work.*never invent a commit or a new receipt.*re-admit the original integrated/);
    assert.match(publish, /any edit invalidates approval.*fresh full-range audit.*fresh approval/);
    assert.match(publish, /explicit human authorization for the exact head, destination and action/);
    assert.match(router, /For publication, stay at review through CI and merge/);
    assert.match(publish, /one publication row.*Never log delivery a second time/);
    assert.match(publish, /--tier` at least the delivery tier.*T3\/A3.*hardened evidence and cross-family audit/);
    assert.match(publish, /Stop before any edit to a Tier 3 delivery.*security-critical.*fresh sign-off/);
    assert.match(publish, /builders.*reviewers.*audit_accepted.*audit_dismissed.*empty when no new audit ran/);
    assert.match(router, /unchanged approved Tier 3 range.*ship-and-babysit.*T3\/A3/);
  });

  test('a review covers all authors and the verified revision, including later fixes', () => {
    assert.match(router, /all committed content.*Exclude every contributor.*Read-only helpers remain eligible/);
    assert.match(router, /diff_scope.*integrated base and HEAD.*post-audit edit requires fresh verification and independent re-audit/);
    assert.match(read('contracts/audit-findings.md'), /every author of committed content.*task base and verified HEAD/);
    assert.match(read('contracts/work-receipt.md'), /Missing or stale evidence leaves both audit counts null/);
    assert.match(read('contracts/review-map.md'), /Audited range.*Verified head/);
  });

  test('the router names every phase a suspended task may return to, and no other', () => {
    assert.match(router, /`BLOCKED` needs `--blocker "<reason>"` and returns only to the phase it left; a task suspended from `AWAITING_REVIEW` may instead return to `EXECUTING`\. A human change request at `AWAITING_REVIEW` returns to `EXECUTING`\./);
    assert.doesNotMatch(router, /returns only to the phase it left\./, 'the rule is never stated without its exception');
    // The Tier 3 step relies on that exception.
    assert.match(router, /From `AWAITING_REVIEW`, or `BLOCKED` from it, first return to `EXECUTING`/);
  });

  test('disclosing a gap does not authorize shipping or raise the computed level', () => {
    assert.match(router, /AWAITING_REVIEW.*not permission to ship.*SHIPPED.*explicit human acceptance.*exact revision.*overridden: true/);
    assert.match(router, /Never raise the recorded level, bypass blockers or waive a mandatory playbook condition/);
    assert.match(read('contracts/review-map.md'), /different head requires a new decision/);
    for (const { domain, name } of PLAYBOOKS.filter((p) => p.tier >= 2 && p.name !== 'ship-and-babysit')) {
      const [flow, gate] = playbook(`${domain}/${name}`).split('## Exit Gate');
      const closing = flow.slice(flow.indexOf('**SHIPPED**'));
      assert.match(closing, /^(?:(?!rc-log\.mjs).)*transition to `SHIPPED`(?:(?!rc-log\.mjs).)*Only once that succeeds.*rc-log\.mjs.*rc-state\.mjs close/, name);
      assert.doesNotMatch(closing, /degraded/, name);
      assert.match(gate, /does not permit shipping.*rc-state\.mjs close --abandon/, name);
      if (['security-critical', 'consensus', 'artifact-build'].includes(name)) {
        assert.match(gate, /no gap can be accepted/i, name);
        assert.doesNotMatch(flow + gate, /accept(?:s|ing|ance)?(?: of)? (?:a|the|any|this)\b[^.]*\bgap|--accept-gap-for/i, name);
      } else {
        assert.match(gate, /explicit acceptance of a permitted gap on the exact revision.*Acceptance never replaces independent review/, name);
      }
    }
  });

  test('follow-ups, prerequisites and reclassification preserve single-writer ownership', () => {
    assert.match(router, /follow-up after closeout.*blocking prerequisite.*BLOCKED.*Never open competing state or implicitly abandon/);
    assert.match(router, /reclassification.*supported escalation.*preserving the original base/);
    assert.match(playbook('research/behavior-to-spec'), /required tool.*BLOCKED.*Never start a second task/);
  });

  test('cross-device recovery establishes the original review range before resuming', () => {
    assert.match(router, /Resume without local state.*original task base.*pause for evidence.*--base-sha <original-base>.*ancestry.*Reverify and audit the whole range/);
  });

  test('direct investigations avoid writes and uninspected commands', () => {
    const intake = router.slice(0, router.indexOf('**Classify and route.'));
    assert.match(intake, /Read-only investigation \(T0\/A0\).*hooks for side effects.*Skip uncertain checks.*No writes, commits, task transitions, receipts, telemetry/);
    assert.match(intake, /durable report, fix or formal audit needs its normal route/);
  });

  test('material assumptions and distinct dispatch failures cover single tasks too', () => {
    const split = router.indexOf('**Several outcomes');
    assert.ok(split > 0);
    assert.match(router.slice(0, split), /including a single outcome.*material assumptions.*unresolved intent/);
    const discovery = router.slice(router.indexOf('**Discover live models.'), router.indexOf('**Print the 3-line'));
    assert.match(discovery, /single or multiple tasks.*outage or rate limit.*secondary.*fallback/);
    assert.match(discovery, /Authentication failure or unsupported options.*Missing tool or permission/);
    assert.match(discovery, /Refusal:.*never retry the refused action/);
  });
});

describe('phase two execution quality and portability', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\s+/g, ' ');
  const skill = (name) => read(`skills/rc-${name}/SKILL.md`);
  const router = skill('router');
  const book = (name) => read(`skills/rc-router/playbooks/${name}.md`);

  test('routing scenarios specify canonical playbooks, floors and stopping conditions', () => {
    const table = fs.readFileSync(path.join(ROOT, 'docs/routing-scenarios.md'), 'utf8');
    const rows = table.split('\n').filter((line) => line.startsWith('| R'));
    const ids = new Set();
    for (const row of rows) {
      const [id, prompt, route, floor, expected] = row.slice(1, -1).split('|').map((cell) => cell.trim());
      assert.match(id, /^R\d{2}$/);
      assert.ok(prompt && expected && !ids.has(id), id);
      ids.add(id);
      const pb = route === 'direct' ? { tier: 0, assurance: 'A0' }
        : PLAYBOOKS.find((p) => p.domain + '/' + p.name === route);
      assert.ok(pb, route);
      assert.equal(floor, `T${pb.tier}/${pb.assurance}`, id);
    }
    for (let i = 1; i <= 16; i++) assert.ok(ids.has('R' + String(i).padStart(2, '0')));
  });

  test('real protected experiments escalate and promotion covers earlier work', () => {
    const spike = 'research/viability-spike';
    const fm = parseYaml(splitFrontmatter(fs.readFileSync(path.join(ROOT, 'skills/rc-router/playbooks', spike + '.md'), 'utf8')).frontmatter);
    assert.ok(fm.required_capabilities.includes('primary_builder'));
    assert.ok(!fm.required_capabilities.includes('security_builder'));
    assert.match(book(spike), /protected path or real Tier 3 effect.*security-critical.*sign-off.*real or simulated/);
    assert.match(book('engineering/security-critical'), /Real protected experiments stay here with sign-off/);
    for (const name of [spike, 'engineering/vibe-iterate', 'engineering/tool-iterate']) {
      assert.match(book(name), /promotion rule.*rebuild cleanly/);
    }
    assert.match(router, /unless its playbook or the promotion rule requires a pinned earlier base/);
    assert.match(router, /all retained changes.*--base-sha.*full range/);
  });

  test('planning, focused delegation, evidence and retry diagnosis', () => {
    assert.match(read('contracts/spec.md'), /Before .*EXECUTING.*owner.*acyclic.*disjoint.*protected/);
    const [template, rules] = read('contracts/review-map.md').split('## Rules');
    assert.match(template, /Goal or criterion.*Command or evidence/);
    assert.doesNotMatch(template, /Map every requested outcome/);
    assert.match(rules, /Verification Matrix.*every requested outcome.*unverified/);
    assert.match(router, /Plan check.*Delegation.*spec excerpts.*excluded paths.*return contract/);
    assert.match(router, /same slice fails twice for the same cause.*different hypothesis.*phase visits, including successes/);
  });

  test('optional handoff and on-demand instructions preserve authority boundaries', () => {
    assert.match(router, /Optional handoff.*Omit secrets.*no approval or assurance.*original base.*verified head.*blockers/);
    assert.match(router, /Read only the selected playbook.*Reload on reroute/);
    assert.match(router, /complete roster preflight before dispatch/);
    assert.match(book('research/consensus'), /three identity-distinct actual models.*four distinct models/);
  });

  test('setup and initialization distinguish observed readiness from optional adoption', () => {
    assert.match(skill('setup'), /workflow readiness.*cross-family.*fourth independent auditor.*unknown.*blocked.*degraded.*valid fallback/);
    assert.match(skill('setup'), /exact next action for each [^.]*unavailable[^.]*unverified[^.]*degraded[^.]*blocked[^.]*unknown/);
    assert.match(skill('init'), /existing repository.*defer CI.*if present.*unrun.*A0/);
  });

  test('diagnosis preserves the baseline and retrospectives avoid unsupported causal claims', () => {
    assert.match(skill('doctor'), /hooks.*unknown effects.*baseline.*stop after step 2.*failure identities.*without a successful receipt/);
    assert.match(skill('retro'), /phase visits.*successful slices.*hypothesis.*missing fields/);
    assert.doesNotMatch(skill('retro'), /mean a rubber stamp|means triage under-classified/);
  });
});

describe('deterministic enforcement guidance', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\s+/g, ' ');
  test('router and publisher require the independent record and separate roster', () => {
    const router = read('skills/rc-router/SKILL.md');
    assert.match(router, /--contributor.*--audit <file>.*--restore-review/);
    assert.match(router, /--ack-assurance-gap.*--accept-gap-for.*--gap-reason.*SHIPPED/);
    assert.doesNotMatch(router, /--ack-assurance-gap` for `SHIPPED/);
    assert.match(read('skills/rc-router/playbooks/engineering/ship-and-babysit.md'), /--audit <file>.*--contributor/);
    assert.match(read('README.md'), /Older installations cannot read version 2/);
  });
  test('a playbook defers receipt admission to the router or shows the complete evidence flags', () => {
    assert.match(read('skills/rc-router/SKILL.md'), /\*\*Receipt admission:\*\*.*\*\*Assurance shipping invariant:\*\*.*\*\*Close out\.\*\*/);
    for (const { domain, name } of PLAYBOOKS.filter((p) => p.tier >= 2)) {
      const text = read(`skills/rc-router/playbooks/${domain}/${name}.md`);
      if (name === 'ship-and-babysit') {
        assert.match(text, /--admit-receipt.*--audit <file>.*--contributor/, name);
        continue;
      }
      const verifying = text.slice(text.indexOf('**VERIFYING**'), text.indexOf('**AUDITING**'));
      const auditing = text.slice(text.indexOf('**AUDITING**'), text.indexOf('**AWAITING_REVIEW**'));
      assert.doesNotMatch(text, /--admit-receipt/, name);
      assert.match(verifying, /router's \*\*Receipt admission\*\* step/, name);
      assert.match(auditing, /integrated receipt[^.]*\*\*Receipt admission\*\*[^.]*JSON summary[^.]*every author in the range/, name);
    }
  });
});
