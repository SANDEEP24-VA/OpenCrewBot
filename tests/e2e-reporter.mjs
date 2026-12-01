// Custom Playwright reporter -> docs/submission/evidence/browser-e2e-report.json
// Records scenario, browser, app version, execution time, result, trace, screenshot, environment.
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const APP_VERSION = (() => { try { return JSON.parse(readFileSync("package.json", "utf8")).version; } catch { return "unknown"; } })();
const OUT = "docs/submission/evidence/browser-e2e-report.json";

export default class EvidenceReporter {
  constructor() { this.scenarios = []; this.startedAt = new Date().toISOString(); }
  onTestEnd(test, result) {
    const trace = result.attachments?.find((a) => a.name === "trace")?.path ?? null;
    const screenshot = result.attachments?.find((a) => a.name === "screenshot")?.path ?? null;
    const video = result.attachments?.find((a) => a.name === "video")?.path ?? null;
    this.scenarios.push({
      scenario: test.title,
      titlePath: test.titlePath(),
      browser: test.projectName ?? result.projectName ?? "chromium",
      applicationVersion: APP_VERSION,
      executionTimeMs: result.duration,
      result: result.status, // passed|failed|skipped|timedOut|interrupted
      tracePath: trace ? trace.replace(/\\/g, "/") : null,
      screenshotPath: screenshot ? screenshot.replace(/\\/g, "/") : null,
      videoPath: video ? video.replace(/\\/g, "/") : null,
      error: result.errors?.[0]?.message ?? null,
      retries: result.retry,
      environment: { platform: process.platform, node: process.version, baseURL: process.env.PW_BASE_URL ?? "http://127.0.0.1:3100" },
    });
  }
  onEnd() {
    const totals = { total: this.scenarios.length, passed: 0, failed: 0, skipped: 0 };
    for (const s of this.scenarios) {
      if (s.result === "passed") totals.passed++;
      else if (s.result === "skipped") totals.skipped++;
      else totals.failed++;
    }
    mkdirSync(join(OUT, ".."), { recursive: true });
    writeFileSync(OUT, JSON.stringify({
      artifact: "browser-e2e-report",
      generatedAt: new Date().toISOString(),
      startedAt: this.startedAt,
      applicationVersion: APP_VERSION,
      browser: "chromium (real Chrome channel)",
      scenarios: this.scenarios,
      totals,
    }, null, 2));
  }
}
