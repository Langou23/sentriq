import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDispatchTimekeeping } from "../dispatch-server";

const dependencies = vi.hoisted(() => ({
  createClient: vi.fn(),
  requireProfile: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: dependencies.createClient,
}));
vi.mock("@/modules/auth/server", () => ({
  requireProfile: dependencies.requireProfile,
}));

const snapshot = {
  server_now: "2026-03-08T16:00:00+00:00",
  day_start_at: "2026-03-08T05:00:00+00:00",
  day_end_at: "2026-03-09T04:00:00+00:00",
};

function row(number: number, start: string, end: string | null) {
  return {
    id: `90000000-0000-4000-8000-${String(number).padStart(12, "0")}`,
    badge_number: "000001",
    first_name: " Alex ",
    last_name: "Roy",
    site_name: "Demo archived site",
    check_in_at: start,
    check_out_at: end,
    check_in_within_radius: false,
    check_out_within_radius: end ? true : null,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  dependencies.requireProfile.mockResolvedValue({ role: "supervisor" });
  dependencies.createClient.mockResolvedValue({ rpc: dependencies.rpc });
});

describe("getDispatchTimekeeping", () => {
  it("stops before any timekeeping read when the supervisor guard redirects", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    dependencies.requireProfile.mockRejectedValue(redirect);
    await expect(getDispatchTimekeeping()).rejects.toBe(redirect);
    expect(dependencies.requireProfile).toHaveBeenCalledExactlyOnceWith(
      "supervisor",
    );
    expect(dependencies.createClient).not.toHaveBeenCalled();
  });

  it("keeps overnight open shifts and includes midnight checkouts in the Quebec day", async () => {
    const open = row(1, "2026-03-07T21:00:00Z", null);
    const midnight = row(2, "2026-03-07T20:00:00Z", snapshot.day_start_at);
    const expired = row(3, "2026-03-07T19:00:00Z", "2026-03-08T04:59:59.999Z");
    dependencies.rpc.mockResolvedValue({
      data: { ...snapshot, sessions: [open, midnight, expired] },
      error: null,
    });

    const { result } = await getDispatchTimekeeping();
    expect(dependencies.rpc).toHaveBeenCalledExactlyOnceWith(
      "read_dispatch_timekeeping",
    );
    if (!result.success) throw new Error("Expected a valid dispatch snapshot.");
    expect(result.data.serverNow).toBe(snapshot.server_now);
    expect(result.data.openSessions).toEqual([
      {
        id: open.id,
        agentName: "Alex Roy",
        badgeNumber: "000001",
        siteName: "Demo archived site",
        checkInAt: open.check_in_at,
        checkOutAt: null,
        checkInWithinRadius: false,
        checkOutWithinRadius: null,
      },
    ]);
    expect(result.data.todaySessions.map((session) => session.id)).toEqual([
      open.id,
      midnight.id,
    ]);
  });

  it("uses a numeric badge as the name when both profile names are blank", async () => {
    const open = {
      ...row(1, snapshot.day_start_at, null),
      first_name: "  ",
      last_name: null,
    };
    dependencies.rpc.mockResolvedValue({
      data: { ...snapshot, sessions: [open] },
      error: null,
    });
    const { result } = await getDispatchTimekeeping();
    if (!result.success) throw new Error("Expected a valid dispatch snapshot.");
    expect(result.data.openSessions[0]?.agentName).toBe("000001");
  });

  it("distinguishes an empty day from an RPC failure or invalid response", async () => {
    dependencies.rpc
      .mockResolvedValueOnce({
        data: { ...snapshot, sessions: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { message: "PRIVATE_UPSTREAM" },
      })
      .mockResolvedValueOnce({
        data: { ...snapshot, day_end_at: snapshot.day_start_at, sessions: [] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          ...snapshot,
          sessions: [
            { ...row(1, snapshot.day_start_at, null), check_in_at: "invalid" },
          ],
        },
        error: null,
      });

    expect((await getDispatchTimekeeping()).result).toEqual({
      success: true,
      data: {
        openSessions: [],
        todaySessions: [],
        serverNow: snapshot.server_now,
      },
    });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { result } = await getDispatchTimekeeping();
      expect(result.success).toBe(false);
      if (result.success) throw new Error("Expected a dispatch error.");
      expect(result.message.fr).not.toBe(result.message.en);
      expect(JSON.stringify(result)).not.toContain("PRIVATE_UPSTREAM");
    }
  });
});
