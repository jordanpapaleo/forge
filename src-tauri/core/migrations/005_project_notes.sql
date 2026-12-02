-- A workspace's project notes folder (any folder; a Helm project when notes_helm).
ALTER TABLE workspaces ADD COLUMN notes_path TEXT;
ALTER TABLE workspaces ADD COLUMN notes_helm INTEGER NOT NULL DEFAULT 0;
