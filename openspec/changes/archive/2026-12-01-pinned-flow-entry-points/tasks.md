## Implementation slices

- [x] Accept `entryPoints` on `review_changes`, validate it, and skip the keyword search when it is present. Unit tests cover validation; a host-double test proves the pinned location reaches the child prompt without a repository match.
- [x] Describe the input in the tool description and the README.
