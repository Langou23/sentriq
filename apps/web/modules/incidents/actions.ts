"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/modules/auth/server";
import { resolveActiveAssignmentSite } from "@/modules/timekeeping/site-choices";
import { incidentFailure } from "./errors";
import { ownsIncidentReport, readIncidentPage } from "./repository";
import {
  validateIncidentForm,
  validateIncidentPhotos,
  type ValidatedPhoto,
} from "./validation";
import type {
  IncidentCursor,
  IncidentPageResult,
  IncidentSubmissionResult,
} from "./types";

type UserClient = Awaited<ReturnType<typeof createClient>>;

async function attachPhotos(
  client: UserClient,
  reportId: string,
  photos: ValidatedPhoto[],
): Promise<IncidentSubmissionResult> {
  const failedPhotoIndexes: number[] = [];
  let uploadedCount = 0;
  for (const [index, photo] of photos.entries()) {
    try {
      const path = `${reportId}/${randomUUID()}.${photo.extension}`;
      const upload = await client.storage
        .from("incident-photos")
        .upload(path, photo.bytes, {
          contentType: photo.contentType,
          upsert: false,
          cacheControl: "0",
        });
      if (upload.error) {
        failedPhotoIndexes.push(index);
        continue;
      }
      const metadata = await client
        .from("incident_photos")
        .insert({ report_id: reportId, storage_path: path })
        .select("id")
        .single();
      if (
        metadata.error ||
        !z.object({ id: z.uuid() }).safeParse(metadata.data).success
      ) {
        failedPhotoIndexes.push(index);
        continue;
      }
      uploadedCount += 1;
    } catch {
      failedPhotoIndexes.push(index);
    }
  }
  try {
    revalidatePath("/agent");
  } catch {
    // A cache refresh failure cannot undo a saved report or make creation retryable.
  }
  return {
    success: true,
    reportId,
    uploadedCount,
    failedPhotoIndexes,
    message: failedPhotoIndexes.length
      ? incidentFailure("upload_failed").message
      : {
          fr: "Votre rapport et ses photos ont été enregistrés.",
          en: "Your report and its photos have been saved.",
        },
  };
}

export async function createIncidentReport(
  formData: FormData,
): Promise<IncidentSubmissionResult> {
  const profile = await requireProfile("agent");
  try {
    if (!(formData instanceof FormData))
      return incidentFailure("invalid_input");
    const parsed = await validateIncidentForm(formData);
    if (!parsed.success) return parsed;
    const client = await createClient({ requireCookieWrites: true });
    const siteId = await resolveActiveAssignmentSite(
      client,
      profile.id,
      parsed.data.assignmentId,
    );
    if (!siteId) return incidentFailure("not_assigned");
    // Identity and the optional work session are derived in the database, never from form fields.
    const { data, error } = await client
      .from("incident_reports")
      .insert({
        site_id: siteId,
        title: parsed.data.title,
        category: parsed.data.category,
        severity: parsed.data.severity,
        description: parsed.data.description,
      })
      .select("id,agent_id,site_id")
      .single();
    if (error) return incidentFailure("service_unavailable");
    const report = z
      .object({ id: z.uuid(), agent_id: z.uuid(), site_id: z.uuid() })
      .safeParse(data);
    if (
      !report.success ||
      report.data.agent_id !== profile.id ||
      report.data.site_id !== siteId
    )
      return incidentFailure("service_unavailable");
    return await attachPhotos(client, report.data.id, parsed.photos);
  } catch {
    return incidentFailure("service_unavailable");
  }
}

export async function attachIncidentPhotos(
  reportId: string,
  formData: FormData,
): Promise<IncidentSubmissionResult> {
  const profile = await requireProfile("agent");
  try {
    if (
      !z.uuid().safeParse(reportId).success ||
      !(formData instanceof FormData)
    )
      return incidentFailure("invalid_input");
    for (const key of formData.keys())
      if (key !== "photos") return incidentFailure("invalid_input");
    const parsed = await validateIncidentPhotos(formData);
    if (!parsed.success) return parsed;
    const client = await createClient({ requireCookieWrites: true });
    if (!(await ownsIncidentReport(client, profile.id, reportId)))
      return incidentFailure("invalid_input");
    return await attachPhotos(client, reportId, parsed.photos);
  } catch {
    return incidentFailure("service_unavailable");
  }
}

export async function loadMoreIncidentReports(
  cursor: IncidentCursor,
): Promise<IncidentPageResult> {
  await requireProfile("agent");
  try {
    const parsed = z
      .object({ createdAt: z.iso.datetime({ offset: true }), id: z.uuid() })
      .strict()
      .safeParse(cursor);
    if (!parsed.success) return incidentFailure("invalid_input");
    return {
      success: true,
      page: await readIncidentPage(await createClient(), parsed.data),
    };
  } catch {
    return incidentFailure("service_unavailable");
  }
}
