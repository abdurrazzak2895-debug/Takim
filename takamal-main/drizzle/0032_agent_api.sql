CREATE TABLE agent_api_keys (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  user_id integer NOT NULL,
  name text NOT NULL DEFAULT '',
  key_prefix text NOT NULL,
  key_hash text NOT NULL,
  scopes text NOT NULL DEFAULT 'read,write,booking',
  status text NOT NULL DEFAULT 'active',
  last_used_at integer,
  expires_at integer,
  created_by integer,
  revoked_at integer,
  created_at integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX agent_api_keys_hash_unique_idx ON agent_api_keys (key_hash);
--> statement-breakpoint
CREATE INDEX agent_api_keys_user_idx ON agent_api_keys (user_id, status);
--> statement-breakpoint
CREATE TABLE agent_api_search_quotas (
  user_id integer PRIMARY KEY NOT NULL,
  searches_left integer NOT NULL DEFAULT 60,
  reset_count integer NOT NULL DEFAULT 0,
  updated_at integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE agent_api_searches (
  id text PRIMARY KEY NOT NULL,
  user_id integer NOT NULL,
  passenger_id integer,
  occupation_id text NOT NULL DEFAULT '',
  category_id integer,
  city text NOT NULL DEFAULT '',
  exam_date text NOT NULL DEFAULT '',
  language_code text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'completed',
  result_json text NOT NULL DEFAULT '{}',
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX agent_api_searches_user_idx ON agent_api_searches (user_id, created_at);
--> statement-breakpoint
CREATE TABLE agent_api_orders (
  id text PRIMARY KEY NOT NULL,
  user_id integer NOT NULL,
  passenger_id integer,
  booking_id integer,
  reservation_id text,
  kind text NOT NULL DEFAULT 'booking',
  status text NOT NULL DEFAULT 'prepared',
  detail_json text NOT NULL DEFAULT '{}',
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX agent_api_orders_user_idx ON agent_api_orders (user_id, created_at);
--> statement-breakpoint
CREATE INDEX agent_api_orders_booking_idx ON agent_api_orders (booking_id);
--> statement-breakpoint
CREATE TABLE external_api_configs (
  provider text PRIMARY KEY NOT NULL,
  enabled integer NOT NULL DEFAULT 0,
  base_url text NOT NULL DEFAULT '',
  api_key_enc text NOT NULL DEFAULT '',
  key_hint text NOT NULL DEFAULT '',
  last_checked_at integer,
  last_status text NOT NULL DEFAULT '',
  updated_by integer,
  updated_at integer NOT NULL
);
