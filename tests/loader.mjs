import { existsSync, statSync } from "node:fs";
import { dirname, resolve as pathResolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = pathResolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = pathResolve(ROOT, "src");

function tryFile(base) {
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, pathResolve(base, "index.ts")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") {
    return nextResolve("next/server.js", context);
  }
  if (specifier.startsWith("@/")) {
    const hit = tryFile(pathResolve(SRC, specifier.slice(2)));
    if (hit) return nextResolve(hit, context);
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const parentDir = dirname(fileURLToPath(context.parentURL));
    const hit = tryFile(pathResolve(parentDir, specifier));
    if (hit) return nextResolve(hit, context);
  }
  return nextResolve(specifier, context);
}
