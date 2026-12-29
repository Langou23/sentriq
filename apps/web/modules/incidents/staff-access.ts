import "server-only";

import { redirect } from "next/navigation";
import { requireProfile } from "@/modules/auth/server";
import type { IncidentStaffRole } from "./staff-types";

// Recheck the active database profile for every read, action, and photo request.
export async function requireIncidentStaff(expectedRole?: IncidentStaffRole) {
  const profile = await requireProfile(expectedRole);
  if (profile.role !== "supervisor" && profile.role !== "admin")
    redirect("/agent");
  return profile;
}
