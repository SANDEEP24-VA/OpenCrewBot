// Real CSV and XLSX spreadsheet ingestion & funnel/segment/revenue analytics.
// Supports both RFC-4180 CSV and standard .xlsx (PKZIP + XML via Node built-in zlib)
// with full column-level calculation traceability and zero extra npm dependencies.
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { inflateRawSync } from "node:zlib";

export interface SpreadsheetData {
  format: "csv" | "xlsx";
  sheetName: string;
  headers: string[];
  rows: Record<string, string | number>[];
}

export interface SegmentMetrics {
  segment: string;
  rows: number;
  leads: number;
  qualified: number;
  enrolled: number;
  leadToQualifiedPct: number;
  qualifiedToEnrolledPct: number;
  overallConversionPct: number;
  revenue: number;
  avgOrderValue: number;
}

export interface FunnelAnalysisResult {
  filePath: string;
  format: "csv" | "xlsx";
  sheetName: string;
  rowCount: number;
  columnsUsed: Record<string, string>;
  totals: {
    leads: number;
    qualified: number;
    enrolled: number;
    revenue: number;
    leadToQualifiedPct: number;
    qualifiedToEnrolledPct: number;
    overallConversionPct: number;
    avgRevenuePerEnrolled: number;
  };
  segments: SegmentMetrics[];
  bottlenecks: string[];
  revenueOpportunities: Array<{
    segment: string;
    currentConversionPct: number;
    targetConversionPct: number;
    estimatedAdditionalEnrollments: number;
    estimatedAdditionalRevenue: number;
    rationale: string;
  }>;
  chartSeries: Array<{ label: string; leads: number; qualified: number; enrolled: number; revenue: number }>;
  markdownReport: string;
}

function coerceCell(raw: string): string | number {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  const cleaned = trimmed.replace(/[$,%]/g, "").replace(/,/g, "");
  if (/^-?\d+(\.\d+)?$/.test(cleaned)) {
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

export function parseCsvText(text: string): { headers: string[]; rows: Record<string, string | number>[] } {
  const lines: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      row.push(field);
      lines.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      lines.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    lines.push(row);
  }

  const nonEmpty = lines.filter((r) => r.some((c) => c.trim() !== ""));
  if (nonEmpty.length < 2) return { headers: nonEmpty[0] ?? [], rows: [] };

  const headers = nonEmpty[0].map((h, i) => h.trim() || `col_${i + 1}`);
  const rows = nonEmpty.slice(1).map((vals) => {
    const obj: Record<string, string | number> = {};
    for (let i = 0; i < headers.length; i++) obj[headers[i]] = coerceCell(vals[i] ?? "");
    return obj;
  });
  return { headers, rows };
}

/** Minimal PKZIP reader using local file headers + End-of-Central-Directory scan. */
function extractZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Locate End of Central Directory signature 0x06054b50
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Invalid XLSX file: missing ZIP end-of-central-directory.");

  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");

    const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const slice = buf.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) entries.set(name, Buffer.from(slice));
    else if (method === 8) entries.set(name, inflateRawSync(slice));

    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[0-9]/g, "").toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

export function parseXlsxBuffer(buf: Buffer): { sheetName: string; headers: string[]; rows: Record<string, string | number>[] } {
  const entries = extractZipEntries(buf);
  const sharedStrings: string[] = [];
  const ssBuf = entries.get("xl/sharedStrings.xml");
  if (ssBuf) {
    const xml = ssBuf.toString("utf8");
    for (const siMatch of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const texts = [...siMatch[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXmlEntities(m[1]));
      sharedStrings.push(texts.join(""));
    }
  }

  let sheetName = "Sheet1";
  const wbBuf = entries.get("xl/workbook.xml");
  if (wbBuf) {
    const firstSheet = wbBuf.toString("utf8").match(/<sheet\b[^>]*name="([^"]+)"/);
    if (firstSheet) sheetName = decodeXmlEntities(firstSheet[1]);
  }

  const sheetBuf = entries.get("xl/worksheets/sheet1.xml");
  if (!sheetBuf) throw new Error("XLSX archive does not contain xl/worksheets/sheet1.xml.");
  const sheetXml = sheetBuf.toString("utf8");

  const matrix: string[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const rowArr: string[] = [];
    for (const cMatch of rowMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cMatch[1];
      const body = cMatch[2];
      const refMatch = attrs.match(/\br="([A-Z]+\d+)"/);
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const colIdx = refMatch ? colRefToIndex(refMatch[1]) : rowArr.length;
      const cellType = typeMatch ? typeMatch[1] : "";

      let rawVal = "";
      if (cellType === "inlineStr") {
        const tMatch = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
        rawVal = tMatch ? decodeXmlEntities(tMatch[1]) : "";
      } else {
        const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const v = vMatch ? decodeXmlEntities(vMatch[1]) : "";
        rawVal = cellType === "s" ? (sharedStrings[Number(v)] ?? "") : v;
      }
      rowArr[colIdx] = rawVal;
    }
    if (rowArr.some((x) => x !== undefined && x !== "")) matrix.push(rowArr);
  }

  if (matrix.length < 2) return { sheetName, headers: matrix[0] ?? [], rows: [] };
  const headers = matrix[0].map((h, i) => (h ?? "").trim() || `col_${i + 1}`);
  const rows = matrix.slice(1).map((r) => {
    const obj: Record<string, string | number> = {};
    for (let i = 0; i < headers.length; i++) obj[headers[i]] = coerceCell(r[i] ?? "");
    return obj;
  });
  return { sheetName, headers, rows };
}

export function loadSpreadsheet(filePath: string): SpreadsheetData {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".xlsx") {
    const buf = readFileSync(filePath);
    const parsed = parseXlsxBuffer(buf);
    return { format: "xlsx", ...parsed };
  }
  const text = readFileSync(filePath, "utf8");
  const parsed = parseCsvText(text);
  return { format: "csv", sheetName: "CSV", ...parsed };
}

function findColumn(headers: string[], candidates: RegExp[]): string | undefined {
  for (const pat of candidates) {
    const hit = headers.find((h) => pat.test(h));
    if (hit) return hit;
  }
  return undefined;
}

const num = (v: unknown): number => (typeof v === "number" ? v : Number(String(v ?? 0).replace(/[^0-9.-]/g, "")) || 0);
const pct = (part: number, whole: number): number => (whole > 0 ? Math.round((part / whole) * 10000) / 100 : 0);

export function analyzeSalesFunnel(filePath: string): FunnelAnalysisResult {
  const data = loadSpreadsheet(filePath);
  if (data.rows.length === 0) throw new Error(`Spreadsheet "${filePath}" has no data rows.`);

  const segmentCol = findColumn(data.headers, [/segment/i, /channel/i, /cohort/i, /category/i, /region/i, /source/i]) ?? data.headers[0];
  const leadsCol = findColumn(data.headers, [/^leads$/i, /lead/i, /inquir/i, /prospect/i, /traffic/i]);
  const qualifiedCol = findColumn(data.headers, [/qualif/i, /mql/i, /sql/i, /counsel/i, /demo/i]);
  const enrolledCol = findColumn(data.headers, [/enroll/i, /conver/i, /won/i, /closed/i, /sales/i, /deal/i]);
  const revenueCol = findColumn(data.headers, [/revenue/i, /arr/i, /amount/i, /value/i, /gmv/i]);

  if (!leadsCol || !enrolledCol) {
    throw new Error(`Could not detect required funnel columns (leads, enrolled/converted). Found headers: ${data.headers.join(", ")}`);
  }

  const bySeg = new Map<string, { rows: number; leads: number; qualified: number; enrolled: number; revenue: number }>();
  for (const r of data.rows) {
    const seg = String(r[segmentCol] || "Unspecified");
    const acc = bySeg.get(seg) ?? { rows: 0, leads: 0, qualified: 0, enrolled: 0, revenue: 0 };
    acc.rows++;
    acc.leads += num(r[leadsCol]);
    acc.qualified += qualifiedCol ? num(r[qualifiedCol]) : num(r[enrolledCol]);
    acc.enrolled += num(r[enrolledCol]);
    acc.revenue += revenueCol ? num(r[revenueCol]) : 0;
    bySeg.set(seg, acc);
  }

  const segments: SegmentMetrics[] = [...bySeg.entries()]
    .map(([segment, s]) => ({
      segment,
      rows: s.rows,
      leads: s.leads,
      qualified: s.qualified,
      enrolled: s.enrolled,
      leadToQualifiedPct: pct(s.qualified, s.leads),
      qualifiedToEnrolledPct: pct(s.enrolled, s.qualified),
      overallConversionPct: pct(s.enrolled, s.leads),
      revenue: Math.round(s.revenue * 100) / 100,
      avgOrderValue: s.enrolled > 0 ? Math.round((s.revenue / s.enrolled) * 100) / 100 : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue || b.leads - a.leads);

  const totLeads = segments.reduce((a, b) => a + b.leads, 0);
  const totQualified = segments.reduce((a, b) => a + b.qualified, 0);
  const totEnrolled = segments.reduce((a, b) => a + b.enrolled, 0);
  const totRevenue = Math.round(segments.reduce((a, b) => a + b.revenue, 0) * 100) / 100;
  const overallConversionPct = pct(totEnrolled, totLeads);
  const leadToQualifiedPct = pct(totQualified, totLeads);
  const qualifiedToEnrolledPct = pct(totEnrolled, totQualified);
  const avgRevenuePerEnrolled = totEnrolled > 0 ? Math.round((totRevenue / totEnrolled) * 100) / 100 : 0;

  const bottlenecks: string[] = [];
  if (leadToQualifiedPct < qualifiedToEnrolledPct) {
    bottlenecks.push(
      `Top-of-funnel qualification drop-off: only ${leadToQualifiedPct}% of \`${leadsCol}\` (${totQualified}/${totLeads}) reach \`${qualifiedCol ?? enrolledCol}\`.`,
    );
  } else {
    bottlenecks.push(
      `Closing/enrollment bottleneck: ${qualifiedToEnrolledPct}% of \`${qualifiedCol ?? leadsCol}\` (${totEnrolled}/${totQualified}) convert to \`${enrolledCol}\`.`,
    );
  }

  const sortedByConv = [...segments].sort((a, b) => a.overallConversionPct - b.overallConversionPct);
  const weakest = sortedByConv[0];
  const strongest = sortedByConv[sortedByConv.length - 1];
  if (weakest && strongest && weakest.segment !== strongest.segment) {
    bottlenecks.push(
      `Underperforming segment "${weakest.segment}" converts at ${weakest.overallConversionPct}% vs "${strongest.segment}" at ${strongest.overallConversionPct}%.`,
    );
  }

  // Compute deterministic revenue opportunities by lifting below-median segments to portfolio average
  const revenueOpportunities = segments
    .filter((s) => s.overallConversionPct < overallConversionPct && s.leads > 0)
    .map((s) => {
      const targetPct = overallConversionPct;
      const expectedEnrolled = Math.round((s.leads * targetPct) / 100);
      const additionalEnrollments = Math.max(0, expectedEnrolled - s.enrolled);
      const unitRev = s.avgOrderValue || avgRevenuePerEnrolled;
      const additionalRevenue = Math.round(additionalEnrollments * unitRev * 100) / 100;
      return {
        segment: s.segment,
        currentConversionPct: s.overallConversionPct,
        targetConversionPct: targetPct,
        estimatedAdditionalEnrollments: additionalEnrollments,
        estimatedAdditionalRevenue: additionalRevenue,
        rationale: `Lifting "${s.segment}" from ${s.overallConversionPct}% to portfolio average ${targetPct}% on ${s.leads} \`${leadsCol}\` at $${unitRev.toLocaleString()} avg revenue per enrollment.`,
      };
    })
    .filter((o) => o.estimatedAdditionalEnrollments > 0);

  const columnsUsed: Record<string, string> = {
    segment: segmentCol,
    leads: leadsCol,
    ...(qualifiedCol ? { qualified: qualifiedCol } : {}),
    enrolled: enrolledCol,
    ...(revenueCol ? { revenue: revenueCol } : {}),
  };

  const chartSeries = segments.map((s) => ({
    label: s.segment,
    leads: s.leads,
    qualified: s.qualified,
    enrolled: s.enrolled,
    revenue: s.revenue,
  }));

  const tableRows = segments
    .map(
      (s) =>
        `| ${s.segment} | ${s.leads.toLocaleString()} | ${s.qualified.toLocaleString()} (${s.leadToQualifiedPct}%) | ${s.enrolled.toLocaleString()} (${s.qualifiedToEnrolledPct}%) | ${s.overallConversionPct}% | $${s.revenue.toLocaleString()} |`,
    )
    .join("\n");

  const markdownReport = [
    `## Quantitative Sales & Funnel Analysis (\`${data.format.toUpperCase()}\` — ${data.rows.length} rows)`,
    `**Column Traceability:** ${Object.entries(columnsUsed)
      .map(([role, col]) => `${role}=\`${col}\``)
      .join(", ")}`,
    "",
    `### Portfolio Totals`,
    `- **Total ${leadsCol}:** ${totLeads.toLocaleString()}`,
    `- **Total ${qualifiedCol ?? "Qualified"}:** ${totQualified.toLocaleString()} (${leadToQualifiedPct}% of leads)`,
    `- **Total ${enrolledCol}:** ${totEnrolled.toLocaleString()} (${qualifiedToEnrolledPct}% of qualified · **${overallConversionPct}% overall**)`,
    `- **Total ${revenueCol ?? "Revenue"}:** $${totRevenue.toLocaleString()} ($${avgRevenuePerEnrolled.toLocaleString()} avg per conversion)`,
    "",
    `### Segment Breakdown`,
    `| ${segmentCol} | ${leadsCol} | ${qualifiedCol ?? "Qualified"} | ${enrolledCol} | Overall Conv | ${revenueCol ?? "Revenue"} |`,
    `| --- | ---: | ---: | ---: | ---: | ---: |`,
    tableRows,
    "",
    `### Funnel Bottlenecks`,
    ...bottlenecks.map((b) => `- ${b}`),
    "",
    `### Revenue Upside Opportunities`,
    ...(revenueOpportunities.length
      ? revenueOpportunities.map(
          (o) => `- **${o.segment}:** +${o.estimatedAdditionalEnrollments} enrollments (+$${o.estimatedAdditionalRevenue.toLocaleString()}) — ${o.rationale}`,
        )
      : ["- All segments currently meet or exceed portfolio average conversion."]),
  ].join("\n");

  return {
    filePath,
    format: data.format,
    sheetName: data.sheetName,
    rowCount: data.rows.length,
    columnsUsed,
    totals: {
      leads: totLeads,
      qualified: totQualified,
      enrolled: totEnrolled,
      revenue: totRevenue,
      leadToQualifiedPct,
      qualifiedToEnrolledPct,
      overallConversionPct,
      avgRevenuePerEnrolled,
    },
    segments,
    bottlenecks,
    revenueOpportunities,
    chartSeries,
    markdownReport,
  };
}
