/**
 * Everything that talks to git. One streamed `git log --name-status` gives the
 * whole history; renames are followed so a file keeps its history under its
 * current name. Paths are interned to integers to keep big histories small.
 */
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import { isBinaryPath } from "./classify.ts";

export interface Commit {
  hash: string;
  author: string;
  email: string;
  /** unix seconds (author date) */
  time: number;
  subject: string;
  /** canonical file ids (current name after following renames) */
  files: number[];
  /** canonical ids created in this commit */
  added: number[];
  /** Co-authored-by trailers */
  coAuthors: { name: string; email: string }[];
}

export interface History {
  commits: Commit[]; // newest first, no merges
  paths: string[]; // id → canonical path
  merges: number;
}

export class GitError extends Error {}

const ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };

export function git(args: string[], cwd: string): string {
  const r = spawnSync("git", ["-c", "core.quotepath=off", ...args], { cwd, encoding: "utf8", maxBuffer: 512 * 1024 * 1024, env: ENV });
  if (r.error) throw new GitError((r.error as NodeJS.ErrnoException).code === "ENOENT" ? "git is not installed" : r.error.message);
  if (r.status !== 0) throw new GitError(r.stderr.trim().split("\n").pop() || `git ${args[0]} failed`);
  return r.stdout;
}

function tryGit(args: string[], cwd: string): string | undefined {
  try {
    return git(args, cwd);
  } catch {
    return undefined;
  }
}

/** A partial (blobless) clone fetches blobs lazily: never ask it for file contents or inexact renames. */
export function isPartial(cwd: string): boolean {
  return !!tryGit(["config", "--get", "extensions.partialclone"], cwd)?.trim() || !!tryGit(["config", "--get", "remote.origin.promisor"], cwd)?.trim();
}

const RS = "\x1e";
const US = "\x1f";

export function readHistory(cwd: string, opts: { pathspec?: string[]; partial?: boolean; onProgress?: (n: number) => void } = {}): Promise<History> {
  return new Promise((resolve, reject) => {
    // exact renames (git mv) need no blob contents, so they are safe on blobless clones
    const args = ["-c", "core.quotepath=off", "-c", "diff.renameLimit=2000", "log", "--no-merges", "--no-color", "--name-status", opts.partial ? "-M100%" : "-M", `--format=${RS}%H${US}%aN${US}%aE${US}%at${US}%(trailers:key=Co-authored-by,valueonly,separator=%x1d)${US}%s`];
    if (opts.pathspec?.length) args.push("--", ...opts.pathspec);
    const child = spawn("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: ENV });
    // walking newest → oldest: what a path string means at this point in history
    const lookup = new Map<string, number>();
    const paths: string[] = [];
    const resolveId = (p: string) => {
      let id = lookup.get(p);
      if (id === undefined) {
        id = paths.length;
        lookup.set(p, id);
        paths.push(p);
      }
      return id;
    };
    const commits: Commit[] = [];
    let cur: Commit | undefined;
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => reject(new GitError((e as NodeJS.ErrnoException).code === "ENOENT" ? "git is not installed" : e.message)));
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      if (line.startsWith(RS)) {
        const [hash, author, email, at, trailers, ...subject] = line.slice(1).split(US);
        const coAuthors: Commit["coAuthors"] = [];
        for (const t of trailers ? trailers.split("\x1d") : []) {
          const m = /^\s*(.*?)\s*<([^>]+)>/.exec(t);
          if (m && m[2].toLowerCase() !== email.toLowerCase()) coAuthors.push({ name: m[1] || m[2], email: m[2].toLowerCase() });
        }
        cur = { hash, author, email: email.toLowerCase(), time: Number(at), subject: subject.join(US), files: [], added: [], coAuthors };
        commits.push(cur);
        if (opts.onProgress && commits.length % 5000 === 0) opts.onProgress(commits.length);
        return;
      }
      if (!line || !cur) return;
      const parts = line.split("\t").map((s, k) => (k ? unquotePath(s) : s));
      const status = parts[0][0];
      if ((status === "R" || status === "C") && parts.length >= 3) {
        const to = resolveId(parts[2]);
        cur.files.push(to);
        // older commits that touched the old name belong to this file
        if (status === "R") lookup.set(parts[1], to);
        else cur.added.push(to);
      } else if (parts.length >= 2) {
        const id = resolveId(parts[1]);
        cur.files.push(id);
        if (status === "A") cur.added.push(id);
      }
    });
    child.on("close", (code) => {
      rl.close();
      if (code !== 0) {
        const msg = stderr.trim().split("\n").pop() ?? "";
        if (/does not have any commits|bad default revision|unknown revision/.test(msg)) return resolve({ commits: [], paths, merges: 0 });
        return reject(new GitError(msg || "git log failed"));
      }
      const merges = Number(tryGit(["rev-list", "--count", "--merges", "HEAD", ...(opts.pathspec?.length ? ["--", ...opts.pathspec] : [])], cwd) ?? 0);
      resolve({ commits, paths, merges });
    });
  });
}

export interface FileInfo {
  bytes: number;
  lines: number;
  binary: boolean;
  /** indentation complexity: sum of logical indent levels over non-blank lines (CodeScene's language-neutral proxy) */
  complexity: number;
}

/** Indentation complexity of a text blob. Tabs are one level; spaces are divided by the file's indent unit (2 or 4). */
export function indentComplexity(body: Buffer): number {
  const indents: number[] = [];
  let i = 0;
  const n = body.length;
  while (i < n) {
    let spaces = 0;
    let tabs = 0;
    while (i < n && (body[i] === 32 || body[i] === 9)) {
      if (body[i] === 9) tabs++;
      else spaces++;
      i++;
    }
    const blank = i >= n || body[i] === 10 || body[i] === 13;
    if (!blank) indents.push(tabs * 1000 + spaces);
    const nl = body.indexOf(10, i);
    i = nl < 0 ? n : nl + 1;
  }
  let unit = 0;
  for (const v of indents) {
    const s = v % 1000;
    if (s >= 2 && (unit === 0 || s < unit)) unit = s;
  }
  unit = unit === 2 || unit === 3 ? unit : 4;
  let total = 0;
  for (const v of indents) total += Math.floor(v / 1000) + Math.floor((v % 1000) / unit);
  return total;
}

/** Files at HEAD (root-relative). Trees only: safe on blobless clones. */
export function headFiles(cwd: string): string[] {
  return (tryGit(["ls-tree", "-r", "--name-only", "--full-tree", "HEAD"], cwd) ?? "").split("\n").filter(Boolean).map(unquotePath);
}

/**
 * git C-quotes paths with tabs, newlines, quotes or backslashes even with
 * core.quotepath=off (`"tab\tname.txt"`); octal escapes are UTF-8 bytes.
 */
export function unquotePath(p: string): string {
  if (p.length < 2 || p[0] !== '"' || p[p.length - 1] !== '"') return p;
  const bytes: number[] = [];
  const map: Record<string, number> = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, '"': 34, "\\": 92 };
  for (let i = 1; i < p.length - 1; i++) {
    const ch = p[i];
    if (ch !== "\\") {
      bytes.push(...Buffer.from(ch, "utf8"));
      continue;
    }
    const next = p[++i];
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(p.slice(i, i + 3), 8));
      i += 2;
    } else bytes.push(map[next] ?? next.charCodeAt(0));
  }
  return Buffer.from(bytes).toString("utf8");
}

const MAX_BLOB = 1024 * 1024;
const MAX_TOTAL = 512 * 1024 * 1024;

/**
 * Size and line count of every file at HEAD, read straight from the object
 * store with `cat-file --batch`. `presentOnly` lists only blobs that are
 * already local (for a depth-1 filtered clone), so nothing is fetched lazily.
 */
export async function snapshot(cwd: string, presentOnly = false): Promise<Map<string, FileInfo>> {
  const out = new Map<string, FileInfo>();
  const tree = tryGit(["ls-tree", "-r", "--full-tree", "HEAD"], cwd);
  if (!tree) return out;
  let present: Map<string, number> | undefined;
  if (presentOnly) {
    present = new Map();
    for (const line of (tryGit(["cat-file", "--batch-all-objects", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], cwd) ?? "").split("\n")) {
      const [oid, type, size] = line.split(" ");
      if (type === "blob") present.set(oid, Number(size));
    }
  } else {
    present = new Map();
    for (const line of (tryGit(["ls-tree", "-r", "-l", "--full-tree", "HEAD"], cwd) ?? "").split("\n")) {
      const m = /^\d+ blob ([0-9a-f]+)\s+(\d+)\t/.exec(line);
      if (m) present.set(m[1], Number(m[2]));
    }
  }
  const want: { oid: string; file: string }[] = [];
  let total = 0;
  for (const line of tree.split("\n")) {
    const m = /^(\d+) blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (!m || m[1] === "120000" || m[1] === "160000") continue;
    const oid = m[2];
    const file = unquotePath(m[3]);
    const size = present.get(oid);
    if (size === undefined) continue; // not fetched (too big for the snapshot clone)
    if (isBinaryPath(file) || size > MAX_BLOB || total + size > MAX_TOTAL) {
      out.set(file, { bytes: size, lines: 0, binary: isBinaryPath(file), complexity: 0 });
      continue;
    }
    total += size;
    want.push({ oid, file });
  }
  if (!want.length) return out;
  await new Promise<void>((resolve) => {
    const child = spawn("git", ["cat-file", "--batch"], { cwd, stdio: ["pipe", "pipe", "ignore"], env: ENV });
    let buf = Buffer.alloc(0);
    let idx = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      for (;;) {
        const nl = buf.indexOf(10);
        if (nl < 0) return;
        const header = buf.subarray(0, nl).toString("latin1");
        const size = Number(header.split(" ")[2]);
        if (header.endsWith(" missing") || Number.isNaN(size)) {
          buf = buf.subarray(nl + 1);
          idx++;
          continue;
        }
        if (buf.length < nl + 1 + size + 1) return;
        const body = buf.subarray(nl + 1, nl + 1 + size);
        const binary = body.subarray(0, 8000).includes(0);
        let lines = 0;
        if (!binary) {
          for (let i = body.indexOf(10); i !== -1; i = body.indexOf(10, i + 1)) lines++;
          if (size && body[size - 1] !== 10) lines++;
        }
        const w = want[idx++];
        if (w) out.set(w.file, { bytes: size, lines: binary ? 0 : lines, binary, complexity: binary ? 0 : indentComplexity(body) });
        buf = buf.subarray(nl + 1 + size + 1);
      }
    });
    child.on("close", () => resolve());
    child.on("error", () => resolve());
    child.stdin.on("error", () => {});
    child.stdin.end(want.map((w) => w.oid).join("\n") + "\n");
  });
  return out;
}

export interface Tag {
  name: string;
  time: number;
}

export function tags(cwd: string): Tag[] {
  const out = tryGit(["for-each-ref", "--sort=-creatordate", "--format=%(refname:short)%09%(creatordate:unix)", "refs/tags"], cwd) ?? "";
  return out
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [name, t] = l.split("\t");
      return { name, time: Number(t) };
    })
    .filter((t) => t.time > 0);
}

export interface Repo {
  cwd: string;
  name: string;
  pathspec: string[];
  shallow: boolean;
  partial: boolean;
  /** where to read file contents from (a depth-1 clone for remotes) */
  snapshotCwd?: string;
  snapshotPresentOnly?: boolean;
  remote?: string;
  /** fetch tags that live off the default branch (release branches); commits only, no trees */
  fetchTags?: () => Promise<void>;
  cleanup?: () => void;
}

/** `owner/repo`, `github.com/o/r`, https / ssh / git URLs */
export function remoteUrl(target: string): string | undefined {
  if (/^(?:https?|ssh|git):\/\//.test(target) || /^[\w.-]+@[\w.-]+:/.test(target)) return target;
  if (/^(?:github\.com|gitlab\.com|codeberg\.org|bitbucket\.org|git\.sr\.ht)\/[\w.~-]+\/[\w.-]+/.test(target)) return `https://${target.replace(/\/$/, "")}`;
  if (/^[\w.-]+\/[\w.-]+$/.test(target) && !fs.existsSync(target)) return `https://github.com/${target}`;
  return undefined;
}

export function displayName(url: string): string {
  return url
    .replace(/^(?:https?|ssh|git):\/\/(?:[^@/]+@)?/, "")
    .replace(/^[\w.-]+@/, "")
    .replace(/:(?!\d)/, "/")
    .replace(/\/tree\/.*$/, "")
    .replace(/\.git\/?$/, "")
    .replace(/\/$/, "")
    .replace(/^github\.com\//, "");
}

function cloneAsync(args: string[]): Promise<{ ok: boolean; err: string }> {
  return new Promise((resolve) => {
    const child = spawn("git", ["clone", ...args], { stdio: ["ignore", "ignore", "pipe"], env: ENV });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => resolve({ ok: false, err: e.message }));
    child.on("close", (code) => resolve({ ok: code === 0, err: err.trim().split("\n").pop() ?? "" }));
  });
}

/**
 * Two clones in parallel: a blobless bare clone for the full history (trees
 * and commits only), and a depth-1 clone of HEAD for sizes and line counts.
 */
export async function cloneRemote(url: string, opts: { snapshot?: boolean; log?: (s: string) => void } = {}): Promise<Repo> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "firstlook-"));
  const hist = path.join(dir, "history.git");
  const snap = path.join(dir, "head.git");
  const cleanup = () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* Windows may still hold a pack file; the OS cleans its temp dir */
    }
  };
  const clean = url.replace(/\/tree\/.*$/, "");
  opts.log?.(`cloning ${displayName(url)} (history + current files, no old file contents)…`);
  // how many tags the remote has, to decide later whether release-branch tags are missing
  const remoteTags = new Promise<number>((resolve) => {
    const child = spawn("git", ["ls-remote", "--tags", "--refs", clean], { stdio: ["ignore", "pipe", "ignore"], env: ENV });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", () => resolve(0));
    child.on("close", () => resolve(out.split("\n").filter(Boolean).length));
  });
  const [h, s] = await Promise.all([
    cloneAsync(["--bare", "--filter=blob:none", "--single-branch", "--quiet", clean, hist]),
    opts.snapshot === false ? Promise.resolve({ ok: false, err: "" }) : cloneAsync(["--bare", "--depth=1", `--filter=blob:limit=${MAX_BLOB}`, "--single-branch", "--no-tags", "--quiet", clean, snap]),
  ]);
  if (!h.ok) {
    cleanup();
    throw new GitError(`could not clone ${url}: ${h.err}`);
  }
  const fetchTags = async () => {
    const remote = await remoteTags;
    if (remote <= tags(hist).length + 3) return;
    await new Promise<void>((resolve) => {
      const child = spawn("git", ["fetch", "--quiet", "--filter=tree:0", "origin", "+refs/tags/*:refs/tags/*"], { cwd: hist, stdio: "ignore", env: ENV });
      child.on("error", () => resolve());
      child.on("close", () => resolve());
    });
  };
  return { cwd: hist, name: displayName(url), pathspec: [], shallow: false, partial: true, snapshotCwd: s.ok ? snap : undefined, snapshotPresentOnly: true, remote: clean, fetchTags, cleanup };
}

export function openLocal(target: string): Repo {
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) throw new GitError(`no such directory: ${target}`);
  const dir = fs.statSync(abs).isDirectory() ? abs : path.dirname(abs);
  const top = tryGit(["rev-parse", "--show-toplevel"], dir)?.trim();
  if (!top) {
    if (tryGit(["rev-parse", "--is-bare-repository"], dir)?.trim() === "true") {
      const partial = isPartial(dir);
      return { cwd: dir, name: path.basename(dir).replace(/\.git$/, ""), pathspec: [], shallow: false, partial, snapshotCwd: partial ? undefined : dir };
    }
    throw new GitError(`not a git repository: ${target}`);
  }
  const shallow = tryGit(["rev-parse", "--is-shallow-repository"], dir)?.trim() === "true";
  // ask git where we are: comparing paths breaks on Windows 8.3 short names (C:\Users\RUNNER~1) and symlinks
  const rel = (tryGit(["rev-parse", "--show-prefix"], dir)?.trim() ?? "").replace(/\/$/, "");
  const partial = isPartial(top);
  const remote = tryGit(["config", "--get", "remote.origin.url"], top)?.trim();
  return {
    cwd: top,
    // a local or file:// origin says nothing useful; name it after the folder
    name: (remote && !/^(?:file:|\/|\.|[A-Za-z]:[\\/])/.test(remote) ? displayName(remote) : path.basename(top)) + (rel ? `/${rel}` : ""),
    pathspec: rel ? [rel] : [],
    shallow,
    partial,
    snapshotCwd: partial ? undefined : top,
    remote,
  };
}
