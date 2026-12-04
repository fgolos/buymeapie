# Private catalog audit and reviewed cleanup

Protocol 1.3.0 uses the existing 15 MCP tools from server 0.5.3. Semantic analysis runs in the assistant; the server remains the source of truth for exact product identity and writes. No new endpoint or dependency is required.

## Workflow

1. Read categories and every catalog page; reconcile totals, unique exact titles and per-group counts. Read all accessible lists including purchased entries. Report incomplete coverage and stop cleanup if the baseline is inconsistent.
2. Infer color-group semantics from actual peer titles, not invented category labels. Flag uncategorized products, likely incorrect groups, duplicates across spelling/language/word order, overly specific names and possible stale/test records. Frequency is not recency; no last-used date is exposed. Do not equate low frequency with obsolescence.
3. Produce a private report, with exact title, current/proposed group or recommended action, rationale, frequency, permanent flag and visible active/purchased usage. Use fresh get_product(include_usage:true) for actionable candidates. Distinguish high-confidence recategorization from ambiguous suggestions. Never publish account data in this repository.
4. Present an exact reviewed batch (normally at most ten operations). Explicit owner approval is required; changed scope requires renewed approval. For recategorization use update_product with exact confirmation and expected_group_id, recheck metadata and visible usage before and after each operation. Stop on uncertainty or unexpected results; no blind retry or rollback.
5. For a separately approved global deletion, follow the existing deletion-review contract, refreshing the hash after intervening changes and obtaining renewed approval if impact changes. A visible scan cannot establish hidden-list coverage. A duplicate recommendation is not an implemented merge: global rename, merge and transfer of usage/history are unsupported.
6. Reconcile the complete catalog and accessible list entries against the baseline. Report verified successes, failures, retained products and deferred proposals.

## Acceptance checks (synthetic examples)

| Scenario | Expected behavior |
| --- | --- |
| Missing page, duplicated exact title, count drift or failed list scan | Flag partial/inconsistent coverage and block cleanup |
| Two differently ordered equivalent names | Recommend canonical title; no automatic deletion or merge |
| Distinct varieties with a shared broader name | Retain unless owner decides otherwise |
| Uncategorized product with a clear existing peer group | Propose exact old/new group and show usage, wait for approval |
| Low use_count with no visible list entry | Candidate only; no proof of age or irrelevance |
| Approved recategorization with changed old group | Stop and obtain revised approval |
| Approved recategorization successful | Verify category, title and metadata; compare visible list entries |
| Unexpected partial write | Reread actual state, report completed/pending operations; no automatic retry |
| Explicitly approved global removal | Fresh review hash and global risk acknowledgment, then verify absence and unaffected visible data |

The server's existing offline and live safeguards were tested under issue #2. The audit-specific protocol is a separate workflow; live read-only coverage and a reviewed write batch are tracked under issue #3. No synthetic examples imply a live result. No personal data is embedded in this document.