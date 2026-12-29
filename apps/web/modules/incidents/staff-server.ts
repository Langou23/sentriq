import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { incidentStatuses } from "./types";
import { requireIncidentStaff } from "./staff-access";
import {
  readStaffIncidentDetail,
  readStaffIncidentPage,
} from "./staff-repository";
import type {
  IncidentStaffRole,
  StaffIncidentDetailResult,
  StaffIncidentPageResult,
  StaffIncidentQuery,
} from "./staff-types";

const querySchema = z
  .object({
    status: z.enum(["all", ...incidentStatuses]).default("all"),
    beforeOccurredAt: z.iso.datetime({ offset: true }).optional(),
    beforeId: z.uuid().optional(),
  })
  .refine(
    (value) => Boolean(value.beforeOccurredAt) === Boolean(value.beforeId),
  );

export async function getStaffIncidentPage(
  query: StaffIncidentQuery,
  role: IncidentStaffRole,
): Promise<StaffIncidentPageResult> {
  await requireIncidentStaff(role);
  const parsed = querySchema.safeParse({
    status: query.status,
    beforeOccurredAt: query.beforeOccurredAt,
    beforeId: query.beforeId,
  });
  if (!parsed.success)
    return {
      success: false,
      message: {
        fr: "Filtre ou pagination invalide. Choisissez un statut pour recommencer.",
        en: "Invalid filter or pagination. Choose a status to start again.",
      },
    };
  try {
    const cursor =
      parsed.data.beforeOccurredAt && parsed.data.beforeId
        ? { occurredAt: parsed.data.beforeOccurredAt, id: parsed.data.beforeId }
        : null;
    return {
      success: true,
      filter: parsed.data.status,
      page: await readStaffIncidentPage(
        await createClient(),
        parsed.data.status,
        cursor,
      ),
    };
  } catch {
    return {
      success: false,
      message: {
        fr: "Impossible de charger les incidents. Actualisez la page pour réessayer.",
        en: "Unable to load incidents. Reload the page to try again.",
      },
    };
  }
}

export async function getStaffIncidentDetail(
  reportId: string,
  role: IncidentStaffRole,
): Promise<StaffIncidentDetailResult> {
  await requireIncidentStaff(role);
  const missing: StaffIncidentDetailResult = {
    success: false,
    code: "not_found",
    message: {
      fr: "Ce rapport est introuvable ou n’est plus accessible.",
      en: "This report could not be found or is no longer accessible.",
    },
  };
  if (!z.uuid().safeParse(reportId).success) return missing;
  try {
    const report = await readStaffIncidentDetail(
      await createClient(),
      reportId,
    );
    return report ? { success: true, report } : missing;
  } catch {
    return {
      success: false,
      code: "unavailable",
      message: {
        fr: "Impossible de charger ce rapport. Actualisez la page pour réessayer.",
        en: "Unable to load this report. Reload the page to try again.",
      },
    };
  }
}
