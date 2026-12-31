# Release inputs

The last published tag v0.3.6 and main point to 4b46f66. The release branch at
0a11c6c contains 227 subsequent commits. The guide at ad15819 adds three commits
and changes only the guide and its spec.

The maintainer selects a tag. A tag alone cannot set the installed version.
`adapters/build-release.sh:423-425` compares it with the constant in the tagged
`adapters/install.sh:22`. The current value and the independent expectation in
`tests/install.test.mjs:27` are both 0.3.6. Keep both checks intact. DEC-210 and
DEC-215 require packaging the tagged content independently of local Git settings.
Verify the generated download URL, commit and archive digest before publishing.

Existing users need the state migration warning (DEC-107) before running the
update. The nested protected paths in DEC-250 reach existing profiles through
profile sync. Preserve historical walkthroughs and release entries.
