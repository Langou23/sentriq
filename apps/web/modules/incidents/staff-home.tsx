import "server-only";

import { Suspense } from "react";
import Link from "next/link";
import { AuthPageLoading } from "@/modules/auth/page-loading";
import { SignOutButton } from "@/modules/auth/sign-out-button";
import { getStaffIncidentDetail, getStaffIncidentPage } from "./staff-server";
import { StaffIncidentDetail } from "./staff-detail";
import { StaffIncidentPanel } from "./staff-panel";
import type { IncidentStaffRole, StaffIncidentQuery } from "./staff-types";

async function AdminListContent({
  query,
}: {
  query: Promise<StaffIncidentQuery>;
}) {
  const result = await getStaffIncidentPage(await query, "admin");
  return (
    <main className="min-h-svh bg-background px-4 py-6 text-foreground sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <header className="space-y-3">
          <p className="text-sm font-semibold text-muted-foreground">SentriQ</p>
          <h1 className="text-2xl font-semibold">
            Suivi des incidents
            <span
              lang="en"
              className="mt-1 block text-lg font-normal text-muted-foreground"
            >
              Incident follow-up
            </span>
          </h1>
          <Link
            href="/admin"
            className="inline-block min-h-11 py-3 text-sm underline underline-offset-4"
          >
            Retour à l’administration{" "}
            <span lang="en">/ Back to administration</span>
          </Link>
        </header>
        <StaffIncidentPanel result={result} basePath="/admin/incidents" />
        <SignOutButton />
      </div>
    </main>
  );
}

export function AdminIncidentsHome({
  query,
}: {
  query: Promise<StaffIncidentQuery>;
}) {
  return (
    <Suspense fallback={<AuthPageLoading />}>
      <AdminListContent query={query} />
    </Suspense>
  );
}

async function DetailContent({
  params,
  role,
}: {
  params: Promise<{ reportId: string }>;
  role: IncidentStaffRole;
}) {
  const result = await getStaffIncidentDetail((await params).reportId, role);
  return (
    <StaffIncidentDetail
      result={result}
      basePath={role === "admin" ? "/admin/incidents" : "/dispatch"}
    />
  );
}

export function StaffIncidentDetailHome({
  params,
  role,
}: {
  params: Promise<{ reportId: string }>;
  role: IncidentStaffRole;
}) {
  return (
    <Suspense fallback={<AuthPageLoading />}>
      <DetailContent params={params} role={role} />
    </Suspense>
  );
}
