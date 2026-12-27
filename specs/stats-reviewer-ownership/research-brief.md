# Investigation of split reviewer statistics

## Goal

Report a reviewer’s runs and findings together when a valid event uses an equivalent spelling.

## Grounded Facts

- The logger permits normalized reviewer spellings when validating count ownership (`scripts/rc-log.mjs:133`). Statistics index those counts directly by raw key (`scripts/rc-cli.mjs:549`).
- An accepted row declared Reader 2 but attributed three findings to reader-2. The summary invented an additional reviewer with zero runs and left the actual reviewer without the three accepted findings.

## Constraints

The Phase 2 CLI specification requires counts per reviewer. DEC-017 excludes degraded reviewer credit and DEC-037 scopes effort matching to consensus telemetry.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Use the appender’s existing per-playbook identity comparison to attribute alternate audit-count keys to a unique declared reviewer in the same event. Joining raw count keys to names by exact spelling alone splits valid aliases into zero-run entries.
