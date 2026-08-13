ALTER TABLE "events" ADD COLUMN "starts_at" timestamp;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "latitude" numeric(10, 7);--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "longitude" numeric(10, 7);