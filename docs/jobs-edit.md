# Job metadata and assignment editing (MVP-D3)

Management opens **Editar datos** or **Cambiar equipo** from an open job's detail.
Direct routes are `/jobs/:id/edit` and `/jobs/:id/team`; all other roles are denied
before loading job data or selectors. Malformed IDs/actions retain uncached 404s.
Closed jobs expose no mutation form or action. Job code, lifecycle status and budget
are not editable through these screens.

The screens use the existing jobs adapter and the delivered backend
[jobs/assignments contract](https://github.com/PDePanchito/proyecto_integrado_backend/blob/main/docs/jobs-assignments-agenda-api-contract.md).
No new endpoint or backend change is required.

- Metadata PATCH sends only normalized changed fields plus the loaded version.
  Clearing description sends null. The backend decides whether a different client
  is locked by operational references; rejection preserves the selected draft.
- Team PUT sends the complete supervisor and technician set plus the loaded version.
  Empty technicians removes all technicians; a supervisor remains mandatory.
  Retained inactive members are shown and must be removed/replaced before PUT.
  Metadata edits do not require changing an inactive retained team.
- Both operations consume the validated receipt and use its version on subsequent
  saves. A normalized unchanged form sends no mutation and says so explicitly.
- A stale version, closed-job rejection, timeout, lost response, uncertain server
  failure or invalid receipt blocks another write. The user explicitly confirms
  discarding the draft, reloads the authoritative detail and reviews it before
  saving again. Updates are never automatically replayed or silently rebased.
- Validation errors preserve editable input. Forbidden/not-found responses remove
  editable record content. Current 401 responses use the shared session boundary;
  aborted requests cannot expire a later screen's session.
- Duplicate submissions are guarded before transport. Departing aborts the local
  request, without claiming that the server rolled it back. The leave confirmation
  explains this when a request is pending or its outcome is uncertain.
- Dirty or uncertain edits warn on browser unload and router departure. Hash-only
  navigation retains the draft. Session suspension preserves the hidden draft;
  logout, expiry and identity changes destroy the editor.

Controls use HeroUI fields, date pickers, buttons and AlertDialog. Existing paged
client/account selectors are shared with creation. Metadata labels are shared too.
Returning to the detail keeps its original register/agenda context.

Automated coverage uses real routes, adapters, session boundary and the isolated V1
mock contract. It includes permissions, payloads/version chaining, client lock,
closure without a version bump, inactive members, uncertain writes, recovery,
dialog keyboard interaction, abandoned requests and session suspension/expiry.
Browser preview evidence is synthetic; real backend acceptance remains a separate
D3 step. These editors do not deliver D8 budget association or D12 closure.
