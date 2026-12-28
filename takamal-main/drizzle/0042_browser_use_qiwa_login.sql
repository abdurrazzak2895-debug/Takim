ALTER TABLE pacco_pending_logins ADD COLUMN browser_session_id TEXT;
--> statement-breakpoint
ALTER TABLE pacco_pending_logins ADD COLUMN browser_run_id TEXT;
--> statement-breakpoint
ALTER TABLE pacco_pending_logins ADD COLUMN browser_otp_run_id TEXT;
