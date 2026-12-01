# OpenCrewBot 2.0 — 5–10 Minute Demo Recording Script

## 0:00 – 1:00 | Introduction & Workforce Overview
1. Start the app locally (`pnpm dev` or `pnpm build && pnpm start`) and open `http://127.0.0.1:3000`.
2. Show the **Sidebar**: highlight the **9 specialized agents** (`Atlas`, `Scout`, `Vega`, `Quill`, `Ledger`, `Prism`, `Forge`, `Ops`, `Nova`) and **4 collaboration rooms** (`Executive War Room`, `Market & Growth Studio`, `Engineering & GitHub Lab`, `Analytics & Operations Hub`).
3. Mention mock/local mode vs. Nebius/Ollama configuration in **Settings**.

## 1:00 – 2:30 | Chief of Staff Orchestration & Durable DAG Execution
1. Click **Operations Console** in the sidebar -> **Executions & DAG** tab.
2. Submit a complex business prompt (e.g., Demo 1: MeetUniversity Market Intelligence).
3. Point out the Chief of Staff decomposition into parallel root tasks (`market_research`, `competitor_intel`) feeding sequentially into `consolidate_deliverable`, real-time SSE status badges, peer delegation logs, and the consolidated output.

## 2:30 – 4:00 | Dynamic Agent Factory & Reusable Skills
1. Click **+ -> New bot** (or **Dynamic Agent Factory** in **Agents, Skills & Memory**).
2. Paste: `"Create a university admissions research specialist who investigates universities, compares requirements, collects verified evidence, and prepares structured research reports."`
3. Click **Preview configuration** to show the Zod-validated tools, skills (`market-research`), and permissions, then create the agent and open its chat.
4. Show the **8 Reusable Skills** registry and test dynamic skill matching.

## 4:00 – 5:30 | Persistent Memory, Provenance & File Correction (Demo 6)
1. Open **Agents, Skills & Memory** -> **Memory Manager** (or a bot's **Memory** tab).
2. Add a preference (`"Report budgets in USD"`), inspect the provenance table (`author`, `reason`, `status: active`).
3. Edit `MEMORY.md` directly (`"Report budgets in INR and USD"`), save, and show the older record automatically marked `superseded` while the user edit becomes `active (user-edited)`.

## 5:30 – 7:00 | Human Approval Gate & Rejection Enforcement (Demo 4 / Demo 7)
1. Open **Business Demos** -> run **Demo 4 (Development Team)** or **Demo 7 (Human Intervention)**.
2. Switch to **Approval Centre** to show the pending high-risk external write action, arguments preview, expiration timestamp, and risk level.
3. Click **Reject**, enter an audit reason, and inspect the **Immutable Approval Audit Log** showing `decision:rejected` and `Never` executed.

## 7:00 – 8:30 | Business Funnel Analytics, Schedules & Live Integrations
1. Open **Integrations & Analytics** -> click **Run Live Probe** (showing Web Intel live on `meetuniversity.com` and MCP status) and **Analyze Sample Funnel** (or upload a `.csv`/`.xlsx`) to display computed conversion rates, segment revenue bars, bottlenecks, and upside.
2. Open **Schedules** to show `MeetUniversity Competitor Watch` (`0 9 * * *`), pause/resume, and execution history.
3. Open **Models & Usage** to highlight local Ollama detection, task-based routing, and token/latency logs.

## Screenshots to capture (actual app; no fake screenshots)
Capture from `pnpm build && pnpm start` (127.0.0.1:3000): `Operations Console` home; `Executions & DAG`; `Approval Centre` pending+rejected+audit; `Agents, Skills & Memory` (Memory Manager + provenance); `Skills` (8); `Integrations & Analytics` (health + CSV/XLSX); `Models & Usage`; `Schedules` (`MeetUniversity Competitor Watch`); `Business Demos` Demo 1-7; chat streaming; local-only.
## 5-10 minute recorded walkthrough (script ready; NOT recorded here)
No video has been recorded. Follow `docs/demo-script.md` timeline + capture screenshots above.
