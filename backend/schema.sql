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
GRANT SELECT,INSERT ON versions,attachments TO brain_web;
GRANT USAGE ON SEQUENCE versions_seq_seq TO brain_web;
