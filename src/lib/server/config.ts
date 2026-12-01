import { existsSync, mkdirSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import type { AppStatus } from "@/lib/shared/types";

// The data folder is chosen at runtime, so keep the bundler from tracing it.
export const DATA_DIR = resolve(/*turbopackIgnore: true*/ process.env.OPENCREWBOT_DATA_DIR || "./data");
export const WORKSPACES_DIR = resolve(DATA_DIR, "workspaces");
export const ROOM_WORKSPACES_DIR = resolve(WORKSPACES_DIR, "rooms");
export const PROJECT_WORKSPACES_DIR = resolve(WORKSPACES_DIR, "projects");
export const UPLOADS_DIR = resolve(DATA_DIR, "uploads");
export const REPORTS_DIR = resolve(DATA_DIR, "reports");

for (const dir of [WORKSPACES_DIR, ROOM_WORKSPACES_DIR, PROJECT_WORKSPACES_DIR, UPLOADS_DIR, REPORTS_DIR]) {
  mkdirSync(dir, { recursive: true });
}

// The app was called CrewRoom before; carry an existing database over once.
const APP_DB_PATH = resolve(DATA_DIR, "opencrewbot.db");
const LEGACY_DB_PATH = resolve(DATA_DIR, "crewroom.db");
if (!existsSync(APP_DB_PATH) && existsSync(LEGACY_DB_PATH)) renameSync(LEGACY_DB_PATH, APP_DB_PATH);

export const APP_DB_URL = `file:${APP_DB_PATH}`;
export const MASTRA_DB_URL = `file:${resolve(DATA_DIR, "mastra.db")}`;

/** The single local owner every bot thread belongs to. */
export const OWNER_ID = "owner";

export const OLLAMA_BASE_URL = () => (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
export const OPENAI_COMPAT_BASE_URL = () => (process.env.OPENAI_BASE_URL || "").replace(/\/+$/, "");

export const keys = {
  nebius: () => Boolean(process.env.NEBIUS_API_KEY),
  tavily: () => Boolean(process.env.TAVILY_API_KEY),
  jev: () => Boolean(process.env.TYPESAFE_API_KEY),
  browserbase: () => Boolean(process.env.BROWSERBASE_API_KEY),
  composio: () => Boolean(process.env.COMPOSIO_API_KEY),
  github: () => Boolean(process.env.GITHUB_TOKEN || process.env.GH_TOKEN),
  ollama: () => Boolean(process.env.OLLAMA_ENABLED !== "false" && process.env.OLLAMA_BASE_URL),
  openaiCompatible: () => Boolean(process.env.OPENAI_BASE_URL && process.env.OPENAI_API_KEY),
};

/** Without a Nebius key (or configured OpenAI-compatible/Ollama runtime), bots default to mock mode. */
export const isMock = () => !keys.nebius() && !keys.openaiCompatible() && process.env.OPENCREWBOT_USE_OLLAMA !== "true";

export function appStatus(): AppStatus {
  return {
    mock: isMock(),
    keys: {
      nebius: keys.nebius(),
      tavily: keys.tavily(),
      jev: keys.jev(),
      browserbase: keys.browserbase(),
      composio: keys.composio(),
      github: keys.github(),
      ollama: keys.ollama() || process.env.OPENCREWBOT_USE_OLLAMA === "true",
      openaiCompatible: keys.openaiCompatible(),
    },
    dataDir: DATA_DIR,
  };
}
