import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { CheckInPanel } from "@/components/check-in-panel";
import { CompletionPanel } from "@/components/completion-panel";
import { CompletionProof } from "@/components/completion-proof";
import { JobDetails } from "@/components/job-details";
import { requireUser } from "@/lib/auth/session";
import { ArrivalProof } from "@/components/arrival-proof";
import { getJobFor, getProofFor } from "@/lib/jobs";
import { otpStatusFor } from "@/lib/otp";

export const metadata = { title: "Job" };

export default async function EngineerJobPage({ params }: PageProps<"/engineer/jobs/[id]">) {
  const user = await requireUser("engineer");
  const { id } = await params;
  // Another engineer's job returns the same 404 as a job that does not exist.
  const row = await getJobFor(user, id);
  if (!row) notFound();
  const proof = await getProofFor(user, id);
  return (
    <AppShell user={user}>
      <Link href="/engineer" className="text-sm text-brand underline">
        Back to my jobs
      </Link>
      {row.job.status === "assigned" && <CheckInPanel jobId={row.job.id} />}
      <JobDetails job={row.job} engineerName={row.engineerName} />
      {proof && <ArrivalProof jobId={row.job.id} proof={proof} />}
      {row.job.status === "arrived" && proof && (
        <CompletionPanel
          jobId={row.job.id}
          clientPhone={row.job.clientPhone}
          otp={otpStatusFor(proof, new Date())}
        />
      )}
      {proof && <CompletionProof job={row.job} proof={proof} />}
    </AppShell>
  );
}
