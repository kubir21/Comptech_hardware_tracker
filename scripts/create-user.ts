/**
 * Creates (or updates the password of) a user. User management is CLI-only for
 * the MVP; there is no sign-up page.
 *
 *   pnpm user:create --name "Asha" --phone 9876543210 --role engineer
 *
 * The password is read from the PASSWORD env var or prompted without echo, so
 * it never lands in shell history or process listings.
 */
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { normalizePhone } from "@/lib/phone";

async function promptHidden(label: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // Suppress echo while the password is typed.
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => {};
  process.stdout.write(label);
  return new Promise((resolve) =>
    rl.question("", (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    }),
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      name: { type: "string" },
      phone: { type: "string" },
      role: { type: "string" },
      email: { type: "string" },
      deactivate: { type: "boolean", default: false },
    },
  });
  const phone = values.phone ? normalizePhone(values.phone) : null;
  if (!phone) throw new Error("--phone is required and must be a valid number");

  if (values.deactivate) {
    const res = await db().update(users).set({ active: false }).where(eq(users.phone, phone)).returning({ id: users.id });
    console.log(res.length ? `deactivated ${phone}` : "no such user");
    return;
  }
  if (!values.name) throw new Error("--name is required");
  if (values.role !== "admin" && values.role !== "engineer") throw new Error("--role must be admin or engineer");

  const password = process.env.PASSWORD ?? (await promptHidden("Password (min 10 chars): "));
  if (password.length < 10) throw new Error("Password must be at least 10 characters");

  const passwordHash = await hashPassword(password);
  await db()
    .insert(users)
    .values({ name: values.name, phone, email: values.email, role: values.role, passwordHash })
    .onConflictDoUpdate({
      target: users.phone,
      set: { name: values.name, role: values.role, email: values.email, passwordHash, active: true },
    });
  console.log(`saved ${values.role} ${values.name} (${phone})`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
