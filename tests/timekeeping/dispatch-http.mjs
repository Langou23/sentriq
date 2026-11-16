import assert from "node:assert/strict";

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
  headers.set("accept", "text/html");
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
      response.headers.get("x-sentriq-timekeeping-fixture") === "memory",
    "Start Next with the local timekeeping fixture preloader before running this check",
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
  const { response, html } = await request("/__sentriq_fixture__/timekeeping", {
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

const dispatchCount = (snapshot) =>
  snapshot.calls.requests["POST rpc/read_dispatch_timekeeping"] ?? 0;

function expectText(text, expected, label) {
  assert.ok(text.includes(expected), `${label}: expected ${expected}`);
}

function expectSectionCards(html, kind, expected) {
  const section = [
    ...html.matchAll(/<section\b[^>]*>[\s\S]*?<\/section>/giu),
  ].find(([element]) =>
    element.includes(`aria-labelledby="dispatch-${kind}-title"`),
  );
  assert.ok(section, `Dispatch must have a labeled ${kind} section`);
  const cards = [...section[0].matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/giu)].map(
    (match) => visibleText(match[1]),
  );
  assert.deepEqual(
    cards,
    expected,
    `${kind}: active/history membership and newest-first order`,
  );
}

async function readDashboard(cookies) {
  const page = await request("/dispatch", { cookies });
  expectFixture(page.response);
  assert.equal(
    page.response.status,
    200,
    "The active supervisor can open dispatch",
  );
  assert.ok(
    !page.response.headers.has("location"),
    "Dispatch must not redirect its supervisor",
  );
  assert.ok(
    !page.html.includes("__next-page-redirect"),
    "Dispatch must render its supervisor view",
  );
  return { ...page, text: visibleText(page.html) };
}

let originalDispatch;
try {
  const initial = await control();
  originalDispatch = initial.dispatch;
  await control({ dispatch: "mixed" });
  const countBeforeAccessChecks = dispatchCount(initial);
  expectRedirect(await request("/dispatch"), "/login", "Anonymous dispatch");
  const agent = await login("000001", "/agent");
  expectRedirect(
    await request("/dispatch", { cookies: agent }),
    "/agent",
    "Agent dispatch",
  );
  const admin = await login("000003", "/admin");
  expectRedirect(
    await request("/dispatch", { cookies: admin }),
    "/admin",
    "Admin dispatch",
  );
  assert.equal(
    dispatchCount(await control()),
    countBeforeAccessChecks,
    "No dispatch data is read before the role guard",
  );
  console.log("Anonymous, agent and admin denied; no dispatch RPC invoked");

  const supervisor = await login("000002", "/dispatch");
  const mixed = await readDashboard(supervisor);
  for (const label of [
    "Postes en cours",
    "Open shifts",
    "Historique du jour",
    "Today’s history",
    "Demo Arrival",
    "Demo Completed",
    "Demo Overnight",
    "Demo Boundary",
    "Demo archived site",
    "Dans le périmètre",
    "Inside perimeter",
    "Hors périmètre",
    "Outside perimeter",
    "Périmètre inconnu",
    "Perimeter unknown",
  ])
    expectText(mixed.text, label, "Mixed supervisor view");
  expectSectionCards(mixed.html, "open", ["Demo Arrival", "Demo Overnight"]);
  expectSectionCards(mixed.html, "today", [
    "Demo Arrival",
    "Demo Completed",
    "Demo Boundary",
    "Demo Overnight",
  ]);
  expectText(
    mixed.text,
    "1 h 30 min",
    "Actual elapsed duration across the DST transition",
  );
  assert.ok(
    !/check_(?:in|out)_(?:lat|lng)|agent_id/iu.test(mixed.html),
    "Dispatch does not expose raw timekeeping columns",
  );
  assert.ok(
    !mixed.text.includes("Demo Historical"),
    "Closed rows before the current day are excluded",
  );
  assert.ok(
    dispatchCount(await control()) > countBeforeAccessChecks,
    "The dashboard called the isolated read RPC",
  );
  console.log(
    "Mixed dashboard: open shift from previous day, today's completed shift, exact day boundary, archived site and bilingual perimeter labels",
  );

  await control({ dispatch: "empty" });
  const empty = await readDashboard(supervisor);
  for (const label of [
    "Aucun poste en cours.",
    "There are no open shifts.",
    "Aucun poste à afficher pour aujourd’hui.",
    "There are no shifts to show for today.",
  ])
    expectText(empty.text, label, "Empty supervisor view");
  assert.ok(
    !empty.text.includes("Demo Overnight"),
    "Empty state cannot reuse stale results",
  );
  console.log("Empty dashboard: both bilingual empty states, no stale rows");

  await control({ dispatch: "load_error" });
  const failed = await readDashboard(supervisor);
  assert.ok(
    /role="alert"/iu.test(failed.html),
    "Database failure must be announced as an error",
  );
  expectText(
    failed.text,
    "Impossible de charger les pointages.",
    "French read error",
  );
  expectText(
    failed.text,
    "Unable to load timekeeping records.",
    "English read error",
  );
  assert.ok(
    !failed.text.includes("Aucun poste en cours."),
    "Database failure must not be shown as an empty view",
  );
  assert.ok(
    !failed.text.includes("Fixture dispatch query"),
    "Raw fault details must not be shown",
  );
  console.log(
    "Failed dispatch read: accessible safe error, no misleading empty state",
  );

  const final = await control();
  assert.equal(
    final.calls.inserts,
    initial.calls.inserts,
    "Dispatch never inserts a shift",
  );
  assert.equal(
    final.calls.closes,
    initial.calls.closes,
    "Dispatch never closes a shift",
  );
  assert.equal(
    final.geo.requests.length,
    initial.geo.requests.length,
    "Dispatch never requests GPS",
  );
  assert.equal(
    final.workSessions.length,
    initial.workSessions.length,
    "Fixture shift rows were not modified",
  );
  console.log(
    "Dispatch HTTP check passed; no database writes or location requests",
  );
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : "Dispatch HTTP verification failed",
  );
  process.exitCode = 1;
} finally {
  if (originalDispatch !== undefined) {
    try {
      await control({ dispatch: originalDispatch });
    } catch {
      console.error("Could not restore the previous dispatch fixture scenario");
      process.exitCode = 1;
    }
  }
}
