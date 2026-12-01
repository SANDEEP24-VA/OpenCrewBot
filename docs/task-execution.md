# Durable Task Execution Engine

Implemented in [src/lib/server/execution-engine.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/execution-engine.ts) and persisted via [src/lib/server/migrations.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/migrations.ts).

## Delivery Guarantee
**At-least-once task execution with idempotency protection and lease-based claiming. NOT exactly-once.**
- A task may run more than once (timeout + retry, or expired-lease reclaim on restart); `SUCCEEDED` is never re-run. Side effects inside a task must be idempotent. **No exactly-once claim.**
- **Atomic idempotent workflow creation:** `createWorkflowRun` uses a **stable run id** for `idempotencyKey`, `INSERT … ON CONFLICT DO NOTHING`, concurrent losers return the existing run; `workflow_runs.idempotency_key UNIQUE`. Concurrent calls with the same key → exactly one run + one task set.
- Task claiming executes an atomic SQLite `UPDATE workflow_tasks SET status = 'RUNNING', lease_owner = ?, lease_expires_at = ?, attempt_id = ? WHERE id = ? AND status = 'READY'`, ensuring concurrent workers cannot double-claim the same `READY` task. Re-checks `attemptId` + `status='CANCELLED'` before persisting output.
- Sensitive side effects are further guarded by **single-use atomic approval claiming** (`executed_at IS NULL` + `action_fingerprint` match; see `docs/security-and-approvals.md`).
- **Operation-level idempotency:** `runOperationOnce(key, kind, fn)` (migration **v6** `operation_idempotency`) ensures at-most-once for side effects; duplicate **memory writes** + duplicate **delegations** on retry prevented; concurrent claims → one `fn`; failure releases claim.
- **Cancellation & no side effects after cancel/timeout:** `AbortController` + `AbortSignal.any`, `signal.throwIfAborted()`, signal threaded to `fetchWebIntel`, `inspectGithubRepo`, `readGithubFile`, `generateTextWithFallback`, `delegateToAgent`, `@mastra` ops; `cancelWorkflowRun`/`cancelWorkflowTask` **abort** in-flight `ac`; engine **drains** `execPromise` after timeout (`await execPromise.catch`), re-checks `CANCELLED`, does **not** persist output/side effects after cancel/timeout; `execPromise.catch(()=>{})` prevents unhandled rejection; no new side effect after cancellation.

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
- **Timeouts:** Enforced via `AbortController` + `Promise.race` against `task.timeoutMs`; `ac.abort()` + `AbortSignal.any` propagate; inner promise drained; output not persisted after timeout.
- **Failure Propagation:** When any task reaches `FAILED` or `CANCELLED`, `advanceDependencies()` transitively cancels downstream dependent tasks so runs never deadlock.
- **Restart & Crash Recovery:** `recoverInterruptedRuns()` runs on `boot()`, expires stale approvals, reaps expired leases (`reapExpiredLeases()`), reclaims `RUNNING` tasks left behind by a previous process (`lease_owner !== WORKER_ID`) without re-running `SUCCEEDED` tasks, and resumes active runs.
- **Mid-Flight Updates:** `injectMidFlightInstruction()` updates remaining non-terminal tasks and optionally cancels superseded pending tasks safely.
