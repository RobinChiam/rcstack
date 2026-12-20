# Phase 3 evidence boundaries

## Goal

Reject stale, incomplete or inconsistent evidence before it earns independent assurance.
Keep interrupted work recoverable when the local installation changes.

## Grounded Facts

At base `d0bfb5a`:

- `scripts/rc-receipt.mjs:207` derives assurance from reported classes and finding counts. The exact file and ancestry checks at line 165 do not compare a reviewer record. The audit contract already requires range and author checks (`contracts/audit-findings.md:57`).
- `scripts/rc-state.mjs:848` assigns assurance only for the integrated range and resets it when HEAD changes. Lines 865–884 use the same acknowledgment flag for review and shipping. Line 291 restricts reads to version 1. The metadata at lines 73–91 lacks degraded status.
- `scripts/rc-cli.mjs:560` invokes the receipt validator separately from state mode. Both entry points must enforce the policy. `scripts/rc-log.mjs:30` handles effort aliases specifically for consensus.
- Existing regression coverage includes ancestor receipts, rejected transitions, legacy escalation and input through stdin (`tests/rc-receipt.test.mjs:165`, `tests/rc-state.test.mjs:400`, `tests/rc-state.test.mjs:556`, `tests/rc-cli.test.mjs:358`).

## Constraints

Preserve DEC-004/005/006/008, DEC-016/017/037 and DEC-043/044/048. Keep single-writer locked updates, clean-tree and path checks, reviewer separation, no runtime files in target repos and no new dependencies.

## Threat model

Builders supply receipts. The router supplies contributor declarations, a verification record and the independent reviewer's structured result. A stale session, partial handoff or malformed input can misattribute a review, omit an author, reuse consent or inflate a degraded result. Treat all fields as untrusted data. Local control of all inputs remains a trust boundary. These checks cannot authenticate a person or model or prove that a command ran.

## Open Questions

Human design approval is required before implementing the evidence and compatibility rules. No automatic migration of old history is proposed.

## Recommended Approach

Use a separate machine-readable audit record and the existing admission path. Distinguish legacy evidence from current evidence, and require revision-specific human consent for permitted gaps. Avoid parsing free-form review prose, executing receipt commands, or introducing a remote authority.
