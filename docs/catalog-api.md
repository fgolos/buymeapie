# Product dictionary API discovery

Evidence collected 2026-12-04 from the publicly served first-party web client, without authentication. The client implementation is evidence of request construction and expected fields, not a guarantee of current server behavior. Authenticated catalog reads subsequently passed in production v0.4.0, including full pagination and category counts. Live catalog mutation remains unverified.

## Evidence

- [Public services.js](https://app.buymeapie.com/javascripts/app/services.js), SHA-256 of UTF-8 decoded text: `3b68bb45ebd2f9214154153c6759440845b1c4cd3e4bb0e2e368dd3da4c25420`.
- [Public controllers.js](https://app.buymeapie.com/javascripts/app/controllers.js), SHA-256: `8f1300be5cf38edb408dfe6429ff5a790a3cfa252a036008d5a1c932b552a4f9`.
- [Public app.js](https://app.buymeapie.com/javascripts/app/app.js), SHA-256: `42a6c5d6f4d26b184c1e649529e6a26dc18677770b9eca1034fa790b0c56f8fd`.
- [Public discovery run 1](https://github.com/fgolos/buymeapie/actions/runs/47355355243), [run 2](https://github.com/fgolos/buymeapie/actions/runs/47355482296). Both fetch public assets only; no account secrets or private responses.
- [Official product dictionary help](https://support.buymeapie.com/support/solutions/articles/44001354433-what-is-products-dictionary-and-how-can-i-use-it-), [adding products](https://support.buymeapie.com/support/solutions/articles/44001354037-how-to-add-a-product-to-a-list-), [color groups](https://support.buymeapie.com/support/solutions/articles/44001354260-what-colors-are-for-and-how-to-set-them-for-products-).

## Endpoint / operation matrix

| Operation | Observed method and path | Evidence and limitations |
| --- | --- | --- |
| Read dictionary | GET /unique_items | Web client loadUnique passes the returned collection to setUniqueItems; iterates values keyed by each record's title. No upstream page parameters in the observed client. Authenticated collection parsing and local pagination verified; UI-wide completeness and inaccessible shared lists remain unverified. |
| Update color or save dictionary entry | PUT /unique_items/{encoded-title} | updateGroupId sends group_id, permanent and use_count. Title is URI-component encoded; preserve the other fields. Client constructs a new record in updateUniqueByTitle when missing, suggesting upsert; standalone creation is not live verified. |
| Delete dictionary entry | DELETE /unique_items/{encoded-title} or /unique_items/permanent/{encoded-title} | Client selects permanent path according to the existing record. Global cascade risk confirmed by product help; guarded implementation in v0.5.1 candidate, live UAT pending. |
| Add list entry | POST /lists/{list-id}/items | Existing API route. Client derives group_id from existing dictionary title unless explicitly overridden. List creation with a novel title may create dictionary entry; exact category and creation behavior need write UAT. |
| Edit list entry | PUT /lists/{list-id}/items/{item-id} | Existing API route. Web client tracks title, amount and color group separately. Name-changing write may affect dictionary; not verified. |
| Delete list entry or list | DELETE /lists/{list-id}/items/{item-id} or DELETE /lists/{list-id} | Existing routes. Earlier UAT reported dictionary entries survive test-list deletion. Do not treat list cleanup as dictionary cleanup. |
| Category CRUD or rename product | Not discovered | No verified dedicated category endpoint or rename route. Do not invent these operations. |

## Identity and fields

Dictionary identity is the exact case-sensitive title, not a list item ID. The web client resolves color and membership by title. Case-insensitive/NFKC search is a convenience for candidates and must not merge identities. Expected record fields: title, group_id, permanent, use_count, deleted; client code also references last_use and updated_at. Raw dates and unrelated fields are not returned by the new MCP reads. Deleted records are excluded. The candidate accepts arrays or object-valued collections (as the client iterates values), rejects malformed rows and duplicate exact active titles, and treats missing optional values as unknown rather than silently assigning category 0.

The observed web-client palette order is 7..1, 8..28, then 0. Group 0 is unassigned. Nonzero values are color groups, not named food categories; actual entitlement and localized/custom labels are not established. No dedicated category-list endpoint was observed. The read tool reports the web palette plus counts from the returned catalog, separates missing category values and preserves unexpected observed numeric IDs as unknown groups. It does not assert that every color is writable by every account.

## Released read MCP contract

- list_products: local search by substring, optional group_id, offset/limit (1–100 per page), total and next_offset. Each request fetches a fresh upstream collection; pages are not a transactional snapshot.
- list_categories: palette and actual product counts, unknown category count, explicit entitlement/semantic-label limitations.
- get_product: exact title lookup, case-equivalent candidate titles if not found; optional bounded usage scan across up to 20 currently visible lists including purchased entries. Failed and unscanned lists are reported. This never establishes global completeness or deletion safety, particularly for inaccessible shared lists.

Production v0.4.0 permits only GET /unique_items beyond its existing list allowlist. All three read tools require shopping.read. Version 0.5.0 adds the strictly validated observed PUT route; v0.5.1 candidate adds both observed DELETE variants with reviewed safeguards; see [catalog writes](catalog-writes.md).

## Verification and release

Offline fixtures are synthetic, based on the observed fields, not captured private responses. Authenticated catalog smoke tests and complete local pagination passed; independent comparison with every first-party UI entry was not performed. Read-only discovery cannot demonstrate category assignment, standalone creation, deletion cascade, concurrent update behavior, or hidden shared-list coverage. These require explicitly authorized controlled live experiments, not guessed payloads. Issue #2 owns catalog-aware writes, category assignment and guarded deletion; issue #3 owns reviewed audit/cleanup. Do not deploy the candidate or mutate live data merely to discover an undocumented behavior.

## Global product rename — decision (2026-12-05)

[Issue #13](https://github.com/fgolos/buymeapie/issues/13): safe global renaming is not planned. Official dictionary help states that dictionary names cannot be edited and case variants are distinct records. The public client discovery logs dated 2026-12-04 (linked above) show exact-title identity, title-derived IDs, title-keyed collections and a dictionary PUT containing only group_id, permanent and use_count. No native rename route or independent stable product identity was established. Fresh asset retrieval during the follow-up investigation was unsuccessful; this is not proof that undocumented routes cannot exist.

Do not expose rename_product, guess mutation endpoints, or emulate renaming via delete/recreate, list-item migration or counter copying. Preservation of identity, metadata, history and shared-list references cannot be guaranteed. Keep existing titles unchanged unless a separately supported and authorized operation applies. Reopen the investigation only on new first-party evidence of a safe native operation; require synthetic tests and separately authorized live UAT before enabling writes. No authenticated mutation was performed for this investigation.
