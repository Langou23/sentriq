"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { AuthMessage } from "@/modules/auth";
import {
  attachIncidentPhotos,
  createIncidentReport,
  loadMoreIncidentReports,
} from "./actions";
import { incidentFailure } from "./errors";
import { categoryLabels, severityLabels } from "./labels";
import {
  incidentCategories,
  incidentSeverities,
  MAX_INCIDENT_DESCRIPTION_LENGTH,
  MAX_INCIDENT_PHOTOS,
  MAX_INCIDENT_TITLE_LENGTH,
  MAX_PHOTO_BYTES,
  PHOTO_MIME_TYPES,
  type IncidentCursor,
  type IncidentFailure,
  type IncidentField,
  type IncidentReport,
  type IncidentWorkspaceResult,
} from "./types";
import { IncidentReports } from "./ui-incident-reports";

type Draft = {
  assignmentId: string;
  title: string;
  category: string;
  severity: string;
  description: string;
};
type PendingOperation = "submit" | "retry" | "more" | "refresh" | null;
const emptyDraft: Draft = {
  assignmentId: "",
  title: "",
  category: "",
  severity: "",
  description: "",
};
const inputClassName =
  "min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60 aria-invalid:border-destructive";
const buttonClassName = "h-auto min-h-11 whitespace-normal px-4 py-3";
const requiredMessage: AuthMessage = {
  fr: "Ce champ est obligatoire.",
  en: "This field is required.",
};

function MessageText({ message }: { message: AuthMessage }) {
  return (
    <span className="block">
      <span className="block">{message.fr}</span>
      <span lang="en" className="mt-1 block text-sm font-normal">
        {message.en}
      </span>
    </span>
  );
}

function mergeReports(...pages: IncidentReport[][]): IncidentReport[] {
  const reports = new Map<string, IncidentReport>();
  for (const page of pages)
    for (const report of page) reports.set(report.id, report);
  return [...reports.values()].sort(
    (a, b) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      b.id.localeCompare(a.id),
  );
}

function WorkspaceFailure({ message }: { message: AuthMessage }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <section
      aria-label="Incidents / Incidents"
      className="space-y-4 rounded-xl border bg-card p-5 sm:p-6"
    >
      <p role="alert" className="text-sm text-destructive">
        <MessageText message={message} />
      </p>
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() => startTransition(() => router.refresh())}
        className={buttonClassName}
      >
        <MessageText
          message={
            pending
              ? { fr: "Actualisation en cours…", en: "Refreshing…" }
              : { fr: "Actualiser les incidents", en: "Refresh incidents" }
          }
        />
      </Button>
    </section>
  );
}

export function IncidentPanel({ result }: { result: IncidentWorkspaceResult }) {
  const router = useRouter();
  const id = useId();
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const requestMutex = useRef(false);
  const [pending, startTransition] = useTransition();
  const [operation, setOperation] = useState<PendingOperation>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [files, setFiles] = useState<File[]>([]);
  const [failure, setFailure] = useState<IncidentFailure | null>(null);
  const [notice, setNotice] = useState<AuthMessage | null>(null);
  const [savedReport, setSavedReport] = useState<{
    id: string;
    uploadedCount: number;
  } | null>(null);
  const [uncertainSave, setUncertainSave] = useState(false);
  const [pagination, setPagination] = useState<{
    reports: IncidentReport[];
    nextCursor: IncidentCursor | null;
  } | null>(null);
  const [listError, setListError] = useState<AuthMessage | null>(null);

  const choices = result.success ? result.choices : [];
  const page = result.success ? result.page : { reports: [], nextCursor: null };

  useEffect(() => {
    if (!pending) requestMutex.current = false;
  }, [pending]);

  const selectedAssignment =
    choices.length === 1 ? choices[0].assignmentId : draft.assignmentId;
  const fieldErrors = failure?.fieldErrors;
  const reports = mergeReports(pagination?.reports ?? [], page.reports);
  const nextCursor = pagination ? pagination.nextCursor : page.nextCursor;
  const formLocked = pending || uncertainSave;
  const uploadedCount = savedReport?.uploadedCount ?? 0;
  const photosFull = files.length + uploadedCount >= MAX_INCIDENT_PHOTOS;

  function fieldId(field: IncidentField) {
    return `${id}-${field}`;
  }
  function fieldError(field: IncidentField) {
    const message = fieldErrors?.[field];
    return message ? (
      <p id={`${fieldId(field)}-error`} className="text-sm text-destructive">
        <MessageText message={message} />
      </p>
    ) : null;
  }
  function fieldDescription(field: IncidentField) {
    return fieldErrors?.[field] ? `${fieldId(field)}-error` : undefined;
  }
  function updateDraft(field: keyof Draft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function closeForm() {
    if (requestMutex.current || pending) return;
    setFormOpen(false);
    setDraft(emptyDraft);
    setFiles([]);
    setSavedReport(null);
    setFailure(null);
    setUncertainSave(false);
  }

  function acceptPhotos(event: ChangeEvent<HTMLInputElement>) {
    const incoming = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (requestMutex.current || formLocked || incoming.length === 0) return;
    const combined = [...files, ...incoming];
    let error: IncidentFailure | null = null;
    if (combined.length + uploadedCount > MAX_INCIDENT_PHOTOS)
      error = incidentFailure("too_many_photos");
    else if (
      incoming.some((file) => file.size > MAX_PHOTO_BYTES) ||
      combined.reduce((sum, file) => sum + file.size, 0) >
        MAX_INCIDENT_PHOTOS * MAX_PHOTO_BYTES
    )
      error = incidentFailure("photo_too_large");
    else if (
      incoming.some(
        (file) =>
          file.size === 0 ||
          !PHOTO_MIME_TYPES.some((type) => type === file.type),
      )
    )
      error = incidentFailure("photo_format");
    if (error) {
      setFailure({ ...error, fieldErrors: { photos: error.message } });
      return;
    }
    setFiles(combined);
    setFailure(null);
  }

  function refreshReports() {
    if (requestMutex.current || pending) return;
    requestMutex.current = true;
    setOperation("refresh");
    startTransition(() => {
      router.refresh();
      setOperation(null);
    });
  }

  function validateDraft(): IncidentFailure | null {
    const errors: Partial<Record<IncidentField, AuthMessage>> = {};
    if (!selectedAssignment) errors.assignmentId = requiredMessage;
    if (!draft.title.trim()) errors.title = requiredMessage;
    if (!draft.category) errors.category = requiredMessage;
    if (!draft.severity) errors.severity = requiredMessage;
    if (!draft.description.trim()) errors.description = requiredMessage;
    if (draft.title.trim().length > MAX_INCIDENT_TITLE_LENGTH)
      errors.title = {
        fr: `Maximum : ${MAX_INCIDENT_TITLE_LENGTH} caractères.`,
        en: `Maximum: ${MAX_INCIDENT_TITLE_LENGTH} characters.`,
      };
    if (draft.description.trim().length > MAX_INCIDENT_DESCRIPTION_LENGTH)
      errors.description = {
        fr: `Maximum : ${MAX_INCIDENT_DESCRIPTION_LENGTH} caractères.`,
        en: `Maximum: ${MAX_INCIDENT_DESCRIPTION_LENGTH} characters.`,
      };
    return Object.keys(errors).length > 0
      ? { ...incidentFailure("required_fields"), fieldErrors: errors }
      : null;
  }

  function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestMutex.current || pending || uncertainSave) return;
    if (!savedReport) {
      const error = validateDraft();
      if (error) {
        setFailure(error);
        return;
      }
    }
    if (savedReport && files.length === 0) {
      closeForm();
      return;
    }
    requestMutex.current = true;
    setFailure(null);
    setNotice(null);
    setOperation(savedReport ? "retry" : "submit");
    const submittedFiles = files;
    const formData = new FormData();
    for (const file of submittedFiles) formData.append("photos", file);
    if (!savedReport) {
      formData.set("assignmentId", selectedAssignment);
      formData.set("title", draft.title.trim());
      formData.set("category", draft.category);
      formData.set("severity", draft.severity);
      formData.set("description", draft.description.trim());
    }

    startTransition(async () => {
      try {
        const result = savedReport
          ? await attachIncidentPhotos(savedReport.id, formData)
          : await createIncidentReport(formData);
        if (!result.success) {
          setFailure(result);
          if (result.code === "service_unavailable") {
            setUncertainSave(true);
            startTransition(() => router.refresh());
          }
          return;
        }
        const failedIndexes = new Set(result.failedPhotoIndexes);
        const remainingFiles = submittedFiles.filter((_, index) =>
          failedIndexes.has(index),
        );
        setNotice(result.message);
        setFailure(null);
        if (remainingFiles.length > 0) {
          setSavedReport({
            id: result.reportId,
            uploadedCount: uploadedCount + result.uploadedCount,
          });
          setFiles(remainingFiles);
        } else {
          setSavedReport(null);
          setFiles([]);
          setDraft(emptyDraft);
          setFormOpen(false);
        }
        startTransition(() => router.refresh());
      } catch {
        setFailure(incidentFailure("service_unavailable"));
        setUncertainSave(true);
        startTransition(() => router.refresh());
      } finally {
        setOperation(null);
      }
    });
  }

  function loadMore() {
    if (!nextCursor || requestMutex.current || pending) return;
    requestMutex.current = true;
    setOperation("more");
    setListError(null);
    startTransition(async () => {
      try {
        const result = await loadMoreIncidentReports(nextCursor);
        if (!result.success) {
          setListError(result.message);
          return;
        }
        setPagination((current) => ({
          reports: mergeReports(
            current?.reports ?? [],
            page.reports,
            result.page.reports,
          ),
          nextCursor: result.page.nextCursor,
        }));
      } catch {
        setListError(incidentFailure("service_unavailable").message);
      } finally {
        setOperation(null);
      }
    });
  }

  // Keep partial-upload state mounted when a refresh temporarily cannot read reports.
  if (!result.success) return <WorkspaceFailure message={result.message} />;

  return (
    <section
      aria-labelledby={`${id}-section-title`}
      className="space-y-6 rounded-xl border bg-card p-5 shadow-sm sm:p-6"
    >
      <h2 id={`${id}-section-title`} className="text-xl font-semibold">
        Incidents
        <span
          lang="en"
          className="mt-1 block text-base font-normal text-muted-foreground"
        >
          Incidents
        </span>
      </h2>
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        aria-expanded={formOpen}
        aria-controls={`${id}-form`}
        onClick={() => {
          if (formOpen) closeForm();
          else {
            setFormOpen(true);
            setNotice(null);
          }
        }}
        className={`${buttonClassName} w-full`}
      >
        <MessageText
          message={
            formOpen
              ? { fr: "Fermer le formulaire", en: "Close form" }
              : { fr: "Signaler un incident", en: "Report an incident" }
          }
        />
      </Button>
      {notice ? (
        <p
          role="status"
          className={`rounded-lg border p-3 text-sm ${savedReport ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100" : "bg-muted/50"}`}
        >
          <MessageText message={notice} />
        </p>
      ) : null}
      {formOpen ? (
        <form
          id={`${id}-form`}
          onSubmit={submitReport}
          noValidate
          aria-busy={pending}
          className="space-y-5 rounded-lg border p-4"
        >
          {!savedReport ? (
            <fieldset disabled={formLocked} className="min-w-0 space-y-5">
              <legend className="mb-4 font-semibold">
                Nouveau signalement
                <span lang="en" className="mt-1 block text-sm font-normal">
                  New incident report
                </span>
              </legend>
              <p className="text-xs text-muted-foreground">
                <MessageText
                  message={{
                    fr: "Tous les champs sont obligatoires. Les photos sont facultatives.",
                    en: "All fields are required. Photos are optional.",
                  }}
                />
              </p>
              <div className="space-y-2">
                {choices.length > 1 ? (
                  <label
                    htmlFor={fieldId("assignmentId")}
                    className="block text-sm font-medium"
                  >
                    Site{" "}
                    <span
                      lang="en"
                      className="ml-2 font-normal text-muted-foreground"
                    >
                      Site
                    </span>
                  </label>
                ) : (
                  <p className="text-sm font-medium">
                    Site{" "}
                    <span
                      lang="en"
                      className="ml-2 font-normal text-muted-foreground"
                    >
                      Site
                    </span>
                  </p>
                )}
                {choices.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    <MessageText
                      message={{
                        fr: "Aucun site affecté, contactez votre superviseur.",
                        en: "No site assigned. Contact your supervisor.",
                      }}
                    />
                  </p>
                ) : choices.length === 1 ? (
                  <p className="text-sm [overflow-wrap:anywhere]">
                    {choices[0].name}
                    {choices[0].address ? (
                      <span className="mt-1 block text-muted-foreground">
                        {choices[0].address}
                      </span>
                    ) : null}
                  </p>
                ) : (
                  <select
                    id={fieldId("assignmentId")}
                    name="assignmentId"
                    required
                    value={draft.assignmentId}
                    onChange={(event) =>
                      updateDraft("assignmentId", event.target.value)
                    }
                    aria-invalid={Boolean(fieldErrors?.assignmentId)}
                    aria-describedby={fieldDescription("assignmentId")}
                    className={inputClassName}
                  >
                    <option value="">Choisir un site / Choose a site</option>
                    {choices.map((choice) => (
                      <option
                        key={choice.assignmentId}
                        value={choice.assignmentId}
                      >
                        {choice.name}
                        {choice.address ? ` — ${choice.address}` : ""}
                      </option>
                    ))}
                  </select>
                )}
                {fieldError("assignmentId")}
              </div>
              <div className="space-y-2">
                <label
                  htmlFor={fieldId("title")}
                  className="block text-sm font-medium"
                >
                  Titre
                  <span
                    lang="en"
                    className="ml-2 font-normal text-muted-foreground"
                  >
                    Title
                  </span>
                </label>
                <input
                  id={fieldId("title")}
                  name="title"
                  type="text"
                  required
                  maxLength={MAX_INCIDENT_TITLE_LENGTH}
                  value={draft.title}
                  onChange={(event) => updateDraft("title", event.target.value)}
                  aria-invalid={Boolean(fieldErrors?.title)}
                  aria-describedby={fieldDescription("title")}
                  className={inputClassName}
                />
                {fieldError("title")}
              </div>
              <div className="space-y-2">
                <label
                  htmlFor={fieldId("category")}
                  className="block text-sm font-medium"
                >
                  Catégorie
                  <span
                    lang="en"
                    className="ml-2 font-normal text-muted-foreground"
                  >
                    Category
                  </span>
                </label>
                <select
                  id={fieldId("category")}
                  name="category"
                  required
                  value={draft.category}
                  onChange={(event) =>
                    updateDraft("category", event.target.value)
                  }
                  aria-invalid={Boolean(fieldErrors?.category)}
                  aria-describedby={fieldDescription("category")}
                  className={inputClassName}
                >
                  <option value="">
                    Choisir une catégorie / Choose a category
                  </option>
                  {incidentCategories.map((category) => (
                    <option key={category} value={category}>
                      {categoryLabels[category].fr} /{" "}
                      {categoryLabels[category].en}
                    </option>
                  ))}
                </select>
                {fieldError("category")}
              </div>
              <div className="space-y-2">
                <label
                  htmlFor={fieldId("severity")}
                  className="block text-sm font-medium"
                >
                  Gravité
                  <span
                    lang="en"
                    className="ml-2 font-normal text-muted-foreground"
                  >
                    Severity
                  </span>
                </label>
                <select
                  id={fieldId("severity")}
                  name="severity"
                  required
                  value={draft.severity}
                  onChange={(event) =>
                    updateDraft("severity", event.target.value)
                  }
                  aria-invalid={Boolean(fieldErrors?.severity)}
                  aria-describedby={fieldDescription("severity")}
                  className={inputClassName}
                >
                  <option value="">
                    Choisir une gravité / Choose a severity
                  </option>
                  {incidentSeverities.map((severity) => (
                    <option key={severity} value={severity}>
                      {severityLabels[severity].fr} /{" "}
                      {severityLabels[severity].en}
                    </option>
                  ))}
                </select>
                {fieldError("severity")}
              </div>
              <div className="space-y-2">
                <label
                  htmlFor={fieldId("description")}
                  className="block text-sm font-medium"
                >
                  Description
                  <span
                    lang="en"
                    className="ml-2 font-normal text-muted-foreground"
                  >
                    Description
                  </span>
                </label>
                <textarea
                  id={fieldId("description")}
                  name="description"
                  rows={5}
                  required
                  maxLength={MAX_INCIDENT_DESCRIPTION_LENGTH}
                  value={draft.description}
                  onChange={(event) =>
                    updateDraft("description", event.target.value)
                  }
                  aria-invalid={Boolean(fieldErrors?.description)}
                  aria-describedby={fieldDescription("description")}
                  className={`${inputClassName} resize-y`}
                />
                {fieldError("description")}
              </div>
            </fieldset>
          ) : (
            <p className="rounded-md bg-muted p-3 text-sm">
              <MessageText
                message={{
                  fr: `Rapport enregistré. ${uploadedCount} photo(s) déjà jointe(s). Seules les photos restantes seront envoyées.`,
                  en: `Report saved. ${uploadedCount} photo(s) already attached. Only the remaining photos will be submitted.`,
                }}
              />
            </p>
          )}
          <fieldset
            disabled={formLocked}
            aria-describedby={`${id}-photo-hint${fieldErrors?.photos ? ` ${fieldId("photos")}-error` : ""}`}
            className="min-w-0 space-y-3"
          >
            <legend className="mb-3 text-sm font-medium">
              Photos facultatives
              <span
                lang="en"
                className="mt-1 block font-normal text-muted-foreground"
              >
                Optional photos
              </span>
            </legend>
            <p
              id={`${id}-photo-hint`}
              className="text-xs text-muted-foreground"
            >
              <MessageText
                message={{
                  fr: "Jusqu’à 3 photos JPEG, PNG ou WebP. Maximum : 1 Mio par photo et 3 Mio au total.",
                  en: "Up to 3 JPEG, PNG or WebP photos. Maximum: 1 MiB per photo and 3 MiB in total.",
                }}
              />
            </p>
            <input
              ref={cameraInput}
              id={`${id}-camera`}
              type="file"
              accept={PHOTO_MIME_TYPES.join(",")}
              capture="environment"
              hidden
              onChange={acceptPhotos}
            />
            <input
              ref={galleryInput}
              id={`${id}-gallery`}
              type="file"
              accept={PHOTO_MIME_TYPES.join(",")}
              multiple
              hidden
              onChange={acceptPhotos}
            />
            <div className="grid gap-2 sm:grid-cols-2">
              <Button
                type="button"
                variant="outline"
                disabled={formLocked || photosFull}
                onClick={() => cameraInput.current?.click()}
                className={buttonClassName}
              >
                <MessageText
                  message={{ fr: "Prendre une photo", en: "Take a photo" }}
                />
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={formLocked || photosFull}
                onClick={() => galleryInput.current?.click()}
                className={buttonClassName}
              >
                <MessageText
                  message={{
                    fr: "Choisir dans la galerie",
                    en: "Choose from gallery",
                  }}
                />
              </Button>
            </div>
            {files.length > 0 ? (
              <ul
                role="list"
                aria-label="Photos sélectionnées / Selected photos"
                className="space-y-2"
              >
                {files.map((file, index) => (
                  <li
                    key={`${index}-${file.name}-${file.lastModified}`}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border p-2"
                  >
                    <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                      {file.name}
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {Math.ceil(file.size / 1_024)} Kio{" "}
                        <span lang="en">/ KiB</span>
                      </span>
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={formLocked}
                      aria-label={`Retirer la photo ${index + 1} / Remove photo ${index + 1}`}
                      onClick={() =>
                        setFiles((current) =>
                          current.filter((_, fileIndex) => fileIndex !== index),
                        )
                      }
                      className={buttonClassName}
                    >
                      Retirer<span lang="en">/ Remove</span>
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">
                <MessageText
                  message={{
                    fr: "Aucune photo sélectionnée.",
                    en: "No photos selected.",
                  }}
                />
              </p>
            )}
            {fieldError("photos")}
          </fieldset>
          {failure ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
            >
              <MessageText message={failure.message} />
            </p>
          ) : null}
          {uncertainSave ? (
            <div className="space-y-3">
              <p className="text-sm">
                <MessageText
                  message={{
                    fr: "Vérifiez vos signalements dans la liste avant de recommencer. Aucun nouvel envoi ne sera effectué automatiquement.",
                    en: "Check your reports in the list before starting again. Nothing will be resubmitted automatically.",
                  }}
                />
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={refreshReports}
                className={`${buttonClassName} w-full`}
              >
                <MessageText
                  message={{
                    fr: "Actualiser la liste",
                    en: "Refresh the list",
                  }}
                />
              </Button>
            </div>
          ) : (
            <Button
              type="submit"
              disabled={pending || (!savedReport && choices.length === 0)}
              className={`${buttonClassName} w-full`}
            >
              <MessageText
                message={
                  pending && (operation === "submit" || operation === "retry")
                    ? { fr: "Enregistrement en cours…", en: "Saving…" }
                    : savedReport
                      ? files.length > 0
                        ? { fr: "Réessayer les photos", en: "Retry photos" }
                        : { fr: "Terminer", en: "Done" }
                      : { fr: "Envoyer le signalement", en: "Submit report" }
                }
              />
            </Button>
          )}
        </form>
      ) : null}
      <section
        aria-labelledby={`${id}-reports-title`}
        className="space-y-4 border-t pt-6"
        aria-busy={pending && (operation === "more" || operation === "refresh")}
      >
        <h3 id={`${id}-reports-title`} className="text-lg font-semibold">
          Mes signalements
          <span
            lang="en"
            className="mt-1 block text-base font-normal text-muted-foreground"
          >
            My incident reports
          </span>
        </h3>
        <IncidentReports reports={reports} />
        {listError ? (
          <p role="alert" className="text-sm text-destructive">
            <MessageText message={listError} />
          </p>
        ) : null}
        {nextCursor ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={loadMore}
            className={`${buttonClassName} w-full`}
          >
            <MessageText
              message={
                pending && operation === "more"
                  ? { fr: "Chargement en cours…", en: "Loading…" }
                  : { fr: "Afficher plus", en: "Show more" }
              }
            />
          </Button>
        ) : null}
      </section>
    </section>
  );
}
