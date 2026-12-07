# Buy Me a Pie integration

An unofficial, self-hosted, single-owner MCP adapter for Buy Me a Pie shopping lists. It is not affiliated with or supported by Buy Me a Pie. The server uses the service's unofficial web API; upstream changes may break it.

## Features
- Nine list-management tools, three catalog read tools and four explicit catalog write tools (`create_product`, `update_product`, `delete_product`, `restore_product_use_count`).
- Server-side exact catalog-title checks on adds and name changes, category-preserving reuse, and unique purchased-item reactivation.
- OAuth authorization code with PKCE and distinct read/write scopes.
- Read-back verification of writes, duplicate protection and explicit deletion confirmation.
- Optional catalog-first shopping and recipe-transfer workflow instructions under `skills/`.

- Catalog Guard: private versioned baseline, deterministic read-only drift report and explicit reviewed baseline acceptance ([#11](https://github.com/fgolos/buymeapie/issues/11)).

## Development
Node.js 22. Run `npm ci --ignore-scripts` then `node --test tests/*.test.js` for offline and loopback HTTP tests; no account or secrets required. See [release gate](docs/release-gate.md) before deploying. See [deployment and security](docs/architecture.md), [UAT](docs/uat.md) and [roadmap](docs/roadmap.md).

Catalog reads in v0.4.0 passed authenticated production UAT. Server v0.6.0 includes reviewed deletion, opt-in categorized list creation and guarded historical counter restoration. Live validation and limitations are documented in Issues #2, #3 and #14 and the [catalog audit workflow](docs/catalog-audit.md). The instance-specific OAuth issuer is configured by `MCP_PUBLIC_ORIGIN`. Private app bindings, account data and credentials remain excluded.

New products require explicit creation with a nonzero group already observed on an existing product; `add_item` rejects unknown titles by default; explicitly approved categorized creation is available via `create_missing_product`. v0.5.5 returns explicit partial-success diagnostics and a separately approved category-recovery proposal when a categorized POST persists only part of the intended state (#12). The list read tool also exposes the observed per-entry group separately from the dictionary group (null if unavailable). Category updates require exact confirmation and expected old group. Guarded global deletion requires a fresh usage review and explicit confirmation of global risk. Historical counter restoration is bounded and requires a separate fresh review and explicit approval. Native rename/merge and category CRUD are not exposed. See [catalog discovery](docs/catalog-api.md) and [catalog write contract](docs/catalog-writes.md).

This repository contains source code for inspection; no open-source license has yet been selected. Do not publish credentials or personal shopping data in issues or logs.
