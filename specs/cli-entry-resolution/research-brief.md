# Investigation of the structured CLI entry point

## Goal

Give automation the same result when it invokes a script through two names for one directory.

## Grounded Facts

- The entry-point comparison uses a lexical argument and a resolved module URL (`scripts/rc-cli.mjs:679`). The adjacent CLI compares physical paths (`scripts/rc-log.mjs:275`).
- The wrapper checks the selected distribution and script before it delegates (`adapters/rcstack.sh:205`). A parent alias leaves both checks satisfied.
- The same missing-state and stale-receipt checks exited 1 through an ordinary parent and 0 with empty output through its alias.

## Constraints

The gate exit codes in the Phase 2 CLI spec apply through every supported invocation. Test directory aliases exist only in a disposable fixture.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Test the identity of the script and the executing module using physical paths in the structured CLI, consistent with the other entry points. Comparing the lexical argument with a resolved module URL skips commands when a parent directory has two names.
