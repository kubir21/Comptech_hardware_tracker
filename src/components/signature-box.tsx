"use client";

import SignaturePad from "signature_pad";
import { useEffect, useRef } from "react";

/**
 * Finger-drawn signature. Reports a transparent PNG blob after each stroke, or
 * null when empty; the server re-validates and flattens it.
 */
export function SignatureBox({ onChange }: { onChange: (png: Blob | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const padRef = useRef<SignaturePad | null>(null);
  const changeRef = useRef(onChange);

  useEffect(() => {
    changeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pad = new SignaturePad(canvas, { penColor: "#000000", minWidth: 1.2, maxWidth: 3.2 });
    padRef.current = pad;

    // Match the canvas bitmap to its CSS size and the screen's pixel ratio so strokes stay sharp.
    // Resizing clears a canvas, so the drawn strokes are re-applied afterwards.
    const fit = () => {
      const data = pad.toData();
      const ratio = Math.max(window.devicePixelRatio || 1, 1);
      canvas.width = canvas.offsetWidth * ratio;
      canvas.height = canvas.offsetHeight * ratio;
      canvas.getContext("2d")?.scale(ratio, ratio);
      pad.clear();
      pad.fromData(data);
    };
    fit();
    window.addEventListener("resize", fit);

    const emit = () => {
      if (pad.isEmpty()) changeRef.current(null);
      else canvas.toBlob((b) => changeRef.current(b), "image/png");
    };
    pad.addEventListener("endStroke", emit);

    return () => {
      window.removeEventListener("resize", fit);
      pad.off();
    };
  }, []);

  return (
    <div className="flex flex-col gap-2">
      {/* touch-action none stops the page scrolling while the customer signs */}
      <canvas
        ref={canvasRef}
        aria-label="Signature area"
        className="h-44 w-full touch-none rounded-lg border border-line bg-white"
      />
      <button
        type="button"
        onClick={() => {
          padRef.current?.clear();
          changeRef.current(null);
        }}
        className="btn btn-ghost min-h-10 self-start px-3 py-1 text-sm"
      >
        Clear
      </button>
    </div>
  );
}
