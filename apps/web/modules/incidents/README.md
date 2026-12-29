# Incidents module

## Public interfaces

- `incident-panel.tsx`: bilingual agent form and own report history.
- `server.ts`: `getAgentIncidentWorkspace()`, guarded by an active agent profile.
- `actions.ts`: `createIncidentReport`, `attachIncidentPhotos`, and paginated
  `loadMoreIncidentReports`. Each action checks the current profile again.
- `photo-server.ts`: authenticated same-origin photo response for the route adapter.
- `types.ts` and `labels.ts`: serializable contracts and bilingual vocabulary.

Other modules use these entry points. Repository, validation, and error helpers
remain internal. The active assignment lookup belongs to timekeeping's public
`site-choices.ts` interface; incidents never writes timekeeping records.

## Creation and ownership

The form sends an assignment selection, title, category, severity, description,
and optional files. It never sends an agent, site, or work-session identity. The
server resolves the selected assignment for the verified agent and derives the
site. PostgreSQL/RLS independently validates the assignment, defaults the author
to `auth.uid()`, and attaches that author's open session at the same site, if any.

All Supabase operations use the user's session and RLS, without privileged keys.
Agents cannot edit or delete saved reports. The history RPC returns only the
active agent's reports, 20 at a time, and preserves historical site names without
widening access to inactive sites. Apply all migrations, including
`20261116023000_read_own_incident_reports.sql`, before using this screen.

## Photos and partial failures

Each submission accepts up to three JPEG, PNG, or WebP files of 1 MiB each. Client
checks improve feedback; server validation also checks size, MIME type, and file
signatures before any write. Signature checking is not full image decoding.
The bounded payload fits the configured 3500 KB Server Action request limit.

After saving the report, uploads use unique server-generated names under its UUID
in private `incident-photos`, with `upsert: false`. Metadata is added only after
the upload succeeds. The browser receives authenticated application photo URLs,
not Storage keys or signed bearer URLs. Photo responses require ownership and
use `private, no-store` and `nosniff` headers.

Database creation and Storage uploads are not one transaction. A photo failure
preserves the report and successful attachments; the UI retries only the remaining
photos against that report. If upload succeeds but metadata insertion fails, an
unreferenced private object can remain. No client deletion privilege is added;
future administrative cleanup must use the Storage API. An ambiguous creation
failure blocks automatic resubmission and asks the agent to reload the history
before trying again.

## Verification

`__tests__` covers validation, server-selected identities, own history, and partial
upload retries. `tests/incidents/` documents an isolated production-server HTTP
fixture and browser verification. `supabase/tests/incident_history_rls.sql` checks
the scoped history RPC in PostgreSQL. These checks do not apply migrations or
upload files to the hosted Supabase project.
