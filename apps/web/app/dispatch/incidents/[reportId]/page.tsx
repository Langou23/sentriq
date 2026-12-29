import type { Metadata } from "next";
import { StaffIncidentDetailHome } from "@/modules/incidents/staff-home";

export const metadata: Metadata = {
  title: "Rapport d’incident / Incident report — SentriQ",
};

export default function DispatchIncidentPage({
  params,
}: {
  params: Promise<{ reportId: string }>;
}) {
  return <StaffIncidentDetailHome params={params} role="supervisor" />;
}
