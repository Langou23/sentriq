import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3101");
assert.ok(
  origin.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname),
  "Run this check only against the isolated local fixture server",
);

function decodeEntities(value) {
  return value.replace(
    /&(?:#x[\da-f]+|#\d+|amp|quot|apos|lt|gt);/giu,
    (match) => {
      const entity = match.slice(1, -1).toLowerCase();
      if (entity.startsWith("#x")) {
        return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
      }
      if (entity.startsWith("#")) {
        return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
      }
      return { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" }[entity];
    },
  );
}

function attributes(element) {
  const pattern = /([\w:$.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
  return new Map(
    [...element.matchAll(pattern)].map((match) => [
      match[1].toLowerCase(),
      decodeEntities(match[2] ?? match[3]),
    ]),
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
  if (cookies?.size) {
    headers.set(
      "cookie",
      [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    );
  }
  const response = await fetch(new URL(path, origin), {
    ...options,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
  });
  if (cookies) {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const equals = pair.indexOf("=");
      if (equals < 0) continue;
      const name = pair.slice(0, equals);
      const value = pair.slice(equals + 1);
      if (value && !/(?:^|;)\s*max-age=0(?:;|$)/iu.test(cookie)) {
        cookies.set(name, value);
      } else {
        cookies.delete(name);
      }
    }
  }
  return { response, html: await response.text() };
}

function expectFixture(response) {
  assert.ok(
    response.headers.get("x-sentriq-test-fixture") === "supabase" &&
      response.headers.get("x-sentriq-timekeeping-fixture") === "memory" &&
      response.headers.get("x-sentriq-incidents-fixture") === "memory",
    "Start Next with the local incidents fixture preloader before running this check",
  );
}

async function login(badge, destination) {
  const cookies = new Map();
  const loginPage = await request("/login", { cookies });
  expectFixture(loginPage.response);
  assert.equal(
    loginPage.response.status,
    200,
    "The login page must be accessible",
  );
  const form = [
    ...loginPage.html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/giu),
  ].find((match) => /name="badgeNumber"/u.test(match[0]));
  assert.ok(form, "Expected the real credential form");
  const body = new FormData();
  for (const [element] of form[0].matchAll(/<input\b[^>]*>/giu)) {
    const input = attributes(element);
    if (
      input.get("type") === "hidden" &&
      input.get("name")?.startsWith("$ACTION_")
    ) {
      body.append(input.get("name"), input.get("value") ?? "");
    }
  }
  assert.ok(
    [...body.keys()].some((name) => /^\$ACTION_(?:REF|ID)_/u.test(name)),
    "Expected actual Server Action fields in the rendered form",
  );
  body.set("badgeNumber", badge);
  body.set("password", "fixture-password");
  const posted = await request("/login", {
    method: "POST",
    headers: { origin: origin.origin },
    body,
    cookies,
  });
  assert.equal(posted.response.status, 303, "Fixture login must redirect");
  expectRedirect(posted, destination, "Fixture login");
  assert.ok(cookies.size, "A successful login must store a browser session");
  return cookies;
}

function expectRedirect(page, destination, label) {
  const { response, html } = page;
  let location = response.headers.get("location");
  if (response.status === 200) {
    // Async guards can redirect after Next starts streaming the page shell.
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
  } else {
    assert.ok(
      [303, 307].includes(response.status),
      `${label}: redirect status`,
    );
  }
  assert.ok(
    location &&
      new URL(location, origin).href === new URL(destination, origin).href,
    `${label}: expected destination ${destination}`,
  );
}

async function control(input) {
  const { response, html } = await request("/__sentriq_fixture__/incidents", {
    method: input ? "POST" : "GET",
    headers: {
      origin: origin.origin,
      "content-type": "application/json",
      "x-sentriq-test-fixture": "supabase",
    },
    body: input ? JSON.stringify(input) : undefined,
  });
  expectFixture(response);
  assert.equal(
    response.status,
    200,
    "The test fixture must accept its local control request",
  );
  return JSON.parse(html);
}

const require = createRequire(import.meta.url);
const {
  encodeReply,
} = require("next/dist/compiled/react-server-dom-webpack/client.node");
// Read only export IDs into memory; never print the manifest or its encryption key.
const manifestPath = new URL(
  "../../apps/web/.next/server/server-reference-manifest.json",
  import.meta.url,
);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const actionNames = [
  "createIncidentReport",
  "attachIncidentPhotos",
  "loadMoreIncidentReports",
];
const actionIds = Object.fromEntries(
  actionNames.map((name) => {
    const entry = Object.entries(manifest.node ?? {}).find(
      ([, value]) => value.exportedName === name,
    );
    assert.ok(entry, `Build the final application before checking ${name}`);
    return [name, entry[0]];
  }),
);

function actionValue(text) {
  const chunks = new Map();
  for (const line of text.split("\n")) {
    const match = line.match(/^([\da-f]+):(\{.*\})$/iu);
    if (!match) continue;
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
    "The real Server Action must return its public result contract",
  );
  return result;
}

async function action(name, args, cookies) {
  const body = await encodeReply(args);
  const headers = {
    origin: origin.origin,
    accept: "text/x-component",
    "Next-Action": actionIds[name],
  };
  if (typeof body === "string")
    headers["content-type"] = "text/plain;charset=UTF-8";
  const page = await request("/agent", {
    method: "POST",
    headers,
    body,
    cookies,
  });
  expectFixture(page.response);
  assert.equal(page.response.status, 200, `${name}: action response`);
  assert.ok(
    page.response.headers.get("content-type")?.includes("text/x-component"),
    "Use Next's actual Server Action transport",
  );
  return actionValue(page.html);
}

const imageBytes = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=",
  "base64",
);
function image() {
  return new Blob([imageBytes], { type: "image/png" });
}
function reportForm(assignmentId, title, photos = []) {
  const data = new FormData();
  for (const [field, value] of Object.entries({
    assignmentId,
    title,
    category: "intrusion",
    severity: "mineur",
    description: "Generated incident fixture description.",
  }))
    data.set(field, value);
  for (const photo of photos) data.append("photos", photo, "fixture.png");
  return data;
}

function expectFailure(result, code) {
  assert.equal(
    result.success,
    false,
    "Expected a rejected incident submission",
  );
  assert.equal(result.code, code, "Expected the public validation error");
  assert.ok(
    typeof result.message?.fr === "string" &&
      typeof result.message?.en === "string" &&
      result.message.fr !== result.message.en,
    "Errors must be bilingual",
  );
}

async function timekeepingState() {
  const { response, html } = await request("/__sentriq_fixture__/timekeeping", {
    headers: { origin: origin.origin, "x-sentriq-test-fixture": "supabase" },
  });
  assert.equal(response.status, 200, "Timekeeping fixture snapshot");
  return JSON.parse(html);
}

async function photoRequest(id, cookies) {
  return fetch(new URL(`/agent/incidents/photos/${id}`, origin), {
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
  await control({ mode: "normal" });
  const cookies = await login("000001", "/agent");
  const workspace = await request("/agent", { cookies });
  assert.equal(
    workspace.response.status,
    200,
    "Agent incident workspace renders",
  );
  const initialText = visibleText(workspace.html);
  assert.ok(
    initialText.includes("Signaler un incident") &&
      initialText.includes("Report an incident"),
    "The incident entry button is bilingual",
  );
  assert.ok(
    initialText.includes("Mes signalements") &&
      initialText.includes("My incident reports"),
    "The own-report list is bilingual",
  );
  const timekeeping = await timekeepingState();
  const agent = timekeeping.identities.find(
    (entry) => entry.badge === "000001",
  );
  const assignment = timekeeping.assignments.find(
    (entry) => entry.agent_id === agent?.id && entry.is_active,
  );
  assert.ok(assignment, "The normal fixture must provide an active assignment");
  const baseline = await control();

  const invalid = reportForm(assignment.id, "");
  expectFailure(
    await action("createIncidentReport", [invalid], cookies),
    "required_fields",
  );
  const forged = reportForm(assignment.id, "Fixture rejected identity");
  forged.set("agent_id", agent.id);
  expectFailure(
    await action("createIncidentReport", [forged], cookies),
    "invalid_input",
  );
  const invalidImage = new Blob(["This is not an image"], {
    type: "image/png",
  });
  expectFailure(
    await action(
      "createIncidentReport",
      [reportForm(assignment.id, "Fixture rejected image", [invalidImage])],
      cookies,
    ),
    "photo_format",
  );
  expectFailure(
    await action(
      "createIncidentReport",
      [
        reportForm(assignment.id, "Fixture rejected photo count", [
          image(),
          image(),
          image(),
          image(),
        ]),
      ],
      cookies,
    ),
    "too_many_photos",
  );
  const tooLarge = new Blob([imageBytes, new Uint8Array(1024 * 1024)], {
    type: "image/png",
  });
  expectFailure(
    await action(
      "createIncidentReport",
      [reportForm(assignment.id, "Fixture rejected photo size", [tooLarge])],
      cookies,
    ),
    "photo_too_large",
  );
  assert.equal(
    (await control()).calls.reports,
    baseline.calls.reports,
    "Validation failures never insert a report",
  );
  console.log(
    "Multipart validation: required fields, forged identity, invalid image, count and size rejected bilingually before writing",
  );

  const suffix = Date.now().toString(36);
  const title = `Fixture incident ${suffix}`;
  const created = await action(
    "createIncidentReport",
    [reportForm(assignment.id, title, [image()])],
    cookies,
  );
  assert.equal(created.success, true, "Report submission succeeds");
  assert.equal(created.uploadedCount, 1, "One photo attached");
  assert.deepEqual(created.failedPhotoIndexes, [], "No failed photos");
  let state = await control();
  const report = state.reports.find((entry) => entry.id === created.reportId);
  const photo = state.photos.find(
    (entry) => entry.report_id === created.reportId,
  );
  assert.ok(
    report?.agent_id === agent.id && report?.site_id === assignment.site_id,
    "The server owns identity and site resolution",
  );
  assert.ok(photo, "A private photo metadata row was inserted");
  const saved = await request("/agent", { cookies });
  assert.ok(
    visibleText(saved.html).includes(title),
    "The saved report remains in the own-report list",
  );
  assert.ok(
    saved.html.includes(`/agent/incidents/photos/${photo.id}`),
    "The browser receives only the same-origin photo route",
  );
  assert.ok(
    !saved.html.includes("/storage/v1/"),
    "No Storage credential or object URL reaches the browser",
  );
  const downloaded = await photoRequest(photo.id, cookies);
  assert.equal(downloaded.status, 200, "The author can view the private image");
  assert.equal(
    downloaded.headers.get("content-type"),
    "image/png",
    "The image MIME type is preserved",
  );
  assert.equal(
    downloaded.headers.get("x-content-type-options"),
    "nosniff",
    "Private photo responses cannot MIME-sniff",
  );
  assert.ok(
    downloaded.headers.get("cache-control")?.includes("no-store"),
    "Private photo responses cannot be cached",
  );
  assert.deepEqual(
    Buffer.from(await downloaded.arrayBuffer()),
    imageBytes,
    "Private photo bytes round-trip correctly",
  );
  console.log(
    "Report saved once with a private photo; own list reload and same-origin authenticated binary download passed",
  );

  await control({ mode: "upload_failure" });
  const partialTitle = `Fixture retained incident ${suffix}`;
  const partial = await action(
    "createIncidentReport",
    [reportForm(assignment.id, partialTitle, [image()])],
    cookies,
  );
  assert.equal(
    partial.success,
    true,
    "Photo failure must retain the successfully saved report",
  );
  assert.equal(partial.uploadedCount, 0);
  assert.deepEqual(partial.failedPhotoIndexes, [0]);
  state = await control();
  assert.ok(
    state.reports.some((entry) => entry.id === partial.reportId),
    "A report survives a Storage failure",
  );
  const reportCount = state.calls.reports;
  await control({ mode: "normal" });
  const retryData = new FormData();
  retryData.append("photos", image(), "fixture.png");
  const retried = await action(
    "attachIncidentPhotos",
    [partial.reportId, retryData],
    cookies,
  );
  assert.equal(retried.success, true);
  assert.equal(retried.uploadedCount, 1);
  assert.deepEqual(retried.failedPhotoIndexes, []);
  assert.equal(
    (await control()).calls.reports,
    reportCount,
    "Photo retry must never create a duplicate report",
  );
  console.log(
    "Upload failure retains the report; retry attaches only the missing photo without duplicating the report",
  );

  const anonymous = await photoRequest(photo.id);
  assert.equal(anonymous.status, 307, "Anonymous photo access must be denied");
  assert.equal(
    new URL(anonymous.headers.get("location"), origin).pathname,
    "/login",
  );
  for (const [badge, destination] of [
    ["000002", "/dispatch"],
    ["000003", "/admin"],
  ]) {
    const staff = await login(badge, destination);
    const denied = await photoRequest(photo.id, staff);
    assert.ok(
      [303, 307].includes(denied.status),
      "The agent-only photo adapter rejects other roles",
    );
    assert.equal(
      new URL(denied.headers.get("location"), origin).pathname,
      destination,
    );
  }
  console.log(
    "Private photo route denies anonymous, supervisor and admin access at its role guard",
  );

  await control({ mode: "none" });
  expectFailure(
    await action(
      "createIncidentReport",
      [reportForm(assignment.id, "Fixture inactive assignment")],
      cookies,
    ),
    "not_assigned",
  );
  const retained = await request("/agent", { cookies });
  assert.ok(
    visibleText(retained.html).includes(title),
    "Removing active assignments must not remove owned reports",
  );
  await control({ mode: "load_error" });
  const failed = await request("/agent", { cookies });
  const failureText = visibleText(failed.html);
  assert.ok(
    failureText.includes("Impossible de charger vos incidents.") &&
      failureText.includes("Unable to load your incidents."),
    "Load failures are bilingual",
  );
  assert.ok(
    /role="alert"/iu.test(failed.html),
    "A failed load is announced as an alert",
  );
  const final = await control();
  assert.equal(
    final.calls.reports,
    baseline.calls.reports + 2,
    "Exactly two valid reports were created",
  );
  assert.equal(
    final.calls.photos,
    baseline.calls.photos + 2,
    "Exactly two photos were linked",
  );
  const finalTimekeeping = await timekeepingState();
  assert.equal(
    finalTimekeeping.geo.requests.length,
    timekeeping.geo.requests.length,
    "Incident reporting never requests GPS",
  );
  console.log(
    "Inactive assignments rejected, existing reports retained, load error shown safely; no real GPS or hosted writes",
  );
  console.log("Incident HTTP checks passed");
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : "Incident HTTP verification failed",
  );
  process.exitCode = 1;
} finally {
  if (originalMode !== undefined) {
    try {
      await control({ mode: originalMode });
    } catch {
      console.error("Could not restore the prior incident fixture mode");
      process.exitCode = 1;
    }
  }
}
