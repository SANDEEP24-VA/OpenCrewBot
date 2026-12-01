// Approval-to-action binding.
//
// Every human approval is bound to ONE concrete action. We store a deterministic
// canonical representation + an integrity fingerprint (SHA-256) computed at
// creation time and recomputed at execution time. Any mismatch fails closed.
//
// Canonical action identity:
//   - version        : canonicalization version
//   - sourceType     : approval source ("tool_call" | "workflow_task" | "external_write")
//   - integration    : which integration ("github" | "mcp" | "composio" | "workflow" | ...)
//   - operation      : action identity / operation name (toolName, e.g. "github_create_issue")
//   - category       : policy category ("external_write" | "execute" | "mcp" | ...)
//   - resource       : concrete target resource (e.g. "owner/repo"), when known
//   - arguments      : EVERY side-effect-affecting argument, canonicalized + secrets stripped
//
// Credentials (API keys, tokens, secrets, passwords, Authorization headers) are
// NEVER included in the canonical action and are stripped from stored arguments.
import { createHash } from "node:crypto";

export const CANONICAL_ACTION_VERSION = 1 as const;

/** Argument keys whose values are credentials, not side-effect data — stripped. */
const SENSITIVE_ARG_KEY = /(^|_)(api[_-]?key|apikey|key|secret|token|password|passwd|authorization|auth|bearer|credential|credentials|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|session[_-]?key)$/i;

export interface CanonicalAction {
  version: typeof CANONICAL_ACTION_VERSION;
  sourceType: string;
  integration: string;
  operation: string;
  toolName: string;
  category: string;
  resource?: string;
  arguments: unknown;
}

/**
 * Deterministic canonicalization:
 *  - object keys sorted recursively
 *  - `undefined` dropped; `NaN`/`Infinity` → null; non-finite numbers → null
 *  - arrays keep order but elements canonicalized
 *  - sensitive credential keys stripped (recursively)
 */
export function canonicalize(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value;
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map((v) => canonicalize(v) ?? null);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      if (SENSITIVE_ARG_KEY.test(k)) continue;
      const v = canonicalize((value as Record<string, unknown>)[k]);
      if (v === undefined) continue;
      out[k] = v;
    }
    return out;
  }
  return String(value);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

export function canonicalAction(input: {
  sourceType?: string;
  integration?: string;
  operation?: string;
  toolName: string;
  category: string;
  resource?: string;
  argumentsObj?: unknown;
}): CanonicalAction {
  const toolName = String(input.toolName ?? "");
  return {
    version: CANONICAL_ACTION_VERSION,
    sourceType: String(input.sourceType ?? "tool_call"),
    integration: String(input.integration ?? input.sourceType ?? "unknown"),
    operation: String(input.operation ?? toolName),
    toolName,
    category: String(input.category ?? "other"),
    ...(input.resource !== undefined ? { resource: String(input.resource) } : {}),
    arguments: canonicalize(input.argumentsObj ?? {}) ?? {},
  };
}

/** SHA-256 over the canonical JSON. Immutable action binding. */
export function actionFingerprint(action: CanonicalAction): string {
  return createHash("sha256").update(canonicalJson(action), "utf8").digest("hex");
}

/** Convenience: build canonical action + fingerprint from raw params. */
export function fingerprintFor(input: {
  sourceType?: string;
  integration?: string;
  operation?: string;
  toolName: string;
  category: string;
  resource?: string;
  argumentsObj?: unknown;
}): { action: CanonicalAction; fingerprint: string; canonical: string } {
  const action = canonicalAction(input);
  return { action, fingerprint: actionFingerprint(action), canonical: canonicalJson(action) };
}
