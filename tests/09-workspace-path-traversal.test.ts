import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { DATA_DIR } from "@/lib/server/config";
import { boot } from "@/lib/server/service";
import { listBots } from "@/lib/server/db";
import { safeSpreadsheetPath, safeWorkspacePath } from "@/lib/server/security";
import { analyzeSalesFunnel } from "@/lib/server/spreadsheet";
import { createWorkflowRun, executeWorkflowRun } from "@/lib/server/execution-engine";
import type { ExecutionPlan } from "@/lib/shared/types";

const CSV = ["Segment,Channel,Leads,Qualified,Enrolled,Revenue", "A,web,100,50,10,10000", "B,web,200,80,20,20000"].join("\n");

function buildMinimalXlsx(rows: string[][]): Buffer {
  const u8 = (s: string): Buffer => Buffer.from(s, "utf8");
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const add = (name: string, data: Buffer) => {
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0, 12); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0, 8); c.writeUInt16LE(0, 10); c.writeUInt16LE(0, 12); c.writeUInt16LE(0, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nameBuf.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  };
  const sheetData = rows.map((r) => `<row>${r.map((cell) => `<c t="inlineStr"><is><t>${cell}</t></is></c>`).join("")}</row>`).join("");
  add("[Content_Types].xml", u8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`));
  add("xl/workbook.xml", u8(`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></sheets></workbook>`));
  add("xl/worksheets/sheet1.xml", u8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetData}</sheetData></worksheet>`));
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(centralBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBuf, end]);
}

function crc32(buf: Buffer): number {
  let table = (crc32 as unknown as { table?: number[] }).table;
  if (!table) {
    table = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
    (crc32 as unknown as { table?: number[] }).table = table;
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = (table[(crc ^ b) & 0xff] ^ (crc >>> 8)) >>> 0;
  return (crc ^ 0xffffffff) >>> 0;
}

test("Phase B: safeWorkspacePath rejects traversal, absolute escape, Windows drive, backslash, NUL", async () => {
  await boot();
  const base = join(DATA_DIR, "uploads");
  mkdirSync(base, { recursive: true });

  const ok = safeWorkspacePath(base, "x.csv");
  assert.ok(ok.toLowerCase().startsWith((base + sep).toLowerCase()));

  const attacks = [
    "../../etc/passwd",
    "..\\..\\secret",
    "..\\..\\Windows\\System32\\config\\SAM",
    "subdir/../../etc/passwd",
    "..\\secret.csv",
    "C:\\Windows\\System32\\drivers\\etc\\hosts",
    "C:\\Windows\\System32\\config\\SAM",
    "C:Windows\\System32\\x.csv",
    "\\\\evil\\share\\x.csv",
    "\0/etc/passwd",
    "/etc/passwd",
    join(DATA_DIR, "..", "..", "etc", "passwd"),
  ];
  for (const a of attacks) {
    assert.throws(() => safeWorkspacePath(base, a), /traversal|not allowed|Empty|UNC/i, `must reject ${JSON.stringify(a)}`);
  }
});

test("Phase B: valid uploaded CSV + XLSX inside workspace analyze; missing file + directory rejected", async () => {
  await boot();
  const base = join(DATA_DIR, "uploads");
  mkdirSync(base, { recursive: true });

  const csvPath = join(base, "funnel.csv");
  writeFileSync(csvPath, CSV, "utf8");
  const csvSafe = safeSpreadsheetPath(DATA_DIR, join("uploads", "funnel.csv"));
  const csvRes = analyzeSalesFunnel(csvSafe);
  assert.equal(csvRes.format, "csv");
  assert.equal(csvRes.totals.leads, 300);

  const xlsxPath = join(base, "funnel.xlsx");
  writeFileSync(xlsxPath, buildMinimalXlsx([["Segment", "Leads", "Enrolled", "Revenue"], ["A", "100", "10", "10000"], ["B", "200", "20", "20000"]]));
  const xlsxSafe = safeSpreadsheetPath(DATA_DIR, join("uploads", "funnel.xlsx"));
  const xlsxRes = analyzeSalesFunnel(xlsxSafe);
  assert.equal(xlsxRes.format, "xlsx");
  assert.equal(xlsxRes.totals.leads, 300);

  assert.throws(() => safeSpreadsheetPath(DATA_DIR, join("uploads", "nope.csv")), /not found|not a regular file/i);
  assert.throws(() => safeSpreadsheetPath(DATA_DIR, join("uploads")), /not a regular file|not found/i);
  const txt = join(base, "notes.txt"); writeFileSync(txt, "hi", "utf8");
  assert.throws(() => safeSpreadsheetPath(DATA_DIR, join("uploads", "notes.txt")), /Unsupported spreadsheet/i);
});

test("Phase B: symlink escape blocked when supported", async (t) => {
  await boot();
  const base = join(DATA_DIR, "uploads");
  mkdirSync(base, { recursive: true });
  const outside = join(DATA_DIR, "..", "outside-secret.csv");
  writeFileSync(outside, CSV, "utf8");
  const link = join(base, "escape.csv");
  try {
    symlinkSync(outside, link);
  } catch {
    t.skip("symlink creation not permitted in this environment");
    return;
  }
  assert.throws(() => safeWorkspacePath(base, "escape.csv"), /traversal|escape/i);
  assert.throws(() => safeSpreadsheetPath(base, "escape.csv"), /traversal|escape|not a regular file/i);
});

test("Phase B: task-generated spreadsheet path in defaultTaskExecutor cannot escape DATA_DIR", async () => {
  await boot();
  const bots = await listBots();
  const secretOutside = join(DATA_DIR, "..", "SECRET_OUTSIDE.csv");
  writeFileSync(secretOutside, CSV, "utf8");

  const evilDesc = `Analyze the spreadsheet at ${join(DATA_DIR, "..", "SECRET_OUTSIDE.csv")}`;
  const plan: ExecutionPlan = {
    objective: "analyze", constraints: [], deliverables: [], requiredCapabilities: [], plannerSource: "heuristic",
    tasks: [{ taskKey: "evil", title: "Evil", description: evilDesc, assignedBotId: bots[0].id, taskType: "data_analysis", priority: 50, complexity: "low", dependencies: [], approvalRequired: false }],
  };
  const run = await createWorkflowRun({ instruction: "x", plan });
  const settled = await executeWorkflowRun(run.run.id);
  const out = settled.run.finalOutput ?? settled.tasks.map((t) => t.output ?? "").join("\n");
  assert.match(out, /Spreadsheet Analysis Attempt|Path traversal|not a regular file|not found/i);
  assert.ok(!/Segment,Channel,Leads/.test(out), "must not read arbitrary outside CSV content");

  const run2 = await createWorkflowRun({ instruction: "x", plan: { ...plan, tasks: [{ ...plan.tasks[0], taskKey: "evil2", description: "Analyze CSV at ..\\..\\SECRET_OUTSIDE.csv" }] } });
  const settled2 = await executeWorkflowRun(run2.run.id);
  const out2 = settled2.run.finalOutput ?? settled2.tasks.map((t) => t.output ?? "").join("\n");
  assert.ok(!/Segment,Channel,Leads/.test(out2));
});
