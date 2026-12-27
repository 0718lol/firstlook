/**
 * Single-file interactive report: data is embedded as JSON, rendering is
 * vanilla JS + SVG (assets/report.js, assets/report.css). No CDN, no network,
 * works from file:// and can be attached to an issue or emailed.
 */
import * as fs from "node:fs";
import type { Analysis } from "./analyze.ts";
import type { Meta } from "./report.ts";

const asset = (name: string) => fs.readFileSync(new URL(`./assets/${name}`, import.meta.url), "utf8");

/** https URL to browse files on, for GitHub / GitLab / Codeberg / Bitbucket remotes */
export function webUrl(remote?: string): string | undefined {
  if (!remote) return undefined;
  const m = /^(?:https?:\/\/|ssh:\/\/)?(?:[^@/]+@)?(github\.com|gitlab\.com|codeberg\.org|bitbucket\.org)[:/]([^\s]+?)(?:\.git)?\/?$/.exec(remote);
  return m ? `https://${m[1]}/${m[2]}` : undefined;
}

export function packData(a: Analysis, meta: Meta & { remote?: string; version: string }) {
  const files = a.files.filter((f) => f.commits > 0 || f.lines > 0);
  const index = new Map(files.map((f, i) => [f.path, i]));
  const col = <K extends keyof (typeof files)[number]>(k: K) => files.map((f) => f[k]);
  const web = webUrl(meta.remote);
  return {
    version: meta.version,
    repo: meta.name,
    web,
    blob: web ? (web.includes("bitbucket.org") ? `${web}/src/HEAD/` : web.includes("gitlab.com") ? `${web}/-/blob/HEAD/` : `${web}/blob/HEAD/`) : undefined,
    scope: meta.scope ?? [],
    shallow: !!meta.shallow,
    generated: new Date().toISOString(),
    now: a.now,
    totals: a.totals,
    window: a.window,
    insights: a.insights,
    people: a.people.slice(0, 300).map((p, i) => ({ ...p, monthly: i < 60 ? p.monthly : [] })),
    truckFactor: a.truckFactor,
    knowledge: a.knowledge,
    areas: a.areas.slice(0, 60),
    coupling: a.coupling,
    activity: a.activity,
    releases: a.releases,
    firefighting: a.firefighting,
    age: a.age,
    languages: a.languages,
    quality: a.quality,
    couplingGraph: a.couplingGraph
      .map(([x, y, d]) => [index.get(a.files[x].path), index.get(a.files[y].path), d])
      .filter(([x, y]) => x !== undefined && y !== undefined),
    churn: a.churn.map((f) => index.get(f.path)),
    bugs: a.bugs.map((f) => index.get(f.path)),
    risky: a.risky.map((f) => index.get(f.path)),
    files: {
      path: col("path"),
      lines: col("lines"),
      complexity: col("complexity"),
      hot: col("hot"),
      bugScore: col("bugScore"),
      recent: col("recent"),
      fixes: col("fixes"),
      authors: col("authors"),
      commits: col("commits"),
      last: col("last"),
      created: col("created"),
      owner: col("owner"),
      ownerShare: files.map((f) => Math.round(f.ownerShare * 100) / 100),
      orphan: files.map((f) => (f.orphan ? 1 : 0)),
      noise: files.map((f) => (f.noise ? 1 : 0)),
      test: files.map((f) => (f.test ? 1 : 0)),
      lang: col("lang"),
    },
  };
}

const escHtml = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function renderHtml(a: Analysis, meta: Meta & { remote?: string; version: string }): string {
  const json = JSON.stringify(packData(a, meta)).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>firstlook · ${escHtml(meta.name)}</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='14' fill='%23f97316'/%3E%3Ccircle cx='16' cy='16' r='6' fill='%23fff'/%3E%3C/svg%3E">
<style>${asset("report.css")}</style>
</head>
<body>
<div id="app" class="loading">Loading report…</div>
<noscript>This report needs JavaScript. Run <code>firstlook --md</code> for a static version.</noscript>
<script type="application/json" id="data">${json}</script>
<script>${asset("report.js")}</script>
</body>
</html>
`;
}
