import type { AuthMessage } from "@/modules/auth";

export const TIMEKEEPING_TIME_ZONE = "America/Toronto";

export type DispatchSession = {
  id: string;
  agentName: string;
  badgeNumber: string;
  siteName: string;
  checkInAt: string;
  checkOutAt: string | null;
  checkInWithinRadius: boolean | null;
  checkOutWithinRadius: boolean | null;
};

export type DispatchTimekeepingResult =
  | {
      success: true;
      data: {
        openSessions: readonly DispatchSession[];
        todaySessions: readonly DispatchSession[];
        serverNow: string;
      };
    }
  | { success: false; message: AuthMessage };
