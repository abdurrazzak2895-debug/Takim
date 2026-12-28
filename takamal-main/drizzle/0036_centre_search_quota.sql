CREATE TABLE IF NOT EXISTS centre_search_quotas (
  user_id integer PRIMARY KEY NOT NULL,
  searches_left integer DEFAULT 0 NOT NULL,
  reset_count integer DEFAULT 0 NOT NULL,
  updated_at integer NOT NULL
);
