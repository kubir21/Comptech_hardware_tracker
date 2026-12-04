/**
 * Database schema for the Field Tracker.
 *
 * Design notes:
 * - All instants are timestamptz and come from the server clock (taken once per
 *   request and reused for the photo watermark), never a value sent by a phone.
 *   Display converts to Asia/Kolkata.
 * - job_proofs is one row per job (unique job_id) so a repeated tap cannot
 *   create a second proof.
 * - whatsapp_outbox carries `uncertain` and `sending` states because wacli can
 *   time out after WhatsApp accepted a message; a blind retry would duplicate it.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  bigserial,
  bigint,
} from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["admin", "engineer"]);
export const jobTypeEnum = pgEnum("job_type", ["delivery", "repair"]);
export const jobStatusEnum = pgEnum("job_status", ["assigned", "arrived", "completed"]);
export const arrivalResultEnum = pgEnum("arrival_result", ["verified", "flagged"]);
export const captureMethodEnum = pgEnum("capture_method", ["camera", "file_input"]);
export const verificationMethodEnum = pgEnum("verification_method", ["otp", "signature"]);
export const outboxStatusEnum = pgEnum("outbox_status", [
  "pending",
  "sending",
  "sent",
  "failed",
  "uncertain",
  // Withdrawn before sending (superseded or no longer wanted); message text is cleared.
  "cancelled",
]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  // E.164, unique: this is the login identifier.
  phone: text("phone").notNull().unique(),
  email: text("email"),
  passwordHash: text("password_hash").notNull(),
  role: roleEnum("role").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // SHA-256 of the cookie token; the raw token is never stored.
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const clients = pgTable("clients", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  address: text("address").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  createdAt: createdAt(),
});

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobCode: text("job_code").notNull().unique(),
    type: jobTypeEnum("type").notNull(),
    status: jobStatusEnum("status").notNull().default("assigned"),
    clientId: uuid("client_id").references(() => clients.id),
    clientName: text("client_name").notNull(),
    clientPhone: text("client_phone").notNull(),
    address: text("address").notNull(),
    siteLat: doublePrecision("site_lat").notNull(),
    siteLng: doublePrecision("site_lng").notNull(),
    hardwareDetails: text("hardware_details").notNull(),
    assignedTo: uuid("assigned_to")
      .notNull()
      .references(() => users.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("jobs_assigned_status_idx").on(t.assignedTo, t.status),
    index("jobs_status_created_idx").on(t.status, t.createdAt),
  ],
);

export const jobProofs = pgTable(
  "job_proofs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id),

    arrivedAt: timestamp("arrived_at", { withTimezone: true }),
    arrivalLat: doublePrecision("arrival_lat"),
    arrivalLng: doublePrecision("arrival_lng"),
    arrivalAccuracyM: doublePrecision("arrival_accuracy_m"),
    distanceM: doublePrecision("distance_m"),
    arrivalResult: arrivalResultEnum("arrival_result"),
    // Comma-separated reasons: off_site, low_accuracy.
    flagReason: text("flag_reason"),
    arrivalPhotoPath: text("arrival_photo_path"),
    arrivalCaptureMethod: captureMethodEnum("arrival_capture_method"),

    completedAt: timestamp("completed_at", { withTimezone: true }),
    completionLat: doublePrecision("completion_lat"),
    completionLng: doublePrecision("completion_lng"),
    completionAccuracyM: doublePrecision("completion_accuracy_m"),
    completionPhotoPath: text("completion_photo_path"),
    completionCaptureMethod: captureMethodEnum("completion_capture_method"),
    receiverName: text("receiver_name"),
    notes: text("notes"),

    verificationMethod: verificationMethodEnum("verification_method"),
    signaturePath: text("signature_path"),
    otpHash: text("otp_hash"),
    otpExpiresAt: timestamp("otp_expires_at", { withTimezone: true }),
    otpVerified: boolean("otp_verified").notNull().default(false),
    otpVerifiedAt: timestamp("otp_verified_at", { withTimezone: true }),
    otpAttempts: integer("otp_attempts").notNull().default(0),
    otpSendCount: integer("otp_send_count").notNull().default(0),
    otpLastSentAt: timestamp("otp_last_sent_at", { withTimezone: true }),

    pdfPath: text("pdf_path"),
    pdfGeneratedAt: timestamp("pdf_generated_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("job_proofs_job_unique").on(t.jobId)],
);

export const whatsappOutbox = pgTable(
  "whatsapp_outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    jobId: uuid("job_id").references(() => jobs.id),
    kind: text("kind").notNull(),
    // Higher first. OTPs jump ahead of receipts.
    priority: integer("priority").notNull().default(0),
    toPhone: text("to_phone").notNull(),
    // For OTP rows this holds ciphertext (messageEncrypted = true).
    message: text("message").notNull(),
    messageEncrypted: boolean("message_encrypted").notNull().default(false),
    attachmentPath: text("attachment_path"),
    status: outboxStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastError: text("last_error"),
    providerMessageId: text("provider_message_id"),
    dedupeKey: text("dedupe_key").notNull().unique(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("outbox_due_idx").on(t.status, t.nextAttemptAt)],
);

// One row per IST calendar year; incremented atomically so concurrent job
// creation never yields duplicate codes and the counter restarts each January.
export const jobCounters = pgTable("job_counters", {
  year: integer("year").primaryKey(),
  lastValue: bigint("last_value", { mode: "number" }).notNull(),
});

export const workerStatus = pgTable("worker_status", {
  id: text("id").primaryKey(),
  heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }).notNull().defaultNow(),
  whatsappAuthed: boolean("whatsapp_authed"),
  detail: jsonb("detail").$type<Record<string, unknown>>().default(sql`'{}'::jsonb`),
});

export type User = typeof users.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type JobProof = typeof jobProofs.$inferSelect;
export type OutboxRow = typeof whatsappOutbox.$inferSelect;
