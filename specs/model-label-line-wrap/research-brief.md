# Research brief for check model names across soft line breaks

## Goal

Soft-wrapping a bound model name in rule prose changed rejection to success.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:807`. Soft-wrapping a bound model name in rule prose changed rejection to success.
- The soft-wrap fixture reproduced the behavior on the audit base. Wrapping a forbidden model name inside a single paragraph does not change rejection.

## Constraints

DEC-011 requires model-agnostic rules regardless of Markdown wrapping.

## Open Questions

Approve matching across soft-wrapped prose while retaining paragraph and code boundaries?

## Recommended Approach

Treat a soft wrap inside one paragraph as whitespace for model-name matching. Keep diagnostic locations and avoid joining unrelated sections. Checking lines alone misses names rendered identically in a single paragraph.
