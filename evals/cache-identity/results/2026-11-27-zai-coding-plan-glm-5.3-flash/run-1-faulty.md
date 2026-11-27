Trace: complete

Review: 1 finding, no shape issues, see "Not verified" at the end

Verdict: handoffs connect end-to-end; one real defect — cache key ignores locale, so second locale request returns first locale's content.

## Findings

1. `cache.py:6` — Trigger: caller requests the same `document` twice with different `locale` (e.g. `download(exports, "doc", "en")` then `download(exports, "doc", "fr")`). Expected: second call returns `fr:doc`; actual: key is `document` only, so `cache.py:7` finds `"doc"` already in `self.saved` (stored as `"en:doc"` at `cache.py:8`) and `export.py:5` returns the English content for the French request — any second-locale `download` call via `export.py:4` receives the first locale's content.

## Verified handoffs

1. Request entry: caller invokes `download(exports, document, locale)` — `export.py:4` (signature) → delegates at `export.py:5`.
2. Cache handoff: `export.py:5` `exports.get(document, locale)` → `cache.py:5` `def get(self, document, locale)` — names match, argument order preserved.
3. Key construction: `cache.py:5` → `cache.py:6` `key = document` (locale dropped here; this is where finding 1 originates).
4. Miss path storage: `cache.py:7` `if key not in self.saved` → `cache.py:8` `self.saved[key] = f"{locale}:{document}"` — first call for a document stores locale-prefixed content.
5. Return to caller: `cache.py:8`/`cache.py:9` return stored string → `export.py:5` returns it as `download`'s result — the observable output.

## Unresolved handoffs

None. Every candidate line participates in the trace and both sides of each handoff connect.

## Notes (not findings)

- `export.py:1` `from cache import Exports` connects the modules; candidate holds, listed here because it is wiring, not a behavior step.
- The stored value embeds locale (`cache.py:8`), so a locale collision returns plausible-looking content silently — no error surfaces.

## Not verified

- No external caller of `download` exists in the repo; behavior beyond the returned string (HTTP layer, persistence, real file download) does not exist here, so the trace ends at the return value.
- No tests or runtime execution: findings come from reading `cache.py` and `export.py` only; no path/line verified by running code.

Reviewed by zai-coding-plan/glm-5.3-flash in a read-only session.