# Buy Me a Pie integration

An unofficial, self-hosted, single-owner MCP adapter for Buy Me a Pie shopping lists. It is not affiliated with or supported by Buy Me a Pie. The server uses the service's unofficial web API; upstream changes may break it.

## Features
- Nine list-management tools plus three read-only catalog tools (`list_products`, `list_categories`, `get_product`).
- OAuth authorization code with PKCE and distinct read/write scopes.
- Read-back verification of writes, duplicate protection and explicit deletion confirmation.
- Optional catalog-first shopping and recipe-transfer workflow instructions under `skills/`.

## Development
Node.js 22. Run `node --test tests/*.test.js` for offline tests; no account or secrets required. Install runtime dependencies with `npm install` for deployment. See [deployment and security](docs/architecture.md), [UAT](docs/uat.md) and [roadmap](docs/roadmap.md).

The v0.4.0 candidate extends the tested v0.3.0 server with read-only catalog support; authenticated catalog smoke tests are pending. the instance-specific OAuth issuer is configured by `MCP_PUBLIC_ORIGIN`, not hard-coded. It is not a new production deployment. Private app bindings, account data and credentials are deliberately excluded.

Catalog-level mutation and automatic categorized creation are not yet implemented. See [catalog discovery](docs/catalog-api.md). Adding a new title can create a persistent global product, even after deleting a list. Do not import raw ingredient titles blindly.

This repository contains source code for inspection; no open-source license has yet been selected. Do not publish credentials or personal shopping data in issues or logs.
