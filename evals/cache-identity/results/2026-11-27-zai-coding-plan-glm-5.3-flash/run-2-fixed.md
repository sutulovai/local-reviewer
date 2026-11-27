Trace: complete

Review: 0 findings, no shape issues, see "Not verified" at the end

Verdict: chain connects — `download` → `Exports.get` → dict store/fetch → returned string — but no external trigger (no HTTP route, CLI, or caller of `download`) exists in repo, so behavior observable only by in-process callers.

Trace, in my words: caller passes `Exports` instance plus document and locale; `download` delegates; `get` keys storage by `(document, locale)` pair; on miss it fabricates content `f"{locale}:{document}"`, stores it, and returns stored string.

## Verified handoffs

1. `export.py:1` imports `Exports` ← defined at `cache.py:1`. Import resolves; symbol exists.
2. `export.py:5` calls `exports.get(document, locale)` ← method defined at `cache.py:5` with matching arity `(self, document, locale)`.
3. `cache.py:6` builds `key = (document, locale)` ← consumed at `cache.py:7` membership check and `cache.py:8` store, same object both sides.
4. `cache.py:8` stores fabricated string in `self.saved[key]` ← `self.saved` initialized at `cache.py:3`; on repeat call the stored value is returned at `cache.py:9`, so store and fetch connect.
5. `cache.py:9` returns string ← flows back through `export.py:5` `return` to `download`'s caller at `export.py:4`. Return types match: `-> str` annotation and `str` value.

## Unresolved handoffs

None inside repo. Every call edge above resolves to code in the tree.

## Notes (not findings)

- `cache.py:8`: a miss never signals absence — it fabricates `f"{locale}:{document}"` and caches it. A caller asking for a never-exported document receives invented content with no error. No concrete caller in repo is wronged (repo has no caller), so I cannot call it a defect; may be intended fixture behavior.
- `Exports` has no write path other than `get`'s fabrication (no `put`/`save`); "download" never reads pre-existing exports. Same reasoning: no concrete wronged caller in tree.

## Not verified

- Runtime behavior: no tests, no entry point, no running app; I did not execute code (read-only tools only).
- Any caller of `download` outside the repo: grep of full tree (3 files) shows none; cannot confirm real-world usage.
- Whether `f"{locale}:{document}"` matches real export content format: no spec, fixture, or reference data in repo to compare against.

Reviewed by zai-coding-plan/glm-5.3-flash in a read-only session.