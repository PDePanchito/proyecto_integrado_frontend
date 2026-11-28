# Cloudflare deployment (MVP-B6b)

The production frontend runs on Cloudflare Workers with Static Assets. It keeps React Router SSR.
The Cloudflare Vite plugin builds the Worker and the browser assets together. This is not a static
upload of the React Router server build.

## Commands

Use the Node version in `.nvmrc` and Yarn 1.22.22.

```sh
yarn install --frozen-lockfile
yarn typecheck
yarn lint
yarn test
yarn build
yarn test:worker
yarn start --host 127.0.0.1 --port 4173
```

`yarn start` previews the production build in the local Workers runtime. The Worker smoke suite
starts its own preview on port 4174, checks direct routes and caching, and stops it afterwards.
It does not contact production databases. Proxy unit tests use synthetic requests and responses.

## Deployment and configuration

`wrangler.jsonc` names the Worker `fyag-omega-frontend`. Authenticate Wrangler to the intended
Cloudflare account, check `yarn wrangler whoami`, then use `yarn deploy`. This builds and deploys
the current working tree, including uncommitted changes; only deploy the reviewed, validated tree.
Review the reported Worker URL and version after deployment. Do not overwrite the separate
`fyag-prototipo` Worker.

The following non-secret Worker bindings are configured in Wrangler:

| Binding | Value |
| --- | --- |
| OMEGA_LOGIN_ENABLED | true |
| OMEGA_API_ORIGIN | https://fyag-omega-backend.onrender.com |

Bindings are passed through a request-scoped React Router context. Loaders serialize only the
login mode. No database URI, signing key or API credential belongs in this repository, browser
variables or static assets. Local overrides belong in ignored `.dev.vars` files.

After obtaining the Cloudflare URL, set the backend's `FRONTEND_ORIGIN` to that exact HTTPS origin,
without a path or trailing slash. Apply the backend environment change and verify its deployment.
Do not substitute the prototype origin or broaden the backend's allowed origins. Login remains
unavailable until this backend setting matches the frontend.

## API proxy and sessions

Browser requests use the frontend's `/api/` path. The Worker forwards them only to the configured
HTTPS origin; the request cannot choose another upstream. It preserves method, body, query,
Origin, Cookie, X-Omega-Request and Idempotency-Key. It does not invent an Origin, forward spoofed
proxy headers, follow upstream redirects, or retry mutations.

The backend remains responsible for authorization, origin checks and validation. Host-only,
Secure, HttpOnly session cookies pass through unchanged, including logout expiration and
separate Set-Cookie headers. API responses always use no-store, including errors. HTML is
private/no-store; hashed assets are immutable; the service worker and manifest revalidate.

The proxy returns safe JSON errors for invalid configuration (503), network/redirect failures
(502) and a 60-second upstream timeout (504). The browser retains its existing 15-second timeout,
Spanish error messages and explicit retry flow. A sleeping Render service may require a retry
after it wakes; a failed or timed-out save must be checked before resubmission.

## Acceptance checks on the published URL

1. Open the app over HTTPS on desktop and a physical phone. Reload `/clients` and `/panel/inicio`
   directly: the frontend must render and require a session.
2. Request `/api/health`: expect 200 with `{"status":"ok"}` and no-store.
   An unexpected query parameter must return the backend's 400 validation error.
3. Without a session, clients and session endpoints return 401. A disallowed login Origin returns
   403. Neither a backend redirect nor a gateway failure may expose credentials or private details.
4. With a designated synthetic account, verify login, refresh, navigation, expiry and logout
   through the Cloudflare origin. Check cookie flags and that revoked sessions cannot read clients.
5. Test connection loss and API failure: show Spanish recovery feedback and retain no private
   API/document cache. Check mobile layout and keyboard access.
6. For B6a closure, separately verify a synthetic persisted operation and MongoDB audit delivery
   from the deployed backend. Health and successful PostgreSQL migration checks do not prove MongoDB.

Keep actual QA evidence and unverified checks on frontend #17 and backend #13. A deployed preview
does not by itself complete either ticket.
