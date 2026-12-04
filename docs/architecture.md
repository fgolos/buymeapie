# Architecture and deployment

Unofficial single-owner integration: MCP Streamable HTTP on Node.js 22/Vercel Functions -> Buy Me a Pie web API. The adapter authenticates with username and PIN and session cookies. It does not keep a copy of shopping data. Private Vercel Blob stores single-use authorization code records.

Configure a dedicated Vercel project and private Blob store. Set MCP_PUBLIC_ORIGIN to your exact HTTPS deployment origin (no path or credentials), BUYMEAPIE_USERNAME and BUYMEAPIE_PIN as sensitive values, MCP_ACCESS_TOKEN to a securely generated random secret of at least 32 characters, and BLOB_READ_WRITE_TOKEN through private Blob integration. Never commit real values.

MCP endpoint: /mcp. Health: /health. OAuth discovery: /.well-known/oauth-authorization-server and /.well-known/oauth-protected-resource/mcp. For a private custom ChatGPT app use OAuth with pre-registered client ID buymeapie-chatgpt, token endpoint authentication none, and fixed callback https://chatgpt.com/connector_platform_oauth_redirect. Configure shopping.read initially; explicitly grant shopping.write for changes. Enter the personal connection key only on the server consent page, not in chat. Never enter the upstream PIN on that page.

Authorization code flow requires S256 PKCE, signed short-lived flow, secure host-only nonce cookie, exact callback, and one-time code consumption using conditional Blob writes. Access tokens expire after seven days; no refresh tokens. Key rotation invalidates signed tokens. Do not broaden redirect/origin validation or remove scope checks.

The generic skill is not bound to any personal ChatGPT app. Register/connect your own private app. Recipe transfer occurs via separately authorized tools in the assistant.

Run node --test tests/*.test.js on Node 22. Offline tests need no dependencies or secrets. Install pinned direct runtime dependencies with npm install when developing HTTP handlers. Review changes, test staged deployments and check health and authenticated reads before promotion. Do not expose production secrets to untrusted pull requests or test against live data in CI.

Limitations: authenticated catalog reads passed in v0.4.0. Version 0.5.0 implements explicit creation/category changes and strict existing-title reuse. The v0.5.1 candidate adds reviewed global deletion; live write UAT remains pending. See [catalog writes](catalog-writes.md). The upstream API does not expose a verified atomic compare-and-swap or global usage guarantee; duplicate protection and read-back are not race-free across concurrent clients. Global merge/rename and category CRUD are not implemented. Deletion requires explicit risk acknowledgment and a complete visible-list review; the global cascade is not guaranteed. Ambiguous writes require fresh reads before retry. Rename refuses when sharing data is unavailable. Expired-code cleanup, full HTTP authorization/negative integration tests, refresh support and concurrency handling remain future work.
