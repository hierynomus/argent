ALTER TABLE "subscriptions" ALTER COLUMN "counterparty_iban" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "match_name" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "direction" text DEFAULT 'DBIT' NOT NULL;