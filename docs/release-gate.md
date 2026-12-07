# Release gate and OAuth maintenance (#4)

This candidate preserves the existing public origin, client ID, fixed callback,
signing format, existing access-token TTL and storage namespace. No migration or
refresh token is introduced. A public client using refresh tokens needs secure
replay detection/rotation or sender constraint (RFC 9700); reauthorization
remains the current contract. Existing issued codes still exchange using the
same record schema. A repeated signed consent submission now addresses the same
create-only code, and exchange uses the exact ETag to consume it once. A lost
response after consumption requires starting authorization again, not retrying.

## Approval boundaries

- The candidate disables automatic Git deployments through `vercel.json`.
  Nothing is promoted by this PR. Do not merge until the owner approves the new
  manual release process and the isolated preview passes. Separate branch
  protection/required CI settings must be verified in GitHub (admin access).
- Keep GitHub Actions secret-free and read-only, using locked runtime
  dependencies with lifecycle scripts disabled and synthetic loopback HTTP
  tests. Never use `pull_request_target` to execute PR code.
- Verify in the Vercel dashboard that fork deployment protection is enabled,
  preview/generated URLs are protected, production custom domain is reachable
  only as intended, and no production credentials or private Blob token target
  Preview or Development. Never expose credentials or change the existing
  production domain, storage, app identity or callback during staging.
- Create a **separate private Blob store** for staging and a separate high-entropy
  connection key. Configure only Preview with `MCP_PUBLIC_ORIGIN` equal to the
  exact staged HTTPS origin, `MCP_ACCESS_TOKEN` (synthetic key),
  `MCP_STAGE_MODE=oauth-only`, `MCP_STAGE_BLOB_READ_WRITE_TOKEN` (separate
  store). Never provide production shopping credentials or use the production
  Blob store. The code rejects a shared token string as defense in depth; this
  does not prove that two distinct tokens point to different stores.
- Stage the reviewed exact commit via an explicitly requested preview deployment
  (not a production deployment). Use protection bypass only inside the
  operator's environment if required. Run
  `node scripts/stage-smoke.js` with `MCP_STAGE_ORIGIN`,
  `MCP_STAGE_CONNECTION_KEY`, `MCP_STAGE_CONFIRMED_ISOLATED=yes`, optionally
  `VERCEL_AUTOMATION_BYPASS_SECRET`. Script performs synthetic OAuth grants,
  negative PKCE, concurrent replay, scope checks and confirms the MCP endpoint
  cannot reach upstream. Do not grant real shopping access in Preview.
- After green CI, stage smoke, and explicit release approval: confirm candidate
  source, existing project and production configuration. Merge reviewed PR,
  confirm automatic deploy did not run, then build a production-target
  deployment without assigning domains (`vercel deploy --prod --skip-domain`
  or supported equivalent). Verify exact commit and readiness; staged
  production build has production credentials, so only approved read-only
  checks before promotion. Do not test OAuth by sending production keys to an
  alternate origin. Check metadata/401/health with compatible issuer and
  routing; where fixed-origin OAuth prevents staging a new grant, verify
  negative/PKCE flows on the isolated Preview instead.
- Promote only the approved production-target build; verify live status, health,
  discovery, unauthenticated denial, existing authenticated reads, then separately
  owner-approved write-scope synthetic UAT and cleanup if needed. Roll back to
  the previous verified deployment if a release check fails, subject to owner
  authorization. Never silently rotate credentials or reauthorize the live app.

## Expired authorization code maintenance

`node scripts/cleanup-oauth-codes.js` performs a dry run using the explicitly
selected private `OAUTH_CLEANUP_BLOB_TOKEN` supplied by the operator, not a
fallback environment credential. Use the same token with `--apply` only after
reviewing the dry run. It traverses the codes prefix with bounded pagination,
retains records for an hour after expiry (including consumed tombstones), skips
malformed records and other namespaces, and deletes only with a matching ETag.
The script prints aggregate counts, never code contents, paths or tokens.
Incomplete scans/conflicts must be reviewed separately. No scheduled cleanup and
no production execution in CI. Keep credentials in the operator's secure
environment, never in chat, source or command-line arguments.

## Residual risks

Bearer access tokens remain valid for their seven-day TTL unless the signing key
is rotated; refresh is deliberately unsupported. TLS, protected preview URLs
and strong secrets remain necessary. A failed conditional exchange may have
consumed the code; authorize again. No claim is made about live Blob CAS until
the isolated preview smoke succeeds. The local HTTP suite uses real MCP SDK
transport and synthetic in-memory storage/upstream; it is not a live shopping UAT.
