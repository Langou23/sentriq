import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/modules/auth/server";
import { ownsIncidentReport } from "./repository";
import { MAX_PHOTO_BYTES, PHOTO_MIME_TYPES } from "./types";

// Public HTTP adapter. No Storage key or expiring bearer URL is exposed to the browser.
export async function getIncidentPhotoResponse(
  photoId: string,
): Promise<Response> {
  const profile = await requireProfile("agent");
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  try {
    if (!z.uuid().safeParse(photoId).success)
      return new Response(null, { status: 404, headers });
    const client = await createClient();
    const { data, error } = await client
      .from("incident_photos")
      .select("id,report_id,storage_path")
      .eq("id", photoId)
      .maybeSingle();
    const parsed = z
      .object({ id: z.uuid(), report_id: z.uuid(), storage_path: z.string() })
      .safeParse(data);
    if (
      error ||
      !parsed.success ||
      parsed.data.id !== photoId ||
      !parsed.data.storage_path.startsWith(`${parsed.data.report_id}/`) ||
      !(await ownsIncidentReport(client, profile.id, parsed.data.report_id))
    )
      return new Response(null, { status: 404, headers });
    const download = await client.storage
      .from("incident-photos")
      .download(parsed.data.storage_path);
    if (
      download.error ||
      !download.data ||
      download.data.size > MAX_PHOTO_BYTES ||
      !PHOTO_MIME_TYPES.includes(
        download.data.type as (typeof PHOTO_MIME_TYPES)[number],
      )
    )
      return new Response(null, { status: 404, headers });
    return new Response(download.data, {
      headers: { ...headers, "Content-Type": download.data.type },
    });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
