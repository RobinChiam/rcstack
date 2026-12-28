#!/usr/bin/env node
/**
 * scripts/rc-log.mjs — schema-validated JSONL telemetry appender.
 *
 *   node scripts/rc-log.mjs --json '<payload>' [--runtime-dir <dir>] [--file <path>] [--dry-run]
 *   echo '<payload>' | node scripts/rc-log.mjs
 *
 * Validates one event against contracts/telemetry-event.schema.json, applies the cross-field rules
 * JSON Schema cannot express (no self-review, no unaudited A2/A3, only model names the receipt gate
 * accepts), and appends one compact line to
 * <runtime-dir>/telemetry.jsonl (default $RCSTACK_HOME/runtime when nonempty, else ~/.rcstack/runtime).
 *
 * Prints one JSON object. Exit status: 0 appended (or valid under --dry-run), 1 rejected.
 * Zero dependencies: Node.js >= 20 built-ins only.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { checkSchemaKeywords, validateSchema, sameModel, normalizeModelName, PLAYBOOKS, ASSURANCE_LEVELS, ANY_OF_MISMATCH, TELEMETRY_REQUIRED_FIELDS } from './verify.mjs';
import { modelIdentityError } from './rc-receipt.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SCHEMA = path.join(HERE, '..', 'contracts', 'telemetry-event.schema.json');

let contract;
function shippedContract() {
  if (!contract) {
    const schema = JSON.parse(fs.readFileSync(DEFAULT_SCHEMA, 'utf8'));
    checkSchemaKeywords(schema);
    contract = schema;
  }
  return contract;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Harness effort suffixes do not create extra consensus seats or independent reviewers (DEC-037).
// Every recognized trailing marker is removed; an empty result is no identity at all (DEC-071).
const CONSENSUS_EFFORT_MARKERS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultrathink']);
const TRAILING_EFFORTS = new RegExp(`(?:[^\\p{L}\\p{N}]+(?:${[...CONSENSUS_EFFORT_MARKERS].join('|')}))+[^\\p{L}\\p{N}]*$`, 'iu');
const NON_ASCII = /[^\x20-\x7e]/;
function consensusModelIdentity(name) {
  // Only an older row still holds such a name (DEC-251). Tokens would drop its letters and merge two models.
  if (NON_ASCII.test(name)) return String(name).replace(TRAILING_EFFORTS, '');
  const tokens = String(name).toLowerCase().match(/[a-z]+|\d+/g) ?? [];
  while (tokens.length > 0 && CONSENSUS_EFFORT_MARKERS.has(tokens.at(-1))) tokens.pop();
  return tokens.join(' ');
}
function sameConsensusModel(a, b) {
  const x = consensusModelIdentity(a);
  const y = consensusModelIdentity(b);
  if (!x || !y || !sameModel(x, y)) return false;
  if (NON_ASCII.test(x) || NON_ASCII.test(y)) return true;
  // Preserve matches based on provider prefixes or version movement. Only the flattened
  // spelling can hide two different explicit component boundaries (DEC-073).
  if (normalizeModelName(x) !== normalizeModelName(y)) return true;
  // Both spellings have the same letters and digits. Align by digit offsets, not array
  // index: a compact snapshot can absorb a neighboring version without moving later runs.
  const components = label => {
    const spaced = label.replace(/\b(?:\d{4} \d{2} \d{2}|\d{8})\b/g,
      stamp => '#' + stamp.replaceAll(' ', '') + '#');
    const explicit = new Map();
    let offset = 0;
    for (const run of spaced.match(/\d+(?: \d+)*/g) ?? []) {
      const end = offset + run.replaceAll(' ', '').length;
      if (run.includes(' ')) explicit.set(`${offset}-${end}`, run);
      offset = end;
    }
    return explicit;
  };
  const right = components(y);
  for (const [span, run] of components(x)) {
    if (right.has(span) && right.get(span) !== run) return false;
  }
  return true;
}

/** The declared-identity comparison this appender applies to an event of the given playbook. */
export function modelComparator(playbook) {
  return playbook === 'consensus' ? sameConsensusModel : sameModel;
}

/** Count models using the active playbook's declared-identity comparison. */
function distinctModelCount(list, compare) {
  const unique = [];
  for (const name of list) {
    if (!unique.some((seen) => compare(seen, name))) unique.push(name);
  }
  return unique.length;
}

/**
 * True when every builder was reviewed by at least one model other than itself. Models are
 * compared by identity, not spelling: a display name and its catalog id are the same model.
 */
function independentlyReviewed(event, compare = sameModel) {
  return event.reviewers.length > 0 && event.builders.every((b) => event.reviewers.some((r) => !compare(r, b)));
}

/** Counts past the safe integer range are already altered when parsed. Call only on a schema-valid event. */
export function countErrors(event) {
  return ['verify_attempts', 'audit_accepted', 'audit_dismissed']
    .filter((field) => !(isPlainObject(event[field]) ? Object.values(event[field]) : [event[field]]).every(Number.isSafeInteger))
    .map((field) => `${field} count is too large to store exactly (maximum ${Number.MAX_SAFE_INTEGER})`);
}

const COUNT_FIELDS = ['audit_accepted', 'audit_dismissed'];

const holdsIdentifier = (name) => modelIdentityError(name)?.startsWith('model identity contains an opaque identifier');

/**
 * The schema errors of an event, without the opaque identifiers in its count keys (DEC-251). The validator
 * names a count by its key, so the messages come from a copy in which each such key is replaced by its
 * position: the identifier never enters them, and nothing is searched for in text. The copy may satisfy a
 * rule about names that the event broke, so the refusal of the key is added, and the list is never empty.
 */
function schemaErrors(event, schema) {
  const errors = validateSchema(event, schema);
  const masked = { ...event };
  const refusals = [];
  for (const field of COUNT_FIELDS) {
    if (!isPlainObject(event[field]) || !errors.some((e) => e.startsWith(`$.${field}.`))) continue; // no key is named
    if (!Object.keys(event[field]).some(holdsIdentifier)) continue;
    masked[field] = Object.fromEntries(Object.entries(event[field])
      .map(([key, count], i) => [holdsIdentifier(key) ? `(opaque identifier, key ${i + 1})` : key, count]));
    refusals.push(`${field}: ${modelIdentityError(Object.keys(event[field]).find(holdsIdentifier))}`);
  }
  if (refusals.length === 0) return errors;
  // A schema of the caller may require a key by its own name; its absence from the copy is no error.
  const real = (e) => errors.includes(e) || COUNT_FIELDS.some((field) => e.startsWith(`$.${field}.(opaque identifier, key `));
  return [...validateSchema(masked, schema).filter(real), ...refusals];
}

/** Cross-field rules. Call only on a schema-valid event. */
export function semanticErrors(event) {
  const errors = countErrors(event);
  const compare = modelComparator(event.playbook);
  // Every name must be one the receipt gate accepts. A refused name is reported here, by the gate's own
  // reason, and takes no part in the comparisons below, which would repeat it (DEC-251).
  const accepted = {};
  for (const field of ['builders', 'reviewers', ...COUNT_FIELDS]) {
    const names = Array.isArray(event[field]) ? event[field] : Object.keys(event[field]);
    accepted[field] = names.filter((name) => {
      const reason = modelIdentityError(name);
      if (reason !== null) errors.push(`${field}: ${reason}`);
      return reason === null;
    });
  }
  const { builders, reviewers } = accepted;
  const allAccepted = builders.length === event.builders.length && reviewers.length === event.reviewers.length;
  for (const field of ['builders', 'reviewers']) {
    const list = accepted[field];
    const twin = list.find((name, i) => list.slice(0, i).some((other) => compare(other, name)));
    if (twin !== undefined) errors.push(`${field} lists the same model twice under different spellings ("${twin}")`);
  }
  const overlap = builders.filter((b) => reviewers.some((r) => compare(r, b)));

  // reviewer != builder. Degraded runs had no independent reviewer at all, so reviewers and audit
  // counts must be empty; on audited runs, overlap is only legitimate when several builders
  // cross-reviewed each other so nobody reviewed only their own work.
  if (event.degraded_single_harness) {
    if (event.reviewers.length > 0) {
      errors.push('degraded_single_harness run must have empty reviewers (no independent audit ran)');
    }
    for (const field of ['audit_accepted', 'audit_dismissed']) {
      if (Object.keys(event[field]).length > 0) {
        errors.push(`degraded_single_harness run must have empty ${field} (no independent audit ran)`);
      }
    }
  } else if (overlap.length > 0 && event.playbook !== 'consensus') {
    if (event.builders.length === 1) {
      errors.push(`self-review: "${overlap[0]}" is the sole builder and is also listed as a reviewer (reviewer != builder)`);
    } else if (allAccepted && !independentlyReviewed(event)) {
      const alone = event.builders.filter((b) => !event.reviewers.some((r) => !sameModel(r, b)));
      errors.push(`self-review: no reviewer other than itself for builder(s) ${alone.map((b) => `"${b}"`).join(', ')}`);
    }
  }

  // Consensus-specific semantic validation (DEC-035): checks declared contributor identities and
  // sole-auditor separation without claiming to prove live subagent execution, seat occupancy,
  // or blind rounds. A below-minimum participant attempt is incomplete and must not be logged as
  // a completed consensus run; degraded single-harness runs keep the zero-reviewer / <=A1 cap.
  if (event.playbook === 'consensus') {
    for (const field of ['builders', 'reviewers']) {
      for (const name of event[field]) {
        if (consensusModelIdentity(name) === '') errors.push(`consensus ${field} entry "${name}" has no model identity after removing effort markers`);
      }
    }
    const named = builders.filter((name) => consensusModelIdentity(name) !== '');
    const distinctBuilders = distinctModelCount(named, compare);
    if (distinctBuilders < 3) {
      errors.push(`consensus requires at least 3 identity-distinct contributors in builders (got ${distinctBuilders})`);
    }
    if (!event.degraded_single_harness) {
      if (event.reviewers.length !== 1) {
        errors.push(`consensus requires exactly 1 formal reviewer on a non-degraded audited run (got ${event.reviewers.length})`);
      }
      if (overlap.length > 0) {
        errors.push(
          `consensus forbids contributor/reviewer overlap: ${overlap.map((b) => `"${b}"`).join(', ')} contributed to the panel/report and cannot serve as formal auditor`,
        );
      }
    }
  }

  // A2 and A3 include an independent audit by definition; a row may not claim them without one.
  // A degraded single-harness run had no independent reviewer, so it tops out at A1.
  if (ASSURANCE_LEVELS.indexOf(event.achieved_assurance) >= 2) {
    if (event.degraded_single_harness) {
      errors.push(`achieved_assurance ${event.achieved_assurance} is impossible for a degraded_single_harness run: without an independent reviewer it tops out at A1`);
    } else if (event.reviewers.length === 0 || (allAccepted && !independentlyReviewed(event, compare))) {
      errors.push(`achieved_assurance ${event.achieved_assurance} requires an independent audit: every builder needs a reviewer other than itself`);
    }
  }

  // Branch labels may nest with "/", but never name an absolute POSIX, Windows drive-rooted or
  // network location from any machine. The diagnostic never echoes the supplied path (DEC-074).
  if (/^(?:[\\/]|[A-Za-z]:[\\/])/.test(event.branch)) {
    errors.push('branch must be a branch name, not an absolute filesystem path');
  }

  if (event.escalated_from_tier !== null && event.escalated_from_tier >= event.risk_tier) {
    errors.push(`escalated_from_tier ${event.escalated_from_tier} must be below risk_tier ${event.risk_tier}`);
  }

  const playbook = PLAYBOOKS.find((p) => p.name === event.playbook);
  if (playbook && `rcstack-${playbook.domain}` !== event.profile) {
    errors.push(`playbook "${event.playbook}" belongs to rcstack-${playbook.domain}, not ${event.profile}`);
  }

  if (!event.degraded_single_harness) {
    for (const field of ['audit_accepted', 'audit_dismissed']) {
      for (const model of accepted[field]) {
        if (!reviewers.some((r) => compare(r, model))) errors.push(`${field} counts findings for "${model}", which is not listed in reviewers`);
      }
    }
  }

  // Date.parse() rolls impossible dates over (February 31 becomes March 3), so round-trip it.
  const parsed = new Date(event.ts);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 19) !== event.ts.slice(0, 19)) {
    errors.push(`ts "${event.ts}" is not a real date-time`);
  }
  return errors;
}

/** Schema errors, then (only when the shape is valid) cross-field errors. */
export function validateEvent(event, schema = shippedContract()) {
  if (!isPlainObject(event)) return ['$: the telemetry payload must be a JSON object'];
  // Extra constraints cannot replace the event contract or mask its specific diagnostics.
  const canonical = shippedContract();
  const extra = schema === canonical ? [] : schemaErrors(event, schema);
  const errors = schemaErrors(event, canonical);
  if (errors.length === 0) return extra.length ? extra : semanticErrors(event);
  // If every property passed shape/type checks and only a root cross-field rule failed,
  // return the specific semantic errors instead of a generic shape mismatch.
  if (errors.length === 1 && errors[0] === `$: ${ANY_OF_MISMATCH}`) {
    const semantic = semanticErrors(event);
    if (semantic.length > 0) return semantic;
  }
  return errors;
}

/** Append one line. Refuses to follow a symlink, and repairs a missing trailing newline first. */
export function appendLine(file, line) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Reject known non-regular entries before opening. Check the descriptor again after open.
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error(`${file} is not a regular file`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  // One descriptor serves the separator decision and the append, so a log renamed into place
  // between them cannot pair one file's last byte with another file's contents (DEC-069).
  // O_NONBLOCK keeps a pipe swapped in after the check from blocking the open; fstat rejects it.
  const flags = fs.constants.O_RDWR | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
  const fd = fs.openSync(file, flags, 0o600);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error(`${file} is not a regular file`);
    let prefix = '';
    if (st.size > 0) {
      const last = Buffer.alloc(1);
      if (fs.readSync(fd, last, 0, 1, st.size - 1) !== 1) throw new Error('telemetry log changed while reading its tail');
      if (last[0] !== 0x0a) prefix = '\n';
    }
    // Count UTF-8 bytes, not characters, including any repaired separator (DEC-068).
    const data = Buffer.from(`${prefix}${line}\n`, 'utf8');
    const written = fs.writeSync(fd, data);
    // Truncation after a short write could erase a concurrent writer's bytes.
    if (written !== data.length) {
      throw new Error(`short write: ${written} of ${data.length} bytes appended. Partial bytes were left in place.`);
    }
    return data.length;
  } finally {
    fs.closeSync(fd);
  }
}

const USAGE = `Usage: node scripts/rc-log.mjs [--json '<payload>'] [--runtime-dir <dir>] [--file <path>] [--schema <path>] [--dry-run]

  --json         telemetry event as a JSON object (default: read it from stdin)
  --runtime-dir  directory holding telemetry.jsonl (default: $RCSTACK_HOME/runtime, else ~/.rcstack/runtime)
  --file         append to this file instead of <runtime-dir>/telemetry.jsonl
  --schema       additional event constraints (the shipped telemetry contract always applies)
  --dry-run      validate and print the line without writing anything
Prints a JSON result. Exit status: 0 appended or valid, 1 rejected.`;

function reject(errors) {
  console.log(JSON.stringify({ status: 'REJECTED', errors }, null, 2));
  return 1;
}

/**
 * Read all of stdin. Importing node:process leaves a piped descriptor 0 non-blocking, so a single
 * readFileSync(0) fails with EAGAIN whenever the producer is behind; wait for it instead.
 */
export function readStdin() {
  const idle = new Int32Array(new SharedArrayBuffer(4));
  const chunk = Buffer.alloc(64 * 1024);
  const chunks = [];
  for (;;) {
    let size = 0;
    try {
      size = fs.readSync(0, chunk, 0, chunk.length, null);
    } catch (err) {
      if (err.code === 'EAGAIN') {
        Atomics.wait(idle, 0, 0, 20);
        continue;
      }
      if (err.code !== 'EOF') throw err; // Windows reports a closed pipe as EOF.
    }
    if (size === 0) return Buffer.concat(chunks).toString('utf8');
    chunks.push(Buffer.from(chunk.subarray(0, size)));
  }
}

/**
 * The absolute path for a selected location. Node resolves ".." by text and the file system by
 * following links, so a ".." behind a link or a missing directory can name another installation.
 * Such a path is refused instead of choosing one meaning (DEC-235): this throws an Error whose message
 * starts with `<label> is ambiguous: <given>`. It only inspects the file system. The CLI and task state
 * apply this same function to their runtime locations (DEC-242).
 */
export function selectedPath(given, label) {
  const raw = path.isAbsolute(given) ? given : `${process.cwd()}/${given}`;
  const resolved = path.resolve(raw);
  const segments = raw.split('/');
  const last = segments.lastIndexOf('..');
  if (last === -1) return resolved;
  const prefix = segments.slice(0, last + 1).join('/');
  try {
    const physical = fs.statSync(prefix, { bigint: true });
    const text = fs.statSync(path.resolve(prefix), { bigint: true });
    if (physical.dev === text.dev && physical.ino === text.ino) return resolved;
  } catch {
    // A component that cannot be inspected confirms nothing.
  }
  throw new Error(`${label} is ambiguous: ${given} does not reliably resolve to ${resolved}; pass its direct path`);
}

export function main(argv) {
  const opts = { json: null, runtimeDir: null, file: null, schema: DEFAULT_SCHEMA, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    // A value is never empty, and a separate value never starts with "--" (DEC-067): otherwise a
    // missing argument could swallow --dry-run, or an empty one could resolve to the working directory.
    const value = () => {
      let v;
      if (eq !== -1) v = arg.slice(eq + 1);
      else {
        i += 1;
        if (i >= argv.length || argv[i].startsWith('--')) throw new Error(`${flag} needs a value`);
        v = argv[i];
      }
      if (v === '') throw new Error(`${flag} needs a nonempty value`);
      return v;
    };
    try {
      if ((flag === '--help' || flag === '--dry-run') && eq !== -1) throw new Error(`${flag} takes no value`);
      if (flag === '--help' || flag === '-h') {
        console.log(USAGE);
        return 0;
      } else if (flag === '--dry-run') opts.dryRun = true;
      else if (flag === '--json') opts.json = value();
      else if (flag === '--runtime-dir') opts.runtimeDir = value();
      else if (flag === '--file') opts.file = value();
      else if (flag === '--schema') opts.schema = value();
      else throw new Error(`unknown argument "${arg}"`);
    } catch (err) {
      console.error(USAGE);
      return reject([`usage: ${err.message}`]);
    }
  }

  let schema;
  try {
    schema = shippedContract();
  } catch (err) {
    return reject([`cannot load schema ${DEFAULT_SCHEMA}: ${err.message}`]);
  }
  if (opts.schema !== DEFAULT_SCHEMA) {
    try {
      const file = fs.realpathSync.native(opts.schema);
      if (file !== fs.realpathSync.native(DEFAULT_SCHEMA)) schema = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      return reject([`cannot load schema ${opts.schema}: ${err.message}`]);
    }
  }

  let event;
  try {
    event = JSON.parse(opts.json ?? readStdin());
  } catch (err) {
    return reject([`payload is not valid JSON: ${err.message}`]);
  }

  let errors;
  try {
    errors = validateEvent(event, schema);
  } catch (err) {
    return reject([`schema ${opts.schema} is unusable: ${err.message}`]);
  }
  if (errors.length > 0) return reject(errors);

  // The canonical field list fixes the stored shape and order, whatever the schema layout (DEC-070).
  const ordered = {};
  for (const key of TELEMETRY_REQUIRED_FIELDS) ordered[key] = event[key];
  const line = JSON.stringify(ordered);
  // Explicit flags win; otherwise a nonempty RCSTACK_HOME selects the runtime that stats reads (DEC-072).
  let file;
  try {
    if (opts.file !== null) file = selectedPath(opts.file, '--file');
    else if (opts.runtimeDir !== null) file = path.join(selectedPath(opts.runtimeDir, '--runtime-dir'), 'telemetry.jsonl');
    else {
      const override = process.env.RCSTACK_HOME;
      if (override && /[\r\n]/.test(override)) return reject(['RCSTACK_HOME must not contain a newline']);
      const root = override ? selectedPath(override, 'RCSTACK_HOME') : path.join(selectedPath(os.homedir(), 'the home directory'), '.rcstack');
      file = path.join(root, 'runtime', 'telemetry.jsonl');
    }
  } catch (err) {
    return reject([err.message]);
  }

  if (opts.dryRun) {
    console.log(JSON.stringify({ status: 'DRY_RUN', file, line }, null, 2));
    return 0;
  }
  try {
    const bytes = appendLine(file, line);
    console.log(JSON.stringify({ status: 'APPENDED', file, bytes }, null, 2));
    return 0;
  } catch (err) {
    return reject([`cannot append to ${file}: ${err.message}`]);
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
