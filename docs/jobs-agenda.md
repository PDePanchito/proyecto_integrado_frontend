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

## Person filter

Management can open “Buscar persona por nombre” and choose an active supervisor
or technician. The picker reuses the job-form lookup and HeroUI controls; role
switching resets the search and option page. Search is explicit (button or Enter),
uses `GET /api/jobs/assignable-accounts`, and never submits the agenda form.
Selecting a person fills the existing account ID field and returns keyboard focus
to the search trigger. “Aplicar filtros” applies that ID, preserves the date/status
filters and resets agenda pagination. The manual ID field and URL links remain
supported. A picked display name is temporary feedback, not persisted account data;
a reload or navigation restores the authoritative ID from the URL.

Opening the picker is the only trigger for account lookup. Closing it, changing
role, leaving the page or changing the authenticated actor cancels outstanding
reads. Slow/error/timeout/retry and session expiry use the shared jobs client.
Supervisor and technician users cannot open the picker or add `accountId` to
their scoped agenda. The backend validates that the selected account is still
active when the agenda is requested; a later deactivation preserves the filter
and displays its validation error instead of silently showing a global agenda.

Scope: read-only agenda. Job creation/editing are separate slices. Real API and
physical-device acceptance must be recorded separately from fixture-based QA.
