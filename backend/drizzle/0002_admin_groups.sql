ALTER TABLE "menu_groups" ADD COLUMN "is_active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_groups" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "option_values" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;