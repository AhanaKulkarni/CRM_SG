-- Additive migration for individual employee login/logout & heartbeat session tracking
CREATE TABLE IF NOT EXISTS "employee_sessions" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "employee_name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "login_at" TIMESTAMP(3) NOT NULL,
  "logout_at" TIMESTAMP(3),
  "last_active_at" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Online',
  "logout_type" TEXT NOT NULL DEFAULT '',
  "forced_by" TEXT DEFAULT '',
  "ist_date" TEXT NOT NULL,
  "duration_sec" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "employee_sessions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "employee_sessions_user_id_ist_date_idx" ON "employee_sessions" ("user_id", "ist_date");
CREATE INDEX IF NOT EXISTS "employee_sessions_status_last_active_at_idx" ON "employee_sessions" ("status", "last_active_at");
