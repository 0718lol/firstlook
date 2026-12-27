import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

process.env.NO_COLOR = "1";
const { analyze, isNoise, isFix, isFirefight, isBot } = await import("../src/analyze.ts");
const { readLog, headFiles, remoteUrl, displayName, openLocal } = await import("../src/git.ts");
const { renderTerminal, toJson, sparkline } = await import("../src/report.ts");
const { main, parseArgs } = await import("../src/cli.ts");

const REPO = fs.mkdtempSync(path.join(os.tmpdir(), "firstlook-repo-"));
after(() => fs.rmSync(REPO, { recursive: true, force: true }));

const NOW = Date.UTC(2026, 11, 15) / 1000; // 2026-12-15
const DAY = 86400;

function g(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync("git", args, { cwd: REPO, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...env } });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
}

function commit(daysAgo: number, who: string, subject: string, files: string[]) {
  for (const f of files) {
    const p = path.join(REPO, f);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.appendFileSync(p, `${subject}\n`);
  }
  g(["add", "-A"]);
  const date = new Date((NOW - daysAgo * DAY) * 1000).toISOString();
  const [name, email] = who.split("|");
  g(["commit", "-q", "--no-verify", "-m", subject], {
    GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
  });
}

const FOUNDER = "Ada Founder|ada@example.com";
const BOB = "Bob Builder|bob@example.com";
const CAROL = "Carol|carol@example.com";
const BOT = "dependabot[bot]|49699333+dependabot[bot]@users.noreply.github.com";

g(["init", "-q", "-b", "main"]);
// founder builds the thing three years ago, then leaves
for (let i = 0; i < 40; i++) commit(1100 - i * 10, FOUNDER, `feature ${i}`, ["src/core.ts", i % 2 ? "src/util.ts" : "README.md"]);
// the last 12 months: bob and carol keep patching billing.ts
for (let i = 0; i < 12; i++) commit(340 - i * 25, BOB, i % 2 ? `fix: billing rounds wrong ${i}` : `billing tweak ${i}`, ["src/billing.ts", "package-lock.json"]);
for (let i = 0; i < 6; i++) commit(150 - i * 20, CAROL, `fix crash in api ${i}`, ["src/api.ts", "src/billing.ts", "CHANGELOG.md"]);
commit(60, CAROL, "Fix typo in docs", ["docs/guide.md"]);
commit(40, CAROL, 'Revert "billing tweak 10"', ["src/billing.ts"]);
commit(30, BOB, "hotfix: billing outage", ["src/billing.ts"]);
for (let i = 0; i < 8; i++) commit(100 - i * 10, BOT, `build(deps): bump actions/checkout ${i}`, [".github/workflows/ci.yml"]);
// a file that churned but no longer exists
commit(200, BOB, "fix old thing", ["src/old.ts"]);
commit(199, BOB, "fix old thing again", ["src/old.ts"]);
g(["rm", "-q", "src/old.ts"]);
commit(198, BOB, "remove old", []);

test("reads the log with files, parents and identities", async () => {
  const commits = await readLog(REPO);
  assert.equal(commits.length, 40 + 12 + 6 + 3 + 8 + 3);
  assert.ok(commits.every((c) => c.parents <= 1));
  assert.deepEqual(commits.find((c) => c.subject === "feature 0")!.files.sort(), ["README.md", "src/core.ts"]);
  assert.ok(!headFiles(REPO).has("src/old.ts"));
  assert.ok(headFiles(REPO).has("src/billing.ts"));
});

test("analysis: hotspots, bugs, people, activity, firefighting", async () => {
  const a = analyze(await readLog(REPO), { now: NOW, existing: headFiles(REPO) });
  // churn: billing.ts on top; lockfile, changelog, bot-touched workflow and deleted file excluded
  assert.equal(a.churn[0].path, "src/billing.ts");
  assert.equal(a.churn[0].commits, 12 + 6 + 2);
  for (const p of ["package-lock.json", "CHANGELOG.md", ".github/workflows/ci.yml", "src/old.ts", "src/core.ts"]) assert.ok(!a.churn.some((f) => f.path === p), p);
  // bug hotspots and the intersection
  assert.equal(a.bugs[0].path, "src/billing.ts");
  assert.equal(a.bugs[0].fixes, 6 + 6 + 1);
  assert.ok(!a.bugs.some((f) => f.path === "docs/guide.md"), "typo fixes are not bug fixes");
  assert.deepEqual(a.risky.map((f) => f.path), ["src/billing.ts", "src/api.ts"]);
  // people: founder wrote most, is gone; bot not counted
  assert.equal(a.people.all[0].name, "Ada Founder");
  assert.equal(a.people.busFactor, 1);
  assert.equal(a.people.topGone, true);
  assert.equal(a.people.everActive, 3);
  assert.equal(a.totals.bots, 8);
  // activity: founder era long over, recent work continues
  assert.ok(["steady", "slowing", "accelerating"].includes(a.activity.trend));
  assert.equal(a.activity.months.at(-1)!.month, "2026-12");
  // firefighting: the revert + the hotfix
  assert.equal(a.firefighting.count, 2);
  assert.equal(a.firefighting.verdict, "normal");
  assert.match(a.firefighting.recent[0].subject, /hotfix/);
});

test("dormant repos are analysed at their last active year", async () => {
  const a = analyze(await readLog(REPO), { now: NOW + 3 * 365 * DAY });
  assert.equal(a.window.anchored, true);
  assert.equal(a.activity.trend, "dormant");
  assert.equal(a.churn[0].path, "src/billing.ts");
});

test("terminal and JSON output", async () => {
  const a = analyze(await readLog(REPO), { now: NOW, existing: headFiles(REPO) });
  const out = renderTerminal(a, { name: "demo", now: NOW });
  for (const s of ["at a glance", "read first: src/billing.ts", "What changes the most", "Where bugs cluster", "Who built this", "hasn't committed in 6 months", "accelerating or dying", "firefighting"]) {
    assert.ok(out.includes(s), s);
  }
  const json = JSON.parse(toJson(a, { name: "demo" }));
  assert.equal(json.repo, "demo");
  assert.equal(json.churn[0].path, "src/billing.ts");
});

test("subdirectory scoping", async () => {
  const repo = openLocal(path.join(REPO, "src"));
  assert.deepEqual(repo.pathspec, ["src"]);
  const commits = await readLog(repo.cwd, repo.pathspec);
  assert.ok(commits.every((c) => c.files.every((f) => f.startsWith("src/"))));
  assert.ok(!commits.some((c) => c.author.includes("dependabot")));
});

test("classifiers", () => {
  assert.ok(isNoise("pnpm-lock.yaml") && isNoise("web/dist/app.js") && isNoise("CHANGES/123.bugfix.rst") && isNoise("api/v1/foo.pb.go"));
  assert.ok(!isNoise("src/index.ts") && !isNoise("Cargo.toml"));
  assert.ok(isFix("fix: null deref") && isFix("Fixes #12") && isFix("bugfix for parser") && !isFix("fix typo") && !isFix("add prefix option") && !isFix("docs: fix link"));
  assert.ok(isFirefight('Revert "x"') && isFirefight("hotfix login") && isFirefight("roll back deploy") && !isFirefight("add rollout flag"));
  assert.ok(isBot({ author: "renovate[bot]", email: "x" }) && isBot({ author: "github-actions", email: "y" }) && !isBot({ author: "Bob", email: "bob@x.com" }));
  assert.equal(sparkline([0, 1, 8]), " ▁█");
});

test("remote targets", () => {
  assert.equal(remoteUrl("vercel/ms"), "https://github.com/vercel/ms");
  assert.equal(remoteUrl("github.com/vercel/ms"), "https://github.com/vercel/ms");
  assert.equal(remoteUrl("git@github.com:vercel/ms.git"), "git@github.com:vercel/ms.git");
  assert.equal(remoteUrl("."), undefined);
  assert.equal(displayName("https://github.com/vercel/ms.git"), "vercel/ms");
  assert.equal(displayName("git@gitlab.com:a/b.git"), "gitlab.com/a/b");
});

test("CLI", async () => {
  const log = console.log;
  const err = console.error;
  const out: string[] = [];
  console.log = (s: string) => out.push(s);
  console.error = () => {};
  try {
    assert.equal(await main([REPO, "--json", "--top", "3"], { now: NOW }), 0);
    assert.equal(JSON.parse(out[0]).churn.length, 3);
    assert.equal(await main([REPO, "--path", "nothing-here"], { now: NOW }), 1);
    assert.equal(await main([os.tmpdir()]), 1);
    assert.equal(await main(["--top", "0"]), 2);
  } finally {
    console.log = log;
    console.error = err;
  }
  assert.throws(() => parseArgs(["a", "b"]));
});
