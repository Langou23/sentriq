# Isolated incident verification

The fixture runs the real built Next.js application and Supabase SDK against
in-memory Auth, timekeeping, incident and Storage responses. It imports the
existing timekeeping fixture and adds only the incident endpoints. Unexpected
Supabase operations remain blocked. It does not access the hosted project,
capture camera images, request real GPS, change environment files or use a
privileged credential.

These controlled responses verify application behavior, not the hosted database's
deployment or actual PostgreSQL/RLS enforcement.

## Run

From the repository root, build the final application while all servers using
this checkout are stopped. Then start the isolated production server:

```sh
node --import ./tests/incidents/supabase-fixture.mjs node_modules/next/dist/bin/next start apps/web --hostname 127.0.0.1 --port 3101
```

In a second terminal:

```sh
node tests/incidents/incident-http.mjs http://127.0.0.1:3101
```

The HTTP runner uses the real rendered login form, browser session cookies,
Next.js's multipart encoder and action IDs from the local build manifest. It
does not print the manifest, its encryption key, cookies or credentials. Incident
forms are opened by client interaction, so the runner posts the action transport
directly; browser verification separately covers form interaction and file picking.

Agent badge `000001` uses the public fake password `fixture-password`. Supervisor
`000002` and admin `000003` remain available for access-denial checks. Successful
test reports and photos remain in memory until a reset or server restart.

The runner checks required fields, rejected identity fields, image signature,
count and size limits, one successful report/photo submission, own-report reload,
private same-origin image bytes, anonymous/wrong-role denials, retained reports
after upload failure, photo-only retry without duplicate reports, removed
assignments and safe bilingual load errors. It submits a generated one-pixel PNG;
it never opens the camera or the photo gallery. It restores the previous fixture
mode afterward.

Stop the server with Ctrl+C before the next build. Never preload a fixture in a
deployed application.

## Controls

Every response includes `X-Sentriq-Incidents-Fixture: memory` alongside the existing
Auth/timekeeping fixture headers. Controls live at
`/__sentriq_fixture__/incidents` and require loopback, the matching `Origin`, and
`X-Sentriq-Test-Fixture: supabase`.

```powershell
$fixtureHeaders = @{ Origin = 'http://127.0.0.1:3101'; 'X-Sentriq-Test-Fixture' = 'supabase' }
Invoke-RestMethod -Uri 'http://127.0.0.1:3101/__sentriq_fixture__/incidents' -Method Post -Headers $fixtureHeaders -ContentType 'application/json' -Body '{"mode":"normal"}'
```

Read the snapshot without changing its rows or counters:

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:3101/__sentriq_fixture__/incidents' -Headers $fixtureHeaders
```

POST accepts `mode` and optional boolean `reset`. Modes:

| Mode             | Behavior                                                                 |
| ---------------- | ------------------------------------------------------------------------ |
| `normal`         | Existing active assignments, report/photo creation and own-report reads. |
| `none`           | No active assignment choices; previously saved reports stay visible.     |
| `load_error`     | Incident queries fail; Auth and unrelated timekeeping remain available.  |
| `upload_failure` | Report creation succeeds but Storage uploads fail.                       |

`reset: true` clears incident reports, photos, binary objects and incident counters
and defaults the mode to `normal`, before applying `mode` if supplied. It does not
reset Auth or timekeeping. All changes affect only the fixture process.

The snapshot exposes fake report/photo records, object paths and byte lengths,
and request/write counters. Binary objects, cookies, passwords and tokens are
excluded. Images are served through the application's own authenticated
`/agent/incidents/photos/<id>` route; no public or signed Storage URL is emitted.
