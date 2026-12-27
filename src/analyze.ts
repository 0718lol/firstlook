/**
 * All metrics, computed in a few passes over the history.
 *
 * Methods and sources:
 * - hotspots: change frequency in a recent window (Tornhill, "Your Code as a Crime Scene"),
 *   with size (lines) as the complexity proxy
 * - change coupling: co-change support / degree as in code-maat (min shared revs, ≥ 30 %)
 * - truck factor: degree-of-authorship (DOA) per file, greedy removal until > 50 % of
 *   files are orphaned (Avelino et al., "A novel approach for estimating truck factors", ICPC 2016)
 * - knowledge loss: share of code whose every DOA author has left
 */
import type { History } from "./git.ts";
import type { FileInfo, Tag } from "./git.ts";
import { isBot, isCode, isConventional, isDoc, isFirefight, isFix, isNoise, isRevert, isTest, isVague, language } from "./classify.ts";

export interface FileRow {
  path: string;
  lines: number;
  bytes: number;
  /** indentation complexity */
  complexity: number;
  /** hotspot score: normalised change frequency × normalised complexity, 0..1 */
  hot: number;
  /** Bugspots-style score: bug fixes weighted towards the recent past */
  bugScore: number;
  lang?: string;
  noise: boolean;
  test: boolean;
  /** human commits, all time */
  commits: number;
  /** human commits in the window */
  recent: number;
  /** fix commits in the window */
  fixes: number;
  /** distinct authors in the window */
  authors: number;
  /** distinct authors ever */
  allAuthors: number;
  created: number;
  last: number;
  /** person index with the highest degree of authorship */
  owner: number;
  /** owner's share of all commits on the file */
  ownerShare: number;
  /** people with DOA authorship (normalised ≥ 0.75, absolute ≥ 3.293) */
  knowers: number[];
  /** every knower has left */
  orphan: boolean;
  /** person with the most commits on the file in the window, -1 if none */
  lately: number;
}

export interface Person {
  name: string;
  commits: number;
  share: number;
  recent: number;
  recentShare: number;
  first: number;
  last: number;
  /** no commits in the last 12 months */
  departed: boolean;
  /** files they are a DOA author of */
  files: number;
  /** lines in those files */
  lines: number;
  /** commits per month, aligned with activity.months */
  monthly: number[];
}

export interface Coupling {
  a: string;
  b: string;
  shared: number;
  degree: number;
  /** different top-level areas */
  cross: boolean;
  /** test ↔ implementation or same base name: expected */
  expected: boolean;
}

export interface Area {
  path: string;
  files: number;
  lines: number;
  recent: number;
  fixes: number;
  owner: number;
  ownerShare: number;
  orphanShare: number;
  /** people whose authored lines cover half the area */
  busFactor: number;
  lastTouched: number;
}

export type Trend = "accelerating" | "steady" | "slowing" | "dormant" | "new";
export type Level = "risk" | "warn" | "ok" | "info";

export interface Insight {
  level: Level;
  topic: "hotspot" | "people" | "knowledge" | "activity" | "firefighting" | "coupling" | "tests" | "releases" | "signal" | "age";
  text: string;
  /** what the claim rests on */
  evidence?: string;
  /** another way to read it */
  caveat?: string;
  /** people who know the code involved */
  ask?: string[];
}

export interface Analysis {
  now: number;
  totals: {
    commits: number;
    merges: number;
    bots: number;
    contributors: number;
    first: number;
    last: number;
    fixCommits: number;
    files: number;
    lines: number;
  };
  window: { from: number; to: number; months: number; anchored: boolean };
  files: FileRow[];
  churn: FileRow[];
  bugs: FileRow[];
  risky: FileRow[];
  people: Person[];
  truckFactor: {
    value: number;
    people: number[];
    orphanedAfter: number;
    considered: number;
    /** the same, counting only people who are still active */
    current: { value: number; people: number[]; orphanedAfter: number; orphanedNow: number };
  };
  knowledge: { orphanShare: number; orphanFiles: number; departedLines: number };
  areas: Area[];
  coupling: Coupling[];
  /** wider set of coupled pairs (file indices into `files`) for the interactive map */
  couplingGraph: [number, number, number][];
  activity: {
    months: { month: string; commits: number; authors: number; tags: number }[];
    years: { year: string; commits: number }[];
    last6: number;
    prev6: number;
    activeLast6: number;
    activePrev6: number;
    trend: Trend;
    drop?: { month: string; before: number; after: number };
  };
  releases: { count: number; lastYear: number; last?: Tag; medianGapDays?: number; recent: Tag[] };
  firefighting: { count: number; reverts: number; perMonth: number; recent: { time: number; subject: string }[]; verdict: "none" | "normal" | "frequent" };
  age: { buckets: { label: string; lines: number; files: number }[]; staleShare: number };
  languages: { name: string; lines: number; share: number }[];
  quality: { conventional: number; vague: number; medianFiles: number; large: number; testTouch: number; testLines: number; squash: boolean };
  insights: Insight[];
}

export interface AnalyzeOptions {
  now?: number;
  months?: number;
  top?: number;
  allFiles?: boolean;
  head: string[];
  snapshot?: Map<string, FileInfo>;
  tags?: Tag[];
  /** limit to these root-relative path prefixes */
  scope?: string[];
}

const MONTH = 30.44 * 86400;

function monthsBefore(t: number, months: number): number {
  const d = new Date(t * 1000);
  d.setUTCMonth(d.getUTCMonth() - months);
  return Math.floor(d.getTime() / 1000);
}

export const monthKey = (t: number) => new Date(t * 1000).toISOString().slice(0, 7);

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Groups name/email aliases of one person (on top of .mailmap, which %aN already applies). */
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

/** Two-level area key: `src/core` when one top-level folder holds most of the code, else `src`. */
function areaOf(p: string, deep: Set<string>): string {
  const parts = p.split("/");
  if (parts.length === 1) return "(root)";
  if (deep.has(parts[0]) && parts.length > 2) return `${parts[0]}/${parts[1]}`;
  return parts[0];
}

const topDir = (p: string) => (p.includes("/") ? p.slice(0, p.indexOf("/")) : "(root)");
const stem = (p: string) =>
  p
    .split("/")
    .pop()!
    .replace(/\.[^.]+$/, "")
    .replace(/[._-](?:test|spec|tests)$|^test_|_test$/i, "")
    .toLowerCase();

export function analyze(h: History, opts: AnalyzeOptions): Analysis {
  const top = opts.top ?? 10;
  const winMonths = opts.months ?? 12;
  const snap = opts.snapshot ?? new Map<string, FileInfo>();
  const inScope = (p: string) => !opts.scope?.length || opts.scope.some((s) => p === s || p.startsWith(s.replace(/\/$/, "") + "/"));
  const commits = h.commits;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  let first = commits.length ? Infinity : now;
  let last = commits.length ? 0 : now;
  for (const c of commits) {
    if (c.time < first) first = c.time;
    if (c.time > last) last = c.time;
  }

  const anchored = last < monthsBefore(now, 6);
  const to = anchored ? last : now;
  const from = monthsBefore(to, winMonths);
  const recentFrom = monthsBefore(to, 6);
  const departedBefore = monthsBefore(to, 12);
  const couplingFrom = monthsBefore(to, 24);

  // ── identities ───────────────────────────────────────────────────────────
  const ids = new Identities();
  const who = new Int32Array(commits.length).fill(-1);
  // everyone credited for a commit: the author plus Co-authored-by trailers (bots dropped)
  const credit: number[][] = new Array(commits.length);
  for (let i = commits.length - 1; i >= 0; i--) {
    const c = commits[i];
    const list: number[] = [];
    if (!isBot(c.author, c.email)) list.push(ids.id(c.author, c.email));
    for (const co of c.coAuthors) {
      if (isBot(co.name, co.email)) continue;
      const id = ids.id(co.name, co.email);
      if (!list.includes(id)) list.push(id);
    }
    credit[i] = list;
    who[i] = list.length ? list[0] : -1;
  }
  const span = Math.max(1, last - first);
  const nPeople = ids.names.length;

  // ── per-file accumulation ────────────────────────────────────────────────
  const head = opts.head.filter(inScope);
  const headSet = new Set(head);
  const idOfPath = new Map<string, number>();
  h.paths.forEach((p, i) => {
    if (headSet.has(p) && !idOfPath.has(p)) idOfPath.set(p, i);
  });
  interface Acc {
    commits: number;
    recent: number;
    fixes: number;
    authors: Set<number>;
    by: Map<number, number>;
    created: number;
    creator: number;
    firstSeen: number;
    last: number;
    bugScore: number;
    recentBy: Map<number, number>;
  }
  const acc = new Map<number, Acc>();
  const getAcc = (id: number) => {
    let a = acc.get(id);
    if (!a) acc.set(id, (a = { commits: 0, recent: 0, fixes: 0, authors: new Set(), by: new Map(), created: 0, creator: -1, firstSeen: 0, last: 0, bugScore: 0, recentBy: new Map() }));
    return a;
  };
  const tracked = new Set(idOfPath.values());

  const coRevs = new Map<number, number>();
  const coPairs = new Map<number, number>();
  const P = h.paths.length + 1;
  let fixCommits = 0;
  let bots = 0;
  const sizes: number[] = [];
  let conventional = 0;
  let vague = 0;
  let large = 0;
  let codeCommits = 0;
  let codeWithTests = 0;

  for (let i = 0; i < commits.length; i++) {
    const c = commits[i];
    const person = who[i];
    if (person < 0) bots++;
    const fix = isFix(c.subject);
    if (fix) fixCommits++;
    if (isConventional(c.subject)) conventional++;
    if (isVague(c.subject)) vague++;
    sizes.push(c.files.length);
    if (c.files.length > 50) large++;
    const inWindow = c.time >= from && c.time <= to;
    const files = c.files.filter((f) => tracked.has(f));
    // newest first: the last "added" we see is the oldest, i.e. the creation
    for (const f of c.added) if (tracked.has(f)) {
      const a = getAcc(f);
      a.created = c.time;
      a.creator = person;
    }
    if (person >= 0) {
      // Bugspots (Google): recent fixes weigh far more than old ones
      const decay = fix ? 1 / (1 + Math.exp(-12 * ((c.time - first) / span) + 12)) : 0;
      for (const f of new Set(files)) {
        const a = getAcc(f);
        a.commits++;
        for (const p of credit[i]) a.by.set(p, (a.by.get(p) ?? 0) + 1);
        a.last = Math.max(a.last, c.time);
        a.firstSeen = c.time;
        a.bugScore += decay;
        if (inWindow) {
          a.recent++;
          for (const p of credit[i]) {
            a.authors.add(p);
            a.recentBy.set(p, (a.recentBy.get(p) ?? 0) + 1);
          }
          if (fix) a.fixes++;
        }
      }
      if (inWindow) {
        const paths = files.map((f) => h.paths[f]);
        const code = paths.some((p) => isCode(p) && !isTest(p));
        if (code) {
          codeCommits++;
          if (paths.some(isTest)) codeWithTests++;
        }
      }
      // change coupling on human commits of reasonable size
      if (c.time >= couplingFrom && c.time <= to) {
        const cf = [...new Set(files)].filter((f) => !isNoise(h.paths[f]) && !isDoc(h.paths[f])).sort((x, y) => x - y);
        if (cf.length >= 2 && cf.length <= 30) {
          for (const f of cf) coRevs.set(f, (coRevs.get(f) ?? 0) + 1);
          for (let x = 0; x < cf.length; x++) for (let y = x + 1; y < cf.length; y++) {
            const k = cf[x] * P + cf[y];
            coPairs.set(k, (coPairs.get(k) ?? 0) + 1);
          }
        } else if (cf.length === 1) coRevs.set(cf[0], (coRevs.get(cf[0]) ?? 0) + 1);
      }
    } else {
      for (const f of new Set(files)) {
        const a = getAcc(f);
        a.last = Math.max(a.last, c.time);
        a.firstSeen = c.time;
      }
    }
  }

  // ── people ───────────────────────────────────────────────────────────────
  const humans = commits.length - bots;
  const tally = Array.from({ length: nPeople }, () => ({ commits: 0, recent: 0, first: Infinity, last: 0 }));
  let creditedTotal = 0;
  for (let i = 0; i < commits.length; i++) {
    const time = commits[i].time;
    for (const p of credit[i]) {
      const t = tally[p];
      t.commits++;
      creditedTotal++;
      if (time >= recentFrom && time <= to) t.recent++;
      t.first = Math.min(t.first, time);
      t.last = Math.max(t.last, time);
    }
  }
  const recentTotal = tally.reduce((s, t) => s + t.recent, 0);

  // ── files: DOA authorship ────────────────────────────────────────────────
  const files: FileRow[] = [];
  const authoredFiles = new Array<number>(nPeople).fill(0);
  const authoredLines = new Array<number>(nPeople).fill(0);
  for (const p of head) {
    const id = idOfPath.get(p);
    const a = id !== undefined ? acc.get(id) : undefined;
    const info = snap.get(p);
    const noise = isNoise(p);
    const knowers: number[] = [];
    let owner = -1;
    let ownerShare = 0;
    if (a && a.commits) {
      const doa = new Map<number, number>();
      for (const [person, dl] of a.by) {
        const fa = a.creator === person ? 1 : 0;
        const ac = a.commits - dl;
        doa.set(person, 3.293 + 1.098 * fa + 0.164 * dl - 0.321 * Math.log(1 + ac));
      }
      if (a.creator >= 0 && !doa.has(a.creator)) doa.set(a.creator, 3.293 + 1.098 - 0.321 * Math.log(1 + a.commits));
      const max = Math.max(...doa.values());
      for (const [person, v] of doa) if (v / max >= 0.75 && v >= 3.293) knowers.push(person);
      knowers.sort((x, y) => doa.get(y)! - doa.get(x)!);
      owner = knowers[0] ?? [...doa.entries()].sort((x, y) => y[1] - x[1])[0][0];
      ownerShare = (a.by.get(owner) ?? 0) / a.commits;
      if (!noise) for (const k of knowers) {
        authoredFiles[k]++;
        authoredLines[k] += info?.lines ?? 0;
      }
    }
    files.push({
      path: p,
      lines: info?.lines ?? 0,
      bytes: info?.bytes ?? 0,
      complexity: info?.complexity ?? 0,
      hot: 0,
      bugScore: a ? Math.round(a.bugScore * 1000) / 1000 : 0,
      lang: language(p),
      noise,
      test: isTest(p),
      commits: a?.commits ?? 0,
      recent: a?.recent ?? 0,
      fixes: a?.fixes ?? 0,
      authors: a?.authors.size ?? 0,
      allAuthors: a?.by.size ?? 0,
      created: a ? a.created || a.firstSeen : 0,
      last: a?.last ?? 0,
      owner,
      ownerShare,
      knowers,
      // abandoned knowledge: every expert left and nobody still around has ever worked on it
      orphan: knowers.length > 0 && !!a && [...a.by.keys()].every((k) => tally[k].last < departedBefore),
      lately: a && a.recentBy.size ? [...a.recentBy.entries()].reduce((b, e) => (e[1] > b[1] ? e : b))[0] : -1,
    });
  }
  // docs churn (README edits) is not where the risk is; fall back to everything for docs-only repos
  let relevant = files.filter((f) => opts.allFiles || (!f.noise && !isDoc(f.path)));
  if (!relevant.some((f) => f.recent > 0)) relevant = files.filter((f) => opts.allFiles || !f.noise);

  // ── hotspots ─────────────────────────────────────────────────────────────
  // Tornhill: change frequency × complexity, both normalised; frequency alone when sizes are unknown
  const active = relevant.filter((f) => f.recent > 0);
  // loops, not Math.max(...arr): spreading 100k+ files overflows the call stack
  const maxRecent = active.reduce((m, f) => Math.max(m, f.recent), 1);
  const maxCx = active.reduce((m, f) => Math.max(m, Math.log1p(f.complexity)), 1);
  const haveCx = active.some((f) => f.complexity > 0);
  for (const f of active) f.hot = Math.round((f.recent / maxRecent) * (haveCx ? Math.log1p(f.complexity) / maxCx : 1) * 1000) / 1000;
  const byHot = (x: FileRow, y: FileRow) => y.hot - x.hot || y.recent - x.recent || y.fixes - x.fixes || x.path.localeCompare(y.path);
  const byBug = (x: FileRow, y: FileRow) => y.bugScore - x.bugScore || y.fixes - x.fixes || byHot(x, y);
  const churn = [...active].sort(byHot).slice(0, top);
  const buggy = relevant.filter((f) => f.bugScore >= 0.05 && f.fixes > 0);
  const bugs = [...buggy].sort(byBug).slice(0, top);
  const wideN = Math.max(top * 2, 20);
  const churnWide = new Set([...active].sort(byHot).slice(0, wideN).map((f) => f.path));
  const bugWide = new Set(buggy.filter((f) => f.fixes > 1).sort(byBug).slice(0, wideN).map((f) => f.path));
  const risky = active.filter((f) => churnWide.has(f.path) && bugWide.has(f.path)).sort(byBug).slice(0, 5);

  // ── people rows ──────────────────────────────────────────────────────────
  const months: { month: string; commits: number; authors: number; tags: number }[] = [];
  const monthIdx = new Map<string, number>();
  {
    const cursor = new Date(first * 1000);
    cursor.setUTCDate(1);
    cursor.setUTCHours(0, 0, 0, 0);
    const end = monthKey(Math.max(last, now));
    for (let i = 0; i < 2400; i++) {
      const k = cursor.toISOString().slice(0, 7);
      monthIdx.set(k, months.length);
      months.push({ month: k, commits: 0, authors: 0, tags: 0 });
      if (k >= end) break;
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  }
  const monthlyBy = Array.from({ length: nPeople }, () => new Map<number, number>());
  const authorsByMonth = months.map(() => new Set<number>());
  for (let i = 0; i < commits.length; i++) {
    const m = monthIdx.get(monthKey(commits[i].time));
    if (m === undefined) continue;
    months[m].commits++;
    for (const p of credit[i]) {
      authorsByMonth[m].add(p);
      monthlyBy[p].set(m, (monthlyBy[p].get(m) ?? 0) + 1);
    }
  }
  months.forEach((m, i) => (m.authors = authorsByMonth[i].size));
  for (const t of opts.tags ?? []) {
    const m = monthIdx.get(monthKey(t.time));
    if (m !== undefined) months[m].tags++;
  }
  const people: Person[] = tally
    .map((t, i) => ({
      name: ids.names[i],
      commits: t.commits,
      share: creditedTotal ? t.commits / creditedTotal : 0,
      recent: t.recent,
      recentShare: recentTotal ? t.recent / recentTotal : 0,
      first: t.first === Infinity ? 0 : t.first,
      last: t.last,
      departed: t.last < departedBefore,
      files: authoredFiles[i],
      lines: authoredLines[i],
      monthly: [] as number[],
      _i: i,
    }))
    .sort((x, y) => y.commits - x.commits || x.name.localeCompare(y.name)) as (Person & { _i: number })[];
  // re-index people so that index 0 is the top contributor
  const remap = new Int32Array(nPeople);
  people.forEach((p, i) => (remap[(p as Person & { _i: number })._i] = i));
  people.forEach((p, i) => {
    if (i < 60) {
      const mm = monthlyBy[(p as Person & { _i: number })._i];
      p.monthly = months.map((_, k) => mm.get(k) ?? 0);
    }
    delete (p as Partial<Person & { _i: number }>)._i;
  });
  for (const f of files) {
    if (f.owner >= 0) f.owner = remap[f.owner];
    if (f.lately >= 0) f.lately = remap[f.lately];
    f.knowers = f.knowers.map((k) => remap[k]);
  }

  // ── truck factor (Avelino et al.) ────────────────────────────────────────
  const tfFiles = files.filter((f) => !f.noise && f.knowers.length);
  const truck = (start: Set<number>) => {
    const alive = new Set(start);
    const removed: number[] = [];
    let orphanedAfter = 0;
    let orphanedNow = -1;
    if (!tfFiles.length) return { value: 0, people: removed, orphanedAfter, orphanedNow: 0 };
    for (;;) {
      const counts = new Map<number, number>();
      let orphaned = 0;
      for (const f of tfFiles) {
        let any = false;
        for (const k of f.knowers) if (alive.has(k)) {
          any = true;
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        if (!any) orphaned++;
      }
      orphanedAfter = orphaned / tfFiles.length;
      if (orphanedNow < 0) orphanedNow = orphanedAfter;
      if (orphanedAfter > 0.5 || !counts.size) break;
      const [next] = [...counts.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];
      alive.delete(next);
      removed.push(next);
    }
    return { value: removed.length, people: removed, orphanedAfter, orphanedNow };
  };
  const historic = truck(new Set(people.map((_, i) => i)));
  const removed = historic.people;
  const orphanedAfter = historic.orphanedAfter;
  const current = truck(new Set(people.map((p, i) => (p.departed ? -1 : i)).filter((i) => i >= 0)));

  // ── knowledge loss ───────────────────────────────────────────────────────
  const codeFiles = files.filter((f) => !f.noise && f.lines > 0);
  const totalLines = codeFiles.reduce((s, f) => s + f.lines, 0);
  const orphanLines = codeFiles.filter((f) => f.orphan).reduce((s, f) => s + f.lines, 0);
  const departedLines = codeFiles.filter((f) => f.owner >= 0 && people[f.owner]?.departed).reduce((s, f) => s + f.lines, 0);

  // ── areas ────────────────────────────────────────────────────────────────
  const linesByTop = new Map<string, number>();
  for (const f of codeFiles) linesByTop.set(topDir(f.path), (linesByTop.get(topDir(f.path)) ?? 0) + f.lines);
  const deep = new Set([...linesByTop.entries()].filter(([d, l]) => d !== "(root)" && totalLines && l / totalLines > 0.4).map(([d]) => d));
  const areaMap = new Map<string, FileRow[]>();
  for (const f of files.filter((x) => !x.noise)) {
    const k = areaOf(f.path, deep);
    if (!areaMap.has(k)) areaMap.set(k, []);
    areaMap.get(k)!.push(f);
  }
  const areas: Area[] = [...areaMap.entries()]
    .map(([p, fs]) => {
      const lines = fs.reduce((s, f) => s + f.lines, 0);
      const weight = (f: FileRow) => f.lines || 1;
      const totalW = fs.reduce((s, f) => s + weight(f), 0);
      const byOwner = new Map<number, number>();
      for (const f of fs) if (f.owner >= 0) byOwner.set(f.owner, (byOwner.get(f.owner) ?? 0) + weight(f));
      const ranked = [...byOwner.entries()].sort((x, y) => y[1] - x[1]);
      let cum = 0;
      let bus = 0;
      for (const [, w] of ranked) {
        if (cum >= totalW / 2) break;
        cum += w;
        bus++;
      }
      return {
        path: p,
        files: fs.length,
        lines,
        recent: fs.reduce((s, f) => s + f.recent, 0),
        fixes: fs.reduce((s, f) => s + f.fixes, 0),
        owner: ranked[0]?.[0] ?? -1,
        ownerShare: ranked[0] ? ranked[0][1] / totalW : 0,
        orphanShare: fs.filter((f) => f.orphan).reduce((s, f) => s + weight(f), 0) / totalW,
        busFactor: bus,
        lastTouched: fs.reduce((m, f) => Math.max(m, f.last), 0),
      };
    })
    .sort((x, y) => y.lines - x.lines || y.files - x.files);

  // ── change coupling ──────────────────────────────────────────────────────
  const windowCommits = commits.filter((c) => c.time >= couplingFrom && c.time <= to).length;
  const minShared = windowCommits < 300 ? 3 : 5;
  const coupling: Coupling[] = [];
  const fileIndex = new Map(files.map((f, i) => [f.path, i]));
  const graph: [number, number, number, number][] = [];
  for (const [k, shared] of coPairs) {
    if (shared < 3) continue;
    const a = Math.floor(k / P);
    const b = k % P;
    const degree = shared / (((coRevs.get(a) ?? 0) + (coRevs.get(b) ?? 0)) / 2);
    if (degree < 0.3) continue;
    const ia = fileIndex.get(h.paths[a]);
    const ib = fileIndex.get(h.paths[b]);
    if (ia !== undefined && ib !== undefined) graph.push([ia, ib, Math.round(degree * 100) / 100, shared]);
    if (shared < minShared) continue;
    const pa = h.paths[a];
    const pb = h.paths[b];
    const cross = areaOf(pa, deep) !== areaOf(pb, deep);
    // tests changing with code (or with their helpers) and CI files changing together are expected
    const ci = (p: string) => /^\.(?:github|gitlab|circleci|buildkite)\//.test(p);
    // package manifests and version files are bumped together at release time
    const manifest = (p: string) => /(?:^|\/)(?:package\.json|Cargo\.toml|pyproject\.toml|setup\.py|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|[^/]+\.gemspec|[^/]+\.csproj|version\.(?:rb|py|ts|js|go)|VERSION|gem_version\.rb)$/.test(p);
    const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
    const expected = stem(pa) === stem(pb) || base(pa) === base(pb) || isTest(pa) || isTest(pb) || (ci(pa) && ci(pb)) || (manifest(pa) && manifest(pb));
    coupling.push({ a: pa, b: pb, shared, degree, cross, expected });
  }
  coupling.sort((x, y) => Number(y.cross && !y.expected) - Number(x.cross && !x.expected) || y.shared * y.degree - x.shared * x.degree);
  coupling.splice(15);
  graph.sort((x, y) => y[3] * y[2] - x[3] * x[2]);
  const couplingGraph = graph.slice(0, 800).map(([a, b, d]) => [a, b, d] as [number, number, number]);

  // ── activity ─────────────────────────────────────────────────────────────
  const years = new Map<string, number>();
  for (const m of months) years.set(m.month.slice(0, 4), (years.get(m.month.slice(0, 4)) ?? 0) + m.commits);
  const nowMonth = monthKey(now);
  const done = months.filter((m) => m.month < nowMonth);
  const sum = (a: { commits: number }[]) => a.reduce((s, m) => s + m.commits, 0);
  const last6 = sum(done.slice(-6));
  const prev6 = sum(done.slice(-12, -6));
  const activeIn = (fromT: number, toT: number) => {
    const s = new Set<number>();
    commits.forEach((c, i) => {
      if (c.time >= fromT && c.time < toT) for (const p of credit[i]) s.add(p);
    });
    return s.size;
  };
  const activeLast6 = activeIn(monthsBefore(now, 6), now + 1);
  const activePrev6 = activeIn(monthsBefore(now, 12), monthsBefore(now, 6));
  let trend: Trend;
  if (last < monthsBefore(now, 6)) trend = "dormant";
  else if (first > monthsBefore(now, 12)) trend = "new";
  else if (last6 > prev6 * 1.3 && last6 - prev6 >= 5) trend = "accelerating";
  else if (last6 < prev6 * 0.7 && prev6 - last6 >= 5) trend = "slowing";
  else trend = "steady";
  let drop: Analysis["activity"]["drop"];
  const recent27 = done.slice(-27);
  for (let i = 3; i + 3 <= recent27.length; i++) {
    const before = sum(recent27.slice(i - 3, i)) / 3;
    const after = sum(recent27.slice(i, i + 3)) / 3;
    if (before >= 8 && after <= before * 0.5 && (!drop || before - after > drop.before - drop.after)) drop = { month: recent27[i].month, before: Math.round(before), after: Math.round(after) };
  }

  // ── releases ─────────────────────────────────────────────────────────────
  const rel = (opts.tags ?? []).filter((t) => /^(?:v|release[-/]|[\w.-]+@)?\d+(?:\.\d+)+/.test(t.name) && !/-(?:alpha|beta|rc|canary|next|dev|pre)/i.test(t.name)).sort((a, b) => b.time - a.time);
  const gaps = rel.slice(0, 20).map((t, i, a) => (i + 1 < a.length ? (t.time - a[i + 1].time) / 86400 : NaN)).filter((x) => !Number.isNaN(x));
  const releases = {
    count: rel.length,
    lastYear: rel.filter((t) => t.time >= monthsBefore(now, 12)).length,
    last: rel[0],
    medianGapDays: gaps.length ? Math.round(median(gaps)) : undefined,
    recent: rel.slice(0, 5),
  };

  // ── firefighting ─────────────────────────────────────────────────────────
  const fires = commits.filter((c) => c.time >= from && c.time <= to && isFirefight(c.subject));
  const fireRate = fires.length / winMonths;
  const firefighting = {
    count: fires.length,
    reverts: fires.filter((c) => isRevert(c.subject)).length,
    perMonth: Math.round(fireRate * 10) / 10,
    recent: fires.slice(0, 6).map((c) => ({ time: c.time, subject: c.subject })),
    verdict: (fires.length === 0 ? "none" : fireRate >= 2 ? "frequent" : "normal") as "none" | "normal" | "frequent",
  };

  // ── code age (line-weighted) ─────────────────────────────────────────────
  const bounds: [string, number][] = [
    ["< 1 month", 1],
    ["1–6 months", 6],
    ["6–12 months", 12],
    ["1–2 years", 24],
    ["2–5 years", 60],
    ["> 5 years", Infinity],
  ];
  const buckets = bounds.map(([label]) => ({ label, lines: 0, files: 0 }));
  for (const f of codeFiles) {
    if (!f.last) continue;
    const ageMonths = (to - f.last) / MONTH;
    const i = bounds.findIndex(([, m]) => ageMonths < m);
    buckets[i].lines += f.lines;
    buckets[i].files++;
  }
  const staleLines = buckets.slice(3).reduce((s, b) => s + b.lines, 0);

  // ── languages ────────────────────────────────────────────────────────────
  const langs = new Map<string, number>();
  for (const f of codeFiles) if (f.lang && isCode(f.path)) langs.set(f.lang, (langs.get(f.lang) ?? 0) + f.lines);
  const langTotal = [...langs.values()].reduce((s, x) => s + x, 0);
  const languages = [...langs.entries()]
    .map(([name, lines]) => ({ name, lines, share: langTotal ? lines / langTotal : 0 }))
    .sort((a, b) => b.lines - a.lines)
    .slice(0, 12);

  // ── quality signals ──────────────────────────────────────────────────────
  const squashed = commits.filter((c) => /\(#\d+\)$/.test(c.subject)).length;
  const testLines = codeFiles.filter((f) => f.test).reduce((s, f) => s + f.lines, 0);
  const quality = {
    conventional: commits.length ? conventional / commits.length : 0,
    vague: commits.length ? vague / commits.length : 0,
    medianFiles: median(sizes),
    large: commits.length ? large / commits.length : 0,
    testTouch: codeCommits ? codeWithTests / codeCommits : 0,
    testLines: totalLines ? testLines / totalLines : 0,
    squash: commits.length >= 20 && squashed / commits.length > 0.5 && h.merges / Math.max(1, commits.length + h.merges) < 0.05,
  };

  const a: Analysis = {
    now,
    totals: { commits: commits.length, merges: h.merges, bots, contributors: nPeople, first, last, fixCommits, files: head.length, lines: totalLines },
    window: { from, to, months: winMonths, anchored },
    files,
    churn,
    bugs,
    risky,
    people,
    truckFactor: { value: removed.length, people: removed, orphanedAfter, considered: tfFiles.length, current },
    knowledge: { orphanShare: totalLines ? orphanLines / totalLines : 0, orphanFiles: codeFiles.filter((f) => f.orphan).length, departedLines },
    areas,
    coupling,
    couplingGraph,
    activity: { months, years: [...years.entries()].map(([year, n]) => ({ year, commits: n })), last6, prev6, activeLast6, activePrev6, trend, drop },
    releases,
    firefighting,
    age: { buckets, staleShare: totalLines ? staleLines / totalLines : 0 },
    languages,
    quality,
    insights: [],
  };
  a.insights = insights(a);
  return a;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const n = (x: number) => x.toLocaleString("en-US");

export function ago(t: number, now: number): string {
  const d = (now - t) / 86400;
  if (d < 1) return "today";
  if (d < 45) return `${Math.round(d)}d ago`;
  if (d < 365 * 1.5) return `${Math.round(d / 30.44)}mo ago`;
  return `${(d / 365.25).toFixed(1)}y ago`;
}

/** The "at a glance" verdicts, shared by every output format. */
export function insights(a: Analysis): Insight[] {
  const out: Insight[] = [];
  const P = (i: number) => a.people[i]?.name ?? "?";
  const W = a.window.months;
  /** who to ask about a file: its DOA authors who are still around, else whoever knows it */
  const ask = (f: FileRow) => {
    const active = f.knowers.filter((k) => !a.people[k]?.departed).map(P);
    if (active.length) return active.slice(0, 3);
    if (f.lately >= 0 && !a.people[f.lately]?.departed) return [`${P(f.lately)} (most active on it lately)`];
    return f.owner >= 0 ? [`${P(f.owner)} (left)`] : [];
  };
  if (a.risky.length) {
    const f = a.risky[0];
    out.push({
      level: "risk",
      topic: "hotspot",
      text: `Read first: ${f.path}. ${f.recent} commits and ${f.fixes} bug fixes in ${W} months${a.risky.length > 1 ? ` (+${a.risky.length - 1} more files that keep breaking)` : ""}`,
      evidence: `top ${Math.max(a.churn.length * 2, 20)} by change frequency × complexity and by recency-weighted bug fixes${f.lines ? `; ${n(f.lines)} lines` : ""}`,
      ask: ask(f),
    });
  } else if (a.churn.length && a.churn[0].recent >= 3) {
    const f = a.churn[0];
    out.push({ level: "info", topic: "hotspot", text: `Biggest hotspot: ${f.path} (${f.recent} commits in ${W} months${f.lines ? `, ${n(f.lines)} lines` : ""})`, evidence: "no file is in both the hotspot and bug-fix top lists", ask: ask(f) });
  }
  // knowledge island: a top hotspot only one person understands
  const island = a.churn.slice(0, 5).find((f) => f.knowers.length === 1 && f.authors <= 2 && f.recent >= 5);
  if (island) {
    const who = P(island.knowers[0]);
    const gone = a.people[island.knowers[0]]?.departed;
    out.push({
      level: gone ? "risk" : "warn",
      topic: "knowledge",
      text: `Knowledge island: ${island.path} is a top hotspot and only ${who} knows it${gone ? ", who has left" : ""}`,
      evidence: `${island.recent} commits by ${island.authors} author${island.authors === 1 ? "" : "s"} in ${W} months; ${who} is the only author by degree of authorship`,
      ask: [who],
    });
  }
  const tf = a.truckFactor;
  if (tf.considered >= 10 && a.people.length > 1) {
    const names = tf.people.slice(0, 3).map(P);
    const stillHere = tf.people.slice(0, 3).filter((i) => !a.people[i]?.departed).map(P);
    const evidence = `Avelino et al. degree-of-authorship over ${n(tf.considered)} files; removing them leaves ${pct(tf.orphanedAfter)} without an author`;
    const caveat = a.quality.squash ? "squash merges credit the merger, so knowledge may be more spread than it looks" : undefined;
    if (tf.value <= 1) out.push({ level: "risk", topic: "people", text: `Truck factor ${tf.value}: without ${names.join(", ")}, ${pct(tf.orphanedAfter)} of files would have nobody who knows them`, evidence, caveat, ask: stillHere });
    else if (tf.value === 2) out.push({ level: "warn", topic: "people", text: `Truck factor 2: ${names.join(" and ")} hold most of the knowledge${stillHere.length < names.length ? ` (${stillHere.length ? "one has" : "both have"} left)` : ""}`, evidence, caveat, ask: stillHere });
    else out.push({ level: "ok", topic: "people", text: `Truck factor ${tf.value}: knowledge is spread across ${names.join(", ")}${tf.value > 3 ? " and others" : ""}`, evidence, caveat });
    const cur = tf.current;
    if (a.activity.trend !== "dormant" && cur.value < tf.value) {
      out.push({
        level: cur.value === 0 ? "risk" : "warn",
        topic: "people",
        text: cur.value === 0 ? `The original authors are gone: ${pct(cur.orphanedNow)} of files were mainly written by people with no commit in 12 months; today's maintainers inherited them` : `Current truck factor ${cur.value}: ${pct(cur.orphanedNow)} of files already have no active author; losing ${cur.people.slice(0, 3).map(P).join(", ")} would leave ${pct(cur.orphanedAfter)} without one`,
        evidence: cur.value === 0 && a.people[0]?.departed ? `${a.people[0].name} wrote ${pct(a.people[0].share)} of all commits and left ${ago(a.people[0].last, a.now)}` : "same algorithm, ignoring everyone without a commit in the last 12 months",
        ask: cur.people.slice(0, 3).map(P),
      });
    }
  }
  const topP = a.people[0];
  const inheritedShown = tf.current && tf.current.value === 0 && tf.considered >= 10 && a.activity.trend !== "dormant" && tf.current.value < tf.value;
  if (topP && a.people.length > 1 && topP.departed && a.activity.trend !== "dormant" && !inheritedShown) {
    out.push({ level: "warn", topic: "people", text: `${topP.name} wrote ${pct(topP.share)} of all commits and left ${ago(topP.last, a.now)}`, evidence: `last commit ${new Date(topP.last * 1000).toISOString().slice(0, 10)}; still the main author of ${n(topP.files)} files` });
  }
  if (a.knowledge.orphanShare >= 0.2 && a.activity.trend !== "dormant") {
    const worst = a.areas.filter((x) => x.lines > 0).sort((x, y) => y.orphanShare * y.lines - x.orphanShare * x.lines)[0];
    out.push({
      level: a.knowledge.orphanShare >= 0.4 ? "risk" : "warn",
      topic: "knowledge",
      text: `${pct(a.knowledge.orphanShare)} of the code is abandoned: its authors left and nobody still active has touched it (${n(a.knowledge.orphanFiles)} files)`,
      evidence: worst ? `most of it in ${worst.path}/ (${pct(worst.orphanShare)} abandoned)` : undefined,
      caveat: "old, finished code can be fine; it matters when you need to change it",
    });
  }
  const act = a.activity;
  const tt = {
    accelerating: { level: "ok", text: `Accelerating: ${act.last6} commits in the last 6 months vs ${act.prev6} before, ${act.activeLast6} active people` },
    steady: { level: "ok", text: `Steady: ${act.last6} commits in the last 6 months vs ${act.prev6} before, ${act.activeLast6} active people` },
    slowing: { level: "warn", text: `Slowing: ${act.last6} commits in the last 6 months vs ${act.prev6} before (${act.activePrev6} → ${act.activeLast6} active people)` },
    dormant: { level: "warn", text: `Dormant: last commit ${ago(a.totals.last, a.now)}` },
    new: { level: "info", text: `New project: less than a year of history` },
  }[act.trend] as { level: Level; text: string };
  out.push({
    level: tt.level,
    topic: "activity",
    text: tt.text,
    caveat: act.trend === "slowing" || act.trend === "dormant" ? (a.releases.lastYear ? `still ${a.releases.lastYear} release${a.releases.lastYear === 1 ? "" : "s"} in the last year: may be maturing, not dying` : "fewer commits can also mean the project is done") : undefined,
  });
  const ff = a.firefighting;
  if (ff.verdict === "frequent") out.push({ level: "risk", topic: "firefighting", text: `Firefighting: ${ff.count} reverts / hotfixes in ${a.window.months} months (${ff.perMonth} a month)`, evidence: ff.recent[0] ? `latest: "${ff.recent[0].subject}"` : undefined });
  else if (ff.verdict === "normal") out.push({ level: "ok", topic: "firefighting", text: `${ff.count} revert${ff.count > 1 ? "s" : ""} / hotfix${ff.count > 1 ? "es" : ""} in ${a.window.months} months: normal` });
  const surprising = a.coupling.filter((c) => c.cross && !c.expected);
  if (surprising.length) {
    const c = surprising[0];
    out.push({ level: "warn", topic: "coupling", text: `Hidden dependency: ${c.a} and ${c.b} change together in ${pct(c.degree)} of their commits`, evidence: `${c.shared} shared commits in 24 months, in different areas, no test relationship` });
  }
  if (a.quality.testTouch < 0.2 && a.totals.commits > 50 && a.activity.trend !== "dormant") {
    out.push({ level: "warn", topic: "tests", text: `Only ${pct(a.quality.testTouch)} of code changes in the last ${a.window.months} months touched a test`, caveat: "tests may live in another repository" });
  }
  if (a.releases.last && a.releases.lastYear === 0 && act.last6 > 20) {
    out.push({ level: "info", topic: "releases", text: `No release in over a year (last: ${a.releases.last.name}, ${ago(a.releases.last.time, a.now)}) while work continues` });
  }
  if (a.quality.vague > 0.3 && a.totals.commits >= 20) out.push({ level: "info", topic: "signal", text: `${pct(a.quality.vague)} of commit messages are vague ("update", "wip"): bug and firefighting numbers are underestimates` });
  if (a.quality.squash) out.push({ level: "info", topic: "signal", text: "Squash-merge workflow: authorship reflects who merged, not always who wrote" });
  return out;
}
