import type { Commit } from "./git.ts";

export interface FileStat {
  path: string;
  commits: number;
  authors: number;
  fixes: number;
  /** unix seconds */
  last: number;
}

export interface Person {
  name: string;
  commits: number;
  share: number;
  recent: number;
  recentShare: number;
  last: number;
}

export type Trend = "accelerating" | "steady" | "slowing" | "dormant" | "new";

export interface Analysis {
  totals: { commits: number; merges: number; bots: number; contributors: number; first: number; last: number; fixCommits: number };
  window: { from: number; to: number; months: number; anchored: boolean };
  churn: FileStat[];
  bugs: FileStat[];
  /** in both top lists: keeps breaking, keeps getting patched */
  risky: FileStat[];
  people: {
    all: Person[];
    recent: Person[];
    busFactor: number;
    /** same, counting only the last 6 months */
    recentBusFactor: number;
    topGone: boolean;
    everActive: number;
    activeRecent: number;
    squash: boolean;
  };
  activity: {
    months: { month: string; commits: number }[];
    years: { year: string; commits: number }[];
    last6: number;
    prev6: number;
    trend: Trend;
    drop?: { month: string; before: number; after: number };
  };
  firefighting: { count: number; perMonth: number; recent: { time: number; subject: string }[]; verdict: "none" | "normal" | "frequent" };
}

export interface AnalyzeOptions {
  /** unix seconds; defaults to now */
  now?: number;
  /** churn / bug / firefighting window (default 12) */
  months?: number;
  top?: number;
  /** keep lockfiles, changelogs, generated code */
  allFiles?: boolean;
  /** files present at HEAD; when given, hotspot lists only show these */
  existing?: Set<string>;
}

const NOISE = [
  // lockfiles
  /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|Gemfile\.lock|poetry\.lock|uv\.lock|pdm\.lock|Pipfile\.lock|composer\.lock|go\.sum|go\.work\.sum|flake\.lock|pubspec\.lock|Podfile\.lock|mix\.lock|packages\.lock\.json|gradle\.lockfile|deno\.lock|[\w.-]+\.lock)$/i,
  // changelogs, release bookkeeping
  /(?:^|\/)(?:CHANGELOG|CHANGES|HISTORY|NEWS|RELEASES?|RELEASE[-_]NOTES|CONTRIBUTORS|AUTHORS)(?:\.\w+)?$/i,
  /(?:^|\/)(?:CHANGES|changelog\.d|changes|newsfragments|\.changeset|\.changes)\//,
  /(?:^|\/)(?:\.changeset\/[^/]+\.md|VERSION|version\.(?:txt|ts|js|py|go|rb)|_version\.py|package\.json|\.release-please-manifest\.json)$/i,
  // generated, vendored, build output
  /(?:^|\/)(?:dist|build|out|vendor|node_modules|third_party|coverage|__snapshots__|\.yarn|generated|gen)\//i,
  /\.(?:min\.js|min\.css|map|snap|pb\.go|pb\.ts|g\.dart|freezed\.dart|designer\.cs|generated\.\w+|lock)$|_pb2(?:_grpc)?\.pyi?$/i,
  // docs indexes / translations that are bulk-edited
  /(?:^|\/)(?:locales?|i18n|translations)\/.+\.(?:json|po|ya?ml|xliff)$/i,
];

export function isNoise(file: string): boolean {
  return NOISE.some((re) => re.test(file));
}

const BOT = /\[bot\]|^(?:dependabot|renovate|github-actions|greenkeeper|snyk-bot|semantic-release-bot|allcontributors|mergify|imgbot|pre-commit-ci|copilot|codecov)\b|noreply@github\.com$/i;
export const isBot = (c: { author: string; email: string }) => BOT.test(c.author) || BOT.test(c.email.replace(/^\d+\+/, ""));

const FIX = /\b(?:fix(?:e[sd]|ing)?|bug(?:s|fix(?:es)?)?|broken|crash(?:es|ed|ing)?|regression|hotfix(?:es)?|fault|defect)\b/i;
const NOT_FIX = /\b(?:typo|lint|format(?:ting)?|whitespace|prefix|suffix)\b|^(?:chore|docs|style|ci|build|test)(?:\(.+?\))?!?:/i;
export const isFix = (subject: string) => FIX.test(subject) && !NOT_FIX.test(subject);

const FIRE = /^revert\b|\b(?:reverts?|reverted|reverting|hot-?fix(?:es)?|roll(?:ed)?[ -]?back|rollbacks?|emergency|urgent)\b/i;
export const isFirefight = (subject: string) => FIRE.test(subject);

function monthsBefore(t: number, months: number): number {
  const d = new Date(t * 1000);
  d.setUTCMonth(d.getUTCMonth() - months);
  return Math.floor(d.getTime() / 1000);
}

export const monthKey = (t: number) => new Date(t * 1000).toISOString().slice(0, 7);

/** Groups name/email aliases of the same person (respects .mailmap via %aN). */
class Identities {
  private byEmail = new Map<string, number>();
  private byName = new Map<string, number>();
  names: string[] = [];
  id(name: string, email: string): number {
    const n = name.trim().toLowerCase();
    const e = email.replace(/^\d+\+/, "").trim();
    let id = this.byEmail.get(e) ?? (n.includes(" ") || n.length > 3 ? this.byName.get(n) : undefined);
    if (id === undefined) {
      id = this.names.length;
      this.names.push(name);
    }
    this.byEmail.set(e, id);
    if (n) this.byName.set(n, id);
    return id;
  }
}

export function analyze(all: Commit[], opts: AnalyzeOptions = {}): Analysis {
  const top = opts.top ?? 10;
  const winMonths = opts.months ?? 12;
  const commits = all.filter((c) => c.parents < 2);
  const merges = all.length - commits.length;
  const humans = commits.filter((c) => !isBot(c));
  const first = Math.min(...all.map((c) => c.time));
  const last = Math.max(...all.map((c) => c.time));
  const now = opts.now ?? Math.floor(Date.now() / 1000);

  // a repo that went quiet still gets a useful report: look at its last active year
  const anchored = last < monthsBefore(now, 6);
  const to = anchored ? last : now;
  const from = monthsBefore(to, winMonths);
  const recentFrom = monthsBefore(to, 6);

  // ── hotspots ───────────────────────────────────────────────────────────
  const stats = new Map<string, { commits: number; authors: Set<number>; fixes: number; last: number }>();
  const ids = new Identities();
  const idOf = new Map<Commit, number>();
  for (const c of [...humans].reverse()) idOf.set(c, ids.id(c.author, c.email));
  // bots (dependabot bumping workflow pins, release bots) would top every list
  for (const c of humans) {
    if (c.time < from || c.time > to) continue;
    const fix = isFix(c.subject);
    for (const f of new Set(c.files)) {
      if (!opts.allFiles && isNoise(f)) continue;
      let s = stats.get(f);
      if (!s) stats.set(f, (s = { commits: 0, authors: new Set(), fixes: 0, last: 0 }));
      s.commits++;
      const id = idOf.get(c);
      if (id !== undefined) s.authors.add(id);
      if (fix) s.fixes++;
      s.last = Math.max(s.last, c.time);
    }
  }
  const files: FileStat[] = [...stats.entries()]
    .filter(([p]) => !opts.existing || opts.existing.size === 0 || opts.existing.has(p))
    .map(([p, s]) => ({ path: p, commits: s.commits, authors: s.authors.size, fixes: s.fixes, last: s.last }));
  const churn = [...files].sort((a, b) => b.commits - a.commits || b.fixes - a.fixes || a.path.localeCompare(b.path)).slice(0, top);
  const bugs = files.filter((f) => f.fixes > 0).sort((a, b) => b.fixes - a.fixes || b.commits - a.commits || a.path.localeCompare(b.path)).slice(0, top);
  const wide = (list: FileStat[], key: "commits" | "fixes") => new Set([...list].sort((a, b) => b[key] - a[key]).slice(0, Math.max(top * 2, 20)).map((f) => f.path));
  const churnWide = wide(files, "commits");
  const bugWide = wide(files.filter((f) => f.fixes > 1), "fixes");
  const risky = files
    .filter((f) => churnWide.has(f.path) && bugWide.has(f.path))
    .sort((a, b) => b.fixes - a.fixes || b.commits - a.commits)
    .slice(0, 5);

  // ── people ─────────────────────────────────────────────────────────────
  const tally = new Map<number, { commits: number; recent: number; last: number }>();
  for (const c of humans) {
    const id = idOf.get(c)!;
    const t = tally.get(id) ?? { commits: 0, recent: 0, last: 0 };
    t.commits++;
    if (c.time >= recentFrom && c.time <= to) t.recent++;
    t.last = Math.max(t.last, c.time);
    tally.set(id, t);
  }
  const recentTotal = [...tally.values()].reduce((s, t) => s + t.recent, 0);
  const people: Person[] = [...tally.entries()]
    .map(([id, t]) => ({
      name: ids.names[id],
      commits: t.commits,
      share: humans.length ? t.commits / humans.length : 0,
      recent: t.recent,
      recentShare: recentTotal ? t.recent / recentTotal : 0,
      last: t.last,
    }))
    .sort((a, b) => b.commits - a.commits || a.name.localeCompare(b.name));
  let acc = 0;
  let busFactor = 0;
  for (const p of people) {
    if (acc >= 0.5) break;
    acc += p.share;
    busFactor++;
  }
  const recentPeople = people.filter((p) => p.recent > 0).sort((a, b) => b.recent - a.recent);
  let recentAcc = 0;
  let recentBusFactor = 0;
  for (const p of recentPeople) {
    if (recentAcc >= 0.5) break;
    recentAcc += p.recentShare;
    recentBusFactor++;
  }
  const squashed = commits.filter((c) => /\(#\d+\)$/.test(c.subject)).length;
  const squash = commits.length >= 20 && squashed / commits.length > 0.5 && merges / Math.max(1, all.length) < 0.05;

  // ── activity ───────────────────────────────────────────────────────────
  const perMonth = new Map<string, number>();
  for (const c of commits) perMonth.set(monthKey(c.time), (perMonth.get(monthKey(c.time)) ?? 0) + 1);
  const months: { month: string; commits: number }[] = [];
  const cursor = new Date(first * 1000);
  cursor.setUTCDate(1);
  const end = monthKey(Math.max(last, now));
  for (let i = 0; i < 2400; i++) {
    const k = cursor.toISOString().slice(0, 7);
    months.push({ month: k, commits: perMonth.get(k) ?? 0 });
    if (k >= end) break;
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  const years = new Map<string, number>();
  for (const m of months) years.set(m.month.slice(0, 4), (years.get(m.month.slice(0, 4)) ?? 0) + m.commits);
  const nowMonth = monthKey(now);
  const done = months.filter((m) => m.month < nowMonth); // the current month is incomplete
  const sum = (a: { commits: number }[]) => a.reduce((s, m) => s + m.commits, 0);
  const last6 = sum(done.slice(-6));
  const prev6 = sum(done.slice(-12, -6));
  let trend: Trend;
  if (last < monthsBefore(now, 6)) trend = "dormant";
  else if (first > monthsBefore(now, 12)) trend = "new";
  else if (last6 > prev6 * 1.3 && last6 - prev6 >= 5) trend = "accelerating";
  else if (last6 < prev6 * 0.7 && prev6 - last6 >= 5) trend = "slowing";
  else trend = "steady";
  // biggest sustained drop in the last 24 months: a 3-month average halving from one month to the next
  let drop: Analysis["activity"]["drop"];
  const recent24 = done.slice(-27);
  for (let i = 3; i + 3 <= recent24.length; i++) {
    const before = sum(recent24.slice(i - 3, i)) / 3;
    const after = sum(recent24.slice(i, i + 3)) / 3;
    if (before >= 8 && after <= before * 0.5 && (!drop || before - after > drop.before - drop.after)) {
      drop = { month: recent24[i].month, before: Math.round(before), after: Math.round(after) };
    }
  }

  // ── firefighting ───────────────────────────────────────────────────────
  const fires = commits.filter((c) => c.time >= from && c.time <= to && isFirefight(c.subject)).sort((a, b) => b.time - a.time);
  const fireRate = fires.length / winMonths;
  const verdict = fires.length === 0 ? "none" : fireRate >= 2 ? "frequent" : "normal";

  return {
    totals: {
      commits: commits.length,
      merges,
      bots: commits.length - humans.length,
      contributors: people.length,
      first,
      last,
      fixCommits: commits.filter((c) => isFix(c.subject)).length,
    },
    window: { from, to, months: winMonths, anchored },
    churn,
    bugs,
    risky,
    people: {
      all: people,
      recent: recentPeople,
      busFactor,
      recentBusFactor,
      topGone: people.length > 1 && people[0].recent === 0 && recentTotal > 0,
      everActive: people.length,
      activeRecent: recentPeople.length,
      squash,
    },
    activity: { months, years: [...years.entries()].map(([year, n]) => ({ year, commits: n })), last6, prev6, trend, drop },
    firefighting: { count: fires.length, perMonth: Math.round(fireRate * 10) / 10, recent: fires.slice(0, 5).map((c) => ({ time: c.time, subject: c.subject })), verdict },
  };
}

