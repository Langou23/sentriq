import type { AuthMessage } from "@/modules/auth";

export const incidentCategories = [
  "intrusion",
  "vol",
  "agression",
  "incident_medical",
  "dommage_materiel",
  "suspicion",
  "autre",
] as const;
export const incidentSeverities = [
  "mineur",
  "modere",
  "majeur",
  "critique",
] as const;
export const incidentStatuses = [
  "ouvert",
  "en_cours",
  "resolu",
  "ferme",
] as const;
export type IncidentCategory = (typeof incidentCategories)[number];
export type IncidentSeverity = (typeof incidentSeverities)[number];
export type IncidentStatus = (typeof incidentStatuses)[number];

export const MAX_INCIDENT_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 1024 * 1024;
export const PHOTO_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const INCIDENT_PAGE_SIZE = 20;
export const MAX_INCIDENT_TITLE_LENGTH = 200;
export const MAX_INCIDENT_DESCRIPTION_LENGTH = 10_000;

export type IncidentSiteChoice = {
  assignmentId: string;
  name: string;
  address: string | null;
};
export type IncidentCursor = { createdAt: string; id: string };
export type IncidentPhoto = { id: string; src: string };
export type IncidentReport = {
  id: string;
  title: string;
  description: string;
  siteName: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  status: IncidentStatus;
  occurredAt: string;
  createdAt: string;
  photos: IncidentPhoto[];
};
export type IncidentPage = {
  reports: IncidentReport[];
  nextCursor: IncidentCursor | null;
};
export type IncidentWorkspaceResult =
  | { success: true; choices: IncidentSiteChoice[]; page: IncidentPage }
  | { success: false; message: AuthMessage };

export type IncidentField =
  "assignmentId" | "title" | "category" | "severity" | "description" | "photos";
export type IncidentErrorCode =
  | "required_fields"
  | "invalid_input"
  | "photo_too_large"
  | "photo_format"
  | "too_many_photos"
  | "not_assigned"
  | "service_unavailable"
  | "upload_failed";
export type IncidentFailure = {
  success: false;
  code: IncidentErrorCode;
  message: AuthMessage;
  fieldErrors?: Partial<Record<IncidentField, AuthMessage>>;
};
export type IncidentSubmissionResult =
  | IncidentFailure
  | {
      success: true;
      reportId: string;
      uploadedCount: number;
      failedPhotoIndexes: number[];
      message: AuthMessage;
    };
export type IncidentPageResult =
  { success: true; page: IncidentPage } | IncidentFailure;
