"use client";

import { useEffect, useState } from "react";

type Initial = { verified: boolean; codeOutstanding: boolean; sendsLeft: number; resendInSeconds: number };

type ApiError = { error?: string; retryAfterSeconds?: number };

/** Sends a WhatsApp code to the customer and checks what the customer reads out. */
export function OtpVerifier({
  jobId,
  clientPhone,
  initial,
  verified,
  onVerified,
}: {
  jobId: string;
  clientPhone: string;
  initial: Initial;
  verified: boolean;
  onVerified: () => void;
}) {
  const [sent, setSent] = useState(initial.codeOutstanding);
  const [sendsLeft, setSendsLeft] = useState(initial.sendsLeft);
  const [cooldown, setCooldown] = useState(initial.resendInSeconds);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown > 0]); // eslint-disable-line react-hooks/exhaustive-deps -- restart only when the countdown starts or ends

  const post = async (path: string, body?: unknown) => {
    const res = await fetch(`/api/jobs/${jobId}/otp/${path}`, {
      method: "POST",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as ApiError & Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  };

  const send = async () => {
    setBusy("send");
    setError(null);
    setNotice(null);
    try {
      const { ok, data } = await post("send");
      if (ok) {
        setSent(true);
        setCode("");
        setSendsLeft(Number(data.sendsLeft ?? 0));
        setCooldown(Number(data.resendInSeconds ?? 60));
        setNotice(`A code was sent to ${clientPhone} on WhatsApp.`);
      } else {
        if (data.retryAfterSeconds) setCooldown(data.retryAfterSeconds);
        setError(data.error ?? "Could not send the code.");
      }
    } catch {
      setError("No connection. Check your signal and try again.");
    } finally {
      setBusy(null);
    }
  };

  const verify = async () => {
    setBusy("verify");
    setError(null);
    try {
      const { ok, data } = await post("verify", { code });
      if (ok) onVerified();
      else {
        setError(data.error ?? "That code did not work.");
        setCode("");
      }
    } catch {
      setError("No connection. Check your signal and try again.");
    } finally {
      setBusy(null);
    }
  };

  if (verified) {
    return <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">Customer verified with a WhatsApp code.</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        The customer gets a 4-digit code on WhatsApp at {clientPhone}. Ask them to read it out, then enter it here.
      </p>
      <button
        type="button"
        onClick={send}
        disabled={busy !== null || cooldown > 0 || sendsLeft <= 0}
        className="btn btn-ghost"
      >
        {busy === "send"
          ? "Sending"
          : sendsLeft <= 0
            ? "No more codes for this job"
            : cooldown > 0
              ? `Send again in ${cooldown}s`
              : sent
                ? "Send a new code"
                : "Send code to customer"}
      </button>
      {sent && (
        <div className="flex gap-2">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            maxLength={4}
            aria-label="4-digit code from the customer"
            placeholder="0000"
            className="field text-center text-xl tracking-[0.4em]"
          />
          <button
            type="button"
            onClick={verify}
            disabled={busy !== null || code.length !== 4}
            className="btn btn-primary"
          >
            {busy === "verify" ? "Checking" : "Verify"}
          </button>
        </div>
      )}
      {notice && <p className="text-sm text-emerald-900">{notice}</p>}
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      <p className="text-xs text-muted">No WhatsApp? Use the signature option instead.</p>
    </div>
  );
}
