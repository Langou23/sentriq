import { getIncidentPhotoResponse } from "@/modules/incidents/photo-server";

export async function GET(
  _request: Request,
  context: { params: Promise<{ photoId: string }> },
) {
  const { photoId } = await context.params;
  return getIncidentPhotoResponse(photoId);
}
