# Jobs agenda (MVP-D3, slice 3d)

`/agenda` uses the delivered `GET /api/agenda` contract. Management sees the
full agenda and may filter by a supervisor or technician account ID. Supervisors
and technicians receive only their assignments; account filtering is rejected
locally for these roles and remains enforced by the server. Other roles cannot
read this screen. The legacy `/panel/day` destination redirects to `/agenda`.

The initial view requests open jobs without a date bound, including overdue jobs.
“Hoy” explicitly applies the current civil date in America/Santiago to both
inclusive range boundaries. Completed jobs use a separate status filter.
Filters are URL-backed; applying them resets pagination. Detail navigation keeps
the exact agenda query for its return link. Pages contain 20 jobs.

Invalid URL filters are rejected before fetching. Validation, empty results,
slow responses, retryable failures, forbidden access, cancellation and late
responses use the shared jobs feedback/read infrastructure. Session suspension
and expiry continue to use the application session boundary.

`yarn preview:jobs` now includes the register, detail and agenda screens behind
“Abrir pantallas”. All accounts and API responses in this preview are synthetic;
it cannot establish production authentication. Preview styles explicitly include
application components and remain outside the production bundle.

Scope: read-only agenda. Account filtering currently accepts a numeric ID, as do
the register assignment filters. A searchable person picker, job creation,
editing and assignment screens are not delivered by this slice. Real API and
physical-device acceptance must be recorded separately from fixture-based QA.
