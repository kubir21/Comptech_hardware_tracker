"use server";

import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { dummyHash, verifyPassword } from "@/lib/auth/password";
import {
  clearLoginFailures,
  isLoginBlocked,
  recordLoginFailure,
} from "@/lib/auth/rate-limit";
import { createSession, destroySession, homePathFor } from "@/lib/auth/session";
import { normalizePhone } from "@/lib/phone";

export type LoginState = { error?: string };

// Only same-site paths; anything else would make login an open redirect.
function safeNext(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  return value;
}

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const phone = normalizePhone(String(formData.get("phone") ?? ""));
  const password = String(formData.get("password") ?? "");
  if (!phone || !password) return { error: "Enter your phone number and password." };

  // Behind Nginx the client address arrives in X-Forwarded-For; Nginx overwrites it.
  const ip = (await headers()).get("x-forwarded-for")?.split(",").pop()?.trim() ?? "unknown";
  const keys = [`phone:${phone}`, `ip:${ip}`];
  if (keys.some((k) => isLoginBlocked(k))) {
    return { error: "Too many failed attempts. Try again in 15 minutes." };
  }

  const [user] = await db().select().from(users).where(eq(users.phone, phone)).limit(1);
  // Always run one hash comparison so timing does not reveal which numbers exist.
  const ok = await verifyPassword(password, user?.passwordHash ?? (await dummyHash()));
  if (!user || !user.active || !ok) {
    keys.forEach((k) => recordLoginFailure(k));
    return { error: "Incorrect phone number or password." };
  }

  clearLoginFailures(`phone:${phone}`);
  await createSession(user.id);
  redirect(safeNext(formData.get("next")) ?? homePathFor(user.role));
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect("/login");
}
