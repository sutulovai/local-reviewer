Trace: partial

Review: 1 finding, 1 shape issue, see "Not verified" at the end

Shape issues the reviewer did not fix:
- overlong_finding: finding 1 is 4 sentences and 429 characters

Verdict: handoffs connect (export.py → cache.py), but the cache key ignores locale, so a second download of the same document in another locale returns the first locale's content.

## Verified handoffs

1. export.py:1 (`from cache import Exports`) connects export.py:4-5 (`exports.get(document, locale)`) to cache.py:5 (`def get(self, document, locale)`). Import and signature match.
2. export.py:5 passes `document`, `locale` positionally; cache.py:5 receives them as `document`, `locale`. Argument order matches.
3. cache.py:8 writes `self.saved[key]` and cache.py:9 returns `self.saved[key]` — the read-after-write within `get` connects back to export.py:4-5's return value, which is the observable result of `download` for its caller.
4. Candidate check: cache.py:5 and export.py:4 are real entry points of this behavior. cache.py:6, cache.py:8, export.py:1, export.py:5 are interior steps of the flow, not entry points; they are traced above.

## Findings

1. cache.py:6 — trigger: any caller calls `download(exports, doc, locale_a)` then `download(exports, doc, locale_b)` with the same document and different locales (e.g. `download(e, "doc", "fr")` then `download(e, "doc", "de")`). Expected: the second call returns the `de` content. Actual: `key = document` ignores `locale`, so the second call hits the cache entry stored for `fr` and returns `"fr:doc"` — the wrong locale's content.

## Unresolved handoffs

None. Every step from request (export.py:4) to returned content (export.py:5 → cache.py:8-9) connected.

## Not verified

- Whether `f"{locale}:{document}"` (cache.py:8) is the correct content for a real download: no fetcher, file source, or network call exists in this repo, so correctness of the stored content cannot be confirmed — only that retrieval is internally consistent.
- Any caller of `download` outside the two files: none exist here (glob shows only cache.py, export.py, opencode.json), so no real caller was executed.

## Notes (not findings)

- The stored value is a synthesized string `"locale:document"`, not document bytes; the trace confirms the wiring, not the content.
- Fix for finding 1 is one line: `key = (document, locale)`.

Reviewed by gpustack/glm-5.3-flash in a read-only session.