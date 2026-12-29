import "server-only";

import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import {
  incidentCategories,
  incidentSeverities,
  incidentStatuses,
} from "./types";
import type {
  StaffIncidentAgent,
  StaffIncidentCursor,
  StaffIncidentDetail,
  StaffIncidentFilter,
  StaffIncidentPage,
  StaffIncidentSummary,
} from "./staff-types";

type UserClient = Awaited<ReturnType<typeof createClient>>;
const timestamp = z.iso.datetime({ offset: true });
const personSchema = z.object({
  id: z.uuid(),
  badge_number: z.string().regex(/^[0-9]+$/),
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
});
const summarySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  category: z.enum(incidentCategories),
  severity: z.enum(incidentSeverities),
  status: z.enum(incidentStatuses),
  occurred_at: timestamp,
  created_at: timestamp,
  agent: personSchema,
  site: z.object({ id: z.uuid(), name: z.string() }),
  work_session: z
    .object({
      id: z.uuid(),
      check_in_at: timestamp,
      check_out_at: timestamp.nullable(),
    })
    .nullable(),
  photo_count: z.number().int().nonnegative(),
});
const detailSchema = summarySchema.extend({
  description: z.string(),
  updated_at: timestamp,
  site: z.object({
    id: z.uuid(),
    name: z.string(),
    address: z.string().nullable(),
  }),
  photos: z.array(
    z.object({
      id: z.uuid(),
      created_at: timestamp,
      uploaded_by: personSchema,
    }),
  ),
});

function person(row: z.infer<typeof personSchema>): StaffIncidentAgent {
  return {
    id: row.id,
    badgeNumber: row.badge_number,
    name:
      [row.first_name?.trim(), row.last_name?.trim()]
        .filter(Boolean)
        .join(" ") || row.badge_number,
  };
}

function summary(row: z.infer<typeof summarySchema>): StaffIncidentSummary {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    severity: row.severity,
    status: row.status,
    occurredAt: row.occurred_at,
    createdAt: row.created_at,
    agent: person(row.agent),
    site: row.site,
    workSession: row.work_session
      ? {
          id: row.work_session.id,
          checkInAt: row.work_session.check_in_at,
          checkOutAt: row.work_session.check_out_at,
        }
      : null,
    photoCount: row.photo_count,
  };
}

export async function readStaffIncidentPage(
  client: UserClient,
  filter: StaffIncidentFilter,
  cursor: StaffIncidentCursor | null,
): Promise<StaffIncidentPage> {
  const { data, error } = await client.rpc("read_staff_incident_reports", {
    status_filter: filter === "all" ? null : filter,
    before_occurred_at: cursor?.occurredAt ?? null,
    before_id: cursor?.id ?? null,
  });
  if (error) throw new Error("Staff incident history is unavailable.");
  const page = z
    .object({
      has_more: z.boolean(),
      reports: z.array(summarySchema).max(20),
    })
    .parse(data);
  if (filter !== "all" && page.reports.some((row) => row.status !== filter))
    throw new Error("Unexpected incident filter result.");
  const last = page.reports.at(-1);
  if (page.has_more && !last) throw new Error("Invalid incident cursor.");
  return {
    reports: page.reports.map(summary),
    nextCursor:
      page.has_more && last
        ? { occurredAt: last.occurred_at, id: last.id }
        : null,
  };
}

export async function readStaffIncidentDetail(
  client: UserClient,
  reportId: string,
): Promise<StaffIncidentDetail | null> {
  const { data, error } = await client.rpc("read_staff_incident_report", {
    report_id: reportId,
  });
  if (error) throw new Error("Staff incident detail is unavailable.");
  const { report } = z.object({ report: detailSchema.nullable() }).parse(data);
  if (!report) return null;
  if (report.id !== reportId) throw new Error("Unexpected incident identity.");
  return {
    ...summary(report),
    description: report.description,
    updatedAt: report.updated_at,
    site: report.site,
    photos: report.photos.map((photo) => ({
      id: photo.id,
      src: `/incidents/photos/${photo.id}`,
      createdAt: photo.created_at,
      uploadedBy: person(photo.uploaded_by),
    })),
  };
}
