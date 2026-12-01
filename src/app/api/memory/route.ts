import { connection } from "next/server";
import type { MemoryScope } from "@/lib/shared/types";
import { listMemoryRecords } from "@/lib/server/db";
import { body, handle } from "@/lib/server/http";
import { InputError } from "@/lib/server/errors";
import {
  addMemoryWithProvenance,
  MEMORY_PROMPT_LIMIT,
  memoryPath,
  readMemory,
  syncManualMemoryEdit,
} from "@/lib/server/memory-files";

function parseScope(raw: string | null): MemoryScope {
  if (raw === "room" || raw === "project" || raw === "agent") return raw;
  return "agent";
}

export async function GET(request: Request) {
  try {
    await connection();
  } catch (err) {
    if (!(err instanceof Error && err.message.includes("outside a request scope"))) throw err;
  }
  return handle(async () => {
    const url = new URL(request.url);
    const scope = parseScope(url.searchParams.get("scope"));
    const scopeId = url.searchParams.get("scopeId")?.trim();
    if (!scopeId) throw new InputError("Provide scopeId.");
    const [records, content] = await Promise.all([
      listMemoryRecords(scope, scopeId, true),
      Promise.resolve(readMemory(scopeId, scope)),
    ]);
    return { scope, scopeId, path: memoryPath(scopeId, scope), limit: MEMORY_PROMPT_LIMIT, content, records };
  });
}

export async function PUT(request: Request) {
  return handle(async () => {
    const payload = await body<{ scope?: MemoryScope; scopeId: string; content?: string; note?: string; section?: string; reason?: string }>(request);
    const scope = parseScope(payload.scope ?? "agent");
    const scopeId = String(payload.scopeId ?? "").trim();
    if (!scopeId) throw new InputError("Provide scopeId.");

    if (typeof payload.note === "string" && payload.note.trim()) {
      return await addMemoryWithProvenance({
        scope,
        scopeId,
        note: payload.note,
        section: payload.section,
        authorType: "user",
        authorId: "owner",
        reason: payload.reason || "Saved via Memory Manager",
      });
    }
    if (typeof payload.content !== "string") throw new InputError("Expected { content } or { note }.");
    return await syncManualMemoryEdit(scope, scopeId, payload.content, "owner");
  });
}
