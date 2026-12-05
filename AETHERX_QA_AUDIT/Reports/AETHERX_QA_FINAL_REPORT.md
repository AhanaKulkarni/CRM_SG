# AetherX CRM — Production QA Video & Audit Report

- **Target Production URL:** https://crm-opal-iota.vercel.app
- **Production Deployment ID:** `dpl_CK2kSYrXdtKkct3W8HnkspPaJm33` (commit `ab5b659`)
- **Video Recording:** `AETHERX_QA_AUDIT/Recordings/01_AetherX_Full_QA_Audit.webm` (`14,847,654` bytes, WebM)
- **Timestamped Log:** `AETHERX_QA_AUDIT/Reports/qa_timestamped_log.md`
- **Test Start Time:** `10:10:14 am IST` (2026-12-05)
- **Test End Time:** `10:12:37 am IST` (2026-12-05)
- **Duration:** `02:23` (143 seconds continuous)

---

## Tests Demonstrated in `01_AetherX_Full_QA_Audit.webm`

| Video Time | IST Time | Test Demonstrated | Status |
|---|---|---|---|
| `00:00` | `10:10:14 am` | Opened `/login` before starting interactions | INFO |
| `00:07` | `10:10:21 am` | Invalid password error handling on `/login` | **PASS** |
| `00:19` | `10:10:33 am` | Developer login (`/admin`), Admin tabs (`Users`, `Plivo Config`, `System`), `F5` reload, logout | **PASS** |
| `00:31` | `10:10:45 am` | Caller 1 login, `F5` reload, `/app/leads`, `/app/telecalling` (`+912269857438`), logout | **PASS** |
| `00:44` | `10:10:58 am` | Caller 2 login, `F5` reload, `/app/leads`, `/app/telecalling` (`+912269874466`), logout | **PASS** |
| `00:56` | `10:11:10 am` | Caller 3 login, `F5` reload, `/app/leads`, `/app/telecalling` (`+912269854754`), logout | **PASS** |
| `01:07` | `10:11:21 am` | Admin login (`/app/overview`) and `F5` reload persistence | **PASS** |
| `01:25` | `10:11:39 am` | Leads Search (`Beacon AI`), clear, Page 2 pagination, `Pipeline` ↔ `List` toggle | **PASS** |
| `01:29–01:32` | `10:11:43–46 am` | Create `[QA-VIDEO] Test Lead` and delete cleanup | **PASS** |
| `01:33` | `10:11:47 am` | Excel Bulk Import modal (`startappguru_leads.xlsx` auto-detect & preview) | **PASS** |
| `01:37` | `10:11:51 am` | Company-Wise Bulk Allocate modal (`Custom Split` 5/3/2 preview) | **PASS** |
| `01:40` | `10:11:54 am` | Employees directory & table view (`/app/employees`) | **PASS** |
| `01:44` | `10:11:57 am` | Telecalling dashboard, Plivo Live badge, IST Call Logs, live sync | **PASS** |
| `02:07–02:08` | `10:12:20–22 am` | Private Call Recordings tab + `<audio>` playback + Follow-ups tab | **PASS** |
| `02:10` | `10:12:23 am` | Tasks & To-Do CRUD (created and cleaned up `[QA-VIDEO] Test Task`) | **PASS** |
| `02:12–02:23` | `10:12:25–37 am` | Reminders, Notes, Internal Chat, Customers, Calendar, Reports & Analytics, Settings | **PASS** |

---

## Tests Not Demonstrated in Video (and Why)

- **Live outbound PSTN test calls** from Caller 1, 2, or 3: Not executed in this automated headless recording to avoid placing real PSTN calls without a live recipient/audio device.
- **Live DB insertion of 660/2,000 rows**: Previewed `startappguru_leads.xlsx` in the Bulk Import modal without committing rows, preserving the live `1,160`-lead dataset.
- **Live employee display-name mutation during recording**: Verified `/app/employees` directory & table view without mutating live employee names during the video capture (previously verified live in `dpl_AgJ9V1TiewZLX6KBs9S5qgnbpHjf`).
