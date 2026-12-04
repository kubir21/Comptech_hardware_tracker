import "server-only";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { Job, JobProof } from "@/db/schema";
import { describeDistance } from "@/lib/arrival";
import { ARRIVAL_RADIUS_M, LOW_ACCURACY_M } from "@/lib/geo";
import { COMPANY } from "@/lib/company";
import { JOB_TYPE_LABEL, formatIst } from "@/lib/format";
import { mapsUrl } from "@/lib/jobs";

/**
 * Builds the Comptech PDF receipt for a completed job.
 *
 * pdfkit instead of a headless browser: a 2 GB droplet cannot spare the RAM for
 * Chromium, and a receipt is a fixed layout. Fonts are the bundled DejaVu files
 * (same as the photo watermark), passed to the constructor so pdfkit never loads
 * its built-in Helvetica metrics from node_modules, which bundlers break.
 *
 * Every value printed here was recorded by the server (times, distances,
 * verification), so the receipt matches the database and the photo watermarks.
 */
const FONT_DIR = path.join(process.cwd(), "assets", "fonts");
const REGULAR = path.join(FONT_DIR, "DejaVuSans.ttf");
const BOLD = path.join(FONT_DIR, "DejaVuSans-Bold.ttf");
const LOGO = path.join(process.cwd(), "assets", "receipt", "logo.png");

const BRAND = "#5C0F26";
const MUTED = "#555555";
const MARGIN = 40;
const LABEL_W = 130;

export type ReceiptInput = {
  job: Job;
  proof: JobProof;
  engineerName: string;
  arrivalPhoto: Buffer | null;
  completionPhoto: Buffer | null;
  signature: Buffer | null;
  generatedAt: Date;
};

// The receipt states measurements rather than labels like "Flagged": a customer
// reading it should see what was measured and judge it, not an internal verdict.
function distanceText(distanceM: number): string {
  const side = distanceM <= ARRIVAL_RADIUS_M ? "within" : "beyond";
  return `${describeDistance(distanceM)}, ${side} the ${ARRIVAL_RADIUS_M} m on-site limit`;
}

function accuracyText(accuracyM: number): string {
  const m = Math.round(accuracyM);
  return accuracyM > LOW_ACCURACY_M ? `about ${m} m (weak signal)` : `about ${m} m`;
}

function mapLink(lat: number, lng: number) {
  return { text: `${lat.toFixed(5)}, ${lng.toFixed(5)} (Google Maps)`, url: mapsUrl(lat, lng) };
}

export async function buildReceiptPdf(input: ReceiptInput): Promise<Buffer> {
  const { job, proof } = input;
  const doc = new PDFDocument({
    size: "A4",
    margin: MARGIN,
    font: REGULAR,
    info: { Title: `${COMPANY.name} receipt ${job.jobCode}`, Author: COMPANY.name },
  });
  doc.registerFont("regular", REGULAR);
  doc.registerFont("bold", BOLD);

  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN;
  const ensure = (h: number) => {
    if (doc.y + h > bottom()) doc.addPage();
  };

  // Header: logo, company block, receipt title on the right.
  doc.image(LOGO, MARGIN, MARGIN, { fit: [72, 42] });
  doc.font("bold").fontSize(18).fillColor(BRAND).text(COMPANY.name, MARGIN + 84, MARGIN + 2, { width: 280 });
  const details = [
    COMPANY.gstin ? `GSTIN: ${COMPANY.gstin}` : null,
    COMPANY.address,
    [COMPANY.phone, COMPANY.email].filter(Boolean).join("  |  ") || null,
  ].filter((v): v is string => Boolean(v));
  doc.font("regular").fontSize(9).fillColor(MUTED);
  for (const line of details) doc.text(line, MARGIN + 84, doc.y, { width: 280 });

  doc
    .font("bold")
    .fontSize(14)
    .fillColor("#000")
    .text(`${JOB_TYPE_LABEL[job.type]} receipt`, MARGIN, MARGIN + 2, { width, align: "right" });
  doc.font("regular").fontSize(10).text(job.jobCode, { width, align: "right" });
  doc.fontSize(9).fillColor(MUTED).text(`Issued ${formatIst(input.generatedAt)}`, { width, align: "right" });

  const ruleY = Math.max(doc.y, MARGIN + 50) + 10;
  doc.moveTo(MARGIN, ruleY).lineTo(MARGIN + width, ruleY).lineWidth(1.5).strokeColor(BRAND).stroke();
  doc.y = ruleY + 12;

  const section = (title: string) => {
    ensure(60);
    doc.moveDown(0.4);
    doc.font("bold").fontSize(11).fillColor(BRAND).text(title, MARGIN, doc.y, { width });
    doc.moveDown(0.25);
  };
  const row = (label: string, value: string | null | undefined, link?: string) => {
    if (!value) return;
    const valueW = width - LABEL_W;
    doc.font("regular").fontSize(10);
    const h = Math.max(doc.heightOfString(value, { width: valueW }), 12);
    ensure(h + 4);
    const y = doc.y;
    doc.fillColor(MUTED).text(label, MARGIN, y, { width: LABEL_W - 8 });
    doc
      .fillColor(link ? "#1a4fa0" : "#000")
      .text(value, MARGIN + LABEL_W, y, { width: valueW, link, underline: Boolean(link) });
    doc.y = y + h + 4;
  };

  section("Customer");
  row("Name", job.clientName);
  row("Phone", job.clientPhone);
  row("Site address", job.address);

  section("Job");
  row("Type", JOB_TYPE_LABEL[job.type]);
  row("Hardware / serial", job.hardwareDetails);
  row("Engineer", input.engineerName);

  section("Arrival");
  row("Arrived at", formatIst(proof.arrivedAt));
  if (proof.distanceM !== null) row("Distance from site", distanceText(proof.distanceM));
  if (proof.arrivalAccuracyM !== null) row("GPS accuracy", accuracyText(proof.arrivalAccuracyM));
  if (proof.arrivalLat !== null && proof.arrivalLng !== null) {
    const map = mapLink(proof.arrivalLat, proof.arrivalLng);
    row("Map", map.text, map.url);
  }

  section("Completion");
  row("Completed at", formatIst(proof.completedAt));
  row("Received by", proof.receiverName);
  row("Notes", proof.notes);
  row(
    "Confirmed by",
    proof.verificationMethod === "otp"
      ? `WhatsApp code given by the customer (${formatIst(proof.otpVerifiedAt)})`
      : proof.verificationMethod === "signature"
        ? "Signed by the customer (see below)"
        : null,
  );
  if (proof.completionLat !== null && proof.completionLng !== null) {
    const map = mapLink(proof.completionLat, proof.completionLng);
    row("Map", map.text, map.url);
  }

  // Photos side by side; each already carries the server-burned watermark.
  const photos = [
    { label: "Arrival photo", data: input.arrivalPhoto },
    { label: "Completion photo", data: input.completionPhoto },
  ].filter((p): p is { label: string; data: Buffer } => p.data !== null);
  if (photos.length) {
    section("Photos");
    const gap = 15;
    const boxW = (width - gap) / 2;
    const boxH = 170;
    ensure(boxH + 20);
    const top = doc.y;
    photos.forEach((p, i) => {
      const x = MARGIN + i * (boxW + gap);
      doc.font("regular").fontSize(9).fillColor(MUTED).text(p.label, x, top, { width: boxW });
      doc.image(p.data, x, top + 14, { fit: [boxW, boxH], align: "center" });
    });
    doc.y = top + 14 + boxH + 6;
  }

  if (input.signature) {
    section("Customer signature");
    const sigW = 220;
    const sigH = 70;
    ensure(sigH + 10);
    const top = doc.y;
    doc.rect(MARGIN, top, sigW, sigH).lineWidth(0.5).strokeColor("#999").stroke();
    doc.image(input.signature, MARGIN + 4, top + 4, { fit: [sigW - 8, sigH - 8], align: "center", valign: "center" });
    doc.y = top + sigH + 6;
  }

  // Footer pinned to the bottom of the last page instead of flowing after the
  // content, so a full page does not spill one small line onto a blank page 2.
  const footerLines = ["All times are in IST, taken from the Comptech server clock.", COMPANY.footer].filter(
    (v): v is string => Boolean(v),
  );
  doc.font("regular").fontSize(8);
  const footerH = footerLines.reduce((h, l) => h + doc.heightOfString(l, { width }) + 2, 0);
  if (doc.y + 8 > bottom() - footerH) doc.addPage();
  let fy = bottom() - footerH;
  doc.fillColor(MUTED);
  // Text that ends exactly on the bottom margin makes pdfkit start a new page;
  // the footer is placed by hand, so lift the margin while drawing it.
  const savedBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  for (const line of footerLines) {
    doc.text(line, MARGIN, fy, { width });
    fy += doc.heightOfString(line, { width }) + 2;
  }
  doc.page.margins.bottom = savedBottom;

  doc.end();
  return done;
}
