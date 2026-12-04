-- Chats moved to Voltron's chat store (chats.sqlite), so a to-do's chat_id
-- is no longer a foreign key into this database's chats table. The chat
-- hook unlinks a deleted chat's to-dos instead (chat_id = NULL, as before).
CREATE TABLE todos_new (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  chat_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  file TEXT,
  line INTEGER,
  severity TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO todos_new(id, workspace_id, chat_id, kind, title, detail, file, line, severity, status, note, created_at, updated_at)
  SELECT id, workspace_id, chat_id, kind, title, detail, file, line, severity, status, note, created_at, updated_at FROM todos;
DROP TABLE todos;
ALTER TABLE todos_new RENAME TO todos;
CREATE INDEX todos_workspace ON todos(workspace_id, status);
