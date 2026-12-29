import type { IncidentStatus } from "./types";

type FollowingStatus = Exclude<IncidentStatus, "ouvert">;
const nextStatuses: Record<IncidentStatus, FollowingStatus | null> = {
  ouvert: "en_cours",
  en_cours: "resolu",
  resolu: "ferme",
  ferme: null,
};

export function nextIncidentStatus(
  status: IncidentStatus,
): FollowingStatus | null {
  return nextStatuses[status];
}
