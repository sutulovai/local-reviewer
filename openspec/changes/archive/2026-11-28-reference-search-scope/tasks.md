## Implementation slices

- [x] Exclude prose files (`.md`, `.mdx`, `.txt`, `.rst`) from the reference search in the `git grep` pathspecs, keeping the skip for `node_modules` and `dist`.
- [x] Test, against a temporary Git repository: a reference in a source file is found; the same name in a `.md` file is not; a reference in a JSON and a YAML configuration file is still found; a name in a `.md` file under a source-like path is still excluded; an untracked source reference is still found.
- [x] State in REVIEW-REFERENCE.md that prose files are not searched for references, and narrow the same-name limitation in docs/production-readiness.md.
