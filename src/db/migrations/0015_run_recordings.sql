CREATE TABLE run_recordings (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  uploaded_at INTEGER NOT NULL,
  recording TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_run_recordings_uploaded ON run_recordings(uploaded_at);
