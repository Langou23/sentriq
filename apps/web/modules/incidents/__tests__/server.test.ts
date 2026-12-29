import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAgentIncidentWorkspace } from "../server";
import type { IncidentWorkspaceResult } from "../types";
import {
  agentId,
  agentProfile,
  assignmentId,
  assignmentRecord,
  otherAgentId,
  pageRecord,
  queryClient,
  reply,
  reportId,
  siteId,
  type QueryReply,
} from "./query-client";

const dependencies = vi.hoisted(() => ({
  createClient: vi.fn(),
  requireProfile: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: dependencies.createClient,
}));
vi.mock("@/modules/auth/server", () => ({
  requireProfile: dependencies.requireProfile,
}));

function workspaceClient(
  options: { assignments?: QueryReply; page?: QueryReply } = {},
) {
  const transport = queryClient((query) => {
    if (query.table === "assignments")
      return options.assignments ?? reply([assignmentRecord()]);
    if (query.table === "rpc:read_own_incident_reports")
      return (
        options.page ?? reply({ reports: [pageRecord()], has_more: false })
      );
    throw new Error(`Unexpected incident workspace query to ${query.table}`);
  });
  dependencies.createClient.mockResolvedValue(transport.client);
  return transport;
}

function assertUnavailable(result: IncidentWorkspaceResult): void {
  expect(result.success).toBe(false);
  if (result.success) throw new Error("Expected a workspace load failure.");
  expect(result.message.fr.trim()).not.toBe("");
  expect(result.message.en.trim()).not.toBe("");
  expect(result.message.fr).not.toBe(result.message.en);
  expect(result).not.toHaveProperty("choices");
  expect(result).not.toHaveProperty("page");
  expect(JSON.stringify(result)).not.toContain("PRIVATE_UPSTREAM");
}

beforeEach(() => {
  vi.resetAllMocks();
  dependencies.requireProfile.mockResolvedValue(agentProfile());
});

describe("getAgentIncidentWorkspace", () => {
  it("requires the active-agent guard before creating a Supabase client", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    dependencies.requireProfile.mockRejectedValue(redirect);
    await expect(getAgentIncidentWorkspace()).rejects.toBe(redirect);
    expect(dependencies.requireProfile).toHaveBeenCalledExactlyOnceWith(
      "agent",
    );
    expect(dependencies.createClient).not.toHaveBeenCalled();
  });

  it("returns active assignment choices and maps incident enums and author-owned history", async () => {
    const transport = workspaceClient();
    const result = await getAgentIncidentWorkspace();
    expect(result).toMatchObject({
      success: true,
      choices: [{ assignmentId, name: "Assigned test site", address: null }],
      page: {
        reports: [
          {
            id: reportId,
            siteName: "Assigned test site",
            category: "intrusion",
            severity: "modere",
            status: "ouvert",
          },
        ],
        nextCursor: null,
      },
    });
    const assignmentQuery = transport.queries.find(
      (query) => query.table === "assignments",
    );
    expect(assignmentQuery?.steps).toEqual(
      expect.arrayContaining([
        { method: "eq", args: ["agent_id", agentId] },
        { method: "eq", args: ["is_active", true] },
        { method: "eq", args: ["site.is_active", true] },
      ]),
    );
    expect(
      transport.queries.find((query) => query.table.startsWith("rpc:"))
        ?.payload,
    ).toEqual({ before_created_at: null, before_id: null });
  });

  it("returns a valid empty state only when both reads succeed", async () => {
    workspaceClient({
      assignments: reply([]),
      page: reply({ reports: [], has_more: false }),
    });
    expect(await getAgentIncidentWorkspace()).toEqual({
      success: true,
      choices: [],
      page: { reports: [], nextCursor: null },
    });
  });

  it("deduplicates repeated assignments to the same active site", async () => {
    workspaceClient({
      assignments: reply([
        assignmentRecord(),
        assignmentRecord({ id: otherAgentId }),
      ]),
    });
    const result = await getAgentIncidentWorkspace();
    expect(result.success).toBe(true);
    if (!result.success) throw new Error("Expected active assignment choices.");
    expect(result.choices).toHaveLength(1);
    expect(result.choices[0].name).toBe("Assigned test site");
    expect(result.choices[0]).not.toHaveProperty("siteId");
  });

  it.each([
    {
      label: "assignment query error",
      assignments: reply(null, { message: "PRIVATE_UPSTREAM assignment" }),
    },
    {
      label: "history RPC error",
      page: reply(null, { message: "PRIVATE_UPSTREAM rpc" }),
    },
    {
      label: "invalid assignment UUID",
      assignments: reply([assignmentRecord({ id: "not-a-uuid" })]),
    },
    {
      label: "mismatched site identity",
      assignments: reply([assignmentRecord({ site_id: otherAgentId })]),
    },
    {
      label: "inactive assigned site",
      assignments: reply([
        assignmentRecord({
          site: {
            id: siteId,
            name: "Inactive site",
            address: null,
            is_active: false,
          },
        }),
      ]),
    },
    {
      label: "unknown severity",
      page: reply({
        reports: [pageRecord({ severity: "unexpected" })],
        has_more: false,
      }),
    },
    {
      label: "invalid photo id",
      page: reply({
        reports: [pageRecord({ photos: [{ id: "invalid" }] })],
        has_more: false,
      }),
    },
    {
      label: "empty page claiming more results",
      page: reply({ reports: [], has_more: true }),
    },
    {
      label: "oversized RPC page",
      page: reply({
        reports: Array.from({ length: 21 }, () => pageRecord()),
        has_more: true,
      }),
    },
  ])(
    "fails safely for $label without pretending there are no assignments or reports",
    async ({ assignments, page }) => {
      workspaceClient({ assignments, page });
      assertUnavailable(await getAgentIncidentWorkspace());
    },
  );

  it("sanitizes configuration failures without leaking diagnostics", async () => {
    dependencies.createClient.mockRejectedValue(
      new Error("PRIVATE_UPSTREAM credentials"),
    );
    assertUnavailable(await getAgentIncidentWorkspace());
  });

  it("does not reuse a prior user's choices or history across requests", async () => {
    const first = workspaceClient();
    const second = workspaceClient({
      assignments: reply([]),
      page: reply({ reports: [], has_more: false }),
    });
    dependencies.requireProfile
      .mockResolvedValueOnce(agentProfile())
      .mockResolvedValueOnce(
        agentProfile({ id: otherAgentId, badgeNumber: "000002" }),
      );
    dependencies.createClient
      .mockReset()
      .mockResolvedValueOnce(first.client)
      .mockResolvedValueOnce(second.client);
    const previous = await getAgentIncidentWorkspace();
    expect(previous.success).toBe(true);
    expect(await getAgentIncidentWorkspace()).toEqual({
      success: true,
      choices: [],
      page: { reports: [], nextCursor: null },
    });
    expect(
      second.queries.find((query) => query.table === "assignments")?.steps,
    ).toContainEqual({ method: "eq", args: ["agent_id", otherAgentId] });
    expect(dependencies.requireProfile).toHaveBeenCalledTimes(2);
    expect(dependencies.createClient).toHaveBeenCalledTimes(2);
  });
});
