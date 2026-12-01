import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

if (!process.env.OPENCREWBOT_DATA_DIR) {
  const dir = mkdtempSync(join(tmpdir(), "opencrewbot-test-"));
  process.env.OPENCREWBOT_DATA_DIR = dir;
  process.on("exit", () => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore Windows handle release race
    }
  });
}

register("./loader.mjs", pathToFileURL(import.meta.filename));
