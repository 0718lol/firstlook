import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";

export interface Commit {
  hash: string;
  author: string;
  email: string;
  /** unix seconds (author date) */
  time: number;
  parents: number;
  subject: string;
  files: string[];
}

export class GitError extends Error {}

export function git(args: string[], cwd: string): string {
  const r = spawnSync("git", ["-c", "core.quotepath=off", ...args], { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.error) throw new GitError((r.error as NodeJS.ErrnoException).code === "ENOENT" ? "git is not installed" : r.error.message);
  if (r.status !== 0) throw new GitError(r.stderr.trim().split("\n").pop() || `git ${args[0]} failed`);
  return r.stdout;
}

const RS = "\x1e";
const US = "\x1f";

/** One streamed `git log --name-only` over the whole history (merges included, flagged by parent count). */
export function readLog(cwd: string, pathspec: string[] = []): Promise<Commit[]> {
  return new Promise((resolve, reject) => {
    const args = ["-c", "core.quotepath=off", "log", "--no-color", "--name-only", `--format=${RS}%H${US}%aN${US}%aE${US}%at${US}%P${US}%s`];
    if (pathspec.length) args.push("--", ...pathspec);
    const child = spawn("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const commits: Commit[] = [];
    let cur: Commit | undefined;
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => reject(new GitError((e as NodeJS.ErrnoException).code === "ENOENT" ? "git is not installed" : e.message)));
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      if (line.startsWith(RS)) {
        const [hash, author, email, at, parents, ...subject] = line.slice(1).split(US);
        cur = { hash, author, email: email.toLowerCase(), time: Number(at), parents: parents ? parents.split(" ").length : 0, subject: subject.join(US), files: [] };
        commits.push(cur);
      } else if (line && cur) cur.files.push(line);
    });
    child.on("close", (code) => {
      rl.close();
      if (code !== 0) {
        const msg = stderr.trim().split("\n").pop() ?? "";
        if (/does not have any commits|bad default revision/.test(msg)) resolve([]);
        else reject(new GitError(msg || "git log failed"));
      } else resolve(commits);
    });
  });
}

/** Files that exist at HEAD (root-relative). Needs trees only, so it works on blobless clones. */
export function headFiles(cwd: string): Set<string> {
  try {
    return new Set(git(["ls-tree", "-r", "--name-only", "--full-tree", "HEAD"], cwd).split("\n").filter(Boolean));
  } catch {
    return new Set();
  }
}

export interface Repo {
  /** where to run git */
  cwd: string;
  /** what to show as the name */
  name: string;
  /** pathspec relative to cwd (for a subdirectory scan) */
  pathspec: string[];
  shallow: boolean;
  /** temp clone to delete afterwards */
  cleanup?: () => void;
}

/** `owner/repo`, `github.com/o/r`, https / ssh / git URLs */
export function remoteUrl(target: string): string | undefined {
  if (/^(?:https?|ssh|git):\/\//.test(target) || /^[\w.-]+@[\w.-]+:/.test(target)) return target;
  if (/^(?:github\.com|gitlab\.com|codeberg\.org|bitbucket\.org)\/[\w.-]+\/[\w.-]+/.test(target)) return `https://${target.replace(/\/$/, "")}`;
  if (/^[\w.-]+\/[\w.-]+$/.test(target) && !fs.existsSync(target)) return `https://github.com/${target}`;
  return undefined;
}

export function displayName(url: string): string {
  return url.replace(/^(?:https?|ssh|git):\/\/(?:[^@/]+@)?/, "").replace(/^[\w.-]+@/, "").replace(/:/, "/").replace(/\.git$/, "").replace(/^github\.com\//, "");
}

/** Blobless bare clone: full history and trees, no file contents. Fast even for big repos. */
export function cloneRemote(url: string, log: (s: string) => void = () => {}): Repo {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "firstlook-"));
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  log(`cloning ${displayName(url)} (history only, no file contents)…`);
  const r = spawnSync("git", ["clone", "--bare", "--filter=blob:none", "--single-branch", "--quiet", url, dir], {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (r.status !== 0) {
    cleanup();
    throw new GitError(`could not clone ${url}: ${(r.stderr || r.error?.message || "").trim().split("\n").pop()}`);
  }
  return { cwd: dir, name: displayName(url), pathspec: [], shallow: false, cleanup };
}

export function openLocal(target: string): Repo {
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) throw new GitError(`no such directory: ${target}`);
  const dir = fs.statSync(abs).isDirectory() ? abs : path.dirname(abs);
  let top: string;
  try {
    top = git(["rev-parse", "--show-toplevel"], dir).trim();
  } catch {
    throw new GitError(`not a git repository: ${target}`);
  }
  const shallow = git(["rev-parse", "--is-shallow-repository"], dir).trim() === "true";
  const rel = path.relative(fs.realpathSync(top), fs.realpathSync(abs));
  return { cwd: top, name: path.basename(top) + (rel ? `/${rel}` : ""), pathspec: rel ? [rel] : [], shallow };
}
