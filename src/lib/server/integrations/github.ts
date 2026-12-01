// Live GitHub REST API Integration (repository inspection, tree, file reads,
// issues, and approval-gated write actions). Works on public repos without a
// token and uses GITHUB_TOKEN / GH_TOKEN when available.
import type { Bot } from "@/lib/shared/types";

import { wrapUntrustedContent } from "../security";

const githubApiBase = () => (process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");

const g = globalThis as unknown as { __opencrewbotGhCache?: Map<string, { at: number; data: RepoInspection }> };
const repoCache = (g.__opencrewbotGhCache ??= new Map());
const CACHE_TTL_MS = 5 * 60 * 1000;

export function parseRepoRef(input: string): { owner: string; repo: string } {
  const cleaned = input
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  const [owner, repo] = cleaned.split("/");
  if (!owner || !repo || !/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) {
    throw new Error(`Invalid GitHub repository reference "${input}". Expected "owner/repo" or GitHub URL.`);
  }
  return { owner, repo };
}

function githubHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  return {
    Accept: "application/vnd.github+json",
    "User-Agent": "OpenCrewBot/2.0",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function ghFetch<T>(path: string, init?: RequestInit, externalSignal?: AbortSignal): Promise<T> {
  const res = await fetch(`${githubApiBase()}${path}`, {
    ...init,
    headers: { ...githubHeaders(), ...(init?.headers ?? {}) },
    signal: externalSignal ? AbortSignal.any([externalSignal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub API ${res.status} on ${path}: ${body.slice(0, 240) || res.statusText}`);
  }
  return (await res.json()) as T;
}

export interface RepoInspection {
  fullName: string;
  description: string | null;
  defaultBranch: string;
  stars: number;
  forks: number;
  openIssuesCount: number;
  language: string | null;
  topics: string[];
  htmlUrl: string;
  treePaths: string[];
  readmeExcerpt: string;
  openIssues: Array<{ number: number; title: string; state: string; htmlUrl: string }>;
  inspectedAt: string;
}

export async function inspectGithubRepo(repoRef: string, signal?: AbortSignal): Promise<RepoInspection> {
  signal?.throwIfAborted();
  const { owner, repo } = parseRepoRef(repoRef);
  const cacheKey = `${githubApiBase()}|${owner}/${repo}`;
  const cached = repoCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;
  const inspectedAt = new Date().toISOString();

  const meta = await ghFetch<{
    full_name: string;
    description: string | null;
    default_branch: string;
    stargazers_count: number;
    forks_count: number;
    open_issues_count: number;
    language: string | null;
    topics?: string[];
    html_url: string;
  }>(`/repos/${owner}/${repo}`, undefined, signal);

  const [treeRes, readmeRes, issuesRes] = await Promise.allSettled([
    ghFetch<{ tree?: Array<{ path: string; type: string }> }>(`/repos/${owner}/${repo}/git/trees/${meta.default_branch}?recursive=1`, undefined, signal),
    ghFetch<{ content?: string; encoding?: string }>(`/repos/${owner}/${repo}/readme`, undefined, signal),
    ghFetch<Array<{ number: number; title: string; state: string; html_url: string }>>(`/repos/${owner}/${repo}/issues?state=open&per_page=10`, undefined, signal),
  ]);

  const treePaths =
    treeRes.status === "fulfilled" && Array.isArray(treeRes.value.tree)
      ? treeRes.value.tree
          .filter((n) => n.type === "blob")
          .map((n) => n.path)
          .slice(0, 120)
      : [];

  let readmeExcerpt = "";
  if (readmeRes.status === "fulfilled" && readmeRes.value.content && readmeRes.value.encoding === "base64") {
    const decoded = Buffer.from(readmeRes.value.content, "base64").toString("utf8");
    readmeExcerpt = wrapUntrustedContent(`github:${owner}/${repo}/README`, decoded, 2500).wrapped;
  }

  const openIssues =
    issuesRes.status === "fulfilled" && Array.isArray(issuesRes.value)
      ? issuesRes.value.map((i) => ({ number: i.number, title: i.title, state: i.state, htmlUrl: i.html_url }))
      : [];

  const result: RepoInspection = {
    fullName: meta.full_name,
    description: meta.description,
    defaultBranch: meta.default_branch,
    stars: meta.stargazers_count,
    forks: meta.forks_count,
    openIssuesCount: meta.open_issues_count,
    language: meta.language,
    topics: meta.topics ?? [],
    htmlUrl: meta.html_url,
    treePaths,
    readmeExcerpt,
    openIssues,
    inspectedAt,
  };
  repoCache.set(cacheKey, { at: Date.now(), data: result });
  return result;
}

export async function readGithubFile(repoRef: string, filePath: string, ref?: string, signal?: AbortSignal): Promise<{ path: string; content: string; sha: string }> {
  const { owner, repo } = parseRepoRef(repoRef);
  const cleanPath = filePath.replace(/^\/+/, "");
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : "";
  const file = await ghFetch<{ path: string; content?: string; encoding?: string; sha: string }>(
    `/repos/${owner}/${repo}/contents/${cleanPath}${query}`,
    undefined,
    signal,
  );
  const raw = file.content && file.encoding === "base64" ? Buffer.from(file.content, "base64").toString("utf8") : "";
  return {
    path: file.path,
    content: wrapUntrustedContent(`github:${owner}/${repo}/${file.path}`, raw, 10_000).wrapped,
    sha: file.sha,
  };
}

/**
 * Approval-gated GitHub issue creation via the CENTRAL TOOL AUTHORIZATION GATEWAY.
 *
 * Effectively-once:
 *   - Stable operation key (repo + title + body) => retries reuse the same idempotency key.
 *   - GitHub has NO provider-side idempotency key for issue creation (documented).
 *   - An ambiguous timeout (no response) => OUTCOME_UNKNOWN; never blindly retried;
 *     best-effort reconciliation by exact title search; human reconciliation otherwise.
 *   - A definitive provider rejection (4xx) => NoSideEffectError (nothing created).
 */
export async function createGithubIssueGated(params: {
  bot: Bot;
  repoRef: string;
  title: string;
  body: string;
  approvalId?: string;
  runId?: string;
  taskId?: string;
  conversationId?: string;
}): Promise<{ number: number; htmlUrl: string }> {
  const { owner, repo } = parseRepoRef(params.repoRef);
  const repoRef = `${owner}/${repo}`;

  const boundArguments = { repo: repoRef, title: params.title, body: params.body };
  const bodyPreview = params.body.length > 160 ? `${params.body.slice(0, 160)}…` : params.body;

  const { authorizeAndExecute } = await import("../tool-gateway");
  const { runEffectivelyOnce, OutcomeUnknownError, NoSideEffectError } = await import("../effectively-once");

  const outcome = await authorizeAndExecute(
    {
      bot: params.bot,
      toolName: "github_create_issue",
      category: "external_write",
      integration: "github",
      targetHost: new URL(githubApiBase()).host,
      resource: repoRef,
      runId: params.runId,
      taskId: params.taskId,
      conversationId: params.conversationId,
      sourceType: "external_write",
      approvalId: params.approvalId,
      argumentsObj: boundArguments,
      actionPreview: `Create GitHub issue on ${repoRef}: title=${JSON.stringify(params.title)} body=${JSON.stringify(bodyPreview)}`,
      isExternalWrite: true,
    },
    async ({ operationKey }) => {
      if (!process.env.GITHUB_TOKEN && !process.env.GH_TOKEN) {
        throw new NoSideEffectError("GITHUB_TOKEN is required to create GitHub issues.");
      }
      const opKey = operationKey;
      const res = await runEffectivelyOnce(
        opKey,
        "github.create_issue",
        async () => {
          try {
            const created = await ghPostIssue(owner, repo, params.title, params.body);
            return { number: created.number, htmlUrl: created.html_url };
          } catch (err) {
            if (err instanceof GithubHttpError) throw new NoSideEffectError(err.message); // provider responded: not created
            // Network error / timeout / abort: cannot prove no side effect.
            throw new OutcomeUnknownError(`GitHub issue creation outcome unknown: ${err instanceof Error ? err.message : String(err)}`, {
              reconcile: "search issues by exact title", repo: repoRef, title: params.title,
            });
          }
        },
        { owner: `github-worker-${process.pid}` },
      );
      return res.result;
    },
  );
  return outcome.result;
}

export class GithubHttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.name = "GithubHttpError"; this.status = status; }
}

/** POST issue; throws GithubHttpError on provider response, raw error on network failure. GitHub has no idempotency key. */
async function ghPostIssue(owner: string, repo: string, title: string, body: string): Promise<{ number: number; html_url: string }> {
  const res = await fetch(`${githubApiBase()}/repos/${owner}/${repo}/issues`, {
    method: "POST",
    headers: { ...githubHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ title, body }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new GithubHttpError(`GitHub API ${res.status} on POST /repos/${owner}/${repo}/issues: ${t.slice(0, 240) || res.statusText}`, res.status);
  }
  return (await res.json()) as { number: number; html_url: string };
}
