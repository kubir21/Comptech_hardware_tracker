import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { JobDetails } from "@/components/job-details";
import { requireUser } from "@/lib/auth/session";
import { ArrivalProof } from "@/components/arrival-proof";
import { CompletionProof } from "@/components/completion-proof";
import { getJobFor, getProofFor } from "@/lib/jobs";

export const metadata = { title: "Job" };

export default async function AdminJobPage({ params }: PageProps<"/admin/jobs/[id]">) {
  const user = await requireUser("admin");
  const { id } = await params;
  const row = await getJobFor(user, id);
  if (!row) notFound();
  const proof = await getProofFor(user, id);
  return (
    <AppShell user={user}>
      <Link href="/admin" className="text-sm text-brand underline">
        Back to jobs
      </Link>
      <JobDetails job={row.job} engineerName={row.engineerName} />
      {proof ? <ArrivalProof jobId={row.job.id} proof={proof} /> : <p className="glass p-4 text-sm text-muted">No arrival recorded yet.</p>}
      {proof && <CompletionProof job={row.job} proof={proof} />}
    </AppShell>
  );
}
