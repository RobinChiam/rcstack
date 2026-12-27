# Runtime selection by the shell commands

## Goal

Use the same runtime for inspection and rollback that the operator selected for the CLI.

## Grounded Facts

- The wrapper and structured commands accept an environment override (`adapters/rcstack.sh:170`, `adapters/rcstack.sh:185`, `scripts/rc-cli.mjs:50`).
- Five other parsers start with an empty runtime home, then fall back to the harness home (`adapters/rcstack.sh:213`, `adapters/rcstack.sh:272`, `adapters/rcstack.sh:376`, `adapters/rcstack.sh:578`, `adapters/rcstack.sh:869`).
- With two disposable roots, the regression observed the default version 1.2.3 when the operator selected 9.8.7. Explicit runtime flags chose 9.8.7. With a missing default, the other commands failed even though the selected runtime was valid.

## Constraints

DEC-026 preserves wrapper arguments. DEC-027 requires validation before restore. Keep test subprocesses inside their own temporary home and do not activate the installer.

## Open Questions

The release updater has its own promotion policy. Changing this policy is outside the five requested commands.

## Recommended Approach

Initialize each of the five existing parsers from the environment, preserving explicit flags and the usual fallback. Parsing wrapper arguments centrally would change passthrough semantics.
