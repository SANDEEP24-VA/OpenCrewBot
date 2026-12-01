# OpenCrewBot 2.0 Architecture

OpenCrewBot 2.0 extends the original Next.js 16.4.6 + Mastra `AgentController` chat application with a Chief of Staff planner, a SQLite-backed durable task execution engine, a multi-agent collaboration protocol, scoped memory with provenance, reusable skills, backend-enforced approvals, scheduled workflows, and multi-provider model routing.

---

## 1. Overall Application Architecture

```mermaid
flowchart TB
    UI["Next.js 16.4.6 Frontend<br/>ChatView · WorkforceConsole · SSE Store"]
    Proxy["src/proxy.ts<br/>Localhost Host &amp; Same-Origin Guard"]
    API["Next.js Route Handlers (/api/*)"]
    Bus["In-Memory SSE Event Bus (bus.ts)"]

    subgraph Core["OpenCrewBot 2.0 Backend Engine"]
        COS["Chief of Staff Planner (planner.ts)"]
        Engine["Durable Execution Engine (execution-engine.ts)"]
        Collab["Collaboration Protocol (collaboration.ts)"]
        Skills["Skill Registry (skills.ts)"]
        Approvals["Approval &amp; Security Gate (approvals.ts / security.ts)"]
        Sched["Persistent Scheduler (scheduler.ts)"]
        Providers["Multi-Provider Router (providers.ts / models.ts)"]
        Runtime["Mastra AgentController Runtime (runtime.ts)"]
    end

    subgraph Storage["Local Persistence (DATA_DIR)"]
        AppDB[("opencrewbot.db<br/>SQLite WAL + Migrations")]
        MastraDB[("mastra.db<br/>LibSQLStore")]
        Files["data/workspaces/<br/>Agent, Room &amp; Project MEMORY.md"]
    end

    subgraph External["Integrations &amp; Tools"]
        WebIntel["Web Intel (SSRF-Guarded HTTP)"]
        GitHub["GitHub REST API"]
        MCP["MCP Servers (@mastra/mcp)"]
        Sheet["CSV / XLSX Analyzer"]
        Models["Nebius · Local Ollama · OpenAI-Compat · Mock"]
    end

    UI <-->|"HTTP + SSE (/api/events)"| Proxy --> API
    Bus -->|"SSE Push"| API
    API --> COS --> Engine
    API --> Approvals
    API --> Sched --> Engine
    Engine --> Collab
    Engine --> Skills
    Engine --> Approvals
    Engine --> Providers --> Models
    API --> Runtime --> Providers
    Engine --> AppDB
    Approvals --> AppDB
    Sched --> AppDB
    Runtime --> MastraDB
    Engine --> Files
    Engine --> WebIntel
    Engine --> GitHub
    Engine --> Sheet
    Runtime --> MCP
```

---

## 2. Chief of Staff Orchestration

```mermaid
flowchart LR
    Instr["User Business Instruction"] --> COS["planInstruction()"]
    COS -->|"Live model available"| LLM["Structured JSON Plan Generation"]
    COS -->|"Mock / fallback"| Heur["buildHeuristicPlan()"]
    LLM --> Parse["Zod ExecutionPlanSchema Validation"]
    Parse -->|"Invalid JSON"| RepairCheck{"Retries < 2?"}
    RepairCheck -->|"Yes"| LLM
    RepairCheck -->|"No"| Heur
    Parse -->|"Valid"| DAG["validateExecutionPlan()<br/>Cycles · Unknown Bots · Missing Deps"]
    DAG -->|"Invalid"| Repair["repairExecutionPlan()<br/>Remap Bots · Break Back-Edges"]
    Repair --> DAG2{"Valid?"}
    DAG2 -->|"Yes"| Persist["Persist workflow_runs + workflow_tasks"]
    DAG2 -->|"No"| Heur --> Persist
    DAG -->|"Valid"| Persist
```

---

## 3. Task Dependency Execution & Failure Recovery

```mermaid
stateDiagram-v2
    [*] --> BLOCKED: Has upstream dependencies
    [*] --> READY: No dependencies &amp; no approval gate
    [*] --> WAITING_FOR_APPROVAL: No dependencies &amp; approvalRequired

    BLOCKED --> READY: All upstream dependencies SUCCEEDED
    BLOCKED --> CANCELLED: Any upstream dependency FAILED or CANCELLED
    BLOCKED --> WAITING_FOR_APPROVAL: Upstream SUCCEEDED &amp; approvalRequired

    WAITING_FOR_APPROVAL --> READY: Human Approved
    WAITING_FOR_APPROVAL --> CANCELLED: Human Rejected / Expired / Cancelled

    READY --> RUNNING: Atomic SQLite Lease Claim (attempt_id)
    RUNNING --> SUCCEEDED: Output persisted
    RUNNING --> READY: Transient error / Expired Lease (retryCount < maxRetries)
    RUNNING --> FAILED: Retries exhausted / Timeout exceeded
    RUNNING --> CANCELLED: User cancelled run/task

    SUCCEEDED --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
```

---

## 4. Multi-Agent Collaboration Protocol

```mermaid
sequenceDiagram
    participant Chief as Atlas (Chief of Staff)
    participant Collab as collaboration.ts
    participant DB as SQLite (delegations)
    participant Target as Specialist Agent

    Chief->>Collab: delegateToAgent(source, target, objective, depth=1)
    Collab->>Collab: Check depth <= MAX_DELEGATION_DEPTH (3)
    Collab->>Collab: Check no self/circular chain &amp; no duplicate objective
    Collab->>Collab: Check run delegation budget (<= 10)
    alt Guard violated
        Collab->>DB: Save status = REJECTED
        Collab-->>Chief: Return REJECTED record
    else Validated
        Collab->>DB: Save status = RUNNING
        Collab->>Target: Load scoped memory + matched skills + execute with timeout
        Target-->>Collab: Evidence-backed response
        Collab->>DB: Save status = COMPLETED
        Collab-->>Chief: Return COMPLETED DelegationRecord
    end
```

---

## 5. Memory Architecture & Provenance

```mermaid
flowchart TB
    Turn["Agent Turn / Workflow Task"] --> Loader["getScopedMemorySummary()"]
    Loader --> AgentMD["data/workspaces/&lt;botId&gt;/MEMORY.md<br/>(First 200 lines / 16 KiB)"]
    Loader --> RoomMD["data/workspaces/rooms/&lt;roomId&gt;/MEMORY.md"]
    Loader --> ProjMD["data/workspaces/projects/&lt;projectId&gt;/MEMORY.md<br/>(Isolated by projectId)"]

    Write["memory_add / addMemoryWithProvenance()"] --> Redact["redactSecrets()"]
    Redact --> Conflict["Conflict Check on Topic &amp; Section"]
    Conflict -->|"Supersedes older note"| DBRec[("memory_records<br/>author · reason · supersedes_id · status")]
    Conflict --> UpdateMD["Atomic tmp+rename write to MEMORY.md"]

    HumanEdit["User edits MEMORY.md (UI or Disk)"] --> Sync["syncManualMemoryEdit()"]
    Sync -->|"Marks removed/altered bot notes superseded"| DBRec
    Sync -->|"Inserts user-edited authoritative record"| DBRec
```

---

## 6. Approval Lifecycle & TOCTOU Protection

```mermaid
sequenceDiagram
    participant Agent as Agent / Workflow Task
    participant Gate as executeWithApprovalGate()
    participant DB as SQLite (approvals &amp; approval_audit)
    participant Human as Owner (Approval Centre UI)

    Agent->>Gate: Request external write (no approvalId)
    Gate->>DB: Insert status='pending', expiresAt=+30m
    Gate->>DB: Audit 'created'
    Gate-->>Agent: Throw ApprovalRequiredError (side effect NOT called)

    alt Human Rejects or Window Expires
        Human->>DB: decideApproval('rejected')
        Agent->>Gate: Attempt execution with approvalId
        Gate->>DB: Check status='approved'
        Gate->>DB: Audit 'execution_blocked'
        Gate-->>Agent: Throw ApprovalDeniedError (0 side effects)
    else Human Approves
        Human->>DB: decideApproval('approved')
        Agent->>Gate: Execute with approvalId
        Gate->>DB: Atomic UPDATE SET executed_at=now WHERE id=? AND status='approved' AND executed_at IS NULL AND expires_at > now
        Gate->>DB: Audit 'executed'
        Gate->>Agent: Run sideEffect() exactly once
    end
```

---

## 7. Scheduled Workflow Execution

```mermaid
flowchart LR
    Cron["Cron / Interval Definition"] --> Valid["validateCronExpr() &amp; computeNextRunAt()"]
    Valid --> Persist[("SQLite schedules table")]
    Boot["Server Boot / startScheduler()"] --> Poll["Periodic Tick: processDueSchedules()"]
    Persist --> Poll
    Poll --> Due{"enabled &amp; nextRunAt <= now?"}
    Due -->|"No"| Wait["Wait next interval"]
    Due -->|"Yes"| Overlap{"nonOverlapping &amp; lastRunId active?"}
    Overlap -->|"Yes"| Skip["Record skipped_overlapping"]
    Overlap -->|"No"| Run["createWorkflowRun(origin='schedule') &rarr; executeWorkflowRun()"]
    Run --> Update["Update lastRunId, lastStatus, nextRunAt"]
```
