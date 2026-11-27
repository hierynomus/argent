CREATE TABLE "label_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_sub" text NOT NULL,
	"category_id" uuid NOT NULL,
	"field" text NOT NULL,
	"op" text NOT NULL,
	"value" text NOT NULL,
	"direction" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "label_rules" ADD CONSTRAINT "label_rules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;