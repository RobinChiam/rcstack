# Investigation of keep structured errors for invalid arguments

## Goal

Keep structured errors for invalid arguments.

## Grounded Facts

- The four command parsers return fail without the selected output mode (scripts/rc-cli.mjs, cmdStats and adjacent command handlers).
- A missing value produced plain stderr while an invalid date produced an error object.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Honor a standalone --json request on option parsing errors across route, who-reviews, stats and gate. Mixed error channels require callers to guess whether parsing failed.
