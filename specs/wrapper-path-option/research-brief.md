# Investigation of preserve structured errors for missing home arguments

## Goal

Preserve structured errors for missing home arguments.

## Grounded Facts

- The launcher scans flags before handing them to the structured parser at adapters/rcstack.sh:196.
- A trailing --json became the runtime directory instead of requesting structured output.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Do not use an empty or long-option token as a directory override when selecting the structured CLI. Reject missing values before dispatch using the structured usage-error format and forward valid arguments unchanged. Mistaking an option for a path sends the command to the wrong directory.
