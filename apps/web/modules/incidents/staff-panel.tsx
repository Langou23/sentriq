import "server-only";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { categoryLabels, severityLabels, statusLabels } from "./labels";
import type {
  StaffIncidentBasePath,
  StaffIncidentPageResult,
} from "./staff-types";
import {
  StaffIncidentTime,
  StaffMessage,
  StaffShiftLabel,
  StaffStatusBadge,
} from "./staff-ui";
import { incidentStatuses } from "./types";

const linkClassName =
  "inline-flex min-h-11 items-center rounded-md border px-4 py-3 text-sm font-medium underline-offset-4 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";

export function StaffIncidentPanel({
  result,
  basePath,
}: {
  result: StaffIncidentPageResult;
  basePath: StaffIncidentBasePath;
}) {
  const filter = result.success ? result.filter : "all";
  const filterId = "staff-incidents-status";
  const detailBasePath =
    basePath === "/dispatch" ? "/dispatch/incidents" : basePath;
  const cursor = result.success ? result.page.nextCursor : null;
  const olderQuery = cursor
    ? new URLSearchParams({
        status: filter,
        beforeOccurredAt: cursor.occurredAt,
        beforeId: cursor.id,
      })
    : null;
  const recentQuery = new URLSearchParams({ status: filter });

  return (
    <section
      aria-labelledby="staff-incidents-heading"
      className="space-y-6 rounded-xl border bg-card p-5 shadow-sm sm:p-6"
    >
      <header className="space-y-2">
        <h2 id="staff-incidents-heading" className="text-xl font-semibold">
          Incidents
          <span
            lang="en"
            className="mt-1 block text-base font-normal text-muted-foreground"
          >
            Incidents
          </span>
        </h2>
        <p className="text-sm text-muted-foreground">
          Tous les signalements, du plus récent au plus ancien, étiquetés par
          agent et par quart.
          <span lang="en" className="mt-1 block">
            All reports, newest first, labeled by agent and work session.
          </span>
        </p>
      </header>
      <form
        action={basePath}
        method="get"
        className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4 sm:flex-row sm:items-end"
      >
        <div className="min-w-0 flex-1 space-y-2">
          <label htmlFor={filterId} className="block text-sm font-medium">
            Statut <span lang="en">/ Status</span>
          </label>
          <select
            id={filterId}
            name="status"
            defaultValue={filter}
            className="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="all">Tous les statuts / All statuses</option>
            {incidentStatuses.map((status) => (
              <option key={status} value={status}>
                {statusLabels[status].fr} / {statusLabels[status].en}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="submit"
          className="h-auto min-h-11 whitespace-normal px-4 py-3"
        >
          <StaffMessage
            message={{ fr: "Filtrer les incidents", en: "Filter incidents" }}
          />
        </Button>
      </form>
      {!result.success ? (
        <div
          role="alert"
          className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm"
        >
          <StaffMessage message={result.message} />
          <Link
            href={`${basePath}?${recentQuery.toString()}`}
            prefetch={false}
            className={linkClassName}
          >
            <StaffMessage
              message={{
                fr: "Réessayer le chargement",
                en: "Try loading again",
              }}
            />
          </Link>
        </div>
      ) : result.page.reports.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <StaffMessage
            message={
              filter === "all"
                ? {
                    fr: "Aucun incident signalé pour le moment.",
                    en: "No incidents reported yet.",
                  }
                : {
                    fr: "Aucun incident ne correspond à ce statut.",
                    en: "No incidents match this status.",
                  }
            }
          />
        </p>
      ) : (
        <ul role="list" className="grid gap-4 lg:grid-cols-2">
          {result.page.reports.map((report) => (
            <li
              key={report.id}
              className="flex min-w-0 flex-col gap-4 rounded-lg border p-4"
            >
              <header className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">
                    {report.title}
                  </h3>
                  <StaffStatusBadge status={report.status} />
                </div>
                <p className="text-sm [overflow-wrap:anywhere]">
                  <span className="font-medium">{report.agent.name}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Matricule <span lang="en">/ Badge number</span> :{" "}
                    {report.agent.badgeNumber}
                  </span>
                </p>
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  Site <span lang="en">/ Site</span> : {report.site.name}
                </p>
              </header>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">
                    Catégorie <span lang="en">/ Category</span>
                  </dt>
                  <dd className="mt-1">
                    {categoryLabels[report.category].fr}
                    <span
                      lang="en"
                      className="mt-1 block text-muted-foreground"
                    >
                      {categoryLabels[report.category].en}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">
                    Gravité <span lang="en">/ Severity</span>
                  </dt>
                  <dd className="mt-1">
                    {severityLabels[report.severity].fr}
                    <span
                      lang="en"
                      className="mt-1 block text-muted-foreground"
                    >
                      {severityLabels[report.severity].en}
                    </span>
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="mb-1 text-xs text-muted-foreground">
                    Date de l’incident <span lang="en">/ Incident time</span>
                  </dt>
                  <dd>
                    <StaffIncidentTime value={report.occurredAt} />
                  </dd>
                </div>
              </dl>
              <StaffShiftLabel session={report.workSession} />
              <p className="text-xs text-muted-foreground">
                Photos <span lang="en">/ Photos</span> : {report.photoCount}
              </p>
              <Link
                href={`${detailBasePath}/${report.id}`}
                prefetch={false}
                className={`${linkClassName} mt-auto justify-center`}
              >
                <StaffMessage
                  message={{ fr: "Voir le rapport", en: "View report" }}
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {result.success && result.page.reports.length > 0 ? (
        <nav
          aria-label="Pagination des incidents / Incident pagination"
          className="flex flex-col gap-3 sm:flex-row sm:justify-between"
        >
          <Link
            href={`${basePath}?${recentQuery.toString()}`}
            prefetch={false}
            className={`${linkClassName} justify-center`}
          >
            <StaffMessage
              message={{ fr: "Les plus récents", en: "Most recent" }}
            />
          </Link>
          {olderQuery ? (
            <Link
              href={`${basePath}?${olderQuery.toString()}`}
              prefetch={false}
              className={`${linkClassName} justify-center`}
            >
              <StaffMessage
                message={{ fr: "Rapports plus anciens", en: "Older reports" }}
              />
            </Link>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}
