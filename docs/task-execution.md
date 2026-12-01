# Durable Task Execution Engine

Implemented in [src/lib/server/execution-engine.ts](src/lib/server/execution-engine.ts) and persisted via [src/lib/server/migrations.ts](src/lib/server/migrations.ts).

## Delivery Guarantee
**At-least-once task execution with idempotency protection and lease-based claiming. NOT exactly-once.**
- A task may run more than once (timeout + retry, or expired-lease reclaim on restart); `SUCCEEDED` is never re-run. Side effects inside a task must be idempotent. **No exactly-once claim.**
- **Atomic idempotent workflow creation:** `createWorkflowRun` uses a **stable run id** for `idempotencyKey`, `INSERT … ON CONFLICT DO NOTHING`, concurrent losers return the existing run; `workflow_runs.idempotency_key UNIQUE`. Concurrent calls with the same key → exactly one run + one task set.
- Task claiming executes an atomic SQLite `UPDATE workflow_tasks SET status = 'RUNNING', lease_owner = ?, lease_expires_at = ?, attempt_id = ? WHERE id = ? AND status = 'READY'`, ensuring concurrent workers cannot double-claim the same `READY` task. Re-checks `attemptId` + `status='CANCELLED'` before persisting output.
- Sensitive side effects are further guarded by **single-use atomic approval claiming** (`executed_at IS NULL` + `action_fingerprint` match; see `docs/security-and-approvals.md`).
- **Operation-level idempotency:** `runOperationOnce(key, kind, fn)` (migration **v6** `operation_idempotency`) ensures at-most-once for side effects; duplicate **memory writes** + duplicate **delegations** on retry prevented; concurrent claims → one `fn`; failure releases claim.
- **Cancellation & no side effects after cancel/timeout:** `AbortController` + `AbortSignal.any`, `signal.throwIfAborted()`, signal threaded to `fetchWebIntel`, `inspectGithubRepo`, `readGithubFile`, `generateTextWithFallback`, `delegateToAgent`, `@mastra` ops; `cancelWorkflowRun`/`cancelWorkflowTask` **abort** in-flight `ac`; engine **drains** `execPromise` after timeout (`await execPromise.catch`), re-checks `CANCELLED`, does **not** persist output/side effects after cancel/timeout; `execPromise.catch(()=>{})` prevents unhandled rejection; no new side effect after cancellation.

## Effectively-Once Side Effects (not universal exactly-once)
- **Honest guarantee.** Base engine is **at-least-once**. Supported side effects are made **idempotent + recoverable**, not universally exactly-once; unsupported provider guarantees are explicitly disclosed. See `src/lib/server/effectively-once.ts`, `docs/submission/evidence/execution-reliability.json`.
- **Operation lifecycle:** `CREATED -> CLAIMED -> EXECUTING -> SUCCEEDED`; `-> FAILED`; `-> OUTCOME_UNKNOWN -> RECONCILIATION_REQUIRED -> SUCCEEDED/FAILED`. `operation_idempotency` (migration v6 + v7 columns) + `outbox` (v7). Back-compat `runOperationOnce` retained.
- **Stable operation keys:** stable execution identity + canonical action fingerprint; retries reuse same idempotency key; `providerIdempotencyKey` propagated where provider supports.
- **Atomic claims** concurrency-safe; only one wins; terminal not re-executed; `SUCCEEDED` replays stored result; `OUTCOME_UNKNOWN`/`RECONCILIATION_REQUIRED` refuse retry.
- **Ambiguous timeout:** external write may have succeeded with lost response -> `OUTCOME_UNKNOWN`; **not** blindly retried; reconciliation via provider ids/lookup; human intervention when unestablished; never mark success because request started. Provider idempotency varies (e.g. **GitHub issue creation: none**; stable key + no-blind-retry + best-effort reconciliation + human review).
- **Transactional outbox:** `enqueueOutbox` in same DB write as transition; `listPendingOutbox` + `markOutboxSent`.
- **Recovery worker:** `recoverStuckOperations()` on `boot()` + `recoverInterruptedRuns()`; expired leases; unknown outcomes; incomplete persistence; no silent retry.
- **Cancellation/compensation:** AbortSignal; cancelled-before-side-effect vs side-effect-completed vs outcome-unknown vs compensated vs reconciliation-required; compensation only where provider supports; irreversible disclosed; unsupported external cancellation not claimed.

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
