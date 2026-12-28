ALTER TABLE qiwa_credentials ADD COLUMN provider text NOT NULL DEFAULT 'qiwa';
--> statement-breakpoint
ALTER TABLE qiwa_credentials ADD COLUMN external_passenger_id text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE pacco_pending_logins ADD COLUMN provider text NOT NULL DEFAULT 'pacco';
--> statement-breakpoint
ALTER TABLE pacco_pending_logins ADD COLUMN external_passenger_id text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE pacco_pending_logins ADD COLUMN credential_id integer;
