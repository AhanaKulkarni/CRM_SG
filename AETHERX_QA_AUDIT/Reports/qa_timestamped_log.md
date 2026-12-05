# AetherX CRM — Timestamped QA Video Log

- **Recording File:** `AETHERX_QA_AUDIT/Recordings/01_AetherX_Full_QA_Audit.webm`
- **Target URL:** https://crm-opal-iota.vercel.app

[00:00] (10:10:14 am IST) **INFO** — Recording Started: Opening /login before any test
[00:07] (10:10:21 am IST) **PASS** — Invalid Password Error Handling: Displayed invalid credentials error on /login
[00:19] (10:10:33 am IST) **PASS** — Developer Login, Admin Tabs & F5 Reload: /admin persisted across F5
[00:19] (10:10:33 am IST) **PASS** — Developer Logout: Returned to /login
[00:31] (10:10:45 am IST) **PASS** — Caller 1 Login, F5, RBAC & Plivo Number (+912269857438): Verified isolated leads & assigned Plivo line
[00:44] (10:10:58 am IST) **PASS** — Caller 2 Login, F5, RBAC & Plivo Number (+912269874466): Verified isolated leads & assigned Plivo line
[00:56] (10:11:10 am IST) **PASS** — Caller 3 Login, F5, RBAC & Plivo Number (+912269854754): Verified isolated leads & assigned Plivo line
[01:07] (10:11:21 am IST) **PASS** — Admin Login & Overview Dashboard F5: KPIs, charts, and caller stats persisted
[01:25] (10:11:39 am IST) **PASS** — Leads Search, Pagination & Pipeline: Interactive search, page 2, and Kanban pipeline verified
[01:29] (10:11:43 am IST) **PASS** — Create [QA-VIDEO] Test Lead: Created & found via search
[01:32] (10:11:46 am IST) **PASS** — Delete [QA-VIDEO] Test Lead: Deleted dedicated test lead cleanly
[01:33] (10:11:47 am IST) **PASS** — Excel Bulk Import Auto-Detect & Preview: Previewed startappguru_leads.xlsx
[01:37] (10:11:51 am IST) **PASS** — Company-Wise Bulk Allocate Custom Split: Previewed 5/3/2 split without mutating client leads
[01:40] (10:11:54 am IST) **PASS** — Employees Directory & Table View: Displayed all 4 employees
[01:44] (10:11:57 am IST) **PASS** — Telecalling Dashboard & Plivo Live Status: Verified analytics, IST sorting, and live sync
[02:07] (10:12:20 am IST) **PASS** — Private Call Recording Playback: Loaded & tested audio playback in Recordings tab
[02:08] (10:12:22 am IST) **PASS** — Telecalling Follow-ups Tab: Displayed follow-up queue
[02:10] (10:12:23 am IST) **PASS** — Tasks & To-Do CRUD: Created and cleaned up [QA-VIDEO] Test Task
[02:12] (10:12:25 am IST) **PASS** — Module: Reminders: Rendered /app/reminders cleanly
[02:13] (10:12:27 am IST) **PASS** — Module: Notes: Rendered /app/notes cleanly
[02:15] (10:12:29 am IST) **PASS** — Module: Internal Chat: Rendered /app/chat cleanly
[02:17] (10:12:31 am IST) **PASS** — Module: Customers: Rendered /app/customers cleanly
[02:19] (10:12:33 am IST) **PASS** — Module: Calendar: Rendered /app/calendar cleanly
[02:21] (10:12:35 am IST) **PASS** — Module: Reports & Analytics: Rendered /app/reports cleanly
[02:23] (10:12:37 am IST) **PASS** — Module: Settings: Rendered /app/settings cleanly
[02:23] (10:12:37 am IST) **INFO** — Recording Completed: All interactive UI flows recorded