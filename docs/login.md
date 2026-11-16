# Login and session lookup

Login is disabled by default. To exercise the first slice, run the frontend with
`OMEGA_LOGIN_ENABLED=true yarn dev` and the Nest API at `http://127.0.0.1:3000`.
Set the server environment variable `OMEGA_API_ORIGIN` to override that trusted
origin for both the dev proxy and server-side session lookup.

The root loader checks the API once per load and forwards only the current
session cookie. The login form posts JSON to the app origin and revalidates the
root after success, so a rejected cookie cannot produce a successful sign-in
screen. No protected records or operations are exposed by this slice.

Before enabling this on a hosted site, set the required server variable
`OMEGA_API_ORIGIN` to the backend origin, route `/api/` to the trusted API, preserve
Origin and Set-Cookie, configure the API's exact frontend origin, and verify the
host-only Secure cookie over HTTPS. Keep login disabled for end users until
logout, expiry, protected navigation and real API acceptance are complete.
