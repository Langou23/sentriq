# Supabase

## Français

### Appliquer le modèle des profils

La migration versionnée est
[`migrations/20261022034112_create_auth_profiles.sql`](migrations/20261022034112_create_auth_profiles.sql).
Le fichier contient une transaction complète à exécuter une seule fois :

1. Ouvrir le projet Supabase dans le dashboard, puis **SQL Editor → New query**.
2. Utiliser le rôle d'administration `postgres`.
3. Copier tout le contenu du fichier SQL, de `begin;` à `commit;`, puis exécuter.
4. Vérifier la présence de `public.profiles`, de son enum et de ses politiques RLS.

L'exécution manuelle dans SQL Editor n'enregistre pas automatiquement la version
dans l'historique de migration de la CLI. Si la CLI est adoptée plus tard,
synchroniser cet historique avant tout `db push` ; ne pas réexécuter ce SQL.

### Matricules numériques

Après le modèle des profils, exécuter aussi la migration
[`migrations/20261022210328_require_numeric_badge_numbers.sql`](migrations/20261022210328_require_numeric_badge_numbers.sql)
dans SQL Editor avec le rôle `postgres`. Elle impose uniquement les chiffres `0–9`.
`badge_number` reste de type `text` pour conserver les zéros initiaux (`000001`).
Si des matricules existants contiennent d'autres caractères, la transaction échoue
sans modifier les données ; le commentaire SQL fournit une requête de diagnostic.
Corriger ces identités et leurs emails Auth correspondants de façon explicite avant
de réexécuter la migration. Aucun compte hébergé n'est créé par les fixtures locales.

### Accès applicatifs

| Identité     | Lecture          | Mise à jour                                                      |
| ------------ | ---------------- | ---------------------------------------------------------------- |
| Non connecté | Aucune           | Aucune                                                           |
| Agent        | Son profil       | Son matricule, prénom et nom                                     |
| Supervisor   | Tous les profils | Son matricule, prénom et nom                                     |
| Admin        | Tous les profils | Ses champs personnels ; rôle et statut actif de tous les profils |

Les clients ne peuvent ni créer ni supprimer un profil, ni modifier son `id`,
son `created_at` ou directement son `updated_at`. Un trigger actualise `updated_at`.
Les créations et l'attribution initiale d'un administrateur nécessitent un
provisionnement de confiance (`postgres` ou un backend avec `service_role`).
Ne jamais exposer la clé `service_role` au navigateur.

`current_user_role()` lit uniquement le rôle enregistré du profil associé à
`auth.uid()` et retourne `null` si ce profil n'existe pas. Elle n'utilise aucune
métadonnée modifiable du compte Auth. Cette migration ne crée aucun profil
automatiquement, aucune interface de connexion et aucun mécanisme de révocation
des sessions Auth lorsque `is_active` change.

Les vérifications des accès autorisés et refusés sont dans
[`tests/profiles_rls.sql`](tests/profiles_rls.sql).

### Pointage : sites, affectations et sessions

La nouvelle migration est
[`migrations/20261023153000_create_timekeeping.sql`](migrations/20261023153000_create_timekeeping.sql).
Elle dépend des deux migrations précédentes : profils, puis matricules numériques.
Si elles sont déjà appliquées au projet, ne pas les réexécuter.

Pour appliquer uniquement cette nouvelle migration au projet hébergé :

1. Ouvrir **SQL Editor → New query** dans le dashboard Supabase.
2. Sélectionner le rôle d'administration `postgres`.
3. Copier tout le fichier `20261023153000_create_timekeeping.sql`, de `begin;`
   à `commit;`, et l'exécuter une seule fois.
4. Vérifier les trois tables, leurs contraintes, leurs triggers et leurs politiques RLS.

Ces instructions décrivent une application manuelle ; elles ne confirment pas que
la migration a été exécutée sur le projet hébergé. L'historique de la CLI devra
être synchronisé avant un éventuel futur `db push`, comme pour les profils.

Le modèle comprend :

- `sites` : nom, adresse facultative, coordonnées, rayon en mètres et statut actif.
- `assignments` : lien entre un profil et un site, avec statut actif ; aucune
  planification d'horaires n'est introduite à cette étape.
- `work_sessions` : entrée et sortie, avec coordonnées, distance et indicateur
  de présence dans le rayon. Un index unique interdit plusieurs sessions ouvertes
  pour un même agent, même sur des sites différents.

Les sites actifs sont visibles aux utilisateurs connectés. Un administrateur au
profil actif peut consulter tous les sites et créer ou modifier des sites et des
affectations depuis un client applicatif. L'exception limitée aux agents ayant une
session ouverte est décrite dans la migration suivante.

L'accès aux affectations et aux sessions exige un profil actif : un agent ne lit
que les siennes ; un superviseur ou administrateur peut toutes les lire.
Un agent actif ne peut ouvrir qu'une session à son nom, sur un site actif auquel
il possède une affectation active. Il peut uniquement clôturer sa propre session
ouverte, sans modifier les données d'entrée. La clôture reste autorisée si le site
ou l'affectation a été désactivé entre-temps, tant que son profil reste actif.
Les superviseurs et administrateurs n'ont pas d'écriture client sur les sessions.

Une session clôturée est immuable : un trigger refuse sa modification, y compris
via une API de confiance utilisant `service_role`. Les clients applicatifs et
`service_role` n'ont aucun droit `DELETE` sur ces trois tables. Le provisionnement
de confiance reste côté serveur ; ne jamais exposer de clé privilégiée au navigateur.

Les vérifications des accès autorisés et refusés sont dans
[`tests/timekeeping_rls.sql`](tests/timekeeping_rls.sql). Exécuter ce fichier
uniquement sur un projet Supabase de test jetable, avec les trois migrations déjà
appliquées. Il crée ses fixtures dans une transaction puis effectue un `rollback;` ;
ne pas l'utiliser comme migration ni comme seed du projet hébergé.

### Lire le site d'une session ouverte

Après les trois migrations précédentes, appliquer aussi
[`migrations/20261024020330_allow_open_session_site_read.sql`](migrations/20261024020330_allow_open_session_site_read.sql)
une seule fois dans **SQL Editor → New query**, avec le rôle `postgres`, en copiant
le fichier complet de `begin;` à `commit;`. Cette étape est nécessaire pour calculer
la distance de sortie si le site a été désactivé pendant une session.

Un agent au profil actif peut alors lire les coordonnées et le rayon du site de
sa propre session ouverte, même si le site ou l'affectation a été désactivé. Aucun
autre site inactif n'est ajouté à ses accès. L'exception disparaît après la clôture,
si le profil devient inactif ou si son rôle n'est plus `agent`.

La fonction `current_user_open_work_site_id()` retourne uniquement le site de
la session ouverte associée à `auth.uid()`. Son exécution privilégiée et son
`search_path` vide évitent une récursion entre les politiques `sites` et
`work_sessions`. Elle n'autorise aucune création de session sur un site inactif et
ne change pas les droits d'écriture. Les accès administrateur existants restent
inchangés.

Les 47 vérifications supplémentaires sont dans
[`tests/open_session_site_rls.sql`](tests/open_session_site_rls.sql), à exécuter
uniquement sur un projet de test jetable après les quatre migrations. Comme les
autres suites RLS, elles se terminent par `rollback;`. Leur réussite en PostgreSQL
isolé ne confirme pas l'application de cette migration au projet hébergé.

### Tableau dispatch en lecture seule

Après les quatre migrations précédentes, exécuter une seule fois
[`migrations/20261116012705_read_dispatch_timekeeping.sql`](migrations/20261116012705_read_dispatch_timekeeping.sql)
dans **SQL Editor → New query** avec le rôle `postgres`, de `begin;` à `commit;`.
Cette migration installe `read_dispatch_timekeeping()`, appelée par `/dispatch`.

La fonction exige un profil actif de rôle `supervisor`. Elle renvoie en une seule
lecture les sessions ouvertes et les sessions terminées qui recoupent la journée
en cours dans le fuseau `America/Toronto`. Les deux bornes suivent les minuits
locaux, y compris lorsque la journée dure 23 ou 25 heures. La fonction renvoie le
nom du site, même inactif, le matricule et le nom de l'agent, les heures et les
indicateurs de périmètre. Elle ne transmet aucune coordonnée GPS et ne change
aucun droit de lecture ou d'écriture des tables.

Les 20 vérifications supplémentaires sont dans
[`tests/dispatch_timekeeping_rls.sql`](tests/dispatch_timekeeping_rls.sql). Les
exécuter après les cinq migrations sur une base de test jetable sans sessions de
pointage, jamais sur les données opérationnelles. Elles annulent leurs fixtures
par `rollback;`.

### Rapports d'incident et photos privées

Après les migrations précédentes, ouvrir **SQL Editor → New query** avec le rôle
`postgres`. Copier intégralement
[`migrations/20261116020500_create_incident_reports.sql`](migrations/20261116020500_create_incident_reports.sql),
de `begin;` à `commit;`, puis cliquer sur **Run** une seule fois. Vérifier que
`incident-photos` apparaît comme bucket privé dans **Storage**.

Un agent actif déclare un incident sur un site actif auquel il est affecté.
La base attribue l'auteur et rattache la session ouverte au même site si elle
existe ; sinon la référence est nulle. Le rapport commence au statut `ouvert`.
L'agent peut lire ses rapports ; un superviseur ou un admin actif peut lire tous
les rapports et modifier leur statut. Aucun client ne peut supprimer un rapport.

Pour joindre une photo, téléverser d'abord dans le bucket privé avec un chemin
`<uuid-du-rapport>/<nom-de-fichier>` et `upsert: false`, puis enregistrer
`report_id` et `storage_path` dans `incident_photos`. Utiliser un nom unique
commençant par une lettre ASCII ou un chiffre, suivi de lettres ASCII, chiffres,
points, tirets ou traits de soulignement, jusqu'à 200 caractères au total.
L'auteur actif peut ajouter et lire ses photos. Les superviseurs et admins
actifs peuvent les lire. Les clients ne peuvent ni remplacer ni supprimer les
objets du bucket. La cascade SQL concerne les lignes de métadonnées ; la
suppression physique éventuelle par un gestionnaire se fait via l'API Storage.

Pour vérifier les politiques, exécuter
[`tests/incident_reports_rls.sql`](tests/incident_reports_rls.sql) séparément,
sur un **projet de test jetable** après la migration. Ce script annule toutes
ses écritures et n'envoie aucun fichier au service Storage.

### Historique personnel des incidents

Après le modèle des incidents, exécuter une seule fois
[`migrations/20261116023000_read_own_incident_reports.sql`](migrations/20261116023000_read_own_incident_reports.sql)
dans **SQL Editor → New query**, rôle `postgres`, en copiant le fichier complet
de `begin;` à `commit;`. Ne pas réexécuter les migrations déjà appliquées.

Cette fonction sert l'historique de `/agent`, par pages de 20 rapports. Elle exige
un agent actif et limite les résultats à `auth.uid()`. Elle conserve le nom d'un
ancien site désactivé sans élargir les droits sur `sites`. Les photos sont
représentées par leurs identifiants, sans chemin Storage ni URL signée. Les 15
contrôles sont dans [`tests/incident_history_rls.sql`](tests/incident_history_rls.sql),
à exécuter uniquement sur une base jetable. Cette documentation ne confirme pas
l'application de la migration au projet hébergé.

### Suivi des incidents par le dispatch

Après les migrations précédentes, ouvrir **SQL Editor → New query**, rôle
`postgres`. Copier intégralement
[`migrations/20261229053000_dispatch_incident_followup.sql`](migrations/20261229053000_dispatch_incident_followup.sql),
de `begin;` à `commit;`, puis cliquer sur **Run** une seule fois. Ne pas réexécuter
les migrations déjà appliquées. Aucun accès administrateur à la base hébergée
n'est nécessaire dans l'application.

Les fonctions `read_staff_incident_reports(...)` et
`read_staff_incident_report(report_id)` exigent un profil actif `supervisor` ou
`admin`, vérifié à chaque appel. La liste contient tous les agents, triés par date
d'incident décroissante, avec un filtre facultatif par statut et une pagination
exclusive de 20 rapports. Les noms, matricules et sites historiques restent
disponibles même après désactivation. Le quart est étiqueté par son identifiant,
son début et sa fin lorsque l'auteur et le site correspondent au rapport ; une
référence incohérente n'expose pas le quart d'un autre agent. Les fonctions ne
renvoient ni coordonnées GPS, ni clé Storage, ni URL signée.

Le détail ajoute la description, les dates d'audit, l'adresse du site et les
identifiants des photos avec leurs auteurs et dates. Les photos restent soumises
aux droits de lecture du bucket privé. Les agents ne peuvent pas appeler ces
fonctions et conservent leur historique personnel sur `/agent`.

Un trigger impose aussi le cycle client `ouvert → en_cours → resolu → ferme`.
Un superviseur ou admin actif peut uniquement avancer d'une étape ; le client ne
peut ni sauter une étape, ni revenir en arrière, ni rouvrir un rapport fermé.
Les protections existantes du contenu et les interdictions de suppression restent
en place. Les 60 contrôles supplémentaires sont dans
[`tests/dispatch_incidents_rls.sql`](tests/dispatch_incidents_rls.sql), pour une base
jetable sans rapports préexistants. Cette documentation ne confirme pas que la
migration a été appliquée au projet hébergé.

### Sites de démonstration pour l'agent 100001

Après les trois migrations, exécuter manuellement
[`seeds/demo_timekeeping.sql`](seeds/demo_timekeeping.sql) dans **SQL Editor → New query**,
avec le rôle `postgres`. Copier le fichier complet, de `begin;` à `commit;`.
Il crée deux sites fictifs bilingues « DEMO SENTRIQ », avec des coordonnées
illustratives à Montréal et un rayon de 150 m, puis affecte le profil actif de rôle
`agent` portant le matricule `100001` aux deux sites. Si ce profil manque ou est
inactif, le script échoue sans créer les sites.

Ce seed facultatif est distinct des migrations et des tests RLS avec rollback.
Il conserve les données de démonstration par `commit;` et n'est jamais exécuté
automatiquement. Une nouvelle exécution réutilise les sites et affectations ;
les UUID réservés ne peuvent pas remplacer un site portant un autre nom.
Le résultat attendu contient deux lignes avec `radius_m = 150`, `site_active = true`
et `assignment_active = true`. Aucun utilisateur Auth, mot de passe, profil ou
pointage n'est créé ou modifié.

## English

### Apply the profiles model

The versioned migration is
[`migrations/20261022034112_create_auth_profiles.sql`](migrations/20261022034112_create_auth_profiles.sql).
The file contains a complete transaction to run once:

1. Open the Supabase project dashboard, then **SQL Editor → New query**.
2. Use the administrative `postgres` role.
3. Copy the entire SQL file, from `begin;` through `commit;`, and run it.
4. Verify `public.profiles`, its enum, and its RLS policies exist.

Running SQL manually in SQL Editor does not automatically record its version in
the CLI migration history. If the CLI is adopted later, synchronize that history
before any `db push`; do not rerun this SQL.

### Numeric badge numbers

After the profiles model, also run
[`migrations/20261022210328_require_numeric_badge_numbers.sql`](migrations/20261022210328_require_numeric_badge_numbers.sql)
in SQL Editor using the `postgres` role. It requires digits `0–9` only.
`badge_number` stays `text` to preserve leading zeros (`000001`). If existing badges
contain other characters, the transaction fails without changing their data; a
SQL comment provides a diagnostic query. Resolve those identities and their matching
Auth emails explicitly before rerunning it. Local fixtures create no hosted accounts.

### Application access

| Identity   | Read         | Update                                                      |
| ---------- | ------------ | ----------------------------------------------------------- |
| Signed out | None         | None                                                        |
| Agent      | Own profile  | Own badge number, first name, and last name                 |
| Supervisor | All profiles | Own badge number, first name, and last name                 |
| Admin      | All profiles | Own personal fields; role and active status of all profiles |

Clients cannot create or delete profiles, change `id` or `created_at`, or write
`updated_at` directly. A trigger updates `updated_at` automatically. Profile
creation and the first administrator assignment require trusted provisioning
(`postgres` or a backend using `service_role`). Never expose the `service_role`
key to the browser.

`current_user_role()` reads only the stored role of the profile associated with
`auth.uid()`, returning `null` if no profile exists. It does not trust editable
Auth account metadata. This migration does not automatically create profiles,
add a sign-in interface, or revoke Auth sessions when `is_active` changes.

Allowed and denied access checks are in
[`tests/profiles_rls.sql`](tests/profiles_rls.sql).

### Timekeeping: sites, assignments, and sessions

The new migration is
[`migrations/20261023153000_create_timekeeping.sql`](migrations/20261023153000_create_timekeeping.sql).
It depends on both earlier migrations: profiles, then numeric badge numbers.
Do not rerun them if they are already applied to the project.

To apply only this new migration to the hosted project:

1. Open **SQL Editor → New query** in the Supabase dashboard.
2. Select the administrative `postgres` role.
3. Copy the entire `20261023153000_create_timekeeping.sql` file, from `begin;`
   through `commit;`, and run it once.
4. Verify the three tables, their constraints, triggers, and RLS policies.

These instructions describe a manual application; they do not confirm that the
migration has been executed on the hosted project. Synchronize CLI migration
history before any future `db push`, as with the profiles migration.

The model contains:

- `sites`: name, optional address, coordinates, radius in meters, and active status.
- `assignments`: a profile-to-site link with active status; this step introduces
  no scheduled working hours.
- `work_sessions`: check-in and checkout with coordinates, distance, and an
  indicator for being within the radius. A unique index prevents more than one
  open session per agent, including across different sites.

Signed-in users can read active sites. An administrator with an active profile
can read every site and create or update sites and assignments through an
application client. The limited exception for agents with an open session is
described in the next migration.

Assignment and session access requires an active profile: agents read only their
own records; supervisors and administrators can read all of them. An active agent
can open a session only for themselves on an active site with an active assignment.
They can only close their own open session, without changing check-in data.
Checkout remains allowed if the site or assignment has since been deactivated,
provided the agent's profile is still active. Supervisors and administrators have
no client write access to sessions.

A closed session is immutable: a trigger rejects changes even through a trusted
API using `service_role`. Application clients and `service_role` have no `DELETE`
privilege on any of these three tables. Trusted provisioning stays server-side;
never expose a privileged key to the browser.

Allowed and denied access checks are in
[`tests/timekeeping_rls.sql`](tests/timekeeping_rls.sql). Run this file only on a
disposable Supabase test project with all three migrations already applied.
It creates fixtures inside a transaction and ends with `rollback;`; do not use
it as a migration or as a seed for the hosted project.

### Read an open session's site

After the three earlier migrations, also apply
[`migrations/20261024020330_allow_open_session_site_read.sql`](migrations/20261024020330_allow_open_session_site_read.sql)
once in **SQL Editor → New query** using the `postgres` role. Copy the entire file
from `begin;` through `commit;`. This is required to calculate checkout distance
when the site has been deactivated during an ongoing session.

An agent with an active profile can then read the coordinates and radius of their
own open session's site, even after site or assignment deactivation. This adds no
access to other inactive sites. The exception ends after checkout, profile
deactivation, or a role change away from `agent`.

`current_user_open_work_site_id()` returns only the site of the open session
associated with `auth.uid()`. Its privileged execution and empty `search_path`
prevent recursive policy evaluation between `sites` and `work_sessions`. It does
not allow new sessions at inactive sites or change write permissions. Existing
administrator access remains unchanged.

The 47 additional checks are in
[`tests/open_session_site_rls.sql`](tests/open_session_site_rls.sql). Run them only
against a disposable test project after all four migrations. Like the other RLS
suites, they end with `rollback;`. Passing in isolated PostgreSQL does not confirm
that this migration has been applied to the hosted project.

### Read-only dispatch board

After the four earlier migrations, run
[`migrations/20261116012705_read_dispatch_timekeeping.sql`](migrations/20261116012705_read_dispatch_timekeeping.sql)
once in **SQL Editor → New query** using the `postgres` role, from `begin;` through
`commit;`. This migration installs `read_dispatch_timekeeping()` for `/dispatch`.

The function requires an active `supervisor` profile. A single read returns open
sessions and completed sessions overlapping the current day in `America/Toronto`.
The limits follow local midnight, including on 23-hour and 25-hour days. The
function returns the site name, even when inactive, the agent's badge number and
name, timestamps, and perimeter flags. It returns no GPS coordinates and changes
no table read or write privileges.

The 20 additional checks are in
[`tests/dispatch_timekeeping_rls.sql`](tests/dispatch_timekeeping_rls.sql). Run
them after all five migrations on a disposable test database with no work sessions,
never on operational data. They remove their fixtures with `rollback;`.

### Incident reports and private photos

After the earlier migrations, open **SQL Editor → New query** as `postgres`.
Copy the entire
[`migrations/20261116020500_create_incident_reports.sql`](migrations/20261116020500_create_incident_reports.sql),
from `begin;` through `commit;`, and click **Run** once. Verify that
`incident-photos` appears as a private bucket in **Storage**.

An active agent files an incident for an active site they are assigned to. The
database sets the author and links their open session at the same site when
one exists; otherwise the reference is null. The report starts as `ouvert`.
Agents read their own reports; active supervisors and admins read all reports
and can update their status. Clients cannot delete reports.

To attach a photo, upload it to the private bucket under
`<report-uuid>/<file-name>` with `upsert: false`, then insert `report_id` and
`storage_path` in `incident_photos`. Use a unique name starting with an ASCII
letter or digit, followed by ASCII letters, digits, dots, hyphens, or underscores,
up to 200 characters total. Active authors can add and read their own photos.
Active supervisors and admins can read them. Client roles cannot replace or
delete objects in this bucket. The SQL cascade covers metadata rows; any physical
cleanup by an administrator uses the Storage API.

To verify the policies, run
[`tests/incident_reports_rls.sql`](tests/incident_reports_rls.sql) separately
on a **disposable test project** after applying the migration. The script rolls
back its writes and does not upload files to the Storage service.

### Own incident history

After the incident model, run
[`migrations/20261116023000_read_own_incident_reports.sql`](migrations/20261116023000_read_own_incident_reports.sql)
once in **SQL Editor → New query** as `postgres`, copying the entire file from
`begin;` through `commit;`. Do not rerun migrations already applied.

This function serves `/agent` history in pages of 20 reports. It requires an active
agent and scopes results to `auth.uid()`. Historical inactive-site names remain
available without widening `sites` access. Photos expose IDs only, without Storage
paths or signed URLs. The 15 checks are in
[`tests/incident_history_rls.sql`](tests/incident_history_rls.sql), for disposable
databases only. This documentation does not confirm hosted migration application.

### Dispatch incident follow-up

After the earlier migrations, open **SQL Editor → New query** as `postgres`.
Copy the entire
[`migrations/20261229053000_dispatch_incident_followup.sql`](migrations/20261229053000_dispatch_incident_followup.sql),
from `begin;` through `commit;`, and click **Run** once. Do not rerun migrations
already applied. The application does not need administrative hosted database
credentials.

`read_staff_incident_reports(...)` and `read_staff_incident_report(report_id)`
require an active `supervisor` or `admin` profile, checked on every call. The list
includes all agents, ordered by incident occurrence time descending, with an
optional status filter and exclusive cursor pagination of 20 reports. Historical
agent names, badge numbers, and site labels remain available after deactivation.
The work session is identified by its ID, start, and end only when its author and
site match the report; inconsistent references never expose another agent's shift.
Neither reader returns GPS coordinates, Storage keys, or signed bearer URLs.

The detail adds the description, audit timestamps, site address, and photo IDs with
their uploader and timestamp. Photos retain the private bucket's read rules.
Agents cannot call these functions and keep their own history on `/agent`.

A trigger also enforces the client lifecycle `ouvert → en_cours → resolu → ferme`.
Active supervisors and admins may advance exactly one step; clients cannot skip
steps, move backwards, or reopen closed reports. Existing content protections and
deletion denials remain in place. The 60 additional checks live in
[`tests/dispatch_incidents_rls.sql`](tests/dispatch_incidents_rls.sql), for disposable
databases without existing reports. This documentation does not confirm hosted
migration application.

### Demo sites for agent 100001

After all three migrations, manually run
[`seeds/demo_timekeeping.sql`](seeds/demo_timekeeping.sql) in **SQL Editor → New query**
using the `postgres` role. Copy the entire file, from `begin;` through `commit;`.
It creates two bilingual fictional "DEMO SENTRIQ" sites with illustrative Montreal
coordinates and a 150 m radius, then assigns the active `agent` profile with badge
number `100001` to both sites. If that profile is missing or inactive, the script
fails without creating the sites.

This optional seed is separate from migrations and rollback-based RLS tests.
It persists demo data with `commit;` and never runs automatically. Rerunning it
reuses the sites and assignments; reserved UUIDs cannot replace a differently named
site. Expect two result rows with `radius_m = 150`, `site_active = true`, and
`assignment_active = true`. It does not create or modify Auth users, passwords,
profiles, or work sessions.
