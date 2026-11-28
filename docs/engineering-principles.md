# Engineering Principles — `rcstack`

Durable engineering principles that back the concise always-on rules in `rules/engineering.md`.
Use this guide when weighing design trade-offs, writing specs (`contracts/spec.md`), or auditing
changes (`contracts/audit-findings.md`).

## 1. Correctness & Evidence Over Confidence
- **Reproduce before fixing:** Never patch a symptom you have not observed failing. Every bug fix
  starts with a minimal failing test or deterministic reproduction.
- **Mechanical proof beats prose:** Assurance is derived from exit codes, passing tests, clean
  diffs, and independent audit findings — never self-rated confidence (`DEC-004`).
- **Fail closed at every trust boundary:** Validate inputs where they enter. Reject malformed
  paths, symlinks, missing schemas, or unknown flags loudly with a non-zero exit code instead of
  guessing or silently falling back.

## 2. Simplicity, Locality & Minimal Diffs
- **Smallest diff that solves the problem:** Avoid drive-by refactors and speculative hooks.
  Keep each slice tightly bounded so a reviewer can hold the whole diff in working memory.
- **Boring, readable control flow:** Prefer explicit, linear code over clever indirection. Code
  is read and audited far more often than it is written.
- **Single source of truth:** Keep schemas, invariants, and closed sets in one canonical place and
  import or verify them mechanically rather than maintaining hand-synced copies.
- **Extend before adding:** Reuse an existing module, primitive, or pattern before introducing a
  new file or dependency. Every new dependency or guardrail change requires a `DEC-NNN` entry.

## 3. Reversibility & Safe State Transitions
- **Atomic writes and backups:** Never leave a half-written tree or clobber user state. Stage
  changes to a temporary path, validate before promotion, back up modified user files before
  overwriting, and swap atomically.
- **Isolate runtime state from source:** Keep ephemeral state, telemetry, and receipts out of
  source repositories (`DEC-001`, `DEC-005`).
- **Hermetic verification:** Tests must run inside temporary directories with zero writes to the
  host environment, user home, or live network.

## 4. Independent Review & Clear Communication
- **Separate building from auditing:** Fresh-context independent review (`reviewer != builder`)
  catches blind spots that the author cannot see (`DEC-006`).
- **Plain-English handoffs:** Lead Review Maps with a `TLDR - Summary` in plain language before
  diving into risk-ranked code anchors, so a human reviewer grasps intent and impact immediately.
- **Record durable decisions:** When a choice sets a boundary or rejects a plausible alternative,
  write it down with its guardrail in `docs/decisions.md` so future contributors do not relitigate
  or accidentally undo it.
