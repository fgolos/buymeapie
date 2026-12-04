# Buy Me a Pie integration

An unofficial, self-hosted, single-owner MCP adapter for Buy Me a Pie shopping lists. It is not affiliated with or supported by Buy Me a Pie. The server uses the service's unofficial web API; upstream changes may break it.

## Features
- Nine list-management tools, three catalog read tools and three explicit catalog write tools (`create_product`, `update_product`, `delete_product`).
- Server-side exact catalog-title checks on adds and name changes, category-preserving reuse, and unique purchased-item reactivation.
- OAuth authorization code with PKCE and distinct read/write scopes.
- Read-back verification of writes, duplicate protection and explicit deletion confirmation.
- Optional catalog-first shopping and recipe-transfer workflow instructions under `skills/`.

## Development
Node.js 22. Run `node --test tests/*.test.js` for offline tests; no account or secrets required. Install runtime dependencies with `npm install` for deployment. See [deployment and security](docs/architecture.md), [UAT](docs/uat.md) and [roadmap](docs/roadmap.md).

Catalog reads in v0.4.0 passed authenticated production UAT. The v0.5.1 candidate adds reviewed global deletion to v0.5.0 catalog writes; live write UAT is pending. The instance-specific OAuth issuer is configured by `MCP_PUBLIC_ORIGIN`. Private app bindings, account data and credentials remain excluded.

New products require explicit creation with a nonzero group already observed on an existing product; `add_item` never implicitly creates a title. Category updates require exact confirmation and expected old group. Guarded global deletion requires a fresh usage review and explicit confirmation of global risk. Rename/merge and category CRUD are not exposed. See [catalog discovery](docs/catalog-api.md) and [catalog write contract](docs/catalog-writes.md).

This repository contains source code for inspection; no open-source license has yet been selected. Do not publish credentials or personal shopping data in issues or logs.
