import "server-only";

import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";
import {
  incidentCategories,
  incidentSeverities,
  incidentStatuses,
  type IncidentCursor,
  type IncidentPage,
} from "./types";

type UserClient = Awaited<ReturnType<typeof createClient>>;
const timestamp = z.iso.datetime({ offset: true });
const pageSchema = z.object({
  has_more: z.boolean(),
  reports: z
    .array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        description: z.string(),
        site_name: z.string(),
        category: z.enum(incidentCategories),
        severity: z.enum(incidentSeverities),
        status: z.enum(incidentStatuses),
        occurred_at: timestamp,
        created_at: timestamp,
        photos: z.array(z.object({ id: z.uuid() })),
      }),
    )
    .max(20),
});

export async function readIncidentPage(
  client: UserClient,
  cursor: IncidentCursor | null,
): Promise<IncidentPage> {
  const { data, error } = await client.rpc("read_own_incident_reports", {
    before_created_at: cursor?.createdAt ?? null,
    before_id: cursor?.id ?? null,
  });
  if (error) throw new Error("Incident history is unavailable.");
  const parsed = pageSchema.parse(data);
  const last = parsed.reports.at(-1);
  if (parsed.has_more && !last)
    throw new Error("Invalid incident history cursor.");
  return {
    reports: parsed.reports.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      siteName: row.site_name,
      category: row.category,
      severity: row.severity,
      status: row.status,
      occurredAt: row.occurred_at,
      createdAt: row.created_at,
      photos: row.photos.map((photo) => ({
        id: photo.id,
        src: `/agent/incidents/photos/${photo.id}`,
      })),
    })),
    nextCursor:
      parsed.has_more && last
        ? { createdAt: last.created_at, id: last.id }
        : null,
  };
}

export async function ownsIncidentReport(
  client: UserClient,
  agentId: string,
  reportId: string,
): Promise<boolean> {
  const { data, error } = await client
    .from("incident_reports")
    .select("id,agent_id")
    .eq("id", reportId)
    .eq("agent_id", agentId)
    .maybeSingle();
  if (error) throw new Error("Incident report is unavailable.");
  if (data === null) return false;
  const row = z.object({ id: z.uuid(), agent_id: z.uuid() }).parse(data);
  return row.id === reportId && row.agent_id === agentId;
}
