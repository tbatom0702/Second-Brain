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
ALTER TABLE library ADD COLUMN IF NOT EXISTS catalog_version int NOT NULL DEFAULT 0;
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
ALTER TABLE ai_models ADD COLUMN IF NOT EXISTS endpoint text;
ALTER TABLE ai_models ADD COLUMN IF NOT EXISTS vision boolean NOT NULL DEFAULT false;
ALTER TABLE ai_models ADD COLUMN IF NOT EXISTS structured boolean NOT NULL DEFAULT false;
ALTER TABLE ai_models ADD COLUMN IF NOT EXISTS tested uuid;
CREATE TABLE IF NOT EXISTS ai_gateway (
 id int PRIMARY KEY CHECK (id=1), active uuid REFERENCES ai_models(id) ON DELETE SET NULL
);
-- 原有局域网配置仅在首次升级时接管，停用或删除后不自动选择其他模型。
UPDATE ai_models SET vision=true,structured=true WHERE provider='qwen3-8-27b'
 AND NOT EXISTS (SELECT 1 FROM ai_gateway);
INSERT INTO ai_gateway VALUES (1,(SELECT id FROM ai_models WHERE provider='qwen3-8-27b'
 AND model='Qwen3.8-27B')) ON CONFLICT DO NOTHING;
GRANT SELECT,UPDATE ON ai_gateway TO brain_web;
CREATE OR REPLACE VIEW ai_default AS
 SELECT m.id FROM ai_gateway d JOIN ai_models m ON m.id=d.active
 WHERE m.enabled AND m.provider IN ('qwen3-8-27b','局域网兼容接口');
GRANT SELECT ON ai_default TO brain_web;
CREATE TABLE IF NOT EXISTS ai_zone_policy (
 zone text PRIMARY KEY CHECK (zone IN ('本机','局域网')), inherit boolean NOT NULL DEFAULT true
);
INSERT INTO ai_zone_policy(zone) VALUES ('本机'),('局域网') ON CONFLICT DO NOTHING;
GRANT SELECT,UPDATE ON ai_zone_policy TO brain_web;
CREATE OR REPLACE VIEW ai_zones AS
 SELECT id,CASE WHEN provider='局域网兼容接口' AND endpoint ~ '^https?://127[.]0[.]0[.]1:' THEN '本机'
 WHEN provider IN ('局域网兼容接口','qwen3-8-27b') THEN '局域网' ELSE '云端' END AS zone
 FROM ai_models;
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
CREATE TABLE IF NOT EXISTS ai_folder_policy (
 folder text PRIMARY KEY, mode text NOT NULL CHECK(mode IN ('block','manual','auto'))
);
CREATE TABLE IF NOT EXISTS ai_denied (note_id uuid PRIMARY KEY REFERENCES notes(id));
GRANT SELECT,INSERT,UPDATE,DELETE ON ai_folder_policy,ai_denied TO brain_web;
-- 最近一级目录规则优先。显式禁用跨版本保留，允许仅对当前版本有效。
CREATE OR REPLACE VIEW ai_access AS
 SELECT n.id AS note_id, CASE WHEN g.note_id IS NOT NULL THEN g.model_id ELSE lan.id END AS model_id
 FROM notes n
 LEFT JOIN ai_allowed g ON g.note_id=n.id AND g.approved_at=(n.data->>'at')::bigint
 LEFT JOIN ai_default lan ON true
 LEFT JOIN ai_zones z ON z.id=lan.id
 LEFT JOIN ai_zone_policy p ON p.zone=z.zone
 LEFT JOIN LATERAL (SELECT mode FROM ai_folder_policy
   WHERE n.data->>'folder'=folder OR starts_with(n.data->>'folder',folder||'/')
   ORDER BY length(folder) DESC LIMIT 1) f ON true
 WHERE NOT (n.data->>'trash')::boolean
 AND NOT EXISTS (SELECT 1 FROM ai_denied d WHERE d.note_id=n.id)
 AND coalesce(f.mode,'auto')<>'block'
 AND CASE coalesce((n.data->>'privacy')::int,1)
 WHEN 3 THEN false
 WHEN 2 THEN g.model_id=lan.id
 ELSE coalesce((n.data->>'privacy')::int,1) IN (0,1) AND
 (g.note_id IS NOT NULL OR (coalesce(f.mode,'auto')='auto' AND lan.id IS NOT NULL AND p.inherit)) END;
GRANT SELECT ON ai_access TO brain_web;
CREATE TABLE IF NOT EXISTS ai_routes (
 task text PRIMARY KEY, main uuid NOT NULL REFERENCES ai_models(id),
 main_version uuid NOT NULL, standby uuid REFERENCES ai_models(id), standby_version uuid,
 CHECK (main IS DISTINCT FROM standby)
);
GRANT SELECT,INSERT,UPDATE,DELETE ON ai_routes TO brain_web;
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS model_id uuid;
CREATE INDEX IF NOT EXISTS usage_latest ON ai_usage(model_id,created DESC);
-- 固定路由失效时暂停，不能自动回到默认模型。
CREATE OR REPLACE VIEW ai_targets AS
 SELECT t.task,m.id,z.zone FROM
 (VALUES ('chat'),('assist'),('review'),('sorting'),('vision'),('discovery')) AS t(task)
 LEFT JOIN ai_routes r ON r.task=t.task LEFT JOIN ai_default d ON true
 JOIN ai_models m ON m.id=coalesce(r.main,d.id) AND m.enabled
 AND (r.main IS NULL OR (m.version=r.main_version AND m.tested=m.version))
 AND (t.task<>'vision' OR m.vision)
 JOIN ai_zones z ON z.id=m.id;
CREATE OR REPLACE VIEW ai_route_scope AS
 SELECT n.id AS note_id,g.model_id AS explicit_id,g.note_id IS NOT NULL AS granted,
 coalesce((n.data->>'privacy')::int,1) AS privacy,coalesce(f.mode,'auto') AS mode
 FROM notes n
 LEFT JOIN ai_allowed g ON g.note_id=n.id AND g.approved_at=(n.data->>'at')::bigint
 LEFT JOIN LATERAL (SELECT mode FROM ai_folder_policy WHERE n.data->>'folder'=folder
   OR starts_with(n.data->>'folder',folder||'/') ORDER BY length(folder) DESC LIMIT 1) f ON true
 WHERE NOT (n.data->>'trash')::boolean AND coalesce(f.mode,'auto')<>'block'
 AND NOT EXISTS (SELECT 1 FROM ai_denied d WHERE d.note_id=n.id);
CREATE OR REPLACE VIEW ai_task_grants AS
 SELECT t.task,t.id AS model_id,s.note_id FROM ai_targets t CROSS JOIN ai_route_scope s
 WHERE (s.privacy IN (0,1) AND ((s.granted AND (s.explicit_id=t.id OR s.explicit_id IS NULL))
   OR (NOT s.granted AND s.mode='auto' AND t.zone IN (SELECT zone FROM ai_zone_policy WHERE inherit))))
 OR (s.privacy=2 AND s.explicit_id=t.id AND t.zone<>'云端' AND t.id IN (SELECT id FROM ai_default));
GRANT SELECT ON ai_zones,ai_route_scope,ai_targets,ai_task_grants TO brain_web;
CREATE TABLE IF NOT EXISTS sorting_config (
 id int PRIMARY KEY CHECK (id=1), enabled boolean NOT NULL, since bigint NOT NULL
);
INSERT INTO sorting_config VALUES(1,true,(extract(epoch FROM now())*1000)::bigint)
 ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS sorting (
 note_id uuid PRIMARY KEY REFERENCES notes(id), token uuid NOT NULL,
 stamp text NOT NULL, state text NOT NULL, proposal jsonb, message text DEFAULT '',
 updated timestamptz NOT NULL DEFAULT now(), archived uuid REFERENCES notes(id)
);
GRANT SELECT,UPDATE ON sorting_config TO brain_web;
GRANT SELECT,INSERT,UPDATE ON sorting TO brain_web;
