# Agent Orchestration & Chief of Staff

## Overview
OpenCrewBot 2.0 introduces a dedicated orchestration layer in [src/lib/server/planner.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/planner.ts) and [src/lib/server/collaboration.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/collaboration.ts).

## 1. Chief of Staff Planning (`planInstruction`)
When a user submits a complex business objective via the Operations Console (`POST /api/workflows`) or a room `/plan <instruction>` command:
1. **Objective & Constraints Extraction:** Extracts requirements for citations, approval gates, non-fabrication of unavailable data, and spreadsheet traceability.
2. **Structured Plan Generation:** Uses Zod `ExecutionPlanSchema` to validate `{ objective, constraints, deliverables, requiredCapabilities, tasks[] }`. When a live LLM provider is configured, `planInstruction()` requests structured JSON output with up to two validation/repair attempts before falling back to `buildHeuristicPlan()`.
3. **DAG Integrity Validation (`validateExecutionPlan`):**
   - Rejects empty task lists and duplicate `taskKey` values.
   - Verifies every `assignedBotId` exists in the workspace agent registry.
   - Verifies every dependency exists and prevents self-dependencies.
   - Runs Kahn's topological sort to detect cycles and unreachable states.
4. **Bounded Repair (`repairExecutionPlan`):** Remaps invalid agent IDs by capability matching, strips unknown dependency references, and breaks cycles before re-validating.

## 2. Specialized Workforce (9 Default Agents)
Seeded idempotently in [src/lib/server/service.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/service.ts):
1. **Atlas** (`@atlas`) — Chief of Staff
2. **Scout** (`@scout`) — Market Research Analyst
3. **Vega** (`@vega`) — Competitor Intelligence Analyst
4. **Quill** (`@quill`) — Marketing Strategist
5. **Ledger** (`@ledger`) — Financial Analyst
6. **Prism** (`@prism`) — Data Analyst
7. **Forge** (`@forge`) — Software Engineer & Code Reviewer
8. **Ops** (`@ops`) — Business Operations Analyst
9. **Nova** (`@nova`) — Lead Generation Specialist

## 3. Dynamic Agent Factory (`agent-factory.ts`)
- Accepts natural-language role descriptions (`POST /api/agents/factory`).
- Generates a `GeneratedAgentSchema`-validated `BotInput` preview with inferred tools, skills, capabilities, and approval mode (never executes arbitrary JS).
- Blocks deletion (`ensureBotDeletable`) whenever active workflow tasks (`PENDING`, `BLOCKED`, `READY`, `RUNNING`, `WAITING_FOR_APPROVAL`) are assigned to that agent.

## 4. Multi-Agent Collaboration Protocol (`collaboration.ts`)
- Every delegation creates a persisted row in `delegations` with `sourceBotId`, `targetBotId`, `taskId`, `kind` (`delegate | question | evidence | challenge | verification`), `objective`, `context`, `expectedOutput`, `timeoutMs`, `depth`, and `status`.
- **Loop & Budget Protections:**
  - `MAX_DELEGATION_DEPTH = 3`
  - Circular delegation detection via ancestor `chain`
  - Duplicate objective suppression within the same run/conversation
  - `MAX_DELEGATIONS_PER_RUN = 10`
- **4 Default Collaboration Rooms:** `Executive War Room`, `Market & Growth Studio`, `Engineering & GitHub Lab`, and `Analytics & Operations Hub`.
