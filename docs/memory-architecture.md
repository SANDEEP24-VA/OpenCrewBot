# Memory Architecture & Provenance

Implemented in [src/lib/server/memory-files.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/memory-files.ts) and [src/app/api/memory/route.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/app/api/memory/route.ts).

## Scoped Memory Hierarchy
1. **Individual Agent Memory:** `data/workspaces/<botId>/MEMORY.md`
2. **Shared Room Memory:** `data/workspaces/rooms/<roomId>/MEMORY.md`
3. **Shared Project Memory:** `data/workspaces/projects/<projectId>/MEMORY.md`

Prompt loading (`memoryForPrompt`) loads up to `200` lines / `16 KiB` from the relevant `MEMORY.md` files on every turn (`systemPrompt` in [src/lib/server/prompt.ts](file:///c:/Users/Sandeep/OneDrive/Documents/EDXSO/OpenCrewBot/src/lib/server/prompt.ts)). Project memory is isolated by `projectId` so unrelated projects never leak into an agent's context.

## Provenance & Conflict Resolution
Every structured write (`addMemoryWithProvenance`) persists a row in `memory_records`:
- `scope`, `scopeId`, `section`, `content`
- `authorType` (`user | bot | system`), `authorId`, `reason`
- `sourceTaskId`, `sourceConversationId`
- `supersedesId`, `status` (`active | superseded | deleted`), `edited`

When a new user preference or matching topic key (`prefer`, `tone`, `style`, `format`, `currency`, `language`, `budget`, `deadline`, `target`, `focus`, `model`, `approval`) contradicts an existing record in the same section, the older record is marked `superseded` and the Markdown line is updated atomically via temp-file + `renameSync`.

## Human Edits & Secret Redaction
- `redactSecrets()` scrubs API keys, private key blocks, and `password=/token=/secret=` patterns before any write hits disk or SQLite.
- `syncManualMemoryEdit()` runs when a user edits `MEMORY.md` in the UI (`Inspector` or `Memory Manager`), superseding removed/altered records and recording authoritative `edited: true` user provenance entries.
