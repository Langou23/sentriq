import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/modules/auth/server";
import type { AuthProfile } from "@/modules/auth";
import type {
  DispatchSession,
  DispatchTimekeepingResult,
} from "./dispatch-types";

const timestamp = z.iso.datetime({ offset: true });
const snapshotSchema = z.object({
  server_now: timestamp,
  day_start_at: timestamp,
  day_end_at: timestamp,
  sessions: z.array(
    z.object({
      id: z.uuid(),
      badge_number: z.string().regex(/^[0-9]+$/),
      first_name: z.string().nullable(),
      last_name: z.string().nullable(),
      site_name: z.string(),
      check_in_at: timestamp,
      check_out_at: timestamp.nullable(),
      check_in_within_radius: z.boolean().nullable(),
      check_out_within_radius: z.boolean().nullable(),
    }),
  ),
});

const unavailable = {
  success: false,
  message: {
    fr: "Impossible de charger les pointages. Actualisez la page pour réessayer.",
    en: "Unable to load timekeeping records. Reload the page to try again.",
  },
} as const;

// Public read-only interface for dispatch. The database rechecks the caller's role.
export async function getDispatchTimekeeping(): Promise<{
  profile: AuthProfile;
  result: DispatchTimekeepingResult;
}> {
  const profile = await requireProfile("supervisor");

  try {
    const client = await createClient();
    const { data, error } = await client.rpc("read_dispatch_timekeeping");
    if (error) return { profile, result: unavailable };
    const snapshot = snapshotSchema.safeParse(data);
    if (!snapshot.success) return { profile, result: unavailable };

    const { server_now, day_start_at, day_end_at, sessions } = snapshot.data;
    const start = Date.parse(day_start_at);
    const end = Date.parse(day_end_at);
    const now = Date.parse(server_now);
    if (!(start <= now && now < end)) return { profile, result: unavailable };

    const openSessions: DispatchSession[] = [];
    const todaySessions: DispatchSession[] = [];

    // Both lists are derived from one database snapshot, even at local midnight.
    for (const row of sessions) {
      const session: DispatchSession = {
        id: row.id,
        agentName:
          [row.first_name?.trim(), row.last_name?.trim()]
            .filter(Boolean)
            .join(" ") || row.badge_number,
        badgeNumber: row.badge_number,
        siteName: row.site_name,
        checkInAt: row.check_in_at,
        checkOutAt: row.check_out_at,
        checkInWithinRadius: row.check_in_within_radius,
        checkOutWithinRadius: row.check_out_within_radius,
      };
      if (session.checkOutAt === null) openSessions.push(session);
      if (
        Date.parse(session.checkInAt) < end &&
        (session.checkOutAt === null || Date.parse(session.checkOutAt) >= start)
      ) {
        todaySessions.push(session);
      }
    }

    return {
      profile,
      result: {
        success: true,
        data: { openSessions, todaySessions, serverNow: server_now },
      },
    };
  } catch {
    // Never expose database errors or treat a failed load as an empty day.
    return { profile, result: unavailable };
  }
}
