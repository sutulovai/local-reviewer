## Why

Trial series J (2026-11-28) found a plugin defect: the reference search matches a changed definition's name everywhere in the repository, so a name that is also an ordinary word, such as `investigate`, hits documentation and skill files in every run. Those prose hits are listed as references not traced and can keep code from being reported unused. A mention in prose is not a reference.

## What Changes

- The reference search excludes prose files by extension (`.md`, `.mdx`, `.txt`, `.rst`) in the `git grep` pathspecs, so large repositories do not pay for reading them.
- References in source and configuration files, including string references, are still found; the skip for `node_modules` and `dist` stays.
- The known-limits and technical-reference wording narrows to what remains true.

## Impact

Changed-definition tracing reports fewer false references, and unused-code detection no longer holds on prose mentions. This changes which references are found, not a parser of saved reports, so no corpus replay applies.
