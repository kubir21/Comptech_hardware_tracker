/**
 * Creates local development accounts. Refuses to run unless the database is on
 * localhost, so it can never plant known accounts on the droplet.
 * The shared password comes from DEV_SEED_PASSWORD in .env.
 * Pass --with-job to also create one assigned demo job (handy for trying check-in).
 */
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { createJob } from "@/lib/jobs";
import { env } from "@/lib/env";

const ACCOUNTS = [
  { name: "Dev Admin", phone: "+919000000001", role: "admin" as const },
  { name: "Dev Asha", phone: "+919000000002", role: "engineer" as const },
  { name: "Dev Ravi", phone: "+919000000003", role: "engineer" as const },
];

async function main() {
  const host = new URL(env().DATABASE_URL).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    throw new Error(`seed-dev only runs against a local database, not ${host}`);
  }
  const password = process.env.DEV_SEED_PASSWORD;
  if (!password || password.length < 10) throw new Error("Set DEV_SEED_PASSWORD (10+ chars) in .env");

  const passwordHash = await hashPassword(password);
  for (const a of ACCOUNTS) {
    await db()
      .insert(users)
      .values({ ...a, passwordHash })
      .onConflictDoUpdate({ target: users.phone, set: { name: a.name, role: a.role, passwordHash, active: true } });
    console.log(`seeded ${a.role} ${a.name} ${a.phone}`);
  }
  if (process.argv.includes("--with-job")) {
    const [admin] = await db().select().from(users).where(eq(users.phone, ACCOUNTS[0].phone));
    const [asha] = await db().select().from(users).where(eq(users.phone, ACCOUNTS[1].phone));
    const job = await createJob(
      { id: admin.id, name: admin.name, phone: admin.phone, role: "admin" },
      {
        type: "repair",
        clientName: "Gupta Electronics",
        clientPhone: "+919811100000",
        address: "Lajpat Nagar Market, New Delhi",
        siteLat: 28.5677,
        siteLng: 77.2433,
        hardwareDetails: "HP LaserJet M404, SN HP404",
        assignedTo: asha.id,
      },
    );
    console.log(`created demo job ${job.jobCode} (${job.id}) for ${asha.name}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
