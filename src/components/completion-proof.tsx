import type { Job, JobProof } from "@/db/schema";
import { describeDistance } from "@/lib/arrival";
import { formatIst } from "@/lib/format";
import { haversineMeters } from "@/lib/geo";
import { mapsUrl } from "@/lib/jobs";

export function CompletionProof({ job, proof }: { job: Job; proof: JobProof }) {
  if (!proof.completedAt || proof.completionLat === null || proof.completionLng === null) return null;
  const fromSite = haversineMeters(
    { lat: proof.completionLat, lng: proof.completionLng },
    { lat: job.siteLat, lng: job.siteLng },
  );

  return (
    <section className="glass flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Completion proof</h2>
        <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-900">
          {proof.verificationMethod === "otp" ? "Confirmed by WhatsApp code" : "Confirmed by signature"}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-muted">Completed</dt>
        <dd>{formatIst(proof.completedAt)}</dd>
        <dt className="text-muted">Received by</dt>
        <dd className="break-words">{proof.receiverName}</dd>
        {proof.notes && (
          <>
            <dt className="text-muted">Notes</dt>
            <dd className="whitespace-pre-wrap break-words">{proof.notes}</dd>
          </>
        )}
        {proof.verificationMethod === "otp" && proof.otpVerifiedAt && (
          <>
            <dt className="text-muted">Code verified</dt>
            <dd>{formatIst(proof.otpVerifiedAt)}</dd>
          </>
        )}
        <dt className="text-muted">Location</dt>
        <dd>
          {describeDistance(fromSite)} from the site pin
          {proof.completionAccuracyM !== null ? `, accuracy about ${Math.round(proof.completionAccuracyM)} m` : ""}
        </dd>
        <dt className="text-muted">Photo source</dt>
        <dd>{proof.completionCaptureMethod === "camera" ? "Live camera" : "Phone camera app or file picker"}</dd>
      </dl>
      <a
        href={mapsUrl(proof.completionLat, proof.completionLng)}
        target="_blank"
        rel="noopener noreferrer"
        className="btn btn-ghost"
      >
        Open completion location in Google Maps
      </a>
      {proof.completionPhotoPath && (
        // eslint-disable-next-line @next/next/no-img-element -- private, authenticated file; must not go through the image optimiser
        <img
          src={`/api/jobs/${job.id}/files/completion-photo`}
          alt="Handover photo with time and location watermark"
          className="w-full rounded-lg bg-black/5"
          loading="lazy"
        />
      )}
      {proof.signaturePath && (
        <figure className="flex flex-col gap-1">
          {/* eslint-disable-next-line @next/next/no-img-element -- private, authenticated file */}
          <img
            src={`/api/jobs/${job.id}/files/signature`}
            alt="Customer signature"
            className="w-full max-w-sm rounded-lg border border-line bg-white"
            loading="lazy"
          />
          <figcaption className="text-xs text-muted">Customer signature</figcaption>
        </figure>
      )}
      {proof.pdfPath ? (
        <a href={`/api/jobs/${job.id}/files/receipt`} className="btn btn-primary">
          Download PDF receipt
        </a>
      ) : (
        <p className="text-sm text-muted">The PDF receipt is not ready yet. It normally takes a few seconds; refresh the page to check.</p>
      )}
    </section>
  );
}
