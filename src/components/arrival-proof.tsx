import type { JobProof } from "@/db/schema";
import { describeDistance } from "@/lib/arrival";
import { formatIst } from "@/lib/format";
import { mapsUrl } from "@/lib/jobs";

const REASON_TEXT: Record<string, string> = {
  off_site: "More than 150 m from the site pin",
  low_accuracy: "GPS accuracy was worse than 150 m",
};

export function ArrivalProof({ jobId, proof }: { jobId: string; proof: JobProof }) {
  if (!proof.arrivedAt || proof.arrivalLat === null || proof.arrivalLng === null) return null;
  const verified = proof.arrivalResult === "verified";
  const reasons = (proof.flagReason ?? "").split(",").filter(Boolean);

  return (
    <section className="glass flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Arrival proof</h2>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            verified ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900"
          }`}
        >
          {verified ? "Verified on site" : "Flagged"}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted">Arrived</dt>
        <dd>{formatIst(proof.arrivedAt)}</dd>
        <dt className="text-muted">Distance</dt>
        <dd>{proof.distanceM === null ? "-" : `${describeDistance(proof.distanceM)} from the site pin`}</dd>
        <dt className="text-muted">GPS accuracy</dt>
        <dd>{proof.arrivalAccuracyM === null ? "-" : `about ${Math.round(proof.arrivalAccuracyM)} m`}</dd>
        <dt className="text-muted">Photo source</dt>
        <dd>{proof.arrivalCaptureMethod === "camera" ? "Live camera" : "Phone camera app or file picker"}</dd>
      </dl>
      {reasons.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-red-900">
          {reasons.map((r) => (
            <li key={r}>{REASON_TEXT[r] ?? r}</li>
          ))}
        </ul>
      )}
      <a
        href={mapsUrl(proof.arrivalLat, proof.arrivalLng)}
        target="_blank"
        rel="noopener noreferrer"
        className="btn btn-ghost"
      >
        Open arrival location in Google Maps
      </a>
      {proof.arrivalPhotoPath && (
        // eslint-disable-next-line @next/next/no-img-element -- private, authenticated file; must not go through the image optimiser
        <img
          src={`/api/jobs/${jobId}/files/arrival-photo`}
          alt="Arrival photo with time and location watermark"
          className="w-full rounded-lg bg-black/5"
          loading="lazy"
        />
      )}
    </section>
  );
}
