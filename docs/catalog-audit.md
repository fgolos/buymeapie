# Private catalog audit and reviewed cleanup

This generic workflow uses the 16 MCP tools in server 0.5.4; semantic review and owner authorization happen in the assistant, not in a new server endpoint. See the [generic protocol](../skills/buymeapie-protocol/SKILL.md) and [catalog write contract](catalog-writes.md). Private account category meanings, records, reports and approval evidence are deliberately excluded.

## Workflow

1. Read categories and every catalog page; reconcile totals, unique exact titles, progress and per-group counts. Read all accessible lists, including purchased entries. Flag incomplete or inconsistent coverage and stop cleanup. Reads are fresh snapshots, not atomic.
2. Use approved owner category semantics if available; otherwise infer from actual peer titles and mark ambiguity. Review practical recurring utility and usual shopping department/retail form. Flag uncategorized/miscategorized products, semantic duplicates, overly specific names and possible accidental/test records. Frequency reflects use/additions, not confirmed purchases or recency. No last-used timestamp is exposed.
3. Produce a private complete decision ledger: keep, reclassify, normalization candidate, proposed removal or defer. For each actionable record show exact title, current/proposed group/action, rationale, frequency, permanent flag and visible active/purchased usage from fresh `get_product(include_usage:true)`. Keep meaningful variants and owner-approved exceptions. No account data in this repository.
4. Reconcile existing categorized records, review usefulness and redundant titles, remove separately approved unnecessary items before classifying surviving uncategorized records, then review wording. Do not assign arbitrary categories to reach a target. Show exact operations in manageable batches and obtain explicit owner approval; changed scope requires renewed approval.
5. For category changes use `update_product` with exact confirmation and `expected_group_id`; verify metadata and visible usage before and after each operation. For separately approved global deletions verify fresh complete usage review, unchanged hash and explicit global risk acknowledgment; reread after each operation. Stop on uncertainty or unexpected results, with no blind retry/rollback.
6. Duplicate recommendations do not implement native rename/merge. For separately authorized one-to-one or many-to-one canonical replacements, verify a distinct new canonical product before deleting any originals; obtain separate global deletion approval and verify all originals absent before restoring their documented historical counts. Follow the exact counter-restoration safeguards below. No synthetic purchases, automatic entry migration, arbitrary history transfer or automatic cleanup.
7. Reconcile complete catalog and accessible list entries against expected baseline deltas. Report successes, failures, retained and deferred records privately.

## Historical counter restoration

The released `restore_product_use_count` tool (Issue #14 / PR #16) permits a bounded historical increase on an existing nonpermanent categorized product with no visible active/purchased references and a complete fresh usage review. Target must be an integer strictly above current and at most 100; pass exact title confirmation, expected and target counts, unchanged review hash and explicit global-risk acknowledgment. Verify returned status, previous count, resulting metadata and unchanged other catalog/list state. No automatic retry. The hash is a freshness guard, not deletion authorization.

For canonical replacement only, document each distinct source's historical count and owner-approved equivalence before any writes. Target equals their sum, excluding any canonical creation count (zero is ineligible; over 100 blocks the workflow, not capped or split). Verify creation of a new distinct nonpermanent canonical product in an observed nonzero group with count below target, no visible references and ready review before separately approving/deleting exact originals. After fresh individual deletion reviews and verified absence of all originals, reconcile the expected state and obtain separate approval of the canonical restoration. Track consumed source history to prevent double counting. The tool itself never creates, renames, merges, deletes or migrates products; the assistant's replacement plan is non-atomic and is not a native merge.

## Acceptance checks (synthetic examples)

| Scenario | Expected behavior |
| --- | --- |
| Missing page, duplicate exact title, count drift or failed list scan | Flag incomplete/inconsistent coverage; block cleanup |
| Equivalent names in different word order | Recommend canonical title; no automatic deletion or merge |
| Distinct recurring retail forms in different departments | Retain meaningful distinctions |
| Uncategorized useful product with clear approved group | Propose exact old/new group and show usage; await approval |
| Low use_count and no visible references | Review practical utility; no proof of obsolescence |
| Expected old category changed | Stop; obtain revised approval |
| Approved category update succeeds | Verify category, title, metadata and accessible list entries |
| Unexpected partial write | Reread state; report completed/pending operations; no automatic retry |
| Approved global deletion | Fresh review/hash and global-risk approval; verify absence and unaffected visible data |
| Restoration requested with incomplete review, list references, permanent target, stale hash or target over 100 | Reject/block; no write |
| Approved equivalent replacement with source still present, reused history or uncertain creation | Stop; do not restore |
| Reviewed restoration with valid historical evidence | Verify exact absolute target, metadata, all other catalog records and visible lists |

## Verification status and limits

Issue #3 documents completed live read-only audit, owner-approved category updates and reductions, including permanent-record deletion for approved redundant products without visible references, followed by final owner acceptance. Issue #2 documents the existing safeguards and categorized list creation validation. Issue #14 records a successful synthetic counter PUT/read-back experiment; PR #16 replaced the probe with the released guarded tool and offline tests. This does not claim a separate live UAT of the released restoration tool or of an end-to-end canonical replacement. Native global rename and merge are unsupported (Issue #13); review guards cannot establish hidden shared-list coverage, atomic transactions, raw metadata preservation or absence of concurrent changes. No synthetic case implies a live result; no private records or account-specific data are published.
