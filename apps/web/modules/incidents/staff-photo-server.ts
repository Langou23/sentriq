import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireIncidentStaff } from "./staff-access";
import { MAX_PHOTO_BYTES, PHOTO_MIME_TYPES } from "./types";

// Public HTTP adapter for staff. The existing agent-only photo route is unchanged.
export async function getStaffIncidentPhotoResponse(
  photoId: string,
): Promise<Response> {
  await requireIncidentStaff();
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  try {
    if (!z.uuid().safeParse(photoId).success)
      return new Response(null, { status: 404, headers });
    const client = await createClient();
    // Both metadata and Storage are independently protected by the user's RLS session.
    const { data, error } = await client
      .from("incident_photos")
      .select("id,report_id,storage_path")
      .eq("id", photoId)
      .maybeSingle();
    const photo = z
      .object({ id: z.uuid(), report_id: z.uuid(), storage_path: z.string() })
      .safeParse(data);
    if (
      error ||
      !photo.success ||
      photo.data.id !== photoId ||
      !photo.data.storage_path.startsWith(`${photo.data.report_id}/`)
    )
      return new Response(null, { status: 404, headers });
    const { data: blob, error: downloadError } = await client.storage
      .from("incident-photos")
      .download(photo.data.storage_path);
    if (
      downloadError ||
      !blob ||
      blob.size > MAX_PHOTO_BYTES ||
      !PHOTO_MIME_TYPES.includes(blob.type as (typeof PHOTO_MIME_TYPES)[number])
    )
      return new Response(null, { status: 404, headers });
    return new Response(blob, {
      headers: { ...headers, "Content-Type": blob.type },
    });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
