CREATE TABLE admin_collection_accounts (
  admin_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  account_ids TEXT NOT NULL
);
