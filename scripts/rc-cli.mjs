#!/usr/bin/env node
/**
 * scripts/rc-cli.mjs — structured zero-dependency subcommands for the `rcstack` CLI (v0.3.1):
 *   route <playbook>     static profile & playbook routing projection
 *   who-reviews <model>  review_matrix lookup with sameModel identity matching
 *   stats                telemetry.jsonl summary (excluding degraded runs from reviewer metrics)
 *   gate                 non-interactive pre-push / CI assurance gate
 *
 * Node.js >=20 ESM built-ins + ./verify.mjs only (zero npm dependencies).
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
  sameModel,
  isGateExempt,
} from './verify.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSURANCE_RANK = Object.freeze({ A0: 0, A1: 1, A2: 2, A3: 3 });
const DOMAINS = Object.freeze(['engineering', 'study', 'research']);
const MAIN_PROFILE = 'rcstack-main.yaml';

const USAGE = `Usage: node scripts/rc-cli.mjs <route|who-reviews|stats|gate> [options]

  route <playbook>       [--domain <engineering|study|research>] [--tier <0-3>] [--home <dir>] [--rcstack-home <dir>] [--json]
  who-reviews <builder>  [--domain <engineering|study|research>] [--tier <0-3>] [--home <dir>] [--rcstack-home <dir>] [--json]
  stats                  [--since <Nd|Nh|YYYY-MM-DD>] [--repo <name>] [--profile <id>] [--runtime-dir <dir>] [--home <dir>] [--rcstack-home <dir>] [--json]
  gate                   [--repo <dir>] [--runtime-dir <dir>] [--receipt <file|-> [--audit <file>] [--contributor <identity> ...]] [--min-assurance <A0-A3>] [--require-state] [--home <dir>] [--rcstack-home <dir>] [--json]`;

function fail(message, asJson = false) {
  if (asJson) {
    console.log(JSON.stringify({ status: 'ERROR', error: message }, null, 2));
  } else {
    console.error(`rcstack: error: ${message}`);
  }
  return 1;
}

function resolvePaths(opts) {
  const homeDir = opts.home ?? process.env.HOME ?? os.homedir();
  const rcHome = opts.rcstackHome ?? process.env.RCSTACK_HOME ?? path.join(homeDir, '.rcstack');
  if (`${homeDir}${rcHome}`.includes('\n')) throw new Error('paths must not contain a newline');
  const distDir = path.join(rcHome, 'dist');
  const runtimeDir = opts.runtimeDir ?? path.join(rcHome, 'runtime');
  return { homeDir, rcHome, distDir, runtimeDir };
}

function loadSchema(distDir) {
  const candidates = [
    path.join(distDir, 'defaults/profiles/schema.json'),
    path.join(HERE, '../defaults/profiles/schema.json'),
    path.join(HERE, '../profiles/schema.json'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && !fs.lstatSync(candidate).isSymbolicLink()) {
      return JSON.parse(fs.readFileSync(candidate, 'utf8'));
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

  const text = fs.readFileSync(sourcePath, 'utf8');
  const docRes = checkProfileDocument(text, schema);
  if (docRes.errors.length === 0 && docRes.profiles[`rcstack-${domain}`]) {
    return { profile: docRes.profiles[`rcstack-${domain}`], sourcePath, sourceKind };
  }
  const legacyRes = checkProfileText(text, schema);
  if (legacyRes.errors.length === 0 && legacyRes.profile?.domain === domain) {
    return { profile: legacyRes.profile, sourcePath, sourceKind };
  }
  const errs = docRes.errors.length > 0 ? docRes.errors : legacyRes.errors;
  throw new Error(`profile ${sourcePath} failed validation: ${errs.join('; ')}`);
}

function parseFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(markdown);
  if (!match) throw new Error('playbook is missing YAML frontmatter');
  return parseYaml(match[1]);
}

function resolveReviewerFor(profile, builderModel, tier) {
  const caps = profile.capabilities ?? {};
  for (const [cap, binding] of Object.entries(caps)) {
    if (binding?.exclusive === true && typeof binding.model === 'string' && sameModel(binding.model, builderModel)) {
      return { error: `"${builderModel}" is bound to exclusive capability "${cap}" and cannot build or be reviewed` };
    }
  }
  const matrix = profile.review_matrix ?? {};
  const entries = Object.entries(matrix).filter(([k]) => k !== 'default_fallback');
  const found = entries.find(([key]) => sameModel(key, builderModel));
  const defaultFb = matrix.default_fallback;
  if (found) {
    const [canonical, entry] = found;
    const effectiveFallback = entry.fallback ?? defaultFb;
    const activePrimary = tier === 1 && entry.tier1_primary ? entry.tier1_primary : entry.primary;
    return {
      listed: true,
      builder: canonical,
      primary: entry.primary,
      tier1_primary: entry.tier1_primary ?? null,
      active_primary: activePrimary,
      fallback: effectiveFallback,
    };
  }
  if (defaultFb && sameModel(defaultFb, builderModel)) {
    return { error: `unlisted builder "${builderModel}" equals default_fallback "${defaultFb}" (self-review forbidden)` };
  }
  return {
    listed: false,
    builder: builderModel,
    primary: null,
    tier1_primary: null,
    active_primary: defaultFb ?? null,
    fallback: defaultFb ?? null,
  };
}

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
    return fail(err.message);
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
    const fm = parseFrontmatter(fs.readFileSync(pbPath, 'utf8'));

    let tier = fm.default_tier;
    if (opts.tier !== undefined) {
      if (!/^[0-3]$/.test(opts.tier)) return fail(`invalid --tier "${opts.tier}" (expected 0..3)`, opts.json);
      const requested = Number(opts.tier);
      if (requested < fm.default_tier) {
        return fail(`cannot lower tier to T${requested} below playbook default T${fm.default_tier}`, opts.json);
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
    const verifyExempt = tier === fm.default_tier &&
      isGateExempt('require_verify', pbMeta) && isGateExempt('require_verify', installed);
    const requiredAssurance = verifyExempt
      ? fm.required_assurance
      : ASSURANCE_RANK[tierPolicy.required_assurance] >= ASSURANCE_RANK[fm.required_assurance]
        ? tierPolicy.required_assurance
        : fm.required_assurance;

    const capabilityChains = {};
    const builderModels = new Set();
    for (const cap of fm.required_capabilities ?? []) {
      if (cap === 'independent_reviewer') continue;
      const binding = profile.capabilities[cap];
      if (!binding) continue;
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

    const reviewers = {};
    for (const model of builderModels) {
      reviewers[model] = resolveReviewerFor(profile, model, tier);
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
    console.log(`  profile:     ${result.profile} [${result.profile_source}]`);
    console.log(`  playbook:    ${result.playbook}`);
    console.log(`  tier/floor:  T${tier} (${requiredAssurance})`);
    console.log(`  gates:       ${Object.entries(gates).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'}`);
    console.log('  capabilities:');
    for (const [cap, c] of Object.entries(capabilityChains)) {
      const parts = [c.primary];
      if (c.secondary) parts.push(`sec: ${c.secondary}`);
      if (c.fallback) parts.push(`fb: ${c.fallback}`);
      if (c.paired) parts.push(`paired: ${c.paired}`);
      if (c.companion) parts.push(`companion: ${c.companion}`);
      if (c.exclusive) parts.push('exclusive');
      console.log(`    - ${cap}: ${parts.join(' | ')}`);
    }
    if (Object.keys(reviewers).length > 0) {
      console.log('  reviewers:');
      for (const [builder, rev] of Object.entries(reviewers)) {
        const t1 = rev.tier1_primary ? ` (T1: ${rev.tier1_primary})` : '';
        console.log(`    - ${builder} -> primary: ${rev.primary}${t1}, fallback: ${rev.fallback}`);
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
    return fail(err.message);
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
    const { profile, sourcePath, sourceKind } = loadEffectiveProfile(rcHome, distDir, domain);
    const rev = resolveReviewerFor(profile, builder, tier);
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
    console.log(`  profile:         ${out.profile} [${out.profile_source}]`);
    console.log(`  builder:         ${out.builder}${out.listed ? '' : ' (unlisted in review_matrix)'}`);
    console.log(`  active primary:  ${out.active_primary} (T${tier})`);
    if (out.primary) console.log(`  primary:         ${out.primary}`);
    if (out.tier1_primary) console.log(`  tier1_primary:   ${out.tier1_primary}`);
    console.log(`  fallback:        ${out.fallback}`);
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
    if (!Number.isNaN(ts)) return ts;
  }
  throw new Error(`invalid --since "${since}" (expected <N>d, <N>h, or YYYY-MM-DD)`);
}

function cmdStats(argv) {
  let opts;
  try {
    opts = parseCommonFlags(argv, { positionalMax: 0, allow: ['--since', '--repo', '--profile', '--runtime-dir'] });
  } catch (err) {
    return fail(err.message);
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

    if (fs.existsSync(logFile)) {
      if (fs.lstatSync(logFile).isSymbolicLink()) return fail(`refusing to read symlinked telemetry file: ${logFile}`, opts.json);
      const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.trim() === '') return;
        let row;
        try {
          row = JSON.parse(line);
        } catch (err) {
          summary.malformed_rows += 1;
          console.error(`rcstack stats: warning: line ${idx + 1} is invalid JSON (${err.message})`);
          return;
        }
        if (!row || typeof row !== 'object' || typeof row.ts !== 'string' || !Array.isArray(row.builders)) {
          summary.malformed_rows += 1;
          console.error(`rcstack stats: warning: line ${idx + 1} is missing required telemetry fields`);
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
        summary.verify_attempts_total += Number(row.verify_attempts ?? 0);

        for (const b of row.builders) {
          summary.builders[b] = (summary.builders[b] ?? 0) + 1;
        }

        // DEC-017: degraded_single_harness rows never supply independent reviewer evidence.
        if (row.degraded_single_harness !== true) {
          for (const r of row.reviewers ?? []) {
            if (!summary.reviewers[r]) summary.reviewers[r] = { runs: 0, accepted: 0, dismissed: 0 };
            summary.reviewers[r].runs += 1;
          }
          for (const [m, count] of Object.entries(row.audit_accepted ?? {})) {
            if (!summary.reviewers[m]) summary.reviewers[m] = { runs: 0, accepted: 0, dismissed: 0 };
            summary.reviewers[m].accepted += Number(count);
          }
          for (const [m, count] of Object.entries(row.audit_dismissed ?? {})) {
            if (!summary.reviewers[m]) summary.reviewers[m] = { runs: 0, accepted: 0, dismissed: 0 };
            summary.reviewers[m].dismissed += Number(count);
          }
        }
      });
    }

    if (summary.total_runs > 0) {
      summary.verify_attempts_avg = Number((summary.verify_attempts_total / summary.total_runs).toFixed(2));
    }

    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2));
      return 0;
    }

    console.log('rcstack stats');
    console.log(`  telemetry:       ${summary.file}`);
    console.log(`  runs:            ${summary.total_runs} (floor met: ${summary.floor_met}, assurance gaps: ${summary.assurance_gaps}, degraded: ${summary.degraded_runs}, overrides: ${summary.overridden_runs}, escalations: ${summary.escalated_runs})`);
    console.log(`  verify attempts: total ${summary.verify_attempts_total}, avg ${summary.verify_attempts_avg}`);
    if (summary.malformed_rows > 0) console.log(`  malformed rows:  ${summary.malformed_rows}`);
    if (Object.keys(summary.by_tier).length > 0) {
      console.log(`  by tier:         ${Object.entries(summary.by_tier).map(([k, v]) => `${k}=${v}`).join(', ')}`);
    }
    if (Object.keys(summary.builders).length > 0) {
      console.log(`  builders:        ${Object.entries(summary.builders).map(([k, v]) => `${k}=${v}`).join(', ')}`);
    }
    if (Object.keys(summary.reviewers).length > 0) {
      console.log('  reviewers (independent only, DEC-017):');
      for (const [m, r] of Object.entries(summary.reviewers)) {
        console.log(`    - ${m}: runs=${r.runs}, accepted=${r.accepted}, dismissed=${r.dismissed}`);
      }
    }
    return 0;
  } catch (err) {
    return fail(err.message, opts.json);
  }
}

// ---------------------------------------------------------------------------- gate
function cmdGate(argv) {
  let opts;
  try {
    opts = parseCommonFlags(argv, {
      positionalMax: 0,
      allow: ['--repo', '--runtime-dir', '--receipt', '--audit', '--contributor', '--min-assurance', '--require-state'],
    });
  } catch (err) {
    return fail(err.message);
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }

  try {
    const { runtimeDir } = resolvePaths(opts);
    const repoDir = path.resolve(opts.repo ?? process.cwd());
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
      const spawnOpts = { encoding: 'utf8' };
      if (opts.receipt === '-') {
        spawnOpts.input = fs.readFileSync(0, 'utf8');
      }
      const args = [receiptScript, '--receipt', opts.receipt, '--repo', repoDir];
      if (opts.audit) args.push('--audit', opts.audit);
      for (const author of opts.contributors ?? []) args.push('--contributor', author);
      const res = spawnSync(process.execPath, args, spawnOpts);
      let parsed;
      try {
        parsed = JSON.parse(res.stdout);
      } catch {
        return fail(`rc-receipt.mjs returned non-JSON output: ${res.stderr || res.stdout}`, opts.json);
      }
      const floor = opts.minAssurance ?? 'A1';
      const admitted = res.status === 0 && parsed.status === 'ADMITTED';
      const head = spawnSync('git', ['-C', repoDir, 'rev-parse', '--verify', 'HEAD'], { encoding: 'utf8' });
      const stale = admitted && (head.status !== 0 || head.stdout.trim() !== parsed.head_sha);
      if (stale) parsed.reasons = ['receipt does not cover current HEAD'];
      const metFloor = admitted && !stale && (ASSURANCE_RANK[parsed.assurance] ?? -1) >= ASSURANCE_RANK[floor];
      const out = {
        mode: 'receipt',
        status: metFloor ? 'PASS' : 'FAIL',
        achieved_assurance: stale ? null : parsed.assurance ?? null,
        required_assurance: floor,
        reasons: metFloor ? [] : (parsed.reasons?.length ? parsed.reasons : [`achieved ${parsed.assurance ?? 'none'} is below required floor ${floor}`]),
      };
      if (opts.json) console.log(JSON.stringify(out, null, 2));
      else console.log(`rcstack gate: ${out.status} (receipt achieved ${out.achieved_assurance ?? 'none'} / required ${out.required_assurance})${out.reasons.length ? ` — ${out.reasons.join('; ')}` : ''}`);
      return metFloor ? 0 : 1;
    }

    // Mode B / C: shadow-git state check
    const stateScript = path.join(HERE, 'rc-state.mjs');
    const rec = spawnSync(process.execPath, [stateScript, 'reconcile', '--repo', repoDir, '--runtime-dir', runtimeDir], {
      encoding: 'utf8',
    });
    if (rec.status !== 0 && rec.status !== 2) {
      return fail(`rc-state reconcile failed: ${rec.stderr || rec.stdout}`, opts.json);
    }
    const recData = JSON.parse(rec.stdout);

    if (!recData.state) {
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

    const show = spawnSync(process.execPath, [stateScript, 'show', '--repo', repoDir, '--runtime-dir', runtimeDir, '--json'], {
      encoding: 'utf8',
    });
    if (show.status !== 0) return fail(`rc-state show failed: ${show.stderr || show.stdout}`, opts.json);
    const state = JSON.parse(show.stdout);

    const reasons = [];
    if (state.rev !== recData.state.rev || state.head_sha !== recData.state.head_sha) {
      reasons.push('state changed during gate check');
    }
    if (state.audit?.audit_blockers > 0 || state.audit?.verdict === 'CHANGES_REQUESTED') reasons.push('unresolved audit findings');
    if (!recData.in_sync) {
      reasons.push(`git drift detected (${(recData.drift ?? []).join('; ') || 'working tree or HEAD moved'})`);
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
      in_sync: recData.in_sync,
      reasons,
    };
    if (opts.json) console.log(JSON.stringify(out, null, 2));
    else console.log(`rcstack gate: ${out.status} (${state.phase}, achieved ${state.achieved_assurance} / floor ${floor})${reasons.length ? ` — ${reasons.join('; ')}` : ''}`);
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
