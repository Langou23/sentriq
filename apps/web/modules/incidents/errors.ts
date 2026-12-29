import type { AuthMessage } from "@/modules/auth";
import type { IncidentErrorCode, IncidentFailure } from "./types";

const messages: Record<IncidentErrorCode, AuthMessage> = {
  required_fields: {
    fr: "Renseignez tous les champs obligatoires.",
    en: "Complete all required fields.",
  },
  invalid_input: {
    fr: "Le formulaire contient des valeurs invalides. Vérifiez les champs.",
    en: "The form contains invalid values. Check the fields.",
  },
  photo_too_large: {
    fr: "Une photo est trop lourde. Maximum : 1 Mio par photo.",
    en: "A photo is too large. Maximum: 1 MiB per photo.",
  },
  photo_format: {
    fr: "Format de photo non accepté. Choisissez une image JPEG, PNG ou WebP valide.",
    en: "Unsupported photo format. Choose a valid JPEG, PNG or WebP image.",
  },
  too_many_photos: {
    fr: "Vous pouvez joindre jusqu’à 3 photos par envoi.",
    en: "You can attach up to 3 photos per submission.",
  },
  not_assigned: {
    fr: "Ce site ne fait plus partie de vos affectations actives. Actualisez la page.",
    en: "This site is no longer one of your active assignments. Reload the page.",
  },
  service_unavailable: {
    fr: "Impossible de confirmer l’enregistrement. Actualisez la liste avant de réessayer.",
    en: "Unable to confirm the save. Refresh the list before trying again.",
  },
  upload_failed: {
    fr: "Le rapport est enregistré, mais certaines photos n’ont pas pu être jointes. Réessayez uniquement les photos.",
    en: "The report was saved, but some photos could not be attached. Retry only the photos.",
  },
};
export function incidentFailure(code: IncidentErrorCode): IncidentFailure {
  return { success: false, code, message: messages[code] };
}
