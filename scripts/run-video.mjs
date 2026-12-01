// Cross-platform actual screen recording via Playwright video.
import { spawnSync } from "node:child_process";
const env = { ...process.env, PW_VIDEO: "on" };
const r = spawnSync("pnpm", ["exec", "playwright", "test", "-c", "playwright.config.ts", "tests/e2e/demo-video.spec.ts"], { stdio: "inherit", env, shell: process.platform === "win32" });
process.exit(r.status ?? 1);
