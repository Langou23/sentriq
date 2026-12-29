import { z } from "zod";
import { incidentFailure } from "./errors";
import {
  incidentCategories,
  incidentSeverities,
  MAX_INCIDENT_PHOTOS,
  MAX_PHOTO_BYTES,
  MAX_INCIDENT_TITLE_LENGTH,
  MAX_INCIDENT_DESCRIPTION_LENGTH,
  PHOTO_MIME_TYPES,
  type IncidentFailure,
  type IncidentField,
} from "./types";

const formSchema = z.object({
  assignmentId: z.uuid(),
  title: z.string().trim().min(1).max(MAX_INCIDENT_TITLE_LENGTH),
  category: z.enum(incidentCategories),
  severity: z.enum(incidentSeverities),
  description: z.string().trim().min(1).max(MAX_INCIDENT_DESCRIPTION_LENGTH),
});
export type ValidatedPhoto = {
  bytes: Uint8Array;
  contentType: string;
  extension: "jpg" | "png" | "webp";
};

function samePrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

function extensionFor(
  bytes: Uint8Array,
  mime: string,
): ValidatedPhoto["extension"] | null {
  if (
    mime === "image/jpeg" &&
    bytes.length >= 4 &&
    samePrefix(bytes, [0xff, 0xd8, 0xff])
  )
    return "jpg";
  if (
    mime === "image/png" &&
    bytes.length >= 24 &&
    samePrefix(bytes, [137, 80, 78, 71, 13, 10, 26, 10]) &&
    samePrefix(bytes.subarray(12), [73, 72, 68, 82])
  )
    return "png";
  if (
    mime === "image/webp" &&
    bytes.length >= 16 &&
    samePrefix(bytes, [82, 73, 70, 70]) &&
    samePrefix(bytes.subarray(8), [87, 69, 66, 80])
  )
    return "webp";
  return null;
}

export async function validateIncidentPhotos(
  formData: FormData,
): Promise<{ success: true; photos: ValidatedPhoto[] } | IncidentFailure> {
  const files = formData
    .getAll("photos")
    .filter(
      (entry) =>
        !(entry instanceof File && entry.size === 0 && entry.name === ""),
    );
  if (files.length > MAX_INCIDENT_PHOTOS)
    return incidentFailure("too_many_photos");
  const photos: ValidatedPhoto[] = [];
  for (const file of files) {
    if (
      !(file instanceof File) ||
      file.size === 0 ||
      !PHOTO_MIME_TYPES.includes(file.type as (typeof PHOTO_MIME_TYPES)[number])
    )
      return incidentFailure("photo_format");
    if (file.size > MAX_PHOTO_BYTES) return incidentFailure("photo_too_large");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const extension = extensionFor(bytes, file.type);
    if (!extension) return incidentFailure("photo_format");
    photos.push({ bytes, contentType: file.type, extension });
  }
  return { success: true, photos };
}

export async function validateIncidentForm(formData: FormData): Promise<
  | {
      success: true;
      data: z.infer<typeof formSchema>;
      photos: ValidatedPhoto[];
    }
  | IncidentFailure
> {
  const fields = [
    "assignmentId",
    "title",
    "category",
    "severity",
    "description",
  ] as const;
  for (const key of formData.keys()) {
    if (
      ![...fields, "photos"].some((field) => key === field) &&
      !key.startsWith("$ACTION_")
    )
      return incidentFailure("invalid_input");
  }
  if (fields.some((key) => formData.getAll(key).length !== 1))
    return incidentFailure("required_fields");
  const parsed = formSchema.safeParse(
    Object.fromEntries(fields.map((key) => [key, formData.get(key)])),
  );
  if (!parsed.success) {
    const failure = incidentFailure("required_fields");
    const message = {
      fr: "Champ obligatoire ou valeur invalide.",
      en: "Required field or invalid value.",
    };
    failure.fieldErrors = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (typeof field === "string" && fields.some((key) => key === field))
        failure.fieldErrors[field as IncidentField] = message;
    }
    return failure;
  }
  const photos = await validateIncidentPhotos(formData);
  return photos.success
    ? { success: true, data: parsed.data, photos: photos.photos }
    : photos;
}
