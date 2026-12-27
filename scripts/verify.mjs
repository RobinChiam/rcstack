#!/usr/bin/env node
/**
 * scripts/verify.mjs — repo invariant & contract validator for rcstack-beta.
 *
 *   node scripts/verify.mjs [--slice=1|2|3] [--root <dir>] [--include-ignored] [--quiet]
 *   node scripts/verify.mjs --profile <file.yaml> [--schema <schema.json>] [--quiet]
 *   node scripts/verify.mjs --specs <dir> [--include-ignored] [--quiet]
 *
 * "System spec" below means specs/initialization-build/spec.md, the canonical specification.
 *
 * Exits 0 on a full pass and 1 on any failure or usage error, printing [PASS]/[FAIL] lines.
 * Zero dependencies: Node.js >= 20 built-ins only.
 *
 * `scripts/` is a closed set of four files (system spec section 1), so this file is also the single
 * home of the deterministic primitives the other scripts share, per docs/decisions.md DEC-007:
 *   parseYaml()       strict YAML subset parser (system spec section 3.1)
 *   validateSchema()  JSON Schema Draft 2020-12 subset validator that fails closed
 *   globToRegExp()    repo-relative glob matcher
 */

import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// ------------------------------------------------------------------------------------------
// Canon: the exact shapes the system spec fixes. Changing any of these is a spec change.
// ------------------------------------------------------------------------------------------

/** The canonical system specification. It lives in specs/ like every other spec. */
export const SYSTEM_SPEC = 'specs/initialization-build/spec.md';

export const APPROVED_SKILLS = Object.freeze(['rc-router', 'rc-setup', 'rc-init', 'rc-doctor', 'rc-retro']);

export const PLAYBOOKS = Object.freeze([
  { domain: 'engineering', name: 'feature-build', tier: 2, assurance: 'A2' },
  { domain: 'engineering', name: 'bug-root-cause', tier: 2, assurance: 'A2' },
  { domain: 'engineering', name: 'vibe-iterate', tier: 1, assurance: 'A1' },
  { domain: 'engineering', name: 'security-critical', tier: 3, assurance: 'A3' },
  { domain: 'engineering', name: 'refactor-pinned', tier: 2, assurance: 'A2' },
  { domain: 'engineering', name: 'ship-and-babysit', tier: 2, assurance: 'A2' },
  { domain: 'engineering', name: 'garden-maintenance', tier: 2, assurance: 'A2' },
  { domain: 'engineering', name: 'project-planning', tier: 0, assurance: 'A0' },
  { domain: 'engineering', name: 'tool-iterate', tier: 1, assurance: 'A1' },
  { domain: 'engineering', name: 'tradeoff-review', tier: 2, assurance: 'A2' },
  { domain: 'engineering', name: 'artifact-build', tier: 2, assurance: 'A2' },
  { domain: 'study', name: 'topic-deep-dive', tier: 2, assurance: 'A2' },
  { domain: 'study', name: 'recall-and-drill', tier: 1, assurance: 'A1' },
  { domain: 'study', name: 'socratic-session', tier: 1, assurance: 'A0' },
  { domain: 'study', name: 'tldr-brief', tier: 0, assurance: 'A0' },
  { domain: 'research', name: 'viability-spike', tier: 2, assurance: 'A2' },
  { domain: 'research', name: 'research-report', tier: 2, assurance: 'A2' },
  { domain: 'research', name: 'behavior-to-spec', tier: 2, assurance: 'A2' },
  { domain: 'research', name: 'acquire-taste', tier: 2, assurance: 'A2' },
  { domain: 'research', name: 'consensus', tier: 2, assurance: 'A2' },
]);

/**
 * The top-level directories this repository owns (system spec section 1.A, plus `assets/` for the
 * README icon). Structure is judged only inside them. The root itself is open: any other
 * top-level entry, tracked or not, is a custom path that the validator neither lists nor reads
 * (docs/decisions.md DEC-015).
 */
export const OWNED_DIRS = Object.freeze(['assets', 'docs', 'specs', 'rules', 'profiles', 'contracts', 'skills', 'scripts', 'adapters', 'tests']);

/** The root files the validator requires and reads. */
export const ROOT_FILES = Object.freeze(['README.md', 'AGENTS.md']);

/**
 * Names that may never exist at the repository root, whatever they are and whether or not git
 * ignores them. `node_modules` is the third; the dependency check reports it.
 */
export const FORBIDDEN_ROOT_ENTRIES = Object.freeze({
  playbooks: 'playbooks live only under skills/rc-router/playbooks/',
  'SPEC.md': `the system spec lives at ${SYSTEM_SPEC}`,
  'spec.md': `the system spec lives at ${SYSTEM_SPEC}`,
});

export const DOMAINS = Object.freeze(['engineering', 'study', 'research']);
export const PROFILE_NAMES = Object.freeze(DOMAINS.map((d) => `rcstack-${d}`));
export const ASSURANCE_LEVELS = Object.freeze(['A0', 'A1', 'A2', 'A3']);

export const CAPABILITY_KEYS = Object.freeze([
  'systems_research',
  'architect_blueprint',
  'primary_builder',
  'security_builder',
  'vibe_executor',
  'deep_grounding',
  'quick_lookup',
]);
/** Resolved through `review_matrix` for the builder of record; never bound under `capabilities`. */
export const REVIEWER_CAPABILITY = 'independent_reviewer';
/** Capabilities whose models produce work that must be reviewable (system spec section 3.2). */
export const BUILDER_CAPABILITIES = Object.freeze([
  'primary_builder',
  'security_builder',
  'vibe_executor',
  'systems_research',
  'architect_blueprint',
]);

export const CONTRACT_FILES = Object.freeze([
  'research-brief.md',
  'spec.md',
  'work-receipt.md',
  'audit-findings.md',
  'review-map.md',
  'telemetry-event.schema.json',
]);
export const RULE_FILES = Object.freeze(['engineering.md', 'study.md', 'research.md']);
export const SCRIPT_FILES = Object.freeze(['verify.mjs', 'rc-state.mjs', 'rc-receipt.mjs', 'rc-log.mjs', 'rc-cli.mjs']);
export const TEST_FILES = Object.freeze([
  'verify.test.mjs',
  'rc-state.test.mjs',
  'rc-receipt.test.mjs',
  'rc-log.test.mjs',
  'rc-cli.test.mjs',
  'install.test.mjs',
]);

export const SKILL_HEADINGS = Object.freeze([
  'Single Job',
  'When to Use',
  'Do NOT Use When',
  'Procedure',
  'Definition of Done',
]);
export const PLAYBOOK_HEADINGS = Object.freeze([
  'Router-Only Invocation Boundary',
  'Do NOT Use When',
  'Workflow Phases',
  'Exit Gate & Definition of Done',
]);

/** The verbatim boundary sentence every playbook (and TEMPLATE.md) must carry. */
export const ROUTER_ONLY_RULE =
  '**ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, ' +
  'risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.';

export const TELEMETRY_REQUIRED_FIELDS = Object.freeze([
  'schema_version',
  'ts',
  'repo',
  'branch',
  'profile',
  'playbook',
  'risk_tier',
  'required_assurance',
  'achieved_assurance',
  'builders',
  'reviewers',
  'degraded_single_harness',
  'verify_attempts',
  'audit_accepted',
  'audit_dismissed',
  'overridden',
  'escalated_from_tier',
]);

/** Strings each contract must contain so producers and consumers agree on its shape. */
const CONTRACT_REQUIREMENTS = Object.freeze({
  'research-brief.md': ['## Goal', '## Grounded Facts', '## Constraints', '## Open Questions', '## Recommended Approach'],
  'spec.md': [
    '## Problem Statement',
    '## Non-Goals',
    '## Data Shapes & Interfaces',
    '## Non-Overlapping File Slices',
    '## Failure Modes',
    '## Acceptance Criteria',
    '## Verification Plan',
  ],
  'work-receipt.md': [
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
    'mechanical',
    'behavioral',
    'hardened',
  ],
  'audit-findings.md': [
    'builder_model',
    'reviewer_model',
    'fresh_context: true',
    'diff_scope',
    'Blocker',
    'Major',
    'Nit',
    'impact',
    'concrete_fix',
    'APPROVE',
    'CHANGES_REQUESTED',
  ],
  'review-map.md': [
    'Header Bar',
    'TLDR - Summary',
    'Executive Delta',
    'Risk-Ranked Reading Order',
    'Assumptions & Tradeoffs Checklist',
    'Cross-Model Audit Ledger',
    'Verification Matrix',
    'Proposed `docs/decisions.md` Entry',
    'ASSURANCE GAP',
    '[HIGH]',
    '[MED]',
    '[SKIM]',
  ],
});

/**
 * Profile risk-tier gates and what a playbook must carry to honour each one. A playbook whose
 * default tier switches a gate on must list the contract, name the capability and mention the tool.
 * "verify" is an ordinary word, so its gate has a pattern: the whole word or a script file of that
 * name counts, and part of another identifier ("verifyLater", "job.verify") does not.
 */
const TIER_GATES = Object.freeze([
  { flag: 'require_spec', contract: 'contracts/spec.md' },
  { flag: 'require_state_file', mention: 'rc-state.mjs' },
  { flag: 'require_verify', mention: 'verify', pattern: /(?<![\w$.-])verify(?:\.(?:mjs|cjs|js|ts|sh|py)(?![\w$-])|(?![\w$-]|\.\w))/ },
  { flag: 'require_receipt_gate', contract: 'contracts/work-receipt.md', mention: 'rc-receipt.mjs' },
  { flag: 'require_cross_model_audit', contract: 'contracts/audit-findings.md', capability: REVIEWER_CAPABILITY },
  { flag: 'require_review_map', contract: 'contracts/review-map.md' },
  { flag: 'log_telemetry', mention: 'rc-log.mjs' },
]);

/** Sole canonical playbook exempt from `require_verify` at its default Tier 1/A0 (DEC-018). */
export const REQUIRE_VERIFY_EXEMPT_PLAYBOOK = Object.freeze({
  domain: 'study',
  name: 'socratic-session',
  tier: 1,
  assurance: 'A0',
});

export function isGateExempt(gateFlag, pb) {
  return (
    gateFlag === 'require_verify' &&
    pb?.domain === REQUIRE_VERIFY_EXEMPT_PLAYBOOK.domain &&
    pb?.name === REQUIRE_VERIFY_EXEMPT_PLAYBOOK.name &&
    pb?.tier === REQUIRE_VERIFY_EXEMPT_PLAYBOOK.tier &&
    pb?.assurance === REQUIRE_VERIFY_EXEMPT_PLAYBOOK.assurance
  );
}

export function checkPlaybookGates({ playbook, frontmatter = null, tierConfig, contracts, capabilities, workflow }) {
  const errors = [];
  if (!tierConfig) return errors;
  const effective = frontmatter
    ? {
        domain: typeof frontmatter.profile === 'string' && frontmatter.profile.startsWith('rcstack-') ? frontmatter.profile.slice('rcstack-'.length) : null,
        name: frontmatter.name,
        tier: frontmatter.default_tier,
        assurance: frontmatter.required_assurance,
      }
    : playbook;
  for (const gate of TIER_GATES) {
    if (tierConfig[gate.flag] !== true) continue;
    if (isGateExempt(gate.flag, playbook) && isGateExempt(gate.flag, effective)) continue;
    const where = `profile gate ${gate.flag} (Tier ${playbook.tier})`;
    if (gate.contract && !contracts.includes(gate.contract)) errors.push(`${where}: contracts must list ${gate.contract}`);
    if (gate.capability && !capabilities.includes(gate.capability)) errors.push(`${where}: required_capabilities must list ${gate.capability}`);
    if (gate.mention && !(gate.pattern?.test(workflow) ?? workflow.includes(gate.mention))) errors.push(`${where}: the workflow or exit gate must use \`${gate.mention}\``);
  }
  return errors;
}

/**
 * Concrete model names never appear in model-agnostic surfaces (system spec hard invariant 3).
 * Each pattern tolerates spaces, hyphens and underscores, so display names ("GPT 6.2"), catalog ids
 * ("claude-opus-5-5", "claude-3-5-sonnet") and snake_case forms ("gemini_4_neon") are all caught.
 * Underscores are word characters, so the patterns use explicit lookarounds instead of \b.
 */
export const MODEL_NAME_PATTERNS = Object.freeze([
  { re: /(?<![a-z0-9])gpt[\s_-]*(?:\d|(?:astra|sol)(?![a-z]))/i, label: 'GPT model' },
  { re: /(?<![a-z0-9])claude(?:[\s_-]+\d+(?:[._-]\d+)*)?[\s_-]+(?:opus|fable|sonnet|haiku|mythos)(?![a-z])/i, label: 'Claude model' },
  { re: /(?<![a-z0-9])(?:opus|sonnet|haiku|fable|mythos)[\s_-]*\d/i, label: 'Claude model version' },
  { re: /(?<![a-z0-9])gemini[\s_-]*(?:\d|(?:neon|hydrogen|carbon|argon|pro|flash|ultra|nano|notebook)(?![a-z]))/i, label: 'Gemini model' },
  { re: /(?<![a-z0-9])(?:cursor[\s_-]+grok(?![a-z])|grok[\s_-]*\d)/i, label: 'Grok model' },
  { re: /(?<![a-z0-9])o[1-9][\s_-]*(?:mini|pro|preview)(?![a-z])/i, label: 'o-series model' },
]);

/**
 * The word and number tokens of a model name, in lower case. Letters and digits of every script count,
 * and a mark counts with the letter before it. Characters that show nothing (variation selectors,
 * joiners, fillers) and trademark signs are dropped, and width and style variants are unified.
 */
function nameTokens(name) {
  const visible = String(name).replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}\u2120\u2122]/gu, '');
  return visible.normalize('NFKC').toLowerCase().normalize('NFKC').match(/(?:\p{L}\p{M}*)+|\p{N}+/gu) ?? [];
}
const isWord = (token) => !/^\p{N}/u.test(token);
const isAscii = (token) => /^[a-z0-9]*$/.test(token);

/**
 * Whether two tokens are the same, or one is an ASCII word and the other may be that word with letters
 * of another script or accents in it. Such a letter can stand for any letter or for none, so only the
 * ASCII letters are compared, in order. This errs towards "same", which refuses a self-review.
 */
function sameToken(a, b) {
  if (a === b) return true;
  if (isAscii(a) === isAscii(b)) return false;
  const [plain, mixed] = isAscii(a) ? [a, b] : [b, a];
  const letters = mixed.normalize('NFD').replace(/\p{M}/gu, '');
  const kept = letters.replace(/[^a-z]/g, '');
  if (!isWord(plain) || kept === '' || plain.length > letters.length) return false;
  let found = 0;
  for (const letter of plain) if (letter === kept[found]) found += 1;
  return found === kept.length;
}

/** Model identity as rc-router resolves it: case and punctuation do not distinguish two names. */
export function normalizeModelName(name) {
  return nameTokens(name).join('');
}

/**
 * True when two names denote the same model. Names are compared as word and number tokens:
 *   - the same tokens, however they are cased or punctuated ("<Family> 4 <Name>", "family_4_name");
 *   - the same words and the same numbers with the version placed elsewhere, as catalog ids do
 *     ("<family>-<name>-5-5" and "<family>-5-5-<name>", or "<name> 9" and "9 <name>"), while
 *     "5.2" and "2.5" stay different;
 *   - one name is the other with a provider's display name in front ("<provider> <label>").
 * Everything is matched on whole tokens, so "<x>" and "code<x>" are different models. Two words outside
 * ASCII are the same only when they are identical, and nothing is transliterated. A word of any script
 * may be the provider in front, and an ASCII word with foreign letters in it still counts as that word
 * (sameToken()). Names without any letter or digit are compared as written.
 */
export function sameModel(a, b) {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (ta.length === 0 || tb.length === 0) return String(a) === String(b);
  if (ta.join('') === tb.join('')) return true;
  const equal = (x, y) => x.length === y.length && x.every((t, i) => sameToken(t, y[i]));
  const same = (x, y, minWords) => {
    if (equal(x, y)) return true;
    const words = x.filter(isWord);
    const numbers = x.filter((t) => !isWord(t));
    return words.length >= minWords && numbers.length >= 1 && equal(words, y.filter(isWord)) && equal(numbers, y.filter((t) => !isWord(t)));
  };
  if (same(ta, tb, 1)) return true;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (short.length < 2 || !isWord(short[0])) return false;
  // Behind a prefix a moved version needs two words: "<codename> 4" is a partial name of
  // "<family> 4 <codename>", not another spelling of it.
  for (let lead = 1; lead <= long.length - short.length; lead += 1) {
    if (long.slice(0, lead).every(isWord) && same(long.slice(lead), short, 2)) return true;
  }
  return false;
}

/**
 * Regexes that find a profile-bound model name however it is written: the same tokens with any
 * separators, and the same words with the version moved or dropped ("<family> <codename>"). Only ASCII
 * letters and digits bound a match: a name in a script without spaces may touch the words around it.
 */
function nameMatchers(name) {
  const tokens = nameTokens(name);
  if (tokens.length === 0) return [];
  const sep = '[\\s_.-]*';
  const bounded = (body) => new RegExp(`(?<![a-z0-9])${body}(?![a-z0-9])`, 'i');
  const matchers = [bounded(tokens.join(sep))];
  const words = tokens.filter(isWord);
  // The gap is one character class: a repeated group of digits would backtrack exponentially.
  if (words.length >= 2 && words.join('').length >= 6) matchers.push(bounded(words.join('[\\s_.\\d-]*')));
  return matchers;
}

const SEMVER = /^\d+\.\d+\.\d+$/;
/** Anywhere in a text: a prefix may end in "_", a letter or even a hexadecimal digit, as in "node<uuid>". */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

// ------------------------------------------------------------------------------------------
// Strict YAML subset parser
// ------------------------------------------------------------------------------------------

export class YamlError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.name = 'YamlError';
    this.line = line ?? null;
  }
}

const PLAIN_KEY = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

function stripComment(raw) {
  let inQuote = false;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (inQuote) {
      if (c === '\\') i += 1;
      else if (c === '"') inQuote = false;
    } else if (c === '"') {
      inQuote = true;
    } else if (c === '#' && (i === 0 || raw[i - 1] === ' ')) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

function readQuoted(text, start, line) {
  let out = '';
  for (let i = start + 1; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') return { value: out, end: i + 1 };
    if (c === '\\') {
      i += 1;
      const e = text[i];
      if (e === '"' || e === '\\' || e === '/') out += e;
      else if (e === 'n') out += '\n';
      else if (e === 't') out += '\t';
      else throw new YamlError(`unsupported escape sequence "\\${e ?? ''}"`, line);
    } else {
      out += c;
    }
  }
  throw new YamlError('unterminated double-quoted string', line);
}

/** Split `key: rest`. Returns null when the text does not start a mapping entry. */
function splitKey(text, line) {
  let key;
  let after;
  if (text[0] === '"') {
    const q = readQuoted(text, 0, line);
    if (text[q.end] !== ':') return null;
    key = q.value;
    after = text.slice(q.end + 1);
    if (key === '') throw new YamlError('empty mapping key', line);
  } else {
    let idx = -1;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === ':' && (i + 1 === text.length || text[i + 1] === ' ')) {
        idx = i;
        break;
      }
    }
    if (idx === -1) return null;
    key = text.slice(0, idx);
    after = text.slice(idx + 1);
    if (!PLAIN_KEY.test(key)) {
      throw new YamlError(`invalid mapping key "${key}" (use [A-Za-z0-9_.-] or double-quote it)`, line);
    }
  }
  if (after !== '' && after[0] !== ' ') throw new YamlError('expected a space after ":"', line);
  if (key === '__proto__') throw new YamlError('reserved mapping key "__proto__"', line);
  return { key, rest: after.trim() };
}

function parseScalar(text, line) {
  if (text === '[]') return [];
  const c = text[0];
  if (c === '"') {
    const q = readQuoted(text, 0, line);
    if (q.end !== text.length) throw new YamlError('unexpected content after closing quote', line);
    return q.value;
  }
  if (c === "'") throw new YamlError('single-quoted strings are outside the strict subset; use double quotes', line);
  if (c === '&' || c === '*') throw new YamlError('anchors and aliases are not allowed', line);
  if (c === '!') throw new YamlError('tags are not allowed', line);
  if (c === '|' || c === '>') throw new YamlError('block scalars are not allowed', line);
  if (c === '[' || c === '{') {
    throw new YamlError('flow collections are not allowed (only the empty sequence [] is)', line);
  }
  if (c === '%' || c === '@' || c === '`') throw new YamlError(`reserved indicator "${c}"; double-quote the value`, line);
  if (text === '-' || text.startsWith('- ')) throw new YamlError('nested sequences are not supported', line);
  if (text === '?' || text.startsWith('? ')) throw new YamlError('complex mapping keys are not allowed', line);
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null') return null;
  if (/^(?:~|yes|no|on|off|y|n|true|false|null)$/i.test(text)) {
    throw new YamlError(`ambiguous scalar "${text}"; write true, false or null, or double-quote it`, line);
  }
  if (/^-?(?:0|[1-9]\d*)$/.test(text)) {
    const n = Number(text);
    if (!Number.isSafeInteger(n)) throw new YamlError(`integer "${text}" is out of range`, line);
    return n;
  }
  if (
    /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(text) ||
    /^[-+]?0[xXoObB][0-9a-fA-F_]+$/.test(text) ||
    /^[-+]?\.(?:inf|nan)$/i.test(text)
  ) {
    throw new YamlError(`ambiguous numeric scalar "${text}"; only plain integers are numbers, double-quote it`, line);
  }
  if (/: |:$| #/.test(text)) {
    throw new YamlError('plain scalar contains ": " or " #"; double-quote the value', line);
  }
  return text;
}

function isSequenceLine(text) {
  return text === '-' || text.startsWith('- ');
}

function parseBlock(state, indent) {
  return isSequenceLine(state.lines[state.pos].text) ? parseSequence(state, indent) : parseMapping(state, indent);
}

function parseMapping(state, indent) {
  const out = {};
  while (state.pos < state.lines.length) {
    const cur = state.lines[state.pos];
    if (cur.indent < indent) break;
    if (cur.indent > indent) throw new YamlError('unexpected indentation', cur.n);
    if (isSequenceLine(cur.text)) throw new YamlError('sequence item where a mapping key was expected', cur.n);
    const kv = splitKey(cur.text, cur.n);
    if (!kv) throw new YamlError('expected "key: value"', cur.n);
    if (Object.hasOwn(out, kv.key)) throw new YamlError(`duplicate mapping key "${kv.key}"`, cur.n);
    state.pos += 1;
    if (kv.rest === '') {
      const next = state.lines[state.pos];
      if (!next || next.indent <= indent) throw new YamlError(`key "${kv.key}" has no value`, cur.n);
      if (next.indent !== indent + 2) {
        throw new YamlError('a nested block must be indented by exactly 2 spaces', next.n);
      }
      out[kv.key] = parseBlock(state, indent + 2);
    } else {
      out[kv.key] = parseScalar(kv.rest, cur.n);
    }
  }
  return out;
}

function parseSequence(state, indent) {
  const out = [];
  while (state.pos < state.lines.length) {
    const cur = state.lines[state.pos];
    if (cur.indent < indent) break;
    if (cur.indent > indent) throw new YamlError('unexpected indentation', cur.n);
    if (!isSequenceLine(cur.text)) throw new YamlError('mapping key where a sequence item was expected', cur.n);
    const rest = cur.text.slice(2);
    if (rest === '') throw new YamlError('empty sequence item', cur.n);
    if (rest[0] === ' ') throw new YamlError('expected exactly one space after "-"', cur.n);
    if (isSequenceLine(rest)) throw new YamlError('nested sequences are not supported', cur.n);
    if (splitKey(rest, cur.n)) {
      // "- key: value" starts a mapping whose remaining keys sit two columns deeper.
      state.lines[state.pos] = { n: cur.n, indent: indent + 2, text: rest };
      out.push(parseMapping(state, indent + 2));
    } else {
      out.push(parseScalar(rest, cur.n));
      state.pos += 1;
    }
  }
  return out;
}

/**
 * Parse the strict YAML subset: 2-space indentation, block mappings, block sequences, comments,
 * integers, booleans, null, plain and double-quoted strings, and the empty sequence `[]`.
 * Tabs, anchors, aliases, tags, block scalars, flow collections, single quotes, floats and
 * document markers are rejected with a line number.
 */
export function parseYaml(text) {
  if (typeof text !== 'string') throw new YamlError('input must be a string');
  if (text.charCodeAt(0) === 0xfeff) throw new YamlError('byte-order mark is not allowed', 1);
  const lines = [];
  text.split('\n').forEach((raw, i) => {
    const n = i + 1;
    if (raw.includes('\t')) throw new YamlError('tab characters are not allowed', n);
    if (raw.includes('\r')) throw new YamlError('carriage returns are not allowed (use LF line endings)', n);
    // Only the space indents. Any other blank looks like one or like nothing, so the nesting it shows is a guess.
    const indent = /^ */.exec(raw)[0].length;
    if (/^\s/.test(raw.slice(indent))) {
      throw new YamlError(`only spaces may stand at the start of a line, found U+${raw.charCodeAt(indent).toString(16).toUpperCase().padStart(4, '0')}`, n);
    }
    const content = stripComment(raw);
    if (content === '') return;
    if (indent % 2 !== 0) throw new YamlError(`indentation of ${indent} spaces is not a multiple of 2`, n);
    const body = content.slice(indent);
    if (body === '---' || body === '...' || body.startsWith('--- ')) {
      throw new YamlError('document markers are not allowed', n);
    }
    lines.push({ n, indent, text: body });
  });
  if (lines.length === 0) throw new YamlError('document is empty');
  if (lines[0].indent !== 0) throw new YamlError('the document must start at column 0', lines[0].n);
  const state = { lines, pos: 0 };
  const value = parseBlock(state, 0);
  if (state.pos < lines.length) throw new YamlError('unexpected indentation', lines[state.pos].n);
  return value;
}

/** Split a Markdown document into its `---` frontmatter and body. Returns null when absent. */
export function splitFrontmatter(text) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end === -1) return null;
  return { frontmatter: lines.slice(1, end).join('\n'), body: lines.slice(end + 1).join('\n') };
}

// ------------------------------------------------------------------------------------------
// JSON Schema (Draft 2020-12 subset) validator — fails closed on anything it cannot enforce
// ------------------------------------------------------------------------------------------

const SCHEMA_ANNOTATIONS = new Set(['$schema', '$id', '$comment', 'title', 'description', 'examples', 'default']);
const SCHEMA_ASSERTIONS = new Set([
  'type',
  'const',
  'enum',
  'required',
  'minProperties',
  'maxProperties',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  '$ref',
]);
const SCHEMA_SINGLE = new Set(['additionalProperties', 'propertyNames', 'items', 'not']);
const SCHEMA_MAP = new Set(['properties', '$defs']);
const SCHEMA_LIST = new Set(['allOf', 'anyOf', 'oneOf']);
const SCHEMA_TYPES = new Set(['string', 'integer', 'number', 'boolean', 'object', 'array', 'null']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function resolveRef(root, ref) {
  if (typeof ref !== 'string' || !(ref === '#' || ref.startsWith('#/'))) {
    throw new Error(`unsupported $ref "${ref}" (only local "#/..." pointers are supported)`);
  }
  let node = root;
  if (ref === '#') return node;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isPlainObject(node) || !Object.hasOwn(node, key)) throw new Error(`unresolvable $ref "${ref}"`);
    node = node[key];
  }
  return node;
}

const isCount = (v) => Number.isInteger(v) && v >= 0;
const isStringSet = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string') && new Set(v).size === v.length;
/** The value each assertion needs; validateNode() would skip or misread any other. "const" takes anything and resolveRef() judges "$ref". */
const SCHEMA_VALUES = Object.freeze({
  type: ['a type name or a non-empty array of different ones', (v) => typeof v === 'string' || (isStringSet(v) && v.length > 0)],
  enum: ['an array', Array.isArray],
  required: ['an array of different property names', isStringSet],
  uniqueItems: ['a boolean', (v) => typeof v === 'boolean'],
  pattern: ['a string', (v) => typeof v === 'string'],
  minimum: ['a finite number', Number.isFinite],
  maximum: ['a finite number', Number.isFinite],
  ...Object.fromEntries(['minProperties', 'maxProperties', 'minItems', 'maxItems', 'minLength', 'maxLength'].map((key) => [key, ['a non-negative integer', isCount]])),
});

/**
 * Throw if a schema uses a keyword this validator does not enforce, gives one a value of the wrong
 * type, or refers to something that is not such a schema itself. A schema must never promise a
 * constraint that silently does nothing. An annotation is inert unless a "$ref" leads into it.
 */
export function checkSchemaKeywords(schema) {
  const checked = new Map();
  checkSchemaNode(schema, schema, '#', checked);
  // A "$ref" back to itself through keywords that judge the same value would never finish. One
  // that passes through a property or an item is ordinary recursion and ends with the document.
  const done = new Set();
  const open = new Set();
  const follow = (node) => {
    if (!isPlainObject(node) || done.has(node)) return;
    if (open.has(node)) throw new Error(`${checked.get(node)}: a "$ref" cycle applies this schema to the same value forever`);
    open.add(node);
    if (node.$ref !== undefined) follow(resolveRef(schema, node.$ref));
    if (node.not !== undefined) follow(node.not);
    for (const key of SCHEMA_LIST) for (const sub of node[key] ?? []) follow(sub);
    open.delete(node);
    done.add(node);
  };
  for (const node of checked.keys()) follow(node);
}

function checkSchemaNode(schema, root, at, checked) {
  if (typeof schema === 'boolean') return;
  if (!isPlainObject(schema)) throw new Error(`${at}: a schema must be an object or a boolean`);
  if (checked.has(schema)) return;
  checked.set(schema, at);
  for (const [key, value] of Object.entries(schema)) {
    if (SCHEMA_ANNOTATIONS.has(key)) continue;
    if (SCHEMA_ASSERTIONS.has(key)) {
      const [wanted, valid] = SCHEMA_VALUES[key] ?? [];
      if (valid && !valid(value)) throw new Error(`${at}: "${key}" must be ${wanted}`);
      if (key === '$ref') checkSchemaNode(resolveRef(root, value), root, value, checked);
      if (key === 'pattern') new RegExp(value, 'u');
      if (key === 'type') {
        for (const t of [].concat(value)) {
          if (!SCHEMA_TYPES.has(t)) throw new Error(`${at}: unknown type "${t}"`);
        }
      }
      continue;
    }
    if (SCHEMA_SINGLE.has(key)) {
      checkSchemaNode(value, root, `${at}/${key}`, checked);
    } else if (SCHEMA_MAP.has(key)) {
      if (!isPlainObject(value)) throw new Error(`${at}: "${key}" must be an object`);
      for (const [name, sub] of Object.entries(value)) checkSchemaNode(sub, root, `${at}/${key}/${name}`, checked);
    } else if (SCHEMA_LIST.has(key)) {
      if (!Array.isArray(value) || value.length === 0) throw new Error(`${at}: "${key}" must be a non-empty array`);
      value.forEach((sub, i) => checkSchemaNode(sub, root, `${at}/${key}/${i}`, checked));
    } else {
      throw new Error(`${at}: unsupported JSON Schema keyword "${key}"`);
    }
  }
}

/**
 * Why a parsed schema file cannot be used, or []. A file must hold a non-empty object: a boolean is
 * a schema only inside another one, and an empty object constrains nothing.
 */
function schemaFileErrors(schema) {
  if (!isPlainObject(schema)) return [`the schema root must be an object, got ${jsonType(schema)}`];
  if (Object.keys(schema).length === 0) return ['the schema root is empty, so it constrains nothing'];
  try {
    checkSchemaKeywords(schema);
    return [];
  } catch (err) {
    return [err.message];
  }
}

function jsonType(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function typeMatches(v, t) {
  const actual = jsonType(v);
  return actual === t || (t === 'number' && actual === 'integer');
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (jsonType(a) !== jsonType(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (isPlainObject(a)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

export const ANY_OF_MISMATCH = 'must match at least one allowed shape';

function validateNode(v, s, root, at) {
  if (s === true) return [];
  if (s === false) return [`${at}: no value is allowed here`];
  const e = [];
  if (s.$ref !== undefined) e.push(...validateNode(v, resolveRef(root, s.$ref), root, at));
  if (s.type !== undefined) {
    const types = [].concat(s.type);
    if (!types.some((t) => typeMatches(v, t))) {
      e.push(`${at}: expected ${types.join(' or ')}, got ${jsonType(v)}`);
      return e;
    }
  }
  if (Object.hasOwn(s, 'const') && !deepEqual(v, s.const)) e.push(`${at}: must equal ${JSON.stringify(s.const)}`);
  if (s.enum !== undefined && !s.enum.some((x) => deepEqual(v, x))) {
    e.push(`${at}: must be one of ${JSON.stringify(s.enum)}`);
  }
  if (typeof v === 'string') {
    const length = [...v].length;
    if (s.minLength !== undefined && length < s.minLength) e.push(`${at}: must be at least ${s.minLength} characters`);
    if (s.maxLength !== undefined && length > s.maxLength) e.push(`${at}: must be at most ${s.maxLength} characters`);
    if (s.pattern !== undefined && !new RegExp(s.pattern, 'u').test(v)) e.push(`${at}: must match /${s.pattern}/`);
  }
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) e.push(`${at}: must be >= ${s.minimum}`);
    if (s.maximum !== undefined && v > s.maximum) e.push(`${at}: must be <= ${s.maximum}`);
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) e.push(`${at}: must have at least ${s.minItems} item(s)`);
    // Over the limit the entries are not looked at: comparing them all is what the limit prevents (DEC-252).
    const oversized = s.maxItems !== undefined && v.length > s.maxItems;
    if (oversized) e.push(`${at}: must have at most ${s.maxItems} item(s)`);
    if (!oversized && s.uniqueItems === true && v.some((x, i) => v.findIndex((y) => deepEqual(x, y)) !== i)) {
      e.push(`${at}: items must be unique`);
    }
    if (!oversized && s.items !== undefined) v.forEach((x, i) => e.push(...validateNode(x, s.items, root, `${at}[${i}]`)));
  }
  if (isPlainObject(v)) {
    const keys = Object.keys(v);
    for (const req of s.required ?? []) {
      if (!Object.hasOwn(v, req)) e.push(`${at}: missing required property "${req}"`);
    }
    if (s.minProperties !== undefined && keys.length < s.minProperties) {
      e.push(`${at}: must have at least ${s.minProperties} properties`);
    }
    const oversized = s.maxProperties !== undefined && keys.length > s.maxProperties;
    if (oversized) {
      e.push(`${at}: must have at most ${s.maxProperties} properties`);
    }
    const props = s.properties ?? {};
    for (const key of oversized ? [] : keys) {
      const child = `${at}.${key}`;
      if (s.propertyNames !== undefined) {
        const nameErrors = validateNode(key, s.propertyNames, root, child);
        if (nameErrors.length) e.push(`${child}: invalid property name (${nameErrors.join('; ')})`);
      }
      if (Object.hasOwn(props, key)) e.push(...validateNode(v[key], props[key], root, child));
      else if (s.additionalProperties === false) e.push(`${child}: unknown property`);
      else if (s.additionalProperties !== undefined) e.push(...validateNode(v[key], s.additionalProperties, root, child));
    }
  }
  for (const sub of s.allOf ?? []) e.push(...validateNode(v, sub, root, at));
  if (s.anyOf !== undefined && !s.anyOf.some((sub) => validateNode(v, sub, root, at).length === 0)) {
    e.push(`${at}: ${ANY_OF_MISMATCH}`);
  }
  if (s.oneOf !== undefined && s.oneOf.filter((sub) => validateNode(v, sub, root, at).length === 0).length !== 1) {
    e.push(`${at}: must match exactly one allowed shape`);
  }
  if (s.not !== undefined && validateNode(v, s.not, root, at).length === 0) e.push(`${at}: matches a forbidden shape`);
  return e;
}

/** Validate `value` against `schema`. Returns a list of human-readable errors (empty when valid). */
export function validateSchema(value, schema) {
  checkSchemaKeywords(schema);
  return validateNode(value, schema, schema, '$');
}

// ------------------------------------------------------------------------------------------
// Globs
// ------------------------------------------------------------------------------------------

/**
 * Compile a repo-relative glob. `*` and `?` stay inside one path segment; a `**` segment spans
 * any number of directories (and, as the last segment, everything beneath the prefix).
 */
export function globToRegExp(glob) {
  if (typeof glob !== 'string' || glob === '' || /[\s\\]/.test(glob) || glob.startsWith('/')) {
    throw new Error(`invalid glob "${glob}" (repo-relative, no whitespace, no backslashes)`);
  }
  const segments = glob.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) {
    throw new Error(`invalid glob "${glob}" (empty, "." or ".." segment)`);
  }
  // A wildcard with another one after it takes the shortest text that reaches what stands between
  // them. That loses no match, because it leaves the most for the rest, and it is never tried again
  // (a lookahead with its back-reference is atomic), so several wildcards cannot multiply the time.
  let groups = 0;
  const nearest = (wildcard, source) => {
    groups += 1;
    return `(?=(?<g${groups}>${wildcard}?${source}))\\k<g${groups}>`;
  };
  const segmentSource = (segment) => {
    const texts = segment.split(/\*+/).map((text) => text.replace(/[.+^${}()|[\]]/g, '\\$&').replace(/\?/g, '[^/]'));
    if (texts.length === 1) return texts[0];
    return `${texts[0]}${texts.slice(1, -1).map((text) => nearest('[^/]*', text)).join('')}[^/]*${texts.at(-1)}`;
  };
  const directories = '(?:[^/]*/)*';
  const runs = [[]]; // The segments between the "**" segments.
  for (const segment of segments) {
    if (segment === '**') runs.push([]);
    else runs.at(-1).push(segmentSource(segment));
  }
  const [head, ...rest] = runs;
  const tail = rest.pop();
  const lead = head.map((source) => `${source}/`).join('');
  if (tail === undefined) return new RegExp(`^${head.join('/')}$`);
  const between = rest.filter((run) => run.length > 0).map((run) => nearest(directories, run.map((source) => `${source}/`).join('')));
  return new RegExp(`^${lead}${between.join('')}${tail.length === 0 ? '[^]+' : `${directories}${tail.join('/')}`}$`);
}

// ------------------------------------------------------------------------------------------
// Markdown helpers
// ------------------------------------------------------------------------------------------

/** How far a line is indented, with a tab counted as four spaces. */
const indentOf = (line) => /^[ \t]*/.exec(line)[0].replace(/\t/g, '    ').length;

/**
 * The lines of a Markdown document as `{ line, kind }`. `kind` is "fence" inside a fenced code block
 * (its fence lines included), "comment" inside an HTML comment that starts a line, or "text". A
 * fenced block ends at a bare fence of the character that opened it, at least as long and not
 * indented as code; a comment ends with the line that holds "-->"; both may run to the end of the
 * document. Every document scan uses this, so they agree about what is an example. Any indentation
 * may open a fenced block, because a list item indents it.
 */
function markdownLines(text) {
  let fence = null;
  let comment = false;
  return text.split(/\r\n?|\n/).map((line) => {
    if (fence === null && (comment || /^ {0,3}<!--/.test(line))) {
      comment = !line.includes('-->');
      return { line, kind: 'comment' };
    }
    const f = /^[ \t]*(`{3,}(?=[^`]*$)|~{3,})(.*)$/.exec(line);
    if (fence === null) {
      if (f) fence = { char: f[1][0], length: f[1].length, indent: indentOf(line) };
      return { line, kind: f ? 'fence' : 'text' };
    }
    if (f && f[1][0] === fence.char && f[1].length >= fence.length && f[2].trim() === '' && indentOf(line) <= fence.indent + 3) fence = null;
    return { line, kind: 'fence' };
  });
}

/** A list item or heading, which starts a new block wherever it stands in a quotation or a comment. */
const BLOCK_START = /^(?:[-*+]|\d{1,9}[.)]|#{1,6})(?:[ \t]|$)/;

/**
 * Adds to each line of markdownLines() the level-2 heading it completes, if any: `{ text, form, lines }`
 * with form "plain" ("## " at the start of the line), "indented" (up to three spaces, or inside a
 * list item) or "underlined" (a paragraph of `lines` lines above a row of "-"). Quoted headings are
 * not headings of the document. `joins` tells that a reader sees the line as the continuation of the
 * one before it, and `words` is the line without quotation marks. The lines of a comment join too:
 * whoever reads the file itself reads them as text. Lines of code never do.
 */
function outlineLines(text) {
  const items = []; // The columns where the content of each open list item starts, outermost first.
  let paragraph = null;
  let quote = false; // Whether the line above is quoted text, which this line can continue.
  let comment = false; // Whether the line above is text in a comment.
  return markdownLines(text).map(({ line, kind }) => {
    const plain = { line, kind, heading: null, joins: false, words: line };
    if (kind !== 'text' || line.trim() === '') {
      const joins = kind === 'comment' && comment && line.trim() !== '' && !BLOCK_START.test(line.trim());
      paragraph = null;
      quote = false;
      comment = kind === 'comment' && line.trim() !== '' && !line.includes('-->');
      return { ...plain, joins };
    }
    comment = false;
    let rest = line.trim();
    let column = indentOf(line);
    // The columns only grow, so halving finds the depth; counting would cost every line the whole list.
    let depth = 0;
    for (let above = items.length; depth < above; ) {
      const middle = (depth + above) >> 1;
      if (items[middle] <= column) depth = middle + 1;
      else above = middle;
    }
    // A line left of the open item's content ends the item, unless it goes on with its paragraph.
    const inside = depth === items.length;
    if (paragraph === null) items.length = depth;
    if (column - (items[depth - 1] ?? 0) > 3) {
      paragraph?.push(rest);
      return { ...plain, joins: paragraph !== null || quote };
    }
    if (paragraph && inside && /^(?:-+|=+)$/.test(rest)) {
      const heading = { text: paragraph.join(' '), form: 'underlined', lines: paragraph.length };
      paragraph = null;
      return rest[0] === '-' ? { ...plain, heading } : plain;
    }
    if (/^([-*_])(?:[ \t]*\1){2,}$/.test(rest)) {
      items.length = depth;
      paragraph = null;
      quote = false;
      return plain;
    }
    for (;;) {
      // Inside a paragraph only a bullet or the number 1 starts a list; "2. " is then a line of text.
      const marker = (paragraph && inside ? /^(?:[-*+]|1[.)])[ \t]+(?=\S)/ : /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/).exec(rest);
      if (!marker) break;
      if (paragraph) items.length = depth;
      paragraph = null;
      quote = false;
      column += Math.max(marker[0].length, 2);
      items.push(column);
      rest = rest.slice(marker[0].length);
    }
    const heading = /^(#{1,6})(?:[ \t](.*))?$/.exec(rest);
    if (rest.startsWith('>')) {
      if (paragraph) items.length = depth;
      paragraph = null;
      const words = rest.replace(/^(?:>[ \t]*)+/, '');
      const joins = quote && words !== '' && !BLOCK_START.test(words);
      quote = words !== '' && !/^#{1,6}[ \t]/.test(words);
      return { ...plain, joins, words };
    }
    if (heading) {
      if (paragraph) items.length = depth;
      paragraph = null;
      quote = false;
      if (heading[1] !== '##') return plain;
      return { ...plain, heading: { text: heading[2] ?? '', form: line.startsWith('##') ? 'plain' : 'indented', lines: 0 } };
    }
    const joins = paragraph !== null || quote;
    if (paragraph) paragraph.push(rest);
    else if (!quote && rest !== '') paragraph = [rest];
    return { ...plain, joins };
  });
}

/**
 * Level-2 sections of a Markdown body, with the `form` its heading is written in (outlineLines()).
 * Fenced code is content but holds no heading; an HTML comment is neither.
 */
export function parseSections(body) {
  const sections = [];
  let current = null;
  for (const { line, kind, heading } of outlineLines(body)) {
    if (heading) {
      // The lines above an underline were read as content of the section before it.
      if (heading.lines > 0) current?.lines.splice(-heading.lines);
      current = { heading: heading.text, form: heading.form, lines: [] };
      sections.push(current);
    } else if (current && kind !== 'comment') current.lines.push(line);
  }
  return sections.map((s) => ({ heading: s.heading, form: s.form, content: s.lines.join('\n').trim() }));
}

/**
 * A line as a reader sees it, for the model-name scan: typographic hyphens and dashes become "-",
 * invisible characters go, and so do whole runs of emphasis, strikethrough and code-span markers.
 * A dash between spaces is sentence punctuation, a "*" between spaces is a bullet or an operator,
 * and a "_" inside a word belongs to the word, so those stay.
 */
function plainLine(line) {
  return line
    .replace(/(?<!\s)[\u2010-\u2015\u2212]|[\u2010-\u2015\u2212](?!\s)/g, '-')
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/`+|~~+|\*+/g, (run, at, all) => (run[0] === '*' && /^\s?$/.test(all[at - 1] ?? '') && /^\s?$/.test(all[at + run.length] ?? '') ? run : ''))
    .replace(/_+/g, (run, at, all) => (/[a-z0-9]/i.test(all[at - 1] ?? '') && /[a-z0-9]/i.test(all[at + run.length] ?? '') ? run : ''));
}

/**
 * Concrete model names found in `text`: `[{ line, match }]`. A name may wrap across the lines of one
 * paragraph; it is then reported once, at the line where it starts.
 */
export function findModelNames(text, extraNames = []) {
  const hits = [];
  const extras = extraNames
    .filter((n) => typeof n === 'string' && n.trim() !== '')
    .map((name) => ({ label: `bound in profiles/ as "${name}"`, matchers: nameMatchers(name) }));
  const names = [...MODEL_NAME_PATTERNS.map(({ re, label }) => ({ label, matchers: [re] })), ...extras];
  const seen = new Set();
  const hit = (line, found, label) => {
    if (seen.has(`${line} ${label}`)) return;
    seen.add(`${line} ${label}`);
    hits.push({ line, match: `${found.split('\n').map((part) => part.trim()).join(' ')} (${label})` });
  };
  const lines = outlineLines(text);
  lines.forEach(({ line }, i) => {
    const plain = plainLine(line);
    for (const { label, matchers } of names) {
      const m = matchers.map((re) => re.exec(line) ?? re.exec(plain)).find(Boolean);
      if (m) hit(i + 1, m[0], label);
    }
  });
  const everywhere = names.map(({ label, matchers }) => ({ label, matchers: matchers.map((re) => new RegExp(re.source, 'gi')) }));
  for (let from = 0, to; from < lines.length; from = to) {
    to = from + 1;
    while (to < lines.length && lines[to].joins) to += 1;
    if (to === from + 1) continue;
    const words = lines.slice(from, to).map((l) => l.words);
    for (const paragraph of [words.join('\n'), words.map(plainLine).join('\n')]) {
      for (const { label, matchers } of everywhere) {
        for (const re of matchers) {
          let line = from + 1;
          let counted = 0;
          for (const m of paragraph.matchAll(re)) {
            if (!m[0].includes('\n')) continue;
            line += paragraph.slice(counted, m.index).split('\n').length - 1;
            counted = m.index;
            hit(line, m[0], label);
          }
        }
      }
    }
  }
  return hits.sort((a, b) => a.line - b.line);
}

/**
 * Inline code spans of a Markdown document. Fenced code blocks are skipped, and a span may wrap
 * across lines but never across a blank line, so backticks are paired within one paragraph.
 */
function inlineCodeSpans(text) {
  const kept = markdownLines(text).map(({ line, kind }) => (kind === 'fence' ? '' : line));
  const spans = [];
  for (const paragraph of kept.join('\n').split(/\n[ \t]*\n/)) {
    for (const m of paragraph.matchAll(/`([^`]+)`/g)) spans.push(m[1]);
  }
  return spans;
}

/** `text` without the run of `chars` it ends with. A pattern for this rescans every run that is not at the end. */
function trimTrailing(text, chars) {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

/** path.posix.normalize(), which itself takes quadratic time for a long run of "../". */
function normalizePath(text) {
  const rooted = text.startsWith('/');
  const kept = [];
  for (const segment of text.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment !== '..') kept.push(segment);
    else if (kept.length > 0 && kept.at(-1) !== '..') kept.pop();
    else if (!rooted) kept.push(segment);
  }
  const joined = kept.join('/') || (rooted ? '' : '.');
  return `${rooted ? '/' : ''}${joined}${text.endsWith('/') && (kept.length > 0 || !rooted) ? '/' : ''}`;
}

/**
 * Repo-relative paths a document refers to. Only inline code spans count: prose such as
 * "engineering/product decisions" and examples inside fenced blocks are not references.
 * Placeholders, globs and runtime paths are skipped.
 */
export function extractPathRefs(text) {
  const refs = new Set();
  for (const span of inlineCodeSpans(text)) {
    for (const m of span.matchAll(/[A-Za-z0-9_.~<>*?{}$\/-]+/g)) {
      // "./x" names what x names; under "./" a "~" is an ordinary character, not the home directory.
      let token = trimTrailing(m[0], '.,;:').replace(/^(?:\.\/+)+(?!~)/, '');
      if (!token.includes('/')) {
        if (/^(?:verify|rc-state|rc-receipt|rc-log|rc-cli)\.mjs$/.test(token)) refs.add(`scripts/${token}`);
        continue;
      }
      if (token.startsWith('~/.rcstack/dist/')) {
        // dist holds rules/, defaults/profiles/, contracts/, scripts/ and skills/, nothing else.
        // The first segment decides: a path into anything else is broken even when its later
        // segments are placeholders, and ".." may not be used to climb out of an installed tree.
        const rest = normalizePath(token.slice('~/.rcstack/dist/'.length));
        const first = rest.split('/')[0];
        if (rest === '.' || /[<>*?{}$~]/.test(first)) continue;
        const installed = /^(?:rules|contracts|scripts|skills)(?:\/|$)/.test(rest)
          || /^defaults(?:\/?$|\/profiles(?:\/|$))/.test(rest)
          || /^defaults\/[^/]*[<>*?{}$~]/.test(rest)
          || /^bin(?:\/?$|\/rcstack$)/.test(rest);
        if (first === '..' || !installed) {
          refs.add(token);
          continue;
        }
        if (/^(?:defaults|bin)\/?$/.test(rest)) continue;
        token = rest === 'bin/rcstack' ? 'adapters/rcstack.sh' : rest.replace(/^defaults\/profiles/, 'profiles');
      } else if (token.startsWith('~')) {
        continue;
      }
      if (/[<>*?{}$~]/.test(token)) continue;
      token = trimTrailing(token, '/');
      if (/^(?:engineering|study|research)\/[a-z0-9-]+$/.test(token)) {
        refs.add(`skills/rc-router/playbooks/${token}.md`);
      } else if (/^(?:skills|contracts|scripts|profiles|rules|adapters|tests|docs|specs)\//.test(token)) {
        refs.add(token);
      }
    }
  }
  return [...refs].sort();
}

// ------------------------------------------------------------------------------------------
// Profile checks
// ------------------------------------------------------------------------------------------

function bindingModels(binding, slots) {
  const out = [];
  for (const slot of slots) {
    const ref = slot === 'primary' ? binding : binding?.[slot];
    if (isPlainObject(ref) && typeof ref.model === 'string') out.push({ slot, model: ref.model });
  }
  return out;
}

/** Cross-entry invariants JSON Schema cannot express. Call only on a schema-valid profile. */
export function checkProfileInvariants(profile) {
  const errors = [];
  const caps = profile.capabilities;
  const matrix = profile.review_matrix;
  const entries = Object.entries(matrix).filter(([key]) => key !== 'default_fallback');

  if (profile.profile !== `rcstack-${profile.domain}`) {
    errors.push(`profile "${profile.profile}" does not match domain "${profile.domain}"`);
  }

  // reviewer != builder, judged on model identity: "<Name>" and "<name-as-catalog-id>" are one model.
  const builderModels = new Map();
  for (const cap of BUILDER_CAPABILITIES) {
    for (const { slot, model } of bindingModels(caps[cap], ['primary', 'secondary', 'fallback'])) {
      // Every spelling is kept: sameModel is not transitive, so one spelling cannot stand for another.
      if (!builderModels.has(model)) builderModels.set(model, `capabilities.${cap}.${slot}`);
    }
  }
  entries.forEach(([builder], i) => {
    const twin = entries.slice(0, i).find(([other]) => sameModel(other, builder));
    if (twin) errors.push(`review_matrix lists the same builder model twice: "${twin[0]}" and "${builder}"`);
  });
  const fallback = matrix.default_fallback;
  for (const [model, where] of builderModels) {
    const matches = entries.filter(([builder]) => sameModel(builder, model));
    if (matches.length === 0) errors.push(`review_matrix has no entry for builder model "${model}" (bound at ${where})`);
    if (matches.length > 1) {
      errors.push(`builder model "${model}" (bound at ${where}) matches more than one review_matrix entry: ${matches.map(([builder]) => `"${builder}"`).join(', ')}`);
    }
    // A reviewer that matches the key itself is reported once, by the loop over the entries below.
    for (const [builder, entry] of matches) {
      for (const [slot, reviewer] of Object.entries({ primary: entry.primary, tier1_primary: entry.tier1_primary, fallback: entry.fallback ?? fallback })) {
        if (reviewer === undefined || sameModel(reviewer, builder) || !sameModel(reviewer, model)) continue;
        errors.push(`reviewer == builder: review_matrix["${builder}"].${slot} is "${reviewer}", the builder bound at ${where}`);
      }
    }
  }
  for (const [builder, entry] of entries) {
    const effectiveFallback = entry.fallback ?? fallback;
    if (sameModel(entry.primary, builder)) errors.push(`reviewer == builder: review_matrix["${builder}"].primary`);
    if (entry.tier1_primary !== undefined && sameModel(entry.tier1_primary, builder)) {
      errors.push(`reviewer == builder: review_matrix["${builder}"].tier1_primary`);
    }
    if (sameModel(effectiveFallback, builder)) errors.push(`reviewer == builder: review_matrix["${builder}"].fallback`);
    if (sameModel(entry.primary, effectiveFallback)) {
      errors.push(`review_matrix["${builder}"]: primary and fallback reviewer are the same model`);
    }
  }
  // default_fallback may be a builder model (DEC-024); effectiveFallback above guarantees every
  // builder entry (in both consolidated 2.0 and legacy 1.0 profiles) resolves to a non-self,
  // non-duplicate fallback reviewer.

  // exclusive bindings serve one capability only and never review.
  for (const [cap, binding] of Object.entries(caps)) {
    if (binding.exclusive !== true) continue;
    for (const [other, otherBinding] of Object.entries(caps)) {
      if (other === cap) continue;
      const slots = ['primary', 'secondary', 'fallback', 'paired', 'companion'];
      if (bindingModels(otherBinding, slots).some((b) => sameModel(b.model, binding.model))) {
        errors.push(`capabilities.${cap} is exclusive but "${binding.model}" is also bound under capabilities.${other}`);
      }
    }
    const inMatrix = entries.flatMap(([builder, entry]) => [builder, entry.primary, entry.tier1_primary, entry.fallback]);
    if ([...inMatrix, fallback].some((model) => model !== undefined && sameModel(model, binding.model))) {
      errors.push(`capabilities.${cap} is exclusive but "${binding.model}" appears in review_matrix`);
    }
  }

  // Tier 2-3 floor: every gate. A profile may switch a gate on for a lower tier, never off for these.
  for (const tier of ['2', '3']) {
    for (const { flag: gate } of TIER_GATES) {
      if (profile.risk_tiers[tier][gate] !== true) {
        errors.push(`risk_tiers["${tier}"].${gate} must be true (Tier 2-3 floor)`);
      }
    }
  }

  // Tier 1 always verifies. The one exemption belongs to a playbook (DEC-018), never to a profile.
  if (profile.risk_tiers['1'].require_verify !== true) {
    errors.push('risk_tiers["1"].require_verify must be true (only study/socratic-session at its default Tier 1/A0 is exempt, and it needs no profile change)');
  }

  for (const pattern of profile.tier3_path_patterns) {
    try {
      globToRegExp(pattern);
    } catch (err) {
      errors.push(`tier3_path_patterns: ${err.message}`);
    }
  }

  return [...errors, ...profileModelNames(profile).flatMap(modelNameCharacterErrors), ...profilePortabilityErrors(profile)];
}

/**
 * A profile binds model names in printable ASCII only, as the receipt gate admits them. A look-alike
 * letter, a foreign prefix or an invisible character could otherwise pass a model off as its own reviewer.
 */
function modelNameCharacterErrors(name) {
  const [character] = /[^\x20-\x7e]/u.exec(name) ?? [];
  if (character === undefined) return [];
  const code = character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
  return [`model name "${name}" contains "${character}" (U+${code}), which is outside printable ASCII`];
}

// Portable descriptors only: nothing machine-specific may be checked in or seeded.
function profilePortabilityErrors(profile) {
  const errors = [];
  (function scan(node, at) {
    if (Array.isArray(node)) node.forEach((x, i) => scan(x, `${at}[${i}]`));
    else if (isPlainObject(node)) {
      for (const [key, value] of Object.entries(node)) {
        if (/provider[_-]?instance/i.test(key)) errors.push(`${at}.${key}: machine-specific provider instance ids are not portable`);
        if (UUID.test(key)) errors.push(`${at}.${key}: machine-specific UUIDs are not portable`);
        scan(value, `${at}.${key}`);
      }
    } else if (typeof node === 'string' && UUID.test(node)) {
      errors.push(`${at}: machine-specific UUIDs are not portable`);
    }
  })(profile, '$');

  return errors;
}

/** Parse + schema-validate + invariant-check one profile document. */
export function checkProfileText(text, schema) {
  let profile;
  try {
    profile = parseYaml(text);
  } catch (err) {
    return { profile: null, errors: [`YAML: ${err.message}`] };
  }
  const errors = validateSchema(profile, schema);
  if (errors.length === 0) errors.push(...checkProfileInvariants(profile));
  return { profile: errors.length === 0 ? profile : null, errors };
}

/** Check a routing file and expand it to the logical profiles consumed by rcstack. */
export function checkProfileDocument(text, schema) {
  let document;
  try {
    document = parseYaml(text);
  } catch (err) {
    return { profiles: {}, errors: [`YAML: ${err.message}`] };
  }
  if (document?.schema_version !== '2.0') {
    const errors = validateSchema(document, schema);
    if (errors.length === 0) errors.push(...checkProfileInvariants(document));
    return { profiles: errors.length === 0 ? { [document.profile]: document } : {}, errors };
  }
  if (!schema?.$defs?.main_profile) return { profiles: {}, errors: ['schema has no consolidated profile definition'] };
  const errors = validateNode(document, schema.$defs.main_profile, schema, '$');
  errors.push(...profilePortabilityErrors(document.models));
  if (errors.length === 0) errors.push(...Object.values(document.models).flatMap(({ model }) => modelNameCharacterErrors(model)));
  if (errors.length > 0) return { profiles: {}, errors };

  const resolve = (alias, at) => {
    if (Object.hasOwn(document.models, alias)) return document.models[alias];
    errors.push(`${at}: unknown model alias "${alias}"`);
    return {};
  };
  const bindings = (values, at) => Object.fromEntries(Object.entries(values).map(([capability, value]) => {
    const here = `${at}.${capability}`;
    const { primary, exclusive, ...chain } = value;
    const binding = { ...resolve(primary, `${here}.primary`) };
    for (const [slot, alias] of Object.entries(chain)) binding[slot] = resolve(alias, `${here}.${slot}`);
    if (exclusive !== undefined) binding.exclusive = exclusive;
    return [capability, binding];
  }));

  const common = bindings(document.capabilities, '$.capabilities');
  const fallback = resolve(document.review_matrix.default_fallback, '$.review_matrix.default_fallback').model;
  const reviewers = new Map([['default_fallback', fallback]]);
  for (const [builder, entry] of Object.entries(document.review_matrix)) {
    if (builder === 'default_fallback') continue;
    const at = `$.review_matrix.${builder}`;
    const name = resolve(builder, at).model;
    const expanded = { fallback };
    for (const [slot, alias] of Object.entries(entry)) expanded[slot] = resolve(alias, `${at}.${slot}`).model;
    if (reviewers.has(name)) errors.push(`${at}: duplicate reviewer matrix key "${name}"`);
    reviewers.set(name, expanded);
  }

  const profiles = {};
  for (const domain of DOMAINS) {
    const selected = document.domains[domain];
    const profile = {
      schema_version: '1.0',
      profile: selected.profile_id,
      domain,
      description: selected.description,
      invariants: document.invariants,
      tier3_path_patterns: document.tier3_path_patterns,
      capabilities: { ...common, ...bindings(selected.capabilities, `$.domains.${domain}.capabilities`) },
      review_matrix: Object.fromEntries(reviewers),
      risk_tiers: Object.fromEntries(Object.entries(document.risk_tiers).map(([tier, policy]) => [
        tier, { ...policy, default_capabilities: selected.default_capabilities[tier] },
      ])),
    };
    const domainErrors = validateSchema(profile, schema);
    if (domainErrors.length === 0) domainErrors.push(...checkProfileInvariants(profile));
    errors.push(...domainErrors.map((message) => `${domain}: ${message}`));
    profiles[profile.profile] = profile;
  }
  return { profiles: errors.length === 0 ? profiles : {}, errors };
}

/** Every concrete model name a profile binds or lists as a reviewer. */
export function profileModelNames(profile) {
  const names = new Set();
  for (const binding of Object.values(profile.capabilities ?? {})) {
    for (const { model } of bindingModels(binding, ['primary', 'secondary', 'fallback', 'paired', 'companion'])) {
      names.add(model);
    }
  }
  for (const [key, entry] of Object.entries(profile.review_matrix ?? {})) {
    if (key === 'default_fallback') {
      names.add(entry);
      continue;
    }
    names.add(key);
    for (const slot of ['primary', 'tier1_primary', 'fallback']) if (entry?.[slot]) names.add(entry[slot]);
  }
  return [...names].filter((n) => typeof n === 'string');
}

// ------------------------------------------------------------------------------------------
// Reporting + filesystem helpers
// ------------------------------------------------------------------------------------------

export class Report {
  constructor() {
    this.results = [];
  }

  /** Record one check. `errors` is a list of failure reasons; empty means pass. */
  check(name, errors) {
    const list = (Array.isArray(errors) ? errors : [errors]).filter(Boolean).map(String);
    this.results.push({ name, ok: list.length === 0, errors: list });
    return list.length === 0;
  }

  get failures() {
    return this.results.filter((r) => !r.ok);
  }

  get ok() {
    return this.failures.length === 0;
  }
}

/**
 * Paths the current runVerify() could not inspect, with the reason, or null outside a run. A failed
 * read is not an absent file: the helpers below still return null for it, and the run then fails.
 */
let unreadable = null;

function lstat(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') unreadable?.set(p, err.message);
    return null;
  }
}

/**
 * The absolute path a caller's argument selects. path.resolve() folds ".." as text, but after a
 * linked directory the filesystem goes to the parent of the link's target, so everything up to the
 * last ".." is resolved the way the filesystem walks it. What follows keeps its links, so a link at
 * the end is still seen as one. Where both readings agree the plain spelling is kept. Throws when
 * the part before ".." does not exist.
 */
function selectedPath(arg) {
  const up = /^(?:.*\/)?\.\.(?=\/|$)/s.exec(arg)?.[0];
  if (up === undefined) return path.resolve(arg);
  let physical;
  try {
    physical = fs.realpathSync.native(up);
  } catch (err) {
    throw new Error(`"${arg}" cannot be resolved: ${err.message}`);
  }
  const folded = path.resolve(up);
  const agree = fs.existsSync(folded) && fs.realpathSync.native(folded) === physical;
  return path.resolve(agree ? folded : physical, `.${arg.slice(up.length)}`);
}

/**
 * What `rel` is, looking only at real entries inside `root`: 'file', 'directory', or null. Every
 * component on the way must be a real directory, so nothing reached through a symbolic link
 * counts, and neither does a link, pipe, socket or device at the end of the path. A path that git
 * ignores and does not track, or that sits inside such a directory, is null too: an ignore rule
 * can never excuse a required entry, which is then reported missing. Only a check of a forbidden
 * entry passes `evenIfIgnored`, because being ignored must not hide that entry either.
 */
function entryKind(root, rel, { evenIfIgnored = false } = {}) {
  const segments = String(rel).split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return null;
  let current = root;
  for (let i = 0; i < segments.length; i += 1) {
    if (!evenIfIgnored && isIgnored(root, segments.slice(0, i + 1).join('/'))) return null;
    current = path.join(current, segments[i]);
    const st = lstat(current);
    if (!st) return null;
    if (i === segments.length - 1) return st.isFile() ? 'file' : st.isDirectory() ? 'directory' : null;
    if (!st.isDirectory()) return null;
  }
  return null;
}

function isFile(root, rel, options) {
  return entryKind(root, rel, options) === 'file';
}

function isDir(root, rel) {
  return entryKind(root, rel) === 'directory';
}

/**
 * The text of a regular file inside `root`, or null. It never opens anything else: reading a pipe
 * would block forever, and following a link would read a file from outside the checkout. Like
 * entryKind(), it treats an ignored, untracked path as absent unless `evenIfIgnored` is set. A
 * regular file that cannot be read is null too, and fails the run.
 */
function read(root, rel, options) {
  if (!isFile(root, rel, options)) return null;
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch (err) {
    unreadable?.set(path.join(root, rel), err.message);
    return null;
  }
}

/** Environment variables that point git at another repository; a hook or wrapper may have set them. */
const GIT_LOCATION_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX'];
/** Configuration passed in the environment itself, which can name an excludes file that no configuration file mentions. */
const GIT_INJECTED_CONFIG = /^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/;

/**
 * Whether each part of `rel` is the name of exactly one entry of its directory. Bytes that are not
 * valid UTF-8 all decode to U+FFFD, so two entries can share a decoded name; a directory whose own
 * name has such bytes cannot be opened by its decoded name, and counts as ambiguous.
 */
function namesOneEntry(dir, rel) {
  const segments = rel.split('/').filter(Boolean);
  try {
    return segments.every((name, i) => fs.readdirSync(path.join(dir, ...segments.slice(0, i))).filter((entry) => entry === name).length === 1);
  } catch {
    return false;
  }
}

/**
 * The paths under `dir` that git ignores and does not track, relative to `dir`; an ignored
 * directory is one entry ending in "/". Git decides, so every ignore source it honours counts
 * (`.gitignore`, `.git/info/exclude`, the user's excludes file) and none is parsed here. The
 * environment is no such source: a location or setting it injects is dropped. A
 * tracked file is never in the set, even when an ignore pattern matches it: only untracked paths
 * are listed. A name that could also stand for another entry is left out, so it hides nothing.
 * Outside a git worktree, or when git fails for any reason, the set is empty, which
 * means nothing is skipped and every path is judged.
 */
export function gitIgnoredPaths(dir) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !GIT_LOCATION_ENV.includes(key) && !GIT_INJECTED_CONFIG.test(key)));
  // core.fsmonitor can name a program; listing files must never run one.
  const args = ['-c', 'core.fsmonitor=false', '-C', dir, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'];
  const res = spawnSync('git', args, { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
  if (res.error || res.status !== 0) return new Set();
  return new Set(res.stdout.split('\0').filter((rel) => rel !== '' && (!rel.includes('\ufffd') || namesOneEntry(dir, rel))));
}

/** Ignored-path sets of the repositories being verified, keyed by root. Set and cleared by runVerify(). */
const IGNORED = new Map();

function isIgnored(root, rel) {
  const set = IGNORED.get(root);
  return set !== undefined && (set.has(rel) || set.has(`${rel}/`));
}

/** Whether `rel` or any directory on the way to it is ignored (git collapses an ignored directory to one entry). */
function isIgnoredPath(root, rel) {
  const segments = String(rel).split('/');
  return segments.some((_, i) => isIgnored(root, segments.slice(0, i + 1).join('/')));
}

/**
 * The entries of a real directory inside `root` (or of `root` itself), or null. A directory
 * reached through a symbolic link is never listed: its files live outside the checkout, and
 * judging them would let outside content pass a check or show up in the report. Entries that git
 * ignores are left out unless the run asked for them (`--include-ignored`). A directory that
 * cannot be listed fails the run.
 */
function listDir(root, rel) {
  if (rel !== '' && !isDir(root, rel)) return null;
  try {
    return fs
      .readdirSync(path.join(root, rel), { withFileTypes: true })
      .filter((ent) => !isIgnored(root, rel ? `${rel}/${ent.name}` : ent.name));
  } catch (err) {
    unreadable?.set(path.join(root, rel), err.message);
    return null;
  }
}

/**
 * Every entry of the owned tree: the root files, the owned directories, and all they contain
 * (repo-relative). Custom top-level entries are not walked. Symlinks are reported, never followed.
 */
function walk(root, rel = '', out = []) {
  for (const ent of listDir(root, rel) ?? []) {
    if (rel === '' && !OWNED_DIRS.includes(ent.name) && !ROOT_FILES.includes(ent.name)) continue;
    const p = rel ? `${rel}/${ent.name}` : ent.name;
    out.push({ path: p, ent });
    if (ent.isDirectory()) walk(root, p, out);
  }
  return out;
}

/** Fail unless `rel` is a directory containing exactly `expected`; `kind` is 'file', 'directory' or null (any). */
function exactEntries(root, rel, expected, kind) {
  const entries = listDir(root, rel);
  if (!entries) {
    // An ignored, untracked directory counts as absent, like any other ignored path.
    const present = lstat(path.join(root, rel)) && !isIgnoredPath(root, rel);
    return [present ? `${rel} exists but is not a real directory` : `${rel}/ is missing`];
  }
  const errors = [];
  const names = entries.map((e) => e.name);
  for (const want of expected) {
    const ent = entries.find((e) => e.name === want);
    if (!ent) errors.push(`${rel}/${want} is missing`);
    else if (kind === 'file' && !ent.isFile()) errors.push(`${rel}/${want} is not a regular file`);
    else if (kind === 'directory' && !ent.isDirectory()) errors.push(`${rel}/${want} is not a directory`);
  }
  for (const name of names) {
    if (!expected.includes(name)) errors.push(`${rel}/${name} is not part of the system spec's tree`);
  }
  return errors;
}

// ------------------------------------------------------------------------------------------
// Slice 1 — foundation
// ------------------------------------------------------------------------------------------

/** The one file every spec directory holds. */
export const SPEC_FILE = 'spec.md';
const SPEC_DIR_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Validate a feature-local specs tree (system spec section 1.D). `dir` is the specs directory itself
 * and `label` is how messages name it. Every directory in the tree is a spec directory: it holds
 * a non-empty `spec.md`, so a sub-spec always sits inside its parent spec's directory. Any other
 * regular file may sit beside a `spec.md`. Only the shape of the tree is judged: deciding what a
 * document says would take a Markdown parser, and a validator that misreads prose is worse than
 * one that does not read it. `ignored` is a gitIgnoredPaths() set relative to `dir`; those entries
 * are skipped as if they were absent.
 */
export function checkSpecsTree(dirArg, label = 'specs', { ignored = new Set() } = {}) {
  if (typeof dirArg !== 'string' || dirArg === '') return [`${label}/ does not exist`];
  // Normalize the path first: a trailing "/" or "/." would make lstat follow a symlinked specs
  // directory instead of seeing the link.
  let dir;
  try {
    dir = selectedPath(dirArg);
  } catch (err) {
    return [err.message];
  }
  const top = lstat(dir);
  if (!top) return [`${label}/ does not exist`];
  if (!top.isDirectory()) return [`${label} exists but is not a directory`];
  const errors = [];
  const visit = (abs, rel, depth, sub = '') => {
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true }).filter((ent) => !ignored.has(`${sub}${ent.name}`) && !ignored.has(`${sub}${ent.name}/`));
    } catch (err) {
      errors.push(`${rel}/ cannot be read: ${err.message}`);
      return;
    }
    entries.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    if (depth > 0) {
      // The name is matched against the directory listing, so "SPEC.md" never counts as
      // "spec.md", even on a filesystem that ignores case.
      const spec = entries.find((ent) => ent.name === SPEC_FILE);
      if (!spec) {
        errors.push(`${rel}/ has no ${SPEC_FILE}: every directory under ${label}/ is a spec directory, and a sub-spec lives inside its parent's`);
      } else if (spec.isFile()) {
        let text = null;
        try {
          text = fs.readFileSync(path.join(abs, SPEC_FILE), 'utf8');
        } catch (err) {
          errors.push(`${rel}/${SPEC_FILE} cannot be read: ${err.message}`);
        }
        if (text !== null && text.replace(/^\uFEFF/, '').trim() === '') errors.push(`${rel}/${SPEC_FILE} is empty`);
      } else if (!spec.isSymbolicLink()) {
        errors.push(`${rel}/${SPEC_FILE} is not a regular file`);
      }
    }
    for (const ent of entries) {
      const childRel = `${rel}/${ent.name}`;
      if (ent.isSymbolicLink()) {
        errors.push(`${childRel} is a symbolic link`);
      } else if (depth > 0 && ent.name === SPEC_FILE) {
        // judged above, whatever kind of entry it is
      } else if (ent.isDirectory()) {
        if (!SPEC_DIR_NAME.test(ent.name)) errors.push(`${childRel}/ is not a lowercase kebab-case name`);
        visit(path.join(abs, ent.name), childRel, depth + 1, `${sub}${ent.name}/`);
      } else if (!ent.isFile()) {
        // A pipe, socket or device beside a spec is never a document, and reading one can hang.
        errors.push(`${childRel} is not a regular file`);
      } else if (depth === 0) {
        errors.push(`${childRel} is a loose file: ${label}/ holds only spec directories`);
      }
    }
  };
  visit(dir, label, 0);
  return errors;
}

/** What follows `field:` on each line that starts with it, behind an optional list marker and emphasis. */
function fieldValues(body, field) {
  return [...body.matchAll(new RegExp(`^[ \\t]*(?:[-*+][ \\t]+)?[*_]{0,3}${field}:(.*)$`, 'gm'))].map((m) => m[1]);
}

/** Whether `field` is present and has text on its own line everywhere: markup, punctuation and comments are not text. */
function hasFieldValue(body, field) {
  const values = fieldValues(body, field);
  return values.length > 0 && values.every((value) => /[\p{L}\p{N}]/u.test(value.replace(/<!--.*?(?:-->|$)/g, '')));
}

function checkDecisions(text) {
  const errors = [];
  const heads = [...text.matchAll(/^## (DEC-\d{3})\b.*$/gm)];
  if (heads.length === 0) return ['no "## DEC-NNN" entry found'];
  const seen = new Set();
  heads.forEach((head, i) => {
    const id = head[1];
    if (seen.has(id)) errors.push(`${id} is defined twice`);
    seen.add(id);
    const body = text.slice(head.index, heads[i + 1]?.index ?? text.length);
    for (const field of ['Date', 'Status', 'Decision', 'Rejected Alternative', 'Guardrail']) {
      if (!hasFieldValue(body, field)) errors.push(`${id} is missing "${field}:"`);
    }
    if (!fieldValues(body, 'Date').some((value) => /^[\s*_]*\d{4}-\d{2}-\d{2}\b/.test(value))) errors.push(`${id} needs a YYYY-MM-DD date`);
  });
  return errors;
}

/** What can stand between the keyword and "from" besides comments and strings: names in any script, "*", braces, commas. */
const JS_BINDING = /[\p{ID_Continue}$\u200c\u200d\\*{},\s]/u;

/**
 * Where the tokens the import scan needs end, for every position of `source`. Each table is filled
 * from the end of the text, so an entry is one step from a later one and the whole takes linear
 * time however often a keyword repeats. A comment may stand anywhere between two tokens, so it is
 * part of the grammar: stripping comments first would need to know strings, templates and regexes apart.
 *   gap[p]     the first position at or after p that is neither whitespace nor in a comment
 *   string(p)  the end of the string literal that starts at p, or -1
 *   clause[p]  the start of the specifier in the first `from "x"` that only bindings separate from p, or -1
 */
function scanTokens(source) {
  const size = source.length;
  const table = () => new Int32Array(size + 1).fill(-1);
  const [gap, clause, single, double, close] = [table(), table(), table(), table(), table()];
  gap[size] = size;
  let lineEnd = size;
  let lineEndAfterNext = size; // The first line end at or after p + 2.
  const string = (p) => (source[p] === '"' ? double[p + 1] : source[p] === "'" ? single[p + 1] : -1);
  for (let p = size - 1; p >= 0; p -= 1) {
    const c = source[p];
    const next = source[p + 1];
    if (c === '\\') {
      // A backslash takes one character with it, and CR LF as one line end, as the language does.
      const taken = (next === '\r' && source[p + 2] === '\n') || source.codePointAt(p + 1) > 0xffff ? 2 : 1;
      if (p + taken < size) [single[p], double[p]] = [single[p + 1 + taken], double[p + 1 + taken]];
    } else if (c !== '\n' && c !== '\r') {
      single[p] = c === "'" ? p + 1 : single[p + 1];
      double[p] = c === '"' ? p + 1 : double[p + 1];
    }
    close[p] = c === '*' && next === '/' ? p + 2 : close[p + 1];
    const comment = c !== '/' ? -1 : next === '/' ? lineEndAfterNext : next === '*' ? close[p + 2] : -1;
    lineEndAfterNext = lineEnd;
    if (/[\n\r\u2028\u2029]/.test(c)) lineEnd = p;
    gap[p] = comment !== -1 ? gap[comment] : /\s/.test(c) ? gap[p + 1] : p;

    if (c === 'f' && source.startsWith('from', p) && !/\w/.test(source[p - 1] ?? '') && string(gap[p + 4]) !== -1) {
      clause[p] = gap[p + 4];
      continue;
    }
    const wide = source.codePointAt(p) > 0xffff;
    const end = comment !== -1 ? comment : string(p) !== -1 ? string(p) : JS_BINDING.test(wide ? source.slice(p, p + 2) : c) ? p + (wide ? 2 : 1) : -1;
    if (end !== -1) clause[p] = clause[end];
  }
  return { gap, clause, string };
}

/**
 * What a source file loads. `specifiers` are module specifiers; null stands for one that is computed
 * and so cannot be verified. `loaders` are ways to load a module, or reach a loader, that name
 * nothing this scan could check. The scan is deliberately broad and fails safe: it tries every
 * keyword in the text, also inside comments and strings, and needs no statement boundary or whitespace.
 */
function moduleLoads(source) {
  const specifiers = new Set();
  const loaders = new Set();
  const { gap, clause, string } = scanTokens(source);
  const starts = new Set();
  // An escaped line end is not part of the string; other escapes stay as they are written.
  const add = (start) => {
    if (starts.has(start)) return;
    starts.add(start);
    specifiers.add(source.slice(start + 1, string(start) - 1).replace(/\\(?:\r\n|[^])/g, (escape) => (/[\n\r\u2028\u2029]/.test(escape) ? '' : escape)) || null);
  };
  /** The position after `text` when it stands at `p` or behind a gap there, or -1. */
  const after = (p, text) => (p !== -1 && source.startsWith(text, gap[p]) ? gap[p] + text.length : -1);
  for (const { 0: word, index } of source.matchAll(/\b(?:import|export|require|create[R]equire|getBuiltin[M]odule|_loa[d])\b/g)) {
    const end = index + word.length;
    const next = gap[end];
    // The first letter tells the words apart; a quoted keyword here would itself be read as a load.
    const kind = word[0];
    if (/[cg_]/.test(kind)) {
      loaders.add(word);
      continue;
    }
    if (kind === 'e') {
      if (/[*{]/.test(source[next] ?? '') && clause[next] !== -1) add(clause[next]);
      continue;
    }
    if (kind === 'i') {
      if (clause[end] !== -1) add(clause[end]);
      if (string(next) !== -1) add(next);
      const meta = after(after(end, '.'), 'meta');
      const resolve = after(Math.max(after(meta, '.'), after(meta, '?.')), 'resolve');
      if (resolve !== -1 && !/\w/.test(source[resolve] ?? '')) loaders.add(`${word}.meta.resolve`);
    }
    if (source[next] === '(') {
      const first = gap[next + 1];
      if (string(first) !== -1 && source[gap[string(first)]] === ')') add(first);
      else specifiers.add(null);
    }
  }
  return { specifiers, loaders };
}

function checkImports(root, all) {
  const errors = [];
  // Only these directories are scanned, and of the two only scripts/ is installed.
  for (const [dir, allowed] of [['scripts', ['scripts']], ['tests', ['scripts', 'tests']]]) {
    for (const ent of listDir(root, dir) ?? []) {
      if (!ent.isFile() || !/\.(?:mjs|cjs|js)$/.test(ent.name)) continue;
      const rel = `${dir}/${ent.name}`;
      const source = read(root, rel) ?? '';
      const { specifiers, loaders } = moduleLoads(source);
      for (const name of loaders) {
        errors.push(`${rel} uses ${name}, which loads modules the scan cannot follow (reword it if this is prose)`);
      }
      for (const spec of specifiers) {
        if (spec === null) {
          // The scan is deliberately dumb: it also reads comments and strings, so it fails safe.
          errors.push(`${rel} loads a module through a computed specifier, which cannot be verified (reword it if this is prose)`);
        } else if (spec.startsWith('node:')) {
          // This scheme never reaches outside Node, so quotes or brackets in the name only mean quoted test source.
          if (!isBuiltin(spec) && !/["'[\]]/.test(spec)) errors.push(`${rel} imports "${spec}", which is not a built-in of Node.js ${process.version}`);
        } else if (spec.startsWith('./') || spec.startsWith('../')) {
          const target = normalizePath(`${dir}/${spec}`);
          if (!allowed.some((top) => target.startsWith(`${top}/`))) errors.push(`${rel} imports "${spec}", which is outside ${allowed.map((top) => `${top}/`).join(' and ')}`);
          else if (!isFile(root, target)) errors.push(`${rel} imports "${spec}", which does not exist`);
        } else {
          errors.push(`${rel} imports "${spec}" (only "node:" built-ins and relative files are allowed)`);
        }
      }
    }
  }
  // package.json is forbidden from declaring dependencies, so it is judged even when git ignores it.
  // Anything but a regular file is refused unread: npm would follow a link that read() does not.
  // Nested ones count only inside the owned tree; a workspace can point outside it, so none is allowed.
  const installed = all.map(({ path: p }) => p).filter((p) => /^(?:(?!node_modules\/)[^/]+\/)*node_modules$/.test(p));
  const nested = all.map(({ path: p }) => p).filter((p) => p.endsWith('/package.json') && !p.includes('/node_modules/'));
  for (const rel of ['package.json', ...nested]) {
    const entry = lstat(path.join(root, rel));
    if (entry && !entry.isFile()) errors.push(`${rel} must be a regular file, not a link, directory, pipe or device`);
    const pkg = read(root, rel, { evenIfIgnored: true });
    if (pkg === null) continue;
    try {
      const json = JSON.parse(pkg);
      for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'workspaces']) {
        if (json[field] && Object.keys(json[field]).length > 0) errors.push(`${rel} declares ${field}`);
      }
    } catch {
      errors.push(`${rel} is not valid JSON`);
    }
  }
  if (lstat(path.join(root, 'node_modules'))) errors.push('node_modules/ must not exist');
  for (const rel of installed) errors.push(`${rel} must not exist`);
  return errors;
}

function sliceOne(root, r) {
  for (const file of ['README.md', 'AGENTS.md', SYSTEM_SPEC, 'docs/decisions.md', 'scripts/verify.mjs']) {
    r.check(`S1 required file ${file}`, isFile(root, file) ? [] : ['missing']);
  }

  const agents = read(root, 'AGENTS.md');
  if (agents !== null) {
    const lineCount = agents.replace(/\n$/, '').split('\n').length;
    r.check('S1 AGENTS.md is repo law under 100 lines with the verify command', [
      lineCount < 100 ? '' : `${lineCount} lines (must be < 100)`,
      agents.includes('node scripts/verify.mjs') ? '' : 'does not name `node scripts/verify.mjs`',
    ]);
  }

  const decisions = read(root, 'docs/decisions.md');
  if (decisions !== null) {
    r.check('S1 docs/decisions.md entries carry Date, Status, Decision, Rejected Alternative, Guardrail', checkDecisions(decisions));
  }

  const all = walk(root);
  // A spec directory may be named for its subject, so documents under specs/ are exempt: nothing
  // there is ever installed or read as a playbook. Custom top-level directories are not judged.
  const strayPlaybooks = all
    .filter(({ path: p, ent }) => ent.isDirectory() && ent.name === 'playbooks' && p !== 'skills/rc-router/playbooks' && !p.startsWith('specs/'))
    .map(({ path: p }) => `${p} (playbooks live only under skills/rc-router/playbooks/)`);
  r.check('S1 no playbooks directory in the owned tree outside skills/rc-router/', strayPlaybooks);

  // The root is open, so these names are looked up directly: being ignored by git does not excuse them.
  let rootNames = [];
  try {
    rootNames = fs.readdirSync(root);
  } catch (err) {
    unreadable?.set(root, err.message);
  }
  const forbidden = Object.entries(FORBIDDEN_ROOT_ENTRIES)
    .filter(([name]) => rootNames.includes(name))
    .map(([name, why]) => `${name} must not exist at the repository root (${why})`);
  r.check('S1 the repository root holds no forbidden entry (custom top-level entries are allowed)', forbidden);
  if (lstat(path.join(root, 'specs'))) {
    const ignoredSpecs = new Set([...(IGNORED.get(root) ?? [])].filter((p) => p.startsWith('specs/')).map((p) => p.slice('specs/'.length)));
    r.check(
      'S1 specs/ holds feature-local specs: every directory has a spec.md, so a sub-spec sits inside its parent',
      checkSpecsTree(path.join(root, 'specs'), 'specs', { ignored: ignoredSpecs }),
    );
  }

  const skillErrors = [];
  const skillsStat = lstat(path.join(root, 'skills'));
  if (skillsStat && !skillsStat.isDirectory()) skillErrors.push('skills exists but is not a directory');
  for (const ent of listDir(root, 'skills') ?? []) {
    if (!ent.isDirectory()) skillErrors.push(`skills/${ent.name} is not a directory`);
    else if (!APPROVED_SKILLS.includes(ent.name)) skillErrors.push(`skills/${ent.name} is not one of the 5 approved skills`);
  }
  r.check('S1 skills/ holds only approved top-level skills', skillErrors);

  r.check(
    'S1 no symbolic links in the owned source tree',
    all.filter(({ ent }) => ent.isSymbolicLink()).map(({ path: p }) => `${p} is a symbolic link`),
  );

  r.check('S1 zero third-party dependencies (node: built-ins and relative imports only)', checkImports(root, all));
}

// ------------------------------------------------------------------------------------------
// Slice 2 — profiles, contracts, rules, rc-router, playbooks
// ------------------------------------------------------------------------------------------

function loadJson(root, rel) {
  const text = read(root, rel);
  if (text === null) return { value: null, errors: ['missing'] };
  try {
    return { value: JSON.parse(text), errors: [] };
  } catch (err) {
    return { value: null, errors: [`invalid JSON: ${err.message}`] };
  }
}

function checkProfiles(root, r) {
  r.check(
    'S2 profiles/ holds exactly schema.json and rcstack-main.yaml',
    exactEntries(root, 'profiles', ['schema.json', 'rcstack-main.yaml'], 'file'),
  );
  const schema = loadJson(root, 'profiles/schema.json');
  if (schema.errors.length === 0) schema.errors.push(...schemaFileErrors(schema.value));
  r.check('S2 profiles/schema.json is valid JSON Schema this validator fully enforces', schema.errors);
  const rel = 'profiles/rcstack-main.yaml';
  const text = read(root, rel);
  const result = text === null ? { profiles: {}, errors: ['missing'] }
    : schema.errors.length > 0 ? { profiles: {}, errors: ['cannot validate: profiles/schema.json is unusable'] }
    : checkProfileDocument(text, schema.value);
  if (result.errors.length === 0 && Object.keys(result.profiles).length !== DOMAINS.length) {
    result.errors.push('expected the consolidated profile with all three domains');
  }
  r.check(`S2 ${rel} parses (strict YAML) and all three domains satisfy the profile and reviewer rules`, result.errors);
  return result.profiles;
}

/**
 * Every path that the "Tier 3 Paths" list of AGENTS.md names must be matched by the shipped profile,
 * whose patterns do the escalating. Only the shipped profile is held to this: another file may
 * belong to another project. A pattern in the list must be an entry of the profile itself.
 */
function checkTier3Paths(root, r, profiles) {
  const agents = read(root, 'AGENTS.md');
  const shipped = Object.values(profiles);
  // Without either document nothing can be compared, and that has already failed the run.
  if (agents === null || shipped.length === 0) return;
  const errors = [];
  const paths = new Set();
  for (const section of parseSections(agents).filter((s) => s.heading === 'Tier 3 Paths')) {
    for (const { line, kind } of markdownLines(section.content)) {
      if (kind !== 'text' || !/^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(line)) continue;
      const spans = inlineCodeSpans(line);
      if (spans.length === 0) errors.push(`AGENTS.md: the Tier 3 item "${line.trim()}" names no path in a code span`);
      for (const span of spans) paths.add(span);
    }
  }
  if (paths.size === 0 && errors.length === 0) errors.push('AGENTS.md has no "## Tier 3 Paths" section that lists a path');
  for (const p of paths) {
    const matched = ({ tier3_path_patterns: patterns }) => patterns.includes(p) || (!/[*?]/.test(p) && patterns.some((pattern) => globToRegExp(pattern).test(p)));
    if (!shipped.every(matched)) errors.push(`AGENTS.md lists ${p}, which no tier3_path_patterns entry of profiles/rcstack-main.yaml matches`);
  }
  r.check('S2 every Tier 3 path AGENTS.md lists is matched by a pattern of the shipped profile', errors);
}

function checkContracts(root, r) {
  r.check('S2 contracts/ holds exactly the 6 contracts', exactEntries(root, 'contracts', CONTRACT_FILES, 'file'));
  for (const [file, needles] of Object.entries(CONTRACT_REQUIREMENTS)) {
    const text = read(root, `contracts/${file}`);
    if (text === null) continue;
    r.check(
      `S2 contracts/${file} defines its required sections and fields`,
      needles.filter((n) => !text.includes(n)).map((n) => `missing "${n}"`),
    );
  }
  const telemetry = loadJson(root, 'contracts/telemetry-event.schema.json');
  if (telemetry.errors.length === 0) telemetry.errors.push(...schemaFileErrors(telemetry.value));
  if (telemetry.errors.length === 0) {
    const s = telemetry.value;
    for (const field of TELEMETRY_REQUIRED_FIELDS) {
      if (!(s.required ?? []).includes(field)) telemetry.errors.push(`"${field}" is not required`);
      if (!Object.hasOwn(s.properties ?? {}, field)) telemetry.errors.push(`"${field}" has no property schema`);
    }
    if (s.properties?.schema_version?.const !== 1) telemetry.errors.push('schema_version must be const 1');
    if (s.additionalProperties !== false) telemetry.errors.push('additionalProperties must be false');
    const expectedPlaybooks = PLAYBOOKS.filter((p) => p.tier >= 1).map((p) => p.name);
    const actualPlaybooks = s.properties?.playbook?.enum;
    if (!Array.isArray(actualPlaybooks)) {
      telemetry.errors.push('playbook.enum must be an array');
    } else {
      for (const name of expectedPlaybooks) {
        if (!actualPlaybooks.includes(name)) telemetry.errors.push(`playbook.enum is missing "${name}"`);
      }
      for (const name of actualPlaybooks) {
        if (!expectedPlaybooks.includes(name)) telemetry.errors.push(`playbook.enum lists unexpected playbook "${name}"`);
      }
    }
  }
  r.check('S2 contracts/telemetry-event.schema.json is valid and requires every telemetry field', telemetry.errors);
}

function checkRules(root, r) {
  const errors = exactEntries(root, 'rules', RULE_FILES, 'file');
  for (const file of RULE_FILES) {
    const text = read(root, `rules/${file}`);
    if (text !== null && text.trim() === '') errors.push(`rules/${file} is empty`);
  }
  r.check('S2 rules/ holds exactly the 3 non-empty rule files', errors);
}

function refList(value, prefix, allowed, label) {
  const errors = [];
  if (!Array.isArray(value)) return [`${label} must be a sequence (use [] for none)`];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || !item.startsWith(prefix) || !allowed.includes(item.slice(prefix.length))) {
      errors.push(`${label}: "${item}" is not a known ${prefix}* path`);
    } else if (seen.has(item)) {
      errors.push(`${label}: "${item}" is listed twice`);
    }
    seen.add(item);
  }
  return errors;
}

function headingErrors(sections, expected) {
  const errors = [];
  const found = sections.filter((s) => s.form === 'plain').map((s) => s.heading);
  if (!deepEqual(found, [...expected])) {
    const list = (headings) => `[${headings.map((h) => JSON.stringify(h)).join(', ')}]`;
    errors.push(`"##" headings must be exactly ${list(expected)} in that order, found ${list(found)}`);
  }
  for (const s of sections) {
    if (s.form !== 'plain') errors.push(`"${s.heading}" is an ${s.form} level-2 heading: a section starts with "## " at the start of its line (for a rule, leave a blank line above "---")`);
    if (expected.includes(s.heading) && s.content === '') errors.push(`"## ${s.heading}" is empty`);
  }
  return errors;
}

function modelNameErrors(text, modelNames) {
  return findModelNames(text, modelNames).map((h) => `line ${h.line}: hardcoded model name "${h.match}"`);
}

function parseFrontmatter(text, requiredKeys) {
  const parts = splitFrontmatter(text);
  if (!parts) return { errors: ['missing "---" YAML frontmatter'], data: null, body: text };
  let data;
  try {
    data = parseYaml(parts.frontmatter);
  } catch (err) {
    return { errors: [`frontmatter: ${err.message}`], data: null, body: parts.body };
  }
  const errors = [];
  if (!isPlainObject(data)) return { errors: ['frontmatter must be a mapping'], data: null, body: parts.body };
  for (const key of requiredKeys) if (!Object.hasOwn(data, key)) errors.push(`frontmatter is missing "${key}"`);
  for (const key of Object.keys(data)) if (!requiredKeys.includes(key)) errors.push(`frontmatter has unknown key "${key}"`);
  return { errors, data, body: parts.body };
}

const SKILL_KEYS = ['name', 'description', 'version', 'entry_mode', 'capability', 'invokes_contracts', 'invokes_scripts'];

function checkSkill(root, name, slice, modelNames) {
  const rel = `skills/${name}/SKILL.md`;
  const text = read(root, rel);
  if (text === null) return ['missing'];
  const fm = parseFrontmatter(text, SKILL_KEYS);
  const errors = [...fm.errors];
  const d = fm.data;
  if (d) {
    if (d.name !== name) errors.push(`frontmatter name "${d.name}" must equal "${name}"`);
    if (typeof d.description !== 'string' || d.description.trim() === '') errors.push('frontmatter description must be a non-empty string');
    if (typeof d.version !== 'string' || !SEMVER.test(d.version)) errors.push('frontmatter version must be MAJOR.MINOR.PATCH');
    const mode = name === 'rc-router' ? 'front_door' : 'standalone_or_router';
    if (d.entry_mode !== mode) errors.push(`frontmatter entry_mode must be "${mode}"`);
    if (typeof d.capability !== 'string' || !/^[a-z][a-z0-9_]*$/.test(d.capability)) {
      errors.push('frontmatter capability must be an abstract lowercase identifier');
    }
    const contractErrors = refList(d.invokes_contracts, 'contracts/', CONTRACT_FILES, 'invokes_contracts');
    const scriptErrors = refList(d.invokes_scripts, 'scripts/', SCRIPT_FILES, 'invokes_scripts');
    errors.push(...contractErrors, ...scriptErrors);
    if (contractErrors.length === 0) {
      for (const ref of d.invokes_contracts) if (!isFile(root, ref)) errors.push(`invokes_contracts: ${ref} does not exist`);
    }
    if (scriptErrors.length === 0 && slice >= 3) {
      for (const ref of d.invokes_scripts) if (!isFile(root, ref)) errors.push(`invokes_scripts: ${ref} does not exist`);
    }
    if (name === 'rc-router' && contractErrors.length === 0 && scriptErrors.length === 0) {
      for (const file of CONTRACT_FILES.filter((f) => f.endsWith('.md'))) {
        if (!d.invokes_contracts.includes(`contracts/${file}`)) errors.push(`rc-router must invoke contracts/${file}`);
      }
      for (const file of SCRIPT_FILES.filter((f) => f !== 'verify.mjs' && f !== 'rc-cli.mjs')) {
        if (!d.invokes_scripts.includes(`scripts/${file}`)) errors.push(`rc-router must invoke scripts/${file}`);
      }
    }
  }
  const sections = parseSections(fm.body);
  errors.push(...headingErrors(sections, SKILL_HEADINGS));
  const section = (h) => sections.find((s) => s.heading === h)?.content ?? '';
  if (section('Single Job').split(/\n\s*\n/).length > 1) errors.push('"## Single Job" must be a single sentence');
  if (section('Procedure') !== '' && !/^\d+\. /m.test(section('Procedure'))) errors.push('"## Procedure" must be a numbered list');
  const boundary = section('Do NOT Use When');
  if (name === 'rc-router') {
    if (!/Tier 0/.test(boundary)) errors.push('"## Do NOT Use When" must tell rc-router to skip heavy ceremony for Tier 0 lookups');
  } else if (!boundary.includes('rc-router')) {
    errors.push('"## Do NOT Use When" must say when to defer to rc-router');
  }
  errors.push(...modelNameErrors(text, modelNames));
  const extras = (listDir(root, `skills/${name}`) ?? [])
    .map((e) => e.name)
    .filter((n) => n !== 'SKILL.md' && !(name === 'rc-router' && n === 'playbooks'));
  for (const extra of extras) errors.push(`skills/${name}/${extra} is not part of the system spec's tree`);
  return errors;
}

const PLAYBOOK_KEYS = ['name', 'profile', 'entry_mode', 'default_tier', 'required_assurance', 'required_capabilities', 'contracts'];

function checkPlaybook(root, pb, profiles, modelNames) {
  const rel = `skills/rc-router/playbooks/${pb.domain}/${pb.name}.md`;
  const text = read(root, rel);
  if (text === null) return ['missing'];
  const fm = parseFrontmatter(text, PLAYBOOK_KEYS);
  const errors = [...fm.errors];
  const d = fm.data;
  const sections = parseSections(fm.body);
  const section = (h) => sections.find((s) => s.heading === h)?.content ?? '';
  errors.push(...headingErrors(sections, PLAYBOOK_HEADINGS));

  if (!section('Router-Only Invocation Boundary').includes(ROUTER_ONLY_RULE)) {
    errors.push('"## Router-Only Invocation Boundary" is missing the verbatim ROUTER-ONLY: rule');
  }
  const alternatives = [...PLAYBOOKS.map((p) => p.name).filter((n) => n !== pb.name), ...APPROVED_SKILLS];
  if (!alternatives.some((alt) => section('Do NOT Use When').includes(`\`${alt}\``))) {
    errors.push('"## Do NOT Use When" must point to an alternative playbook or top-level skill');
  }
  if (section('Workflow Phases') !== '' && !/^\d+\. /m.test(section('Workflow Phases'))) {
    errors.push('"## Workflow Phases" must be a numbered list of phases');
  }
  errors.push(...modelNameErrors(text, modelNames));

  if (!d) return errors;
  if (d.name !== pb.name) errors.push(`frontmatter name "${d.name}" must equal the file name "${pb.name}"`);
  if (d.profile !== `rcstack-${pb.domain}`) errors.push(`frontmatter profile must be "rcstack-${pb.domain}" (parent directory)`);
  if (d.entry_mode !== 'router_only') errors.push('frontmatter entry_mode must be "router_only"');
  if (d.default_tier !== pb.tier) errors.push(`frontmatter default_tier must be ${pb.tier} (system spec section 2.4)`);
  if (d.required_assurance !== pb.assurance) errors.push(`frontmatter required_assurance must be "${pb.assurance}" (system spec section 2.4)`);

  const profile = profiles[`rcstack-${pb.domain}`];
  const knownCapabilities = [...(profile ? Object.keys(profile.capabilities) : CAPABILITY_KEYS), REVIEWER_CAPABILITY];
  let capabilities = [];
  if (!Array.isArray(d.required_capabilities) || d.required_capabilities.length === 0) {
    errors.push('frontmatter required_capabilities must be a non-empty sequence');
  } else {
    capabilities = d.required_capabilities;
    for (const cap of capabilities) {
      if (!knownCapabilities.includes(cap)) errors.push(`required_capabilities: "${cap}" is not an abstract capability`);
    }
    if (new Set(capabilities).size !== capabilities.length) errors.push('required_capabilities has duplicates');
  }
  const contractErrors = refList(d.contracts, 'contracts/', CONTRACT_FILES, 'contracts');
  errors.push(...contractErrors);
  const contracts = contractErrors.length === 0 ? d.contracts : [];
  for (const ref of contracts) if (!isFile(root, ref)) errors.push(`contracts: ${ref} does not exist`);

  // Honour every gate the profile sets for this playbook's default tier.
  const tier = profile?.risk_tiers?.[String(pb.tier)];
  if (tier && contractErrors.length === 0) {
    const workflow = `${section('Workflow Phases')}\n${section('Exit Gate & Definition of Done')}`;
    errors.push(...checkPlaybookGates({ playbook: pb, frontmatter: d, tierConfig: tier, contracts, capabilities, workflow }));
  }
  return errors;
}

function checkPlaybookTree(root, r, profiles, modelNames) {
  const base = 'skills/rc-router/playbooks';
  r.check(`S2 ${base}/ holds exactly TEMPLATE.md and the 3 domain directories`, [
    ...exactEntries(root, base, ['TEMPLATE.md', ...DOMAINS], null),
    isFile(root, `${base}/TEMPLATE.md`) ? '' : `${base}/TEMPLATE.md must be a regular file`,
    ...DOMAINS.map((d) => (isDir(root, `${base}/${d}`) ? '' : `${base}/${d}/ must be a directory`)),
  ]);
  for (const domain of DOMAINS) {
    const expected = PLAYBOOKS.filter((p) => p.domain === domain).map((p) => `${p.name}.md`);
    r.check(`S2 ${base}/${domain}/ holds exactly its ${expected.length} approved playbooks`, exactEntries(root, `${base}/${domain}`, expected, 'file'));
  }
  const template = read(root, `${base}/TEMPLATE.md`);
  if (template !== null) {
    const parts = splitFrontmatter(template);
    r.check('S2 playbook TEMPLATE.md carries the frontmatter keys, headings, and verbatim ROUTER-ONLY: rule', [
      parts ? '' : 'missing "---" YAML frontmatter',
      ...PLAYBOOK_KEYS.filter((k) => !new RegExp(`^${k}:`, 'm').test(parts?.frontmatter ?? '')).map((k) => `frontmatter is missing "${k}"`),
      ...headingErrors(parseSections(parts?.body ?? template), PLAYBOOK_HEADINGS),
      template.includes(ROUTER_ONLY_RULE) ? '' : 'missing the verbatim ROUTER-ONLY: rule',
      ...modelNameErrors(template, modelNames),
    ]);
  }
  for (const pb of PLAYBOOKS) {
    r.check(`S2 playbook ${pb.domain}/${pb.name} (T${pb.tier}, ${pb.assurance}) honours the playbook contract`, checkPlaybook(root, pb, profiles, modelNames));
  }
}

function sliceTwo(root, r, slice) {
  const profiles = checkProfiles(root, r);
  const modelNames = [...new Set(Object.values(profiles).flatMap(profileModelNames))];
  checkTier3Paths(root, r, profiles);
  checkContracts(root, r);
  checkRules(root, r);

  const agnostic = ['AGENTS.md', ...RULE_FILES.map((f) => `rules/${f}`), ...CONTRACT_FILES.map((f) => `contracts/${f}`)];
  const leaks = [];
  for (const rel of agnostic) {
    for (const err of modelNameErrors(read(root, rel) ?? '', modelNames)) leaks.push(`${rel} ${err}`);
  }
  r.check('S2 AGENTS.md, rules/ and contracts/ name no concrete model', leaks);

  r.check('S2 skill rc-router honours the skill contract, negative boundary, and names no model', checkSkill(root, 'rc-router', slice, modelNames));
  checkPlaybookTree(root, r, profiles, modelNames);
  return { profiles, modelNames };
}

// ------------------------------------------------------------------------------------------
// Slice 3 — remaining skills, scripts, installer, tests, cross-references
// ------------------------------------------------------------------------------------------

function run(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: 'utf8' });
  if (res.error) return [`could not run ${cmd}: ${res.error.message}`];
  return res.status === 0 ? [] : [`${cmd} ${args.join(' ')} exited ${res.status}: ${(res.stderr || res.stdout).trim()}`];
}

function checkCrossReferences(root) {
  // Feature specs may name files that do not exist yet, so specs/ is not scanned. The system
  // spec is the exception: it describes the repository as it is, so its references must resolve.
  const docs = [SYSTEM_SPEC, 'README.md', 'AGENTS.md', 'docs/decisions.md'];
  for (const { path: p, ent } of walk(root)) {
    if (ent.isFile() && p.endsWith('.md') && /^(?:skills|contracts|rules)\//.test(p)) docs.push(p);
  }
  const errors = [];
  for (const rel of docs) {
    const text = read(root, rel);
    if (text === null) continue;
    for (const ref of extractPathRefs(text)) {
      // entryKind() refuses ".." and links, so a reference cannot be satisfied from outside the checkout.
      if (entryKind(root, ref) === null) errors.push(`${rel} refers to ${ref}, which does not exist`);
    }
  }
  return errors;
}

function sliceThree(root, r, { profiles, modelNames }) {
  r.check('S3 skills/ holds exactly the 5 approved skills', exactEntries(root, 'skills', APPROVED_SKILLS, 'directory'));
  for (const name of APPROVED_SKILLS.filter((n) => n !== 'rc-router')) {
    r.check(`S3 skill ${name} honours the skill contract, negative boundary, and names no model`, checkSkill(root, name, 3, modelNames));
  }

  r.check('S3 scripts/ holds exactly the 5 deterministic tools', exactEntries(root, 'scripts', SCRIPT_FILES, 'file'));
  for (const file of SCRIPT_FILES) {
    const rel = `scripts/${file}`;
    r.check(`S3 ${rel} passes node --check`, isFile(root, rel) ? run(process.execPath, ['--check', path.join(root, rel)]) : ['missing']);
  }

  const adapterNames = ['install.sh', 'release-install.sh', 'build-release.sh', 'rcstack.sh'];
  r.check('S3 adapters/ holds exactly the installer, release template, release builder, and CLI updater', exactEntries(root, 'adapters', adapterNames, 'file'));
  for (const name of adapterNames) {
    const rel = `adapters/${name}`;
    // Only a real file inside the checkout is examined and handed to bash.
    const st = isFile(root, rel) ? lstat(path.join(root, rel)) : null;
    r.check(`S3 ${rel} is executable, strict-mode bash, and passes bash -n`, st?.isFile()
      ? [
          st.mode & 0o111 ? '' : 'is not executable (chmod +x)',
          /^set -euo pipefail$/m.test(read(root, rel) ?? '') ? '' : 'does not run under `set -euo pipefail`',
          ...run('bash', ['-n', path.join(root, rel)]),
        ]
      : ['missing']);
  }

  r.check('S3 tests/ holds exactly the 6 hermetic suites', exactEntries(root, 'tests', TEST_FILES, 'file'));

  const tier3 = [];
  for (const [name, profile] of Object.entries(profiles)) {
    for (const pattern of profile.tier3_path_patterns) {
      if (/[*?]/.test(pattern) || !/^(?:adapters|scripts|profiles|contracts|skills|rules|tests|docs)\//.test(pattern)) continue;
      if (entryKind(root, pattern) === null) tier3.push(`profiles/rcstack-main.yaml (${name}) tier3_path_patterns names ${pattern}, which does not exist`);
    }
  }
  r.check('S3 cross-references across skills, playbooks, contracts, scripts, profiles and docs resolve', [
    ...checkCrossReferences(root),
    ...tier3,
  ]);
}

// ------------------------------------------------------------------------------------------
// Entry points
// ------------------------------------------------------------------------------------------

/**
 * Run every check up to `slice` against the repository at `root`. Paths that git ignores are
 * skipped unless `includeIgnored` is set; the installer sets it, because it copies whole
 * directories and so must have every file in them judged.
 */
export function runVerify({ root, slice = 3, includeIgnored = false }) {
  const r = new Report();
  if (includeIgnored) IGNORED.delete(root);
  else IGNORED.set(root, gitIgnoredPaths(root));
  unreadable = new Map();
  try {
    runSlices(root, slice, r);
    r.check(
      'S1 every owned file and directory the checks need can be read',
      [...unreadable].map(([p, why]) => `${path.relative(root, p) || '.'} cannot be read: ${why}`),
    );
    return r;
  } finally {
    unreadable = null;
    IGNORED.delete(root);
  }
}

function runSlices(root, slice, r) {
  const guarded = (label, fn) => {
    try {
      return fn();
    } catch (err) {
      r.check(`${label} completed without an internal error`, [err.stack ?? String(err)]);
      return null;
    }
  };
  guarded('S1', () => sliceOne(root, r));
  let two = null;
  if (slice >= 2) two = guarded('S2', () => sliceTwo(root, r, slice));
  if (slice >= 3) guarded('S3', () => sliceThree(root, r, two ?? { profiles: {}, modelNames: [] }));
  return r;
}

/** Validate one profile file (used by rc-setup against machine-local profiles). */
export function runProfileCheck({ profilePath, schemaPath }) {
  const r = new Report();
  r.profiles = {};
  let schema = null;
  const schemaErrors = [];
  try {
    schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
    schemaErrors.push(...schemaFileErrors(schema));
  } catch (err) {
    schemaErrors.push(err.message);
  }
  r.check(`schema ${schemaPath} is usable`, schemaErrors);
  if (schemaErrors.length === 0) {
    let errors;
    try {
      const result = checkProfileDocument(fs.readFileSync(profilePath, 'utf8'), schema);
      errors = result.errors;
      r.profiles = result.profiles;
    } catch (err) {
      errors = [err.message];
    }
    r.check(`profile ${profilePath} parses (strict YAML), satisfies the schema, and keeps reviewer != builder`, errors);
  }
  return r;
}

/** Validate one feature-local specs tree (used by rc-init and rc-doctor on a target repository). */
export function runSpecsCheck({ specsPath, label, includeIgnored = false }) {
  const r = new Report();
  // Git is only pointed at a real directory: through a link it would read another repository.
  let dir = null;
  try {
    if (typeof specsPath === 'string' && specsPath !== '') dir = selectedPath(specsPath);
  } catch {
    // checkSpecsTree() reports it
  }
  const ignored = includeIgnored || !(dir && lstat(dir)?.isDirectory()) ? new Set() : gitIgnoredPaths(dir);
  r.check(`${label} follows the feature-local spec layout`, checkSpecsTree(specsPath, label, { ignored }));
  return r;
}

/** Characters that can move a terminal's cursor, end a line or reorder text, except the tab. */
const CONTROLS = /(?!\t)[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu;

/**
 * `text` as one line that cannot pass for another: file names, profile values and arguments come from
 * elsewhere, so everything this script prints goes through here. The escapes are those of JSON.
 */
function printable(text) {
  return String(text).replace(CONTROLS, (c) => (c === '\n' ? '\\n' : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
}

/** The same for text that has lines of its own, such as the output of a tool; each later one is indented. */
function printableLines(text, indent) {
  return String(text).split('\n').map(printable).join(`\n${indent}`);
}

function printReport(r, { quiet, label }) {
  for (const res of r.results) {
    if (res.ok) {
      if (!quiet) console.log(`[PASS] ${printable(res.name)}`);
    } else {
      console.log(`[FAIL] ${printable(res.name)}`);
      for (const err of res.errors) console.log(`       - ${printableLines(err, '         ')}`);
    }
  }
  const failed = r.failures.length;
  console.log(`${label}: ${r.results.length} checks, ${r.results.length - failed} passed, ${failed} failed -> ${failed === 0 ? 'PASS' : 'FAIL'}`);
}

const USAGE = `Usage:
  node scripts/verify.mjs [--slice=1|2|3] [--root <dir>] [--include-ignored] [--quiet]
  node scripts/verify.mjs --profile <file.yaml> [--domain <engineering|study|research>] [--schema <schema.json>] [--quiet]
  node scripts/verify.mjs --specs <dir> [--include-ignored] [--quiet]

  --slice=N   1 = foundation; 2 = + profiles, contracts, rules, rc-router, playbooks; 3 = everything (default)
  --root      repository to validate (default: the checkout containing this script)
  --profile   validate a single profile file instead of the repository
  --domain    with --profile, print the validated domain projection as JSON
  --schema    profile schema for --profile (default: profiles/schema.json or defaults/profiles/schema.json)
  --specs     validate one feature-local specs directory (any repository) instead of this repository
  --include-ignored  also judge paths that git ignores (default: untracked ignored paths are skipped)
  --quiet     print only failures and the summary line
Exit status: 0 on a full pass, 1 on any failure or usage error.`;

export function main(argv) {
  const opts = { slice: null, quiet: false, includeIgnored: false, root: null, profile: null, domain: null, schema: null, specs: null };
  const given = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const value = () => {
      if (eq !== -1) return arg.slice(eq + 1);
      i += 1;
      if (i >= argv.length) throw new Error(`${flag} needs a value`);
      return argv[i];
    };
    try {
      if ((flag === '--help' || flag === '-h' || flag === '--quiet' || flag === '--include-ignored') && eq !== -1) throw new Error(`${flag} takes no value`);
      if (flag === '--help' || flag === '-h') {
        console.log(USAGE);
        return 0;
      } else if (flag === '--quiet') opts.quiet = true;
      else if (flag === '--include-ignored') opts.includeIgnored = true;
      else if (flag === '--slice') opts.slice = value();
      else if (flag === '--root') opts.root = value();
      else if (flag === '--profile') opts.profile = value();
      else if (flag === '--domain') opts.domain = value();
      else if (flag === '--schema') opts.schema = value();
      else if (flag === '--specs') opts.specs = value();
      else throw new Error(`unknown argument "${arg}"`);
      // Only one path of a kind can be used, and an empty one would select the current directory.
      const key = flag.slice(2);
      if (['root', 'profile', 'schema', 'specs'].includes(key)) {
        if (opts[key].trim() === '') throw new Error(`${flag} needs a ${key === 'root' || key === 'specs' ? 'directory' : 'file'}`);
        if (given.has(flag)) throw new Error(`${flag} is given twice`);
        given.add(flag);
      }
    } catch (err) {
      console.error(`verify: ${printable(err.message)}\n${USAGE}`);
      return 1;
    }
  }
  if (opts.slice !== null && !['1', '2', '3'].includes(opts.slice)) {
    console.error(`verify: --slice must be 1, 2 or 3 (got "${printable(opts.slice)}")\n${USAGE}`);
    return 1;
  }
  if (opts.specs !== null && (opts.slice !== null || opts.root !== null || opts.profile !== null || opts.schema !== null)) {
    console.error(`verify: --specs cannot be combined with --slice, --root, --profile or --schema\n${USAGE}`);
    return 1;
  }
  if (opts.profile !== null && (opts.slice !== null || opts.includeIgnored)) {
    console.error(`verify: --profile cannot be combined with --slice or --include-ignored\n${USAGE}`);
    return 1;
  }
  if (opts.domain !== null && (opts.profile === null || !DOMAINS.includes(opts.domain))) {
    console.error('verify: --domain requires --profile and one of engineering, study or research');
    return 1;
  }
  if (opts.schema !== null && (opts.profile === null || opts.root !== null)) {
    console.error(`verify: --schema requires --profile and cannot be combined with --root, which only selects the default schema\n${USAGE}`);
    return 1;
  }
  if (opts.specs !== null) {
    const label = opts.specs.replace(/\/+$/, '') || '/';
    const r = runSpecsCheck({ specsPath: opts.specs, label, includeIgnored: opts.includeIgnored });
    printReport(r, { quiet: opts.quiet, label: 'verify --specs' });
    return r.ok ? 0 : 1;
  }
  let root;
  let profilePath;
  let schemaPath;
  try {
    root = opts.root === null ? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') : selectedPath(opts.root);
    if (opts.profile !== null) profilePath = selectedPath(opts.profile);
    if (opts.schema !== null) schemaPath = selectedPath(opts.schema);
  } catch (err) {
    console.error(`verify: ${printable(err.message)}`);
    return 1;
  }

  if (opts.profile !== null) {
    // Source checkouts keep the schema in profiles/; an installed dist keeps it in defaults/profiles/.
    const defaults = [path.join(root, 'profiles/schema.json'), path.join(root, 'defaults/profiles/schema.json')];
    const r = runProfileCheck({ profilePath, schemaPath: schemaPath ?? defaults.find((p) => fs.existsSync(p)) ?? defaults[0] });
    if (opts.domain !== null) {
      if (!r.ok) {
        for (const failure of r.failures) for (const error of failure.errors) console.error(printableLines(error, '  '));
        return 1;
      }
      const profile = r.profiles[`rcstack-${opts.domain}`];
      if (!profile) {
        console.error(`verify: profile has no ${opts.domain} domain`);
        return 1;
      }
      console.log(printableLines(JSON.stringify(profile, null, 2), ''));
      return 0;
    }
    printReport(r, { quiet: opts.quiet, label: 'verify --profile' });
    return r.ok ? 0 : 1;
  }

  // The checkout may be reached through a link (stat follows it); everything inside it must be real.
  let rootStat = null;
  try {
    rootStat = fs.statSync(root);
  } catch {
    // reported below
  }
  if (!rootStat?.isDirectory()) {
    console.error(`verify: --root "${printable(root)}" is not a directory`);
    return 1;
  }
  const slice = Number(opts.slice ?? 3);
  const r = runVerify({ root, slice, includeIgnored: opts.includeIgnored });
  printReport(r, { quiet: opts.quiet, label: `verify --slice=${slice}` });
  return r.ok ? 0 : 1;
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
