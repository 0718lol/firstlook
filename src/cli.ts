#!/usr/bin/env node
import * as fs from "node:fs";
import { fileURLToPath } from "node:url";
import { analyze } from "./analyze.ts";
import { cloneRemote, GitError, headFiles, openLocal, readLog, remoteUrl, type Repo } from "./git.ts";
import { renderTerminal, toJson } from "./report.ts";
import { VERSION } from "./version.ts";

const HELP = `firstlook v${VERSION} — the git history report to read before the code

Usage
  firstlook                     the repo you're in (run it from src/ to scope it)
  firstlook <dir>               a local repo or a subdirectory of one
  firstlook <url | owner/repo>  clones history only (no file contents) to a temp dir

Shows
  1 what changes the most       churn hotspots (lockfiles, changelogs, generated code skipped)
  2 where bugs cluster          files touched by fix/bug commits, and which are hotspots too
  3 who built this              bus factor, all time vs. last 6 months
  4 accelerating or dying       commits per month, trend, sudden drops
  5 firefighting                reverts, hotfixes, rollbacks

Options
  --months <n>     window for 1, 2 and 5 (default 12)
  --top <n>        files per list (default 10)
  --path <p>       only this path (repeatable; same as running from a subdirectory)
  --all-files      don't skip lockfiles / changelogs / generated files
  --json           machine-readable
  -h, --help · -v, --version`;

export interface Args {
  target?: string;
  months: number;
  top: number;
  paths: string[];
  allFiles: boolean;
  json: boolean;
  help: boolean;
  version: boolean;
}

class UsageError extends Error {}

export function parseArgs(argv: string[]): Args {
  const a: Args = { months: 12, top: 10, paths: [], allFiles: false, json: false, help: false, version: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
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
      case "--path": a.paths.push(value()); break;
      case "--all-files": a.allFiles = true; break;
      case "--json": a.json = true; break;
      default:
        if (arg.startsWith("-")) throw new UsageError(`unknown option ${arg}`);
        if (a.target) throw new UsageError("only one repository at a time");
        a.target = arg;
    }
  }
  return a;
}

export async function main(argv: string[], opts: { now?: number } = {}): Promise<number> {
  let repo: Repo | undefined;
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
    const url = a.target ? remoteUrl(a.target) : undefined;
    repo = url ? cloneRemote(url, (s) => !a.json && process.stderr.write(`  ${s}\n`)) : openLocal(a.target ?? ".");
    const pathspec = [...repo.pathspec, ...a.paths];
    const commits = await readLog(repo.cwd, pathspec);
    if (!commits.length) throw new GitError(pathspec.length ? `no commits touch ${pathspec.join(", ")}` : "no commits yet");
    const analysis = analyze(commits, { now: opts.now, months: a.months, top: a.top, allFiles: a.allFiles, existing: headFiles(repo.cwd) });
    const meta = { name: repo.name, scope: a.paths, shallow: repo.shallow, now: opts.now };
    console.log(a.json ? toJson(analysis, meta) : renderTerminal(analysis, meta));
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
