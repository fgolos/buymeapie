# Roadmap

## P1: Discover catalog and category API
Read-only exploration first. Verify actual product and category endpoints, stable identities, pagination, list-entry relationships, sharing behavior, and whether item creation/deletion affects global catalog entries. Do not guess payloads or log personal data.

## P1: Catalog-aware shopping and recipe transfer
Expose catalog/category search and read tools. Reuse an existing broad product and preserve type, cut and quantity in the note/amount. Create a product only if no suitable match exists, assign a real existing category and verify the result. Never silently create uncategorized products. Preserve current scope and confirmation rules. Test ambiguous matches, duplicate prevention, correct notes and nontrivial portion scaling. Verify global catalog state separately from list state.

## P2: Catalog audit
Produce a read-only review of uncategorized/miscategorized items, duplicates, overly specific names and stale/test records. Provide proposed changes and consequences for shared lists. Obtain explicit approval before mutations. Verify individual changes and final state.

## Maintenance
Add HTTP OAuth negative/replay tests, safe expired-code cleanup, refresh support if needed, and staged CI/CD. Keep personal app configuration and credentials outside Git. Linking or deploying a production project is a separate approved action.
