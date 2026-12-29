import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3101");
assert.ok(
  origin.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname),
  "Run staff incident checks only against the isolated local fixture server",
);

function decodeEntities(value) {
  return value.replace(
    /&(?:#x[\da-f]+|#\d+|amp|quot|apos|lt|gt);/giu,
    (match) => {
      const entity = match.slice(1, -1).toLowerCase();
      if (entity.startsWith("#x"))
        return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
      if (entity.startsWith("#"))
        return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
      return { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" }[entity];
    },
  );
}

function attributes(element) {
  return new Map(
    [...element.matchAll(/([\w:$.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)].map(
      (match) => [match[1].toLowerCase(), decodeEntities(match[2] ?? match[3])],
    ),
  );
}

function visibleText(html) {
  return decodeEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
      .replace(/<[^>]*>/gu, " "),
  )
    .replace(/\s+/gu, " ")
    .trim();
}

async function request(path, { cookies, ...options } = {}) {
  const headers = new Headers(options.headers);
  if (!headers.has("accept")) headers.set("accept", "text/html");
  if (cookies?.size)
    headers.set(
      "cookie",
      [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    );
  const response = await fetch(new URL(path, origin), {
    ...options,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  });
  if (cookies)
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const equals = pair.indexOf("=");
      if (equals < 0) continue;
      const name = pair.slice(0, equals);
      const value = pair.slice(equals + 1);
      if (value && !/(?:^|;)\s*max-age=0(?:;|$)/iu.test(cookie))
        cookies.set(name, value);
      else cookies.delete(name);
    }
  return { response, html: await response.text() };
}

function expectFixture(response) {
  assert.ok(
    response.headers.get("x-sentriq-test-fixture") === "supabase" &&
      response.headers.get("x-sentriq-timekeeping-fixture") === "memory" &&
      response.headers.get("x-sentriq-incidents-fixture") === "memory",
    "Start Next with the local incident fixture before sending any fake credentials",
  );
}

function expectRedirect(page, destination, label) {
  const { response, html } = page;
  let location =
    response.headers.get("location") ??
    response.headers.get("x-action-redirect")?.split(";")[0];
  if (response.status === 200 && !location) {
    const refresh = [...html.matchAll(/<meta\b[^>]*>/giu)]
      .map(([element]) => attributes(element))
      .find((meta) => meta.get("id") === "__next-page-redirect");
    assert.equal(
      refresh?.get("http-equiv")?.toLowerCase(),
      "refresh",
      `${label}: streamed redirect`,
    );
    location = refresh
      .get("content")
      ?.match(/^\s*\d+(?:\.\d+)?\s*;\s*url=(.+)$/iu)?.[1];
  } else if (response.status === 200) {
    // Next's action transport can carry a redirect header with a Flight response.
    assert.ok(
      response.headers.get("x-action-redirect") &&
        response.headers.get("content-type")?.includes("text/x-component"),
      `${label}: Server Action redirect transport`,
    );
  } else
    assert.ok(
      [303, 307].includes(response.status),
      `${label}: redirect status`,
    );
  assert.ok(
    location &&
      new URL(location, origin).href === new URL(destination, origin).href,
    `${label}: expected destination ${destination}`,
  );
}

async function login(badge, destination) {
  const cookies = new Map();
  const page = await request("/login", { cookies });
  expectFixture(page.response);
  assert.equal(page.response.status, 200, "Fixture login form renders");
  const form = [...page.html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/giu)].find(
    (match) => /name="badgeNumber"/u.test(match[0]),
  );
  assert.ok(form, "The actual login form must be rendered");
  const body = new FormData();
  for (const [element] of form[0].matchAll(/<input\b[^>]*>/giu)) {
    const field = attributes(element);
    if (
      field.get("type") === "hidden" &&
      field.get("name")?.startsWith("$ACTION_")
    )
      body.append(field.get("name"), field.get("value") ?? "");
  }
  assert.ok(
    [...body.keys()].some((key) => /^\$ACTION_(?:REF|ID)_/u.test(key)),
    "Use the real login action binding",
  );
  body.set("badgeNumber", badge);
  body.set("password", "fixture-password");
  const posted = await request("/login", {
    method: "POST",
    headers: { origin: origin.origin },
    body,
    cookies,
  });
  expectRedirect(posted, destination, "Fixture login");
  assert.ok(cookies.size, "Fixture login stores a session cookie");
  return cookies;
}

async function control(input) {
  const page = await request("/__sentriq_fixture__/incidents", {
    method: input ? "POST" : "GET",
    headers: {
      origin: origin.origin,
      "content-type": "application/json",
      "x-sentriq-test-fixture": "supabase",
    },
    body: input ? JSON.stringify(input) : undefined,
  });
  expectFixture(page.response);
  assert.equal(
    page.response.status,
    200,
    "Incident fixture control remains local",
  );
  return JSON.parse(page.html);
}

async function timekeepingSnapshot() {
  const page = await request("/__sentriq_fixture__/timekeeping", {
    headers: { origin: origin.origin, "x-sentriq-test-fixture": "supabase" },
  });
  expectFixture(page.response);
  assert.equal(page.response.status, 200, "Timekeeping snapshot is available");
  return JSON.parse(page.html);
}

async function profileState(badge, state) {
  const page = await request("/__sentriq_fixture__/profile", {
    method: "POST",
    headers: {
      origin: origin.origin,
      "content-type": "application/json",
      "x-sentriq-test-fixture": "supabase",
    },
    body: JSON.stringify({ badge, state }),
  });
  assert.equal(
    page.response.status,
    204,
    "Fixture profile override stays local",
  );
}

function links(html) {
  return [...html.matchAll(/<a\b[^>]*>/giu)]
    .map(([element]) => attributes(element).get("href"))
    .filter(Boolean);
}

function reportLinks(html, base = "/dispatch") {
  const prefix =
    base === "/dispatch" ? "/dispatch/incidents/" : "/admin/incidents/";
  return [
    ...new Set(
      links(html)
        .filter((href) => new URL(href, origin).pathname.startsWith(prefix))
        .map((href) => new URL(href, origin).pathname.slice(prefix.length)),
    ),
  ];
}

function sortedRows(snapshot, status = null) {
  return snapshot.reports
    .filter((row) => status == null || row.status === status)
    .sort(
      (a, b) =>
        b.occurred_at.localeCompare(a.occurred_at) || b.id.localeCompare(a.id),
    );
}

const require = createRequire(import.meta.url);
const {
  encodeReply,
} = require("next/dist/compiled/react-server-dom-webpack/client.node");
// Read only the required exported action ID; never print manifest data or its encryption key.
const manifest = JSON.parse(
  readFileSync(
    new URL(
      "../../apps/web/.next/server/server-reference-manifest.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const statusActionId = Object.entries(manifest.node ?? {}).find(
  ([, value]) => value.exportedName === "advanceIncidentStatus",
)?.[0];
assert.ok(
  statusActionId,
  "Build the final staff incident action before running these checks",
);

function actionValue(text) {
  const chunks = new Map();
  for (const line of text.split("\n")) {
    const match = line.match(/^([\da-f]+):(\{.*\})$/iu);
    if (match)
      try {
        chunks.set(match[1], JSON.parse(match[2]));
      } catch {
        /* Other Flight records are not action values. */
      }
  }
  const root = chunks.get("0");
  const reference =
    typeof root?.a === "string" ? root.a.match(/^\$@([\da-f]+)$/iu)?.[1] : null;
  const result = reference ? chunks.get(reference) : root?.a;
  assert.ok(
    result && typeof result.success === "boolean",
    "The actual action returns its public contract",
  );
  return result;
}

async function postStatus(input, cookies, path) {
  const body = await encodeReply([input]);
  const headers = {
    origin: origin.origin,
    accept: "text/x-component",
    "Next-Action": statusActionId,
  };
  if (typeof body === "string")
    headers["content-type"] = "text/plain;charset=UTF-8";
  const page = await request(path, { method: "POST", headers, body, cookies });
  expectFixture(page.response);
  return page;
}

async function status(input, cookies, path) {
  const page = await postStatus(input, cookies, path);
  assert.equal(page.response.status, 200, "Staff status action response");
  return actionValue(page.html);
}

function expectFailure(result, code) {
  assert.equal(result.success, false, "Expected a rejected status change");
  assert.equal(result.code, code, "The public action error remains stable");
  assert.ok(
    typeof result.message?.fr === "string" &&
      typeof result.message?.en === "string" &&
      result.message.fr !== result.message.en,
    "Status errors are bilingual",
  );
}

async function privatePhoto(id, cookies) {
  return fetch(new URL(`/incidents/photos/${id}`, origin), {
    headers: cookies
      ? {
          cookie: [...cookies]
            .map(([name, value]) => `${name}=${value}`)
            .join("; "),
        }
      : {},
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  });
}

let originalMode;
try {
  const initial = await control();
  originalMode = initial.mode;
  const seeded = await control({ mode: "staff_demo", reset: true });
  const demo = seeded.reports.filter((row) =>
    row.title.startsWith("DEMO incident "),
  );
  assert.equal(
    demo.length,
    24,
    "The controlled fixture provides multiple pages of incidents",
  );
  const primary = demo.find((row) => row.title.startsWith("DEMO incident 01"));
  const secondary = demo.find((row) =>
    row.title.startsWith("DEMO incident 02"),
  );
  const photo = seeded.photos.find((row) => row.report_id === primary.id);
  assert.ok(
    primary && secondary && photo,
    "Staff fixture provides reports and one private image",
  );
  const beforeTimekeeping = await timekeepingSnapshot();
  const supervisor = await login("000002", "/dispatch");
  const admin = await login("000003", "/admin");
  const agent = await login("000001", "/agent");
  const list = await request("/dispatch", { cookies: supervisor });
  assert.equal(list.response.status, 200, "Supervisor dashboard renders");
  const listText = visibleText(list.html);
  assert.ok(
    listText.includes("Demo Aube") &&
      listText.includes("Demo Nuit") &&
      listText.includes("000021") &&
      listText.includes("000022"),
    "The list labels agents by name and numeric badge",
  );
  assert.ok(
    listText.includes("Archived fictional site"),
    "Archived-site labels remain available",
  );
  assert.deepEqual(
    reportLinks(list.html),
    sortedRows(seeded)
      .slice(0, 20)
      .map((row) => row.id),
    "The first incident page is newest first",
  );
  assert.ok(
    listText.includes("Intrusion") &&
      listText.includes("Suspicion") &&
      /Critical|Critique/iu.test(listText),
    "Category and severity remain visible on summary rows",
  );
  assert.ok(
    /quart|shift/iu.test(listText),
    "The timeline labels report work sessions",
  );

  const filtered = await request("/dispatch?status=ferme", {
    cookies: supervisor,
  });
  assert.deepEqual(
    reportLinks(filtered.html),
    sortedRows(seeded, "ferme").map((row) => row.id),
    "Status filtering returns only matching reports",
  );
  const selected = [...filtered.html.matchAll(/<option\b[^>]*>/giu)]
    .map(([option]) => ({ option, fields: attributes(option) }))
    .find(({ fields }) => fields.get("value") === "ferme");
  assert.ok(
    selected && /\bselected(?:=|\s|>)/iu.test(selected.option),
    "The filter retains the selected status",
  );
  const open = await request("/dispatch?status=ouvert", {
    cookies: supervisor,
  });
  const nextLink = links(open.html).find((href) =>
    new URL(href, origin).searchParams.has("beforeOccurredAt"),
  );
  assert.ok(nextLink, "More than twenty open reports expose a next-page link");
  assert.equal(
    new URL(nextLink, origin).searchParams.get("status"),
    "ouvert",
    "Pagination preserves the status filter",
  );
  const nextPage = await request(nextLink, { cookies: supervisor });
  assert.deepEqual(
    reportLinks(nextPage.html),
    sortedRows(seeded, "ouvert")
      .slice(20, 40)
      .map((row) => row.id),
    "Pagination loads the next reports without overlap",
  );
  console.log(
    "Staff timeline: agents, archived site, shift labels, newest-first ordering, status filter and cursor pagination passed",
  );

  const detailPath = `/dispatch/incidents/${primary.id}`;
  const detail = await request(detailPath, { cookies: supervisor });
  assert.equal(detail.response.status, 200, "Supervisor report detail renders");
  const detailText = visibleText(detail.html);
  assert.ok(
    detailText.includes(primary.title) &&
      detailText.includes(primary.description) &&
      detailText.includes(primary.id),
    "The detail displays complete incident text and identity",
  );
  assert.ok(
    detailText.includes("Fictional Montreal demonstration area") &&
      detailText.includes("000021"),
    "The detail displays site address and agent badge",
  );
  assert.ok(
    detail.html.includes(`/incidents/photos/${photo.id}`),
    "The detail uses a private same-origin photo adapter",
  );
  assert.ok(
    !detail.html.includes(photo.storage_path) &&
      !detail.html.includes("/storage/v1/"),
    "Storage paths and bearer URLs stay server-side",
  );
  const picture = await privatePhoto(photo.id, supervisor);
  assert.equal(
    picture.status,
    200,
    "Supervisor reads a private incident photo",
  );
  assert.equal(picture.headers.get("content-type"), "image/png");
  assert.equal(picture.headers.get("x-content-type-options"), "nosniff");
  assert.ok(
    picture.headers.get("cache-control")?.includes("no-store"),
    "Private images cannot be cached",
  );
  assert.ok(
    (await picture.arrayBuffer()).byteLength > 0,
    "The image contains binary bytes",
  );
  assert.equal(
    (await privatePhoto(photo.id, admin)).status,
    200,
    "Admins read the same protected photo",
  );
  for (const [cookies, destination] of [
    [undefined, "/login"],
    [agent, "/agent"],
  ]) {
    const response = await privatePhoto(photo.id, cookies);
    expectRedirect(
      { response, html: "" },
      destination,
      "Unauthorized staff photo",
    );
  }
  for (const path of [
    "/dispatch",
    detailPath,
    "/admin/incidents",
    `/admin/incidents/${primary.id}`,
  ])
    expectRedirect(
      await request(path, { cookies: agent }),
      "/agent",
      "Agent staff view guard",
    );
  expectRedirect(
    await request("/dispatch", { cookies: admin }),
    "/admin",
    "Admin retains its own role home",
  );
  const adminList = await request("/admin/incidents", { cookies: admin });
  assert.equal(adminList.response.status, 200, "Admin incident list renders");
  assert.deepEqual(
    reportLinks(adminList.html, "/admin/incidents"),
    sortedRows(seeded)
      .slice(0, 20)
      .map((row) => row.id),
    "Admin reads the same incident timeline",
  );
  console.log(
    "Staff details and private photos passed; agent and anonymous access denied, admin uses its guarded incident workspace",
  );

  expectFailure(
    await status(
      { reportId: primary.id, expectedStatus: "ouvert", nextStatus: "ferme" },
      supervisor,
      detailPath,
    ),
    "invalid_input",
  );
  assert.equal(
    (await control()).calls.statusUpdates,
    seeded.calls.statusUpdates,
    "Forged next-status fields are rejected before writing",
  );
  const advanced = await status(
    { reportId: primary.id, expectedStatus: "ouvert" },
    supervisor,
    detailPath,
  );
  assert.ok(
    advanced.success && advanced.status === "en_cours",
    "Supervisor advances exactly one status",
  );
  expectFailure(
    await status(
      { reportId: primary.id, expectedStatus: "ouvert" },
      supervisor,
      detailPath,
    ),
    "conflict",
  );
  expectFailure(
    await status(
      { reportId: primary.id, expectedStatus: "resolu" },
      supervisor,
      detailPath,
    ),
    "conflict",
  );
  for (const [expectedStatus, target] of [
    ["en_cours", "resolu"],
    ["resolu", "ferme"],
  ]) {
    const result = await status(
      { reportId: primary.id, expectedStatus },
      supervisor,
      detailPath,
    );
    assert.ok(
      result.success && result.status === target,
      "Each valid next step succeeds",
    );
  }
  expectFailure(
    await status(
      { reportId: primary.id, expectedStatus: "ferme" },
      supervisor,
      detailPath,
    ),
    "invalid_input",
  );
  const adminAdvanced = await status(
    { reportId: secondary.id, expectedStatus: "ouvert" },
    admin,
    `/admin/incidents/${secondary.id}`,
  );
  assert.ok(
    adminAdvanced.success && adminAdvanced.status === "en_cours",
    "Admin can advance another agent's report",
  );
  const afterStatuses = await control();
  const saved = afterStatuses.reports.find((row) => row.id === primary.id);
  const {
    status: initialStatus,
    updated_at: initialUpdated,
    ...originalFields
  } = primary;
  const {
    status: finalStatus,
    updated_at: finalUpdated,
    ...savedFields
  } = saved;
  assert.deepEqual(
    savedFields,
    originalFields,
    "Status changes never alter incident content, author, site or work-session identity",
  );
  assert.equal(finalStatus, "ferme");
  assert.ok(
    typeof initialStatus === "string" &&
      typeof initialUpdated === "string" &&
      typeof finalUpdated === "string",
  );
  assert.equal(
    afterStatuses.calls.statusUpdates,
    seeded.calls.statusUpdates + 4,
    "Only four valid changes were persisted",
  );
  expectRedirect(
    await postStatus(
      { reportId: secondary.id, expectedStatus: "en_cours" },
      agent,
      detailPath,
    ),
    "/agent",
    "Agent action guard",
  );
  await profileState("000002", "inactive");
  try {
    expectRedirect(
      await postStatus(
        { reportId: secondary.id, expectedStatus: "en_cours" },
        supervisor,
        detailPath,
      ),
      "/login",
      "Fresh inactive-profile action guard",
    );
  } finally {
    await profileState("000002", "active");
  }
  assert.equal(
    (await control()).calls.statusUpdates,
    seeded.calls.statusUpdates + 4,
    "Denied identities never change status",
  );
  console.log(
    "Status progression: supervisor/admin allowed, stale and forged changes rejected, closed status immutable, fresh inactive/agent guards passed",
  );

  const missing = await request(
    "/dispatch/incidents/70000000-0000-4000-8000-999999999999",
    { cookies: supervisor },
  );
  const missingText = visibleText(missing.html);
  assert.ok(
    /introuvable|inexistant/iu.test(missingText) &&
      /not (?:be )?found|unavailable/iu.test(missingText),
    "Unknown reports display a safe bilingual state",
  );
  await control({ mode: "staff_empty" });
  const empty = await request("/dispatch?status=resolu", {
    cookies: supervisor,
  });
  const emptyText = visibleText(empty.html);
  assert.equal(
    reportLinks(empty.html).length,
    0,
    "An empty filtered list shows no stale report",
  );
  assert.ok(
    /aucun.*incident/iu.test(emptyText) && /no.*incident/iu.test(emptyText),
    "The empty state is bilingual",
  );
  await control({ mode: "load_error" });
  for (const path of ["/dispatch", detailPath]) {
    const failed = await request(path, { cookies: supervisor });
    const text = visibleText(failed.html);
    assert.ok(
      /role="alert"/iu.test(failed.html) &&
        /impossible|indisponible/iu.test(text) &&
        /unable|unavailable/iu.test(text),
      "Read failures are accessible, safe and bilingual",
    );
    assert.ok(
      !text.includes("XX000"),
      "Raw database errors never reach the interface",
    );
  }
  const final = await control();
  assert.equal(
    final.calls.reports,
    seeded.calls.reports,
    "Follow-up never creates reports",
  );
  assert.equal(
    final.calls.photos,
    seeded.calls.photos,
    "Follow-up never changes photo metadata",
  );
  assert.equal(
    final.calls.uploads,
    seeded.calls.uploads,
    "Follow-up never uploads or replaces photos",
  );
  const afterTimekeeping = await timekeepingSnapshot();
  assert.equal(
    afterTimekeeping.calls.inserts,
    beforeTimekeeping.calls.inserts,
    "Incident follow-up never checks an agent in",
  );
  assert.equal(
    afterTimekeeping.calls.closes,
    beforeTimekeeping.calls.closes,
    "Incident follow-up never closes an agent's shift",
  );
  assert.equal(
    afterTimekeeping.geo.requests.length,
    beforeTimekeeping.geo.requests.length,
    "Incident follow-up never requests real or mocked GPS",
  );
  console.log(
    "Missing, empty and failed reads are handled safely; no report/photo/timekeeping mutations beyond authorized status changes",
  );
  console.log(
    "Staff incident HTTP checks passed; no hosted project was accessed",
  );
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : "Staff incident verification failed",
  );
  process.exitCode = 1;
} finally {
  if (originalMode !== undefined)
    try {
      await control({ mode: originalMode });
    } catch {
      console.error("Could not restore the previous incident fixture mode");
      process.exitCode = 1;
    }
}
