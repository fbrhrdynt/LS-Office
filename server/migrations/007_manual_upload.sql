-- Manual uploads: the Director posts the approved video themself (no connected account yet) and marks it done.
ALTER TABLE publication_jobs ADD COLUMN IF NOT EXISTS manual boolean NOT NULL DEFAULT false;
