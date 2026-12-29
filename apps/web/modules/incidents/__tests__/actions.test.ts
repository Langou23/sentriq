import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachIncidentPhotos,
  createIncidentReport,
  loadMoreIncidentReports,
} from "../actions";
import type {
  IncidentErrorCode,
  IncidentPageResult,
  IncidentSubmissionResult,
} from "../types";
import {
  agentId,
  agentProfile,
  assignmentId,
  assignmentRecord,
  createForm,
  otherAgentId,
  pageRecord,
  photoFile,
  queryClient,
  reply,
  reportId,
  reportRecord,
  serverNow,
  siteId,
} from "./query-client";

const dependencies = vi.hoisted(() => ({
  createClient: vi.fn(),
  requireProfile: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: dependencies.createClient,
}));
vi.mock("@/modules/auth/server", () => ({
  requireProfile: dependencies.requireProfile,
}));
vi.mock("next/cache", () => ({ revalidatePath: dependencies.revalidatePath }));

const photoId = "50000000-0000-4000-8000-000000000401";

function assertFailure(
  result: IncidentSubmissionResult | IncidentPageResult,
  code: IncidentErrorCode,
): void {
  expect(result.success).toBe(false);
  if (result.success)
    throw new Error("Expected a rejected incident operation.");
  expect(result.code).toBe(code);
  expect(result.message.fr.trim()).not.toBe("");
  expect(result.message.en.trim()).not.toBe("");
  expect(result.message.fr).not.toBe(result.message.en);
  expect(JSON.stringify(result)).not.toContain("PRIVATE_UPSTREAM");
}

beforeEach(() => {
  vi.resetAllMocks();
  dependencies.requireProfile.mockResolvedValue(agentProfile());
});

describe("incident action authorization", () => {
  it.each([
    { name: "create", call: () => createIncidentReport(createForm()) },
    {
      name: "attach",
      call: () => attachIncidentPhotos(reportId, new FormData()),
    },
    {
      name: "load more",
      call: () =>
        loadMoreIncidentReports({ id: reportId, createdAt: serverNow }),
    },
  ])(
    "propagates the $name role guard redirect before accessing data",
    async ({ call }) => {
      const redirect = new Error("NEXT_REDIRECT");
      dependencies.requireProfile.mockRejectedValue(redirect);
      await expect(call()).rejects.toBe(redirect);
      expect(dependencies.requireProfile).toHaveBeenCalledExactlyOnceWith(
        "agent",
      );
      expect(dependencies.createClient).not.toHaveBeenCalled();
    },
  );
});

describe("createIncidentReport", () => {
  it("resolves the active assignment server-side and inserts only authored fields", async () => {
    const transport = queryClient([
      reply(assignmentRecord()),
      reply(reportRecord()),
    ]);
    dependencies.createClient.mockResolvedValue(transport.client);
    const result = await createIncidentReport(createForm());
    expect(result).toMatchObject({
      success: true,
      reportId,
      uploadedCount: 0,
      failedPhotoIndexes: [],
    });
    expect(transport.queries[0].steps).toEqual(
      expect.arrayContaining([
        { method: "eq", args: ["id", assignmentId] },
        { method: "eq", args: ["agent_id", agentId] },
        { method: "eq", args: ["is_active", true] },
        { method: "eq", args: ["site.is_active", true] },
      ]),
    );
    expect(transport.queries[1].table).toBe("incident_reports");
    expect(transport.queries[1].payload).toEqual({
      site_id: siteId,
      title: "Patrol observation",
      category: "intrusion",
      severity: "modere",
      description: "An exterior door was open.",
    });
    expect(dependencies.createClient).toHaveBeenCalledExactlyOnceWith({
      requireCookieWrites: true,
    });
    expect(dependencies.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      "/agent",
    );
  });

  it.each(["agent_id", "site_id", "work_session_id", "status", "created_at"])(
    "rejects a spoofed %s before opening a user client",
    async (field) => {
      const form = createForm();
      form.set(field, otherAgentId);
      assertFailure(await createIncidentReport(form), "invalid_input");
      expect(dependencies.createClient).not.toHaveBeenCalled();
    },
  );

  it("rejects an invalid photo before persisting any report", async () => {
    const form = createForm();
    form.append(
      "photos",
      new File(["fake image"], "fake.png", { type: "image/png" }),
    );
    assertFailure(await createIncidentReport(form), "photo_format");
    expect(dependencies.createClient).not.toHaveBeenCalled();
  });

  it("does not create a report when the assignment is no longer available", async () => {
    const transport = queryClient([reply(null)]);
    dependencies.createClient.mockResolvedValue(transport.client);
    assertFailure(await createIncidentReport(createForm()), "not_assigned");
    expect(transport.queries).toHaveLength(1);
    expect(transport.uploads).toHaveLength(0);
  });

  it("refuses an inactive site returned by a faulty assignment transport", async () => {
    const transport = queryClient([
      reply(
        assignmentRecord({
          site: {
            id: siteId,
            name: "Disabled site",
            address: null,
            is_active: false,
          },
        }),
      ),
    ]);
    dependencies.createClient.mockResolvedValue(transport.client);
    assertFailure(
      await createIncidentReport(createForm()),
      "service_unavailable",
    );
    expect(transport.queries).toHaveLength(1);
  });

  it.each([
    { label: "owner", row: reportRecord({ agent_id: otherAgentId }) },
    { label: "site", row: reportRecord({ site_id: otherAgentId }) },
    { label: "record shape", row: { id: "invalid" } },
  ])(
    "does not upload after an inserted report response has the wrong $label",
    async ({ row }) => {
      const transport = queryClient([reply(assignmentRecord()), reply(row)]);
      dependencies.createClient.mockResolvedValue(transport.client);
      const form = createForm();
      form.append("photos", photoFile());
      assertFailure(await createIncidentReport(form), "service_unavailable");
      expect(transport.uploads).toHaveLength(0);
    },
  );

  it("uses a generated private-bucket key, preserves validated bytes and records metadata after upload", async () => {
    const transport = queryClient([
      reply(assignmentRecord()),
      reply(reportRecord()),
      reply({ id: photoId }),
    ]);
    dependencies.createClient.mockResolvedValue(transport.client);
    const form = createForm();
    const file = photoFile();
    form.append("photos", file, "../../untrusted-name.svg");
    expect(await createIncidentReport(form)).toMatchObject({
      success: true,
      reportId,
      uploadedCount: 1,
      failedPhotoIndexes: [],
    });
    expect(transport.uploads).toHaveLength(1);
    expect(transport.uploads[0].bucket).toBe("incident-photos");
    expect(transport.uploads[0].path).toMatch(
      new RegExp(`^${reportId}/[0-9a-f-]{36}\\.png$`),
    );
    expect(transport.uploads[0].path).not.toContain("untrusted");
    expect(transport.uploads[0].options).toMatchObject({
      contentType: "image/png",
      upsert: false,
    });
    expect(Array.from(transport.uploads[0].bytes)).toEqual(
      Array.from(new Uint8Array(await file.arrayBuffer())),
    );
    expect(transport.queries[2].payload).toEqual({
      report_id: reportId,
      storage_path: transport.uploads[0].path,
    });
  });

  it("retains a saved report after partial upload failures and retries only photos without another report insert", async () => {
    const transport = queryClient(
      [
        reply(assignmentRecord()),
        reply(reportRecord()),
        reply({ id: photoId }),
        reply({ id: photoId }),
        reply({ id: reportId, agent_id: agentId }),
        reply({ id: photoId }),
      ],
      {
        uploads: [
          reply({}),
          reply(null, { message: "PRIVATE_UPSTREAM failed upload" }),
          reply({}),
          reply({}),
        ],
      },
    );
    dependencies.createClient.mockResolvedValue(transport.client);
    const form = createForm();
    for (let index = 0; index < 3; index += 1)
      form.append("photos", photoFile());
    const first = await createIncidentReport(form);
    expect(first).toMatchObject({
      success: true,
      reportId,
      uploadedCount: 2,
      failedPhotoIndexes: [1],
    });
    expect(JSON.stringify(first)).not.toContain("PRIVATE_UPSTREAM");
    const retry = new FormData();
    retry.append("photos", photoFile());
    expect(await attachIncidentPhotos(reportId, retry)).toMatchObject({
      success: true,
      reportId,
      uploadedCount: 1,
      failedPhotoIndexes: [],
    });
    expect(
      transport.queries.filter(
        (query) =>
          query.table === "incident_reports" && query.operation === "insert",
      ),
    ).toHaveLength(1);
    expect(
      transport.queries.filter(
        (query) =>
          query.table === "incident_photos" && query.operation === "insert",
      ),
    ).toHaveLength(3);
    expect(new Set(transport.uploads.map((upload) => upload.path)).size).toBe(
      4,
    );
  });

  it("reports metadata failure as a recoverable photo failure without hiding the report id", async () => {
    const transport = queryClient([
      reply(assignmentRecord()),
      reply(reportRecord()),
      reply(null, { message: "PRIVATE_UPSTREAM metadata failure" }),
    ]);
    dependencies.createClient.mockResolvedValue(transport.client);
    const form = createForm();
    form.append("photos", photoFile());
    const result = await createIncidentReport(form);
    expect(result).toMatchObject({
      success: true,
      reportId,
      uploadedCount: 0,
      failedPhotoIndexes: [0],
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_UPSTREAM");
  });

  it("does not hide a saved report when cache invalidation fails", async () => {
    dependencies.createClient.mockResolvedValue(
      queryClient([reply(assignmentRecord()), reply(reportRecord())]).client,
    );
    dependencies.revalidatePath.mockImplementation(() => {
      throw new Error("PRIVATE_UPSTREAM cache refresh");
    });
    const result = await createIncidentReport(createForm());
    expect(result).toMatchObject({
      success: true,
      reportId,
      uploadedCount: 0,
      failedPhotoIndexes: [],
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_UPSTREAM");
  });

  it.each(["assignment", "insert"])(
    "sanitizes an upstream %s error",
    async (stage) => {
      const error = reply(null, { message: "PRIVATE_UPSTREAM database error" });
      const transport = queryClient(
        stage === "assignment" ? [error] : [reply(assignmentRecord()), error],
      );
      dependencies.createClient.mockResolvedValue(transport.client);
      assertFailure(
        await createIncidentReport(createForm()),
        "service_unavailable",
      );
      expect(transport.uploads).toHaveLength(0);
    },
  );

  it("reverifies the profile and user client for every operation", async () => {
    const first = queryClient([
      reply(assignmentRecord()),
      reply(reportRecord()),
    ]);
    const second = queryClient([
      reply(assignmentRecord()),
      reply(reportRecord({ agent_id: otherAgentId })),
    ]);
    dependencies.requireProfile
      .mockResolvedValueOnce(agentProfile())
      .mockResolvedValueOnce(
        agentProfile({ id: otherAgentId, badgeNumber: "000002" }),
      );
    dependencies.createClient
      .mockResolvedValueOnce(first.client)
      .mockResolvedValueOnce(second.client);
    expect((await createIncidentReport(createForm())).success).toBe(true);
    expect((await createIncidentReport(createForm())).success).toBe(true);
    expect(second.queries[0].steps).toContainEqual({
      method: "eq",
      args: ["agent_id", otherAgentId],
    });
    expect(dependencies.requireProfile).toHaveBeenCalledTimes(2);
    expect(dependencies.createClient).toHaveBeenCalledTimes(2);
  });
});

describe("attachIncidentPhotos", () => {
  it("refuses metadata spoofing in the retry form before reading a report", async () => {
    const form = new FormData();
    form.append("photos", photoFile());
    form.append("uploaded_by", otherAgentId);
    assertFailure(await attachIncidentPhotos(reportId, form), "invalid_input");
    expect(dependencies.createClient).not.toHaveBeenCalled();
  });

  it.each([
    { label: "missing report", row: null },
    { label: "foreign author", row: { id: reportId, agent_id: otherAgentId } },
    { label: "foreign report", row: { id: otherAgentId, agent_id: agentId } },
  ])("does not upload to a $label", async ({ row }) => {
    const transport = queryClient([reply(row)]);
    dependencies.createClient.mockResolvedValue(transport.client);
    const form = new FormData();
    form.append("photos", photoFile());
    assertFailure(await attachIncidentPhotos(reportId, form), "invalid_input");
    expect(transport.uploads).toHaveLength(0);
    expect(transport.queries[0].steps).toEqual(
      expect.arrayContaining([
        { method: "eq", args: ["id", reportId] },
        { method: "eq", args: ["agent_id", agentId] },
      ]),
    );
  });

  it("sanitizes ownership lookup failures", async () => {
    dependencies.createClient.mockResolvedValue(
      queryClient([reply(null, { message: "PRIVATE_UPSTREAM lookup" })]).client,
    );
    assertFailure(
      await attachIncidentPhotos(reportId, new FormData()),
      "service_unavailable",
    );
  });
});

describe("loadMoreIncidentReports", () => {
  it("passes only the stable pagination tuple and uses authorized photo proxy routes", async () => {
    const transport = queryClient([
      reply({
        reports: [pageRecord({ photos: [{ id: photoId }] })],
        has_more: true,
      }),
    ]);
    dependencies.createClient.mockResolvedValue(transport.client);
    expect(
      await loadMoreIncidentReports({ id: reportId, createdAt: serverNow }),
    ).toMatchObject({
      success: true,
      page: {
        nextCursor: { id: reportId, createdAt: serverNow },
        reports: [
          {
            photos: [
              { id: photoId, src: `/agent/incidents/photos/${photoId}` },
            ],
          },
        ],
      },
    });
    expect(transport.queries[0]).toMatchObject({
      table: "rpc:read_own_incident_reports",
      payload: { before_created_at: serverNow, before_id: reportId },
    });
  });

  it("rejects an identity-bearing cursor before creating a client", async () => {
    const cursor = {
      id: reportId,
      createdAt: serverNow,
      agent_id: otherAgentId,
    };
    assertFailure(await loadMoreIncidentReports(cursor), "invalid_input");
    expect(dependencies.createClient).not.toHaveBeenCalled();
  });

  it("sanitizes RPC failures instead of claiming the next page is empty", async () => {
    dependencies.createClient.mockResolvedValue(
      queryClient([reply(null, { message: "PRIVATE_UPSTREAM rpc" })]).client,
    );
    assertFailure(
      await loadMoreIncidentReports({ id: reportId, createdAt: serverNow }),
      "service_unavailable",
    );
  });
});
