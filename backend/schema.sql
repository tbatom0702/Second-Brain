CREATE TABLE IF NOT EXISTS library (
    id int PRIMARY KEY CHECK (id=1),
    revision bigint NOT NULL,
    folders text[] NOT NULL
);
CREATE TABLE IF NOT EXISTS attachments (
    digest text PRIMARY KEY,
    content bytea NOT NULL CHECK(octet_length(content)<=52428800)
);
CREATE TABLE IF NOT EXISTS notes (
    id uuid PRIMARY KEY,
    data jsonb NOT NULL,
    attachment text REFERENCES attachments(digest)
);
CREATE TABLE IF NOT EXISTS versions (
    seq bigserial PRIMARY KEY,
    note_id uuid NOT NULL REFERENCES notes(id),
    data jsonb NOT NULL,
    attachment text REFERENCES attachments(digest)
);
CREATE INDEX IF NOT EXISTS versions_by_note ON versions(note_id,seq DESC);
GRANT SELECT,INSERT,UPDATE ON library,notes TO brain_web;
ALTER TABLE library ADD COLUMN IF NOT EXISTS routes jsonb;
GRANT SELECT,INSERT ON versions,attachments TO brain_web;
GRANT USAGE ON SEQUENCE versions_seq_seq TO brain_web;
CREATE TABLE IF NOT EXISTS ai_models (
 id uuid PRIMARY KEY, provider text NOT NULL, model text NOT NULL, secret bytea NOT NULL,
 currency text NOT NULL, input_rate numeric, output_rate numeric, enabled boolean NOT NULL,
 version uuid NOT NULL, UNIQUE(provider,model)
);
CREATE TABLE IF NOT EXISTS ai_allowed (
 note_id uuid PRIMARY KEY REFERENCES notes(id), approved_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_usage (
 id uuid PRIMARY KEY, created timestamptz DEFAULT now(), provider text NOT NULL, model text NOT NULL,
 currency text NOT NULL, kind text NOT NULL, status text NOT NULL, tokens_in bigint, tokens_out bigint, cost numeric
);
GRANT SELECT,INSERT,UPDATE,DELETE ON ai_models,ai_allowed TO brain_web;
GRANT SELECT,INSERT,UPDATE ON ai_usage TO brain_web;
ALTER TABLE ai_allowed ADD COLUMN IF NOT EXISTS model_id uuid REFERENCES ai_models(id) ON DELETE CASCADE;
CREATE TABLE IF NOT EXISTS review_tasks (
 id uuid PRIMARY KEY, spec jsonb NOT NULL, model_version uuid NOT NULL,
 version uuid NOT NULL, due timestamptz, seen jsonb NOT NULL DEFAULT '{}',
 deleted boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS review_runs (
 id uuid PRIMARY KEY, task uuid NOT NULL REFERENCES review_tasks(id),
 started timestamptz NOT NULL DEFAULT now(), finished timestamptz,
 state text NOT NULL, detail jsonb NOT NULL, result text NOT NULL DEFAULT '',
 message text NOT NULL DEFAULT '', archived uuid REFERENCES notes(id)
);
CREATE INDEX IF NOT EXISTS review_recent ON review_runs(started DESC);
CREATE INDEX IF NOT EXISTS review_due ON review_tasks(due) WHERE due IS NOT NULL;
GRANT SELECT,INSERT,UPDATE ON review_tasks,review_runs TO brain_web;
CREATE TABLE IF NOT EXISTS voice_config (
 id int PRIMARY KEY CHECK(id=1), binding bytea, session uuid,
 sync_cursor text NOT NULL DEFAULT '', asr_key bytea, auto_asr boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT '未连接', synced timestamptz
);
INSERT INTO voice_config(id) VALUES(1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS voice_items (
 note_id uuid PRIMARY KEY REFERENCES notes(id), event text NOT NULL UNIQUE,
 received timestamptz DEFAULT now(), origin text NOT NULL, raw_digest text REFERENCES attachments(digest),
 raw_name text NOT NULL, transcript text NOT NULL, engine text NOT NULL, state text NOT NULL,
 error text NOT NULL DEFAULT '', original_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_recent ON voice_items(received DESC);
GRANT SELECT,UPDATE ON voice_config TO brain_web;
GRANT SELECT,INSERT,UPDATE ON voice_items TO brain_web;
CREATE TABLE IF NOT EXISTS extractions (
 note_id uuid PRIMARY KEY REFERENCES notes(id),
 digest text NOT NULL REFERENCES attachments(digest),
 kind text NOT NULL, state text NOT NULL, requested_at bigint NOT NULL,
 updated timestamptz DEFAULT now(), result text NOT NULL DEFAULT '',
 message text NOT NULL DEFAULT ''
);
GRANT SELECT,INSERT,UPDATE ON extractions TO brain_web;
CREATE TABLE IF NOT EXISTS reading_actions (
 note_id uuid REFERENCES notes(id), digest text REFERENCES attachments(digest),
 revision bigint NOT NULL, items jsonb NOT NULL, PRIMARY KEY(note_id,digest)
);
GRANT SELECT,INSERT,UPDATE ON reading_actions TO brain_web;
