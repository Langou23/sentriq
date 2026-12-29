"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { incidentStatuses } from "./types";
import { requireIncidentStaff } from "./staff-access";
import { nextIncidentStatus } from "./staff-status";
import type { StaffIncidentStatusResult } from "./staff-types";

const inputSchema = z
  .object({
    reportId: z.uuid(),
    expectedStatus: z.enum(incidentStatuses),
  })
  .strict();

function statusFailure(
  code: "invalid_input" | "conflict" | "unavailable",
): StaffIncidentStatusResult {
  const messages = {
    invalid_input: {
      fr: "Changement de statut invalide. Actualisez le rapport.",
      en: "Invalid status change. Reload the report.",
    },
    conflict: {
      fr: "Ce rapport a changé ou n’est plus accessible. Actualisez avant de réessayer.",
      en: "This report changed or is no longer accessible. Reload before trying again.",
    },
    unavailable: {
      fr: "Impossible de confirmer le changement. Actualisez le rapport avant de réessayer.",
      en: "Unable to confirm the change. Reload the report before trying again.",
    },
  };
  return { success: false, code, message: messages[code] };
}

export async function advanceIncidentStatus(
  input: unknown,
): Promise<StaffIncidentStatusResult> {
  // Keep authentication redirects outside the operational error boundary.
  await requireIncidentStaff();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return statusFailure("invalid_input");
  const nextStatus = nextIncidentStatus(parsed.data.expectedStatus);
  if (!nextStatus) return statusFailure("invalid_input");
  try {
    const client = await createClient({ requireCookieWrites: true });
    const { data, error } = await client
      .from("incident_reports")
      .update({ status: nextStatus })
      .eq("id", parsed.data.reportId)
      .eq("status", parsed.data.expectedStatus)
      .select("id,status,updated_at")
      .maybeSingle();
    if (error) {
      if (error.code === "23514" || error.code === "40001")
        return statusFailure("conflict");
      return statusFailure("unavailable");
    }
    if (data === null) return statusFailure("conflict");
    const updated = z
      .object({
        id: z.uuid(),
        status: z.enum(incidentStatuses),
        updated_at: z.iso.datetime({ offset: true }),
      })
      .safeParse(data);
    if (
      !updated.success ||
      updated.data.id !== parsed.data.reportId ||
      updated.data.status !== nextStatus
    )
      return statusFailure("unavailable");
    try {
      for (const path of [
        "/dispatch",
        "/admin/incidents",
        "/agent",
        `/dispatch/incidents/${parsed.data.reportId}`,
        `/admin/incidents/${parsed.data.reportId}`,
      ])
        revalidatePath(path);
    } catch {
      // Cache invalidation cannot undo a successfully persisted status change.
    }
    return {
      success: true,
      status: updated.data.status,
      updatedAt: updated.data.updated_at,
      message: {
        fr: "Le statut du rapport a été mis à jour.",
        en: "The report status has been updated.",
      },
    };
  } catch {
    return statusFailure("unavailable");
  }
}
