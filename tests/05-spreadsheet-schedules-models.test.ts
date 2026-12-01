import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "@/lib/server/config";
import { boot } from "@/lib/server/service";
import { listBots, listModelUsage, listSchedules } from "@/lib/server/db";
import { analyzeSalesFunnel } from "@/lib/server/spreadsheet";
import { computeNextRunAt, createSchedule, pauseSchedule, processDueSchedules, resumeSchedule, validateCronExpr } from "@/lib/server/scheduler";
import { routeModelForTask } from "@/lib/server/providers";
import { costUsd } from "@/lib/server/models";

/** Build a real valid binary .xlsx ZIP archive in memory (stored method=0) to test XLSX parser end-to-end. */
function buildMinimalXlsx(rows: string[][]): Buffer {
  const files: Array<{ name: string; content: Buffer }> = [
    {
      name: "[Content_Types].xml",
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>`,
      ),
    },
    {
      name: "xl/workbook.xml",
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><workbook><sheets><sheet name="Funnel" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${rows
          .map(
            (r, rIdx) =>
              `<row r="${rIdx + 1}">${r
                .map((cell, cIdx) => {
                  const col = String.fromCharCode(65 + cIdx);
                  const isNum = /^-?\d+(\.\d+)?$/.test(cell);
                  return isNum
                    ? `<c r="${col}${rIdx + 1}"><v>${cell}</v></c>`
                    : `<c r="${col}${rIdx + 1}" t="inlineStr"><is><t>${cell}</t></is></c>`;
                })
                .join("")}</row>`,
          )
          .join("")}</sheetData></worksheet>`,
      ),
    },
  ];

  // Minimal CRC32
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (b: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const crc = crc32(f.content);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 8); // store
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(f.content.length, 18);
    lh.writeUInt32LE(f.content.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, f.content);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(f.content.length, 20);
    cd.writeUInt32LE(f.content.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += 30 + nameBuf.length + f.content.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test("Phase 11 Demo 3: Real CSV and binary XLSX ingestion and funnel calculations", () => {
  const csvPath = join(DATA_DIR, "test_funnel.csv");
  writeFileSync(
    csvPath,
    ["Segment,Leads,Qualified,Enrolled,Revenue", "Alpha,100,50,10,10000", "Beta,200,80,40,40000"].join("\n"),
  );
  const csvRes = analyzeSalesFunnel(csvPath);
  assert.equal(csvRes.format, "csv");
  assert.equal(csvRes.totals.leads, 300);
  assert.equal(csvRes.totals.enrolled, 50);
  assert.equal(csvRes.totals.revenue, 50000);
  assert.equal(csvRes.totals.overallConversionPct, 16.67);
  assert.ok(csvRes.revenueOpportunities.some((o) => o.segment === "Alpha"));

  const xlsxPath = join(DATA_DIR, "test_funnel.xlsx");
  const xlsxBuf = buildMinimalXlsx([
    ["Segment", "Leads", "Qualified", "Enrolled", "Revenue"],
    ["Class11", "400", "200", "40", "48000"],
    ["PG", "100", "80", "30", "72000"],
  ]);
  writeFileSync(xlsxPath, xlsxBuf);
  const xlsxRes = analyzeSalesFunnel(xlsxPath);
  assert.equal(xlsxRes.format, "xlsx");
  assert.equal(xlsxRes.sheetName, "Funnel");
  assert.equal(xlsxRes.totals.leads, 500);
  assert.equal(xlsxRes.totals.enrolled, 70);
  assert.equal(xlsxRes.totals.revenue, 120000);
});

test("Phase 8: Scheduled workflows cron validation, pause/resume, due tick execution, and persistence", async () => {
  await boot();
  assert.throws(() => validateCronExpr("bad cron"), /5 fields/i);
  const next = computeNextRunAt({ cronExpr: "*/15 * * * *" }, new Date("2026-12-01T09:02:00.000Z"));
  assert.equal(next, "2026-12-01T09:15:00.000Z");

  const sched = await createSchedule({
    name: "Test Due Monitor",
    intervalMs: 5000,
    instruction: "Check MeetUniversity status",
    enabled: true,
    nonOverlapping: true,
  });

  await pauseSchedule(sched.id);
  const paused = (await listSchedules()).find((s) => s.id === sched.id)!;
  assert.equal(paused.status, "paused");

  await resumeSchedule(sched.id);
  // Force nextRunAt into the past to verify genuine due-tick execution (not manual trigger)
  const { saveSchedule } = await import("@/lib/server/db");
  const resumed = (await listSchedules()).find((s) => s.id === sched.id)!;
  resumed.nextRunAt = new Date(Date.now() - 2000).toISOString();
  await saveSchedule(resumed);

  const triggered = await processDueSchedules();
  assert.ok(triggered.includes(sched.id), "Due scheduler tick must execute active schedule");
  const after = (await listSchedules()).find((s) => s.id === sched.id)!;
  assert.ok(after.lastRunId, "Scheduled execution must persist lastRunId");
  assert.equal(after.lastStatus, "succeeded");
});

test("Phase 9: Multi-model routing across complexity tiers and honest null cost for unknown pricing", async () => {
  await boot();
  const bots = await listBots();
  const autoBot = { ...bots[0], autoRouteModel: true };

  const lowRoute = await routeModelForTask({ bot: autoBot, complexity: "low", requiresTools: true });
  const highRoute = await routeModelForTask({ bot: autoBot, complexity: "high", requiresTools: true });
  assert.ok(lowRoute.selectedModel);
  assert.ok(highRoute.selectedModel);
  assert.ok(lowRoute.fallbackChain.includes("mock/mock-model"));

  assert.equal(costUsd(undefined, 1000, 500), null, "Must never fabricate cost when pricing unavailable");
  const usageLogs = await listModelUsage(20);
  assert.ok(Array.isArray(usageLogs));
});
