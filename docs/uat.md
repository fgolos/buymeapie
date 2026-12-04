# UAT baseline — 2026-12-04

The original v0.3.0 deployment passed all nine live tools on a dedicated test list, including create/rename/delete list, add/update/delete item, bought/unbought, duplicate rejection and read-back verification. The host prompted for additional OAuth authorization and the created list synchronized to a mobile client. The test list was removed with explicit approval. This did not demonstrate that the global product catalog remained unchanged.

User-reported separate mobile-chat UAT passed automatic workflow selection and real-data reads. A cross-app recipe-transfer UAT passed list creation and ingredient transfer/read-back. It exposed a catalog-quality defect: new uncategorized products were created instead of reusing suitable existing names. Nontrivial portion scaling remains unverified because the source recipe already had the requested serving count. Protocol 1.0.1 introduces catalog-first guidance; catalog/category API support is still missing.

Historical live results apply to the original deployment, not a deployment of this public, configurable-origin snapshot. The included offline tests use synthetic fixtures and are not an end-to-end OAuth HTTP test. Account IDs, deployment identifiers, app bindings and personal list contents are deliberately excluded.
