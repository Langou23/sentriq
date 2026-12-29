import type { AuthMessage } from "@/modules/auth";
import type {
  IncidentCategory,
  IncidentSeverity,
  IncidentStatus,
} from "./types";

export type IncidentStaffRole = "supervisor" | "admin";
export type StaffIncidentFilter = "all" | IncidentStatus;
export type StaffIncidentBasePath = "/dispatch" | "/admin/incidents";
export type StaffIncidentCursor = { occurredAt: string; id: string };
export type StaffIncidentAgent = {
  id: string;
  badgeNumber: string;
  name: string;
};
export type StaffIncidentSummary = {
  id: string;
  title: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  status: IncidentStatus;
  occurredAt: string;
  createdAt: string;
  agent: StaffIncidentAgent;
  site: { id: string; name: string };
  workSession: {
    id: string;
    checkInAt: string;
    checkOutAt: string | null;
  } | null;
  photoCount: number;
};
export type StaffIncidentDetail = Omit<StaffIncidentSummary, "site"> & {
  description: string;
  updatedAt: string;
  site: { id: string; name: string; address: string | null };
  photos: {
    id: string;
    src: string;
    createdAt: string;
    uploadedBy: StaffIncidentAgent;
  }[];
};
export type StaffIncidentPage = {
  reports: StaffIncidentSummary[];
  nextCursor: StaffIncidentCursor | null;
};
export type StaffIncidentPageResult =
  | { success: true; page: StaffIncidentPage; filter: StaffIncidentFilter }
  | { success: false; message: AuthMessage };
export type StaffIncidentDetailResult =
  | { success: true; report: StaffIncidentDetail }
  | {
      success: false;
      code: "not_found" | "unavailable";
      message: AuthMessage;
    };
export type StaffIncidentStatusResult =
  | {
      success: true;
      status: IncidentStatus;
      updatedAt: string;
      message: AuthMessage;
    }
  | {
      success: false;
      code: "invalid_input" | "conflict" | "unavailable";
      message: AuthMessage;
    };
export type StaffIncidentQuery = Record<string, string | string[] | undefined>;
