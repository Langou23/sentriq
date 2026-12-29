"use client";

import { useState } from "react";
import Image from "next/image";
import { categoryLabels, severityLabels, statusLabels } from "./labels";
import type { IncidentReport } from "./types";

const dateOptions = {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Toronto",
} satisfies Intl.DateTimeFormatOptions;
const frenchDate = new Intl.DateTimeFormat("fr-CA", dateOptions);
const englishDate = new Intl.DateTimeFormat("en-CA", dateOptions);

function ReportPhoto({ src, index }: { src: string; index: number }) {
  const [unavailable, setUnavailable] = useState(false);
  return unavailable ? (
    <p className="rounded-md border bg-muted p-3 text-sm">
      Photo indisponible. Utilisez le lien pour réessayer.
      <span lang="en" className="mt-1 block">
        Photo unavailable. Use the link to try again.
      </span>
    </p>
  ) : (
    <Image
      src={src}
      alt={`Photo ${index + 1} du rapport / Report photo ${index + 1}`}
      width={640}
      height={480}
      unoptimized
      onError={() => setUnavailable(true)}
      className="max-h-72 w-full rounded-md border bg-muted object-contain"
    />
  );
}

function ReportDate({ value }: { value: string }) {
  const date = new Date(value);
  return (
    <time dateTime={value} className="block text-sm">
      <span className="block">{frenchDate.format(date)} — heure du Québec</span>
      <span lang="en" className="mt-1 block text-muted-foreground">
        {englishDate.format(date)} — Quebec time
      </span>
    </time>
  );
}

export function IncidentReports({ reports }: { reports: IncidentReport[] }) {
  if (reports.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        Aucun incident signalé pour le moment.
        <span lang="en" className="mt-1 block">
          No incidents reported yet.
        </span>
      </p>
    );
  }

  return (
    <ul role="list" className="space-y-4">
      {reports.map((report) => (
        <li key={report.id} className="min-w-0 rounded-lg border bg-card p-4">
          <header className="space-y-2">
            <h4 className="font-semibold [overflow-wrap:anywhere]">
              {report.title}
            </h4>
            <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
              {report.siteName}
            </p>
            <ReportDate value={report.createdAt} />
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>
                Catégorie <span lang="en">/ Category</span> :{" "}
                {categoryLabels[report.category].fr}
                <span lang="en"> / {categoryLabels[report.category].en}</span>
              </p>
              <p>
                Gravité <span lang="en">/ Severity</span> :{" "}
                {severityLabels[report.severity].fr}
                <span lang="en"> / {severityLabels[report.severity].en}</span>
              </p>
            </div>
            <p className="inline-block rounded-full border bg-muted px-2.5 py-1 text-xs font-medium">
              {statusLabels[report.status].fr}
              <span lang="en"> / {statusLabels[report.status].en}</span>
            </p>
          </header>
          <details className="mt-3 border-t">
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-ring">
              Voir le rapport <span lang="en">/ View report</span>
            </summary>
            <div className="space-y-5 pb-1">
              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">
                    Catégorie <span lang="en">/ Category</span>
                  </dt>
                  <dd className="mt-1 font-medium">
                    {categoryLabels[report.category].fr}
                    <span lang="en" className="mt-1 block font-normal">
                      {categoryLabels[report.category].en}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">
                    Gravité <span lang="en">/ Severity</span>
                  </dt>
                  <dd className="mt-1 font-medium">
                    {severityLabels[report.severity].fr}
                    <span lang="en" className="mt-1 block font-normal">
                      {severityLabels[report.severity].en}
                    </span>
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-muted-foreground">
                    Date de l’incident <span lang="en">/ Incident time</span>
                  </dt>
                  <dd className="mt-1">
                    <ReportDate value={report.occurredAt} />
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-muted-foreground">
                    Description <span lang="en">/ Description</span>
                  </dt>
                  <dd className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {report.description}
                  </dd>
                </div>
              </dl>
              {report.photos.length > 0 ? (
                <div className="space-y-3">
                  <p className="text-sm font-medium">
                    Photos <span lang="en">/ Photos</span> (
                    {report.photos.length})
                  </p>
                  <ul role="list" className="grid gap-3 sm:grid-cols-2">
                    {report.photos.map((photo, index) => (
                      <li key={photo.id} className="min-w-0">
                        <a
                          href={photo.src}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <ReportPhoto src={photo.src} index={index} />
                          <span className="block py-3 text-sm underline underline-offset-4">
                            Ouvrir la photo {index + 1} (nouvel onglet)
                            <span lang="en" className="mt-1 block text-xs">
                              Open photo {index + 1} in a new tab
                            </span>
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Aucune photo jointe.
                  <span lang="en" className="mt-1 block">
                    No photos attached.
                  </span>
                </p>
              )}
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}
