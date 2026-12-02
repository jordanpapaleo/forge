-- The model connection a chat last ran on (connections::Connection id); NULL
-- means the agent's own login.
ALTER TABLE chats ADD COLUMN connection TEXT;
