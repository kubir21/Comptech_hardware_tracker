import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { requireUser } from "@/lib/auth/session";
import { listEngineers } from "@/lib/jobs";
import { JobForm } from "./job-form";

export const metadata = { title: "New job" };

export default async function NewJobPage() {
  const user = await requireUser("admin");
  const engineers = await listEngineers();
  return (
    <AppShell user={user}>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">New job</h1>
        <Link href="/admin" className="text-sm text-brand underline">
          Back to jobs
        </Link>
      </div>
      {engineers.length === 0 ? (
        <p className="glass p-4 text-sm">
          No active engineers yet. Add one with <code>pnpm user:create</code>.
        </p>
      ) : (
        <JobForm engineers={engineers} />
      )}
    </AppShell>
  );
}
