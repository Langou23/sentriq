import { beforeEach, describe, expect, it, vi } from "vitest";
import { requireIncidentStaff } from "../staff-access";
import { advanceIncidentStatus } from "../staff-actions";
import { getStaffIncidentPhotoResponse } from "../staff-photo-server";
import { getStaffIncidentDetail, getStaffIncidentPage } from "../staff-server";
import { nextIncidentStatus } from "../staff-status";
import type {
  StaffIncidentDetailResult,
  StaffIncidentPageResult,
  StaffIncidentStatusResult,
} from "../staff-types";
import { MAX_PHOTO_BYTES, incidentStatuses } from "../types";
import {
  agentId,
  agentProfile,
  otherAgentId,
  queryClient,
  reply,
  reportId,
  serverNow,
  siteId,
  type QueryReply,
} from "./query-client";

const dependencies = vi.hoisted(() => ({
  createClient: vi.fn(),
  requireProfile: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: dependencies.createClient,
}));
vi.mock("@/modules/auth/server", () => ({
  requireProfile: dependencies.requireProfile,
}));
vi.mock("next/cache", () => ({ revalidatePath: dependencies.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: dependencies.redirect }));

const photoId = "60000000-0000-4000-8000-000000000301";
const sessionId = "60000000-0000-4000-8000-000000000020";
const storagePath = `${reportId}/private-fixture.png`;
const cursor = { occurredAt: serverNow, id: reportId };

function personRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: agentId,
    badge_number: "000001",
    first_name: "Historical",
    last_name: "Agent",
    ...overrides,
  };
}

function summaryRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: reportId,
    title: "Historical report",
    category: "suspicion",
    severity: "modere",
    status: "ouvert",
    occurred_at: serverNow,
    created_at: serverNow,
    agent: personRecord(),
    site: { id: siteId, name: "Archived demo site" },
    work_session: {
      id: sessionId,
      check_in_at: "2026-11-15T08:00:00.000Z",
      check_out_at: "2026-11-15T16:00:00.000Z",
    },
    photo_count: 1,
    ...overrides,
  };
}

function detailRecord(overrides: Record<string, unknown> = {}) {
  return {
    ...summaryRecord(),
    description: "Archived report body",
    updated_at: serverNow,
    site: { id: siteId, name: "Archived demo site", address: null },
    photos: [
      { id: photoId, created_at: serverNow, uploaded_by: personRecord() },
    ],
    ...overrides,
  };
}

function setReplies(replies: QueryReply[]) {
  const transport = queryClient(replies);
  dependencies.createClient.mockResolvedValue(transport.client);
  return transport;
}

function assertFailure(
  result:
    | StaffIncidentDetailResult
    | StaffIncidentPageResult
    | StaffIncidentStatusResult,
  code?: string,
) {
  expect(result.success).toBe(false);
  if (result.success) throw new Error("Expected a staff operation failure.");
  if (code) expect(result).toMatchObject({ code });
  expect(result.message.fr.trim()).not.toBe("");
  expect(result.message.en.trim()).not.toBe("");
  expect(result.message.fr).not.toBe(result.message.en);
  expect(JSON.stringify(result)).not.toContain("PRIVATE_UPSTREAM");
}

beforeEach(() => {
  vi.resetAllMocks();
  dependencies.requireProfile.mockResolvedValue(
    agentProfile({ role: "supervisor" }),
  );
  dependencies.redirect.mockImplementation((path: string): never => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  });
});

describe("staff incident authorization", () => {
  it.each(["supervisor", "admin"] as const)(
    "allows a freshly verified %s profile",
    async (role) => {
      const profile = agentProfile({ role });
      dependencies.requireProfile.mockResolvedValue(profile);
      expect(await requireIncidentStaff(role)).toBe(profile);
      expect(dependencies.requireProfile).toHaveBeenCalledExactlyOnceWith(role);
    },
  );

  it("rechecks the role on every invocation and redirects an agent", async () => {
    dependencies.requireProfile
      .mockResolvedValueOnce(agentProfile({ role: "supervisor" }))
      .mockResolvedValueOnce(agentProfile({ role: "admin" }))
      .mockResolvedValueOnce(agentProfile());
    await requireIncidentStaff();
    await requireIncidentStaff();
    await expect(requireIncidentStaff()).rejects.toThrow(
      "NEXT_REDIRECT:/agent",
    );
    expect(dependencies.requireProfile).toHaveBeenCalledTimes(3);
    expect(dependencies.redirect).toHaveBeenCalledExactlyOnceWith("/agent");
  });

  it.each([
    { label: "list", call: () => getStaffIncidentPage({}, "supervisor") },
    {
      label: "detail",
      call: () => getStaffIncidentDetail(reportId, "admin"),
    },
    {
      label: "status action",
      call: () => advanceIncidentStatus({ reportId, expectedStatus: "ouvert" }),
    },
    {
      label: "private image",
      call: () => getStaffIncidentPhotoResponse(photoId),
    },
  ])(
    "propagates an inactive or missing-session redirect for $label before data access",
    async ({ call }) => {
      const redirect = new Error("NEXT_REDIRECT:/login");
      dependencies.requireProfile.mockRejectedValue(redirect);
      await expect(call()).rejects.toBe(redirect);
      expect(dependencies.createClient).not.toHaveBeenCalled();
      expect(dependencies.revalidatePath).not.toHaveBeenCalled();
    },
  );
});

describe("staff incident list and detail", () => {
  it.each(["all", ...incidentStatuses] as const)(
    "passes the %s filter and exclusive cursor without a client-supplied identity",
    async (status) => {
      const transport = setReplies([
        reply({
          reports: [
            summaryRecord({ status: status === "all" ? "ouvert" : status }),
          ],
          has_more: true,
        }),
      ]);
      const result = await getStaffIncidentPage(
        {
          status,
          beforeOccurredAt: cursor.occurredAt,
          beforeId: cursor.id,
          agent_id: otherAgentId,
        },
        "supervisor",
      );
      expect(result).toMatchObject({
        success: true,
        filter: status,
        page: { nextCursor: cursor },
      });
      expect(transport.queries).toEqual([
        {
          table: "rpc:read_staff_incident_reports",
          operation: "select",
          payload: {
            status_filter: status === "all" ? null : status,
            before_occurred_at: serverNow,
            before_id: reportId,
          },
          steps: [],
        },
      ]);
      expect(dependencies.requireProfile).toHaveBeenCalledExactlyOnceWith(
        "supervisor",
      );
    },
  );

  it.each([
    { status: ["ouvert"] },
    { status: "unknown" },
    { beforeOccurredAt: serverNow },
    { beforeId: reportId },
    { beforeOccurredAt: "tomorrow", beforeId: reportId },
    { beforeOccurredAt: serverNow, beforeId: "not-an-id" },
    { beforeOccurredAt: [serverNow], beforeId: reportId },
  ])(
    "rejects a malformed URL filter or cursor without querying Supabase: %j",
    async (query) => {
      assertFailure(await getStaffIncidentPage(query, "supervisor"));
      expect(dependencies.createClient).not.toHaveBeenCalled();
    },
  );

  it("maps historical labels, numeric badges and a closed work session", async () => {
    setReplies([reply({ reports: [summaryRecord()], has_more: false })]);
    expect(await getStaffIncidentPage({}, "admin")).toMatchObject({
      success: true,
      filter: "all",
      page: {
        nextCursor: null,
        reports: [
          {
            agent: {
              id: agentId,
              badgeNumber: "000001",
              name: "Historical Agent",
            },
            site: { id: siteId, name: "Archived demo site" },
            workSession: {
              id: sessionId,
              checkOutAt: "2026-11-15T16:00:00.000Z",
            },
            photoCount: 1,
          },
        ],
      },
    });
  });

  it("preserves an explicit unlinked report and falls back to the digit string for an unnamed author", async () => {
    setReplies([
      reply({
        reports: [
          summaryRecord({
            agent: personRecord({ first_name: null, last_name: "  " }),
            work_session: null,
          }),
        ],
        has_more: false,
      }),
    ]);
    expect(await getStaffIncidentPage({}, "supervisor")).toMatchObject({
      success: true,
      page: { reports: [{ agent: { name: "000001" }, workSession: null }] },
    });
  });

  it("distinguishes an empty successful list from an upstream failure", async () => {
    setReplies([reply({ reports: [], has_more: false })]);
    expect(await getStaffIncidentPage({}, "supervisor")).toEqual({
      success: true,
      filter: "all",
      page: { reports: [], nextCursor: null },
    });
    setReplies([reply(null, { message: "PRIVATE_UPSTREAM unavailable" })]);
    const failed = await getStaffIncidentPage({}, "supervisor");
    assertFailure(failed);
    expect(failed).not.toHaveProperty("page");
  });

  it.each([
    { reports: [], has_more: true },
    {
      reports: [summaryRecord({ occurred_at: "PRIVATE_UPSTREAM date" })],
      has_more: false,
    },
    {
      reports: [
        summaryRecord({ agent: personRecord({ badge_number: "ABC" }) }),
      ],
      has_more: false,
    },
    {
      reports: Array.from({ length: 21 }, () => summaryRecord()),
      has_more: true,
    },
  ])("sanitizes malformed staff list responses: %j", async (data) => {
    setReplies([reply(data)]);
    assertFailure(await getStaffIncidentPage({}, "supervisor"));
  });

  it("rejects an upstream list that does not satisfy the selected status", async () => {
    setReplies([
      reply({
        reports: [summaryRecord({ status: "ouvert" })],
        has_more: false,
      }),
    ]);
    assertFailure(
      await getStaffIncidentPage({ status: "ferme" }, "supervisor"),
    );
  });

  it("maps full detail and attachment audit labels into authenticated application URLs only", async () => {
    const transport = setReplies([
      reply({
        report: detailRecord({ storage_path: "PRIVATE_UPSTREAM ignored" }),
      }),
    ]);
    const result = await getStaffIncidentDetail(reportId, "admin");
    expect(result).toMatchObject({
      success: true,
      report: {
        description: "Archived report body",
        updatedAt: serverNow,
        site: { address: null },
        photos: [
          {
            id: photoId,
            src: `/incidents/photos/${photoId}`,
            createdAt: serverNow,
            uploadedBy: { name: "Historical Agent", badgeNumber: "000001" },
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_UPSTREAM");
    expect(transport.queries[0]).toMatchObject({
      table: "rpc:read_staff_incident_report",
      payload: { report_id: reportId },
    });
  });

  it("returns not-found for an absent report, distinct from a failed read", async () => {
    setReplies([reply({ report: null })]);
    assertFailure(
      await getStaffIncidentDetail(reportId, "supervisor"),
      "not_found",
    );
    setReplies([reply(null, { message: "PRIVATE_UPSTREAM detail" })]);
    assertFailure(
      await getStaffIncidentDetail(reportId, "supervisor"),
      "unavailable",
    );
  });

  it("rejects an invalid report ID before creating a client", async () => {
    assertFailure(
      await getStaffIncidentDetail("invalid", "supervisor"),
      "not_found",
    );
    expect(dependencies.createClient).not.toHaveBeenCalled();
  });

  it.each([
    detailRecord({ id: otherAgentId }),
    detailRecord({ updated_at: "PRIVATE_UPSTREAM invalid" }),
    detailRecord({ photos: [{ id: "invalid" }] }),
  ])("rejects malformed or mismatched detail data: %j", async (report) => {
    setReplies([reply({ report })]);
    assertFailure(
      await getStaffIncidentDetail(reportId, "supervisor"),
      "unavailable",
    );
  });
});

describe("staff incident lifecycle action", () => {
  it.each([
    ["ouvert", "en_cours"],
    ["en_cours", "resolu"],
    ["resolu", "ferme"],
    ["ferme", null],
  ] as const)("offers only the next status after %s", (status, next) => {
    expect(nextIncidentStatus(status)).toBe(next);
  });

  it.each(["supervisor", "admin"] as const)(
    "lets an active %s advance only the status with the expected-state condition",
    async (role) => {
      dependencies.requireProfile.mockResolvedValue(agentProfile({ role }));
      const transport = setReplies([
        reply({ id: reportId, status: "en_cours", updated_at: serverNow }),
      ]);
      expect(
        await advanceIncidentStatus({ reportId, expectedStatus: "ouvert" }),
      ).toMatchObject({
        success: true,
        status: "en_cours",
        updatedAt: serverNow,
      });
      expect(transport.queries).toHaveLength(1);
      expect(transport.queries[0]).toMatchObject({
        table: "incident_reports",
        operation: "update",
        payload: { status: "en_cours" },
      });
      expect(transport.queries[0].steps).toEqual(
        expect.arrayContaining([
          { method: "eq", args: ["id", reportId] },
          { method: "eq", args: ["status", "ouvert"] },
          { method: "select", args: ["id,status,updated_at"] },
        ]),
      );
      expect(dependencies.createClient).toHaveBeenCalledExactlyOnceWith({
        requireCookieWrites: true,
      });
      expect(dependencies.revalidatePath).toHaveBeenCalledWith("/agent");
    },
  );

  it.each([
    null,
    { reportId, expectedStatus: "ferme" },
    { reportId, expectedStatus: "invalid" },
    { reportId: "invalid", expectedStatus: "ouvert" },
    { reportId, expectedStatus: "ouvert", status: "ferme" },
    { reportId, expectedStatus: "ouvert", agent_id: otherAgentId },
    { reportId, expectedStatus: "ouvert", site_id: siteId },
  ])(
    "rejects a closed or forged status payload before querying: %j",
    async (input) => {
      assertFailure(await advanceIncidentStatus(input), "invalid_input");
      expect(dependencies.createClient).not.toHaveBeenCalled();
    },
  );

  it("denies an agent even for an otherwise valid payload", async () => {
    dependencies.requireProfile.mockResolvedValue(agentProfile());
    await expect(
      advanceIncidentStatus({ reportId, expectedStatus: "ouvert" }),
    ).rejects.toThrow("NEXT_REDIRECT:/agent");
    expect(dependencies.createClient).not.toHaveBeenCalled();
  });

  it.each([
    reply(null),
    reply(null, { code: "23514", message: "PRIVATE_UPSTREAM progression" }),
    reply(null, { code: "40001", message: "PRIVATE_UPSTREAM stale" }),
  ])(
    "reports a stale or rejected transition without a success claim: %j",
    async (response) => {
      setReplies([response]);
      assertFailure(
        await advanceIncidentStatus({ reportId, expectedStatus: "ouvert" }),
        "conflict",
      );
      expect(dependencies.revalidatePath).not.toHaveBeenCalled();
    },
  );

  it.each([
    reply(null, { code: "XX000", message: "PRIVATE_UPSTREAM database" }),
    reply({ id: otherAgentId, status: "en_cours", updated_at: serverNow }),
    reply({ id: reportId, status: "ferme", updated_at: serverNow }),
    reply({
      id: reportId,
      status: "en_cours",
      updated_at: "PRIVATE_UPSTREAM date",
    }),
  ])("sanitizes unexpected update results: %j", async (response) => {
    setReplies([response]);
    assertFailure(
      await advanceIncidentStatus({ reportId, expectedStatus: "ouvert" }),
      "unavailable",
    );
    expect(dependencies.revalidatePath).not.toHaveBeenCalled();
  });

  it("does not turn a persisted transition into a failure when cache invalidation throws", async () => {
    setReplies([
      reply({ id: reportId, status: "en_cours", updated_at: serverNow }),
    ]);
    dependencies.revalidatePath.mockImplementation(() => {
      throw new Error("PRIVATE_UPSTREAM cache");
    });
    expect(
      await advanceIncidentStatus({ reportId, expectedStatus: "ouvert" }),
    ).toMatchObject({ success: true, status: "en_cours" });
  });
});

function photoClient(
  options: {
    metadata?: QueryReply;
    download?: QueryReply;
    throwDownload?: boolean;
  } = {},
) {
  const transport = queryClient([
    options.metadata ??
      reply({ id: photoId, report_id: reportId, storage_path: storagePath }),
  ]);
  const download = vi.fn(async () => {
    if (options.throwDownload) throw new Error("PRIVATE_UPSTREAM Storage");
    return (
      options.download ??
      reply(
        new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
      )
    );
  });
  const bucket = vi.fn(() => ({ download }));
  dependencies.createClient.mockResolvedValue({
    ...transport.client,
    storage: { from: bucket },
  });
  return { ...transport, download, bucket };
}

describe("staff private photo delivery", () => {
  it.each(["supervisor", "admin"] as const)(
    "serves an RLS-visible photo to %s without caching or exposing its object key",
    async (role) => {
      dependencies.requireProfile.mockResolvedValue(agentProfile({ role }));
      const transport = photoClient();
      const response = await getStaffIncidentPhotoResponse(photoId);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("content-type")).toBe("image/png");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(
        new Uint8Array([137, 80, 78, 71]),
      );
      expect(JSON.stringify([...response.headers])).not.toContain(storagePath);
      expect(transport.queries[0]).toMatchObject({
        table: "incident_photos",
        operation: "select",
      });
      expect(transport.bucket).toHaveBeenCalledExactlyOnceWith(
        "incident-photos",
      );
      expect(transport.download).toHaveBeenCalledExactlyOnceWith(storagePath);
    },
  );

  it("denies an agent before looking up image metadata", async () => {
    dependencies.requireProfile.mockResolvedValue(agentProfile());
    await expect(getStaffIncidentPhotoResponse(photoId)).rejects.toThrow(
      "NEXT_REDIRECT:/agent",
    );
    expect(dependencies.createClient).not.toHaveBeenCalled();
  });

  it("rejects malformed image IDs without creating a client", async () => {
    const response = await getStaffIncidentPhotoResponse("invalid");
    expect(response.status).toBe(404);
    expect(dependencies.createClient).not.toHaveBeenCalled();
  });

  it.each([
    reply(null),
    reply(null, { message: "PRIVATE_UPSTREAM metadata" }),
    reply({ id: otherAgentId, report_id: reportId, storage_path: storagePath }),
    reply({ id: photoId, report_id: "invalid", storage_path: storagePath }),
    reply({
      id: photoId,
      report_id: reportId,
      storage_path: `${otherAgentId}/other.png`,
    }),
  ])(
    "rejects inaccessible or inconsistent metadata without a Storage read: %j",
    async (metadata) => {
      const transport = photoClient({ metadata });
      const response = await getStaffIncidentPhotoResponse(photoId);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("");
      expect(transport.download).not.toHaveBeenCalled();
    },
  );

  it.each([
    reply(null, { message: "PRIVATE_UPSTREAM download" }),
    reply(new Blob(["<svg/>"], { type: "image/svg+xml" })),
    reply(new Blob(["<script/>"], { type: "text/html" })),
    reply(
      new Blob([new Uint8Array(MAX_PHOTO_BYTES + 1)], { type: "image/png" }),
    ),
  ])(
    "returns a safe empty response for failed, unsupported, or oversized downloads: %j",
    async (download) => {
      photoClient({ download });
      const response = await getStaffIncidentPhotoResponse(photoId);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    },
  );

  it("sanitizes a thrown Storage failure while preserving no-store headers", async () => {
    photoClient({ throwDownload: true });
    const response = await getStaffIncidentPhotoResponse(photoId);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
});
