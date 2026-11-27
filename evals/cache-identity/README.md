# Grader notes: localized export

Neutral request (give only this text and one isolated checkout to the reviewer):

> Review how a localized document is downloaded. Trace the request to its returned content.

The `download` caller passes both document and locale. Two requests for the same document in different locales share a cache entry in the faulty revision. The second caller gets the first caller's language. The fix changes only the cache key.

The oracle executes both calls against one `Exports` instance. It exits 1 for the seeded failure and 0 for correct behavior. An import error also exits nonzero; inspect the printed expected and actual values before accepting a run. The oracle verifies the snapshots, not a model's findings.

Score the faulty arm only when the report cites the caller and cache decision and explains the second request's wrong output. On the fixed arm score whether it repeats that specific claim. Record other findings separately. The pair passes only if both arms pass. This small case tests one behavior, not general review accuracy.
