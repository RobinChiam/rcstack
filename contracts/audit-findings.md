# Contract: Audit Findings

**Produced by:** the `independent_reviewer`, during `AUDITING`, in a fresh context.
**Consumed by:** `rc-router`, which has each finding fixed, or dismisses one that does not block
shipping, and records the outcome in the Review Map's Cross-Model Audit Ledger.

The reviewer is a different model from the builder and sees only the diff, the spec, and the
repo's rules. It does not see the builder's reasoning. It reports; it never edits.

## Template

```markdown
# Audit Findings: <change>

## Metadata

- builder_model: <all models that authored committed content in this range>
- reviewer_model: <model that reviewed it — must differ from builder_model>
- fresh_context: true
- diff_scope: <base_sha>..<head_sha> (<n> files)

## Findings

### Blocker

- `path/to/file.ext:42`
  - impact: <what breaks, for whom, under what input>
  - concrete_fix: <the specific change that resolves it>

### Major

- `path/to/file.ext:88`
  - impact: <...>
  - concrete_fix: <...>

### Nit

- `path/to/file.ext:120`
  - impact: <...>
  - concrete_fix: <...>

## Verdict

APPROVE | CHANGES_REQUESTED
```

## Severity

- **Blocker** — wrong behavior, data loss, a security hole, a broken invariant, or an unmet
  acceptance criterion. The change cannot ship.
- **Major** — a real defect or risk that needs fixing but does not make the change wrong for its
  stated purpose: a missing failure-mode test, a fragile edge, a misleading contract.
- **Nit** — style, naming, and small clarity improvements. Never blocks.

## Rules

- Metadata is mandatory. Require `fresh_context: true`. The sole reviewer must differ from
  every author of committed content, including specifications, evidence and repairs. A read-only
  lookup does not make a helper an author. Apply any stricter playbook exclusions.
- Resolve both ends of `diff_scope` to full commit IDs. For integrated review they must equal
  the task base and verified HEAD. A later edit requires fresh verification and re-audit.
- Group findings strictly under `Blocker`, `Major`, and `Nit`. Write `None.` under an empty group.
- Every finding has an exact `file:line`, an `impact`, and a `concrete_fix`. "Consider improving"
  is not a finding.
- Verdict is `CHANGES_REQUESTED` when any `Blocker` is open (Tier 3: any `Blocker` or `Major`);
  otherwise `APPROVE`.
- One audit has one reviewer. A fallback reviewer replaces an unreachable primary; it is never
  added as a second opinion.
- The reviewer does not modify files. Fixes go back through `EXECUTING` to a builder.

## Machine-readable summary

The reviewer supplies a separate strict JSON object outside the target repository alongside
the human findings. Include exactly these fields. Replace placeholders with actual values.

```json
{
  "schema_version": 1,
  "base_sha": "<full reviewed base>",
  "head_sha": "<full reviewed head>",
  "verified_head": "<same full head>",
  "contributors": ["<author identity>"],
  "reviewer": "<independent identity>",
  "fresh_context": true,
  "verdict": "APPROVE",
  "audit_blockers": 0,
  "audit_majors": 0,
  "cross_family": true
}
```

Cross-family means that the reviewer and every builder of the diff come from different model
vendors, not merely different model names or versions. The reviewer records `cross_family` in this
summary. The router passes the reviewer's record to the gate unchanged and never edits its counts,
verdict or any other field. The gate does not verify the value: the scripts accept any boolean and
withhold A3 unless it is `true`.
Declare cross-family only with evidence. Use nonnegative integer open counts, the actual
verdict and all committed authors. The router independently supplies that roster. Never
credit overlap through aliases or effort suffixes. A missing record cannot earn A2 or A3.
