# Investigation of truncated piped JSON

## Goal

Give downstream commands a complete machine-readable result.

## Grounded Facts

- The CLI writes the summary and calls process.exit immediately on return (`scripts/rc-cli.mjs:757`). The other entry points set the process exit code (`scripts/rc-log.mjs:284`).
- The same 2,500-event fixture emitted a complete report to a file but only 65,536 characters through a pipe. Both invocations returned success.

## Constraints

The Phase 2 CLI contract promises parseable structured output and stable exit codes.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Return the structured CLI result through the process exit code and let pending output drain. Forcing process termination after console output can discard buffered bytes.
