# Research brief for keep the release preview flag distinct from directory values

## Goal

A missing runtime path consumed the preview flag and called a mock download command. No network, extraction or promotion occurred.

## Grounded Facts

- The relevant logic is in `adapters/release-install.sh:52`. A missing runtime path consumed the preview flag and called a mock download command. No network, extraction or promotion occurred.
- The argument fixture reproduced this behavior on the audit base. Malformed directory arguments stop before download or workspace creation. A valid dry run never calls the downloader.

## Constraints

DEC-023 and DEC-025 require a pinned verified archive and explicit shipped-profile synchronization.

## Open Questions

Require an explicit relative path when a literal directory name resembles an option?

## Recommended Approach

Validate directory arguments before consuming them. Reject empty values and a following option in the separate-value form. Preserve no-side-effect previews on every path. Parsing the following option as a path changes the execution mode.
