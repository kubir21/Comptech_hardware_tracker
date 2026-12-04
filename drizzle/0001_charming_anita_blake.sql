ALTER TYPE "public"."outbox_status" ADD VALUE 'cancelled';--> statement-breakpoint
ALTER TABLE "job_proofs" ADD COLUMN "otp_verified_at" timestamp with time zone;