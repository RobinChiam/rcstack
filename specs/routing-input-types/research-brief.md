# Investigation of blocked routing reads

## Goal

Keep read-only routing commands responsive when their data files are damaged.

## Grounded Facts

- Routing directly reads selected schema, profile and playbook bytes (`scripts/rc-cli.mjs:69`, `scripts/rc-cli.mjs:96`, `scripts/rc-cli.mjs:242`).
- A writerless pipe in place of a selected local profile caused a timeout instead of a command error. Ordinary files returned immediately.

## Constraints

The CLI contract requires explicit error results for invalid routing data. The consolidated profile spec rejects an invalid selected file.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Validate the selected input type before reading routing data. Fail promptly for nonregular schema, profile and playbook entries without changing precedence. Testing existence alone allows blocking input streams to be mistaken for documents.
