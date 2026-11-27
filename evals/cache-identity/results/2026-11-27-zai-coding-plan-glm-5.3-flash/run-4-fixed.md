Trace: complete

Review: 0 findings, 1 shape issue, see "Not verified" at the end

Shape issues the reviewer did not fix:
- no_numbered_findings: the report states findings without numbering them

Verdict: trace connects end to end — `download` → `Exports.get` → dict cache → returned string; no defect found, but no caller outside the two files triggers it.

## Candidate check

- export.py:4 — holds. `download(exports, document, locale) -> str` is the only entry surface.
- export.py:5 — holds. Delegates to `exports.get(document, locale)`.
- export.py:1 — holds. Imports `Exports` from `cache`.
- cache.py:5 — holds. `Exports.get(self, document, locale)` receives the call.
- cache.py:6 — holds. Key `(document, locale)` — locale-scoped, no cross-locale collision.
- cache.py:8 — holds. On miss, synthesizes `f"{locale}:{document}"`, stores, returns.

## Verified handoffs

1. export.py:1 → cache.py:1 — `from cache import Exports` binds the class used in export.py:4 signature.
2. export.py:5 → cache.py:5 — call `exports.get(document, locale)` matches `get(self, document, locale)`; both args forwarded in order.
3. cache.py:7 → cache.py:6 — miss check `key not in self.saved` uses tuple `(document, locale)` built at cache.py:6.
4. cache.py:8 → cache.py:9 — synthesized string assigned to `self.saved[key]` and returned by the same expression's value; cache.py:9 `return self.saved[key]` returns it.
5. cache.py:9 → export.py:5 — value returned by `get` is the return value of `download` (single expression, no transformation).
6. cache.py:8 → cache.py:7 (repeat call) — stored value serves later hits for same `(document, locale)`; hit path skips cache.py:8 and returns cached string.

Observable result: caller of `download` receives `"en:report"`-style string for `download(exports, "report", "en")`, and identical string on repeat calls (cache hit).

## Unresolved handoffs

None — every hop in the chain is connected by cited lines above.

## Notes (not findings)

- No HTTP route, CLI, queue, or test invokes `download`; the only trigger is a direct in-process call. Repo has exactly three files (cache.py, export.py, opencode.json).
- Thread safety of `Exports.saved` unguarded; no concurrent caller exists in the repo, so no current wrong outcome.
- Type hints say `str`, but runtime accepts any hashable values; no caller passes anything else.

## Not verified

- Runtime execution: no shell access, no tests exist; behavior verified by reading code only.
- Any real user-facing "request" layer: none present in the repo, so the request-to-download hop starts at the function call, not an HTTP handler.
- Behavior of `Exports` when instantiated per-request vs shared: no instantiation site exists anywhere in the repo to check.

Reviewed by zai-coding-plan/glm-5.3-flash in a read-only session.