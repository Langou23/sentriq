"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { AuthMessage } from "@/modules/auth";
import { categoryLabels, severityLabels, statusLabels } from "./labels";
import { advanceIncidentStatus } from "./staff-actions";
import { nextIncidentStatus } from "./staff-status";
import type {
  StaffIncidentBasePath,
  StaffIncidentDetail as StaffIncidentDetailData,
  StaffIncidentDetailResult,
  StaffIncidentStatusResult,
} from "./staff-types";
import {
  StaffIncidentTime,
  StaffMessage,
  StaffShiftLabel,
  StaffStatusBadge,
} from "./staff-ui";
import { incidentStatuses, type IncidentStatus } from "./types";

const buttonClassName = "h-auto min-h-11 whitespace-normal px-4 py-3";
const linkClassName =
  "inline-flex min-h-11 items-center rounded-md border bg-background px-4 py-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";
const advanceLabels: Record<Exclude<IncidentStatus, "ouvert">, AuthMessage> = {
  en_cours: { fr: "Prendre en charge", en: "Start handling" },
  resolu: { fr: "Marquer résolu", en: "Mark as resolved" },
  ferme: { fr: "Fermer le rapport", en: "Close report" },
};

function StaffPhoto({
  photo,
  index,
}: {
  photo: StaffIncidentDetailData["photos"][number];
  index: number;
}) {
  const [unavailable, setUnavailable] = useState(false);
  return (
    <figure className="space-y-3 rounded-lg border p-3">
      <a
        href={photo.src}
        target="_blank"
        rel="noopener noreferrer"
        className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {unavailable ? (
          <span className="block rounded-md bg-muted p-4 text-sm">
            <StaffMessage
              message={{
                fr: "Photo indisponible. Utilisez le lien pour réessayer.",
                en: "Photo unavailable. Use the link to try again.",
              }}
            />
          </span>
        ) : (
          <Image
            src={photo.src}
            alt={`Photo ${index + 1} du rapport / Report photo ${index + 1}`}
            width={800}
            height={600}
            unoptimized
            onError={() => setUnavailable(true)}
            className="max-h-96 w-full rounded-md border bg-muted object-contain"
          />
        )}
        <span className="block min-h-11 py-3 text-sm underline underline-offset-4">
          Ouvrir la photo {index + 1} (nouvel onglet)
          <span lang="en" className="mt-1 block">
            Open photo {index + 1} in a new tab
          </span>
        </span>
      </a>
      <figcaption className="space-y-2 border-t pt-3 text-sm">
        <p className="[overflow-wrap:anywhere]">
          Ajoutée par <span lang="en">/ Uploaded by</span> :{" "}
          {photo.uploadedBy.name}
          <span className="mt-1 block text-xs text-muted-foreground">
            Matricule <span lang="en">/ Badge number</span> :{" "}
            {photo.uploadedBy.badgeNumber}
          </span>
        </p>
        <StaffIncidentTime value={photo.createdAt} />
      </figcaption>
    </figure>
  );
}

function LoadedStaffIncidentDetail({
  report,
}: {
  report: StaffIncidentDetailData;
}) {
  const router = useRouter();
  const requestMutex = useRef(false);
  const [pending, startTransition] = useTransition();
  const [outcome, setOutcome] = useState<StaffIncidentStatusResult | null>(
    null,
  );
  const currentStatus = outcome?.success ? outcome.status : report.status;
  const updatedAt = outcome?.success ? outcome.updatedAt : report.updatedAt;
  const nextStatus = nextIncidentStatus(currentStatus);
  const needsRefresh = outcome !== null && !outcome.success;

  function submitStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestMutex.current || pending || needsRefresh || !nextStatus) return;
    requestMutex.current = true;
    startTransition(async () => {
      try {
        const result = await advanceIncidentStatus({
          reportId: report.id,
          expectedStatus: currentStatus,
        });
        setOutcome(result);
        if (result.success) router.refresh();
      } catch {
        setOutcome({
          success: false,
          code: "unavailable",
          message: {
            fr: "Impossible de confirmer le changement. Actualisez ce rapport avant de réessayer.",
            en: "Unable to confirm the change. Refresh this report before trying again.",
          },
        });
      } finally {
        requestMutex.current = false;
      }
    });
  }

  function refreshReport() {
    if (requestMutex.current || pending) return;
    setOutcome(null);
    startTransition(() => router.refresh());
  }

  return (
    <>
      <header className="space-y-4 rounded-xl border bg-card p-5 shadow-sm sm:p-6">
        <p className="text-sm font-semibold tracking-wide text-muted-foreground">
          SentriQ
        </p>
        <h1 className="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere]">
          {report.title}
        </h1>
        <p className="text-sm text-muted-foreground">
          Détail du signalement
          <span lang="en" className="mt-1 block">
            Incident report details
          </span>
        </p>
        <StaffStatusBadge status={currentStatus} />
      </header>
      <section
        aria-labelledby="incident-context-heading"
        className="space-y-5 rounded-xl border bg-card p-5 sm:p-6"
      >
        <h2 id="incident-context-heading" className="text-lg font-semibold">
          Agent et site{" "}
          <span
            lang="en"
            className="mt-1 block text-base font-normal text-muted-foreground"
          >
            Agent and site
          </span>
        </h2>
        <dl className="grid gap-5 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">
              Agent <span lang="en">/ Agent</span>
            </dt>
            <dd className="mt-1 font-medium [overflow-wrap:anywhere]">
              {report.agent.name}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              Matricule <span lang="en">/ Badge number</span>
            </dt>
            <dd className="mt-1 font-medium">{report.agent.badgeNumber}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              Site <span lang="en">/ Site</span>
            </dt>
            <dd className="mt-1 font-medium [overflow-wrap:anywhere]">
              {report.site.name}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              Adresse <span lang="en">/ Address</span>
            </dt>
            <dd className="mt-1 [overflow-wrap:anywhere]">
              {report.site.address || (
                <StaffMessage
                  message={{
                    fr: "Adresse non renseignée.",
                    en: "Address not provided.",
                  }}
                />
              )}
            </dd>
          </div>
        </dl>
        <StaffShiftLabel session={report.workSession} showFullId />
      </section>
      <section
        aria-labelledby="incident-content-heading"
        className="space-y-5 rounded-xl border bg-card p-5 sm:p-6"
      >
        <h2 id="incident-content-heading" className="text-lg font-semibold">
          Signalement{" "}
          <span
            lang="en"
            className="mt-1 block text-base font-normal text-muted-foreground"
          >
            Report
          </span>
        </h2>
        <dl className="grid gap-5 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">
              Catégorie <span lang="en">/ Category</span>
            </dt>
            <dd className="mt-1 font-medium">
              <StaffMessage message={categoryLabels[report.category]} />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              Gravité <span lang="en">/ Severity</span>
            </dt>
            <dd className="mt-1 font-medium">
              <StaffMessage message={severityLabels[report.severity]} />
            </dd>
          </div>
          <div>
            <dt className="mb-1 text-muted-foreground">
              Date de l’incident <span lang="en">/ Incident time</span>
            </dt>
            <dd>
              <StaffIncidentTime value={report.occurredAt} />
            </dd>
          </div>
          <div>
            <dt className="mb-1 text-muted-foreground">
              Rapport créé <span lang="en">/ Report created</span>
            </dt>
            <dd>
              <StaffIncidentTime value={report.createdAt} />
            </dd>
          </div>
          <div>
            <dt className="mb-1 text-muted-foreground">
              Dernière mise à jour <span lang="en">/ Last updated</span>
            </dt>
            <dd>
              <StaffIncidentTime value={updatedAt} />
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">
              Description <span lang="en">/ Description</span>
            </dt>
            <dd className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {report.description}
            </dd>
          </div>
        </dl>
      </section>
      <section
        aria-labelledby="incident-status-heading"
        className="space-y-5 rounded-xl border bg-card p-5 sm:p-6"
      >
        <h2 id="incident-status-heading" className="text-lg font-semibold">
          Suivi du statut{" "}
          <span
            lang="en"
            className="mt-1 block text-base font-normal text-muted-foreground"
          >
            Status follow-up
          </span>
        </h2>
        <ol
          aria-label="Progression du statut / Status progression"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {incidentStatuses.map((status) => (
            <li
              key={status}
              aria-current={currentStatus === status ? "step" : undefined}
              className={`rounded-md border p-3 text-sm ${currentStatus === status ? "border-primary bg-muted font-medium" : "text-muted-foreground"}`}
            >
              <StaffMessage message={statusLabels[status]} />
            </li>
          ))}
        </ol>
        {outcome ? (
          <p
            role={outcome.success ? "status" : "alert"}
            className={`rounded-lg border p-3 text-sm ${outcome.success ? "bg-muted/40" : "border-destructive/30 bg-destructive/5 text-destructive"}`}
          >
            <StaffMessage message={outcome.message} />
          </p>
        ) : null}
        {needsRefresh ? (
          <Button
            type="button"
            variant="outline"
            onClick={refreshReport}
            disabled={pending}
            className={`${buttonClassName} w-full sm:w-auto`}
          >
            <StaffMessage
              message={
                pending
                  ? { fr: "Actualisation en cours…", en: "Refreshing…" }
                  : { fr: "Actualiser le rapport", en: "Refresh report" }
              }
            />
          </Button>
        ) : nextStatus ? (
          <form
            onSubmit={submitStatus}
            aria-busy={pending}
            className="space-y-3"
          >
            <p className="text-sm text-muted-foreground">
              Statut suivant : {statusLabels[nextStatus].fr}
              <span lang="en" className="mt-1 block">
                Next status: {statusLabels[nextStatus].en}
              </span>
            </p>
            <Button
              type="submit"
              disabled={pending}
              className={`${buttonClassName} w-full sm:w-auto`}
            >
              <StaffMessage
                message={
                  pending
                    ? { fr: "Enregistrement en cours…", en: "Saving…" }
                    : advanceLabels[nextStatus]
                }
              />
            </Button>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">
            <StaffMessage
              message={{
                fr: "Ce rapport est fermé. Aucun autre changement de statut n’est possible.",
                en: "This report is closed. Its status cannot be changed further.",
              }}
            />
          </p>
        )}
      </section>
      <section
        aria-labelledby="incident-photos-heading"
        className="space-y-5 rounded-xl border bg-card p-5 sm:p-6"
      >
        <h2 id="incident-photos-heading" className="text-lg font-semibold">
          Photos ({report.photos.length}){" "}
          <span
            lang="en"
            className="mt-1 block text-base font-normal text-muted-foreground"
          >
            Photos ({report.photos.length})
          </span>
        </h2>
        {report.photos.length ? (
          <ul role="list" className="grid gap-4 sm:grid-cols-2">
            {report.photos.map((photo, index) => (
              <li key={photo.id} className="min-w-0">
                <StaffPhoto photo={photo} index={index} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            <StaffMessage
              message={{
                fr: "Aucune photo jointe à ce rapport.",
                en: "No photos attached to this report.",
              }}
            />
          </p>
        )}
      </section>
      <details className="rounded-xl border bg-card p-5 text-sm sm:p-6">
        <summary className="min-h-11 cursor-pointer py-2 font-medium outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-ring">
          Références <span lang="en">/ References</span>
        </summary>
        <dl className="mt-3 space-y-3">
          <div>
            <dt className="text-muted-foreground">
              Rapport <span lang="en">/ Report</span>
            </dt>
            <dd className="mt-1 font-mono text-xs [overflow-wrap:anywhere]">
              {report.id}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              Agent <span lang="en">/ Agent</span>
            </dt>
            <dd className="mt-1 font-mono text-xs [overflow-wrap:anywhere]">
              {report.agent.id}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">
              Site <span lang="en">/ Site</span>
            </dt>
            <dd className="mt-1 font-mono text-xs [overflow-wrap:anywhere]">
              {report.site.id}
            </dd>
          </div>
        </dl>
      </details>
    </>
  );
}

export function StaffIncidentDetail({
  result,
  basePath,
}: {
  result: StaffIncidentDetailResult;
  basePath: StaffIncidentBasePath;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <main className="min-h-svh bg-background px-4 py-6 text-foreground sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <Link href={basePath} prefetch={false} className={linkClassName}>
          <StaffMessage
            message={{ fr: "Retour aux incidents", en: "Back to incidents" }}
          />
        </Link>
        {result.success ? (
          <LoadedStaffIncidentDetail
            key={`${result.report.id}:${result.report.updatedAt}:${result.report.status}`}
            report={result.report}
          />
        ) : (
          <section className="space-y-4 rounded-xl border bg-card p-5 sm:p-6">
            <h1 className="text-xl font-semibold">
              <StaffMessage
                message={{
                  fr: "Signalement d’incident",
                  en: "Incident report",
                }}
              />
            </h1>
            <p role="alert" className="text-sm text-destructive">
              <StaffMessage message={result.message} />
            </p>
            {result.code === "unavailable" ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => startTransition(() => router.refresh())}
                className={buttonClassName}
              >
                <StaffMessage
                  message={
                    pending
                      ? { fr: "Actualisation en cours…", en: "Refreshing…" }
                      : {
                          fr: "Réessayer le chargement",
                          en: "Try loading again",
                        }
                  }
                />
              </Button>
            ) : null}
          </section>
        )}
      </div>
    </main>
  );
}
