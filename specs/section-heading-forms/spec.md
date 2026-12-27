# Spec: count a section only when it is a visible heading

## Problem Statement

The section check saw a level-2 heading only as `## ` at the start of a line, and read the inside of HTML comments. An extra section written with an underline or an indent went unnoticed, and a required section that existed only in a comment satisfied the check. The observable outcome: a document with an extra or a commented-out section fails, whatever way the heading is written.

## Non-Goals

- No full Markdown parser: links, tables, raw HTML elements and headings inside a quotation are not interpreted.
- No change to which headings are required, and no edit of a shipped document.
- References inside a comment are still checked, as before.

## Data Shapes & Interfaces

`parseSections(body)` returns `{ heading, form, content }` for every level-2 heading. `form` is `plain` (`## ` at the start of the line), `indented` (up to three spaces, or inside a list item) or `underlined` (a paragraph above a row of `-`). Only a `plain` heading can satisfy a requirement; any other form is an error that names the heading and its form. A comment that starts a line, up to the line holding `-->`, contributes neither headings nor content. The fence, comment and heading scans share one line reader.

## Non-Overlapping File Slices

| Slice | Owns (exact paths or globs) | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 scan | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/section-heading-forms/**` | — | `security_builder` |

## Failure Modes

- A horizontal rule is mistaken for an underline → the paragraph, list and quotation state decides, and the message names the blank line that settles it.
- A comment marker inside code, or a fence inside a comment, hides the rest of the document → the first block to open wins, and only its own end closes it.
- A comment that starts in the middle of a line → a heading on a later line ends that paragraph and is visible to a reader, so it counts.

## Acceptance Criteria

- [ ] An extra underlined or indented level-2 heading fails with its name and form.
- [ ] A required name in either form, or only inside a comment, does not satisfy the requirement.
- [ ] A section whose only content is a comment is empty.
- [ ] Rules, tables, quotations, code and other heading levels are not reported, and the shipped tree passes unchanged.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Behavioral: `node --test tests/verify.test.mjs`
- Hardened: every heading form next to the text that only looks like one, in a skill and a playbook through the full verifier.
