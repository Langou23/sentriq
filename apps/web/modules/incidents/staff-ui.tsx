import type { AuthMessage } from "@/modules/auth";
import { statusLabels } from "./labels";
import type { StaffIncidentSummary } from "./staff-types";
import type { IncidentStatus } from "./types";

const dateOptions = {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Toronto",
} satisfies Intl.DateTimeFormatOptions;
const frenchDate = new Intl.DateTimeFormat("fr-CA", dateOptions);
const englishDate = new Intl.DateTimeFormat("en-CA", dateOptions);

export function StaffMessage({ message }: { message: AuthMessage }) {
  return (
    <span className="block">
      <span className="block">{message.fr}</span>
      <span lang="en" className="mt-1 block text-sm font-normal">
        {message.en}
      </span>
    </span>
  );
}

export function StaffIncidentTime({ value }: { value: string }) {
  const date = new Date(value);
  return (
    <time dateTime={value} className="block text-sm tabular-nums">
      <span className="block">{frenchDate.format(date)} — heure du Québec</span>
      <span lang="en" className="mt-1 block text-muted-foreground">
        {englishDate.format(date)} — Quebec time
      </span>
    </time>
  );
}

const statusStyles: Record<IncidentStatus, string> = {
  ouvert:
    "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100",
  en_cours:
    "border-blue-300 bg-blue-50 text-blue-950 dark:border-blue-700 dark:bg-blue-950/30 dark:text-blue-100",
  resolu:
    "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-100",
  ferme: "border-border bg-muted text-muted-foreground",
};

export function StaffStatusBadge({ status }: { status: IncidentStatus }) {
  return (
    <span
      className={`inline-block max-w-full rounded-full border px-2.5 py-1 text-xs font-medium ${statusStyles[status]}`}
    >
      {statusLabels[status].fr}
      <span lang="en"> / {statusLabels[status].en}</span>
    </span>
  );
}

export function StaffShiftLabel({
  session,
  showFullId = false,
}: {
  session: StaffIncidentSummary["workSession"];
  showFullId?: boolean;
}) {
  if (!session) {
    return (
      <p className="rounded-md bg-muted/60 p-3 text-sm text-muted-foreground">
        Aucun quart de travail rattaché.
        <span lang="en" className="mt-1 block">
          No linked work session.
        </span>
      </p>
    );
  }
  return (
    <div className="space-y-3 rounded-md bg-muted/60 p-3">
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        Quart <span lang="en">/ Work session</span> :{" "}
        <span title={session.id} className="font-mono">
          {showFullId ? session.id : session.id.slice(-8)}
        </span>
      </p>
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <p className="mb-1 text-xs text-muted-foreground">
            Début <span lang="en">/ Started</span>
          </p>
          <StaffIncidentTime value={session.checkInAt} />
        </div>
        <div>
          <p className="mb-1 text-xs text-muted-foreground">
            Fin <span lang="en">/ Ended</span>
          </p>
          {session.checkOutAt ? (
            <StaffIncidentTime value={session.checkOutAt} />
          ) : (
            <p>
              Quart en cours <span lang="en">/ Shift in progress</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
