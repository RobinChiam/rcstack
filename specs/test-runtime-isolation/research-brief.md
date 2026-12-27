# Investigation of CLI fixture isolation

## Goal

Keep every test subprocess on its own disposable installation.

## Grounded Facts

- The uninstall test inherits the parent environment even though it supplies a new home (`tests/install.test.mjs:1402` on the parent revision). The shell resolves a nonempty runtime override first (`adapters/rcstack.sh:1014`).
- The structured test helper copies the environment into its CLI process (`tests/rc-cli.test.mjs:36`, `tests/rc-cli.test.mjs:58`).
- With two disposable installations, the uninstall plan selected the inherited runtime. In an independent reproduction the same command removed that runtime and left the intended fixture in place.

## Constraints

The hermetic test boundary in §5.6 applies to all child processes, including uninstall and purge.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Remove inherited `RCSTACK_HOME` in the CLI test helpers before applying fixture-specific overrides. Use those helpers for removal and recovery tests. Setting `HOME` alone cannot isolate the independently selected runtime.
