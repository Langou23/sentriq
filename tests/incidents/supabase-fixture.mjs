import "../timekeeping/supabase-fixture.mjs";
import { randomUUID } from "node:crypto";
import { Server } from "node:http";

// Test-only wrapper: inherited Auth/timekeeping interceptors still block every
// unexpected Supabase endpoint. No application file imports this preloader.
const inheritedFetch = globalThis.fetch;
const inheritedEmit = Server.prototype.emit;
const controlPath = "/__sentriq_fixture__/incidents";
const ownReportsRpc = "/rest/v1/rpc/read_own_incident_reports";
const bucket = "incident-photos";
const modes = new Set(["normal", "none", "load_error", "upload_failure"]);
const reportRows = [];
const photoRows = [];
const objects = new Map();
const siteNames = new Map();
let mode = "normal";
let calls = newCalls();

function newCalls() {
  return { requests: {}, reports: 0, photos: 0, uploads: 0, imageReads: 0 };
}

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "Retry-After": "0" },
  });
}

function failure(code, status = 403) {
  return json(
    {
      code,
      message: "The isolated incident fixture refused this operation.",
      details: null,
      hint: null,
    },
    status,
  );
}

async function identity(request, url) {
  const headers = new Headers(request.headers);
  headers.set("accept", "application/json");
  const verified = await inheritedFetch(new URL("/auth/v1/user", url.origin), {
    headers,
  });
  if (!verified.ok) return null;
  const user = await verified.json();
  const profileUrl = new URL("/rest/v1/profiles", url.origin);
  profileUrl.searchParams.set("id", `eq.${user.id}`);
  const reply = await inheritedFetch(profileUrl, { headers });
  if (!reply.ok) return null;
  const [profile] = await reply.json();
  return profile?.id === user.id && profile.is_active
    ? { id: user.id, role: profile.role, headers }
    : null;
}

function canRead(report, user) {
  return (
    report &&
    (report.agent_id === user.id || ["supervisor", "admin"].includes(user.role))
  );
}

function selectRows(rows, url) {
  let selected = [...rows];
  for (const [field, filter] of url.searchParams) {
    if (["select", "order", "limit", "offset"].includes(field)) continue;
    selected = selected.filter((row) => {
      if (filter.startsWith("eq."))
        return String(row[field]) === filter.slice(3);
      if (filter === "is.null") return row[field] === null;
      if (filter === "not.is.null") return row[field] !== null;
      if (filter.startsWith("in.(") && filter.endsWith(")")) {
        return filter
          .slice(4, -1)
          .split(",")
          .map((part) => part.replace(/^"|"$/gu, ""))
          .includes(String(row[field]));
      }
      throw new Error("Unsupported fixture filter");
    });
  }
  const order = url.searchParams.get("order");
  if (order) {
    const fields = order.split(",").map((field) => field.split("."));
    selected.sort((a, b) => {
      for (const [field, direction] of fields) {
        const compared = String(a[field]).localeCompare(String(b[field]));
        if (compared) return direction === "desc" ? -compared : compared;
      }
      return 0;
    });
  }
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const limit = Number(url.searchParams.get("limit") ?? selected.length);
  if (
    !Number.isInteger(offset) ||
    offset < 0 ||
    !Number.isInteger(limit) ||
    limit < 0
  )
    throw new Error("Unsupported fixture range");
  return selected.slice(offset, offset + limit);
}

function representation(rows, request, url, status = 200) {
  const columns = url.searchParams.get("select");
  const data =
    !columns || columns === "*"
      ? rows
      : rows.map((row) => {
          const projected = {};
          for (const field of columns.split(",")) {
            if (!Object.hasOwn(row, field))
              throw new Error("Unsupported fixture column");
            projected[field] = row[field];
          }
          return projected;
        });
  if (
    request.headers.get("accept")?.includes("application/vnd.pgrst.object+json")
  ) {
    return data.length === 1
      ? json(data[0], status)
      : json(
          {
            code: "PGRST116",
            details: `The result contains ${data.length} rows`,
            message: "JSON object requested, multiple (or no) rows returned",
            hint: null,
          },
          406,
        );
  }
  return json(data, status);
}

async function assignedSite(user, url, siteId) {
  if (mode === "none") return false;
  const assignmentUrl = new URL("/rest/v1/assignments", url.origin);
  for (const [key, value] of Object.entries({
    agent_id: `eq.${user.id}`,
    site_id: `eq.${siteId}`,
    is_active: "eq.true",
  }))
    assignmentUrl.searchParams.set(key, value);
  const assignments = await inheritedFetch(assignmentUrl, {
    headers: user.headers,
  });
  if (!assignments.ok || !(await assignments.json()).length) return false;
  const siteUrl = new URL("/rest/v1/sites", url.origin);
  siteUrl.searchParams.set("id", `eq.${siteId}`);
  siteUrl.searchParams.set("is_active", "eq.true");
  const site = await inheritedFetch(siteUrl, { headers: user.headers });
  if (!site.ok) return false;
  const rows = await site.json();
  for (const row of rows) siteNames.set(row.id, row.name);
  return rows.length > 0;
}

async function assignmentChoices(request, url, user) {
  if (mode === "none") return json([]);
  if (mode === "load_error") return failure("XX000", 500);
  const assignmentsUrl = new URL(url);
  assignmentsUrl.searchParams.delete("select");
  assignmentsUrl.searchParams.delete("site.is_active");
  const reply = await inheritedFetch(assignmentsUrl, { headers: user.headers });
  if (!reply.ok) return reply;
  const assignments = await reply.json();
  const sitesUrl = new URL("/rest/v1/sites", url.origin);
  sitesUrl.searchParams.set("is_active", "eq.true");
  const siteReply = await inheritedFetch(sitesUrl, { headers: user.headers });
  if (!siteReply.ok) return siteReply;
  const sites = await siteReply.json();
  for (const site of sites) siteNames.set(site.id, site.name);
  const rows = assignments.flatMap((row) => {
    const site = sites.find((entry) => entry.id === row.site_id);
    return site
      ? [
          {
            id: row.id,
            site_id: row.site_id,
            site: {
              id: site.id,
              name: site.name,
              address: site.address,
              is_active: site.is_active,
            },
          },
        ]
      : [];
  });
  // Keep the embedded relation intact instead of the generic comma projection.
  if (
    request.headers.get("accept")?.includes("application/vnd.pgrst.object+json")
  )
    return rows.length === 1 ? json(rows[0]) : failure("PGRST116", 406);
  return json(rows);
}

async function ownReports(request, user) {
  if (request.method !== "POST" || user.role !== "agent")
    return failure("42501");
  if (mode === "load_error") return failure("XX000", 500);
  const input = await request.json();
  if (
    !input ||
    Object.keys(input).some(
      (field) => !["before_created_at", "before_id"].includes(field),
    ) ||
    (input.before_created_at == null) !== (input.before_id == null)
  )
    return failure("22023", 400);
  const rows = reportRows
    .filter(
      (row) =>
        row.agent_id === user.id &&
        (input.before_created_at == null ||
          row.created_at < input.before_created_at ||
          (row.created_at === input.before_created_at &&
            row.id < input.before_id)),
    )
    .sort(
      (a, b) =>
        b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
    );
  return json({
    reports: rows.slice(0, 20).map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      site_name: siteNames.get(row.site_id) ?? "Demo site",
      category: row.category,
      severity: row.severity,
      status: row.status,
      occurred_at: row.occurred_at,
      created_at: row.created_at,
      photos: photoRows
        .filter((photo) => photo.report_id === row.id)
        .map((photo) => ({ id: photo.id })),
    })),
    has_more: rows.length > 20,
  });
}

async function storage(request, url, user) {
  const uploadPrefix = `/storage/v1/object/${bucket}/`;
  const downloadPrefix = `/storage/v1/object/authenticated/${bucket}/`;
  if (
    request.method === "GET" &&
    (url.pathname.startsWith(downloadPrefix) ||
      url.pathname.startsWith(uploadPrefix))
  ) {
    const prefix = url.pathname.startsWith(downloadPrefix)
      ? downloadPrefix
      : uploadPrefix;
    const path = decodeURIComponent(url.pathname.slice(prefix.length));
    const report = reportRows.find((row) => row.id === path.split("/")[0]);
    const stored = objects.get(path);
    if (!stored || !canRead(report, user)) return failure("42501");
    calls.imageReads += 1;
    return new Response(stored.bytes, {
      headers: { "Content-Type": stored.type, "Cache-Control": "no-store" },
    });
  }
  if (request.method !== "POST" || !url.pathname.startsWith(uploadPrefix))
    return failure("42501");
  if (mode === "upload_failure")
    return json(
      {
        statusCode: "500",
        error: "Fixture upload unavailable",
        message: "Fixture upload unavailable",
      },
      500,
    );
  const path = decodeURIComponent(url.pathname.slice(uploadPrefix.length));
  const report = reportRows.find((row) => row.id === path.split("/")[0]);
  if (
    user.role !== "agent" ||
    report?.agent_id !== user.id ||
    !/^[0-9a-f-]{36}\/[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u.test(path) ||
    request.headers.get("x-upsert") === "true"
  )
    return failure("42501");
  if (objects.has(path)) return failure("23505", 409);
  let type = request.headers.get("content-type") ?? "application/octet-stream";
  let bytes;
  if (type.includes("multipart/form-data")) {
    const body = await request.formData();
    const file = [...body.values()].find((value) => value instanceof Blob);
    if (!file) return failure("22023", 400);
    type = file.type;
    bytes = Buffer.from(await file.arrayBuffer());
  } else bytes = Buffer.from(await request.arrayBuffer());
  objects.set(path, { bytes, type });
  calls.uploads += 1;
  return json({ Id: randomUUID(), Key: `${bucket}/${path}` });
}

async function reportTable(request, url, user) {
  if (request.method === "GET") {
    if (mode === "load_error") return failure("XX000", 500);
    return representation(
      selectRows(
        reportRows.filter((row) => canRead(row, user)),
        url,
      ),
      request,
      url,
    );
  }
  if (request.method === "POST") {
    const input = await request.json();
    const allowed = [
      "site_id",
      "title",
      "description",
      "category",
      "severity",
      "occurred_at",
    ];
    if (
      !input ||
      Array.isArray(input) ||
      Object.keys(input).some((field) => !allowed.includes(field)) ||
      user.role !== "agent" ||
      !(await assignedSite(user, url, input.site_id))
    )
      return failure("42501");
    if (
      typeof input.title !== "string" ||
      !input.title.trim() ||
      typeof input.description !== "string" ||
      !input.description.trim() ||
      ![
        "intrusion",
        "vol",
        "agression",
        "incident_medical",
        "dommage_materiel",
        "suspicion",
        "autre",
      ].includes(input.category) ||
      !["mineur", "modere", "majeur", "critique"].includes(input.severity)
    )
      return failure("23514", 400);
    const sessionUrl = new URL("/rest/v1/work_sessions", url.origin);
    for (const [field, value] of Object.entries({
      agent_id: `eq.${user.id}`,
      site_id: `eq.${input.site_id}`,
      check_out_at: "is.null",
    }))
      sessionUrl.searchParams.set(field, value);
    const sessionsReply = await inheritedFetch(sessionUrl, {
      headers: user.headers,
    });
    if (!sessionsReply.ok) return failure("XX000", 500);
    const sessions = await sessionsReply.json();
    const now = new Date().toISOString();
    const row = {
      id: randomUUID(),
      agent_id: user.id,
      site_id: input.site_id,
      work_session_id: sessions[0]?.id ?? null,
      title: input.title,
      description: input.description,
      category: input.category,
      severity: input.severity,
      status: "ouvert",
      occurred_at: input.occurred_at ?? now,
      created_at: now,
      updated_at: now,
    };
    reportRows.push(row);
    calls.reports += 1;
    return representation([row], request, url, 201);
  }
  if (
    request.method === "PATCH" &&
    ["supervisor", "admin"].includes(user.role)
  ) {
    const input = await request.json();
    if (
      !input ||
      Object.keys(input).some((field) => field !== "status") ||
      !["ouvert", "en_cours", "resolu", "ferme"].includes(input.status)
    )
      return failure("42501");
    const selected = selectRows(reportRows, url);
    for (const row of selected)
      Object.assign(row, input, { updated_at: new Date().toISOString() });
    return representation(selected, request, url);
  }
  return failure("42501");
}

async function photosTable(request, url, user) {
  if (request.method === "GET") {
    if (mode === "load_error") return failure("XX000", 500);
    return representation(
      selectRows(
        photoRows.filter((row) =>
          canRead(
            reportRows.find((report) => report.id === row.report_id),
            user,
          ),
        ),
        url,
      ),
      request,
      url,
    );
  }
  if (request.method === "POST") {
    const input = await request.json();
    const entries = Array.isArray(input) ? input : [input];
    const rows = [];
    for (const entry of entries) {
      const report = reportRows.find((row) => row.id === entry?.report_id);
      if (
        !entry ||
        Object.keys(entry).some(
          (field) => !["report_id", "storage_path"].includes(field),
        ) ||
        user.role !== "agent" ||
        report?.agent_id !== user.id ||
        typeof entry.storage_path !== "string" ||
        !entry.storage_path.startsWith(`${report.id}/`) ||
        !objects.has(entry.storage_path)
      )
        return failure("42501");
      if (photoRows.some((row) => row.storage_path === entry.storage_path))
        return failure("23505", 409);
      rows.push({
        id: randomUUID(),
        report_id: report.id,
        storage_path: entry.storage_path,
        uploaded_by: user.id,
        created_at: new Date().toISOString(),
      });
    }
    photoRows.push(...rows);
    calls.photos += rows.length;
    return representation(rows, request, url, 201);
  }
  return failure("42501");
}

globalThis.fetch = async function incidentsFetch(input, init) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const table = url.pathname.match(
    /^\/rest\/v1\/(incident_reports|incident_photos)$/u,
  )?.[1];
  if (!url.hostname.endsWith(".supabase.co"))
    return inheritedFetch(input, init);
  const isStorage = url.pathname.startsWith("/storage/v1/");
  const isRpc = url.pathname === ownReportsRpc;
  const isAssignmentJoin =
    url.pathname === "/rest/v1/assignments" &&
    url.searchParams.get("select")?.includes("site:sites!inner(");
  if (
    mode === "none" &&
    url.pathname === "/rest/v1/assignments" &&
    (init?.method ?? (input instanceof Request ? input.method : "GET")) ===
      "GET"
  )
    return json([]);
  if (!table && !isStorage && !isRpc && !isAssignmentJoin)
    return inheritedFetch(input, init);
  const request = new Request(input, init);
  const key = `${request.method} ${table ?? (isRpc ? "rpc/read_own_incident_reports" : isAssignmentJoin ? "assignment_choices" : "storage")}`;
  calls.requests[key] = (calls.requests[key] ?? 0) + 1;
  const user = await identity(request, url);
  if (!user) return failure("42501", 401);
  try {
    if (isRpc) return await ownReports(request, user);
    if (isAssignmentJoin)
      return request.method === "GET"
        ? await assignmentChoices(request, url, user)
        : failure("42501");
    if (table === "incident_reports")
      return await reportTable(request, url, user);
    if (table === "incident_photos")
      return await photosTable(request, url, user);
    return await storage(request, url, user);
  } catch {
    return failure("XX000", 400);
  }
};

function allowedControl(request) {
  if (
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
      request.socket.remoteAddress,
    ) ||
    request.headers["x-sentriq-test-fixture"] !== "supabase"
  )
    return false;
  return request.headers.origin === `http://${request.headers.host}`;
}

function snapshot() {
  return {
    fixture: "sentriq-incidents",
    mode,
    reports: structuredClone(reportRows),
    photos: structuredClone(photoRows),
    objects: [...objects].map(([path, image]) => ({
      path,
      size: image.bytes.length,
      type: image.type,
    })),
    calls: structuredClone(calls),
  };
}

function respond(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}

function control(request, response) {
  if (!allowedControl(request))
    return respond(response, 403, { error: "Fixture control denied" });
  if (request.method === "GET") return respond(response, 200, snapshot());
  if (request.method !== "POST")
    return respond(response, 405, { error: "Fixture method denied" });
  let body = "";
  let bytes = 0;
  request.on("data", (chunk) => {
    bytes += Buffer.byteLength(chunk);
    if (bytes <= 1024) body += chunk.toString("utf8");
  });
  request.on("end", () => {
    if (bytes > 1024)
      return respond(response, 413, { error: "Fixture payload too large" });
    try {
      const input = JSON.parse(body);
      if (
        !input ||
        Array.isArray(input) ||
        Object.keys(input).some(
          (field) => !["mode", "reset"].includes(field),
        ) ||
        (input.mode !== undefined && !modes.has(input.mode)) ||
        (input.reset !== undefined && typeof input.reset !== "boolean")
      )
        throw new Error("Invalid control");
      if (input.reset) {
        mode = "normal";
        reportRows.length = 0;
        photoRows.length = 0;
        objects.clear();
        siteNames.clear();
        calls = newCalls();
      }
      if (input.mode !== undefined) mode = input.mode;
      respond(response, 200, snapshot());
    } catch {
      respond(response, 400, { error: "Invalid fixture control payload" });
    }
  });
}

Server.prototype.emit = function incidentsEmit(event, ...args) {
  if (event === "request") {
    const [request, response] = args;
    response.setHeader("X-Sentriq-Test-Fixture", "supabase");
    response.setHeader("X-Sentriq-Timekeeping-Fixture", "memory");
    response.setHeader("X-Sentriq-Incidents-Fixture", "memory");
    const pathname = request.url?.split("?")[0];
    if (pathname === controlPath) {
      control(request, response);
      return true;
    }
  }
  return inheritedEmit.call(this, event, ...args);
};
