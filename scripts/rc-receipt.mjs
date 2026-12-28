#!/usr/bin/env node
/**
 * scripts/rc-receipt.mjs — 4-point deterministic Work Receipt admission gate.
 *
 *   node scripts/rc-receipt.mjs --receipt <file|-> [--repo <path>] [--allowed-paths <glob,glob>]
 *     [--contributor <identity> ...] [--audit <file>]
 *
 * 1. Schema completeness   every contracts/work-receipt.md field present and correctly typed
 * 2. Git boundary          `git diff --name-only base..head` equals files_touched, every file is
 *                          inside --allowed-paths, head is on the checked-out branch, tree is clean
 * 3. Command proof         verify_cmd is non-empty and verify_exit_code is 0 (never executed)
 * 4. Assurance tagging     A0-A3 computed from verified receipt + matching audit evidence, never claimed
 *
 * Prints one JSON object. Exits 0 on ADMITTED and 1 on REJECTED (with every failure reason).
 * Zero dependencies: Node.js >= 20 built-ins only.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MODEL_NAME_PATTERNS, parseYaml, globToRegExp, sameModel } from './verify.mjs';

export const RECEIPT_FIELDS = Object.freeze([
  'slice',
  'base_sha',
  'head_sha',
  'files_touched',
  'verify_cmd',
  'verify_exit_code',
  'checks_passed',
  'audit_blockers',
  'audit_majors',
  'assumptions',
  'review_hotspot',
]);
export const AUDIT_FIELDS = Object.freeze([
  'schema_version',
  'base_sha',
  'head_sha',
  'verified_head',
  'contributors',
  'reviewer',
  'fresh_context',
  'verdict',
  'audit_blockers',
  'audit_majors',
  'cross_family',
]);
export const CHECK_CLASSES = Object.freeze(['mechanical', 'behavioral', 'hardened']);
export const AUDIT_VERDICTS = Object.freeze(['APPROVE', 'CHANGES_REQUESTED']);
export const MAX_AUDIT_BYTES = 16 * 1024;
// A very large change with thousands of long paths fits. Parsing is linear, so this only bounds memory and time further (DEC-148).
export const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;

const SHA = /^[0-9a-f]{7,64}$/;
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HOTSPOT = /^(.+):[1-9]\d*$/;
// Control (C0 and C1), invisible formatting, surrogate, private-use and line-separator characters.
const CONTROL = /[\p{C}\p{Zl}\p{Zp}]/u;
const NON_ASCII = /[^\x20-\x7e]/;
const FORBIDDEN_IDENTITY_CHARS = /[,;|&<>?*\\`"'$!^{}]/;

/**
 * Every word list the identity checks use (DEC-133). A word in no list is part of the model's name.
 *   wrappers  providers, regions and harnesses written around a name with only a space, dot or hyphen.
 *             Need not be complete: "provider/model" and "harness:model" show by their separator.
 *   efforts   how hard the model was asked to think. The only list author matching ignores, at the end (DEC-037).
 *   modes     how the same model was run or which stage it was in.
 *   tags      routing, service, release and packaging tags of the same model.
 *   tiers     sizes, tunings and packaging marks. They tell two models of one family apart, so they stay
 *             in the name, but alone they never show that two names are one model.
 *   families  names many providers serve, beside those verify.mjs already recognizes.
 */
export const IDENTITY_WORDS = Object.freeze({
  wrappers: [
    'openai', 'azure', 'anthropic', 'google', 'vertex', 'aws', 'amazon', 'bedrock', 'openrouter',
    'cursor', 'copilot', 'github', 'codex', 'antigravity', 'us', 'eu', 'apac', 'global',
  ],
  efforts: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultrathink'],
  modes: ['preview', 'thinking', 'reasoning', 'experimental', 'exp', 'effort', 'mode'],
  tags: [
    'free', 'nitro', 'extended', 'floor', 'online', 'fast', 'latest', 'stable', 'beta', 'canary', 'nightly', 'dev',
    'default', 'standard', 'flex', 'priority', 'tier', 'awq', 'gptq', 'gguf',
  ],
  tiers: [
    'mini', 'nano', 'micro', 'tiny', 'small', 'large', 'lite', 'light', 'flash', 'turbo', 'pro', 'plus', 'base',
    'code', 'coder', 'coding', 'chat', 'instruct', 'it', 'vision', 'vl', 'model',
    'v', 't', 'b', 'k', 'm', 's', 'p', 'q', 'f', 'fp', 'bf', 'int', 'bit',
  ],
  families: [
    'claude', 'llama', 'qwen', 'deepseek', 'mistral', 'gemma', 'nova', 'kimi', 'glm', 'o',
    'astra', 'sol', 'neon', 'carbon', 'hydrogen', 'argon',
  ],
});
const EFFORT_MARKERS = new Set(IDENTITY_WORDS.efforts);
const PROVIDER_WORDS = new Set(IDENTITY_WORDS.wrappers);
const RUN_WORDS = new Set([...IDENTITY_WORDS.efforts, ...IDENTITY_WORDS.modes, ...IDENTITY_WORDS.tags]);
// Before the version these are sizes ("<Family> Medium 3"); only at the end do they mean effort.
const SIZE_OR_EFFORT = new Set(['medium', 'max', 'ultra']);
const GENERIC_WORDS = new Set([...IDENTITY_WORDS.tiers, ...RUN_WORDS]);
// "cursor@2.1" and "cursorv2.1", where a version hangs on a listed word: put a space between them.
const GLUED_VERSION = new RegExp(`(?<=(?<![a-z0-9])(?:${IDENTITY_WORDS.wrappers.join('|')})\\s*)@(?=v?\\d)|` +
  `(?<=(?<![a-z0-9])(?:${[...PROVIDER_WORDS, ...RUN_WORDS].join('|')}))(?=v\\d)`, 'g');
const SHARED_FAMILIES = new Set(IDENTITY_WORDS.families);
// "Google Flash 4" names no family of its own, so its maker's family stands in for it.
const MAKER_FAMILY = new Map([['google', 'gemini'], ['openai', 'gpt'], ['anthropic', 'claude'], ['codex', 'codex']]);
const AMBIGUOUS_IDENTITIES = new Set([
  'unknown',
  'none',
  'null',
  'na',
  'n/a',
  'tbd',
  'todo',
  'default',
  'self',
  'auto',
  'any',
  'all',
  'anonymous',
  'redacted',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isRepoRelativePath(p) {
  if (typeof p !== 'string' || p === '' || p.startsWith('/') || /[\0\\]/.test(p)) return false;
  return !p.split('/').some((seg) => seg === '' || seg === '.' || seg === '..');
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  // Only a whole ".." component leaves the parent; "..audit.json" is an ordinary name inside it (DEC-135).
  return rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}

function contributorTokens(name) {
  if (typeof name !== 'string') return [];
  const tokens = name.toLowerCase().match(/[a-z]+|\d+/g) ?? [];
  while (tokens.length > 0 && EFFORT_MARKERS.has(tokens.at(-1))) tokens.pop();
  return tokens;
}

// Tokens keep only ASCII letters and digits. A name holding anything else could turn into a different
// name, so it is never compared: it proves no authorship and shows no independence (DEC-134).
function isComparable(name) {
  return typeof name === 'string' && !NON_ASCII.test(name);
}

/** The same model as far as the letters and digits tell, even if "1.21" and "12.1" look alike. */
function possiblySameModel(a, b) {
  const ta = contributorTokens(a);
  const tb = contributorTokens(b);
  if (ta.length === 0 || tb.length === 0) return false;
  if (!ta.some((t) => /[a-z]/.test(t)) || !tb.some((t) => /[a-z]/.test(t))) return false;
  return sameModel(ta.join(' '), tb.join(' '));
}

/** Ordered version components, with a date stamp read alike in its hyphenated and compact forms. */
function versionComponents(name) {
  return contributorTokens(name).join(' ').replace(/\b(20\d\d) (\d\d) (\d\d)\b/g, '$1$2$3').match(/\d+/g) ?? [];
}

/**
 * True when two contributor/reviewer identities denote the same model after normalizing
 * recognized trailing whole-word effort markers (DEC-037, DEC-053) and applying sameModel.
 * This is positive proof, so the explicit version components must be equal as well (DEC-134).
 */
export function sameContributor(a, b) {
  if (!isComparable(a) || !isComparable(b) || !possiblySameModel(a, b)) return false;
  return versionComponents(a).join('.') === versionComponents(b).join('.');
}

const isWord = (t) => /[a-z]/.test(t);
const wordsAndVersion = (tokens) => ({
  words: tokens.filter((t) => isWord(t) && t !== 'v'),
  version: tokens.filter((t) => !isWord(t)).map((t) => t.replace(/^0+(?=\d)/, '')),
});
/** True when the tokens could name a versioned model: a word and a number. */
const isComplete = (tokens) => tokens.some((t) => isWord(t) && t !== 'v') && tokens.some((t) => !isWord(t));
const isDistinctive = (t) => isWord(t) && !GENERIC_WORDS.has(t) && !PROVIDER_WORDS.has(t);
/** True for a word that names a model by itself, such as a family or codename, whoever serves it. */
const namesModel = (word) => SHARED_FAMILIES.has(word) || MODEL_NAME_PATTERNS.some(({ re }) => re.test(`${word} 1`));

/** Step 1, on text: notes, harness phrases, regions, snapshots, context sizes and quantization marks off. */
function withoutWrappers(name) {
  let label = String(name).toLowerCase();
  for (let before = null; before !== label;) {
    before = label;
    label = label.replace(/\([^()]*\)|\[[^[\]]*\]/g, ' ');
  }
  return label
    // Two-word harnesses are handled like the listed ones, wherever they stand.
    .replace(/(?<![a-z0-9])(?:t3|claude)[\s_-]*code(?![a-uw-z]|v(?!\d))/g, ' cursor ')
    .replace(/\s(?:via|in|on|using)\s.*$/, ' ')
    // "@" that is left introduces a snapshot or a host. A number behind the host is the host's own, once
    // the model has a number.
    .replace(GLUED_VERSION, ' ')
    .replace(/(?<=\d.*)@[^\s/:]*\s+v?\s*\d+(?:[._-]\d+)*(?![a-z0-9])|@[^\s/:]*/g, ' ')
    .replace(/(?<![a-z0-9])(?:(?:[a-z]{2}|europe|asia|australia)(?:-gov)?-(?:north|south|east|west|central)+-?\d|20\d\d-?\d\d-?\d\d|\d+[km]|\d+[\s_-]?bit|i?q\d(?:_[a-z0-9]+)*|(?:fp|bf|f|int)\d+)(?![a-z0-9])/g, ' ');
}

/**
 * Step 2, on tokens: effort, mode and tag words off the end, in any order and number, with a deployment
 * revision ("v1") or a release number after such a word ("preview-05-06"). A name is never emptied.
 */
function withoutTail(tokens) {
  const rest = [...tokens];
  for (let length = -1; length !== rest.length;) {
    length = rest.length;
    if (RUN_WORDS.has(rest.at(-1)) && rest.slice(0, -1).some(isWord)) rest.pop();
    const mark = rest.findLastIndex(isWord);
    if (mark < rest.length - 1 && (rest[mark] === 'v' || RUN_WORDS.has(rest[mark])) &&
        isComplete(rest.slice(0, mark))) rest.length = mark;
  }
  return rest;
}

/** Step 3, on tokens: providers and harnesses off both ends, then the same run words from inside the name. */
function modelCore(tokens) {
  let rest = withoutTail(tokens);
  let maker = null;
  // "<harness> 2 <family> 5": a number before the family belongs to whatever wraps the name.
  const family = rest.findIndex((t) => isWord(t) && namesModel(t));
  if (rest.slice(0, Math.max(family, 0)).some((t) => !isWord(t)) && isComplete(rest.slice(family))) rest = rest.slice(family);
  while (PROVIDER_WORDS.has(rest[0]) && rest.slice(1).some(isWord)) {
    maker = rest.shift();
    const next = rest.findIndex(isWord);
    if (next > 0 && isComplete(rest.slice(next))) rest.splice(0, next);
  }
  for (;;) {
    const last = rest.findLastIndex(isWord);
    const before = rest.slice(0, Math.max(last, 0));
    // "<name> 5 <harness> 2": a number after a complete name and a wrapper belongs to the wrapper.
    if (!PROVIDER_WORDS.has(rest[last]) || !(last === rest.length - 1 ? before.some(isWord) : isComplete(before))) break;
    // "GPT 5 Codex" is a model of its own; after another family, or with its own number, codex is a harness.
    if (rest.at(-1) === 'codex' && !before.some((t) => t !== 'gpt' && isWord(t) && namesModel(t))) break;
    rest = withoutTail(before);
  }
  const kept = rest.filter((t) => !RUN_WORDS.has(t) || SIZE_OR_EFFORT.has(t));
  const { words, version } = wordsAndVersion(kept.some((t) => isWord(t) && t !== 'v') ? kept : rest);
  if (MAKER_FAMILY.has(maker) && words.every((t) => GENERIC_WORDS.has(t))) words.unshift(MAKER_FAMILY.get(maker));
  return { words, version };
}

/**
 * The model names a label may hold, each through the three steps. "/" is a path: the name is its last
 * segment that could be one, or the last that holds a known family. Within a segment ":" has no fixed
 * order ("harness:model", "model:tag"), so each part that could name a model is a reading.
 */
function readings(name) {
  const known = (tokens) => tokens.some((t) => isWord(t) && namesModel(t));
  const modelParts = (label) => {
    const segments = label.split('/')
      .map((segment) => segment.split(':').map((part) => String(part).match(/[a-z]+|\d+/g) ?? []).filter(isComplete))
      .filter((parts) => parts.length > 0);
    const named = segments.filter((parts) => parts.some((tokens) => tokens.some(isDistinctive)));
    const pool = named.length > 0 ? named : segments;
    const chosen = new Set([pool.at(-1), pool.findLast((parts) => parts.some(known))].filter(Boolean));
    return [...chosen].flatMap((parts) => (parts.some(known) ? parts.filter((tokens, i) => known(tokens) || i === parts.length - 1) : parts));
  };
  const whole = String(name).toLowerCase();
  const parts = [modelParts(withoutWrappers(whole)), modelParts(whole), [contributorTokens(whole)]].find((p) => p.length > 0);
  const distinctive = parts.filter((tokens) => tokens.some(isDistinctive));
  return (distinctive.length > 0 ? distinctive : parts).map(modelCore);
}

// A partial label can disqualify a reviewer, but must never prove roster equality.
// Compare complete word tokens (allowing a provider prefix or a variant suffix)
// and ordered version components, independent of version placement. A provider or
// harness label shows no independence: compare the names without it, in any word order (DEC-133).
export function contributorConflict(a, b) {
  if (!isComparable(a) || !isComparable(b) || possiblySameModel(a, b)) return true;
  const split = (name) => {
    const tokens = withoutTail(contributorTokens(name));
    return { ...wordsAndVersion(tokens), words: tokens.filter(isWord) };
  };
  const left = split(a);
  const right = split(b);
  const prefix = (x, y) => x.length > 0 && x.every((t, i) => t === y[i]);
  const contains = (x, y) => y.some((_, i) => prefix(x, y.slice(i)));
  // "62" may be a compact "6.2"; only the reviewer check treats that doubt as a match.
  const sameVersion = (x, y) => prefix(x, y) || prefix(y, x) || (x.length > 0 && x.join('') === y.join(''));
  const fullVersion = sameVersion(left.version, right.version);
  if (fullVersion && (contains(left.words, right.words) || contains(right.words, left.words))) return true;

  const within = (x, y) => x.length > 0 && x.every((t) => y.includes(t));
  // An unlisted provider still leaves the same ending, such as "<provider> <family> <name>".
  const sameEnding = (x, y) => {
    let shared = 0;
    while (shared < Math.min(x.length, y.length) && x.at(-1 - shared) === y.at(-1 - shared)) shared += 1;
    const ending = shared > 0 ? x.slice(-shared) : [];
    return ending.some(namesModel) ||
      (ending.filter((t) => t.length > 1).length >= 2 && ending.some((t) => !GENERIC_WORDS.has(t)));
  };
  const others = readings(b);
  return readings(a).some((x) => others.some((y) => (fullVersion || sameVersion(x.version, y.version)) &&
    (within(x.words, right.words) || within(y.words, left.words) ||
      within(x.words, y.words) || within(y.words, x.words) || sameEnding(x.words, y.words))));
}

function validateModelIdentity(raw, label = 'contributor') {
  if (typeof raw !== 'string') throw new Error(`${label} identity must be a string`);
  if (CONTROL.test(raw)) throw new Error(`${label} identity must not contain control or invisible formatting characters`);
  if (NON_ASCII.test(raw)) {
    throw new Error(`${label} identity contains a character outside printable ASCII and cannot be verified`);
  }
  const value = raw.trim();
  if (value === '') throw new Error(`${label} identity must not be empty`);
  if (value.length > 160) throw new Error(`${label} identity is too long (max 160 characters)`);
  if (value.startsWith('-') || FORBIDDEN_IDENTITY_CHARS.test(value) || /\s\/\s/.test(value) || /^\/|\/$|\/\/|\.\./.test(value)) {
    throw new Error(`${label} identity "${value}" is malformed or ambiguous`);
  }
  const tokens = contributorTokens(value);
  if (!tokens.some(t => /^\d/.test(t)) || !tokens.some((t) => /[a-z]/.test(t))) {
    throw new Error(`${label} identity "${value}" is malformed or ambiguous`);
  }
  const lowered = value.toLowerCase();
  if (AMBIGUOUS_IDENTITIES.has(lowered) || AMBIGUOUS_IDENTITIES.has(tokens.join(' '))) {
    throw new Error(`${label} identity "${value}" is ambiguous`);
  }
  return value;
}

// A 0x number, a UUID in any spelling, a bounded hexadecimal ID such as a hash or a shortened UUID, and a long mixed ID.
const OPAQUE_ID = new RegExp([
  '(?<!\\d)0x[0-9a-f]',
  '[0-9a-f]{8}(?:[\\s._:-]?[0-9a-f]{4}){3}[\\s._:-]?[0-9a-f]{12,}',
  '(?<![0-9a-z])(?=[a-f]*\\d)(?=\\d*[a-f])[0-9a-f]{8,}(?:[-_:][0-9a-f]{4,})*(?![0-9a-z])',
  '(?<![0-9a-z])(?=\\d+[a-z])[0-9a-z]{20,}(?![0-9a-z])',
].join('|'), 'i');
const PLACEHOLDER_WORDS = new Set([...AMBIGUOUS_IDENTITIES, 'nil', 'tba', 'unk']);
const PLACEHOLDER_STEM = /^(?:unknown|undefined|unspecified|unidentified|undisclosed|unnamed|anonymous|redacted|placeholder)/;
const ROLE_WORDS = new Set([
  'model', 'llm', 'ai', 'bot', 'agent', 'assistant', 'reviewer', 'auditor', 'author', 'contributor', 'builder', 'writer', 'user',
  'name', 'identity', 'id', 'session', 'provider', 'vendor', 'harness', 'family', 'version', 'ver', 'effort',
]);

/**
 * Why a well-formed label is no evidence of a model, or null (DEC-142). An identifier is refused even
 * beside a name: its digits read as a version, and records must not store connection IDs. A version needs
 * a name beside it: a word that is neither a placeholder nor in the lists of provider, effort, mode, tier
 * and tag words. A role word such as "reviewer" is no name beside a placeholder, but is accepted alone.
 * Applied at admission only, so task state written before this rule stays readable.
 */
function modelNameError(value, label) {
  if (OPAQUE_ID.test(value)) {
    return `${label} identity contains an opaque identifier; name the model and its version only`;
  }
  const { words } = wordsAndVersion(contributorTokens(value.replace(/(?<![a-z])n[\s./_-]?a(?![a-z])/gi, ' na ')));
  const isPlaceholder = (w) => PLACEHOLDER_WORDS.has(w) || PLACEHOLDER_STEM.test(w);
  const isName = (w) => MAKER_FAMILY.get(w) === w || !(isPlaceholder(w) || PROVIDER_WORDS.has(w) || GENERIC_WORDS.has(w));
  if (!words.some(isPlaceholder)) {
    return words.some(isName) ? null : `${label} identity "${value}" names no model; give the model name and its version`;
  }
  if (words.some((w) => isName(w) && !ROLE_WORDS.has(w))) return null;
  return `${label} identity "${value}" is a numbered placeholder, not a versioned model name`;
}

/**
 * Judge one model name by the rules the gate applies to a contributor or reviewer. Returns null for a name
 * the gate accepts, else the reason, which starts with "<label> identity". Pure: it reads no file, runs no
 * git and never throws. A reason may quote the name, but never one that holds an opaque identifier: that is
 * looked for first, because the other reasons quote what they refuse (DEC-142, DEC-251).
 */
export function modelIdentityError(raw, label = 'model') {
  if (typeof raw === 'string' && OPAQUE_ID.test(raw)) return modelNameError(raw, label);
  try {
    return modelNameError(validateModelIdentity(raw, label), label);
  } catch (err) {
    return err.message;
  }
}

/**
 * Validate a list of contributor model identities. Allows an empty list (for unaudited runs);
 * throws on non-arrays, malformed/ambiguous identities, or duplicates under sameContributor.
 */
export function validateContributors(list) {
  if (!Array.isArray(list)) throw new Error('contributors must be a list of model identities');
  const validated = [];
  for (const raw of list) {
    const id = validateModelIdentity(raw, 'contributor');
    const duplicate = validated.find((seen) => sameContributor(seen, id));
    if (duplicate !== undefined) {
      throw new Error(`duplicate contributor identity "${id}" matches "${duplicate}"`);
    }
    validated.push(id);
  }
  return validated;
}

// Keys that carry evidence. `slice` and `assumptions` are ordinary words in unrelated code blocks.
const EVIDENCE_FIELDS = RECEIPT_FIELDS.filter((f) => f !== 'slice' && f !== 'assumptions');

/** The given receipt fields that a block of YAML or JSON text names as keys. */
function namedFields(text, fields) {
  const plain = text.replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return fields.filter((f) => new RegExp(`(?:^|[{,])[ \\t>-]*["']?${f}["']?\\s*:`, 'm').test(plain));
}

/**
 * True when Markdown text holds a receipt: any fenced block (whatever its label, fence length or
 * nesting, closed or not) that names an evidence field, or a complete mapping outside a fence.
 */
function holdsReceipt(text) {
  const fenced = [];
  const loose = [];
  let open = null;
  for (const line of text.split(/\r\n|\r|\n/)) {
    // The rest of the line is sliced off: matching it too would rescan a long run of marks from every length.
    const fence = /^(?:[ \t>*+-]|\d+[.)])*(`{3,}|~{3,})/.exec(line);
    const info = fence ? line.slice(fence[0].length) : '';
    const mark = fence && !(fence[1][0] === '`' && info.includes('`')) ? fence[1] : null;
    if (mark && open === null) open = mark;
    else if (mark && mark.startsWith(open) && info.trim() === '' && !/[\u2028\u2029]/.test(info)) open = null;
    else (open === null ? loose : fenced).push(line);
  }
  return namedFields(fenced.join('\n'), EVIDENCE_FIELDS).length > 0 ||
    namedFields(loose.join('\n'), RECEIPT_FIELDS).length === RECEIPT_FIELDS.length;
}

/**
 * The first block between a receipt fence and the next bare fence line, or null. Two forward scans: when no
 * line closes the first opener, none closes a later one, so no opener is tried twice (DEC-148).
 */
function firstFence(text) {
  const open = /^(?:```|~~~)[ \t]*(?:(ya?ml|json|receipt)[ \t]*)?\n/m.exec(text);
  if (!open) return null;
  const closer = /\n(?:```|~~~)[ \t]*$/gm;
  closer.lastIndex = open.index + open[0].length;
  const close = closer.exec(text);
  if (!close) return null;
  return {
    label: open[1],
    before: text.slice(0, open.index),
    body: text.slice(open.index + open[0].length, close.index),
    rest: `${text.slice(0, open.index)}\n${text.slice(closer.lastIndex)}`,
  };
}

/**
 * Whether text that begins with a brace, but is not JSON, is prose around the fence. Any receipt field before
 * the fence or evidence after it may come from a broken raw JSON receipt, so then it is not (DEC-146).
 */
function followsProse(fence) {
  return namedFields(fence.body, RECEIPT_FIELDS).length > 0 &&
    namedFields(fence.before, RECEIPT_FIELDS).length === 0 && namedFields(fence.rest, EVIDENCE_FIELDS).length === 0;
}

function isJson(source) {
  try {
    JSON.parse(source);
    return true;
  } catch {
    return false;
  }
}

/** The YAML parser rescans a long bare number from every digit; no valid field starts with one. */
function assertShortBareNumbers(source) {
  for (const line of source.split('\n')) {
    // Quoted text, a key included, becomes empty quotes; a quote that never closes runs to the end of the line.
    const bare = line.replace(/"[^"\\]*(?:\\[^][^"\\]*)*(?:"|\\?$)/g, '""').split(/(?:^|\s)#/, 1)[0];
    if (/(?:^|\s)[-+]?\d{100}/.test(bare)) {
      throw new Error('a bare value starts with 100 or more digits; double-quote it');
    }
  }
}

/**
 * Parse a receipt: a JSON object, a bare strict-YAML mapping, or Markdown with one fenced receipt.
 * Pass the bytes as read: a decoded string can no longer show that an invalid byte was replaced (DEC-147).
 */
export function parseReceipt(input) {
  let text = input;
  if ((typeof input === 'string' ? Buffer.byteLength(input) : input?.length) > MAX_RECEIPT_BYTES) {
    throw new Error(`receipt exceeds maximum size of ${MAX_RECEIPT_BYTES} bytes`);
  }
  if (input instanceof Uint8Array) {
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input);
    } catch {
      throw new Error('receipt is not valid UTF-8');
    }
  }
  if (typeof text !== 'string' || text.trim() === '') throw new Error('receipt is empty');
  let source = text.trim();
  let asJson = source.startsWith('{');
  const fence = asJson && isJson(source) ? null : firstFence(text);
  if (fence && (!asJson || followsProse(fence))) {
    source = fence.body;
    if (namedFields(source, RECEIPT_FIELDS).length > 0 && holdsReceipt(fence.rest)) {
      throw new Error('the document contains more than one receipt; return exactly one fenced receipt');
    }
    asJson = fence.label === 'json' || source.trim().startsWith('{');
  } else if (!asJson) {
    source = text;
  }
  let receipt;
  try {
    if (!asJson) assertShortBareNumbers(source);
    receipt = asJson ? JSON.parse(source) : parseYaml(source);
  } catch (err) {
    throw new Error(`receipt is not valid ${asJson ? 'JSON' : 'strict YAML'}: ${err.message}`);
  }
  // JSON.parse keeps the last of two conflicting values; the YAML parser already refuses them.
  if (asJson) {
    assertNoDuplicateJsonKeys(source, 'receipt');
    assertExactJsonIntegers(source, 'receipt');
  }
  if (!isPlainObject(receipt)) throw new Error('receipt must be a mapping of fields');
  // Parsing drops the quotes, and without them the characters decide: "1234567" is a number, "12e4567"
  // an error and "abcdefa" text. A bare number still reaches schemaErrors, which refuses it alike (DEC-144).
  for (const f of asJson ? [] : ['base_sha', 'head_sha']) {
    if (typeof receipt[f] === 'string' && !new RegExp(`^(?:${f}|"${f}"): +"`, 'm').test(source)) {
      throw new Error(`${f} must be a double-quoted commit SHA (7-64 lowercase hex characters)`);
    }
  }
  return receipt;
}

/** Point 1: every required field present and correctly typed. Returns failure reasons. */
export function schemaErrors(r) {
  const e = [];
  const has = (f) => Object.hasOwn(r, f);
  for (const f of RECEIPT_FIELDS) if (!has(f)) e.push(`missing field "${f}"`);
  for (const f of Object.keys(r)) if (!RECEIPT_FIELDS.includes(f)) e.push(`unknown field "${f}"`);

  if (has('slice') && !(typeof r.slice === 'string' && r.slice.trim() !== '' && !/[\r\n]/.test(r.slice))) {
    e.push('slice must be a non-empty one-line string');
  }
  for (const f of ['base_sha', 'head_sha']) {
    if (has(f) && !(typeof r[f] === 'string' && SHA.test(r[f]))) {
      e.push(`${f} must be a double-quoted commit SHA (7-64 lowercase hex characters)`);
    }
  }
  let files = null;
  if (has('files_touched')) {
    if (!Array.isArray(r.files_touched) || r.files_touched.length === 0) {
      e.push('files_touched must be a non-empty list of repo-relative paths');
    } else if (!r.files_touched.every(isRepoRelativePath)) {
      e.push('files_touched entries must be repo-relative paths without "." or ".." segments');
    } else if (new Set(r.files_touched).size !== r.files_touched.length) {
      e.push('files_touched lists a path more than once');
    } else {
      files = r.files_touched;
    }
  }
  if (has('verify_cmd') && typeof r.verify_cmd !== 'string') e.push('verify_cmd must be a string');
  if (has('verify_exit_code') && !Number.isSafeInteger(r.verify_exit_code)) e.push('verify_exit_code must be an integer');
  if (has('checks_passed')) {
    const c = r.checks_passed;
    if (!Array.isArray(c) || !c.every((x) => CHECK_CLASSES.includes(x)) || new Set(c).size !== c.length) {
      e.push(`checks_passed must be a list drawn from ${CHECK_CLASSES.join(', ')} without repeats`);
    }
  }
  const isCount = (v) => v === null || (Number.isSafeInteger(v) && v >= 0);
  for (const f of ['audit_blockers', 'audit_majors']) {
    if (has(f) && !isCount(r[f])) e.push(`${f} must be an integer >= 0, or null when no independent audit has run`);
  }
  if (has('audit_blockers') && has('audit_majors') && isCount(r.audit_blockers) && isCount(r.audit_majors)) {
    if ((r.audit_blockers === null) !== (r.audit_majors === null)) {
      e.push('audit_blockers and audit_majors must both be null (no audit yet) or both be counts');
    }
  }
  if (has('assumptions') && !(Array.isArray(r.assumptions) && r.assumptions.every((x) => typeof x === 'string'))) {
    e.push('assumptions must be a list of strings (use [] for none)');
  }
  if (has('review_hotspot')) {
    const h = r.review_hotspot;
    if (!Array.isArray(h) || h.length < 1 || h.length > 2 || !h.every((x) => typeof x === 'string' && HOTSPOT.test(x))) {
      e.push('review_hotspot must list 1 or 2 "file:line" anchors');
    } else if (files) {
      for (const anchor of h) {
        const file = HOTSPOT.exec(anchor)[1];
        if (!files.includes(file)) e.push(`review_hotspot "${anchor}" does not point into files_touched`);
      }
    }
  }
  return e;
}

/** Variables that point git at another repository, index or history; a hook or wrapper may have set them. */
const GIT_LOCATION_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_IMPLICIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_REPLACE_REF_BASE'];

/**
 * Every git call of the gate. `repo` alone selects the repository, which uses its own index: `-C` does
 * not override inherited location variables, so they are dropped (DEC-151). Replace refs and the graft
 * file are local overlays that push, fetch and clone do not deliver, so both are ignored: the receipt is
 * checked against the real commits (DEC-130). A file-system monitor is a program that the repository names
 * and that decides which files git looks at, so none is asked (DEC-150). Output that is not valid UTF-8 fails the call: a replaced
 * byte would turn one path into another (DEC-138).
 */
function git(repo, args, { input, index, raw = false } = {}) {
  const env = { ...process.env, GIT_GRAFT_FILE: '' };
  for (const name of GIT_LOCATION_ENV) delete env[name];
  if (index !== undefined) env.GIT_INDEX_FILE = index;
  const res = spawnSync('git', ['--no-replace-objects', '-c', 'core.fsmonitor=false', '-C', repo, ...args], {
    maxBuffer: 1024 * 1024 * 1024,
    input,
    env,
  });
  const stderr = res.error ? res.error.message : String(res.stderr ?? '').trim();
  if (res.error || res.status !== 0) return { ok: false, stdout: '', stderr };
  if (raw) return { ok: true, stdout: res.stdout.toString('latin1'), stderr };
  try {
    return { ok: true, stdout: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(res.stdout), stderr };
  } catch {
    return { ok: false, inexact: true, stdout: '', stderr: 'git reported a name that is not valid UTF-8, which a receipt cannot state exactly' };
  }
}

function resolveRepoRoots(repoArg) {
  const roots = new Set();
  if (typeof repoArg === 'string' && repoArg !== '') {
    const abs = path.resolve(repoArg);
    roots.add(abs);
    try {
      roots.add(fs.realpathSync(abs));
    } catch {
      // Directory may not exist; lexical check still applies.
    }
    const top = git(repoArg, ['rev-parse', '--show-toplevel']);
    if (top.ok) {
      const topDir = top.stdout.replace(/\r?\n$/, '');
      roots.add(path.resolve(topDir));
      try {
        roots.add(fs.realpathSync(topDir));
      } catch {
        // Ignore if unreadable.
      }
      for (const flag of ['--git-dir', '--git-common-dir']) {
        const res = git(topDir, ['rev-parse', flag]);
        if (res.ok) {
          const dir = path.resolve(topDir, res.stdout.replace(/\r?\n$/, ''));
          roots.add(dir);
          try {
            roots.add(fs.realpathSync(dir));
          } catch {
            // Ignore if unreadable.
          }
        }
      }
    }
  }
  return [...roots];
}

/** Detect duplicate object keys in syntactically valid JSON text. */
function assertNoDuplicateJsonKeys(text, label) {
  const stack = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue;
    if (ch === '{') {
      stack.push({ kind: 'object', keys: new Set(), expectKey: true });
    } else if (ch === '}') {
      stack.pop();
    } else if (ch === '[') {
      stack.push({ kind: 'array' });
    } else if (ch === ']') {
      stack.pop();
    } else if (ch === ':') {
      const top = stack.at(-1);
      if (top?.kind === 'object') top.expectKey = false;
    } else if (ch === ',') {
      const top = stack.at(-1);
      if (top?.kind === 'object') top.expectKey = true;
    } else if (ch === '"') {
      const start = i;
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') i += 2;
        else if (text[i] === '"') break;
        else i += 1;
      }
      const top = stack.at(-1);
      if (top?.kind === 'object' && top.expectKey) {
        const key = JSON.parse(text.slice(start, i + 1));
        if (top.keys.has(key)) throw new Error(`${label} JSON contains duplicate key "${key}"`);
        top.keys.add(key);
      }
    }
  }
}

/** True when a JSON number token is written as a mathematical integer, in any spelling ("1e2", "2.0"). */
function isIntegerToken(token) {
  const [, whole, fraction = '', exponent = '0'] = /^-?(\d+)(?:\.(\d+))?(?:[eE]([-+]?\d+))?$/.exec(token);
  const digits = whole + fraction;
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') end -= 1;
  return end === 0 || Number(exponent) - fraction.length + (digits.length - end) >= 0;
}

/**
 * JSON.parse rounds: "1e-400" becomes 0, a passing exit code or no open findings (DEC-143). Refuse any
 * number in syntactically valid JSON text that is an integer only after rounding.
 */
function assertExactJsonIntegers(text, label) {
  // Strings are matched whole, so digits inside them are never read as numbers.
  for (const [, string, value, item] of text.matchAll(/("[^"\\]*(?:\\.[^"\\]*)*")(?:\s*:\s*(-?\d[-+.\deE]*))?|(-?\d[-+.\deE]*)/g)) {
    const token = value ?? item;
    if (token === undefined || !Number.isInteger(Number(token)) || isIntegerToken(token)) continue;
    throw new Error(`${label} JSON value${value === undefined ? '' : ` of "${JSON.parse(string)}"`} is not an exact integer`);
  }
}

// Expand at most one trusted system alias. The caller still walks the entire destination.
export function expandSystemAlias(resolved, root, entry, target) {
  const dir = resolved.split('/')[1];
  if (!['var', 'tmp', 'home'].includes(dir) || !resolved.startsWith('/' + dir + '/') ||
      !entry.isSymbolicLink() || entry.uid !== 0 || root.uid !== 0 || (root.mode & 0o022)) {
    return resolved;
  }
  return path.posix.resolve('/', target, resolved.slice(dir.length + 2));
}

/**
 * Follow the supplied audit path one component at a time, as opening it would. Collapsing "link/.."
 * first could select a different record, so every link is refused before a later ".." is read (DEC-136).
 */
function walkAuditPath(auditPath) {
  const lstat = (p) => {
    try {
      return fs.lstatSync(p);
    } catch (err) {
      throw new Error(`cannot access audit file: ${err.message}`);
    }
  };
  const supplied = path.isAbsolute(auditPath) ? auditPath : `${process.cwd()}${path.sep}${auditPath}`;
  const { root: fsRoot } = path.parse(supplied);
  let parts = supplied.slice(fsRoot.length).split(path.sep);
  let cursor = fsRoot;
  let stat = lstat(cursor);
  let aliasFollowed = false;
  while (parts.length > 0) {
    if (!stat.isDirectory()) throw new Error(`cannot access audit file: "${cursor}" is not a directory`);
    const part = parts.shift();
    if (part === '' || part === '.') continue;
    cursor = part === '..' ? path.dirname(cursor) : path.join(cursor, part);
    stat = lstat(cursor);
    if (!stat.isSymbolicLink()) continue;
    // Some systems expose /var, /tmp or /home via a root-owned directory link.
    // Follow just that one hop, then check every component of its destination.
    const alias = `${cursor}/`;
    const target = fs.readlinkSync(cursor);
    if (aliasFollowed || parts.length === 0 || path.dirname(cursor) !== fsRoot ||
        expandSystemAlias(alias, lstat(fsRoot), stat, target) === alias) {
      throw new Error(`refusing symlinked ${parts.length === 0 ? 'audit file' : `audit ancestor "${cursor}"`}`);
    }
    aliasFollowed = true;
    parts = [...target.split('/'), ...parts];
    cursor = fsRoot;
    stat = lstat(cursor);
  }
  return { file: cursor, stat };
}

/**
 * Read a separate bounded regular JSON audit file outside the target repository.
 * Rejects stdin ("-"), symlinks (including any ancestor directory), non-regular files,
 * paths inside the repository or its git admin dirs, oversized files, invalid UTF-8,
 * non-JSON content, and duplicate JSON keys. Returns the record and a seal over the file's identity,
 * size, times and text, so that a second call shows whether anything about it changed (DEC-140).
 */
function readAuditFile(auditPath, repoRoots) {
  if (typeof auditPath !== 'string' || auditPath.trim() === '' || auditPath.includes('\0')) {
    throw new Error('audit file path must be a non-empty path');
  }
  if (auditPath === '-') {
    throw new Error('audit file must be a separate regular file, not stdin ("-")');
  }
  const { file: resolved, stat: targetStat } = walkAuditPath(auditPath);
  for (const root of repoRoots) {
    if (isInside(resolved, root)) {
      throw new Error('audit file must live outside the target repository');
    }
  }
  if (!targetStat.isFile()) {
    throw new Error('audit file must be a regular file');
  }

  // Open once without following symlinks or blocking on special files.
  const openFlags =
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
  let fd;
  try {
    fd = fs.openSync(resolved, openFlags);
  } catch (err) {
    throw new Error(`cannot open audit file: ${err.message}`);
  }

  let buf;
  let stamp;
  const readStamp = () => {
    const s = fs.fstatSync(fd, { bigint: true });
    return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');
  };
  try {
    stamp = readStamp();
    const fst = fs.fstatSync(fd);
    if (!fst.isFile()) throw new Error('audit file must be a regular file');
    if (fst.dev !== targetStat.dev || fst.ino !== targetStat.ino) {
      throw new Error('audit file changed while opening');
    }
    if (fst.size > MAX_AUDIT_BYTES) {
      throw new Error(`audit file exceeds maximum size of ${MAX_AUDIT_BYTES} bytes`);
    }
    const chunks = [];
    let total = 0;
    const chunk = Buffer.alloc(Math.min(4096, MAX_AUDIT_BYTES + 1));
    for (;;) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (n === 0) break;
      total += n;
      if (total > MAX_AUDIT_BYTES) {
        throw new Error(`audit file exceeds maximum size of ${MAX_AUDIT_BYTES} bytes`);
      }
      chunks.push(Buffer.from(chunk.subarray(0, n)));
    }
    // Two halves of different records can look like a third one that nobody wrote.
    if (readStamp() !== stamp) throw new Error('audit file changed while it was being read');
    buf = Buffer.concat(chunks, total);
  } finally {
    fs.closeSync(fd);
  }

  let realAudit;
  try {
    realAudit = fs.realpathSync(resolved);
  } catch (err) {
    throw new Error(`cannot resolve audit file: ${err.message}`);
  }
  if (realAudit !== resolved) {
    throw new Error('refusing symlinked audit path');
  }
  for (const root of repoRoots) {
    if (isInside(realAudit, root)) {
      throw new Error('audit file must live outside the target repository');
    }
  }

  if (buf.length === 0) throw new Error('audit file is empty');
  if (buf.includes(0)) throw new Error('audit file must be valid UTF-8 JSON without NUL bytes');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    throw new Error('audit file is not valid UTF-8');
  }
  if (text.trim() === '') throw new Error('audit file is empty');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`audit file is not valid JSON: ${err.message}`);
  }
  assertNoDuplicateJsonKeys(text, 'audit');
  assertExactJsonIntegers(text, 'audit');
  return { record: parsed, seal: `${stamp}\n${text}` };
}

/** Validate the 11-field machine-readable audit summary per contracts/audit-findings.md. */
export function validateAuditObject(raw) {
  const errors = [];
  if (!isPlainObject(raw)) {
    return { errors: ['audit record must be a JSON object'], summary: null };
  }
  const has = (f) => Object.hasOwn(raw, f);
  for (const f of AUDIT_FIELDS) if (!has(f)) errors.push(`missing field "${f}"`);
  for (const f of Object.keys(raw)) if (!AUDIT_FIELDS.includes(f)) errors.push(`unknown field "${f}"`);

  if (has('schema_version') && raw.schema_version !== 1) {
    errors.push('schema_version must be 1');
  }
  const validSha = (v) => typeof v === 'string' && FULL_SHA.test(v);
  for (const f of ['base_sha', 'head_sha', 'verified_head']) {
    if (has(f) && !validSha(raw[f])) {
      errors.push(`${f} must be a full lowercase commit SHA (40 or 64 hex characters)`);
    }
  }
  if (validSha(raw.base_sha) && validSha(raw.head_sha) && raw.base_sha === raw.head_sha) {
    errors.push('base_sha and head_sha must not be the same commit');
  }
  if (validSha(raw.head_sha) && validSha(raw.verified_head) && raw.verified_head !== raw.head_sha) {
    errors.push(`verified_head ${raw.verified_head} does not match head_sha ${raw.head_sha}`);
  }

  let auditContributors = null;
  if (has('contributors')) {
    if (!Array.isArray(raw.contributors) || raw.contributors.length === 0) {
      errors.push('contributors must be a non-empty list of model identities');
    } else {
      try {
        auditContributors = validateContributors(raw.contributors);
      } catch (err) {
        errors.push(`audit ${err.message}`);
      }
    }
  }

  let reviewer = null;
  if (has('reviewer')) {
    try {
      reviewer = validateModelIdentity(raw.reviewer, 'reviewer');
    } catch (err) {
      errors.push(err.message);
    }
  }

  if (reviewer !== null && auditContributors !== null) {
    for (const c of auditContributors) {
      if (contributorConflict(c, reviewer)) {
        errors.push(`reviewer "${reviewer}" overlaps contributor "${c}" (reviewer != builder)`);
      }
    }
  }

  if (has('fresh_context') && raw.fresh_context !== true) {
    errors.push('fresh_context must be true');
  }
  if (has('verdict') && !AUDIT_VERDICTS.includes(raw.verdict)) {
    errors.push(`verdict must be ${AUDIT_VERDICTS.map((v) => `"${v}"`).join(' or ')}`);
  }

  const isInt = (v) => Number.isSafeInteger(v) && v >= 0;
  for (const f of ['audit_blockers', 'audit_majors']) {
    if (has(f) && !isInt(raw[f])) {
      errors.push(`${f} must be a nonnegative safe integer`);
    }
  }
  if (AUDIT_VERDICTS.includes(raw.verdict) && isInt(raw.audit_blockers) && isInt(raw.audit_majors)) {
    if (raw.verdict === 'APPROVE' && raw.audit_blockers > 0) {
      errors.push(`verdict "APPROVE" is inconsistent with audit_blockers (${raw.audit_blockers})`);
    }
    if (raw.verdict === 'CHANGES_REQUESTED' && raw.audit_blockers === 0 && raw.audit_majors === 0) {
      errors.push('verdict "CHANGES_REQUESTED" requires at least one open Blocker or Major');
    }
  }

  if (has('cross_family') && typeof raw.cross_family !== 'boolean') {
    errors.push('cross_family must be a boolean');
  }

  if (errors.length > 0) {
    return {
      errors,
      summary: null,
      partial: {
        base_sha: validSha(raw.base_sha) ? raw.base_sha : null,
        head_sha: validSha(raw.head_sha) ? raw.head_sha : null,
        verified_head: validSha(raw.verified_head) ? raw.verified_head : null,
        contributors: auditContributors,
        reviewer,
        audit_blockers: isInt(raw.audit_blockers) ? raw.audit_blockers : null,
        audit_majors: isInt(raw.audit_majors) ? raw.audit_majors : null,
      },
    };
  }

  return {
    errors: [],
    summary: {
      schema_version: 1,
      base_sha: raw.base_sha,
      head_sha: raw.head_sha,
      verified_head: raw.verified_head,
      contributors: auditContributors,
      reviewer,
      fresh_context: true,
      verdict: raw.verdict,
      audit_blockers: raw.audit_blockers,
      audit_majors: raw.audit_majors,
      cross_family: raw.cross_family,
    },
  };
}

/** Compare supplied contributor roster against audit contributors as a strict 1-to-1 identity set. */
function compareContributorRosters(supplied, audited) {
  const errors = [];
  for (const s of supplied) {
    const matches = audited.filter((a) => sameContributor(s, a));
    if (matches.length === 0) errors.push(`supplied contributor "${s}" is missing from audit contributors`);
    else if (matches.length > 1) errors.push(`supplied contributor "${s}" ambiguously matches multiple audit contributors`);
  }
  for (const a of audited) {
    const matches = supplied.filter((s) => sameContributor(s, a));
    if (matches.length === 0) errors.push(`audit contributor "${a}" is missing from supplied contributors`);
    else if (matches.length > 1) errors.push(`audit contributor "${a}" ambiguously matches multiple supplied contributors`);
  }
  if (errors.length === 0 && supplied.length !== audited.length) {
    errors.push(`supplied contributors (${supplied.length}) do not match audit contributors (${audited.length})`);
  }
  return errors;
}

/**
 * The full ID of the commit checked out in the work tree that `repo` names, or '' when there is none or git
 * fails. Read like every git call of the gate: inherited git locations, replace refs and grafts change
 * nothing (DEC-130, DEC-151). It writes nothing and never throws.
 */
export function headCommit(repo) {
  return git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).stdout.trim();
}

/**
 * Edits that git status does not report because the index entry is marked assume-unchanged or skip-worktree
 * (DEC-150). The marked entries alone are copied to a private index without the marks, and git compares that
 * with the work tree, so links, modes and line endings count as usual and the real index is only read.
 * A marked file may be absent only where a sparse checkout left it out.
 */
function hiddenChangeErrors(repo) {
  // One character per byte, so that every file name survives the round trip: "<tag> <mode> <id> <stage>\t<name>".
  const listed = git(repo, ['ls-files', '-v', '-s', '-z'], { raw: true });
  if (!listed.ok) return [`git ls-files failed: ${listed.stderr}`];
  const tags = new Map();
  let entries = '';
  for (const line of listed.stdout.split('\0')) {
    if (!/^[a-zS] /.test(line)) continue;
    tags.set(line.slice(line.indexOf('\t') + 1), line[0]);
    entries += `${line.slice(2)}\0`;
  }
  if (tags.size === 0) return [];
  let dir = null;
  try {
    dir = fs.mkdtempSync(path.resolve(os.tmpdir(), 'rcstack-receipt-'));
    const index = path.join(dir, 'index');
    const plain = ['core.splitIndex=false', 'core.ignoreStat=false', 'core.sparseCheckout=false', 'diff.autoRefreshIndex=true',
      `core.hooksPath=${os.devNull}`].flatMap((setting) => ['-c', setting]);
    const copied = git(repo, [...plain, 'update-index', '-z', '--index-info'], { index, input: Buffer.from(entries, 'latin1') });
    const diff = copied.ok
      ? git(repo, [...plain, 'diff', '--name-status', '--no-renames', '--no-ext-diff', '--ignore-submodules=none', '-z'], { index, raw: true })
      : copied;
    if (!diff.ok) throw new Error(diff.stderr);
    const sparse = git(repo, ['config', '--type=bool', 'core.sparseCheckout']).stdout.trim() === 'true';
    const errors = [];
    const fields = diff.stdout.split('\0');
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const tag = tags.get(fields[i + 1]);
      const skipped = tag.toUpperCase() === 'S';
      if (fields[i] === 'D' && skipped && sparse) continue;
      const bits = [tag !== tag.toUpperCase() && 'assume-unchanged', skipped && 'skip-worktree'].filter(Boolean);
      const name = JSON.stringify(Buffer.from(fields[i + 1], 'latin1').toString('utf8'));
      errors.push(`working tree is not clean: ${name} differs from the index, hidden by its ${bits.join(' and ')} bit`);
    }
    return errors;
  } catch (err) {
    return [`cannot compare the files that the index marks as unchanged: ${err.message}`];
  } finally {
    if (dir !== null) fs.rmSync(dir, { recursive: true, force: true });
  }
}

function cleanlinessErrors(repo) {
  // --no-optional-locks: checking cleanliness must not write to the repository's index.
  const status = git(repo, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none']);
  if (!status.ok) return [`git status failed: ${status.stderr}`];
  if (status.stdout.trim() === '') return hiddenChangeErrors(repo);
  const count = status.stdout.trim().split('\n').length;
  return [`working tree is not clean (${count} uncommitted or untracked path(s))`];
}

/**
 * Why the work tree that contains `repo` is not clean, as the gate itself judges it: uncommitted, staged and
 * untracked paths, and edits hidden by an index mark or a file-system monitor (DEC-150). Returns [] for a clean
 * tree, else one reason per finding; a check that cannot run is a finding too. The whole work tree is judged,
 * wherever in it `repo` points. It says nothing about commits, writes nothing to the target and never throws.
 */
export function workTreeErrors(repo) {
  const top = git(repo, ['rev-parse', '--show-toplevel']);
  if (!top.ok) return [top.inexact ? `cannot use "${repo}": ${top.stderr}` : `"${repo}" is not a git work tree`];
  return cleanlinessErrors(top.stdout.replace(/\r?\n$/, ''));
}

/**
 * Look at the checkout again once all evidence is read. The commits are immutable, so an unmoved HEAD
 * around a clean status shows that every accepted fact held together at that moment (DEC-141).
 */
function finalBoundaryErrors({ repo, tip }) {
  const before = headCommit(repo);
  const errors = cleanlinessErrors(repo).map((m) => `${m} after the evidence was read`);
  if (before !== tip || headCommit(repo) !== tip) {
    errors.push('HEAD moved while the receipt was being checked; submit it again against a stable checkout');
  }
  return errors;
}

/** Why a list of allowed paths cannot be used. Only null means "no list"; any malformed part fails the check (DEC-145). */
function allowedPathErrors(allowedPaths) {
  if (allowedPaths === null) return [];
  if (!Array.isArray(allowedPaths)) return ['allowed paths must be a list of globs'];
  return allowedPaths.flatMap((glob) => {
    try {
      globToRegExp(glob);
      return [];
    } catch (err) {
      return [`allowed paths: ${err.message}`];
    }
  });
}

/**
 * Point 2: the receipt's claim matches git exactly, stays in bounds, and the tree is clean.
 * Every command runs from the repository root with explicit options, so neither a `--repo` that
 * points at a subdirectory nor a machine-wide git config (`diff.relative`,
 * `status.showUntrackedFiles`, ignored submodules) can hide a changed or untracked file.
 */
export function gitBoundary(receipt, repoArg, allowedPaths = null) {
  const errors = allowedPathErrors(allowedPaths);
  const scope = errors.length === 0 ? allowedPaths : null;
  const out = { errors, base: null, head: null, files: null, repo: null, tip: null };
  const top = git(repoArg, ['rev-parse', '--show-toplevel']);
  if (!top.ok) {
    errors.push(top.inexact ? `cannot use "${repoArg}": ${top.stderr}` : `"${repoArg}" is not a git work tree`);
    return out;
  }
  const repo = top.stdout.replace(/\r?\n$/, '');
  out.repo = repo;
  out.tip = headCommit(repo);
  const resolve = (sha, label) => {
    // Look among the objects first: revision lookup alone also accepts a branch or tag of that name (DEC-139).
    const commits = git(repo, ['rev-parse', `--disambiguate=${sha}`]).stdout.split('\n')
      .filter((id) => id.startsWith(sha) && git(repo, ['cat-file', '-t', id]).stdout.trim() === 'commit');
    if (commits.length === 0) {
      errors.push(`${label} ${sha} is not a commit in this repository`);
      return null;
    }
    const named = git(repo, ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]).stdout.trim();
    if (commits.length > 1 || named !== commits[0]) {
      errors.push(`${label} ${sha} does not identify one commit; use the full commit SHA`);
      return null;
    }
    return commits[0];
  };
  out.base = resolve(receipt.base_sha, 'base_sha');
  out.head = resolve(receipt.head_sha, 'head_sha');

  if (out.base && out.head) {
    if (out.base === out.head) {
      errors.push('base_sha and head_sha are the same commit; the receipt covers no work');
    } else if (!git(repo, ['merge-base', '--is-ancestor', out.base, out.head]).ok) {
      errors.push('base_sha is not an ancestor of head_sha');
    }
    if (!git(repo, ['merge-base', '--is-ancestor', out.head, out.tip]).ok) {
      errors.push(`head_sha ${out.head.slice(0, 12)} is not contained in the checked-out branch`);
    }
    const diff = git(repo, ['-c', 'diff.relative=false', 'diff', '--name-only', '--no-renames', '--ignore-submodules=none', '-z', `${out.base}..${out.head}`]);
    if (!diff.ok) {
      errors.push(`git diff failed: ${diff.stderr}`);
    } else {
      out.files = diff.stdout.split('\0').filter(Boolean).sort();
      const claimed = new Set(receipt.files_touched);
      const actual = new Set(out.files);
      for (const f of out.files) if (!claimed.has(f)) errors.push(`changed but not listed in files_touched: ${f}`);
      for (const f of receipt.files_touched) if (!actual.has(f)) errors.push(`listed in files_touched but not changed: ${f}`);
      if (scope !== null) {
        for (const f of new Set([...out.files, ...receipt.files_touched])) {
          if (!scope.some((glob) => matchesGlob(glob, f))) errors.push(`outside --allowed-paths: ${f}`);
        }
      }
    }
  }

  errors.push(...cleanlinessErrors(repo));
  return out;
}

/**
 * Point 4: the assurance level the evidence supports. Call only on a schema-valid receipt.
 * Without a validated audit summary, legacy receipt counts alone cannot exceed A1 (DEC-053).
 */
export function computeAssurance(r, audit = null) {
  const passed = (c) => Array.isArray(r?.checks_passed) && r.checks_passed.includes(c);
  if (r?.verify_exit_code !== 0 || !passed('mechanical')) return 'A0';
  if (!passed('behavioral')) return 'A1';
  if (!isPlainObject(audit)) return 'A1';
  if (audit.fresh_context !== true || audit.verdict !== 'APPROVE') return 'A1';
  if (!Number.isSafeInteger(audit.audit_blockers) || audit.audit_blockers !== 0) return 'A1';
  if (!Number.isSafeInteger(audit.audit_majors) || audit.audit_majors < 0) return 'A1';
  if (r.audit_blockers !== 0 || r.audit_majors !== audit.audit_majors) return 'A1';
  if (!passed('hardened') || audit.audit_majors !== 0 || audit.cross_family !== true) return 'A2';
  return 'A3';
}

/** Wildcard match that only ever returns to its latest star, so the cost is at most pattern times items. */
function matchesWildcard(pattern, items, star, same) {
  let p = 0;
  let i = 0;
  let latest = -1;
  let resume = 0;
  while (i < items.length) {
    if (p < pattern.length && pattern[p] === star) {
      latest = p;
      resume = i;
      p += 1;
    } else if (p < pattern.length && same(pattern[p], items[i])) {
      p += 1;
      i += 1;
    } else if (latest !== -1) {
      p = latest + 1;
      resume += 1;
      i = resume;
    } else {
      return false;
    }
  }
  while (pattern[p] === star) p += 1;
  return p === pattern.length;
}

/**
 * Whether a valid glob covers a repo-relative path, by the rules of globToRegExp in verify.mjs. Those
 * regular expressions backtrack: five "*" in one segment hang on an ordinary long name (DEC-148).
 */
export function matchesGlob(glob, file) {
  const segments = glob.split('/');
  if (segments.at(-1) === '**') segments.push('*'); // A final "**" needs something beneath the prefix.
  return matchesWildcard(segments, file.split('/'), '**',
    (pattern, name) => matchesWildcard(pattern, name, '*', (c, d) => c === '?' || c === d));
}

/** Parse comma-separated globs. Throws when the list is empty or a glob is invalid. */
export function parseAllowedPaths(value) {
  const globs = String(value)
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);
  if (globs.length === 0) throw new Error('--allowed-paths needs at least one glob');
  globs.forEach(globToRegExp);
  return globs;
}

/**
 * Run the 4-point gate. `receiptText` is the receipt's bytes or text; `allowedPaths` is a list of globs or
 * null; `auditPath` is a path to a separate regular JSON audit record or null; `contributors` is an array
 * of model identities.
 * Never throws for bad inputs: every problem becomes a reason on a REJECTED result.
 */
export function evaluateReceipt({ receiptText, repo, allowedPaths = null, auditPath = null, contributors = [] }) {
  const checks = {
    schema_completeness: 'fail',
    git_boundary: 'skipped',
    command_proof: 'skipped',
    assurance_tagging: 'skipped',
  };
  const reasons = [];
  const result = {
    status: 'REJECTED',
    assurance: null,
    slice: null,
    base_sha: null,
    head_sha: null,
    files_touched: [],
    verify_cmd: null,
    checks_passed: [],
    audit_blockers: null,
    audit_majors: null,
    contributors: [],
    audit: null,
    checks,
    reasons,
  };
  const add = (check, list) => list.forEach((m) => reasons.push(`${check}: ${m}`));

  let validatedContributors = null;
  let auditEvidenceFailed = false;
  try {
    validatedContributors = validateContributors(contributors);
    const unnamed = validatedContributors.map((c) => modelNameError(c, 'contributor')).find(Boolean);
    if (unnamed) throw new Error(unnamed);
    result.contributors = validatedContributors;
  } catch (err) {
    auditEvidenceFailed = true;
    add('audit_evidence', [err.message]);
  }

  let receipt = null;
  let receiptSchemaValid = false;
  try {
    receipt = parseReceipt(receiptText);
  } catch (err) {
    add('schema_completeness', [err.message]);
  }

  if (receipt !== null) {
    const schema = schemaErrors(receipt);
    add('schema_completeness', schema);
    if (typeof receipt.slice === 'string') result.slice = receipt.slice;

    if (typeof receipt.verify_cmd === 'string' && Number.isSafeInteger(receipt.verify_exit_code)) {
      const proof = [];
      if (receipt.verify_cmd.trim() === '') proof.push('verify_cmd is empty');
      if (receipt.verify_exit_code !== 0) proof.push(`verify_exit_code is ${receipt.verify_exit_code}, not 0`);
      add('command_proof', proof);
      checks.command_proof = proof.length === 0 ? 'pass' : 'fail';
    }
    if (schema.length === 0) {
      receiptSchemaValid = true;
      checks.schema_completeness = 'pass';
      result.verify_cmd = receipt.verify_cmd;
      result.checks_passed = receipt.checks_passed;
    }
  }

  let boundary = null;
  if (receiptSchemaValid) {
    boundary = gitBoundary(receipt, repo, allowedPaths);
    add('git_boundary', boundary.errors);
    checks.git_boundary = boundary.errors.length === 0 ? 'pass' : 'fail';
    result.base_sha = boundary.base;
    result.head_sha = boundary.head;
    result.files_touched = boundary.files ?? [];
  }

  let auditSummary = null;
  let auditSeal = null;
  const repoRoots = auditPath === null ? [] : resolveRepoRoots(boundary?.repo ?? repo);
  if (auditPath !== null) {
    const auditErrors = [];
    let parsedAudit = null;
    try {
      ({ record: parsedAudit, seal: auditSeal } = readAuditFile(auditPath, repoRoots));
    } catch (err) {
      auditErrors.push(err.message);
    }

    let auditData = null;
    if (!auditErrors.length) {
      const validated = validateAuditObject(parsedAudit);
      auditErrors.push(...validated.errors);
      auditSummary = validated.summary;
      auditData = validated.summary ?? validated.partial ?? null;
    }

    if (validatedContributors !== null && validatedContributors.length === 0) {
      auditErrors.push('audited submission requires at least one --contributor identity');
    }

    if (auditData !== null) {
      const unnamed = [
        ...(auditData.contributors ?? []).map((c) => modelNameError(c, 'audit contributor')),
        auditData.reviewer === null ? null : modelNameError(auditData.reviewer, 'reviewer'),
      ];
      auditErrors.push(...new Set(unnamed.filter(Boolean)));
      if (validatedContributors !== null && validatedContributors.length > 0) {
        if (auditData.reviewer !== null) {
          for (const c of validatedContributors) {
            if (contributorConflict(c, auditData.reviewer)) {
              const overlapMsg = `reviewer "${auditData.reviewer}" overlaps supplied contributor "${c}" (reviewer != builder)`;
              if (!auditErrors.some((m) => m.includes('reviewer != builder') && m.includes(auditData.reviewer))) {
                auditErrors.push(overlapMsg);
              }
            }
          }
        }
        if (auditData.contributors !== null) {
          auditErrors.push(...compareContributorRosters(validatedContributors, auditData.contributors));
        }
      }
      if (boundary?.base && auditData.base_sha && auditData.base_sha !== boundary.base) {
        auditErrors.push(`audit base_sha ${auditData.base_sha} does not match receipt base_sha ${boundary.base}`);
      }
      if (boundary?.head && auditData.head_sha && auditData.head_sha !== boundary.head) {
        auditErrors.push(`audit head_sha ${auditData.head_sha} does not match receipt head_sha ${boundary.head}`);
      }
      if (boundary?.head && auditData.verified_head && auditData.verified_head !== boundary.head) {
        auditErrors.push(`audit verified_head ${auditData.verified_head} does not match receipt head_sha ${boundary.head}`);
      }
      if (receiptSchemaValid) {
        if (receipt.audit_blockers === null || receipt.audit_majors === null) {
          auditErrors.push('receipt audit_blockers and audit_majors must be integer counts matching the supplied audit');
        } else {
          if (auditData.audit_blockers !== null && receipt.audit_blockers !== auditData.audit_blockers) {
            auditErrors.push(`receipt audit_blockers (${receipt.audit_blockers}) does not match audit (${auditData.audit_blockers})`);
          }
          if (auditData.audit_majors !== null && receipt.audit_majors !== auditData.audit_majors) {
            auditErrors.push(`receipt audit_majors (${receipt.audit_majors}) does not match audit (${auditData.audit_majors})`);
          }
        }
      }
    }

    if (auditErrors.length > 0) {
      auditEvidenceFailed = true;
      auditSummary = null;
      add('audit_evidence', auditErrors);
    }
  }

  if (auditEvidenceFailed && receiptSchemaValid) {
    checks.assurance_tagging = 'fail';
  }

  if (reasons.length === 0) {
    add('git_boundary', finalBoundaryErrors(boundary));
    if (reasons.length > 0) checks.git_boundary = 'fail';
  }
  // The same record before and after the clean checkout: both held at one moment (DEC-140, DEC-141).
  if (reasons.length === 0 && auditSeal !== null) {
    try {
      if (readAuditFile(auditPath, repoRoots).seal !== auditSeal) throw new Error('audit file changed while the receipt was being checked');
    } catch (err) {
      add('audit_evidence', [err.message]);
      checks.assurance_tagging = 'fail';
    }
  }
  if (reasons.length > 0) return result;

  if (auditSummary !== null) {
    result.audit = auditSummary;
    result.audit_blockers = auditSummary.audit_blockers;
    result.audit_majors = auditSummary.audit_majors;
  }
  result.assurance = computeAssurance(receipt, auditSummary);
  checks.assurance_tagging = 'pass';
  result.status = 'ADMITTED';
  return result;
}

const USAGE = `Usage: node scripts/rc-receipt.mjs --receipt <file|-> [--repo <path>] [--allowed-paths <glob,glob>] [--contributor <identity> ...] [--audit <file>]

  --receipt        Work Receipt file (contracts/work-receipt.md format), or "-" for stdin
  --repo           git work tree the receipt describes (default: current directory)
  --allowed-paths  comma-separated repo-relative globs every touched file must match
  --contributor    committed author model identity (repeatable; required with --audit)
  --audit          separate strict JSON audit record outside the target repository
Prints a JSON admission result. Exit status: 0 ADMITTED, 1 REJECTED or usage error.`;

/**
 * Read a receipt file, or stdin for "-", as bytes; stop once it is over the maximum size, which parseReceipt
 * refuses. Importing node:process leaves a piped descriptor 0 non-blocking, so a single readFileSync(0)
 * fails with EAGAIN whenever the producer is behind; wait for it instead (DEC-149).
 */
function readReceiptBytes(source) {
  const fd = source === '-' ? 0 : fs.openSync(source, 'r');
  const idle = new Int32Array(new SharedArrayBuffer(4));
  const chunk = Buffer.alloc(64 * 1024);
  const chunks = [];
  let total = 0;
  try {
    while (total <= MAX_RECEIPT_BYTES) {
      let size = 0;
      try {
        size = fs.readSync(fd, chunk, 0, chunk.length, null);
      } catch (err) {
        if (err.code === 'EAGAIN') {
          Atomics.wait(idle, 0, 0, 20);
          continue;
        }
        if (err.code !== 'EOF') throw err; // Windows reports a closed pipe as EOF.
      }
      if (size === 0) break;
      chunks.push(Buffer.from(chunk.subarray(0, size)));
      total += size;
    }
    return Buffer.concat(chunks);
  } finally {
    if (fd !== 0) fs.closeSync(fd);
  }
}

function rejectUsage(message) {
  console.log(JSON.stringify({ status: 'REJECTED', assurance: null, reasons: [`usage: ${message}`] }, null, 2));
  console.error(USAGE);
  return 1;
}

export function main(argv) {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    console.log(USAGE);
    return 0;
  }
  const opts = { receipt: null, repo: null, allowed: null, audit: null, contributors: [] };
  const seen = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const value = () => {
      if (eq !== -1) return arg.slice(eq + 1);
      i += 1;
      if (i >= argv.length) throw new Error(`${flag} needs a value`);
      if (argv[i].startsWith('--')) throw new Error(`${flag} value is malformed or ambiguous: received another flag`);
      return argv[i];
    };
    const once = () => {
      if (seen.has(flag)) throw new Error(`duplicate flag "${flag}"`);
      seen.add(flag);
    };
    try {
      if (flag === '--help' || flag === '-h') {
        throw new Error(`${flag} cannot be combined with other arguments`);
      } else if (flag === '--receipt') {
        once();
        const v = value();
        if (v.trim() === '') throw new Error('--receipt needs a non-empty value');
        opts.receipt = v;
      } else if (flag === '--repo') {
        once();
        const v = value();
        if (v.trim() === '') throw new Error('--repo needs a non-empty value');
        opts.repo = v;
      } else if (flag === '--allowed-paths') {
        once();
        opts.allowed = parseAllowedPaths(value());
      } else if (flag === '--audit') {
        once();
        const v = value();
        if (v.trim() === '') throw new Error('--audit needs a non-empty value');
        if (v === '-') throw new Error('--audit must be a separate regular file, not stdin ("-")');
        opts.audit = v;
      } else if (flag === '--contributor') {
        const v = value();
        if (v.trim() === '') throw new Error('--contributor needs a non-empty identity');
        opts.contributors.push(v);
      } else {
        throw new Error(`unknown argument "${arg}"`);
      }
    } catch (err) {
      return rejectUsage(err.message);
    }
  }
  if (opts.receipt === null) return rejectUsage('--receipt <file|-> is required');
  if (opts.audit !== null && opts.receipt !== '-') {
    const rAbs = path.resolve(opts.receipt);
    const aAbs = path.resolve(opts.audit);
    let sameFile = rAbs === aAbs;
    if (!sameFile) {
      try {
        sameFile = fs.realpathSync(rAbs) === fs.realpathSync(aAbs);
      } catch {
        // Missing files are handled by their respective readers.
      }
    }
    if (sameFile) return rejectUsage('--audit must be separate from --receipt');
  }

  let receiptText;
  try {
    receiptText = readReceiptBytes(opts.receipt);
  } catch (err) {
    return rejectUsage(`cannot read receipt: ${err.message}`);
  }
  const result = evaluateReceipt({
    receiptText,
    // As supplied: collapsing "link/.." here could select another checkout than git opens (DEC-137).
    repo: opts.repo ?? process.cwd(),
    allowedPaths: opts.allowed,
    auditPath: opts.audit,
    contributors: opts.contributors,
  });
  console.log(JSON.stringify(result, null, 2));
  return result.status === 'ADMITTED' ? 0 : 1;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
