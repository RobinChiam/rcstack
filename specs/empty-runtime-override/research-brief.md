# Investigation of an unexpected idle gate

## Goal

Gate the correct task and use the same default runtime for structured commands as their launcher.

## Grounded Facts

- The shell already falls back on an empty environment value (`adapters/rcstack.sh:189`, `adapters/rcstack.sh:204`). The structured resolver retains the empty value (`scripts/rc-cli.mjs:50`).
- The resulting relative runtime is resolved from the caller's working directory. Missing state passes in idle mode (`scripts/rc-cli.mjs:606`).
- A real disposable A0 task with a dirty tree and an A2 floor failed with an unset variable, passed with an empty variable and failed again with an explicit runtime path.

## Constraints

Mode C in the Phase 2 CLI spec allows a genuinely idle branch to pass without --require-state.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Apply the same empty environment fallback in the structured resolver as in the shell launcher. Keep explicit valid runtime arguments first. Using an empty directory string makes the caller’s working directory select the data source.
