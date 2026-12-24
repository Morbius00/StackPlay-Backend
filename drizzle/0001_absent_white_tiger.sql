CREATE TYPE "public"."member_role" AS ENUM('viewer', 'editor');--> statement-breakpoint
CREATE TABLE "architecture_members" (
	"architecture_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "member_role" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "architecture_members_architecture_id_user_id_pk" PRIMARY KEY("architecture_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "architectures" ADD COLUMN "public_can_edit" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "architecture_members" ADD CONSTRAINT "architecture_members_architecture_id_architectures_id_fk" FOREIGN KEY ("architecture_id") REFERENCES "public"."architectures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "architecture_members" ADD CONSTRAINT "architecture_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "members_user_idx" ON "architecture_members" USING btree ("user_id");