ALTER TABLE admin_collection ADD COLUMN missing INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admin_collection ADD COLUMN missing_combos INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admin_collection ADD COLUMN last_run_at INTEGER;
