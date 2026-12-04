import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { StatusBadge } from "@/components/status-badge";
import { WhatsappHealthBanner } from "@/components/whatsapp-health";
import { requireUser } from "@/lib/auth/session";
import { JOB_TYPE_LABEL, formatIst } from "@/lib/format";
import { listJobs } from "@/lib/jobs";

export const metadata = { title: "Jobs" };

const FILTERS = [
  { key: undefined, label: "All" },
  { key: "assigned", label: "Assigned" },
  { key: "arrived", label: "Arrived" },
  { key: "completed", label: "Completed" },
] as const;

export default async function AdminHome({ searchParams }: PageProps<"/admin">) {
  const user = await requireUser("admin");
  const { status } = await searchParams;
  const active = FILTERS.find((f) => f.key === status)?.key;
  const rows = await listJobs(user, { status: active });

  return (
    <AppShell user={user}>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Jobs</h1>
        <Link href="/admin/jobs/new" className="btn btn-primary">
          New job
        </Link>
      </div>

      <WhatsappHealthBanner />

      <nav className="flex gap-2 overflow-x-auto" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <Link
            key={f.label}
            href={f.key ? `/admin?status=${f.key}` : "/admin"}
            aria-current={active === f.key ? "page" : undefined}
            className={`btn min-h-10 px-3 py-1 text-sm ${active === f.key ? "btn-primary" : "btn-ghost"}`}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <p className="glass p-4 text-sm text-muted">No jobs yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((j) => (
            <li key={j.id}>
              <Link href={`/admin/jobs/${j.id}`} className="glass flex flex-col gap-1.5 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{j.jobCode}</span>
                  <StatusBadge status={j.status} />
                </div>
                <span>{j.clientName}</span>
                <span className="text-sm text-muted">
                  {JOB_TYPE_LABEL[j.type]} - {j.engineerName} - {formatIst(j.createdAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
