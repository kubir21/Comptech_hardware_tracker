import { JOB_TYPE_LABEL, formatIst } from "@/lib/format";
import { mapsUrl } from "@/lib/jobs";
import type { Job } from "@/db/schema";
import { StatusBadge } from "./status-badge";

export function JobDetails({ job, engineerName }: { job: Job; engineerName: string }) {
  const rows: [string, React.ReactNode][] = [
    ["Type", JOB_TYPE_LABEL[job.type]],
    ["Client", job.clientName],
    ["Client phone", <a key="p" href={`tel:${job.clientPhone}`} className="text-brand underline">{job.clientPhone}</a>],
    ["Address", job.address],
    ["Hardware", job.hardwareDetails],
    ["Engineer", engineerName],
    ["Created", formatIst(job.createdAt)],
  ];
  return (
    <section className="glass flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{job.jobCode}</h1>
        <StatusBadge status={job.status} />
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <a
        href={mapsUrl(job.siteLat, job.siteLng)}
        target="_blank"
        rel="noopener noreferrer"
        className="btn btn-ghost"
      >
        Open site in Google Maps
      </a>
    </section>
  );
}
