import "server-only";

import { Suspense } from "react";
import { AuthPageLoading } from "@/modules/auth/page-loading";
import { SignOutButton } from "@/modules/auth/sign-out-button";
import { getDispatchTimekeeping } from "@/modules/timekeeping/dispatch-server";
import { getStaffIncidentPage } from "@/modules/incidents/staff-server";
import { StaffIncidentPanel } from "@/modules/incidents/staff-panel";
import type { StaffIncidentQuery } from "@/modules/incidents/staff-types";
import { DispatchView } from "./dispatch-view";

async function DispatchHomeContent({
  query,
}: {
  query: Promise<StaffIncidentQuery>;
}) {
  const filters = await query;
  const [{ profile, result }, incidents] = await Promise.all([
    getDispatchTimekeeping(),
    getStaffIncidentPage(filters, "supervisor"),
  ]);
  const name =
    [profile.firstName?.trim(), profile.lastName?.trim()]
      .filter(Boolean)
      .join(" ") || profile.badgeNumber;

  return (
    <main className="min-h-svh bg-background px-4 py-6 text-foreground sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <header className="space-y-4 rounded-xl border bg-card p-5 shadow-sm sm:p-6">
          <p className="text-sm font-semibold tracking-wide text-muted-foreground">
            SentriQ
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">
            Tableau dispatch
            <span
              lang="en"
              className="mt-1 block text-lg font-normal text-muted-foreground"
            >
              Dispatch dashboard
            </span>
          </h1>
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-sm text-muted-foreground">
                Nom <span lang="en">/ Name</span>
              </dt>
              <dd className="mt-1 break-words font-medium">{name}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">
                Rôle <span lang="en">/ Role</span>
              </dt>
              <dd className="mt-1 font-medium">
                Superviseur{" "}
                <span lang="en" className="font-normal text-muted-foreground">
                  / Supervisor
                </span>
              </dd>
            </div>
          </dl>
        </header>
        <DispatchView result={result} />
        <StaffIncidentPanel result={incidents} basePath="/dispatch" />
        <footer>
          <SignOutButton />
        </footer>
      </div>
    </main>
  );
}

export function DispatchHome({
  query = Promise.resolve({}),
}: {
  query?: Promise<StaffIncidentQuery>;
}) {
  return (
    <Suspense fallback={<AuthPageLoading />}>
      <DispatchHomeContent query={query} />
    </Suspense>
  );
}
