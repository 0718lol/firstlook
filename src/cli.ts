#!/usr/bin/env node
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { analyze } from "./analyze.ts";
import { cloneRemote, GitError, headFiles, openLocal, readHistory, remoteUrl, snapshot, tags, type Repo } from "./git.ts";
import { renderHtml } from "./html.ts";
import { renderMarkdown } from "./markdown.ts";
import { renderTerminal, toJson, type Meta } from "./report.ts";
import { VERSION } from "./version.ts";

const HELP = `firstlook v${VERSION} — the git history report to read before the code

Usage
  firstlook                     the repo you're in (run it from src/ to scope it)
  firstlook <dir>               a local repo or a subdirectory of one
  firstlook <url | owner/repo>  remote: clones history only (no old file contents) to a temp dir

Output
  (default)        one-page terminal report
  --html [file]    interactive single-file HTML report (hotspot map, timeline, people, coupling)
  --open           open the HTML report in the browser when done (implies --html)
  --md             Markdown (for PRs, wikis, AI agents)
  --json           everything, machine-readable

Options
  --months <n>     window for hotspots, bugs and firefighting (default 12)
  --top <n>        files per list (default 10)
  --path <p>       only this path (repeatable; same as running from a subdirectory)
  --all-files      don't skip lockfiles / changelogs / generated files
  --no-lines       skip line counting (faster on huge repos; no sizes or code age)
  -h, --help · -v, --version`;

export interface Args {
  target?: string;
  months: number;
  top: number;
  paths: string[];
  allFiles: boolean;
  lines: boolean;
  format: "terminal" | "json" | "md" | "html";
  out?: string;
  open: boolean;
  help: boolean;
  version: boolean;
}

class UsageError extends Error {}

export function parseArgs(argv: string[]): Args {
  const a: Args = { months: 12, top: 10, paths: [], allFiles: false, lines: true, format: "terminal", open: false, help: false, version: false };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    // --opt=value is the same as --opt value
    let inline: string | undefined;
    const eq = /^(--(?:months|top|path))=(.*)$/.exec(arg);
    if (eq) [, arg, inline] = eq;
    const value = () => {
      if (inline !== undefined) return inline;
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${arg} needs a value`);
      return v;
    };
    const int = (min: number) => {
      const v = Number(value());
      if (!Number.isInteger(v) || v < min) throw new UsageError(`${arg} must be an integer ≥ ${min}`);
      return v;
    };
    switch (arg) {
      case "-h": case "--help": a.help = true; break;
      case "-v": case "--version": a.version = true; break;
      case "--months": a.months = int(1); break;
      case "--top": a.top = int(1); break;
      case "--path": a.paths.push(value().replace(/^\.\//, "").replace(/\/$/, "")); break;
      case "--all-files": a.allFiles = true; break;
      case "--no-lines": a.lines = false; break;
      case "--json": a.format = "json"; break;
      case "--md": case "--markdown": a.format = "md"; break;
      case "--open": a.open = true; a.format = "html"; break;
      case "--html": {
        a.format = "html";
        const next = argv[i + 1];
        if (next !== undefined && /\.html?$/i.test(next)) a.out = argv[++i];
        break;
      }
      default:
        if (arg.startsWith("--html=")) {
          a.format = "html";
          a.out = arg.slice(7);
        } else if (arg.startsWith("-")) throw new UsageError(`unknown option ${arg}`);
        else if (a.target) throw new UsageError("only one repository at a time");
        else a.target = arg;
    }
  }
  return a;
}

function openInBrowser(file: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", file] : [file];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
  } catch {
    /* no browser: the path is printed anyway */
  }
}

const slug = (s: string) => s.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "repo";

export async function main(argv: string[], opts: { now?: number; cwd?: string } = {}): Promise<number> {
  let repo: Repo | undefined;
  const started = Date.now();
  try {
    const a = parseArgs(argv);
    if (a.help) {
      console.log(HELP);
      return 0;
    }
    if (a.version) {
      console.log(`firstlook v${VERSION}`);
      return 0;
    }
    const progress = (s: string) => {
      if (a.format === "terminal" || a.format === "html") process.stderr.write(`  ${s}\n`);
    };
    const url = a.target ? remoteUrl(a.target) : undefined;
    repo = url ? await cloneRemote(url, { snapshot: a.lines, log: progress }) : openLocal(a.target ?? opts.cwd ?? ".");
    const base = repo.pathspec[0];
    const scope = a.paths.length ? a.paths.map((p) => (base ? `${base}/${p}` : p)) : repo.pathspec;
    const [history, snap] = await Promise.all([
      readHistory(repo.cwd, { pathspec: scope, partial: repo.partial }),
      a.lines && repo.snapshotCwd ? snapshot(repo.snapshotCwd, repo.snapshotPresentOnly) : Promise.resolve(undefined),
      repo.fetchTags?.(),
    ]);
    if (!history.commits.length) throw new GitError(scope.length ? `no commits touch ${scope.join(", ")}` : "no commits yet");
    const analysis = analyze(history, { now: opts.now, months: a.months, top: a.top, allFiles: a.allFiles, head: headFiles(repo.cwd), snapshot: snap, tags: tags(repo.cwd), scope });
    const meta: Meta = { name: repo.name, scope: a.paths, shallow: repo.shallow, partial: repo.partial, noSnapshot: a.lines && !snap?.size, ms: Date.now() - started };
    if (a.format === "json") console.log(toJson(analysis, meta));
    else if (a.format === "md") console.log(renderMarkdown(analysis, meta));
    else if (a.format === "html") {
      const file = path.resolve(opts.cwd ?? ".", a.out ?? `firstlook-${slug(repo.name)}.html`);
      fs.writeFileSync(file, renderHtml(analysis, { ...meta, remote: repo.remote, version: VERSION }));
      console.log(`  report written to ${file}`);
      if (a.open) openInBrowser(file);
    } else console.log(renderTerminal(analysis, meta));
    return 0;
  } catch (e) {
    console.error(`firstlook: ${(e as Error).message}${e instanceof UsageError ? "\n\nRun firstlook --help for usage." : ""}`);
    return e instanceof UsageError ? 2 : 1;
  } finally {
    repo?.cleanup?.();
  }
}

function isEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) process.exitCode = await main(process.argv.slice(2));
