import type { Analysis, FileStat } from "./analyze.ts";

const useColor = !process.env.NO_COLOR && (process.env.FORCE_COLOR ? true : !!process.stdout.isTTY);
const wrap = (code: string) => (s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
export const c = { red: wrap("31"), green: wrap("32"), yellow: wrap("33"), dim: wrap("2"), bold: wrap("1"), cyan: wrap("36") };

const n = (x: number) => x.toLocaleString("en-US");
const pct = (x: number) => `${Math.round(x * 100)}%`;
const date = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const month = (t: number) => new Date(t * 1000).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export function ago(t: number, now = Date.now() / 1000): string {
  const d = (now - t) / 86400;
  if (d < 1) return "today";
  if (d < 45) return `${Math.round(d)}d ago`;
  if (d < 365 * 1.5) return `${Math.round(d / 30.44)}mo ago`;
  return `${(d / 365.25).toFixed(1)}y ago`;
}

const BARS = "▁▂▃▄▅▆▇█";
export function sparkline(values: number[]): string {
  const max = Math.max(...values, 1);
  return values.map((v) => (v === 0 ? " " : BARS[Math.min(7, Math.floor((v / max) * 7.999))])).join("");
}

const bar = (share: number, width = 20) => "█".repeat(Math.max(share > 0 ? 1 : 0, Math.round(share * width))).padEnd(width);

function trunc(p: string, max = 60): string {
  return p.length <= max ? p : "…" + p.slice(p.length - max + 1);
}
const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max - 1) + "…");

export interface Meta {
  name: string;
  scope?: string[];
  shallow?: boolean;
  now?: number;
}

function fileTable(list: FileStat[], risky: Set<string>, key: "commits" | "fixes", lines: string[], now: number) {
  lines.push(c.dim(`    ${"commits".padStart(7)} ${"fixes".padStart(5)} ${"authors".padStart(7)}  ${"last".padEnd(8)}  file`));
  for (const f of list) {
    const tag = risky.has(f.path) ? c.red(" ◆") : "";
    const solo = f.authors === 1 && f.commits >= 5 ? c.dim(" (one author)") : "";
    const commits = String(f.commits).padStart(7);
    const fixes = String(f.fixes).padStart(5);
    const cols = `${key === "commits" ? c.bold(commits) : commits} ${key === "fixes" ? c.bold(fixes) : fixes} ${String(f.authors).padStart(7)}  ${ago(f.last, now).padEnd(8)}`;
    lines.push(`    ${cols}  ${trunc(f.path)}${tag}${solo}`);
  }
}

export function renderTerminal(a: Analysis, meta: Meta): string {
  const now = meta.now ?? Date.now() / 1000;
  const L: string[] = [];
  const h = (num: number, title: string, note = "") => {
    L.push("");
    L.push(`  ${c.cyan(String(num))} ${c.bold(title)}${note ? c.dim(`  ${note}`) : ""}`);
  };
  const risky = new Set(a.risky.map((f) => f.path));
  const win = `${month(a.window.from)} → ${month(a.window.to)}`;

  L.push("");
  L.push(`  ${c.bold("firstlook")} ${c.bold(c.cyan(meta.name))}${meta.scope?.length ? c.dim(` (${meta.scope.join(", ")})`) : ""}`);
  L.push(
    `  ${c.dim(`${n(a.totals.commits)} commits · ${n(a.totals.contributors)} contributors · ${date(a.totals.first)} → ${date(a.totals.last)} (last commit ${ago(a.totals.last, now)})`)}`,
  );
  if (meta.shallow) L.push(`  ${c.yellow("!")} ${c.dim("shallow clone: history is incomplete, run `git fetch --unshallow` for real numbers")}`);
  if (a.window.anchored) L.push(`  ${c.yellow("!")} ${c.dim(`no commits in the last 6 months; windows below end at the last commit (${month(a.window.to)})`)}`);

  // ── at a glance ──
  L.push("");
  L.push(`  ${c.bold("at a glance")}`);
  const glance: string[] = [];
  if (a.risky.length) glance.push(`${c.red("◆")} read first: ${c.bold(a.risky[0].path)}${a.risky.length > 1 ? c.dim(` (+${a.risky.length - 1} more high-churn + high-bug files)`) : ""}`);
  else if (a.churn.length) glance.push(`${c.dim("●")} most-changed file: ${c.bold(a.churn[0].path)} ${c.dim(`(${a.churn[0].commits} commits)`)}`);
  const top = a.people.all[0];
  if (top) {
    const bf = a.people.busFactor;
    const bfText = `bus factor ${bf}: ${top.name} wrote ${pct(top.share)} of commits`;
    if (a.people.topGone) glance.push(`${c.red("▲")} ${bfText}, ${c.red("and hasn't committed in 6 months")}`);
    else glance.push(`${bf <= 1 && a.people.all.length > 1 ? c.yellow("▲") : c.green("✔")} ${bfText}`);
  }
  const trendText = {
    accelerating: c.green(`accelerating: ${a.activity.last6} commits in the last 6 months vs ${a.activity.prev6} before`),
    steady: `steady: ${a.activity.last6} commits in the last 6 months vs ${a.activity.prev6} before`,
    slowing: c.yellow(`slowing: ${a.activity.last6} commits in the last 6 months vs ${a.activity.prev6} before`),
    dormant: c.red(`dormant: last commit ${ago(a.totals.last, now)}`),
    new: c.green("new project: less than a year of history"),
  }[a.activity.trend];
  glance.push(`${a.activity.trend === "slowing" || a.activity.trend === "dormant" ? c.yellow("▲") : c.green("✔")} ${trendText}`);
  const ff = a.firefighting;
  glance.push(
    ff.verdict === "frequent"
      ? `${c.red("▲")} firefighting: ${ff.count} reverts / hotfixes in ${a.window.months} months (${ff.perMonth}/month)`
      : ff.verdict === "normal"
        ? `${c.green("✔")} ${ff.count} revert${ff.count > 1 ? "s" : ""} / hotfix${ff.count > 1 ? "es" : ""} in ${a.window.months} months: normal`
        : `${c.dim("●")} no reverts or hotfixes in ${a.window.months} months ${c.dim("(stable, or vague commit messages)")}`,
  );
  for (const g of glance) L.push(`    ${g}`);

  // ── 1 churn ──
  h(1, "What changes the most", win);
  if (a.churn.length) fileTable(a.churn, risky, "commits", L, now);
  else L.push(c.dim("    no file changes in this window"));

  // ── 2 bugs ──
  const fixShare = a.totals.commits ? a.totals.fixCommits / a.totals.commits : 0;
  h(2, "Where bugs cluster", `files touched by fix/bug commits · ${pct(fixShare)} of all commits are fixes`);
  if (a.bugs.length) fileTable(a.bugs, risky, "fixes", L, now);
  else L.push(c.dim("    no fix/bug commits in this window (or commit messages don't say)"));
  if (a.risky.length) {
    L.push("");
    L.push(`    ${c.red("◆")} ${c.bold("high churn + high bugs")}: keeps breaking, keeps getting patched, never really fixed`);
    for (const f of a.risky) L.push(`      ${trunc(f.path, 70)} ${c.dim(`${f.commits} commits, ${f.fixes} fixes, ${f.authors} author${f.authors === 1 ? "" : "s"}`)}`);
  }

  // ── 3 people ──
  h(3, "Who built this", `${a.people.everActive} ${a.people.everActive === 1 ? "person" : "people"} ever · ${a.people.activeRecent} active in the last 6 months`);
  const shown = a.people.all.slice(0, 8);
  const nameW = Math.min(28, Math.max(6, ...shown.map((p) => p.name.length)));
  L.push(c.dim(`    ${"".padEnd(nameW)}  ${"all time".padEnd(27)}  last 6 months`));
  for (const p of shown) {
    const recent = p.recent ? `${pct(p.recentShare).padStart(4)} ${c.dim(`(${p.recent})`)}` : c.dim(`  — last ${ago(p.last, now)}`);
    L.push(`    ${p.name.slice(0, nameW).padEnd(nameW)}  ${c.cyan(bar(p.share))} ${pct(p.share).padStart(4)}  ${recent}`);
  }
  if (a.people.all.length > shown.length) L.push(c.dim(`    … ${a.people.all.length - shown.length} more`));
  const newcomers = a.people.recent.filter((p) => !shown.includes(p)).slice(0, 3);
  if (newcomers.length) L.push(c.dim(`    also active lately: ${newcomers.map((p) => `${p.name} (${p.recent})`).join(", ")}`));
  const lead = a.people.recent[0];
  if (lead) L.push(`    last 6 months: bus factor ${a.people.recentBusFactor}, led by ${c.bold(lead.name)} (${pct(lead.recentShare)})`);
  if (a.people.topGone) L.push(`    ${c.red("▲")} the top contributor is gone: the people who built it are not the ones maintaining it`);
  if (a.people.squash) L.push(c.dim("    note: squash-merge workflow detected; authorship shows who merged, not always who wrote"));
  if (a.totals.bots) L.push(c.dim(`    ${n(a.totals.bots)} bot commits not counted here or in the hotspot lists`));

  // ── 4 activity ──
  h(4, "Is it accelerating or dying", "commits per month");
  const recentMonths = a.activity.months.slice(-24);
  if (recentMonths.length) {
    const peak = Math.max(...recentMonths.map((m) => m.commits));
    L.push(`    ${recentMonths[0].month} ${c.cyan(sparkline(recentMonths.map((m) => m.commits)))} ${recentMonths[recentMonths.length - 1].month}  ${c.dim(`peak ${peak}/month`)}`);
  }
  if (a.activity.years.length > 2) {
    const ys = a.activity.years.slice(-10);
    L.push(c.dim(`    by year: ${ys.map((y) => `${y.year} ${n(y.commits)}`).join(" · ")}`));
  }
  L.push(`    ${trendText}`);
  if (a.activity.drop) L.push(`    ${c.yellow("▲")} ${a.activity.drop.month}: activity halved (${a.activity.drop.before}/month → ${a.activity.drop.after}/month). Did someone leave?`);

  // ── 5 firefighting ──
  h(5, "How often is the team firefighting", `reverts, hotfixes, rollbacks · ${win}`);
  if (ff.count) {
    L.push(`    ${ff.count} in ${a.window.months} months (${ff.perMonth}/month)${ff.verdict === "frequent" ? c.red(": the team doesn't trust its deploys") : ""}`);
    for (const r of ff.recent) L.push(`    ${c.dim(date(r.time))}  ${cut(r.subject, 72)}`);
  } else L.push(c.dim("    none: either stable, or nobody writes descriptive commit messages"));
  L.push("");
  return L.join("\n");
}

export function toJson(a: Analysis, meta: Meta): string {
  return JSON.stringify({ repo: meta.name, scope: meta.scope ?? [], shallow: !!meta.shallow, ...a }, null, 2);
}
