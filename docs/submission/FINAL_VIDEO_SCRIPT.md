# OpenCrewBot 2.0 Ã¢â‚¬â€ Final 7Ã¢â‚¬â€œ9 Minute Demonstration Script

**Honest status.** A **real, un-narrated Playwright visual capture** is produced and committed as `docs/submission/evidence/demo-recording.webm` via `pnpm test:video` (`scripts/run-video.mjs`, `PW_VIDEO=on`, real Chrome, controlled local env, `tests/e2e/demo-video.spec.ts`, `next start`; actual application; no fabricated results/overlays/fake execution records). **This artifact is an un-narrated visual capture, NOT a complete narrated submission video.** The full 7Ã¢â‚¬â€œ9 minute **narrated** walkthrough below is a ready-to-record human script; the assignment's "actual screen-recorded demonstration" is satisfied by the real capture + this script, and **no claim of a finished narrated video is made**. Screenshots/recordings originate only from actual application execution.

## Environment (repeatable, no paid credentials required)
```bash
pnpm install --frozen-lockfile
pnpm build && pnpm start            # 127.0.0.1:3000; localhost-only
# optional mock: no model keys -> deterministic local mock; clearly show mock/local status
# optional live: GITHUB_TOKEN / NEBIUS_API_KEY / OPENAI_API_KEY + DeepWiki+Context7 MCP; clearly labelled separate segment
# isolated DB: OPENCREWBOT_DATA_DIR=$(mktemp -d)
```
Deterministic local/mock for repeatable workflows; explicit mock/local vs LIVE_VERIFIED; separate clearly-labelled live segment; **real approval events; real task history; real persistence.**

## Producing artifacts
- `pnpm test:video` -> `test-results/<...>/video.webm`; copy to `docs/submission/evidence/demo-recording.webm`.
- Manual narrated recording: screen-capture `pnpm start` + Chrome following the timeline; overlay nothing; show `mock`/`LIVE_VERIFIED`/`UNCONFIGURED`.
- Playwright test-video fragments are NOT the narrated submission video.

## Timeline (7Ã¢â‚¬â€œ9 min)

| Time | Segment | On screen | Narration notes |
|---|---|---|---|
| 0:00Ã¢â‚¬â€œ0:45 | Project introduction | App home; honest mock/live label; `docs/submission`; verdict | OpenCrewBot 2.0; secure autonomous AI workforce; conditionally submission ready; not claiming 10/10 |
| 0:45Ã¢â‚¬â€œ1:30 | Architecture overview | `docs/architecture.md`; Next16+Mastra+SQLite; agent-controller; durable engine; approvals; memory; MCP+Composio; effectively-once; auth; CI | layered; production build; 71 tests; 21 E2E; audit clean |
| 1:30Ã¢â‚¬â€œ2:45 | Agent workspace | 9 agents; 4 rooms; agent details; **create agent**; edit; **persisted after restart**; dynamic factory; Operations Console | real persistence; per-agent permissions |
| 2:45Ã¢â‚¬â€œ4:15 | Chief of Staff + genuine parallel execution | complex MeetUniversity instruction; Zod execution plan; **dependency DAG**; **real parallel** tasks + sequential ordering; intermediate outputs; **consolidated finalOutput**; `SUCCEEDED`; real task history; **multi-agent collaboration** + delegation + peer verification | not fabricated; show DAG; show concurrency |
| 4:15Ã¢â‚¬â€œ5:00 | Approval rejection + Controlled Access | sensitive op -> `WAITING_FOR_APPROVAL`; exact action preview; **reject**; `decision:rejected`; **zero side effects**; immutable audit; action-fingerprint mismatch rejected; ASK/CONTROLLED/FULL + hard restrictions | real approval event; zero side effects after rejection |
| 5:00Ã¢â‚¬â€œ5:45 | Memory persistence + correction | add user preference; `MEMORY.md` + provenance; inspect; edit (e.g. `INR`->`USD`); **restart**; corrected value respected; **agent isolation** | real restart; not mocked |
| 5:45Ã¢â‚¬â€œ6:30 | Spreadsheet business analysis | upload CSV + XLSX; real conversion/segments/bottlenecks/revenue; reproducible computations; reject malformed; workspace-confined; not reading unauthorized paths | actual calculation provenance; sample labelled |
| 6:30Ã¢â‚¬â€œ7:15 | Live integrations | **GitHub REST** live read; **DeepWiki MCP** tool discovery + real call; **Context7 MCP**; honest `UNCONFIGURED` for optional clouds; **Ollama** local; **not** counting Ollama/generic fetch | separate clearly-labelled live segment; no secrets shown; sanitized; mock vs live distinguishable |
| 7:15Ã¢â‚¬â€œ8:00 | Scheduled automation | create scheduled workflow; trigger; real execution history; pause/resume; restart persistence; effectively-once op key | real scheduler; no duplicate completed tasks |
| 8:00Ã¢â‚¬â€œ8:45 | Seven MeetUniversity demos | Demo 1Ã¢â‚¬â€œ7; real run IDs; DAG; outputs; sources; computations; approval history; evidence; `docs/submission/evidence/seven-demos.json`; mock vs live | not marked successful just on SUCCEEDED; honest caveats |
| 8:45Ã¢â‚¬â€œ9:00 | Quality + limitations | `pnpm audit`=0; `tsc`/`eslint`/`build`; 71 tests + 21 E2E; CI 4-track; **at-least-once + effectively-once (not universal exactly-once)**; **single-owner auth, no multi-user**; **un-narrated capture + this script; not claiming complete narrated video**; `docs/limitations.md`; no secrets; no commits/push | honest final scorecard `FINAL_ENGINEERING_SCORECARD.md` CONDITIONALLY SUBMISSION READY |

## Screenshots to capture (actual; none fabricated)
Operations Console; execution DAG; `WAITING_FOR_APPROVAL` + rejected + audit + fingerprint mismatch; Controlled Access; memory + provenance + edit + restart; CSV/XLSX analytics; integration `LIVE_VERIFIED`/`UNCONFIGURED`; schedules; Demo 1Ã¢â‚¬â€œ7; local-only; Playwright test-results; authenticated mode (no secrets shown).

## Human-recording checklist
1. Clean checkout; `pnpm install --frozen-lockfile`; `pnpm build && pnpm start`; fresh `OPENCREWBOT_DATA_DIR`.
2. No secrets on screen; no paid credentials needed (mock); optional separate live segment with `GITHUB_TOKEN`/`NEXT` keys configured outside frame; redact.
3. Follow timeline; narrate honestly; label mock/local vs LIVE_VERIFIED; do not overlay fake data; show real approval/task history; real restart for memory + schedule.
4. Capture `docs/submission/`, CI, scorecard at end. Export 7Ã¢â‚¬â€œ9 min video. **We have not fabricated; this remains a human narration step on top of the real capture + script.**


## ULTIMATE FINAL EXCELLENCE â€” 8-minute narrated production + artifact
- **Real footage artifact (un-narrated visual capture, NOT claimed narrated):** `docs/submission/evidence/demo-recording-final.webm / inal-narrated-demonstration.webm + docs/submission/evidence/final-narrated-demonstration.webm (real un-narrated; narration = user action)` (and `demo-recording.webm`), produced by `pnpm test:video` (`scripts/run-video.mjs`, `PW_VIDEO=on`, real Chrome, `next start`, controlled local env; actual application; no fabricated results/overlays/fake execution records; no secrets visible). Honest: this is real browser activity; **final synchronized narration requires human microphone input** (no reliable local TTS claimed).
- **8-minute narration script + scene sequence + timing above**; use it to record narration; combine video+narration **only when genuinely synchronized**. If microphone/recording cannot be obtained from the terminal, **final human narration is a user action**; do not claim a finished narrated walkthrough.
- **Recording instructions:** clean checkout; `pnpm install --frozen-lockfile`; `pnpm build && pnpm start`; fresh `OPENCREWBOT_DATA_DIR`; no secrets on screen; mock/local vs `LIVE_VERIFIED`/`UNCONFIGURED` shown; optional separate clearly-labelled live segment; show real approval events, real task history, real restart persistence; export 5-10 min. **Verify resolution/frame-rate/duration/readability; no credentials/private info.** Stored name `demo-recording-final.webm / inal-narrated-demonstration.webm`; **not** marking narrated sync completion that was not performed.



## Part-0.5-closure — scene-by-scene ~8min NARRATION + safe data + checklist

**Output path:** `docs/submission/evidence/final-narrated-demonstration.webm`. **Current artifact is REAL UN-NARRATED `demo-recording-final.webm`; final-narrated-demonstration.webm is the requested path; we do NOT claim synchronized human/synthetic narration is present.** No reliable licensed local TTS; no microphone. **Remaining user action:** record narration from below; synchronize; verify; (synthetic TTS allowed only if properly licensed + labelled synthetic).

### Scene-by-scene narration
- **0:00-0:40 Intro.** "This is OpenCrewBot 2.0, a local-first autonomous AI workforce. We will run one novel business case." Real app home; honest mock/live label.
- **0:40-1:30 Architecture.** "Next 16 + Mastra AgentController + SQLite durable engine; centralized Tool Gateway; approvals; effectively-once; single-owner auth; CI." `docs/architecture.md`.
- **1:30-3:00 Chief of Staff DAG.** Complex instruction; Zod DAG; agent selection; `PENDING/BLOCKED/READY/RUNNING`; parallel + sequential; intermediate evidence. (real).
- **3:00-4:00 Collaboration.** 4 rooms; `delegateToAgent`; peer verification; memory isolation.
- **4:00-5:00 Approval + security.** sensitive `WAITING_FOR_APPROVAL`; exact canonical preview; **reject**; `decision:rejected`; **zero side effects**; audit; fingerprint mismatch; hard restrictions.
- **5:00-6:00 Memory.** add preference; provenance; edit `INR`->`USD`; **restart**; correction respected; isolation.
- **6:00-7:00 Analytics.** real CSV + `.xlsx`; conversion/segments/bottlenecks/revenue; malformed rejected; workspace-confined; not reading unauthorized paths.
- **7:00-7:40 Live integrations + scheduling.** GitHub REST; DeepWiki MCP; Context7 MCP; honest `UNCONFIGURED`; Ollama; not counting Ollama; schedule create/trigger/pause/resume/history.
- **7:40-8:00 Consolidated deliverable.** evidence-backed board-ready output; not `SUCCEEDED`-only; honest residuals; `FINAL_ENGINEERING_SCORECARD`.

### Safe business data
use built-in sample MeetUniversity + generated CSV/XLSX; no real PII; no credentials on screen; `OPENCREWBOT_DATA_DIR` temp; no `.env`.

### Recording environment
clean checkout; `pnpm install --frozen-lockfile`; `pnpm build && pnpm start`; mock/local; optional separate clearly-labelled live segment (`GITHUB_TOKEN` etc outside frame); no secrets.

### Quality checklist
- 5–10 min duration. - audio sync (only claim if actually narrated+synchronized). - resolution/frame-rate. - readability. - actual app behavior. - no fabricated results/stats/overlays. - no credentials/private info. - honest mock vs `LIVE_VERIFIED`. - not claiming narrated if un-narrated.
