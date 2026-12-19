/**
 * The watcher's issues in the repository: one open issue for each trouble going on, named after
 * the site and its check, so the two sites' troubles never share an issue, and closed when it is
 * over. The repository is public and anyone may open an issue, so only
 * those GitHub's own robot opened are read; their text is never read, only their titles. The token
 * is the one GitHub gives every workflow run.
 */
import type { SiteName } from "../../apps/web/deploy.ts";
import { need } from "./found.ts";

export interface Issues {
  /** The site's open issues of the watcher, by check. */
  open(): Promise<Map<string, number>>;
  create(check: string, text: string): Promise<void>;
  comment(issue: number, text: string): Promise<void>;
  close(issue: number): Promise<void>;
}

const ROBOT = "github-actions[bot]";
const PAGES = 10;

export function githubIssues(options: { repository: string; token: string; owner?: string; api?: string; site: SiteName }): Issues {
  const title = options.site === "main" ? "watch: " : `watch ${options.site}: `;
  const base = `${options.api ?? "https://api.github.com"}/repos/${options.repository}/issues`;
  const call = async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${options.token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "ahand-watch" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
    need(response.ok, `GitHub answers ${response.status} to ${method} issues${path.split("?")[0]}`);
    return response.json();
  };
  return {
    async open() {
      const issues = new Map<string, number>();
      for (let page = 1; page <= PAGES; page++) {
        const rows = (await call(`?state=open&per_page=100&page=${page}`)) as { number: number; title: string; user?: { login?: string } }[];
        for (const row of rows) if (row.user?.login === ROBOT && row.title.startsWith(title)) issues.set(row.title.slice(title.length), row.number);
        if (rows.length < 100) break;
      }
      return issues;
    },
    // Assigned to the owner, so that GitHub writes to them whatever they chose to hear of.
    async create(check, text) {
      await call("", "POST", { title: `${title}${check}`, body: text, ...(options.owner ? { assignees: [options.owner] } : {}) });
    },
    async comment(issue, text) {
      await call(`/${issue}/comments`, "POST", { body: text });
    },
    async close(issue) {
      await call(`/${issue}`, "PATCH", { state: "closed" });
    },
  };
}
