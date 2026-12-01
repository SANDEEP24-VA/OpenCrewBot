# Scheduled AI Workflows

Implemented in [src/lib/server/scheduler.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/scheduler.ts) and exposed via `/api/schedules`.

## Capabilities
- **Schedule Validation:** `validateCronExpr()` validates 5-field cron expressions (`min hour dom month dow`) including ranges, lists, and steps (`*/15`), alongside millisecond intervals (`intervalMs >= 1000`).
- **Persistence & Restart Recovery:** Schedules are persisted in the SQLite `schedules` table with `nextRunAt`, `lastRunId`, `lastRunAt`, `lastStatus`, and `lastError`. `startScheduler()` starts automatically during `boot()`.
- **Non-Overlapping Guard:** When `nonOverlapping = true` and `lastRunId` is still in `PLANNING`, `RUNNING`, or `WAITING_FOR_APPROVAL`, the due tick records `lastStatus = "skipped_overlapping"` instead of launching duplicate concurrent runs.
- **Lifecycle Controls:** Supports creation, pause, resume, deletion, manual trigger (`triggerType = "manual"`), and autonomous scheduled ticks (`triggerType = "schedule"`).
- **Seeded Routine:** `MeetUniversity Competitor Watch` (`0 9 * * *`), monitoring `https://www.meetuniversity.com/` and study-abroad counseling competitors.
