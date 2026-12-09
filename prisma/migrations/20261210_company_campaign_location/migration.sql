-- Additive, non-destructive migration for Company-Wise Operations (BrainNeti / StartAppGuru),
-- Campaign Management, Location-based Leads, and Follow-up Lifecycle.
-- Preserves 100% of existing leads, call_logs, recordings, employees, and authorised_users.

ALTER TABLE "authorised_users"
  ADD COLUMN IF NOT EXISTS "operational_company" TEXT DEFAULT '';

ALTER TABLE "employees"
  ADD COLUMN IF NOT EXISTS "operational_company" TEXT DEFAULT '';

ALTER TABLE "leads"
  ADD COLUMN IF NOT EXISTS "country" TEXT DEFAULT 'India',
  ADD COLUMN IF NOT EXISTS "state" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "pincode" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "locality" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "operational_company" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "campaign_id" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "campaign_name" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "assigned_at" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "updated_by" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "last_updated_at" TEXT DEFAULT '';

ALTER TABLE "reminders"
  ADD COLUMN IF NOT EXISTS "operational_company" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "lead_id" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "acknowledged" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "completed_at" TEXT DEFAULT '';

ALTER TABLE "marketing_campaigns"
  ADD COLUMN IF NOT EXISTS "operational_company" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "description" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "lead_source" TEXT DEFAULT 'Website',
  ADD COLUMN IF NOT EXISTS "assigned_callers" JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE "call_logs"
  ADD COLUMN IF NOT EXISTS "operational_company" TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS "campaign_id" TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS "leads_operational_company_idx" ON "leads"("operational_company");
CREATE INDEX IF NOT EXISTS "leads_campaign_id_idx" ON "leads"("campaign_id");
CREATE INDEX IF NOT EXISTS "leads_state_city_idx" ON "leads"("state", "city");
