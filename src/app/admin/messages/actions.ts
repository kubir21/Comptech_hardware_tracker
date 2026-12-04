"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { OutboxAdminError, dismissMessage, resendMessage, type NoticeCode } from "@/lib/outbox-admin";

function messageId(formData: FormData): number | null {
  const id = Number(formData.get("id"));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function handle(formData: FormData, op: "resend" | "dismiss") {
  // Server actions are public endpoints; authorise here, not only on the page.
  const admin = await requireUser("admin");
  const id = messageId(formData);
  // Only a fixed code travels in the URL, so a crafted link cannot put arbitrary
  // text on an admin screen.
  let notice: NoticeCode = "gone";
  if (id) {
    try {
      if (op === "resend") await resendMessage(admin, id);
      else await dismissMessage(admin, id);
      notice = op === "resend" ? "resent" : "dismissed";
    } catch (err) {
      if (!(err instanceof OutboxAdminError)) throw err;
      notice = err.code;
    }
  }
  revalidatePath("/admin/messages");
  redirect(`/admin/messages?notice=${notice}`);
}

export async function resendAction(formData: FormData) {
  await handle(formData, "resend");
}

export async function dismissAction(formData: FormData) {
  await handle(formData, "dismiss");
}
