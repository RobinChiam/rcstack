# Research brief for bind git operations to the selected repository

## Goal

An inherited Git index or worktree can redirect a shadow commit into the target or cause the gate to validate a different checkout.

## Grounded Facts

- State invokes Git with the caller's environment for both target and shadow operations (`scripts/rc-state.mjs:120`, `scripts/rc-state.mjs:815`).
- Receipt and gate Git calls inherit the same variables (`scripts/rc-receipt.mjs:253`, `scripts/rc-cli.mjs:580`). The verifier already filters repository location variables (`scripts/verify.mjs:1180`).
- A disposable target index acquired a state entry while the shadow index stayed empty. A clean sibling supplied A3 for a dirty explicit target. A stale receipt gate changed from FAIL to PASS A2 when pointed at the sibling by the environment.

## Constraints

DEC-001 and DEC-005 reserve task data for the shadow repository. DEC-008 and DEC-053 require evidence about the actual task range.

## Open Questions

Should target validation strip Git location overrides and use the ordinary index, or refuse conflicting hook environments altogether? Shadow operations must always isolate their own index.

## Recommended Approach

Use a single repository-location filter for all Git subprocesses. Preserve the normal environment and identity variables without inheriting a repository location from a calling hook. Keep the explicit working directory authoritative. Relying on Git's working directory argument alone does not override an inherited worktree, object store or index selection.
