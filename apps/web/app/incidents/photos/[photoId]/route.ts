import { getStaffIncidentPhotoResponse } from "@/modules/incidents/staff-photo-server";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ photoId: string }> },
) {
  return getStaffIncidentPhotoResponse((await params).photoId);
}
