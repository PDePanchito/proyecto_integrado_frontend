# Mobile installation and connection loss

Build with `yarn build` and start the production app with `yarn start`. Serve it over HTTPS on devices. Localhost works for desktop development. The production app registers a service worker and uses the browser's install flow.

- On Android, open the site in Chrome and use the browser menu to install the app or add it to the home screen.
- On iPhone, open the site in Safari, use Share and select Add to Home Screen. Select Open as Web App if that option appears.

To verify the installed experience, launch Omega from the home screen. With the page open, disconnect the network and check that the Spanish connection notice appears. Restore connectivity and check that the notice clears. After an initial online visit activates the worker, disconnect and reload. The recovery page lets you retry the same URL after reconnecting.

Omega needs a connection for business operations. The worker fetches page navigations from the network and preserves HTTP errors. It does not write business records to Cache Storage, intercept API calls or queue submissions. The browser's connection indicator is only a hint. Request-specific failures still use the HTTP client's Spanish error handling.
