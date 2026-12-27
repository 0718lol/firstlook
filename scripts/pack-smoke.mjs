#!/usr/bin/env node
/**
 * Pack-and-install smoke test: proves the tarball users get from npm actually
 * runs. `npm pack` (which triggers the prepack build), install the tarball
 * into a throwaway project, then run the installed bin. Catches what the
 * in-repo test suite cannot: missing files in "files", a bin pointing at
 * TypeScript (Node won't strip types under node_modules), symlinked-bin entry
 * detection, and so on.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, mkdirSync, existsSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(path.join(os.tmpdir(), "firstlook-pack-"));
const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";

function run(cmd, args, opts = {}) {
  // .cmd shims need a shell on Windows; quote paths that might contain spaces
  const argv = isWin ? args.map((a) => (/[\s&()]/.test(a) ? `"${a}"` : a)) : args;
  const file = isWin && /\s/.test(cmd) ? `"${cmd}"` : cmd;
  return execFileSync(file, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell: isWin, ...opts });
}

function listFiles(dir, prefix = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}

try {
  run(npm, ["pack", "--silent", "--pack-destination", work], { cwd: root });
  const tarball = readdirSync(work).find((f) => f.endsWith(".tgz"));
  if (!tarball) throw new Error("npm pack produced no tarball");

  const app = path.join(work, "app");
  mkdirSync(app);
  writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "smoke", version: "0.0.0", private: true }));
  run(npm, ["install", "--silent", "--no-audit", "--no-fund", path.join(work, tarball)], { cwd: app });

  // inspect what was installed rather than shelling out to tar (on Windows
  // runners Git's GNU tar can shadow bsdtar and misread C:\ as a host)
  const pkgDir = path.join(app, "node_modules", "firstlook");
  if (!existsSync(pkgDir)) throw new Error("tarball did not install as node_modules/firstlook");
  const files = listFiles(pkgDir);
  for (const required of ["dist/cli.js", "dist/assets/report.js", "dist/assets/report.css", "SKILL.md", "README.md", "LICENSE"]) {
    if (!files.includes(required)) throw new Error(`tarball is missing ${required}`);
  }
  if (files.some((f) => f.endsWith(".ts"))) throw new Error("tarball ships .ts files — Node cannot run them from node_modules");

  const bin = path.join(app, "node_modules", ".bin", isWin ? "firstlook.cmd" : "firstlook");
  const repo = path.join(work, "repo");
  mkdirSync(repo);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "Smoke", GIT_AUTHOR_EMAIL: "smoke@example.com", GIT_COMMITTER_NAME: "Smoke", GIT_COMMITTER_EMAIL: "smoke@example.com" };

  const version = run(bin, ["--version"], { env }).trim();
  if (!/^firstlook v\d+\.\d+\.\d+/.test(version)) throw new Error(`unexpected --version output: ${version}`);

  run("git", ["init", "-q", "-b", "main"], { cwd: repo, env });
  for (const msg of ["init", "fix: crash", "more"]) {
    writeFileSync(path.join(repo, "app.js"), msg);
    run("git", ["add", "-A"], { cwd: repo, env });
    run("git", ["commit", "-q", "--no-verify", "-m", msg], { cwd: repo, env });
  }
  const json = JSON.parse(run(bin, ["--json"], { env, cwd: repo }));
  if (json.churn[0]?.path !== "app.js" || json.churn[0].recent !== 3) throw new Error("unexpected churn: " + JSON.stringify(json.churn));

  // the HTML report must find its assets from inside node_modules
  const report = path.join(work, "report.html");
  run(bin, ["--html", report], { env, cwd: repo });
  const html = readFileSync(report, "utf8");
  if (!html.includes('id="data"') || !html.includes("squarify")) throw new Error("HTML report is missing its data or script");

  console.log(`pack smoke test passed: ${tarball} → ${version}, ${json.totals.commits} commits analysed`);
} finally {
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    /* Windows can hold fresh files briefly; temp dirs get cleaned up anyway */
  }
}
