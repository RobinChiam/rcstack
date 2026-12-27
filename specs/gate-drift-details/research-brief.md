# Investigation of unreadable drift diagnostics

## Goal

Show operators which Git facts changed when the active gate fails.

## Grounded Facts

- Reconciliation returns code and detail objects for moved revisions and dirty paths (`scripts/rc-state.mjs:1115`, `scripts/rc-state.mjs:1129`). The gate joined those objects directly (`scripts/rc-cli.mjs:682`).
- A moved head plus a local edit gave two object placeholders in both output formats. The command still failed as intended.

## Constraints

The state read API reports structured drift and the CLI promises actionable gate feedback without disclosing private task content.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Render drift codes and descriptions from reconciliation in the existing gate reasons. Joining raw objects loses the explanation even when the correct failure has already been detected.
