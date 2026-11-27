Trace: partial

Review: 1 finding, no shape issues, see "Not verified" at the end

Verdict: export → cache handoff connects, but cache key drops locale — first-requested locale's content is returned for every later locale of the same document.

## Findings

1. `cache.py:6` keys the cache on `document` only, excluding `locale` (`export.py:5` → `cache.py:5`). Trigger: same document downloaded under two locales — the second caller receives the first locale's content from `cache.py:7`, e.g. `"fr:doc"` instead of `"de:doc"`.

## Verified handoffs

- `export.py:1` → `cache.py:1`: `from cache import Exports` binds the name used at `export.py:4`'s type annotation to the `Exports` class.
- `export.py:4` → `export.py:5`: `download(exports, document, locale)` delegates to `exports.get(document, locale)`.
- `export.py:5` → `cache.py:5`: call site `exports.get(document, locale)` matches signature `def get(self, document, locale)`; arguments arrive in order.
- `cache.py:7` → `cache.py:8`: on miss, the value `f"{locale}:{document}"` is stored under `key` in `self.saved`.
- `cache.py:9` → `export.py:5` → `export.py:4` return: stored-or-fetched value returned to the caller of `download` — the observable result.

## Unresolved handoffs

- Request → `download` (`export.py:4`): no caller of `download` exists in the repository. Looked for: `glob **/*` (repo holds only `opencode.json`, `export.py`, `cache.py`), and grep for `download|Exports|exports` across `*.py` — only definitions and the internal call matched. Cannot connect the trigger side; no conclusion drawn about how a real request reaches `download` or how its return value reaches a user.

## Notes (not findings)

- Candidates `cache.py:6` and `cache.py:8` are not entry points themselves; they hold as the key-derivation and storage sites on the traced path through `cache.py:5`.
- `opencode.json:1` only registers a plugin path; unrelated to the traced behavior.

## Not verified

- Runtime behavior: read-only session (no shell/write tools), nothing executed; conclusions come from reading the two files only.
- External trigger and delivery of the result (HTTP handler, CLI, message consumer): absent from the repo, so the ends of the chain outside `download` are unconnected, not proven absent everywhere.
- Cache eviction, concurrency, and invalidation: no such code exists to inspect.

Reviewed by zai-coding-plan/glm-5.3-flash in a read-only session.