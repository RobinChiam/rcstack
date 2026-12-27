# Research brief for refuse linked and nonregular profiles during validation

## Goal

Profile validation accepted a linked YAML rejected by diff and doctor. A named pipe blocked until an external timeout.

## Grounded Facts

- The relevant logic is in `adapters/rcstack.sh:671`. Profile validation accepted a linked YAML rejected by diff and doctor. A named pipe blocked until an external timeout.
- The profiles fixture reproduced this behavior on the audit base. Both validation modes reject a linked profile and a writerless FIFO immediately.

## Constraints

DEC-026 and DEC-027 require consistent read-only diagnostics, safe profile recovery and removal limited to owned links.

## Open Questions

Should the same direct-file restriction apply to arbitrary operator-supplied verifier profiles and schemas as to installed profile checks?

## Recommended Approach

Apply the documented regular nonlink rule to explicit and implicit validation before reading any bytes. Open safely and verify the descriptor at the direct validator where shared. Preserve legitimate platform aliases. A path that exists can be a link or a stream. A later direct read can follow a substituted entry.
