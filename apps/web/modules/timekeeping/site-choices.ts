import "server-only";

import { z } from "zod";
import type { createClient } from "@/lib/supabase/server";

type UserClient = Awaited<ReturnType<typeof createClient>>;
const columns = "id,site_id,site:sites!inner(id,name,address,is_active)";
const choiceSchema = z.object({
  id: z.uuid(),
  site_id: z.uuid(),
  site: z.object({
    id: z.uuid(),
    name: z.string(),
    address: z.string().nullable(),
    is_active: z.literal(true),
  }),
});

// Public read-only interface: consumers select an assignment, never a trusted site ID.
export async function readActiveSiteChoices(
  client: UserClient,
  agentId: string,
) {
  const { data, error } = await client
    .from("assignments")
    .select(columns)
    .eq("agent_id", agentId)
    .eq("is_active", true)
    .eq("site.is_active", true)
    .order("id");
  if (error) throw new Error("Active assignments are unavailable.");
  const rows = z.array(choiceSchema).parse(data);
  if (rows.some((row) => row.site_id !== row.site.id))
    throw new Error("Invalid assignment site.");
  return [
    ...new Map(
      rows.map((row) => [
        row.site_id,
        {
          assignmentId: row.id,
          name: row.site.name,
          address: row.site.address,
        },
      ]),
    ).values(),
  ];
}

export async function resolveActiveAssignmentSite(
  client: UserClient,
  agentId: string,
  assignmentId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from("assignments")
    .select(columns)
    .eq("id", assignmentId)
    .eq("agent_id", agentId)
    .eq("is_active", true)
    .eq("site.is_active", true)
    .maybeSingle();
  if (error) throw new Error("Active assignment is unavailable.");
  if (data === null) return null;
  const row = choiceSchema.parse(data);
  if (row.id !== assignmentId || row.site_id !== row.site.id)
    throw new Error("Invalid assignment site.");
  return row.site_id;
}
