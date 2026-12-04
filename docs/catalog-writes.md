# Catalog-aware writes — v0.5.0 candidate

Existing add_item and name-changing update_item require an exact active catalog title, checked by fresh GET /unique_items. Unknown and case-equivalent titles are refused. Existing group 0 can be reused; missing or unsupported groups fail closed. The existing group is sent with a new list entry/name change and identity, group and permanent flag verified. use_count may legitimately increase. Ordinary amount/purchased changes send only modified fields, not the title. A unique exact purchased match reactivates with supplied amount or prior amount if omitted. Active or ambiguous matches refuse unless an explicit duplicate is requested. This intentionally breaks old calls that implicitly create arbitrary titles.

New tools require shopping.write alongside shopping.read:
- create_product(title,confirm_title,group_id): search first, explicit confirmation of exact new title and category. Group 1–28 must already be observed on an active product; no implicit group 0. Reject case/NFKC/trim-equivalent duplicates. Exact already-existing title in same group returns already_exists; different group refuses. Send observed PUT /unique_items/{encoded-title} with group_id, permanent:false, use_count:0; read back all three fields and identity. No list write.
- update_product(title,confirm_title,expected_group_id,group_id): global category change, not rename. Requires exact confirmation, matching current old group, observed nonzero target group and complete permanent/use_count. Preserve metadata in observed PUT body and verify read-back. May affect all lists; obtain explicit user approval before invoking.

PUT accepts one canonical URI-encoded segment and only the three observed fields. Slash, backslash, percent, control characters, dot segments and invalid Unicode are rejected. No deletion route: accessible-list scans cannot establish global completeness and atomic cascade safeguards are unverified. Rename/merge and category CRUD are unavailable. Group presence is not proof of subscription entitlement. Unused groups cannot be assigned by this conservative candidate.

No upstream transaction or verified CAS: concurrent mobile edits can race preflight; mismatch is reported as unconfirmed, with no automatic retry or cleanup. use_count may change concurrently. No promise of race-free duplicate protection.

## Recipe transfer
Assistant reads actual recipe, scales from actual source servings, resolves canonical products semantically, retains units and preparation in amount/note, previews unresolved/optional ingredients, and uses the existing-title server contract. MCP itself does not parse or scale recipes. Synthetic 2-to-4 serving test verifies data path, not live CookNest scaling.

## Release verification
Offline tests before merge. Live write UAT requires explicit authorization of a unique synthetic title, target observed group, second observed group and isolated list. Verify standalone creation, update, reactivation, ordinary amount/purchased update, preservation of catalog group and metadata, rejection of unknown/case variants without write, and cleanup. Delete test list/items only after confirmation; global test product cleanup is manual until a safe deletion contract exists. No live mutation was performed in implementation. No credentials, account contents or raw responses in Git or CI.
