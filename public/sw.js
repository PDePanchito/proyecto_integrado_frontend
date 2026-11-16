// Only document navigations get a fallback. API requests and writes use the browser network path.
self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname === "/api" || url.pathname.startsWith("/api/")) return;

  event.respondWith(fetch(request, { cache: "no-store" }).catch(() => new Response(
    `<!doctype html>
<html lang="es-CL">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Sin conexión · Omega FYAG</title>
  <style>
    :root { color-scheme: light dark; font: 100%/1.5 system-ui, sans-serif; }
    body { margin: 0; padding: 1.5rem; color: #001c38; background: #f4f4f4; }
    main { max-width: 32rem; margin: 12vh auto 0; }
    h1 { font-size: 2rem; line-height: 1.15; }
    a { display: inline-flex; align-items: center; min-height: 44px; color: #001765; font-weight: 600; }
    @media (prefers-color-scheme: dark) {
      body { color: #f2f6fb; background: #091827; }
      a { color: #b6caff; }
    }
  </style>
</head>
<body>
  <main>
    <strong>Omega FYAG</strong>
    <h1>No se pudo conectar con Omega</h1>
    <p>La plataforma necesita conexión para abrir esta página. Comprueba tu red y vuelve a intentarlo.</p>
    <a href="">Volver a intentar</a>
  </main>
</body>
</html>`,
    {
      status: 503,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      },
    },
  )));
});
