ALTER TABLE "entry" ADD COLUMN "nocfo_voucher_id" integer;--> statement-breakpoint
ALTER TABLE "entry" ADD COLUMN "nocfo_sync_error" text;--> statement-breakpoint
ALTER TABLE "mileage" ADD COLUMN "rate" real;