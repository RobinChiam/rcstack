#!/usr/bin/env node
/**
 * scripts/rc-cli.mjs — structured zero-dependency subcommands for the `rcstack` CLI (v0.3.1):
 *   route <playbook>     static profile & playbook routing projection
 *   who-reviews <model>  review_matrix lookup with effort-normalized identity matching
 *   stats                telemetry.jsonl summary (excluding degraded runs from reviewer metrics)
 *   gate                 non-interactive pre-push / CI assurance gate
 *
 * Node.js >=20 ESM built-ins and local scripts only (zero npm dependencies).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  PLAYBOOKS,
  parseYaml,
  checkProfileDocument,
  checkProfileText,
  profileModelNames,
  sameModel,
  isGateExempt,
  validateSchema,
  ANY_OF_MISMATCH,
} from './verify.mjs';
import { sameContributor, contributorConflict } from './rc-receipt.mjs';
import { workTreeChanges } from './rc-state.mjs';
import { DEFAULT_SCHEMA as TELEMETRY_SCHEMA, countErrors, modelComparator } from './rc-log.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSURANCE_RANK = Object.freeze({ A0: 0, A1: 1, A2: 2, A3: 3 });
const DOMAINS = Object.freeze(['engineering', 'study', 'research']);
const MAIN_PROFILE = 'rcstack-main.yaml';
const EFFORT_MARKERS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultrathink']);

const USAGE = `Usage: node scripts/rc-cli.mjs <route|who-reviews|stats|gate> [options]

  route <playbook>       [--domain <engineering|study|research>] [--tier <0-3>] [--home <dir>] [--rcstack-home <dir>] [--json]
  who-reviews <builder>  [--domain <engineering|study|research>] [--tier <0-3>] [--home <dir>] [--rcstack-home <dir>] [--json]
  stats                  [--since <Nd|Nh|YYYY-MM-DD>] [--repo <name>] [--profile <id>] [--runtime-dir <dir>] [--home <dir>] [--rcstack-home <dir>] [--json]
  gate                   [--repo <dir>] [--runtime-dir <dir>] [--receipt <file|-> [--audit <file>] [--contributor <identity> ...]] [--min-assurance <A0-A3>] [--require-state] [--home <dir>] [--rcstack-home <dir>] [--json]`;

// Receipts, file names and telemetry rows can hold any text. In plain output each control character,
// line separator and bidirectional control is shown as \uXXXX, so one value can never end a line,
// forge another, reorder it or drive the terminal. A backslash is doubled to keep that reversible.
function plain(line) {
  return line.replace(/[\\\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (c) => (c === '\\' ? '\\\\' : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`));
}

// One name on a line that holds several: quoted when it contains a delimiter of such a line, a quote
// or an outer space, so it cannot look like more entries. Already escaped; do not pass it to plain().
function plainName(name) {
  const text = plain(String(name));
  return /[,=|"]|: |->|^\s|\s$/.test(name) ? `"${text.replaceAll('"', '\\"')}"` : text;
}

function fail(message, asJson = false) {
  if (asJson) {
    console.log(JSON.stringify({ status: 'ERROR', error: message }, null, 2));
  } else {
    console.error(plain(`rcstack: error: ${String(message).replace(/\r?\n$/, '')}`));
  }
  return 1;
}

// Node resolves ".." by text and the file system by following links, so a ".." behind a link or a
// missing directory can name another installation. The logger, doctor and uninstall refuse such a
// location (DEC-230, DEC-235); reading it here by its text alone would pick the neighbor.
function assertUnambiguous(given, label) {
  const raw = path.isAbsolute(given) ? given : `${process.cwd()}/${given}`;
  const segments = raw.split('/');
  const last = segments.lastIndexOf('..');
  if (last === -1) return;
  const prefix = segments.slice(0, last + 1).join('/');
  try {
    const physical = fs.statSync(prefix, { bigint: true });
    const text = fs.statSync(path.resolve(prefix), { bigint: true });
    if (physical.dev === text.dev && physical.ino === text.ino) return;
  } catch {
    // A component that cannot be inspected confirms nothing.
  }
  throw new Error(`${label} is ambiguous: ${given} does not reliably resolve to ${path.resolve(raw)}; pass its direct path`);
}

function resolvePaths(opts) {
  const homeDir = opts.home ?? process.env.HOME ?? os.homedir();
  const rcHome = opts.rcstackHome ?? (process.env.RCSTACK_HOME || path.join(homeDir, '.rcstack'));
  if (`${homeDir}${rcHome}`.includes('\n')) throw new Error('paths must not contain a newline');
  // Only the location that is used is judged.
  if (opts.runtimeDir !== undefined) assertUnambiguous(opts.runtimeDir, '--runtime-dir');
  else if (opts.rcstackHome !== undefined) assertUnambiguous(rcHome, '--rcstack-home');
  else if (process.env.RCSTACK_HOME) assertUnambiguous(rcHome, 'RCSTACK_HOME');
  else assertUnambiguous(homeDir, 'the home directory');
  const distDir = path.join(rcHome, 'dist');
  // Not collapsed: rc-state judges a runtime path as it was supplied (DEC-115).
  const runtimeDir = opts.runtimeDir ?? `${rcHome}/runtime`;
  return { homeDir, rcHome, distDir, runtimeDir };
}

// DEC-087 / DEC-090: read only a regular file, without following a final link or waiting on a
// writer, and only the entry that was inspected before opening.
function readRegularFile(file, label, leaf = fs.lstatSync(file)) {
  if (!leaf.isFile()) throw new Error(`${label} path is not a regular file: ${file}`);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile()) throw new Error(`${label} path is not a regular file: ${file}`);
    if (opened.dev !== leaf.dev || opened.ino !== leaf.ino) {
      throw new Error(`${label} file changed during open: ${file}`);
    }
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function loadSchema(distDir) {
  const candidates = [
    path.join(distDir, 'defaults/profiles/schema.json'),
    path.join(HERE, '../defaults/profiles/schema.json'),
    path.join(HERE, '../profiles/schema.json'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && !fs.lstatSync(candidate).isSymbolicLink()) {
      return JSON.parse(readRegularFile(candidate, 'profile schema'));
    }
  }
  throw new Error(`profile schema.json not found under ${distDir}`);
}

function loadEffectiveProfile(rcHome, distDir, domain) {
  const schema = loadSchema(distDir);
  const localMain = path.join(rcHome, 'profiles', MAIN_PROFILE);
  const localLegacy = path.join(rcHome, 'profiles', `rcstack-${domain}.yaml`);
  const shippedDefault = path.join(distDir, 'defaults/profiles', MAIN_PROFILE);

  let sourcePath = null;
  let sourceKind = null;
  if (fs.existsSync(localMain) && !fs.lstatSync(localMain).isSymbolicLink()) {
    sourcePath = localMain;
    sourceKind = 'local consolidated';
  } else if (fs.existsSync(localLegacy) && !fs.lstatSync(localLegacy).isSymbolicLink()) {
    sourcePath = localLegacy;
    sourceKind = 'legacy domain';
  } else if (fs.existsSync(shippedDefault) && !fs.lstatSync(shippedDefault).isSymbolicLink()) {
    sourcePath = shippedDefault;
    sourceKind = 'shipped default';
  } else {
    throw new Error(`no routing profile found in ${path.join(rcHome, 'profiles')} or ${shippedDefault}`);
  }

  const text = readRegularFile(sourcePath, 'routing profile');
  const docRes = checkProfileDocument(text, schema);
  if (docRes.errors.length === 0 && docRes.profiles[`rcstack-${domain}`]) {
    return { profile: docRes.profiles[`rcstack-${domain}`], aliases: parseYaml(text).models ?? {}, sourcePath, sourceKind };
  }
  const legacyRes = checkProfileText(text, schema);
  if (legacyRes.errors.length === 0 && legacyRes.profile?.domain === domain) {
    return { profile: legacyRes.profile, aliases: {}, sourcePath, sourceKind };
  }
  const errs = docRes.errors.length > 0 ? docRes.errors : legacyRes.errors;
  throw new Error(`profile ${sourcePath} failed validation: ${errs.join('; ')}`);
}

function parseFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(markdown);
  if (!match) throw new Error('playbook is missing YAML frontmatter');
  return parseYaml(match[1]);
}

// DEC-064: static lookups compare identities after removing recognized effort labels, require a
// unique matrix row and reject every reviewer option (primary, tier1_primary, effective or
// default fallback) that conflicts with the supplied builder or its matched row.
function resolveReviewerFor(profile, builderModel, tier, aliases = {}) {
  // Retain exact catalog matches even when a label contains only numbers or effort words.
  // DEC-095: also compare each recognized trailing effort variant of the supplied name with the
  // complete catalog label, so an extra suffix cannot detach a numeric or effort-only label.
  const effortMatch = (label, name) => {
    const tokens = String(name).toLowerCase().match(/[a-z]+|\d+/g) ?? [];
    while (tokens.length > 1 && EFFORT_MARKERS.has(tokens.at(-1))) {
      tokens.pop();
      if (sameModel(label, tokens.join(' '))) return true;
    }
    return false;
  };
  const matchesModel = (a, b) => sameModel(a, b) || sameContributor(a, b) || effortMatch(a, b);
  // DEC-056: a name that is not a full catalog identity is an ordinary unlisted builder only when it
  // is unrelated to the whole profile. A plausible alias, codename or partial spelling of a profile
  // model could otherwise be offered itself or pass as unrelated to an exclusive role.
  const wordsOf = (name) => String(name).toLowerCase().match(/[a-z]+/g) ?? [];
  const versionOf = (name) => String(name).match(/\d+/g) ?? [];
  const isMarker = (word) => EFFORT_MARKERS.has(word) || word === 'preview' || word === 'thinking';
  const nameless = { error: `"${builderModel}" does not name a model; pass the full model name` };
  if (!/[\p{L}\p{N}]/u.test(builderModel)) return nameless;
  const known = [...new Set([...profileModelNames(profile), ...Object.values(aliases).map(({ model }) => model)])];
  if (!known.some((model) => matchesModel(model, builderModel))) {
    const words = wordsOf(builderModel);
    const version = versionOf(builderModel);
    if (words.every(isMarker)) return nameless;
    // The receipt gate's conflict rule needs a version on both sides, so a missing one (or the same
    // digits split differently) counts as equal and leaves the words to decide.
    const overlaps = (label, labelVersion) => {
      const equal = !version.length || !labelVersion.length || version.join('') === labelVersion.join('');
      const other = wordsOf(label);
      return contributorConflict([...(equal ? ['0'] : version), ...words].join(' '),
        [...(equal ? ['0'] : labelVersion), ...other].join(' ')) || (equal && words.join('') === other.join(''));
    };
    // A model also answers to its codename (the last word) and to each of its alias keys.
    const related = known.filter((model) => {
      const codename = wordsOf(model).at(-1);
      const keys = Object.keys(aliases).filter((key) => aliases[key].model === model);
      return [model, ...(codename && !isMarker(codename) ? [codename] : []), ...keys].some((label) => overlaps(label, versionOf(model))) ||
        keys.some((key) => versionOf(key).length > 0 && overlaps(key, versionOf(key)));
    });
    if (related.length > 0) {
      return { error: `"${builderModel}" conflicts with ${related.map((m) => `"${m}"`).join(', ')} as a possible alias or partial name; pass the full model name` };
    }
  }
  const exclusive = Object.entries(profile.capabilities ?? {}).filter(([, binding]) => binding?.exclusive === true);
  const exclusiveRole = (model) => exclusive.find(([, binding]) => matchesModel(binding.model, model))?.[0];
  const role = exclusiveRole(builderModel);
  if (role) return { error: `"${builderModel}" is bound to exclusive capability "${role}" and cannot build or be reviewed` };
  const matrix = profile.review_matrix ?? {};
  const entries = Object.entries(matrix).filter(([k]) => k !== 'default_fallback');
  const matches = entries.filter(([key]) => matchesModel(key, builderModel));
  if (matches.length > 1) {
    return { error: `builder "${builderModel}" is ambiguous: it matches review_matrix entries ${matches.map(([k]) => `"${k}"`).join(', ')}` };
  }
  const found = matches[0];
  const defaultFb = matrix.default_fallback;
  const result = found
    ? {
      listed: true,
      builder: found[0],
      primary: found[1].primary,
      tier1_primary: found[1].tier1_primary ?? null,
      active_primary: tier === 1 && found[1].tier1_primary ? found[1].tier1_primary : found[1].primary,
      fallback: found[1].fallback ?? defaultFb,
    }
    : {
      listed: false,
      builder: builderModel,
      primary: null,
      tier1_primary: null,
      active_primary: defaultFb ?? null,
      fallback: defaultFb ?? null,
    };
  const builders = found ? [builderModel, found[0]] : [builderModel];
  for (const slot of ['primary', 'tier1_primary', 'fallback']) {
    const reviewer = result[slot];
    if (reviewer === null || reviewer === undefined) continue;
    const reviewerRole = exclusiveRole(reviewer);
    if (reviewerRole) return { error: `reviewer "${reviewer}" is bound to exclusive capability "${reviewerRole}"` };
    const self = builders.find((b) => sameModel(reviewer, b) || contributorConflict(reviewer, b) ||
      effortMatch(reviewer, b) || effortMatch(b, reviewer));
    if (self !== undefined) {
      const where = found ? slot : 'default_fallback';
      return { error: `reviewer "${reviewer}" (${where}) conflicts with builder "${self}" (self-review forbidden)` };
    }
  }
  return result;
}

// A standalone --json argument selects JSON for option parsing errors too (DEC-094).
function parseCommonFlags(argv, { positionalMax = 0, allow = [] } = {}) {
  const opts = { positional: [], json: false };
  const allowSet = new Set([...allow, '--home', '--rcstack-home', '--json', '-h', '--help']);
  const seen = new Set();
  const boolFlags = new Set(['--json', '--require-state', '-h', '--help']);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('-')) {
      const eq = arg.indexOf('=');
      const flag = eq === -1 ? arg : arg.slice(0, eq);
      if (!allowSet.has(flag)) throw new Error(`unknown flag: ${flag}`);
      if (flag !== '--contributor' && seen.has(flag)) throw new Error('duplicate flag: ' + flag);
      seen.add(flag);
      if (boolFlags.has(flag)) {
        if (eq !== -1) throw new Error(`${flag} takes no value`);
        if (flag === '-h' || flag === '--help') opts.help = true;
        else if (flag === '--json') opts.json = true;
        else if (flag === '--require-state') opts.requireState = true;
        continue;
      }
      const val = eq !== -1 ? arg.slice(eq + 1) : argv[++i];
      if (val === undefined || val === '' || val.startsWith('--')) throw new Error(`${flag} needs a value`);
      if (flag === '--home') opts.home = val;
      else if (flag === '--rcstack-home') opts.rcstackHome = val;
      else if (flag === '--domain') opts.domain = val;
      else if (flag === '--tier') opts.tier = val;
      else if (flag === '--since') opts.since = val;
      else if (flag === '--repo') opts.repo = val;
      else if (flag === '--profile') opts.profile = val;
      else if (flag === '--runtime-dir') opts.runtimeDir = val;
      else if (flag === '--audit') opts.audit = val;
      else if (flag === '--contributor') (opts.contributors ??= []).push(val);
      else if (flag === '--receipt') opts.receipt = val;
      else if (flag === '--min-assurance') opts.minAssurance = val;
    } else {
      if (opts.positional.length >= positionalMax) throw new Error(`unexpected argument: ${arg}`);
      opts.positional.push(arg);
    }
  }
  return opts;
}

// ---------------------------------------------------------------------------- route
function cmdRoute(argv) {
  let opts;
  try {
    opts = parseCommonFlags(argv, { positionalMax: 1, allow: ['--domain', '--tier'] });
  } catch (err) {
    return fail(err.message, argv.includes('--json'));
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  const target = opts.positional[0];
  if (!target) return fail('route requires <playbook> (e.g. feature-build or engineering/feature-build)', opts.json);

  try {
    const { rcHome, distDir } = resolvePaths(opts);
    let domain = opts.domain ?? null;
    let playbookName = target;
    if (target.includes('/')) {
      const parts = target.split('/');
      if (parts.length !== 2) return fail(`invalid playbook specifier: ${target}`, opts.json);
      if (domain && domain !== parts[0]) return fail(`--domain "${domain}" conflicts with "${target}"`, opts.json);
      [domain, playbookName] = parts;
    }
    const matches = PLAYBOOKS.filter((p) => p.name === playbookName && (!domain || p.domain === domain));
    if (matches.length === 0) return fail(`unknown playbook: ${target}`, opts.json);
    if (matches.length > 1) return fail(`ambiguous playbook "${playbookName}"; pass --domain <${matches.map((m) => m.domain).join('|')}>`, opts.json);
    const pbMeta = matches[0];
    domain = pbMeta.domain;

    const pbPath = path.join(distDir, 'skills/rc-router/playbooks', domain, `${playbookName}.md`);
    if (!fs.existsSync(pbPath) || fs.lstatSync(pbPath).isSymbolicLink()) {
      return fail(`installed playbook missing: ${pbPath}`, opts.json);
    }
    const fm = parseFrontmatter(readRegularFile(pbPath, 'installed playbook'));

    // DEC-065: the installed default must be a valid tier, and the projection keeps the higher of
    // the registered and installed defaults so damaged local metadata cannot lower the gates.
    if (!Number.isInteger(fm.default_tier) || fm.default_tier < 0 || fm.default_tier > 3) {
      return fail(`invalid default_tier in installed playbook: ${pbPath}`, opts.json);
    }
    if (typeof fm.required_assurance !== 'string' || !Object.hasOwn(ASSURANCE_RANK, fm.required_assurance)) {
      return fail(`invalid required_assurance in installed playbook: ${pbPath}`, opts.json);
    }
    const minimumTier = Math.max(pbMeta.tier, fm.default_tier);
    let tier = minimumTier;
    if (opts.tier !== undefined) {
      if (!/^[0-3]$/.test(opts.tier)) return fail(`invalid --tier "${opts.tier}" (expected 0..3)`, opts.json);
      const requested = Number(opts.tier);
      if (requested < minimumTier) {
        return fail(`cannot lower tier to T${requested} below playbook minimum T${minimumTier}`, opts.json);
      }
      tier = requested;
    }

    const { profile, sourcePath, sourceKind } = loadEffectiveProfile(rcHome, distDir, domain);
    const tierPolicy = profile.risk_tiers[String(tier)];
    // DEC-018 / DEC-047: the registered Socratic exception applies only when both the canonical
    // registry entry and the installed metadata, at the routed tier, match it (as checkPlaybookGates
    // does). Escalation or any mismatched metadata keeps the tier floor and require_verify.
    const installed = {
      domain: typeof fm.profile === 'string' && fm.profile.startsWith('rcstack-') ? fm.profile.slice('rcstack-'.length) : null,
      name: fm.name,
      tier,
      assurance: fm.required_assurance,
    };
    const verifyExempt = tier === fm.default_tier && tier === pbMeta.tier &&
      isGateExempt('require_verify', pbMeta) && isGateExempt('require_verify', installed);
    const requiredAssurance = verifyExempt
      ? fm.required_assurance
      : ASSURANCE_RANK[tierPolicy.required_assurance] >= ASSURANCE_RANK[fm.required_assurance]
        ? tierPolicy.required_assurance
        : fm.required_assurance;

    const capabilityChains = Object.create(null);
    const builderModels = new Set();
    for (const cap of fm.required_capabilities ?? []) {
      if (cap === 'independent_reviewer') continue;
      if (!Object.hasOwn(profile.capabilities, cap)) continue;
      const binding = profile.capabilities[cap];
      const chain = {
        primary: binding.model,
        driver_kind: binding.driver_kind,
        secondary: binding.secondary?.model ?? null,
        fallback: binding.fallback?.model ?? null,
        paired: binding.paired?.model ?? null,
        companion: binding.companion?.model ?? null,
        exclusive: binding.exclusive === true,
      };
      capabilityChains[cap] = chain;
      if (['systems_research', 'architect_blueprint', 'primary_builder', 'security_builder', 'vibe_executor'].includes(cap)) {
        for (const m of [chain.primary, chain.secondary, chain.fallback]) if (m) builderModels.add(m);
      }
    }

    const reviewers = Object.create(null);
    for (const model of builderModels) {
      const rev = resolveReviewerFor(profile, model, tier);
      if (rev.error) return fail(rev.error, opts.json);
      reviewers[model] = rev;
    }

    const gates = {
      require_spec: tierPolicy.require_spec,
      require_state_file: tierPolicy.require_state_file,
      require_verify: verifyExempt ? false : tierPolicy.require_verify,
      require_receipt_gate: tierPolicy.require_receipt_gate,
      require_cross_model_audit: tierPolicy.require_cross_model_audit,
      require_review_map: tierPolicy.require_review_map,
      log_telemetry: tierPolicy.log_telemetry,
    };

    const result = {
      notice: 'static profile resolution; live availability requires rc-router / T3 discovery',
      profile: profile.profile,
      profile_source: `${sourceKind} (${sourcePath})`,
      playbook: `${domain}/${playbookName}`,
      tier,
      required_assurance: requiredAssurance,
      gates,
      capabilities: capabilityChains,
      reviewers,
    };

    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
      return 0;
    }

    console.log(`rcstack route (${result.notice})`);
    console.log(plain(`  profile:     ${result.profile} [${result.profile_source}]`));
    console.log(plain(`  playbook:    ${result.playbook}`));
    console.log(`  tier/floor:  T${tier} (${requiredAssurance})`);
    console.log(`  gates:       ${Object.entries(gates).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'}`);
    console.log('  capabilities:');
    for (const [cap, c] of Object.entries(capabilityChains)) {
      const parts = [plainName(c.primary)];
      if (c.secondary) parts.push(`sec: ${plainName(c.secondary)}`);
      if (c.fallback) parts.push(`fb: ${plainName(c.fallback)}`);
      if (c.paired) parts.push(`paired: ${plainName(c.paired)}`);
      if (c.companion) parts.push(`companion: ${plainName(c.companion)}`);
      if (c.exclusive) parts.push('exclusive');
      console.log(`    - ${plainName(cap)}: ${parts.join(' | ')}`);
    }
    if (Object.keys(reviewers).length > 0) {
      console.log('  reviewers:');
      for (const [builder, rev] of Object.entries(reviewers)) {
        const t1 = rev.tier1_primary ? ` (T1: ${plainName(rev.tier1_primary)})` : '';
        console.log(`    - ${plainName(builder)} -> primary: ${plainName(rev.primary)}${t1}, fallback: ${plainName(rev.fallback)}`);
      }
    }
    return 0;
  } catch (err) {
    return fail(err.message, opts.json);
  }
}

// ---------------------------------------------------------------------------- who-reviews
function cmdWhoReviews(argv) {
  let opts;
  try {
    opts = parseCommonFlags(argv, { positionalMax: 1, allow: ['--domain', '--tier'] });
  } catch (err) {
    return fail(err.message, argv.includes('--json'));
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  const builder = opts.positional[0];
  if (!builder) return fail('who-reviews requires <builder> model name', opts.json);

  try {
    const domain = opts.domain ?? 'engineering';
    if (!DOMAINS.includes(domain)) return fail(`invalid --domain "${domain}"`, opts.json);
    let tier = 2;
    if (opts.tier !== undefined) {
      if (!/^[0-3]$/.test(opts.tier)) return fail(`invalid --tier "${opts.tier}" (expected 0..3)`, opts.json);
      tier = Number(opts.tier);
    }
    const { rcHome, distDir } = resolvePaths(opts);
    const { profile, aliases, sourcePath, sourceKind } = loadEffectiveProfile(rcHome, distDir, domain);
    const rev = resolveReviewerFor(profile, builder, tier, aliases);
    if (rev.error) return fail(rev.error, opts.json);

    const out = {
      profile: profile.profile,
      profile_source: `${sourceKind} (${sourcePath})`,
      tier,
      ...rev,
    };
    if (opts.json) {
      console.log(JSON.stringify(out, null, 2));
      return 0;
    }
    console.log('rcstack who-reviews');
    console.log(plain(`  profile:         ${out.profile} [${out.profile_source}]`));
    console.log(plain(`  builder:         ${out.builder}${out.listed ? '' : ' (unlisted in review_matrix)'}`));
    console.log(plain(`  active primary:  ${out.active_primary} (T${tier})`));
    if (out.primary) console.log(plain(`  primary:         ${out.primary}`));
    if (out.tier1_primary) console.log(plain(`  tier1_primary:   ${out.tier1_primary}`));
    console.log(plain(`  fallback:        ${out.fallback}`));
    return 0;
  } catch (err) {
    return fail(err.message, opts.json);
  }
}

// ---------------------------------------------------------------------------- stats
function parseSinceCutoff(since) {
  if (!since) return null;
  const rel = /^(\d+)([dh])$/.exec(since);
  if (rel) {
    const amount = Number(rel[1]);
    const ms = rel[2] === 'd' ? amount * 86400_000 : amount * 3600_000;
    return Date.now() - ms;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(since)) {
    const ts = Date.parse(`${since}T00:00:00Z`);
    if (!Number.isNaN(ts) && new Date(ts).toISOString().slice(0, 10) === since) return ts;
  }
  throw new Error(`invalid --since "${since}" (expected <N>d, <N>h, or YYYY-MM-DD)`);
}

function telemetryRowErrors(row, schema) {
  // DEC-099: uniqueItems compares entries deeply, so reject non-string participants first.
  for (const field of ['builders', 'reviewers']) {
    const list = row?.[field];
    if (Array.isArray(list) && list.some((item) => typeof item !== 'string')) {
      return [`$.${field}: entries must be strings`];
    }
  }
  const errors = validateSchema(row, schema);
  if (errors.length) {
    // DEC-017 preserves historical degraded rows. Validate every original field and
    // tolerate only a lone write-policy mismatch that disappears without audit credit.
    if (row?.schema_version !== 1 || row.degraded_single_harness !== true ||
        errors.length !== 1 || errors[0] !== `$: ${ANY_OF_MISMATCH}`) return errors;
    const uncredited = {
      ...row, reviewers: [], audit_accepted: {}, audit_dismissed: {},
      achieved_assurance: ['A2', 'A3'].includes(row.achieved_assurance) ? 'A1' : row.achieved_assurance,
    };
    if (validateSchema(uncredited, schema).length) return errors;
  }
  const unsafe = countErrors(row);
  if (unsafe.length) return unsafe;
  // The pattern admits impossible dates (February 30), so round-trip it as rc-log.mjs does.
  const parsed = new Date(row.ts);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 19) !== row.ts.slice(0, 19)) {
    return [`ts "${row.ts}" is not a real date-time`];
  }
  return [];
}

/**
 * DEC-088: map each audit-count key of an audited event to the reviewer it names. An exact
 * declared spelling wins; otherwise the appender's playbook comparison must find one owner.
 */
function auditCountOwners(row) {
  const compare = modelComparator(row.playbook);
  const owners = new Map();
  for (const field of ['audit_accepted', 'audit_dismissed']) {
    for (const key of Object.keys(row[field])) {
      if (row.reviewers.includes(key)) {
        owners.set(key, key);
        continue;
      }
      const matches = row.reviewers.filter((r) => compare(r, key));
      if (matches.length !== 1) {
        return { error: `${field} key "${key}" ${matches.length ? 'matches several' : 'matches no'} declared reviewer` };
      }
      owners.set(key, matches[0]);
    }
  }
  return { owners };
}

function cmdStats(argv) {
  let opts;
  try {
    opts = parseCommonFlags(argv, { positionalMax: 0, allow: ['--since', '--repo', '--profile', '--runtime-dir'] });
  } catch (err) {
    return fail(err.message, argv.includes('--json'));
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }

  try {
    const { runtimeDir } = resolvePaths(opts);
    const cutoff = parseSinceCutoff(opts.since);
    const logFile = path.join(runtimeDir, 'telemetry.jsonl');

    const summary = {
      file: logFile,
      total_runs: 0,
      malformed_rows: 0,
      by_profile: Object.create(null),
      by_tier: Object.create(null),
      floor_met: 0,
      assurance_gaps: 0,
      degraded_runs: 0,
      overridden_runs: 0,
      escalated_runs: 0,
      verify_attempts_total: 0,
      verify_attempts_avg: 0,
      builders: Object.create(null),
      reviewers: Object.create(null),
    };

    // DEC-087: only a genuinely missing path means no events; other lookup errors surface.
    let leaf = null;
    try {
      leaf = fs.lstatSync(logFile);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (leaf !== null) {
      if (leaf.isSymbolicLink()) return fail(`refusing to read symlinked telemetry file: ${logFile}`, opts.json);
      const text = readRegularFile(logFile, 'telemetry', leaf);
      // DEC-093: the statistics schema uses the same bounded regular-file read.
      const rowSchema = JSON.parse(readRegularFile(TELEMETRY_SCHEMA, 'telemetry schema'));
      const lines = text.split(/\r?\n/);
      // Each count is exact, but a sum may not be: a total that would pass the exact range stays at its
      // maximum and is named in a warning. The row still counts, so row order never matters.
      const saturated = new Set();
      const addTo = (totals, field, count, label) => {
        const sum = totals[field] + count;
        if (sum > Number.MAX_SAFE_INTEGER) saturated.add(label);
        totals[field] = Math.min(sum, Number.MAX_SAFE_INTEGER);
      };
      lines.forEach((line, idx) => {
        if (line.trim() === '') return;
        let row;
        try {
          row = JSON.parse(line);
        } catch (err) {
          summary.malformed_rows += 1;
          console.error(plain(`rcstack stats: warning: line ${idx + 1} is invalid JSON (${err.message})`));
          return;
        }
        const problems = telemetryRowErrors(row, rowSchema);
        const attribution = problems.length === 0 && row.degraded_single_harness !== true ? auditCountOwners(row) : null;
        if (attribution?.error) problems.push(attribution.error);
        if (problems.length > 0) {
          summary.malformed_rows += 1;
          console.error(plain(`rcstack stats: warning: line ${idx + 1} is not a well-formed telemetry event (${problems[0]})`));
          return;
        }
        if (cutoff !== null) {
          const ts = Date.parse(row.ts);
          if (Number.isNaN(ts) || ts < cutoff) return;
        }
        if (opts.repo && row.repo !== opts.repo) return;
        if (opts.profile && row.profile !== opts.profile) return;

        summary.total_runs += 1;
        summary.by_profile[row.profile] = (summary.by_profile[row.profile] ?? 0) + 1;
        const tierKey = `T${row.risk_tier}`;
        summary.by_tier[tierKey] = (summary.by_tier[tierKey] ?? 0) + 1;

        const reqRank = ASSURANCE_RANK[row.required_assurance] ?? 0;
        const achRank = ASSURANCE_RANK[row.achieved_assurance] ?? 0;
        if (achRank >= reqRank) summary.floor_met += 1;
        else summary.assurance_gaps += 1;

        if (row.degraded_single_harness === true) summary.degraded_runs += 1;
        if (row.overridden === true) summary.overridden_runs += 1;
        if (row.escalated_from_tier !== null && row.escalated_from_tier !== undefined) summary.escalated_runs += 1;
        addTo(summary, 'verify_attempts_total', row.verify_attempts, 'verify_attempts_total');

        for (const b of row.builders) {
          summary.builders[b] = (summary.builders[b] ?? 0) + 1;
        }

        // DEC-017: degraded_single_harness rows never supply independent reviewer evidence.
        if (row.degraded_single_harness !== true) {
          for (const r of row.reviewers ?? []) {
            if (!summary.reviewers[r]) summary.reviewers[r] = { runs: 0, accepted: 0, dismissed: 0 };
            summary.reviewers[r].runs += 1;
          }
          for (const field of ['accepted', 'dismissed']) {
            for (const [m, count] of Object.entries(row[`audit_${field}`])) {
              const owner = attribution.owners.get(m);
              addTo(summary.reviewers[owner], field, count, `${field} total of reviewer ${plainName(owner)}`);
            }
          }
        }
      });
      for (const label of [...saturated].sort()) {
        console.error(`rcstack stats: warning: ${label} exceeds ${Number.MAX_SAFE_INTEGER} and is reported as that maximum`);
      }
    }

    if (summary.total_runs > 0) {
      summary.verify_attempts_avg = Number((summary.verify_attempts_total / summary.total_runs).toFixed(2));
    }

    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2));
      return 0;
    }

    console.log('rcstack stats');
    console.log(plain(`  telemetry:       ${summary.file}`));
    console.log(`  runs:            ${summary.total_runs} (floor met: ${summary.floor_met}, assurance gaps: ${summary.assurance_gaps}, degraded: ${summary.degraded_runs}, overrides: ${summary.overridden_runs}, escalations: ${summary.escalated_runs})`);
    console.log(`  verify attempts: total ${summary.verify_attempts_total}, avg ${summary.verify_attempts_avg}`);
    if (summary.malformed_rows > 0) console.log(`  malformed rows:  ${summary.malformed_rows}`);
    if (Object.keys(summary.by_profile).length > 0) {
      console.log(`  by profile:      ${Object.entries(summary.by_profile).map(([k, v]) => `${plainName(k)}=${v}`).join(', ')}`);
    }
    if (Object.keys(summary.by_tier).length > 0) {
      console.log(`  by tier:         ${Object.entries(summary.by_tier).map(([k, v]) => `${k}=${v}`).join(', ')}`);
    }
    if (Object.keys(summary.builders).length > 0) {
      console.log(`  builders:        ${Object.entries(summary.builders).map(([k, v]) => `${plainName(k)}=${v}`).join(', ')}`);
    }
    if (Object.keys(summary.reviewers).length > 0) {
      console.log('  reviewers (independent only, DEC-017):');
      for (const [m, r] of Object.entries(summary.reviewers)) {
        console.log(`    - ${plainName(m)}: runs=${r.runs}, accepted=${r.accepted}, dismissed=${r.dismissed}`);
      }
    }
    return 0;
  } catch (err) {
    return fail(err.message, opts.json);
  }
}

// ---------------------------------------------------------------------------- gate
// rc-state reports no task for a runtime it cannot inspect. Only a missing runtime directory, or one
// without a shadow repository, is really idle; links are followed as rc-state follows them.
function assertIdleRuntime(runtimeDir) {
  try {
    if (!fs.statSync(runtimeDir).isDirectory()) throw new Error('not a directory');
    fs.statSync(path.join(runtimeDir, '.git'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`cannot read runtime directory ${runtimeDir}: ${err.message}`);
  }
}

const STATE_SCRIPT = path.join(HERE, 'rc-state.mjs');

function runReconcile(repoDir, runtimeDir) {
  return spawnSync(process.execPath, [STATE_SCRIPT, 'reconcile', '--repo', repoDir, '--runtime-dir', runtimeDir], { encoding: 'utf8' });
}

// rc-state prints an unsupported path escaped. The gate names the exact path in JSON and escapes the plain
// line itself, so the reversible escape is undone here instead of being applied twice (DEC-245).
function exactPath(message) {
  if (!message.startsWith('rc-state: UNSUPPORTED_PATH: ')) return message;
  return message.replace(/\\(\\|u[0-9a-f]{4})/g, (_, code) => (code === '\\' ? code : String.fromCharCode(parseInt(code.slice(1), 16))));
}

function cmdGate(argv) {
  let opts;
  try {
    opts = parseCommonFlags(argv, {
      positionalMax: 0,
      allow: ['--repo', '--runtime-dir', '--receipt', '--audit', '--contributor', '--min-assurance', '--require-state'],
    });
  } catch (err) {
    return fail(err.message, argv.includes('--json'));
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }

  try {
    const { runtimeDir } = resolvePaths(opts);
    // As supplied: collapsing "link/.." here could select another checkout than git opens (DEC-126, DEC-137).
    const repoDir = opts.repo ?? process.cwd();
    if (opts.minAssurance && !Object.hasOwn(ASSURANCE_RANK, opts.minAssurance)) {
      return fail(`invalid --min-assurance "${opts.minAssurance}" (expected A0..A3)`, opts.json);
    }

    if (!opts.receipt && (opts.audit || opts.contributors)) return fail('audit evidence requires --receipt', opts.json);
    if (opts.receipt && opts.runtimeDir) return fail('--runtime-dir applies to state mode only', opts.json);

    // Mode A: explicit receipt verification
    if (opts.receipt !== undefined) {
      if (opts.requireState) {
        return fail('--receipt and --require-state cannot be combined', opts.json);
      }
      const receiptScript = path.join(HERE, 'rc-receipt.mjs');
      const args = [receiptScript, '--receipt', opts.receipt, '--repo', repoDir];
      if (opts.audit) args.push('--audit', opts.audit);
      for (const author of opts.contributors ?? []) args.push('--contributor', author);
      // The receipt script reads "-" from this process's own stdin: it waits for a slow producer
      // (DEC-149) and must see the bytes as they are, since decoding them here would hide an invalid one.
      const res = spawnSync(process.execPath, args, {
        encoding: 'utf8', stdio: [opts.receipt === '-' ? 'inherit' : 'pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
      });
      // Truncated output can still hold a complete admission record; never judge it.
      if (res.error || res.status === null) {
        return fail(`rc-receipt.mjs did not finish: ${res.error?.message ?? `stopped by ${res.signal}`}`, opts.json);
      }
      let parsed;
      try {
        parsed = JSON.parse(res.stdout);
      } catch {
        return fail(`rc-receipt.mjs returned non-JSON output: ${res.stderr || res.stdout}`, opts.json);
      }
      const floor = opts.minAssurance ?? 'A1';
      const admitted = res.status === 0 && parsed.status === 'ADMITTED';
      // Recheck the live target after admission: HEAD, then a clean tree with the validator's
      // read-only status flags and its search for hidden edits, then HEAD again, so a staged or
      // hidden edit or a switch between the child's view and these checks cannot pass (DEC-063).
      const liveGit = (argv) => {
        const r = spawnSync('git', ['-C', repoDir, ...argv], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        return { ok: !r.error && r.status === 0, stdout: r.stdout ?? '' };
      };
      let stale = false;
      if (admitted) {
        const headArgs = ['rev-parse', '--verify', 'HEAD'];
        const before = liveGit(headArgs);
        const tree = liveGit(['-c', 'core.fsmonitor=false', '--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none']);
        const hidden = tree.ok && tree.stdout.trim() === '' ? workTreeChanges(repoDir, parsed.head_sha) : [];
        const after = liveGit(headArgs);
        const reasons = [];
        if (!before.ok || before.stdout.trim() !== parsed.head_sha) reasons.push('receipt does not cover current HEAD');
        if (!tree.ok) reasons.push('git status failed on the target after admission');
        else if (tree.stdout.trim() !== '') reasons.push('target working tree is not clean after admission');
        reasons.push(...hidden.map((reason) => `${reason} after admission`));
        if (!after.ok || after.stdout.trim() !== before.stdout.trim()) reasons.push('target HEAD changed during gate check');
        stale = reasons.length > 0;
        if (stale) parsed.reasons = reasons;
      }
      let metFloor = admitted && !stale && (ASSURANCE_RANK[parsed.assurance] ?? -1) >= ASSURANCE_RANK[floor];
      if (metFloor) {
        // The receipt decides here, not the task state, except that a task filed under the old
        // name-only layout is never passed over. A runtime that cannot be read may hold one (DEC-244).
        const task = runReconcile(repoDir, runtimeDir);
        if (task.status === null || /^rc-state: (?:LEGACY_STATE|RUNTIME_NOT_A_REPO|RUNTIME_DETACHED|GIT_FAILED): /m.test(task.stderr)) {
          metFloor = false;
          parsed.reasons = [(task.stderr || `rc-state reconcile did not finish: ${task.error?.message ?? task.signal}`).trimEnd()];
        }
      }
      const out = {
        mode: 'receipt',
        status: metFloor ? 'PASS' : 'FAIL',
        achieved_assurance: stale ? null : parsed.assurance ?? null,
        required_assurance: floor,
        reasons: metFloor ? [] : (parsed.reasons?.length ? parsed.reasons : [`achieved ${parsed.assurance ?? 'none'} is below required floor ${floor}`]),
      };
      if (opts.json) console.log(JSON.stringify(out, null, 2));
      else console.log(plain(`rcstack gate: ${out.status} (receipt achieved ${out.achieved_assurance ?? 'none'} / required ${out.required_assurance})${out.reasons.length ? ` — ${out.reasons.join('; ')}` : ''}`));
      return metFloor ? 0 : 1;
    }

    // Mode B / C: shadow-git state check
    const reconcile = () => {
      const rec = runReconcile(repoDir, runtimeDir);
      if (rec.status !== 0 && rec.status !== 2) throw new Error(`rc-state reconcile failed: ${exactPath(rec.stderr || rec.stdout)}`);
      return JSON.parse(rec.stdout);
    };
    const recData = reconcile();

    if (!recData.state) {
      assertIdleRuntime(runtimeDir);
      if (opts.requireState) {
        const out = { mode: 'state', status: 'FAIL', reasons: ['no active rcstack task state (--require-state is set)'] };
        if (opts.json) console.log(JSON.stringify(out, null, 2));
        else console.log(`rcstack gate: FAIL — ${out.reasons[0]}`);
        return 1;
      }
      const out = { mode: 'state', status: 'PASS', note: 'no active task state for this repository and branch' };
      if (opts.json) console.log(JSON.stringify(out, null, 2));
      else console.log(`rcstack gate: PASS (${out.note})`);
      return 0;
    }

    const readShow = () => spawnSync(process.execPath, [STATE_SCRIPT, 'show', '--repo', repoDir, '--runtime-dir', runtimeDir, '--json'], {
      encoding: 'utf8',
    });
    const show = readShow();
    if (show.status !== 0) return fail(`rc-state show failed: ${show.stderr || show.stdout}`, opts.json);
    const state = JSON.parse(show.stdout);
    // Reconcile again after reading the state, so the drift, identity and assurance in one
    // decision come from the same task and the same Git view (DEC-062).
    const finalRec = reconcile();
    // A replacement can repeat the revision, range and summary, so confirm the complete task
    // after the final reconciliation; a missing or changed record fails (DEC-066).
    const confirm = readShow();

    const reasons = [];
    // Every field a reconciliation summary shares with the full task must match it.
    const sameTask = (summary, full) => Boolean(summary && full) &&
      Object.keys(summary).every((key) => JSON.stringify(summary[key]) === JSON.stringify(full[key]));
    const sameGit = ['branch', 'head_sha', 'dirty_paths'].every((key) => recData.git?.[key] === finalRec.git?.[key]);
    const consistent = sameTask(recData.state, state) && sameTask(finalRec.state, state) &&
      confirm.status === 0 && confirm.stdout === show.stdout && sameGit;
    if (!consistent) reasons.push('state changed during gate check');
    if (state.audit?.audit_blockers > 0 || state.audit?.verdict === 'CHANGES_REQUESTED') reasons.push('unresolved audit findings');
    const inSync = recData.in_sync === true && finalRec.in_sync === true && consistent;
    if (recData.in_sync !== true || finalRec.in_sync !== true) {
      const driftData = recData.in_sync !== true ? recData : finalRec;
      const describe = (d) => (d && typeof d === 'object'
        ? [d.code, d.detail].filter((part) => typeof part === 'string' && part !== '').join(': ')
        : String(d ?? ''));
      const details = (Array.isArray(driftData.drift) ? driftData.drift : []).map(describe).filter(Boolean);
      reasons.push(`git drift detected (${details.join('; ') || 'working tree or HEAD moved'})`);
    }
    if (Array.isArray(state.blockers) && state.blockers.length > 0) {
      reasons.push(`open blocker(s): ${state.blockers.join('; ')}`);
    }
    const floor = opts.minAssurance && ASSURANCE_RANK[opts.minAssurance] > ASSURANCE_RANK[state.required_assurance]
      ? opts.minAssurance
      : state.required_assurance;
    if ((ASSURANCE_RANK[state.achieved_assurance] ?? 0) < (ASSURANCE_RANK[floor] ?? 0)) {
      reasons.push(`achieved assurance ${state.achieved_assurance} is below required floor ${floor}`);
    }

    const passed = reasons.length === 0;
    const out = {
      mode: 'state',
      status: passed ? 'PASS' : 'FAIL',
      phase: state.phase,
      achieved_assurance: state.achieved_assurance,
      degraded_single_harness: state.degraded_single_harness,
      degraded_reason: state.degraded_reason,
      overridden: state.overridden,
      required_assurance: floor,
      in_sync: inSync,
      reasons,
    };
    if (opts.json) console.log(JSON.stringify(out, null, 2));
    else console.log(plain(`rcstack gate: ${out.status} (${state.phase}, achieved ${state.achieved_assurance} / floor ${floor})${reasons.length ? ` — ${reasons.join('; ')}` : ''}`));
    return passed ? 0 : 1;
  } catch (err) {
    return fail(err.message, opts.json);
  }
}

export function main(argv) {
  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help') {
    console.log(USAGE);
    return 0;
  }
  const [sub, ...rest] = argv;
  switch (sub) {
    case 'route': return cmdRoute(rest);
    case 'who-reviews': return cmdWhoReviews(rest);
    case 'stats': return cmdStats(rest);
    case 'gate': return cmdGate(rest);
    default: return fail(`unknown rc-cli subcommand: ${sub}`);
  }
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
