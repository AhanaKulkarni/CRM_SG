ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "deleted_at" TEXT DEFAULT '';
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "deleted_by" TEXT DEFAULT '';
CREATE INDEX IF NOT EXISTS "leads_deleted_at_idx" ON "leads"("deleted_at");
