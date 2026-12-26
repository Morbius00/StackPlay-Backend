CREATE TABLE "visits" (
	"day" date NOT NULL,
	"visitor_id" uuid NOT NULL,
	"user_id" uuid,
	CONSTRAINT "visits_day_visitor_id_pk" PRIMARY KEY("day","visitor_id")
);
--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;