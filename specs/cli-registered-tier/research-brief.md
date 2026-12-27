# Investigation of installed playbook tier drift

## Goal

Keep the registered tier and verification rules effective when a local copy drifts.

## Grounded Facts

- On the parent revision, the route command first selects the registered metadata, then uses only the installed default to reject a lower requested tier (`scripts/rc-cli.mjs:229`, `scripts/rc-cli.mjs:242`).
- The canonical registry records each playbook's floor (`scripts/verify.mjs:36`). The existing regression relies on explicit T1 giving A1 with verification for damaged Socratic metadata (`tests/rc-cli.test.mjs:265`).
- Lowering the installed critical default to T1 yielded T1/A3 with only one gate. The intact source rejects the same request.

## Constraints

The system spec §2.4 sets playbook minima, with a single default verification exception under DEC-018 and DEC-047.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Use the higher registered or installed minimum for static projections. Require valid tier data and keep the existing exemption limited to matching metadata. Using only the installed tier lets one changed field lower the projected review requirements.
