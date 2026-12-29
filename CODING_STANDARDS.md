# Coding Standards

Judgement-call standards enforced during `/code-review` alongside [REVIEW_CHECKLIST.md](REVIEW_CHECKLIST.md). Mechanical checks (syntax, types, imports, OpenAPI fields) belong in `ruff`, `eslint`, `tsc`, and `scripts/check_openapi_contracts.py` rather than here.

## Reliability & Fail-Closed Boundaries

- **Fail closed on storage, auth, and cold-start hydration:** Propagate typed errors (`STORAGE_READ_FAILED`, `STORAGE_WRITE_FAILED`, `401`/`503`) rather than swallowing read errors and falling back to default or initial state (for example, never fall back to generation `1` when reading a persistence manifest fails). In API-configured mobile screens, never render local fixture or sample financial values when initial hydration fails with no cache; gate display on an explicit loaded flag and render unavailable placeholders until a real or cached snapshot arrives.
- **Commit before sweeping:** For multi-key or multi-step persistence writes, write and verify the new payload before updating the pointer/manifest, and delete superseded state only after the new pointer is committed. For related keys in native stores (such as `SharedPreferences` config fields), batch them into a single atomic `Editor.apply()` transaction when background listeners can read concurrently.
- **Match the stricter parser across runtime boundaries:** When JS/TS and native/backend code both validate a shared format (such as URLs or package allowlists), enforce the stricter runtime's rules on both sides with mirrored test vectors.
- **Allowlist before redacting untrusted LLM inputs:** Pass only allowlisted tokens (such as order IDs) for metadata fields like subjects, and verify redaction across structural boundaries—multiline HTML/`<br>` continuations, forwarded header display names, and single-alternative MIME selection—before crossing an external LLM boundary.
- **Invalidate caches on sibling mutations:** When adding a new state-mutating action (such as `ATTACH` alongside `CONFIRM`), invoke the same downstream cache-invalidation hooks as its sibling paths.
- **Enforce shared invariants across sibling actions and screens:** Reuse one predicate or guard across sibling state transitions and UI entry points (for example, duplicate matching in candidate detection and `ATTACH`, large-amount confirmation in manual entry and pending review, read-only banner, UI write buttons, and context mutation guards, and skipping deleted linked entities in downstream aggregations).
- **Hold idempotency reservations across async boundaries:** Reserve deduplication keys atomically before awaiting external I/O and release them in a `finally` block on failure, rather than checking before and inserting after.
- **Bound untrusted input parsing to linear time:** Cap untrusted HTML/text payload sizes and use streaming/linear parsers (such as `HTMLParser`) rather than `re.DOTALL` regexes that can backtrack quadratically on malformed input. In per-line lookahead or slicing loops, advance an index once across a run rather than rescanning or slicing remaining lines on each iteration.
- **Hold locks across cross-store check-and-commit boundaries:** Acquire and hold the enclosing lock(s) in a single consistent order across read, validation, and commit whenever an invariant spans two stores so concurrent mutations or deletes cannot slip between validation and commit.
- **Guard async UI refreshes against stale responses and silent failures:** Version or sequence async list refreshes (for example, monotonic request IDs and locally-removed ID exclusion) so delayed responses never restore acted-on items, and surface a nonblocking error when a post-mutation refresh fails. For multi-endpoint refreshes (such as budget summary + active goal), check in-flight mutation counters, matching `ledgerRevision` across paired fetches with symmetric query parameters (such as `{ today }`), and monotonic applied revisions before updating state. Check mount, session-epoch, and request-sequence freshness on rejection (`catch`) and cleanup (`finally`) as well as fulfillment so a superseded failure never flips offline/error/fallback state or clears a newer in-flight loading indicator.

## Consistency & Documentation

- **Match domain seams:** Follow the terminology in `GLOSSARY.md` and boundaries in `docs/adr/`. Avoid duplicating non-trivial key builders or encoding helpers across source and tests when exporting one shared helper prevents drift.
- **Document skipped security checks:** Whenever a configuration mode omits a validation check (such as `iss` validation when `SUPABASE_URL` is unset), document that tradeoff in the service `README.md`.
- **Refresh tab screens on focus:** Tab screens displaying summaries mutated by pushed stack or modal routes should refresh on focus (`useFocusEffect`) rather than only on initial mount.

## Testing & Verification

- **Pin clocks and assert negative controls in tests:** Pass explicit clock/date arguments whenever a test seeds dated fixtures (never depend on wall-clock `today()`), and include a negative-control assertion when testing fallback or cross-branch logic to prove the fixture actually exercises the intended branch.
