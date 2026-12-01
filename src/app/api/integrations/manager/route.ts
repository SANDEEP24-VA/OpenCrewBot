import { connection } from "next/server";
import { handle } from "@/lib/server/http";
import { integrationStatuses } from "@/lib/server/integration-manager";

export async function GET() {
  try { await connection(); } catch (err) { if (!(err instanceof Error && err.message.includes("outside a request scope"))) throw err; }
  return handle(async () => ({ integrations: await integrationStatuses() }));
}
