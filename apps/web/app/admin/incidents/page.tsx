import type { Metadata } from "next";
import { AdminIncidentsHome } from "@/modules/incidents/staff-home";
import type { StaffIncidentQuery } from "@/modules/incidents/staff-types";

export const metadata: Metadata = {
  title: "Suivi des incidents / Incident follow-up — SentriQ",
};

export default function AdminIncidentsPage({
  searchParams,
}: {
  searchParams: Promise<StaffIncidentQuery>;
}) {
  return <AdminIncidentsHome query={searchParams} />;
}
