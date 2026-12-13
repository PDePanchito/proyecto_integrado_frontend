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

## Mobile navigation and returning to the app

Below 48rem, the header menu opens a left drawer with the current user's name,
role and permitted destinations. Larger screens retain the sidebar. The drawer
closes on navigation or suspension. A session check removes both the drawer and
its trigger until the protected outlet is available again.

A single return to the foreground can emit several browser events. They share
a pending session check. A subsequent return still checks the session, and
the workspace remains hidden until verification succeeds. The app rechecks
protected records before showing them. While the tab remains alive, the same
session and history entry can recover their scroll position as data arrives.
User input stops scroll restoration. Reloading or discarding the tab clears
in-memory edits. Save drafts before closing the app.
