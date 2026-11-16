# Login and protected navigation

Enable login with `OMEGA_LOGIN_ENABLED=true yarn dev`. The Vite proxy forwards
`/api/` to Nest at `http://127.0.0.1:3000` or the configured `OMEGA_API_ORIGIN`.
For hosting, configure that backend origin, forward `/api/` under the app origin
and preserve Origin and Set-Cookie. Verify the host-only Secure cookie over HTTPS.

The root loader sends only the feature configuration. After hydration its session
boundary reads the cookie-backed session once, including on a direct section URL.
Each child uses that same in-memory view. Protected names, roles and drafts are
excluded from document HTML and router hydration data. The API authorizes each
operation and record. Section URLs contain no role or user identifier.

The browser limits activity requests to visible input and intentional navigation,
checks both server deadlines, masks the workspace while suspended and verifies the
session before redisplay. Expiry or logout unmounts the protected subtree. The
only persistent coordination values are a pending logout flag and an activity
request timestamp. Reopening a tab after an unconfirmed logout retries the
idempotent POST before reading a session. The service worker does not cache
protected data. Enable the hosted feature for users after joint API acceptance.
