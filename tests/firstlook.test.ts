import { test } from "node:test";
import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readHistory, headFiles, snapshot, tags, remoteUrl, displayName, indentComplexity, unquotePath } from "../src/git.ts";
import { analyze, ago, type Analysis } from "../src/analyze.ts";
import { isNoise, isTest, isBot, isFix, isFirefight, isConventional, isVague, language } from "../src/classify.ts";
import { renderTerminal, toJson } from "../src/report.ts";
import { renderMarkdown } from "../src/markdown.ts";
import { renderHtml, webUrl, packData } from "../src/html.ts";
import { main, parseArgs } from "../src/cli.ts";

/**
 * Windows keeps fresh files locked for a moment (virus scanning, git's
 * file handles), so retry, and never fail a test over temp-dir cleanup.
 */
function rmrf(dir: string) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    /* left for the OS to clean up */
  }
}

const DAY = 86400;
const NOW = Date.UTC(2026, 5, 1) / 1000;

interface Step {
  /** days before NOW */
  ago: number;
  who: [string, string];
  msg: string;
  write?: Record<string, string>;
  mv?: [string, string];
  rm?: string[];
  tag?: string;
}

function makeRepo(steps: Step[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "firstlook-test-"));
  const base = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const g = (args: string[], env: NodeJS.ProcessEnv = base) => execFileSync("git", args, { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
  g(["init", "-q", "-b", "main"]);
  for (const s of steps) {
    for (const [f, body] of Object.entries(s.write ?? {})) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), body);
    }
    if (s.mv) {
      fs.mkdirSync(path.dirname(path.join(dir, s.mv[1])), { recursive: true });
      g(["mv", s.mv[0], s.mv[1]]);
    }
    for (const f of s.rm ?? []) g(["rm", "-q", f]);
    g(["add", "-A"]);
    const when = `${NOW - s.ago * DAY} +0000`;
    const env = { ...base, GIT_AUTHOR_NAME: s.who[0], GIT_AUTHOR_EMAIL: s.who[1], GIT_COMMITTER_NAME: s.who[0], GIT_COMMITTER_EMAIL: s.who[1], GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when };
    g(["commit", "-q", "--no-verify", "--allow-empty", "-m", s.msg], env);
    if (s.tag) g(["tag", s.tag], env);
  }
  return dir;
}

const ALICE: [string, string] = ["Alice", "alice@example.com"];
const ALICE2: [string, string] = ["alice", "ALICE@example.com"];
const BOB: [string, string] = ["Bob", "bob@example.com"];
const CAROL: [string, string] = ["Carol", "carol@example.com"];
const BOT: [string, string] = ["dependabot[bot]", "49699333+dependabot[bot]@users.noreply.github.com"];

const lines = (k: number, indent = "") => Array.from({ length: k }, (_, i) => `${indent}line ${i}`).join("\n") + "\n";

/** a repo with a clear story: Alice built it and left, Bob maintains core.js, which keeps breaking */
function storyRepo(): string {
  const steps: Step[] = [
    { ago: 2000, who: ALICE, msg: "initial", write: { "src/core.js": lines(50), "src/old.js": lines(10), "lib/util.js": lines(20), "README.md": "# x\n", "package-lock.json": "{}" }, tag: "v1.0.0" },
  ];
  for (let i = 0; i < 6; i++) steps.push({ ago: 1900 - i * 20, who: i % 2 ? ALICE2 : ALICE, msg: `alice work ${i}`, write: { "src/old.js": lines(10 + i), "lib/util.js": lines(20 + i) } });
  steps.push({ ago: 1500, who: ALICE, msg: "rename old to new", mv: ["src/old.js", "src/renamed.js"] });
  // the last year: Bob on core.js with lots of fixes; core.js and api/handler.js move together
  for (let i = 0; i < 12; i++) {
    steps.push({
      ago: 330 - i * 25,
      who: BOB,
      msg: i % 2 ? `fix: crash in core ${i}` : `feat: core ${i}`,
      write: { "src/core.js": lines(60 + i, "    "), "api/handler.js": lines(5 + i), ...(i % 3 === 0 ? { "test/core.test.js": lines(i + 1) } : {}) },
    });
  }
  steps.push({ ago: 100, who: BOT, msg: "build(deps): bump x", write: { "package-lock.json": "{\"a\":1}" } });
  steps.push({ ago: 90, who: CAROL, msg: "Revert \"feat: core 10\"\n\nCo-authored-by: Dave <dave@example.com>", write: { "lib/util.js": lines(30) } });
  steps.push({ ago: 60, who: BOB, msg: "docs: fix typo", write: { "README.md": "# y\n" }, tag: "v1.1.0" });
  return makeRepo(steps);
}

async function analyseRepo(dir: string, opts: { months?: number; allFiles?: boolean } = {}): Promise<Analysis> {
  const [h, snap] = await Promise.all([readHistory(dir), snapshot(dir)]);
  return analyze(h, { now: NOW, head: headFiles(dir), snapshot: snap, tags: tags(dir), ...opts });
}

// ── classifiers ─────────────────────────────────────────────────────────────
test("classifiers: noise, tests, bots, fixes, firefighting", () => {
  assert.ok(isNoise("package-lock.json") && isNoise("web/yarn.lock") && isNoise("CHANGELOG.md") && isNoise("vendor/x/y.go") && isNoise("dist/app.min.js"));
  assert.ok(!isNoise("src/index.ts"));
  assert.ok(isTest("src/__tests__/a.js") && isTest("pkg/a_test.go") && isTest("test/x.js") && isTest("a.spec.ts"));
  assert.ok(!isTest("src/latest.js"));
  assert.ok(isBot("dependabot[bot]", "x@users.noreply.github.com") && isBot("renovate", "r@x.com") && isBot("Claude", "noreply@anthropic.com"));
  assert.ok(!isBot("Bob", "bob@example.com"));
  assert.ok(isFix("Fix crash on empty input") && isFix("fix(parser): handle eof") && isFix("bugfix for #12"));
  assert.ok(!isFix("Add debugger package"), "word boundary: debugger is not a bug");
  assert.ok(!isFix("fix typo in README") && !isFix("docs: fix link") && !isFix("chore: fix lint"));
  assert.ok(isFirefight('Revert "feat: x"') && isFirefight("hotfix: login") && isFirefight("Roll back deploy"));
  assert.ok(!isFirefight("feat: add rollout flag"));
  assert.ok(isFirefight("[internal] revert change merged accidentally") && isFirefight("fix: reverts commit abc1234 that broke CI"));
  assert.ok(!isFirefight("Entangle Gesture revert commit with the corresponding Action commit"), "revert mid-sentence is not a revert");
  assert.ok(!isFirefight("[Fiber] Fix state updates lost or rolled back after a discarded render"));
  assert.ok(isConventional("feat(ui)!: new nav") && !isConventional("Update stuff"));
  assert.ok(isVague("update") && isVague("wip") && !isVague("Handle empty arrays in parser"));
  assert.equal(language("a/b.tsx"), "TypeScript");
  assert.equal(language("lib/a.py"), "Python");
});

test("indentation complexity counts logical levels", () => {
  assert.equal(indentComplexity(Buffer.from("a\n  b\n    c\n\n  d\n")), 1 + 2 + 1);
  assert.equal(indentComplexity(Buffer.from("a\n\tb\n\t\tc\n")), 3);
  assert.equal(indentComplexity(Buffer.from("x\n    y\n        z\n")), 1 + 2);
});

// ── git layer ───────────────────────────────────────────────────────────────
test("readHistory follows renames, skips merges, reads co-authors", async () => {
  const dir = storyRepo();
  try {
    const h = await readHistory(dir);
    assert.equal(h.commits.length, 23);
    const renamed = h.paths.indexOf("src/renamed.js");
    assert.ok(renamed >= 0);
    // every commit that touched src/old.js is credited to src/renamed.js
    const touching = h.commits.filter((c) => c.files.includes(renamed)).length;
    // initial + 5 real edits (the first "edit" rewrites identical content) + the rename itself
    assert.equal(touching, 7);
    const revert = h.commits.find((c) => c.subject.startsWith("Revert"))!;
    assert.deepEqual(revert.coAuthors, [{ name: "Dave", email: "dave@example.com" }]);
    const snap = await snapshot(dir);
    assert.equal(snap.get("src/core.js")!.lines, 71);
    assert.ok(snap.get("src/core.js")!.complexity > 0);
    assert.deepEqual(tags(dir).map((t) => t.name).sort(), ["v1.0.0", "v1.1.0"]);
  } finally {
    rmrf(dir);
  }
});

test("unquotePath decodes git's C-quoted paths", () => {
  assert.equal(unquotePath("plain/file.js"), "plain/file.js");
  assert.equal(unquotePath('"tab\\tname.txt"'), "tab\tname.txt");
  assert.equal(unquotePath('"say \\"hi\\".md"'), 'say "hi".md');
  assert.equal(unquotePath('"\\344\\270\\255.py"'), "中.py");
});

test("remote URLs and web links", () => {
  assert.equal(remoteUrl("expressjs/express"), "https://github.com/expressjs/express");
  assert.equal(remoteUrl("https://github.com/a/b"), "https://github.com/a/b");
  assert.equal(remoteUrl("."), undefined);
  assert.equal(remoteUrl("./src/lib"), undefined);
  assert.equal(remoteUrl("src"), undefined, "an existing local folder wins over owner/repo");
  assert.equal(displayName("https://github.com/a/b.git"), "a/b");
  assert.equal(webUrl("git@github.com:a/b.git"), "https://github.com/a/b");
  assert.equal(webUrl("https://gitlab.com/g/sub/p.git"), "https://gitlab.com/g/sub/p");
  assert.equal(webUrl("/local/path"), undefined);
});

// ── analysis ────────────────────────────────────────────────────────────────
test("analyze: hotspots, bugs, people, truck factor, coupling, firefighting", async () => {
  const dir = storyRepo();
  try {
    const a = await analyseRepo(dir);
    // hotspots: core.js first, lockfile and README never ranked
    assert.equal(a.churn[0].path, "src/core.js");
    assert.equal(a.churn[0].recent, 12);
    assert.equal(a.churn[0].fixes, 6);
    assert.ok(a.churn[0].hot > 0.9);
    assert.ok(!a.churn.some((f) => f.path === "package-lock.json" || f.path === "README.md"));
    assert.equal(a.bugs[0].path, "src/core.js");
    assert.ok(a.bugs[0].bugScore > 0);
    assert.ok(a.risky.some((f) => f.path === "src/core.js"));
    // people: aliases merged, bot excluded, co-author credited
    const names = a.people.map((p) => p.name);
    assert.ok(names.includes("Alice") && !names.includes("alice"));
    assert.ok(!names.some((n) => n.includes("dependabot")));
    assert.ok(names.includes("Dave"));
    assert.equal(a.totals.bots, 1);
    const alice = a.people.find((p) => p.name === "Alice")!;
    assert.ok(alice.departed);
    const bob = a.people.find((p) => p.name === "Bob")!;
    assert.ok(!bob.departed && bob.recent > 0);
    // DOA: Bob knows core.js, Alice knows renamed.js which is abandoned
    const core = a.files.find((f) => f.path === "src/core.js")!;
    assert.equal(a.people[core.owner].name, "Bob");
    const ren = a.files.find((f) => f.path === "src/renamed.js")!;
    assert.equal(a.people[ren.owner].name, "Alice");
    assert.ok(ren.orphan);
    assert.ok(a.knowledge.orphanShare > 0);
    assert.ok(a.truckFactor.value >= 1);
    assert.ok(a.truckFactor.current.value <= a.truckFactor.value);
    // coupling: core.js ↔ api/handler.js across areas, not a test pair
    const pair = a.coupling.find((c) => [c.a, c.b].sort().join() === "api/handler.js,src/core.js");
    assert.ok(pair, JSON.stringify(a.coupling));
    assert.ok(pair.cross && !pair.expected);
    assert.ok(a.couplingGraph.length >= 1);
    // firefighting: one revert in the window
    assert.equal(a.firefighting.count, 1);
    // releases
    assert.equal(a.releases.count, 2);
    // insights carry evidence and people to ask
    const read = a.insights.find((i) => i.topic === "hotspot")!;
    assert.match(read.text, /src\/core\.js/);
    assert.ok(read.evidence);
    assert.deepEqual(read.ask, ["Bob"]);
  } finally {
    rmrf(dir);
  }
});

test("analyze: a dormant repo anchors its windows at the last commit", async () => {
  const steps: Step[] = [];
  for (let i = 0; i < 8; i++) steps.push({ ago: 1500 - i * 10, who: i % 2 ? ALICE : BOB, msg: i % 2 ? "fix: bug" : "work", write: { "main.go": lines(10 + i) } });
  const dir = makeRepo(steps);
  try {
    const a = await analyseRepo(dir);
    assert.equal(a.activity.trend, "dormant");
    assert.ok(a.window.anchored);
    assert.equal(a.churn[0]?.path, "main.go");
    assert.equal(a.churn[0].recent, 8);
    assert.ok(a.insights.some((i) => i.topic === "activity" && /Dormant/.test(i.text)));
  } finally {
    rmrf(dir);
  }
});

test("ago() formats relative times", () => {
  assert.equal(ago(NOW - 3600, NOW), "today");
  assert.equal(ago(NOW - 10 * DAY, NOW), "10d ago");
  assert.equal(ago(NOW - 200 * DAY, NOW), "7mo ago");
  assert.equal(ago(NOW - 1000 * DAY, NOW), "2.7y ago");
});

// ── renderers ───────────────────────────────────────────────────────────────
test("renderers: terminal, markdown, json and html", async () => {
  const dir = storyRepo();
  try {
    const a = await analyseRepo(dir);
    const meta = { name: "test/repo", ms: 10 };
    const term = renderTerminal(a, meta);
    assert.match(term, /at a glance/);
    assert.match(term, /src\/core\.js/);
    assert.match(term, /truck factor/);
    const md = renderMarkdown(a, meta);
    assert.match(md, /^# /m);
    assert.match(md, /\| .*src\/core\.js/);
    const json = JSON.parse(toJson(a, meta));
    assert.equal(json.churn[0].path, "src/core.js");
    assert.ok(Array.isArray(json.insights));
    // html: the data survives a hostile path and cannot break out of its script tag
    a.files[0].path = "evil</script><script>alert(1)</script>.js";
    const html = renderHtml(a, { ...meta, remote: "https://github.com/test/repo.git", version: "0.0.0" });
    assert.ok(html.startsWith("<!doctype html>"));
    const data = /<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(data, "data block present");
    assert.ok(!data[1].includes("</script"));
    const parsed = JSON.parse(data[1]);
    assert.equal(parsed.files.path[0], a.files[0].path);
    assert.equal(parsed.blob, "https://github.com/test/repo/blob/HEAD/");
    assert.match(html, /<style>[\s\S]+treemap/);
    const packed = packData(a, { ...meta, version: "0.0.0" });
    assert.equal(packed.files.path.length, packed.files.hot.length);
  } finally {
    rmrf(dir);
  }
});

// ── CLI ─────────────────────────────────────────────────────────────────────
test("parseArgs handles formats, paths and errors", () => {
  const a = parseArgs(["owner/repo", "--html=out.html", "--path", "src", "--path=lib", "--months", "6"]);
  assert.equal(a.target, "owner/repo");
  assert.equal(a.format, "html");
  assert.equal(a.out, "out.html");
  assert.deepEqual(a.paths, ["src", "lib"]);
  assert.equal(a.months, 6);
  assert.throws(() => parseArgs(["--months", "zero"]));
  assert.throws(() => parseArgs(["--nope"]));
});

test("CLI writes json, markdown and an html file", async () => {
  const dir = storyRepo();
  const out: string[] = [];
  const log = console.log;
  const err = process.stderr.write.bind(process.stderr);
  const errLog = console.error;
  const errors: string[] = [];
  console.log = (s: string) => out.push(String(s));
  console.error = (...s: unknown[]) => errors.push(s.join(" "));
  process.stderr.write = ((s: string) => (errors.push(String(s)), true)) as typeof process.stderr.write;
  try {
    assert.equal(await main(["--json"], { now: NOW, cwd: dir }), 0, errors.join("\n"));
    assert.equal(JSON.parse(out.join("\n")).churn[0].path, "src/core.js");
    out.length = 0;
    assert.equal(await main(["--md", dir], { now: NOW }), 0, errors.join("\n"));
    // a subdirectory scopes the report
    out.length = 0;
    assert.equal(await main(["--json"], { now: NOW, cwd: path.join(dir, "src") }), 0, errors.join("\n"));
    assert.ok(JSON.parse(out.join("\n")).churn.every((f: { path: string }) => f.path.startsWith("src/")));
    assert.match(out.join("\n"), /src\/core\.js/);
    const file = path.join(dir, "report.html");
    assert.equal(await main(["--html", file, dir], { now: NOW }), 0, errors.join("\n"));
    assert.ok(fs.statSync(file).size > 10_000);
    assert.equal(await main(["--months", "-1"], { now: NOW, cwd: dir }), 2);
    assert.equal(await main([path.join(dir, "does-not-exist")], { now: NOW }), 1);
  } finally {
    console.log = log;
    console.error = errLog;
    process.stderr.write = err;
    rmrf(dir);
  }
});
