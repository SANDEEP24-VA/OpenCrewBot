# Durable Task Execution Engine

Implemented in [src/lib/server/execution-engine.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/execution-engine.ts) and persisted via [src/lib/server/migrations.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/migrations.ts).

## Delivery Guarantee
**At-least-once task execution with idempotency protection and lease-based claiming.**
- Workflow run creation accepts an optional `idempotencyKey` (enforced via `UNIQUE` constraint in `workflow_runs`).
- Task claiming executes an atomic SQLite `UPDATE workflow_tasks SET status = 'RUNNING', lease_owner = ?, lease_expires_at = ?, attempt_id = ? WHERE id = ? AND status = 'READY'`, ensuring concurrent workers cannot double-claim the same `READY` task.
- Sensitive side effects are further guarded by single-use atomic approval claiming (`executed_at IS NULL`).

## Task Lifecycle & States
- `PENDING` / `BLOCKED`: Waiting on upstream `dependencies`.
- `READY`: All dependencies `SUCCEEDED` and any required approval granted.
- `RUNNING`: Claimed by a worker with active lease renewal every `max(5000ms, timeoutMs / 3)`.
- `WAITING_FOR_APPROVAL`: Parked pending human decision in the Approval Centre (`approvals` table).
- `SUCCEEDED`: Completed with persisted `output`.
- `FAILED`: Exhausted `maxRetries` or exceeded `timeoutMs`.
- `CANCELLED`: Cancelled manually, via rejected/expired approval, or via downstream failure propagation.

## Concurrency, Retries & Failure Recovery
- **Bounded Parallelism:** Independent `READY` tasks execute concurrently up to `DEFAULT_MAX_CONCURRENCY = 3` via `Promise.allSettled`.
- **Retries with Exponential Backoff:** Transient task errors increment `retryCount` and re-queue `READY` after `min(250 * 2^(retryCount - 1), 3000)ms` up to `maxRetries`.
- **Timeouts:** Enforced via `AbortController` + `Promise.race` against `task.timeoutMs`.
- **Failure Propagation:** When any task reaches `FAILED` or `CANCELLED`, `advanceDependencies()` transitively cancels downstream dependent tasks so runs never deadlock.
- **Restart & Crash Recovery:** `recoverInterruptedRuns()` runs on `boot()`, expires stale approvals, reaps expired leases (`reapExpiredLeases()`), reclaims `RUNNING` tasks left behind by a previous process (`lease_owner !== WORKER_ID`) without re-running `SUCCEEDED` tasks, and resumes active runs.
- **Mid-Flight Updates:** `injectMidFlightInstruction()` updates remaining non-terminal tasks and optionally cancels superseded pending tasks safely.
