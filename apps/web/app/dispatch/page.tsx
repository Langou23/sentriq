import type { Metadata } from "next";
import { DispatchHome } from "@/modules/dispatch/home";
import type { StaffIncidentQuery } from "@/modules/incidents/staff-types";

export const metadata: Metadata = {
  title: "Tableau dispatch / Dispatch dashboard — SentriQ",
};

export default function DispatchPage({
  searchParams,
}: {
  searchParams: Promise<StaffIncidentQuery>;
}) {
  return <DispatchHome query={searchParams} />;
}
