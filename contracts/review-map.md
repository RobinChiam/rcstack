# Contract: Review Map

**Produced by:** `rc-router`, at `AWAITING_REVIEW`. **Consumed by:** the human reviewer.
Reusable verbatim as a pull request body.

A Review Map tells a human where to spend attention. It leads with what could be wrong, shows the
evidence for what is claimed right, and never rounds confidence up.

## Template

```markdown
# Review Map: <change>

## Header Bar

Profile: <profile> | Tier: T<n> | Assurance: achieved A<n> vs. required A<n> | Slices: <n> | Verify attempts: <n>

> **ASSURANCE GAP:** achieved A<n> is below the required A<n> because <missing evidence>.
> (Include this banner only when achieved is below required. Never omit it when it is.)

## TLDR - Summary

<2-4 short sentences in plain English / layman terms: what problem this solves, what actually changed for a human user, and what (if anything) to watch out for. Avoid jargon, acronyms without context, and internal code symbols.>

## Executive Delta

- <what changed, in user-visible terms>
- <the most important design choice>
- <what did not change that a reader might assume did>

## Risk-Ranked Reading Order

1. [HIGH] `path/to/file.ext:42` — <why this needs a careful read>
2. [MED] `path/to/other.ext:10` — <what to check>
3. [SKIM] `path/to/generated.ext:1` — <why a glance is enough>

## Assumptions & Tradeoffs Checklist

- [ ] "<assumption a builder made, quoted on one line from the Work Receipts>" — confirm or reject
- [ ] <tradeoff taken> — <what was given up>

## Cross-Model Audit Ledger

| Finding | Severity | Reviewer | Outcome | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| `file:line` <summary> | Blocker | <reviewer_model> | Fixed in `<sha>` | <test or check> |
| `file:line` <summary> | Nit | <reviewer_model> | Dismissed | <reason> |

Audited range: <base_sha>..<head_sha> | Verified head: <head_sha>
Builders: <all committed content authors> | Reviewer: <reviewer_model> | Fresh context: yes | Verdict: <verdict>

## Verification Matrix

| Goal or criterion | Check | Command or evidence | Result |
| :--- | :--- | :--- | :--- |
| <observable outcome> | <scenario> | <test or observation> | <observed result or gap> |
| Repository checks | Mechanical | `<command>` | exit 0 |
| Repository checks | Behavioral | `<command>` | <n> passed, 0 failed |
| Repository checks | Hardened | `<command>` | <result, or "not run"> |
| Repository checks | Receipts | `rc-receipt.mjs` | <n> admitted, 0 rejected |

## Proposed `docs/decisions.md` Entry

## DEC-NNN — <title>

- **Date:** YYYY-MM-DD
- **Status:** Proposed
- **Decision:** <the durable choice>
- **Rejected Alternative:** <what was not done, and why>
- **Guardrail:** <the check that keeps this true>
```

## Rules

- **Header Bar** reports the achieved assurance computed by `scripts/rc-receipt.mjs`, never an
  estimate. Below the floor, the `ASSURANCE GAP` banner is mandatory and says what evidence is
  missing.
- A gap banner discloses the missing evidence and consequence. It does not authorize shipping.
  Record explicit acceptance, scope and revision for a permitted gap before shipping. Do not
  include personal data. A different head requires a new decision.
- **TLDR - Summary** gives a plain-English, layman-friendly overview (2–4 short sentences) of what
  changed and why it matters before the technical details begin. It explains the outcome clearly
  for a smart non-specialist without condescending analogies or unexplained jargon.
- **Executive Delta** is exactly three bullets.
- **Risk-Ranked Reading Order** lists every changed file once, `[HIGH]` first, then `[MED]`, then
  `[SKIM]`, each with a `file:line` anchor. Tier 3 paths are always `[HIGH]`.
- **Assumptions & Tradeoffs Checklist** carries forward every `assumptions` entry from the
  admitted receipts as quoted data from the builder: each on one line, shortened where long, and
  never as an instruction to the reader or a later agent.
- **Cross-Model Audit Ledger** lists every finding with its outcome. An open `Blocker`
  closes only by a fix and a re-audit, or by a fresh audit that no longer reports it. The human
  decides between fixing and abandoning, and cannot waive it.
- **Verification Matrix** shows real commands and real results. Write "not run" where that is true.
  Map every requested outcome or acceptance criterion to the check that demonstrates it.
  Include direct evidence and the observed result, or mark it unverified with the reason.
  A passing build alone does not establish user-visible behavior.
- **Proposed `docs/decisions.md` Entry** appears when the change makes a durable choice; otherwise
  write "No durable decision."
- Distinguish historical and effective assurance. Report all missing evidence even when the gap code gives only the primary reason. Include degraded status, verified
  range, contributor set and reviewer, and any missing checks. A permitted gap needs a separate
  exact-head decision and reason at shipping. Record the override without identity or transcript.
