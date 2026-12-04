"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LOCATE_HELP, LocateError, ensureFresh, locate, type Reading } from "@/lib/client/locate";
import { OtpVerifier } from "./otp-verifier";
import { PhotoStep, type CaptureMethod } from "./photo-step";
import { SignatureBox } from "./signature-box";

type Step = "idle" | "locating" | "photo" | "details" | "uploading";
type Method = "otp" | "signature";

type OtpInitial = { verified: boolean; codeOutstanding: boolean; sendsLeft: number; resendInSeconds: number };

export function CompletionPanel({
  jobId,
  clientPhone,
  otp,
}: {
  jobId: string;
  clientPhone: string;
  otp: OtpInitial;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("idle");
  const [reading, setReading] = useState<Reading | null>(null);
  const [liveAccuracy, setLiveAccuracy] = useState<number | null>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string; method: CaptureMethod } | null>(null);
  const [receiver, setReceiver] = useState("");
  const [notes, setNotes] = useState("");
  const [method, setMethod] = useState<Method>("otp");
  const [otpVerified, setOtpVerified] = useState(otp.verified);
  const [signature, setSignature] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const canSubmit =
    !!photo && receiver.trim().length > 0 && (method === "otp" ? otpVerified : signature !== null);

  const submit = async () => {
    if (!photo || !reading || !canSubmit) return;
    setError(null);
    setStep("uploading");
    try {
      const use = await ensureFresh(reading);
      if (use !== reading) setReading(use);

      const body = new FormData();
      body.set("photo", photo.blob, "completion.jpg");
      body.set("lat", String(use.lat));
      body.set("lng", String(use.lng));
      body.set("accuracy", String(use.accuracy));
      body.set("captureMethod", photo.method);
      body.set("receiverName", receiver.trim());
      body.set("notes", notes.trim());
      body.set("verificationMethod", method);
      if (method === "signature" && signature) body.set("signature", signature, "signature.png");

      const res = await fetch(`/api/jobs/${jobId}/complete`, { method: "POST", body });
      if (res.status === 401) {
        router.push(`/login?next=${encodeURIComponent(`/engineer/jobs/${jobId}`)}`);
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        if (data.code === "otp_required") setOtpVerified(false);
        setError(data.error ?? "Could not complete the job. Try again.");
        setStep("details");
        return;
      }
      router.refresh();
    } catch (err) {
      // Photo, notes and signature stay in memory, so a dropped connection only needs another tap.
      setError(err instanceof LocateError ? err.message : "No connection. Check your signal and try again.");
      setStep("details");
    }
  };

  return (
    <section className="glass flex flex-col gap-3 p-4" aria-live="polite">
      <h2 className="font-semibold">Complete the job</h2>

      {step === "idle" && (
        <>
          <p className="text-sm text-muted">
            When the work is done, record your location and a handover photo, then confirm with the customer.
          </p>
          <button onClick={start} className="btn btn-primary">
            Start completion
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
        <PhotoStep
          accuracy={reading.accuracy}
          onPhoto={(blob, m) => {
            setPhoto({ blob, url: URL.createObjectURL(blob), method: m });
            setStep("details");
          }}
          onError={setError}
        />
      )}

      {(step === "details" || step === "uploading") && photo && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview, not an optimisable asset */}
            <img src={photo.url} alt="Your handover photo" className="max-h-60 w-full rounded-lg object-contain bg-black/5" />
            <button
              type="button"
              disabled={step === "uploading"}
              onClick={() => {
                setPhoto(null);
                setStep("photo");
              }}
              className="btn btn-ghost min-h-10 self-start px-3 py-1 text-sm"
            >
              Retake photo
            </button>
          </div>

          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Received by
            <input
              value={receiver}
              onChange={(e) => setReceiver(e.target.value)}
              maxLength={120}
              autoComplete="off"
              placeholder="Name of the person who received it"
              className="field"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Notes (optional)
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={1000} className="field" />
          </label>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-sm font-medium">Customer confirmation</legend>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Confirmation method">
              {(
                [
                  ["otp", "WhatsApp code"],
                  ["signature", "Signature"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={method === value}
                  onClick={() => setMethod(value)}
                  className={`btn min-h-11 ${method === value ? "btn-primary" : "btn-ghost"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {method === "otp" ? (
              <OtpVerifier
                jobId={jobId}
                clientPhone={clientPhone}
                initial={otp}
                verified={otpVerified}
                onVerified={() => setOtpVerified(true)}
              />
            ) : (
              <>
                <p className="text-sm text-muted">Ask the customer to sign with a finger in the box.</p>
                <SignatureBox onChange={setSignature} />
              </>
            )}
          </fieldset>

          <button onClick={submit} disabled={!canSubmit || step === "uploading"} className="btn btn-primary">
            {step === "uploading" ? "Completing" : "Complete job"}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}
