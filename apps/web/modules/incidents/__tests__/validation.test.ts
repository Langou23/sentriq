import { describe, expect, it } from "vitest";
import { MAX_PHOTO_BYTES } from "../types";
import { validateIncidentForm, validateIncidentPhotos } from "../validation";
import { assignmentId, otherAgentId, siteId } from "./query-client";

const pngBytes = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1,
];

function imageFile(
  type = "image/png",
  bytes: readonly number[] = pngBytes,
): File {
  return new File([new Uint8Array(bytes)], "camera.png", { type });
}

function incidentForm(): FormData {
  const form = new FormData();
  form.set("assignmentId", assignmentId);
  form.set("title", "  Observation on patrol  ");
  form.set("category", "intrusion");
  form.set("severity", "modere");
  form.set("description", "  Observed an open door.  ");
  return form;
}

describe("incident form validation", () => {
  it("validates and trims the authored text without requiring a photo", async () => {
    expect(await validateIncidentForm(incidentForm())).toMatchObject({
      success: true,
      data: {
        assignmentId,
        title: "Observation on patrol",
        category: "intrusion",
        severity: "modere",
        description: "Observed an open door.",
      },
      photos: [],
    });
  });

  it.each(["assignmentId", "title", "category", "severity", "description"])(
    "requires %s with bilingual feedback",
    async (field) => {
      const form = incidentForm();
      form.delete(field);
      const result = await validateIncidentForm(form);
      expect(result.success).toBe(false);
      if (result.success)
        throw new Error("Expected missing incident fields to fail.");
      expect(result.message.fr.trim()).not.toBe("");
      expect(result.message.en.trim()).not.toBe("");
      expect(result.message.fr).not.toBe(result.message.en);
    },
  );

  it.each(["title", "description"])(
    "rejects whitespace-only %s",
    async (field) => {
      const form = incidentForm();
      form.set(field, " \t\n ");
      expect((await validateIncidentForm(form)).success).toBe(false);
    },
  );

  it.each([
    { field: "assignmentId", value: "invalid-uuid" },
    { field: "category", value: "unauthorized-category" },
    { field: "severity", value: "unauthorized-severity" },
  ])("rejects an unknown $field value", async ({ field, value }) => {
    const form = incidentForm();
    form.set(field, value);
    expect((await validateIncidentForm(form)).success).toBe(false);
  });

  it.each([
    { field: "agent_id", value: otherAgentId },
    { field: "site_id", value: siteId },
    { field: "siteId", value: siteId },
    { field: "work_session_id", value: assignmentId },
    { field: "status", value: "ferme" },
    { field: "created_at", value: "2000-01-01T00:00:00Z" },
  ])("refuses client control over $field", async ({ field, value }) => {
    const form = incidentForm();
    form.set(field, value);
    expect((await validateIncidentForm(form)).success).toBe(false);
  });

  it("refuses duplicate scalar fields instead of choosing a different identity", async () => {
    const form = incidentForm();
    form.append("assignmentId", otherAgentId);
    expect((await validateIncidentForm(form)).success).toBe(false);
  });
});

describe("incident photo validation", () => {
  it.each([
    { type: "image/png", bytes: pngBytes, extension: "png" },
    {
      type: "image/jpeg",
      bytes: [255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1],
      extension: "jpg",
    },
    {
      type: "image/webp",
      bytes: [82, 73, 70, 70, 20, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 32],
      extension: "webp",
    },
  ])(
    "accepts a $type signature and derives its extension",
    async ({ type, bytes, extension }) => {
      const form = new FormData();
      form.append("photos", imageFile(type, bytes));
      const result = await validateIncidentPhotos(form);
      expect(result.success).toBe(true);
      if (!result.success) throw new Error("Expected a valid image signature.");
      expect(result.photos).toHaveLength(1);
      expect(result.photos[0].contentType).toBe(type);
      expect(result.photos[0].extension).toBe(extension);
      expect(Array.from(result.photos[0].bytes)).toEqual(bytes);
    },
  );

  it("ignores only the browser's empty file placeholder", async () => {
    const form = new FormData();
    form.append(
      "photos",
      new File([], "", { type: "application/octet-stream" }),
    );
    expect(await validateIncidentPhotos(form)).toMatchObject({
      success: true,
      photos: [],
    });
  });

  it("accepts the maximum three images", async () => {
    const form = new FormData();
    for (let index = 0; index < 3; index += 1)
      form.append("photos", imageFile());
    const result = await validateIncidentPhotos(form);
    expect(result.success).toBe(true);
    if (!result.success) throw new Error("Expected three images to be valid.");
    expect(result.photos).toHaveLength(3);
  });

  it("rejects a fourth photo before upload", async () => {
    const form = new FormData();
    for (let index = 0; index < 4; index += 1)
      form.append("photos", imageFile());
    expect(await validateIncidentPhotos(form)).toMatchObject({
      success: false,
      code: "too_many_photos",
    });
  });

  it("accepts an image exactly at the byte limit", async () => {
    const bytes = new Uint8Array(MAX_PHOTO_BYTES);
    bytes.set(pngBytes);
    const form = new FormData();
    form.append(
      "photos",
      new File([bytes], "camera.png", { type: "image/png" }),
    );
    expect((await validateIncidentPhotos(form)).success).toBe(true);
  });

  it("rejects an image one byte over the limit", async () => {
    const form = new FormData();
    form.append(
      "photos",
      new File([new Uint8Array(MAX_PHOTO_BYTES + 1)], "camera.png", {
        type: "image/png",
      }),
    );
    expect(await validateIncidentPhotos(form)).toMatchObject({
      success: false,
      code: "photo_too_large",
    });
  });

  it.each(["image/svg+xml", "image/gif", "application/pdf"])(
    "refuses the unsafe or unsupported MIME type %s",
    async (type) => {
      const form = new FormData();
      form.append("photos", imageFile(type));
      expect(await validateIncidentPhotos(form)).toMatchObject({
        success: false,
        code: "photo_format",
      });
    },
  );

  it("rejects a spoofed MIME type whose bytes are from another format", async () => {
    const form = new FormData();
    form.append("photos", imageFile("image/jpeg", pngBytes));
    expect(await validateIncidentPhotos(form)).toMatchObject({
      success: false,
      code: "photo_format",
    });
  });

  it("rejects arbitrary text labeled as an image", async () => {
    const form = new FormData();
    form.append(
      "photos",
      new File(["not an image"], "camera.png", { type: "image/png" }),
    );
    expect(await validateIncidentPhotos(form)).toMatchObject({
      success: false,
      code: "photo_format",
    });
  });
});
