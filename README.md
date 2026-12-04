# Buy Me a Pie integration

An unofficial, self-hosted, single-owner MCP adapter for Buy Me a Pie shopping lists. It is not affiliated with or supported by Buy Me a Pie. The server uses the service's unofficial web API; upstream changes may break it.

## Features
- Nine tools for reading, creating, renaming and deleting shopping lists and adding, updating, marking and deleting items.
- OAuth authorization code with PKCE and distinct read/write scopes.
- Read-back verification of writes, duplicate protection and explicit deletion confirmation.
- Optional catalog-first shopping and recipe-transfer workflow instructions under `skills/`.

## Development
Node.js 22. Run `node --test tests/*.test.js` for offline tests; no account or secrets required. Install runtime dependencies with `npm install` for deployment. See [deployment and security](docs/architecture.md), [UAT](docs/uat.md) and [roadmap](docs/roadmap.md).

This public snapshot is adapted from the tested v0.3.0 server: the instance-specific OAuth issuer is configured by `MCP_PUBLIC_ORIGIN`, not hard-coded. It is not a new production deployment. Private app bindings, account data and credentials are deliberately excluded.

Catalog-level product and category management is not yet implemented. Adding a new title can create a persistent global product, even after deleting a list. Do not import raw ingredient titles blindly.

This repository contains source code for inspection; no open-source license has yet been selected. Do not publish credentials or personal shopping data in issues or logs.
