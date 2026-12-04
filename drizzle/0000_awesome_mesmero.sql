CREATE TYPE "public"."arrival_result" AS ENUM('verified', 'flagged');--> statement-breakpoint
CREATE TYPE "public"."capture_method" AS ENUM('camera', 'file_input');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('assigned', 'arrived', 'completed');--> statement-breakpoint
CREATE TYPE "public"."job_type" AS ENUM('delivery', 'repair');--> statement-breakpoint
CREATE TYPE "public"."outbox_status" AS ENUM('pending', 'sending', 'sent', 'failed', 'uncertain');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('admin', 'engineer');--> statement-breakpoint
CREATE TYPE "public"."verification_method" AS ENUM('otp', 'signature');--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"address" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_counters" (
	"year" integer PRIMARY KEY NOT NULL,
	"last_value" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_proofs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"arrived_at" timestamp with time zone,
	"arrival_lat" double precision,
	"arrival_lng" double precision,
	"arrival_accuracy_m" double precision,
	"distance_m" double precision,
	"arrival_result" "arrival_result",
	"flag_reason" text,
	"arrival_photo_path" text,
	"arrival_capture_method" "capture_method",
	"completed_at" timestamp with time zone,
	"completion_lat" double precision,
	"completion_lng" double precision,
	"completion_accuracy_m" double precision,
	"completion_photo_path" text,
	"completion_capture_method" "capture_method",
	"receiver_name" text,
	"notes" text,
	"verification_method" "verification_method",
	"signature_path" text,
	"otp_hash" text,
	"otp_expires_at" timestamp with time zone,
	"otp_verified" boolean DEFAULT false NOT NULL,
	"otp_attempts" integer DEFAULT 0 NOT NULL,
	"otp_send_count" integer DEFAULT 0 NOT NULL,
	"otp_last_sent_at" timestamp with time zone,
	"pdf_path" text,
	"pdf_generated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_code" text NOT NULL,
	"type" "job_type" NOT NULL,
	"status" "job_status" DEFAULT 'assigned' NOT NULL,
	"client_id" uuid,
	"client_name" text NOT NULL,
	"client_phone" text NOT NULL,
	"address" text NOT NULL,
	"site_lat" double precision NOT NULL,
	"site_lng" double precision NOT NULL,
	"hardware_details" text NOT NULL,
	"assigned_to" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_job_code_unique" UNIQUE("job_code")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"password_hash" text NOT NULL,
	"role" "role" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_phone_unique" UNIQUE("phone")
);
--> statement-breakpoint
CREATE TABLE "whatsapp_outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"job_id" uuid,
	"kind" text NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"to_phone" text NOT NULL,
	"message" text NOT NULL,
	"message_encrypted" boolean DEFAULT false NOT NULL,
	"attachment_path" text,
	"status" "outbox_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"last_error" text,
	"provider_message_id" text,
	"dedupe_key" text NOT NULL,
	"claimed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "whatsapp_outbox_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "worker_status" (
	"id" text PRIMARY KEY NOT NULL,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"whatsapp_authed" boolean,
	"detail" jsonb DEFAULT '{}'::jsonb
);
--> statement-breakpoint
ALTER TABLE "job_proofs" ADD CONSTRAINT "job_proofs_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbox" ADD CONSTRAINT "whatsapp_outbox_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_proofs_job_unique" ON "job_proofs" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "jobs_assigned_status_idx" ON "jobs" USING btree ("assigned_to","status");--> statement-breakpoint
CREATE INDEX "jobs_status_created_idx" ON "jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "outbox_due_idx" ON "whatsapp_outbox" USING btree ("status","next_attempt_at");