"use client";

import { useEffect, useRef, useState } from "react";
import { fileToJpeg, frameToJpeg } from "@/lib/client/image";

export type CaptureMethod = "camera" | "file_input";

/**
 * Live camera capture with a file-input fallback. Shared by check-in and
 * completion. The camera is released as soon as this step unmounts so the
 * phone's camera light goes off.
 */
export function PhotoStep({
  accuracy,
  onPhoto,
  onError,
}: {
  accuracy: number;
  onPhoto: (blob: Blob, method: CaptureMethod) => void;
  onError: (message: string | null) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraFailed, setCameraFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraFailed(true);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      } catch {
        if (!cancelled) setCameraFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      // Release the camera when leaving this step so the phone's camera light goes off.
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  const take = async () => {
    if (!videoRef.current) return;
    try {
      onPhoto(await frameToJpeg(videoRef.current), "camera");
    } catch {
      onError("Could not take the photo. Try again.");
    }
  };

  const picked = async (file: File | undefined) => {
    if (file) onPhoto(await fileToJpeg(file), "file_input");
  };

  return (
    <>
      <p className="text-sm text-muted">Location captured (accuracy about {Math.round(accuracy)} m). Now take a photo of the site or hardware.</p>
      {!cameraFailed && (
        <>
          <video ref={videoRef} playsInline muted autoPlay className="w-full rounded-lg bg-black" />
          <button onClick={take} disabled={!cameraReady} className="btn btn-primary">
            {cameraReady ? "Take photo" : "Starting camera"}
          </button>
        </>
      )}
      {cameraFailed && (
        <>
          <p className="text-sm text-muted">The camera could not be opened here. Use your phone camera instead.</p>
          <label className="btn btn-primary cursor-pointer">
            Open camera
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => picked(e.target.files?.[0])}
            />
          </label>
        </>
      )}
    </>
  );
}
