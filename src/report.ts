import { ago, type Analysis, type FileRow, type Level } from "./analyze.ts";

const useColor = !process.env.NO_COLOR && (process.env.FORCE_COLOR ? true : !!process.stdout.isTTY);
const wrap = (code: string) => (s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
export const c = { red: wrap("31"), green: wrap("32"), yellow: wrap("33"), dim: wrap("2"), bold: wrap("1"), cyan: wrap("36"), magenta: wrap("35") };

export const n = (x: number) => x.toLocaleString("en-US");
export const plural = (x: number, word: string) => `${n(x)} ${word}${x === 1 ? "" : "s"}`;
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const date = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const month = (t: number) => new Date(t * 1000).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
export const kloc = (x: number) => (x >= 1e6 ? `${(x / 1e6).toFixed(1)}M` : x >= 10_000 ? `${Math.round(x / 1000)}k` : x >= 1000 ? `${(x / 1000).toFixed(1)}k` : String(x));

const BARS = "▁▂▃▄▅▆▇█";
export function sparkline(values: number[]): string {
  const max = Math.max(...values, 1);
  return values.map((v) => (v === 0 ? " " : BARS[Math.min(7, Math.floor((v / max) * 7.999))])).join("");
}

const bar = (share: number, width = 16) => "█".repeat(Math.max(share > 0 ? 1 : 0, Math.round(share * width))).padEnd(width);
const trunc = (p: string, max = 56) => (p.length <= max ? p : "…" + p.slice(p.length - max + 1));
const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max - 1) + "…");
/** visible width, ignoring ANSI codes */
const vis = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "").length;
const padEnd = (s: string, w: number) => s + " ".repeat(Math.max(0, w - vis(s)));

const ICON: Record<Level, string> = { risk: c.red("▲"), warn: c.yellow("▲"), ok: c.green("✔"), info: c.dim("●") };

export interface Meta {
  name: string;
  scope?: string[];
  shallow?: boolean;
  partial?: boolean;
  noSnapshot?: boolean;
  ms?: number;
}

function fileTable(list: FileRow[], risky: Set<string>, key: "recent" | "fixes", a: Analysis, L: string[]) {
  const hasLines = list.some((f) => f.lines);
  L.push(c.dim(`    ${"commits".padStart(7)} ${"fixes".padStart(5)} ${"authors".padStart(7)} ${hasLines ? "lines".padStart(6) + " " : ""} ${"last".padEnd(8)}  file`));
  for (const f of list) {
    const tag = risky.has(f.path) ? c.red(" ◆") : "";
    const solo = f.authors === 1 && f.recent >= 5 ? c.dim(" (one author)") : "";
    const commits = String(f.recent).padStart(7);
    const fixes = String(f.fixes).padStart(5);
    const lines = hasLines ? kloc(f.lines).padStart(6) + " " : "";
    L.push(`    ${key === "recent" ? c.bold(commits) : commits} ${key === "fixes" ? c.bold(fixes) : fixes} ${String(f.authors).padStart(7)} ${lines} ${ago(f.last, a.now).padEnd(8)}  ${trunc(f.path)}${tag}${solo}`);
  }
}

export function renderTerminal(a: Analysis, meta: Meta): string {
  const L: string[] = [];
  const P = (i: number) => a.people[i]?.name ?? "?";
  let section = 0;
  const h = (title: string, note = "") => {
    L.push("");
    L.push(`  ${c.cyan(String(++section))} ${c.bold(title)}${note ? c.dim(`  ${note}`) : ""}`);
  };
  const risky = new Set(a.risky.map((f) => f.path));
  const win = `${month(a.window.from)} → ${month(a.window.to)}`;

  L.push("");
  L.push(`  ${c.bold("firstlook")} ${c.bold(c.cyan(meta.name))}${meta.scope?.length ? c.dim(` (${meta.scope.join(", ")})`) : ""}`);
  const langs = a.languages.slice(0, 3).map((l) => `${l.name} ${pct(l.share)}`).join(", ");
  L.push(
    `  ${c.dim(
      [
        plural(a.totals.commits, "commit"),
        plural(a.totals.contributors, "contributor"),
        a.totals.lines ? `${kloc(a.totals.lines)} lines${langs ? ` (${langs})` : ""}` : `${n(a.totals.files)} files`,
        `${date(a.totals.first)} → ${date(a.totals.last)}`,
      ].join(" · "),
    )}`,
  );
  if (meta.shallow) L.push(`  ${c.yellow("!")} ${c.dim("shallow clone: history is incomplete. Run `git fetch --unshallow` for real numbers")}`);
  if (a.window.anchored) L.push(`  ${c.yellow("!")} ${c.dim(`no commits in the last 6 months; windows below end at the last commit (${month(a.window.to)})`)}`);

  L.push("");
  L.push(`  ${c.bold("at a glance")}`);
  for (const i of a.insights) {
    L.push(`    ${ICON[i.level]} ${i.text}`);
    const more = [i.ask?.length ? `ask ${i.ask.join(", ")}` : "", i.caveat ? `but: ${i.caveat}` : ""].filter(Boolean).join(" · ");
    if (more && i.level !== "ok") L.push(c.dim(`      ${more}`));
  }

  // ── hotspots ──
  h("What changes the most", `${win} · ranked by commits × size`);
  if (a.churn.length) fileTable(a.churn, risky, "recent", a, L);
  else L.push(c.dim("    no file changes in this window"));

  // ── bugs ──
  const fixShare = a.totals.commits ? a.totals.fixCommits / a.totals.commits : 0;
  h("Where bugs cluster", `files touched by bug-fix commits · ${pct(fixShare)} of all commits are fixes`);
  if (a.bugs.length) fileTable(a.bugs, risky, "fixes", a, L);
  else L.push(c.dim("    no bug-fix commits in this window (or the messages don't say)"));
  if (a.risky.length) {
    L.push("");
    L.push(`    ${c.red("◆")} ${c.bold("high churn + high bugs")}: keeps breaking, keeps getting patched`);
    for (const f of a.risky) L.push(`      ${trunc(f.path, 64)} ${c.dim(`${f.recent} commits, ${f.fixes} fixes, ${f.authors} author${f.authors === 1 ? "" : "s"}${f.lines ? `, ${kloc(f.lines)} lines` : ""}`)}`);
  }

  // ── people ──
  h("Who built this", `${n(a.people.length)} ${a.people.length === 1 ? "person" : "people"} · ${a.activity.activeLast6} active in the last 6 months`);
  const shown = a.people.slice(0, 8);
  const nameW = Math.min(26, Math.max(6, ...shown.map((p) => p.name.length)));
  L.push(c.dim(`    ${"".padEnd(nameW)}  ${"all time".padEnd(21)}  ${"last 6 mo".padEnd(10)}  knows`));
  for (const p of shown) {
    const recent = p.recent ? `${pct(p.recentShare).padStart(4)} ${c.dim(`(${p.recent})`)}` : c.dim(p.departed ? `left, last ${ago(p.last, a.now)}` : `quiet, last ${ago(p.last, a.now)}`);
    const knows = p.files ? c.dim(`${n(p.files)} file${p.files === 1 ? "" : "s"}`) : "";
    L.push(`    ${cut(p.name, nameW).padEnd(nameW)}  ${c.cyan(bar(p.share))} ${pct(p.share).padStart(4)}  ${padEnd(recent, 10)}  ${knows}`);
  }
  if (a.people.length > shown.length) L.push(c.dim(`    … ${n(a.people.length - shown.length)} more`));
  const lately = a.people.filter((p, i) => i >= shown.length && p.recent > 0).sort((x, y) => y.recent - x.recent).slice(0, 4);
  if (lately.length) L.push(c.dim(`    also active lately: ${lately.map((p) => `${p.name} (${p.recent})`).join(", ")}`));
  const tf = a.truckFactor;
  if (tf.considered) {
    L.push("");
    L.push(
      `    ${c.bold(`truck factor ${tf.value}`)}${c.dim(` (Avelino et al.): ${tf.value ? `remove ${tf.people.slice(0, 4).map(P).join(", ")}${tf.value > 4 ? " …" : ""} and` : ""} ${pct(tf.orphanedAfter)} of ${n(tf.considered)} files have nobody who knows them`)}`,
    );
  }
  if (a.knowledge.orphanShare > 0) L.push(c.dim(`    ${pct(a.knowledge.orphanShare)} of the code is abandoned: written by people who left (no commit in 12 months), untouched by anyone still active`));
  if (a.quality.squash) L.push(c.dim("    note: squash-merge workflow; authorship shows who merged, not always who wrote"));
  if (a.totals.bots) L.push(c.dim(`    ${n(a.totals.bots)} bot commits excluded`));

  // ── knowledge map ──
  const areas = a.areas.filter((x) => x.lines > 0 || x.files > 2).slice(0, 8);
  if (areas.length > 1) {
    h("Who knows which part", "main author by degree of authorship, line-weighted");
    const w = Math.min(30, Math.max(8, ...areas.map((x) => x.path.length)));
    L.push(c.dim(`    ${"area".padEnd(w)}  ${"lines".padStart(6)}  ${"main author".padEnd(22)} ${"bus".padStart(3)}  ${"left".padStart(5)}  last change`));
    for (const x of areas) {
      const owner = x.owner >= 0 ? `${cut(P(x.owner), 15)} ${pct(x.ownerShare)}` : "—";
      const gone = x.owner >= 0 && a.people[x.owner]?.departed;
      const orphan = x.orphanShare >= 0.05 ? (x.orphanShare >= 0.4 ? c.red : c.yellow)(pct(x.orphanShare).padStart(5)) : c.dim("   — ");
      L.push(`    ${trunc(x.path, w).padEnd(w)}  ${kloc(x.lines).padStart(6)}  ${padEnd(gone ? c.yellow(owner) : owner, 22)} ${String(x.busFactor).padStart(3)}  ${orphan}  ${c.dim(ago(x.lastTouched, a.now))}`);
    }
    L.push(c.dim("    bus = people covering half the area · left = share of lines whose authors all left, untouched since"));
  }

  // ── activity ──
  h("Is it accelerating or dying", "commits per month, last 24 months");
  const recent = a.activity.months.slice(-24);
  if (recent.length) {
    const peak = Math.max(...recent.map((m) => m.commits));
    L.push(`    ${c.dim("commits")} ${recent[0].month} ${c.cyan(sparkline(recent.map((m) => m.commits)))} ${recent[recent.length - 1].month}  ${c.dim(`peak ${peak}/month`)}`);
    L.push(`    ${c.dim("people ")} ${" ".repeat(7)} ${c.magenta(sparkline(recent.map((m) => m.authors)))}  ${c.dim(`peak ${Math.max(...recent.map((m) => m.authors))} active`)}`);
  }
  if (a.activity.years.length > 2) L.push(c.dim(`    by year: ${a.activity.years.slice(-10).map((y) => `${y.year} ${n(y.commits)}`).join(" · ")}`));
  if (a.activity.drop) L.push(`    ${c.yellow("▲")} ${a.activity.drop.month}: activity halved (${a.activity.drop.before}/month → ${a.activity.drop.after}/month). Did someone leave?`);
  const r = a.releases;
  if (r.count) L.push(c.dim(`    releases: ${r.lastYear} in the last 12 months · last ${r.last!.name} ${ago(r.last!.time, a.now)}${r.medianGapDays !== undefined ? ` · typically every ${r.medianGapDays} days` : ""}`));

  // ── firefighting ──
  const ff = a.firefighting;
  h("How often is the team firefighting", `reverts, hotfixes, rollbacks · ${win}`);
  if (ff.count) {
    L.push(`    ${ff.count} in ${a.window.months} months (${ff.perMonth}/month, ${ff.reverts} revert${ff.reverts === 1 ? "" : "s"})${ff.verdict === "frequent" ? c.red(": the team doesn't trust its deploys") : ""}`);
    for (const x of ff.recent.slice(0, 5)) L.push(`    ${c.dim(date(x.time))}  ${cut(x.subject, 76)}`);
  } else L.push(c.dim("    none: either stable, or nobody writes descriptive commit messages"));

  // ── coupling ──
  if (a.coupling.length) {
    h("What changes together", "change coupling, last 24 months");
    for (const x of a.coupling.slice(0, 6)) {
      const tag = x.cross && !x.expected ? c.yellow(" ◇ across areas") : x.expected ? c.dim(" (expected)") : "";
      L.push(`    ${pct(x.degree).padStart(4)} ${c.dim(`${String(x.shared).padStart(3)}×`)}  ${trunc(x.a, 40)} ${c.dim("↔")} ${trunc(x.b, 40)}${tag}`);
    }
    L.push(c.dim("    files that keep changing together without a visible reason are hidden dependencies"));
  }

  // ── footer ──
  L.push("");
  const q = a.quality;
  const facts: string[] = [];
  if (a.totals.lines) facts.push(`${pct(a.age.staleShare)} of code untouched for 1+ years`);
  facts.push(`${pct(q.testTouch)} of code changes touch tests`);
  if (a.totals.lines) facts.push(`tests are ${pct(q.testLines)} of lines`);
  facts.push(`${pct(q.conventional)} conventional commits`);
  L.push(`  ${c.dim(facts.join(" · "))}`);
  if (meta.noSnapshot) L.push(`  ${c.dim("line counts unavailable (partial clone): sizes and code age are skipped")}`);
  L.push(`  ${c.dim(`${meta.ms !== undefined ? `${(meta.ms / 1000).toFixed(1)}s · ` : ""}firstlook --html for the interactive report`)}`);
  L.push("");
  return L.join("\n");
}

export function toJson(a: Analysis, meta: Meta): string {
  const { files, ...rest } = a;
  return JSON.stringify({ repo: meta.name, scope: meta.scope ?? [], shallow: !!meta.shallow, ...rest, files: files.filter((f) => f.commits > 0 || f.lines > 0) }, null, 2);
}
