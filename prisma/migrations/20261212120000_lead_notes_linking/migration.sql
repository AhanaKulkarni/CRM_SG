-- Additive migration to link notes directly to leads & calls and track edit audit history
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "lead_id" TEXT DEFAULT '';
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "call_id" TEXT DEFAULT '';
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "author_id" TEXT DEFAULT '';
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "edited_by" TEXT DEFAULT '';
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "edited_at" TEXT DEFAULT '';
ALTER TABLE "notes" ADD COLUMN IF NOT EXISTS "edit_history" JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS "notes_lead_id_idx" ON "notes" ("lead_id");
