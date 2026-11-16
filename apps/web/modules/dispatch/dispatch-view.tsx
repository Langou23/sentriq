import "server-only";
import {
  TIMEKEEPING_TIME_ZONE,
  type DispatchSession,
  type DispatchTimekeepingResult,
} from "@/modules/timekeeping/dispatch-types";

type BilingualMessage = { fr: string; en: string };

export type DispatchViewProps = {
  result: DispatchTimekeepingResult;
};

const timeFormatOptions = {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: TIMEKEEPING_TIME_ZONE,
} satisfies Intl.DateTimeFormatOptions;

const timeFormatters = {
  fr: new Intl.DateTimeFormat("fr-CA", timeFormatOptions),
  en: new Intl.DateTimeFormat("en-CA", timeFormatOptions),
};

const perimeterLabels = {
  inside: { fr: "Dans le périmètre", en: "Inside perimeter" },
  outside: { fr: "Hors périmètre", en: "Outside perimeter" },
  unknown: { fr: "Périmètre inconnu", en: "Perimeter unknown" },
};

const perimeterStyles = {
  inside:
    "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-100",
  outside:
    "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100",
  unknown: "border-border bg-muted text-foreground",
};

function BilingualText({ message }: { message: BilingualMessage }) {
  return (
    <>
      <span className="block">{message.fr}</span>
      <span lang="en" className="mt-1 block text-sm font-normal">
        {message.en}
      </span>
    </>
  );
}

function DispatchTime({ value }: { value: string }) {
  const date = new Date(value);

  return (
    <time dateTime={value} className="block text-sm font-medium tabular-nums">
      <span className="block">{timeFormatters.fr.format(date)}</span>
      <span lang="en" className="mt-1 block font-normal text-muted-foreground">
        {timeFormatters.en.format(date)}
      </span>
    </time>
  );
}

function PerimeterBadge({ withinRadius }: { withinRadius: boolean | null }) {
  const status =
    withinRadius === null ? "unknown" : withinRadius ? "inside" : "outside";

  return (
    <span
      className={`inline-block max-w-full rounded-full border px-2.5 py-1 text-xs font-medium ${perimeterStyles[status]}`}
    >
      {perimeterLabels[status].fr}
      <span lang="en"> / {perimeterLabels[status].en}</span>
    </span>
  );
}

function ShiftDuration({ start, end }: { start: string; end: string }) {
  const minutes = Math.max(
    0,
    Math.floor((Date.parse(end) - Date.parse(start)) / 60_000),
  );
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  return (
    <time
      dateTime={`PT${hours}H${remainingMinutes}M`}
      className="font-medium tabular-nums"
    >
      {minutes === 0 ? (
        <BilingualText
          message={{ fr: "Moins d’une minute", en: "Under a minute" }}
        />
      ) : (
        `${hours > 0 ? `${hours} h ` : ""}${remainingMinutes} min`
      )}
    </time>
  );
}

function SessionCard({
  session,
  serverNow,
  showStatus,
}: {
  session: DispatchSession;
  serverNow: string;
  showStatus: boolean;
}) {
  return (
    <li className="min-w-0 space-y-4 rounded-lg border bg-card p-4 text-card-foreground">
      <header className="space-y-1">
        <h3 className="text-base font-semibold [overflow-wrap:anywhere]">
          {session.agentName === session.badgeNumber ? (
            <>
              Agent <span className="tabular-nums">{session.badgeNumber}</span>
            </>
          ) : (
            session.agentName
          )}
        </h3>
        {session.agentName !== session.badgeNumber ? (
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            Matricule <span lang="en">/ Badge number</span> :{" "}
            <span className="font-medium tabular-nums">
              {session.badgeNumber}
            </span>
          </p>
        ) : null}
        {showStatus ? (
          <p className="mt-2 text-xs font-medium text-muted-foreground">
            {session.checkOutAt ? "Terminé" : "En cours"}
            <span lang="en">
              {" "}
              / {session.checkOutAt ? "Completed" : "In progress"}
            </span>
          </p>
        ) : null}
      </header>
      <dl className="grid gap-3 border-t pt-3 text-sm sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2">
          <dt className="text-muted-foreground">
            Site <span lang="en">/ Site</span>
          </dt>
          <dd className="mt-1 font-medium [overflow-wrap:anywhere]">
            {session.siteName}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">
            Début <span lang="en">/ Start</span>
          </dt>
          <dd className="mt-1 space-y-2">
            <DispatchTime value={session.checkInAt} />
            <PerimeterBadge withinRadius={session.checkInWithinRadius} />
          </dd>
        </div>
        {session.checkOutAt ? (
          <div className="min-w-0">
            <dt className="text-muted-foreground">
              Fin <span lang="en">/ End</span>
            </dt>
            <dd className="mt-1 space-y-2">
              <DispatchTime value={session.checkOutAt} />
              <PerimeterBadge withinRadius={session.checkOutWithinRadius} />
            </dd>
          </div>
        ) : null}
        <div className={session.checkOutAt ? "sm:col-span-2" : undefined}>
          <dt className="text-muted-foreground">
            Durée <span lang="en">/ Duration</span>
          </dt>
          <dd className="mt-1">
            <ShiftDuration
              start={session.checkInAt}
              end={session.checkOutAt ?? serverNow}
            />
          </dd>
        </div>
      </dl>
    </li>
  );
}

function SessionSection({
  kind,
  sessions,
  serverNow,
}: {
  kind: "open" | "today";
  sessions: readonly DispatchSession[];
  serverNow: string;
}) {
  const isToday = kind === "today";
  const headingId = `dispatch-${kind}-title`;
  const heading = isToday
    ? { fr: "Historique du jour", en: "Today’s history" }
    : { fr: "Postes en cours", en: "Open shifts" };
  const emptyMessage = isToday
    ? {
        fr: "Aucun poste à afficher pour aujourd’hui.",
        en: "There are no shifts to show for today.",
      }
    : { fr: "Aucun poste en cours.", en: "There are no open shifts." };

  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 space-y-4 rounded-xl border bg-card p-5 shadow-sm sm:p-6"
    >
      <h2 id={headingId} className="text-xl font-semibold tracking-tight">
        <BilingualText message={heading} />
      </h2>
      {sessions.length > 0 ? (
        <ul role="list" className="grid gap-3 lg:grid-cols-2">
          {sessions.map((session) => (
            <SessionCard
              key={session.id}
              session={session}
              serverNow={serverNow}
              showStatus={isToday}
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <BilingualText message={emptyMessage} />
        </p>
      )}
    </section>
  );
}

export function DispatchView({ result }: DispatchViewProps) {
  if (!result.success) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive sm:p-6"
      >
        <BilingualText message={result.message} />
      </div>
    );
  }

  const { openSessions, todaySessions, serverNow } = result.data;

  return (
    <div className="space-y-6">
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          <BilingualText
            message={{
              fr: "Heure du Québec. Les durées reflètent l’état au chargement de la page.",
              en: "Quebec time. Durations reflect the state when the page loaded.",
            }}
          />
        </p>
        <div>
          <p className="mb-1">
            Instantané du <span lang="en">/ Snapshot from</span>
          </p>
          <DispatchTime value={serverNow} />
        </div>
      </div>
      <SessionSection
        kind="open"
        sessions={openSessions}
        serverNow={serverNow}
      />
      <SessionSection
        kind="today"
        sessions={todaySessions}
        serverNow={serverNow}
      />
    </div>
  );
}
