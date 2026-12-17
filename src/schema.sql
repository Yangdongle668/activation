CREATE TABLE IF NOT EXISTS members(
 id uuid PRIMARY KEY, email_hash text UNIQUE NOT NULL, email text NOT NULL, created bigint NOT NULL,
 trial boolean DEFAULT false NOT NULL, plan text DEFAULT 'free' NOT NULL, expires bigint NOT NULL DEFAULT 0,
 frozen boolean DEFAULT false NOT NULL);
CREATE TABLE IF NOT EXISTS challenges(
 email_hash text PRIMARY KEY, code_hash text NOT NULL, attempts int DEFAULT 0, created bigint NOT NULL);
CREATE TABLE IF NOT EXISTS devices(
 id uuid PRIMARY KEY, owner uuid NOT NULL REFERENCES members ON DELETE CASCADE, installation text NOT NULL,
 name text NOT NULL, seen bigint NOT NULL, expires bigint NOT NULL, credential text NOT NULL UNIQUE, UNIQUE(owner,installation));
CREATE TABLE IF NOT EXISTS vouchers(
 digest text PRIMARY KEY, suffix text NOT NULL, days int NOT NULL CHECK(days BETWEEN 1 AND 3660),
 used_by uuid, expires bigint NOT NULL, revoked boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS grants(
 id text PRIMARY KEY, owner uuid NOT NULL REFERENCES members ON DELETE CASCADE, kind text NOT NULL, days int NOT NULL, stamp bigint NOT NULL);
CREATE TABLE IF NOT EXISTS audit(
 seq bigserial PRIMARY KEY, action text NOT NULL, subject text NOT NULL, stamp bigint NOT NULL, reason text NOT NULL);
CREATE TABLE IF NOT EXISTS tracks(
 id uuid PRIMARY KEY, owner uuid NOT NULL REFERENCES members ON DELETE CASCADE, send_key uuid NOT NULL, digest text NOT NULL,
 request_hash text NOT NULL, month text NOT NULL, premium boolean NOT NULL, created bigint NOT NULL, expires bigint NOT NULL,
 pixel boolean NOT NULL, status text NOT NULL, links text NOT NULL, UNIQUE(owner,send_key));
CREATE INDEX IF NOT EXISTS track_usage ON tracks(owner,month,status);
CREATE INDEX IF NOT EXISTS track_retention ON tracks(created);
CREATE TABLE IF NOT EXISTS events(
 seq bigserial PRIMARY KEY, track uuid NOT NULL REFERENCES tracks ON DELETE CASCADE, kind text NOT NULL,
 slot int NOT NULL, signal text NOT NULL, stamp bigint NOT NULL, bucket bigint NOT NULL, published boolean NOT NULL,
 UNIQUE(track,kind,slot,signal,bucket));
ALTER TABLE events ADD COLUMN IF NOT EXISTS source_detail text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS source_key text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS event_source_bucket ON events(track,kind,slot,signal,bucket,source_key);
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_track_kind_slot_signal_bucket_key;
CREATE INDEX IF NOT EXISTS event_lookup ON events(track,seq);
CREATE TABLE IF NOT EXISTS settings(id int PRIMARY KEY, monthly int NOT NULL, trial int NOT NULL, active boolean NOT NULL);
ALTER TABLE settings ADD COLUMN IF NOT EXISTS link_hosts text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS public_origin text;
-- Repair public links saved by the previous direct-to-Caddy deployment.
UPDATE settings SET public_origin=regexp_replace(public_origin, ':1763/?$', '')
 WHERE public_origin ~ '^https://[a-zA-Z0-9.-]+:1763/?$';
CREATE TABLE IF NOT EXISTS smtp_config(id int PRIMARY KEY CHECK(id=1), secret text NOT NULL);
INSERT INTO settings(id,monthly,trial,active) VALUES (1,10,14,true) ON CONFLICT DO NOTHING;
ALTER TABLE members ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE members ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS activation_links(
 email_hash text PRIMARY KEY, email text NOT NULL, kind text NOT NULL, digest text UNIQUE NOT NULL,
 created bigint NOT NULL, expires bigint NOT NULL);
CREATE INDEX IF NOT EXISTS activation_expiry ON activation_links(expires);
CREATE INDEX IF NOT EXISTS member_registration ON members(created DESC);
CREATE INDEX IF NOT EXISTS grants_owner ON grants(owner,stamp DESC);

CREATE TABLE IF NOT EXISTS mailbox_bindings(
 owner uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 address_key text NOT NULL, config text NOT NULL, updated bigint NOT NULL,
 PRIMARY KEY(owner,address_key));

CREATE TABLE IF NOT EXISTS signature_versions(
 owner uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 address_key text NOT NULL, revision uuid NOT NULL, parts integer NOT NULL,
 PRIMARY KEY(owner,address_key));
CREATE TABLE IF NOT EXISTS signature_chunks(
 owner uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 address_key text NOT NULL, revision uuid NOT NULL, part integer NOT NULL,
 payload text NOT NULL, updated bigint NOT NULL,
 PRIMARY KEY(owner,address_key,revision,part));

CREATE TABLE IF NOT EXISTS translation_config(id int PRIMARY KEY, secret text NOT NULL);

CREATE TABLE IF NOT EXISTS translation_days(
 scope text NOT NULL, day_no int NOT NULL, PRIMARY KEY(scope,day_no));
CREATE TABLE IF NOT EXISTS translation_usage(
 scope text NOT NULL, day_no int NOT NULL, mail text NOT NULL, active int NOT NULL DEFAULT 0,
 success boolean NOT NULL DEFAULT false, reported boolean NOT NULL DEFAULT false, stamp bigint NOT NULL,
 PRIMARY KEY(scope,day_no,mail), FOREIGN KEY(scope,day_no) REFERENCES translation_days ON DELETE CASCADE);

CREATE TABLE IF NOT EXISTS business_backups(owner uuid REFERENCES members(id) ON DELETE CASCADE,revision uuid,stamp bigint NOT NULL,payload text NOT NULL,PRIMARY KEY(owner,revision));
