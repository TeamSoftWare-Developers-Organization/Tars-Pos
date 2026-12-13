CREATE TYPE "public"."backup_status" AS ENUM('success', 'failed');--> statement-breakpoint
CREATE TYPE "public"."periodic_inventory_status" AS ENUM('in_progress', 'completed', 'cancelled');--> statement-breakpoint
CREATE TABLE "ai_insights_predictions" (
	"id" serial PRIMARY KEY NOT NULL,
	"insight_type" varchar(60) NOT NULL,
	"product_id" integer,
	"title" varchar(200) NOT NULL,
	"payload" jsonb NOT NULL,
	"confidence_score" numeric(5, 2) DEFAULT '85.00' NOT NULL,
	"is_resolved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"file_path" text NOT NULL,
	"file_size_bytes" integer DEFAULT 0 NOT NULL,
	"status" "backup_status" DEFAULT 'success' NOT NULL,
	"engine" varchar(30) DEFAULT 'pg_dump' NOT NULL,
	"message" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "periodic_inventories" (
	"id" serial PRIMARY KEY NOT NULL,
	"warehouse_id" integer NOT NULL,
	"conducted_by_user_id" integer,
	"status" "periodic_inventory_status" DEFAULT 'in_progress' NOT NULL,
	"total_variance_value" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"notes" text,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "periodic_inventory_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"inventory_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"system_quantity" numeric(12, 3) NOT NULL,
	"actual_quantity" numeric(12, 3) NOT NULL,
	"variance_quantity" numeric(12, 3) NOT NULL,
	"variance_value" numeric(14, 2) NOT NULL,
	"notes" text
);
--> statement-breakpoint
ALTER TABLE "ai_insights_predictions" ADD CONSTRAINT "ai_insights_predictions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "periodic_inventories" ADD CONSTRAINT "periodic_inventories_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "periodic_inventories" ADD CONSTRAINT "periodic_inventories_conducted_by_user_id_users_id_fk" FOREIGN KEY ("conducted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "periodic_inventory_items" ADD CONSTRAINT "periodic_inventory_items_inventory_id_periodic_inventories_id_fk" FOREIGN KEY ("inventory_id") REFERENCES "public"."periodic_inventories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "periodic_inventory_items" ADD CONSTRAINT "periodic_inventory_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;