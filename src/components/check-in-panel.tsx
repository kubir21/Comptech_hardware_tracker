"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LOCATE_HELP, LocateError, ensureFresh, locate, type Reading } from "@/lib/client/locate";
import { PhotoStep, type CaptureMethod } from "./photo-step";

type Step = "idle" | "locating" | "photo" | "review" | "uploading";

export function CheckInPanel({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("idle");
  const [reading, setReading] = useState<Reading | null>(null);
  const [liveAccuracy, setLiveAccuracy] = useState<number | null>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string; method: CaptureMethod } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Free the preview URL when the photo is replaced or the panel unmounts.
  useEffect(() => {
    return () => {
      if (photo) URL.revokeObjectURL(photo.url);
    };
  }, [photo]);

  const start = useCallback(async () => {
    setError(null);
    setStep("locating");
    setLiveAccuracy(null);
    try {
      setReading(await locate({ onProgress: (r) => setLiveAccuracy(r.accuracy) }));
      setStep("photo");
    } catch (err) {
      setError(err instanceof LocateError ? err.message : LOCATE_HELP.unavailable);
      setStep("idle");
    }
  }, []);

  const keepPhoto = (blob: Blob, method: CaptureMethod) => {
    setPhoto({ blob, url: URL.createObjectURL(blob), method });
    setStep("review");
  };

  const submit = async () => {
    if (!photo || !reading) return;
    setError(null);
    setStep("uploading");
    try {
      // A reading from several minutes ago no longer describes where the engineer stands.
      const use = await ensureFresh(reading);
      if (use !== reading) setReading(use);
      const body = new FormData();
      body.set("photo", photo.blob, "arrival.jpg");
      body.set("lat", String(use.lat));
      body.set("lng", String(use.lng));
      body.set("accuracy", String(use.accuracy));
      body.set("captureMethod", photo.method);

      const res = await fetch(`/api/jobs/${jobId}/arrive`, { method: "POST", body });
      if (res.status === 401) {
        router.push(`/login?next=${encodeURIComponent(`/engineer/jobs/${jobId}`)}`);
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? "Could not record your arrival. Try again.");
        setStep("review");
        return;
      }
      router.refresh();
    } catch (err) {
      // Keep the photo and reading so a dropped connection only needs another tap.
      setError(err instanceof LocateError ? err.message : "No connection. Check your signal and try again.");
      setStep("review");
    }
  };

  return (
    <section className="glass flex flex-col gap-3 p-4" aria-live="polite">
      <h2 className="font-semibold">Check in on arrival</h2>

      {step === "idle" && (
        <>
          <p className="text-sm text-muted">
            Stand at the client site. The app records your location and a live photo, then notifies the admin.
          </p>
          <button onClick={start} className="btn btn-primary">
            I have arrived
          </button>
        </>
      )}

      {step === "locating" && (
        <p className="text-sm">
          Getting your location
          {liveAccuracy !== null ? `, accuracy about ${Math.round(liveAccuracy)} m` : ""}. This can take up to 20 seconds.
        </p>
      )}

      {step === "photo" && reading && (
        <PhotoStep accuracy={reading.accuracy} onPhoto={keepPhoto} onError={setError} />
      )}

      {(step === "review" || step === "uploading") && photo && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview, not an optimisable asset */}
          <img src={photo.url} alt="Your arrival photo" className="max-h-80 w-full rounded-lg object-contain bg-black/5" />
          <div className="flex gap-3">
            <button
              onClick={() => {
                setPhoto(null);
                setStep("photo");
              }}
              disabled={step === "uploading"}
              className="btn btn-ghost flex-1"
            >
              Retake
            </button>
            <button onClick={submit} disabled={step === "uploading"} className="btn btn-primary flex-1">
              {step === "uploading" ? "Sending" : "Submit arrival"}
            </button>
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
