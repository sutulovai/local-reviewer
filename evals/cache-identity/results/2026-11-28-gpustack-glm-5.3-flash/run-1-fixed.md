Trace: partial

Review: 0 findings, 1 shape issue, see "Not verified" at the end

Shape issues the reviewer did not fix:
- no_numbered_findings: the report states findings without numbering them

Repo is 3 files. Verdict: handoffs between `download` and `Exports.get` connect cleanly; the behavior is internally consistent, but nothing in the repo triggers `download`, so the request-entry side is unconnected.

## Verified handoffs

1. export.py:5 (`return exports.get(document, locale)`) → cache.py:5 (`def get(self, document, locale)`): method name and argument order (`document`, `locale`) match; call is well-formed for the `Exports` instance typed at export.py:4.
2. cache.py:6 (`key = (document, locale)`) → cache.py:7 (`if key not in self.saved`): key built from the received arguments is used for the miss check; locale and document cannot swap because both key construction and storage use the same tuple.
3. cache.py:7 miss → cache.py:8 (`self.saved[key] = f"{locale}:{document}"`): first request for a pair synthesizes and stores the value; second request for same pair returns the stored value from cache.py:9 without recomputing.
4. cache.py:9 (`return self.saved[key]`) → export.py:5 return: the cached or freshly built string is the value `download` returns; observable result is the string `"<locale>:<document>"`.

## Candidate check

- cache.py:5 — holds: real entry point (`Exports.get`).
- cache.py:6, cache.py:8 — do not hold as entry points: mid-function lines inside `get`, reachable only via cache.py:5.
- export.py:1 — does not hold: import statement, not an entry point.
- export.py:4 — holds: real entry point (`download`).
- export.py:5 — does not hold: return statement, reachable only via export.py:4.

## Unresolved handoffs

1. Trigger → export.py:4. Looked for any caller of `download` or `Exports` across the repo (grep for `download`, `Exports`, `.get(`); only export.py and cache.py reference them, and no HTTP route, CLI, test, or other module invokes `download`. No conclusion drawn about whether a real user request reaches this code.

## Notes (not findings)

- No findings. The traced path from `download` to the returned string is correct for any caller supplying `(exports, document, locale)`: first call builds and caches, later calls reuse.
- cache.py:3 initializes `saved = {}` per `Exports` instance, so cache lifetime equals instance lifetime; with the only construction site being a caller-supplied argument, persistence is the caller's concern — no wrong outcome observable in this repo.

## Not verified

- Any caller or transport that delivers a download request (none exists in the repo; unresolved handoff 1).
- Runtime execution: no shell access, no tests present, so the string result `"<locale>:<document>"` is read from code, not executed.

Reviewed by gpustack/glm-5.3-flash in a read-only session.