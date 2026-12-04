import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { StatusBadge } from "@/components/status-badge";
import { requireUser } from "@/lib/auth/session";
import { JOB_TYPE_LABEL, formatIst } from "@/lib/format";
import { listJobs } from "@/lib/jobs";

export const metadata = { title: "My jobs" };

export default async function EngineerHome() {
  const user = await requireUser("engineer");
  const rows = await listJobs(user);
  const open = rows.filter((j) => j.status !== "completed");
  const done = rows.filter((j) => j.status === "completed");

  return (
    <AppShell user={user}>
      <h1 className="text-xl font-semibold">My jobs</h1>
      <JobList title="To do" rows={open} empty="Nothing assigned right now." />
      {done.length > 0 && <JobList title="Completed" rows={done} />}
    </AppShell>
  );
}

function JobList({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: Awaited<ReturnType<typeof listJobs>>;
  empty?: string;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{title}</h2>
      {rows.length === 0 ? (
        <p className="glass p-4 text-sm text-muted">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((j) => (
            <li key={j.id}>
              <Link href={`/engineer/jobs/${j.id}`} className="glass flex flex-col gap-1.5 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{j.jobCode}</span>
                  <StatusBadge status={j.status} />
                </div>
                <span>{j.clientName}</span>
                <span className="text-sm text-muted">{j.address}</span>
                <span className="text-xs text-muted">
                  {JOB_TYPE_LABEL[j.type]} - {formatIst(j.createdAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
