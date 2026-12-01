## Decision

`entryPoints` is validated before any Git or session work. A valid list replaces the keyword search output wholesale; `flowPrompt` stays unchanged because it already handles a caller-supplied candidate list and instructs the reviewer to check each candidate. An invalid list fails the review through the existing failure result rather than being trimmed or ignored, so the caller never believes a location was reviewed when it was not.

## Not done

The plugin does not check that a pinned path or line exists in the checkout: the reviewer reads it and reports a candidate that does not hold up.
