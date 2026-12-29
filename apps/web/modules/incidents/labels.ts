import type { AuthMessage } from "@/modules/auth";
import type {
  IncidentCategory,
  IncidentSeverity,
  IncidentStatus,
} from "./types";

export const categoryLabels: Record<IncidentCategory, AuthMessage> = {
  intrusion: { fr: "Intrusion", en: "Intrusion" },
  vol: { fr: "Vol", en: "Theft" },
  agression: { fr: "Agression", en: "Assault" },
  incident_medical: { fr: "Incident médical", en: "Medical incident" },
  dommage_materiel: { fr: "Dommage matériel", en: "Property damage" },
  suspicion: { fr: "Suspicion", en: "Suspicious activity" },
  autre: { fr: "Autre", en: "Other" },
};
export const severityLabels: Record<IncidentSeverity, AuthMessage> = {
  mineur: { fr: "Mineur", en: "Minor" },
  modere: { fr: "Modéré", en: "Moderate" },
  majeur: { fr: "Majeur", en: "Major" },
  critique: { fr: "Critique", en: "Critical" },
};
export const statusLabels: Record<IncidentStatus, AuthMessage> = {
  ouvert: { fr: "Ouvert", en: "Open" },
  en_cours: { fr: "En cours", en: "In progress" },
  resolu: { fr: "Résolu", en: "Resolved" },
  ferme: { fr: "Fermé", en: "Closed" },
};
