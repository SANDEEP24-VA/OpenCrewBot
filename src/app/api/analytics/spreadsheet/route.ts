import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { UPLOADS_DIR } from "@/lib/server/config";
import { ensureSampleFunnelCsv } from "@/lib/server/demos";
import { InputError } from "@/lib/server/errors";
import { handle } from "@/lib/server/http";
import { safeWorkspacePath } from "@/lib/server/security";
import { analyzeSalesFunnel } from "@/lib/server/spreadsheet";

export async function POST(request: Request) {
  return handle(async () => {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new InputError("Expected a CSV or XLSX file in 'file'.");
      const ext = file.name.toLowerCase().endsWith(".xlsx") ? ".xlsx" : ".csv";
      const target = safeWorkspacePath(UPLOADS_DIR, `upload-${randomUUID().slice(0, 8)}${ext}`);
      const buf = Buffer.from(await file.arrayBuffer());
      writeFileSync(target, buf);
      return { analysis: analyzeSalesFunnel(target) };
    }

    const json = (await request.json().catch(() => ({}))) as { csvText?: string; useSample?: boolean };
    if (json.csvText?.trim()) {
      const target = join(UPLOADS_DIR, `inline-${randomUUID().slice(0, 8)}.csv`);
      writeFileSync(target, json.csvText, "utf8");
      return { analysis: analyzeSalesFunnel(target) };
    }

    const samplePath = await ensureSampleFunnelCsv();
    return { analysis: analyzeSalesFunnel(samplePath) };
  });
}
