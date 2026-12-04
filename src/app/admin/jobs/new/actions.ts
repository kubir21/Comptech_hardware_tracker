"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { createJob } from "@/lib/jobs";
import { resolveMapsLink } from "@/lib/maps-link";
import { normalizePhone } from "@/lib/phone";

export type NewJobState = {
  error?: string;
  values?: Record<string, string>;
};

const schema = z.object({
  type: z.enum(["delivery", "repair"]),
  clientName: z.string().trim().min(1, "Client name is required").max(120),
  clientPhone: z.string().trim().min(1, "Client phone is required"),
  address: z.string().trim().min(5, "Site address is required").max(500),
  hardwareDetails: z.string().trim().min(1, "Hardware or serial number is required").max(500),
  assignedTo: z.uuid("Choose an engineer"),
});

function toNumber(v: FormDataEntryValue | null): number | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function createJobAction(_prev: NewJobState, formData: FormData): Promise<NewJobState> {
  // Server actions are public endpoints; authorise here, not only on the page.
  const admin = await requireUser("admin");

  const values: Record<string, string> = {};
  for (const [k, v] of formData.entries()) if (typeof v === "string") values[k] = v;

  const parsed = schema.safeParse(values);
  if (!parsed.success) return { error: parsed.error.issues[0].message, values };

  const phone = normalizePhone(parsed.data.clientPhone);
  if (!phone) return { error: "Client phone number is not valid", values };

  let lat = toNumber(formData.get("siteLat"));
  let lng = toNumber(formData.get("siteLng"));
  if (lat === null || lng === null) {
    const link = String(formData.get("mapsLink") ?? "").trim();
    if (!link) return { error: "Paste a Google Maps link or enter the coordinates", values };
    const point = await resolveMapsLink(link);
    if (!point) {
      return { error: "Could not read a location from that link. Enter the coordinates below.", values };
    }
    if (point.confidence === "center") {
      // The link only gives the map centre. Show it for confirmation instead of saving it.
      return {
        error: "This link shows the map centre, not an exact pin. Check the coordinates below, then submit again.",
        values: { ...values, siteLat: String(point.lat), siteLng: String(point.lng) },
      };
    }
    lat = point.lat;
    lng = point.lng;
  }
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { error: "Coordinates are out of range", values };
  }

  const job = await createJob(admin, {
    ...parsed.data,
    clientPhone: phone,
    siteLat: lat,
    siteLng: lng,
  }).catch((err: unknown) => {
    console.error("createJob failed", err);
    return null;
  });
  if (!job) return { error: "Could not create the job. Check the engineer and try again.", values };

  redirect(`/admin/jobs/${job.id}`);
}
