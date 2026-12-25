DROP INDEX "architectures_slug_idx";--> statement-breakpoint
DROP INDEX "architectures_public_idx";--> statement-breakpoint
DROP INDEX "messages_thread_idx";--> statement-breakpoint
DROP INDEX "runs_architecture_idx";--> statement-breakpoint
CREATE INDEX "versions_author_idx" ON "architecture_versions" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "architectures_fork_idx" ON "architectures" USING btree ("fork_of");--> statement-breakpoint
CREATE INDEX "messages_thread_seq_idx" ON "coach_messages" USING btree ("thread_id","seq");--> statement-breakpoint
CREATE INDEX "threads_user_idx" ON "coach_threads" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "threads_run_idx" ON "coach_threads" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "folders_parent_idx" ON "folders" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "runs_architecture_seq_idx" ON "simulation_runs" USING btree ("architecture_id","seq");--> statement-breakpoint
CREATE INDEX "runs_version_idx" ON "simulation_runs" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "runs_scenario_idx" ON "simulation_runs" USING btree ("scenario_id");