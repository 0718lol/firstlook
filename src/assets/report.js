/* firstlook interactive report: vanilla JS, no dependencies. */
(function () {
  "use strict";
  var D = JSON.parse(document.getElementById("data").textContent);
  var F = D.files;
  var NF = F.path.length;
  var NOW = D.now;
  var HAS_LINES = D.totals.lines > 0;

  // ── helpers ──────────────────────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function n(x) { return Number(x || 0).toLocaleString("en-US"); }
  function pct(x) { return Math.round((x || 0) * 100) + "%"; }
  function kloc(x) {
    return x >= 1e6 ? (x / 1e6).toFixed(1) + "M" : x >= 1e4 ? Math.round(x / 1e3) + "k" : x >= 1e3 ? (x / 1e3).toFixed(1) + "k" : String(x || 0);
  }
  function date(t) { return t ? new Date(t * 1000).toISOString().slice(0, 10) : "—"; }
  function monthName(t) { return new Date(t * 1000).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }); }
  function ago(t) {
    if (!t) return "—";
    var d = (NOW - t) / 86400;
    if (d < 1) return "today";
    if (d < 45) return Math.round(d) + "d ago";
    if (d < 365 * 1.5) return Math.round(d / 30.44) + "mo ago";
    return (d / 365.25).toFixed(1) + "y ago";
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function person(i) { return i >= 0 && D.people[i] ? D.people[i] : null; }
  function pname(i) { var p = person(i); return p ? p.name : i >= 0 ? "contributor #" + (i + 1) : "—"; }
  function hue(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h % 360; }
  function avatar(name) {
    var parts = String(name).trim().split(/\s+/);
    var ini = ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
    return '<span class="avatar" style="background:hsl(' + hue(name) + ',55%,48%)">' + esc(ini) + "</span>";
  }
  function pathHtml(p, max) {
    var i = p.lastIndexOf("/");
    if (i < 0) return "<b>" + esc(p) + "</b>";
    var dir = p.slice(0, i + 1);
    // keep the file name whole; elide the middle of long folder paths
    var room = Math.max(12, (max || 46) - (p.length - i));
    if (dir.length > room) dir = dir.slice(0, Math.ceil(room / 2) - 1) + "…" + dir.slice(dir.length - Math.floor(room / 2));
    return '<span class="dir">' + esc(dir) + "</span>" + esc(p.slice(i + 1));
  }
  function fileLink(p, inner) {
    return D.blob ? '<a href="' + esc(D.blob + p.split("/").map(encodeURIComponent).join("/")) + '" target="_blank" rel="noopener" title="' + esc(p) + '">' + inner + "</a>" : '<span title="' + esc(p) + '">' + inner + "</span>";
  }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function hex(c) { return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]; }
  function mix(c1, c2, t) {
    var a = hex(c1), b = hex(c2);
    return "rgb(" + Math.round(lerp(a[0], b[0], t)) + "," + Math.round(lerp(a[1], b[1], t)) + "," + Math.round(lerp(a[2], b[2], t)) + ")";
  }
  function ramp(stops, t) {
    t = Math.max(0, Math.min(1, t));
    var seg = (stops.length - 1) * t;
    var i = Math.min(stops.length - 2, Math.floor(seg));
    return mix(stops[i], stops[i + 1], seg - i);
  }
  function luminance(rgb) {
    var m = /(\d+),(\d+),(\d+)/.exec(rgb);
    if (!m) return 1;
    return (0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3]) / 255;
  }
  function svgEl(tag, attrs) {
    var el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  }
  var tip = document.createElement("div");
  tip.className = "tip";
  document.body.appendChild(tip);
  function showTip(html, ev) {
    tip.innerHTML = html;
    tip.classList.add("on");
    moveTip(ev);
  }
  function moveTip(ev) {
    var w = tip.offsetWidth, h = tip.offsetHeight;
    var x = ev.clientX + 14, y = ev.clientY + 14;
    if (x + w > window.innerWidth - 8) x = ev.clientX - w - 14;
    if (y + h > window.innerHeight - 8) y = ev.clientY - h - 14;
    tip.style.left = Math.max(8, x) + "px";
    tip.style.top = Math.max(8, y) + "px";
  }
  function hideTip() { tip.classList.remove("on"); }
  function rows(pairs) {
    return "<table>" + pairs.filter(Boolean).map(function (p) { return "<tr><td>" + esc(p[0]) + "</td><td>" + p[1] + "</td></tr>"; }).join("") + "</table>";
  }

  var PALETTE = ["#2563eb", "#ea580c", "#16a34a", "#9333ea", "#db2777", "#0891b2", "#ca8a04", "#4f46e5", "#dc2626", "#0d9488", "#65a30d", "#c026d3"];
  var LANG_COLORS = { TypeScript: "#3178c6", JavaScript: "#e5b80b", Python: "#3572a5", Go: "#00add8", Rust: "#dea584", Java: "#b07219", Kotlin: "#a97bff", Swift: "#f05138", C: "#555555", "C++": "#f34b7d", "C#": "#178600", Ruby: "#cc342d", PHP: "#4f5d95", Elixir: "#6e4a7e", Dart: "#00b4ab", Vue: "#41b883", Svelte: "#ff3e00", Shell: "#89e051", Scala: "#c22d40", Haskell: "#5e5086", Lua: "#000080", Zig: "#ec915c", "Objective-C": "#438eff", Clojure: "#db5855", OCaml: "#3be133", Julia: "#a270ba", R: "#198ce7", SQL: "#e38c00", HCL: "#844fba", Nix: "#7e7eff" };

  // ── page skeleton ────────────────────────────────────────────────────────
  var SECTIONS = [
    ["glance", "Overview"],
    ["map", "Hotspot map"],
    ["hotspots", "Hotspots"],
    ["people", "People"],
    ["knowledge", "Knowledge"],
    ["activity", "Activity"],
    ["fire", "Firefighting"],
    ["coupling", "Coupling"],
    ["health", "Health"],
  ];
  var app = document.getElementById("app");
  app.className = "";
  var T = D.totals;
  var years = (T.last - T.first) / (365.25 * 86400);
  var tfLevel = D.truckFactor.value <= 1 ? "risk" : D.truckFactor.value === 2 ? "warn" : "ok";
  var title = D.web ? '<a href="' + esc(D.web) + '" target="_blank" rel="noopener">' + esc(D.repo) + "</a>" : esc(D.repo);

  app.innerHTML =
    '<header class="top"><div class="top-inner">' +
    '<div class="brand"><span class="dot"></span>firstlook <span class="repo">' + esc(D.repo) + "</span></div>" +
    '<nav class="toc">' + SECTIONS.map(function (s) { return '<a href="#' + s[0] + '">' + s[1] + "</a>"; }).join("") + "</nav>" +
    '<button class="icon-btn" id="theme" title="Toggle theme">◐</button>' +
    "</div></header><main>" +
    '<div class="hero" id="glance"><div><h1>' + title + (D.scope.length ? ' <span class="muted" style="font-weight:500">(' + esc(D.scope.join(", ")) + ")</span>" : "") + "</h1>" +
    '<div class="sub">' + date(T.first) + " → " + date(T.last) + " · last commit " + ago(T.last) + " · window " + monthName(D.window.from) + " – " + monthName(D.window.to) + "</div></div>" +
    '<div class="stats">' +
    stat("Commits", n(T.commits), T.merges ? n(T.merges) + " merges" : "") +
    stat("Contributors", n(T.contributors), D.activity.activeLast6 + " active") +
    (HAS_LINES ? stat("Lines of code", kloc(T.lines), n(T.files) + " files") : stat("Files", n(T.files), "")) +
    stat("History", years >= 1 ? years.toFixed(1) : Math.max(1, Math.round(years * 12)), years >= 1 ? "years" : "months") +
    stat("Truck factor", '<span style="color:var(--' + tfLevel + ')">' + D.truckFactor.value + "</span>", "people") +
    stat("Releases / yr", D.releases.lastYear, D.releases.last ? "last " + ago(D.releases.last.time) : "no tags") +
    "</div>" +
    langBar() +
    notes() +
    '<div class="insights" id="insights"></div></div>' +
    section("map", 1, "Hotspot map", "Every file at HEAD, sized by lines of code. Color it by what you want to find: where change concentrates, where bugs get fixed, what nobody has touched in years, who knows what, and which code was abandoned. Click a folder to zoom in.",
      '<div class="seg" id="mode"><button data-m="churn" class="on">Churn</button><button data-m="bugs">Bug fixes</button><button data-m="age">Code age</button><button data-m="owner">Knowledge</button><button data-m="orphan">Abandoned</button></div>' +
      '<input class="search" id="mapsearch" placeholder="Find file…" autocomplete="off">' +
      '<label class="chk"><input type="checkbox" id="showtests" checked> tests</label>' +
      '<label class="chk"><input type="checkbox" id="shownoise"> generated & lockfiles</label>') +
    '<div class="card map-wrap"><div class="crumbs" id="crumbs"></div><svg id="treemap"></svg><div class="legend" id="legend"></div></div></section>' +
    section("hotspots", 2, "Where to look first", "Files that change the most in the window, files that keep getting bug fixes, and the ones that are both. Following Tornhill, change frequency is the strongest single predictor of where trouble is; size shows how much code is behind it.", "") +
    '<div class="grid3"><div class="card"><div class="tabs" id="hstabs"><button data-t="churn" class="on">Most changed</button><button data-t="bugs">Bug clusters</button><button data-t="all">All files</button></div><div class="tbl-wrap" id="hstable"></div></div>' +
    '<div class="card pad"><h3>◆ Keeps breaking</h3><div id="risky"></div><div class="explain">In both top lists: <b>high churn and high bug-fix count</b>. These files get patched again and again without the underlying problem being fixed. Read them before anything else.</div></div></div></section>' +
    section("people", 3, "Who built this", "Contributors ranked by commits (bots excluded, aliases merged). <b>Knows</b> counts files where the person has degree-of-authorship, the measure behind the truck factor.", "") +
    '<div class="grid2" style="margin-bottom:14px"><div class="card pad" id="tfcard"></div><div class="card pad" id="activecard"></div></div>' +
    '<div class="card"><div class="tbl-wrap" id="peopletable"></div></div></section>' +
    section("knowledge", 4, "Who knows which part", "Each area's main author by degree of authorship, weighted by lines. <b>Bus</b> is how many people cover half of the area. <b>Abandoned</b> is code whose authors have all left and that nobody still active has touched.", "") +
    '<div class="card"><div class="tbl-wrap" id="areatable"></div></div></section>' +
    section("activity", 5, "Is it accelerating or dying", "Commits per month (bars), active people per month (line) and release tags (ticks).", '<div class="seg" id="range"><button data-r="24" class="on">24 months</button><button data-r="60">5 years</button><button data-r="all">All</button></div>') +
    '<div class="card pad"><svg class="chart" id="timeline" height="260"></svg><div class="chart-legend"><span><i style="background:var(--accent)"></i>commits</span><span><i style="background:var(--violet)"></i>active people</span><span><i style="background:var(--blue)"></i>release tags</span></div><div class="explain" id="trend"></div></div></section>' +
    section("fire", 6, "How often is the team firefighting", "Reverts, hotfixes and rollbacks in the window. A handful a year is normal; every couple of weeks means the team does not trust its deploys. Zero can also mean vague commit messages.", "") +
    '<div class="grid2"><div class="card pad" id="firecard"></div><div class="card pad" id="releasecard"></div></div></section>' +
    section("coupling", 7, "What changes together", "File pairs that keep landing in the same commits (last 24 months). Pairs across areas with no test relationship are hidden dependencies: change one, and you will probably have to change the other.", "") +
    '<div class="card" id="couplecard"></div></section>' +
    section("health", 8, "Code health signals", "", "") +
    '<div class="grid2"><div class="card pad"><h3>Code age</h3><div class="agebars" id="agebars"></div><div class="explain" id="ageexplain"></div></div><div class="card pad"><h3>Engineering habits</h3><div class="kv" id="quality"></div></div></div></section>' +
    methodHtml() +
    '<footer><span>Generated by <a href="https://github.com/0718lol/firstlook" target="_blank" rel="noopener">firstlook</a> v' + esc(D.version) + "</span><span>" + esc(new Date(D.generated).toLocaleString()) + "</span><span>Read-only analysis of git history. Nothing was uploaded.</span></footer>" +
    "</main>";

  function stat(k, v, small) {
    return '<div class="stat"><div class="k">' + k + '</div><div class="v">' + v + (small ? "<small>" + small + "</small>" : "") + "</div></div>";
  }
  function section(id, num, title, desc, tools) {
    return '<section id="' + id + '"><div class="sec-head"><h2><span class="n">' + String(num).padStart(2, "0") + "</span>" + title + "</h2>" + (desc ? "<p>" + desc + "</p>" : "") + (tools ? '<div class="tools">' + tools + "</div>" : "") + "</div>";
  }
  function langBar() {
    if (!D.languages.length) return "";
    var bar = D.languages.map(function (l) { return '<span style="width:' + (l.share * 100).toFixed(2) + "%;background:" + (LANG_COLORS[l.name] || "hsl(" + hue(l.name) + ",45%,55%)") + '" title="' + esc(l.name) + " " + pct(l.share) + '"></span>'; }).join("");
    var legend = D.languages.slice(0, 8).map(function (l) { return "<span><i style=\"background:" + (LANG_COLORS[l.name] || "hsl(" + hue(l.name) + ",45%,55%)") + '"></i>' + esc(l.name) + " " + (l.share >= 0.01 ? pct(l.share) : "<1%") + "</span>"; }).join("");
    return '<div><div class="langbar">' + bar + '</div><div class="langs">' + legend + "</div></div>";
  }
  function notes() {
    var out = [];
    if (D.shallow) out.push("Shallow clone: history is incomplete, numbers are underestimates. Run <code>git fetch --unshallow</code>.");
    if (D.window.anchored) out.push("No commits in the last 6 months: windows end at the last commit (" + monthName(D.window.to) + ").");
    if (!HAS_LINES) out.push("Line counts unavailable: the map is sized by commits instead.");
    return out.map(function (s) { return '<div class="note">' + s + "</div>"; }).join("");
  }
  function methodHtml() {
    return '<details class="method"><summary>How these numbers are computed</summary><dl>' +
      "<dt>Window</dt><dd>Hotspots, bug clusters and firefighting use the last " + D.window.months + " months (ending at the last commit for dormant repos). Coupling uses 24 months. Active means a commit in the last 6 months; left means none in 12.</dd>" +
      "<dt>Noise filter</dt><dd>Lockfiles, changelogs, release bookkeeping, generated / vendored / build output, translation catalogs and bot commits (dependabot, renovate, github-actions…) are excluded from rankings. Docs are excluded from hotspots.</dd>" +
      "<dt>Renames</dt><dd>History follows <code>git mv</code> so a file keeps its commits under its current name.</dd>" +
      '<dt>Hotspot score</dt><dd>Change frequency in the window × indentation complexity (log-scaled), each normalised to the repo maximum. Indentation is <a href="https://codescene.io/docs/guides/technical/hotspots.html" target="_blank" rel="noopener">CodeScene\'s</a> language-neutral complexity proxy; relative churn follows Nagappan &amp; Ball (ICSE 2005).</dd>' +
      '<dt>Bug clusters</dt><dd>Ranked by a <a href="https://github.com/igrigorik/bugspots" target="_blank" rel="noopener">Bugspots</a> score: each bug-fix commit weighs 1 / (1 + e<sup>−12t+12</sup>), t = its position in the repo\'s lifetime, so recent fixes dominate.</dd>' +
      "<dt>Identities</dt><dd>Aliases with the same email or name are merged; <code>Co-authored-by:</code> trailers credit every co-author; AI assistants and bots are dropped.</dd>" +
      "<dt>Bug fix</dt><dd>Commit subject mentions fix / bug / crash / regression / hotfix / leak…, excluding typo, lint, format and docs/chore/ci commits.</dd>" +
      '<dt>Degree of authorship</dt><dd>DOA = 3.293 + 1.098·FA + 0.164·DL − 0.321·ln(1 + AC) per file and person (first authorship, own deliveries, others\' changes). Authors have normalised DOA ≥ 0.75 and DOA ≥ 3.293. <a href="https://arxiv.org/abs/1604.06766" target="_blank" rel="noopener">Avelino et al., ICPC 2016</a>.</dd>' +
      "<dt>Truck factor</dt><dd>Repeatedly remove the person who authors the most files until more than half of the files have no author left. The number removed is the truck factor. The <i>current</i> truck factor runs the same algorithm counting only people with a commit in the last 12 months.</dd>" +
      "<dt>Abandoned code</dt><dd>Files whose DOA authors have all left and that no still-active person has ever committed to, weighted by lines.</dd>" +
      "<dt>Change coupling</dt><dd>degree = shared commits / average commits of the two files, over commits touching 2–30 files; at least 3–5 shared commits and 30 % degree (code-maat defaults).</dd>" +
      "<dt>Firefighting</dt><dd>Reverts, hotfixes, rollbacks, emergency / urgent / incident commits.</dd>" +
      "</dl></details>";
  }

  // ── theme ────────────────────────────────────────────────────────────────
  var root = document.documentElement;
  try { var saved = localStorage.getItem("firstlook-theme"); if (saved) root.setAttribute("data-theme", saved); } catch (e) {}
  $("#theme").onclick = function () {
    var dark = root.getAttribute("data-theme") ? root.getAttribute("data-theme") === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.setAttribute("data-theme", dark ? "light" : "dark");
    try { localStorage.setItem("firstlook-theme", root.getAttribute("data-theme")); } catch (e) {}
    drawTimeline();
  };

  // ── insights ─────────────────────────────────────────────────────────────
  var TOPIC_TARGET = { hotspot: "hotspots", people: "people", knowledge: "knowledge", activity: "activity", firefighting: "fire", coupling: "coupling", tests: "health", releases: "fire", signal: "health", age: "health" };
  var BADGE = { risk: "!", warn: "!", ok: "✓", info: "i" };
  $("#insights").innerHTML = D.insights.map(function (i) {
    return '<div class="insight ' + i.level + '" data-go="' + (TOPIC_TARGET[i.topic] || "") + '"><span class="badge">' + BADGE[i.level] + '</span><div><div class="topic">' + esc(i.topic) + '</div><div class="t">' + esc(i.text) + "</div>" +
      (i.evidence ? '<div class="ev"><b>Evidence</b> ' + esc(i.evidence) + "</div>" : "") +
      (i.caveat ? '<div class="ev"><b>But</b> ' + esc(i.caveat) + "</div>" : "") +
      (i.ask && i.ask.length ? '<div class="ev"><b>Ask</b> ' + esc(i.ask.join(", ")) + "</div>" : "") +
      "</div></div>";
  }).join("");
  $$(".insight[data-go]").forEach(function (el) {
    el.onclick = function () { var t = document.getElementById(el.getAttribute("data-go")); if (t) t.scrollIntoView(); };
  });

  // ── hotspot map (squarified treemap) ─────────────────────────────────────
  var mapState = { mode: "churn", path: "", search: "", tests: true, noise: false };
  var maxRecent = 1, maxFixes = 1;
  for (var i = 0; i < NF; i++) {
    if (!F.noise[i] && F.recent[i] > maxRecent) maxRecent = F.recent[i];
    if (!F.noise[i] && F.fixes[i] > maxFixes) maxFixes = F.fixes[i];
  }
  var riskySet = {};
  D.risky.forEach(function (i) { riskySet[i] = 1; });

  function buildTree() {
    var rootNode = { name: D.repo, path: "", dir: true, children: {}, value: 0 };
    for (var i = 0; i < NF; i++) {
      if (F.noise[i] && !mapState.noise) continue;
      if (F.test[i] && !mapState.tests) continue;
      var size = HAS_LINES ? F.lines[i] : Math.max(1, F.commits[i]);
      if (!size) continue;
      var parts = F.path[i].split("/");
      var node = rootNode;
      for (var k = 0; k < parts.length - 1; k++) {
        var key = parts[k];
        if (!node.children[key]) node.children[key] = { name: key, path: parts.slice(0, k + 1).join("/"), dir: true, children: {}, value: 0 };
        node = node.children[key];
      }
      node.children["\u0000" + parts[parts.length - 1]] = { name: parts[parts.length - 1], path: F.path[i], dir: false, idx: i, value: size };
    }
    (function finish(node) {
      if (!node.dir) return node.value;
      var kids = Object.keys(node.children).map(function (k) { return node.children[k]; });
      var total = 0, recent = 0, fixes = 0, last = 0, orphan = 0, owners = {}, count = 0, mr = 0, mf = 0;
      kids.forEach(function (c) {
        total += finish(c);
        if (c.dir) {
          recent += c.recent; fixes += c.fixes; last = Math.max(last, c.last); orphan += c.orphanLines; count += c.count;
          mr = Math.max(mr, c.maxRecent); mf = Math.max(mf, c.maxFixes);
          for (var o in c.owners) owners[o] = (owners[o] || 0) + c.owners[o];
        } else {
          var i = c.idx;
          recent += F.recent[i]; fixes += F.fixes[i]; last = Math.max(last, F.last[i]); count++;
          mr = Math.max(mr, F.recent[i]); mf = Math.max(mf, F.fixes[i]);
          if (F.orphan[i]) orphan += c.value;
          if (F.owner[i] >= 0) owners[F.owner[i]] = (owners[F.owner[i]] || 0) + c.value;
        }
      });
      kids.sort(function (a, b) { return b.value - a.value; });
      node.kids = kids;
      node.maxRecent = mr; node.maxFixes = mf;
      node.value = total; node.recent = recent; node.fixes = fixes; node.last = last; node.orphanLines = orphan; node.owners = owners; node.count = count;
      var best = -1, bestV = 0;
      for (var o2 in owners) if (owners[o2] > bestV) { bestV = owners[o2]; best = +o2; }
      node.owner = best; node.ownerShare = total ? bestV / total : 0;
      return total;
    })(rootNode);
    return rootNode;
  }
  var tree = buildTree();
  function findNode(path) {
    if (!path) return tree;
    var node = tree;
    var parts = path.split("/");
    for (var k = 0; k < parts.length; k++) {
      var next = node.children[parts[k]];
      if (!next) return tree;
      node = next;
    }
    return node;
  }

  // squarify: lay out values (sorted desc) into rect x,y,w,h
  function squarify(items, x, y, w, h) {
    var out = [];
    var total = 0;
    items.forEach(function (it) { total += it.value; });
    if (!total || w <= 0 || h <= 0) return out;
    var scale = (w * h) / total;
    var rest = items.map(function (it) { return { it: it, a: it.value * scale }; });
    while (rest.length) {
      var short = Math.min(w, h);
      var row = [], rowSum = 0, worst = Infinity;
      while (rest.length) {
        var next = rest[0];
        var s = rowSum + next.a;
        var maxA = Math.max(next.a, row.length ? row[0].a : 0), minA = Math.min(next.a, row.length ? row[row.length - 1].a : next.a);
        var wr = Math.max((short * short * maxA) / (s * s), (s * s) / (short * short * minA));
        if (row.length && wr > worst) break;
        worst = wr; row.push(next); rowSum = s; rest.shift();
      }
      var thick = rowSum / short;
      var off = 0;
      row.forEach(function (r) {
        var len = r.a / thick;
        if (w >= h) out.push({ it: r.it, x: x, y: y + off, w: thick, h: len });
        else out.push({ it: r.it, x: x + off, y: y, w: len, h: thick });
        off += len;
      });
      if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    }
    return out;
  }

  var AGE_MAX = 60 * 30.44 * 86400;
  function nodeColor(node) {
    var m = mapState.mode;
    var leaf = !node.dir;
    var i = node.idx;
    // a folder too small to open shows its hottest file
    var recent = leaf ? F.recent[i] : node.maxRecent;
    var fixes = leaf ? F.fixes[i] : node.maxFixes;
    if (m === "churn") return recent > 0 ? ramp(["#fde7d3", "#fb923c", "#c2410c", "#7c2d12"], Math.log(1 + recent) / Math.log(1 + maxRecent)) : "var(--cool)";
    if (m === "bugs") return fixes > 0 ? ramp(["#fde2e2", "#f87171", "#b91c1c", "#6b1010"], Math.log(1 + fixes) / Math.log(1 + maxFixes)) : "var(--cool)";
    if (m === "age") {
      var last = leaf ? F.last[i] : node.last;
      if (!last) return "var(--cool)";
      var age = Math.max(0, NOW - last);
      return ramp(["#1d4ed8", "#60a5fa", "#bfdbfe", "#d6d3ce"], Math.sqrt(Math.min(1, age / AGE_MAX)));
    }
    if (m === "owner") {
      var o = leaf ? F.owner[i] : node.owner;
      var c = ownerColor(o);
      return c;
    }
    if (m === "orphan") {
      if (leaf) return F.orphan[i] ? "#dc2626" : F.owner[i] >= 0 && person(F.owner[i]) && person(F.owner[i]).departed ? "#fca5a5" : "var(--cool)";
      var share = node.value ? node.orphanLines / node.value : 0;
      return share > 0 ? ramp(["#fde2e2", "#dc2626"], Math.min(1, share * 1.5)) : "var(--cool)";
    }
    return "var(--cool)";
  }
  var ownerRank = {};
  function computeOwnerRank(node) {
    var list = Object.keys(node.owners || {}).map(function (k) { return [+k, node.owners[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
    ownerRank = {};
    list.slice(0, PALETTE.length).forEach(function (e, k) { ownerRank[e[0]] = k; });
    return list;
  }
  function ownerColor(o) {
    if (o < 0 || ownerRank[o] === undefined) return "var(--cool)";
    var c = PALETTE[ownerRank[o]];
    var p = person(o);
    return p && p.departed ? mix(c, "#d6d3ce", 0.6) : c;
  }

  var svg = $("#treemap");
  var searchHits = null;
  // change-coupling partners per file, for hover lines on the map
  var COUPLE = {};
  (D.couplingGraph || []).forEach(function (e) {
    (COUPLE[e[0]] = COUPLE[e[0]] || []).push([e[1], e[2]]);
    (COUPLE[e[1]] = COUPLE[e[1]] || []).push([e[0], e[2]]);
  });
  var leafPos = {};
  var coupleLayer = null;
  function showCoupling(idx) {
    if (!coupleLayer) return;
    coupleLayer.innerHTML = "";
    var me = leafPos[idx];
    var list = idx === undefined ? null : COUPLE[idx];
    if (!me || !list) return;
    list.forEach(function (e) {
      var p = leafPos[e[0]];
      if (!p) return;
      coupleLayer.appendChild(svgEl("line", { x1: me.x, y1: me.y, x2: p.x, y2: p.y, class: "cline", "stroke-width": (1 + e[1] * 3).toFixed(1) }));
      coupleLayer.appendChild(svgEl("circle", { cx: p.x, cy: p.y, r: 3.5, class: "cdot" }));
    });
    coupleLayer.appendChild(svgEl("circle", { cx: me.x, cy: me.y, r: 4.5, class: "cdot me" }));
  }
  function drawMap() {
    var node = findNode(mapState.path);
    var W = svg.clientWidth || 1000;
    var H = svg.clientHeight || 560;
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.innerHTML = "";
    leafPos = {};
    var ownersList = computeOwnerRank(node);
    var frag = document.createDocumentFragment();
    var drawn = 0;
    function layout(nd, x, y, w, h, depth) {
      if (w < 1 || h < 1) return;
      if (!nd.dir) {
        drawLeaf(nd, x, y, w, h);
        return;
      }
      var head = depth > 0 && h > 34 && w > 48 ? 15 : 0;
      var canRecurse = depth < 14 && w * h > 700 && w > 14 && h > 14 && drawn < 9000;
      if (depth > 0) {
        if (!canRecurse) { drawLeaf(nd, x, y, w, h); return; }
        var box = svgEl("rect", { x: x + 0.5, y: y + 0.5, width: Math.max(0, w - 1), height: Math.max(0, h - 1), class: "dir" });
        box.__node = nd;
        frag.appendChild(box);
        if (head) {
          var hr = svgEl("rect", { x: x + 1, y: y + 1, width: Math.max(0, w - 2), height: head - 1, class: "dirhead" });
          hr.__node = nd;
          frag.appendChild(hr);
          var label = svgEl("text", { x: x + 5, y: y + 11.5, class: "dir-label" });
          label.textContent = fit(nd.name + "/", w - 10, 6.4);
          frag.appendChild(label);
        }
      }
      var pad = depth > 0 ? 2 : 0;
      var cells = squarify(nd.kids, x + pad, y + pad + head, w - 2 * pad, h - 2 * pad - head);
      cells.forEach(function (c) { layout(c.it, c.x, c.y, c.w, c.h, depth + 1); });
    }
    function drawLeaf(nd, x, y, w, h) {
      drawn++;
      if (!nd.dir) leafPos[nd.idx] = { x: x + w / 2, y: y + h / 2 };
      var r = svgEl("rect", { x: x, y: y, width: Math.max(0, w), height: Math.max(0, h), class: "file", fill: nodeColor(nd) });
      r.__node = nd;
      if (searchHits) {
        var hit = nd.dir ? searchHits.dirs[nd.path] : searchHits.files[nd.idx];
        if (hit) r.classList.add("hl"); else r.classList.add("dim");
      }
      frag.appendChild(r);
      if (!nd.dir && riskySet[nd.idx] && w > 14 && h > 14) {
        var dmd = svgEl("text", { x: x + w - 12, y: y + 13, class: "file-label", style: "fill:#fff;font-weight:700" });
        dmd.textContent = "◆";
        frag.appendChild(dmd);
      }
      if (w > 46 && h > 16) {
        var fill = nodeColor(nd);
        var dark = fill.indexOf("rgb") === 0 ? luminance(fill) < 0.55 : fill.charAt(0) === "#" && mapState.mode === "owner";
        var t = svgEl("text", { x: x + 4, y: y + 12, class: "file-label", style: dark ? "fill:#fff" : "fill:#1b1b18" });
        t.textContent = fit(nd.name + (nd.dir ? "/" : ""), w - 8 - (riskySet[nd.idx] ? 12 : 0), 6);
        frag.appendChild(t);
        if (h > 30 && w > 60) {
          var t2 = svgEl("text", { x: x + 4, y: y + 25, class: "file-label", style: (dark ? "fill:#fff" : "fill:#1b1b18") + ";opacity:.7" });
          t2.textContent = fit(leafSub(nd), w - 8, 6);
          frag.appendChild(t2);
        }
      }
    }
    layout(node, 0, 0, W, H, 0);
    svg.appendChild(frag);
    coupleLayer = svgEl("g", { class: "couple" });
    svg.appendChild(coupleLayer);
    drawCrumbs(node);
    drawLegend(ownersList);
  }
  function fit(s, width, charW) {
    var max = Math.floor(width / charW);
    if (max <= 1) return "";
    return s.length <= max ? s : s.slice(0, max - 1) + "…";
  }
  function leafSub(nd) {
    var m = mapState.mode;
    var i = nd.idx;
    if (nd.dir) return kloc(nd.value) + (HAS_LINES ? " lines" : "");
    if (m === "churn") return F.recent[i] + " commits";
    if (m === "bugs") return F.fixes[i] + " fixes";
    if (m === "age") return ago(F.last[i]);
    if (m === "owner") return pname(F.owner[i]);
    if (m === "orphan") return F.orphan[i] ? "abandoned" : "";
    return "";
  }
  function drawCrumbs(node) {
    var parts = node.path ? node.path.split("/") : [];
    var html = '<a data-p="">' + esc(D.repo) + "</a>";
    parts.forEach(function (p, k) {
      html += '<span class="sep">/</span>' + (k === parts.length - 1 ? '<span class="here">' + esc(p) + "</span>" : '<a data-p="' + esc(parts.slice(0, k + 1).join("/")) + '">' + esc(p) + "</a>");
    });
    html += '<span class="meta">' + n(node.count) + " files · " + kloc(node.value) + (HAS_LINES ? " lines" : " commits") + " · " + n(node.recent) + " commits in window</span>";
    $("#crumbs").innerHTML = html;
    $$("#crumbs a").forEach(function (a) { a.onclick = function () { mapState.path = a.getAttribute("data-p"); drawMap(); }; });
  }
  function drawLegend(ownersList) {
    var m = mapState.mode;
    var html = "";
    if (m === "churn") html = "commits in window <span class=\"ramp\" style=\"background:linear-gradient(90deg,#fde7d3,#fb923c,#c2410c,#7c2d12)\"></span> 1 → " + maxRecent + ' · <i style="background:var(--cool)"></i>untouched · <span style="color:var(--risk)">◆</span> keeps breaking';
    else if (m === "bugs") html = "bug-fix commits in window <span class=\"ramp\" style=\"background:linear-gradient(90deg,#fde2e2,#f87171,#b91c1c,#6b1010)\"></span> 1 → " + maxFixes;
    else if (m === "age") html = "last changed: <span>today</span><span class=\"ramp\" style=\"background:linear-gradient(90deg,#1d4ed8,#60a5fa,#bfdbfe,#d6d3ce)\"></span><span>5+ years</span>";
    else if (m === "owner") {
      html = ownersList.slice(0, PALETTE.length).map(function (e) {
        var p = person(e[0]);
        return '<span><i style="background:' + ownerColor(e[0]) + '"></i>' + esc(pname(e[0])) + (p && p.departed ? ' <span class="faint">(left)</span>' : "") + "</span>";
      }).join("") + '<span><i style="background:var(--cool)"></i>others</span>';
    } else if (m === "orphan") html = '<span><i style="background:#dc2626"></i>abandoned: authors left, nobody active touched it</span><span><i style="background:#fca5a5"></i>main author left, others still around</span><span><i style="background:var(--cool)"></i>known by active people</span>';
    $("#legend").innerHTML = html + '<span style="margin-left:auto" class="faint">size = ' + (HAS_LINES ? "lines of code" : "commits") + " · click a folder to zoom" + (D.blob ? ", a file to open it" : "") + "</span>";
  }
  svg.addEventListener("mousemove", function (ev) {
    var nd = ev.target.__node;
    if (!nd) { showCoupling(); return hideTip(); }
    if (svg.__hover !== nd) { svg.__hover = nd; showCoupling(nd.dir ? undefined : nd.idx); }
    showTip(nodeTip(nd), ev);
  });
  svg.addEventListener("mouseleave", function () { svg.__hover = null; showCoupling(); hideTip(); });
  svg.addEventListener("click", function (ev) {
    var nd = ev.target.__node;
    if (!nd) return;
    if (nd.dir) { mapState.path = nd.path; hideTip(); drawMap(); }
    else if (D.blob) window.open(D.blob + nd.path.split("/").map(encodeURIComponent).join("/"), "_blank", "noopener");
  });
  function nodeTip(nd) {
    if (nd.dir) {
      return '<div class="p">' + esc(nd.path || D.repo) + "/</div>" + rows([
        ["files", n(nd.count)],
        [HAS_LINES ? "lines" : "commits", n(nd.value)],
        ["commits in window", n(nd.recent)],
        ["bug fixes in window", n(nd.fixes)],
        ["main author", esc(pname(nd.owner)) + " " + pct(nd.ownerShare)],
        nd.orphanLines ? ["abandoned", pct(nd.orphanLines / nd.value)] : null,
        ["last change", ago(nd.last)],
      ]);
    }
    var i = nd.idx;
    var o = person(F.owner[i]);
    return '<div class="p">' + esc(F.path[i]) + (riskySet[i] ? ' <span class="pill risk">◆ keeps breaking</span>' : "") + "</div>" + rows([
      HAS_LINES ? ["lines", n(F.lines[i]) + (F.complexity[i] ? ' <span class="faint">· indent complexity ' + n(F.complexity[i]) + "</span>" : "")] : null,
      F.hot[i] ? ["hotspot score", Math.round(F.hot[i] * 100) + "/100"] : null,
      ["commits in window", n(F.recent[i])],
      ["bug fixes in window", n(F.fixes[i])],
      ["authors in window", n(F.authors[i])],
      ["commits all time", n(F.commits[i])],
      ["main author", o ? esc(o.name) + " " + pct(F.ownerShare[i]) + (o.departed ? " (left)" : "") : "—"],
      F.orphan[i] ? ["status", '<span style="color:var(--risk)">abandoned</span>'] : null,
      ["created", date(F.created[i])],
      ["last change", ago(F.last[i])],
      F.lang[i] ? ["language", esc(F.lang[i])] : null,
      COUPLE[i] ? ["changes with", COUPLE[i].slice().sort(function (a, b) { return b[1] - a[1]; }).slice(0, 4).map(function (e) { return esc(F.path[e[0]].split("/").pop()) + ' <span class="faint">' + pct(e[1]) + "</span>"; }).join("<br>")] : null,
    ]);
  }
  $$("#mode button").forEach(function (b) {
    b.onclick = function () {
      $$("#mode button").forEach(function (x) { x.classList.toggle("on", x === b); });
      mapState.mode = b.getAttribute("data-m");
      drawMap();
    };
  });
  $("#showtests").onchange = function (e) { mapState.tests = e.target.checked; tree = buildTree(); mapState.path = findNode(mapState.path) === tree ? "" : mapState.path; drawMap(); };
  $("#shownoise").onchange = function (e) { mapState.noise = e.target.checked; tree = buildTree(); drawMap(); };
  var searchTimer;
  $("#mapsearch").oninput = function (e) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      var q = e.target.value.trim().toLowerCase();
      if (!q) { searchHits = null; drawMap(); return; }
      searchHits = { files: {}, dirs: {} };
      var count = 0, onlyIdx = -1;
      for (var i = 0; i < NF; i++) {
        if (F.path[i].toLowerCase().indexOf(q) >= 0) {
          searchHits.files[i] = 1; count++; onlyIdx = i;
          var parts = F.path[i].split("/");
          for (var k = 1; k < parts.length; k++) searchHits.dirs[parts.slice(0, k).join("/")] = 1;
        }
      }
      // zoom to the folder of a unique match
      if (count === 1) mapState.path = F.path[onlyIdx].split("/").slice(0, -1).join("/");
      drawMap();
    }, 120);
  };

  // ── hotspot tables ───────────────────────────────────────────────────────
  function fileRow(i) {
    return { i: i, hot: F.hot[i], bugScore: F.bugScore[i], path: F.path[i], recent: F.recent[i], fixes: F.fixes[i], authors: F.authors[i], lines: F.lines[i], last: F.last[i], commits: F.commits[i], owner: F.owner[i] };
  }
  var FILE_COLS = [
    { k: "path", label: "File", l: true, fmt: function (r) { return fileLink(r.path, pathHtml(r.path)) + (riskySet[r.i] ? '<span class="diamond" title="keeps breaking">◆</span>' : "") + (r.authors === 1 && r.recent >= 5 ? '<span class="pill warn">one author</span>' : ""); }, cls: "path" },
    { k: "hot", label: "Hotspot", fmt: function (r) { return r.hot ? bar(r.hot, 1, "") + Math.round(r.hot * 100) : '<span class="faint">—</span>'; } },
    { k: "recent", label: "Commits", fmt: function (r) { return r.recent; } },
    { k: "fixes", label: "Fixes", fmt: function (r) { return r.fixes ? bar(r.fixes, maxFixes, "risk") + r.fixes : '<span class="faint">0</span>'; } },
    { k: "authors", label: "Authors" },
    HAS_LINES ? { k: "lines", label: "Lines", fmt: function (r) { return kloc(r.lines); } } : null,
    { k: "owner", label: "Main author", l: true, fmt: function (r) { var p = person(r.owner); return p ? esc(p.name) + (p.departed ? ' <span class="faint">(left)</span>' : "") : "—"; }, sort: function (r) { return pname(r.owner); } },
    { k: "last", label: "Last change", fmt: function (r) { return ago(r.last); } },
  ].filter(Boolean);
  function bar(v, max, cls) {
    return '<span class="hbar-track" style="width:44px"><span style="width:' + Math.round(Math.min(1, v / (max > 0 ? max : 1)) * 100) + "%" + (cls === "risk" ? ";background:var(--risk)" : "") + '"></span></span>';
  }
  function table(el, cols, data, opts) {
    opts = opts || {};
    var state = { k: opts.sort || null, asc: false, limit: opts.limit || 200 };
    function render() {
      var rowsSorted = data.slice();
      if (state.k) {
        var col = cols.filter(function (c) { return c.k === state.k; })[0];
        var key = col && col.sort ? col.sort : function (r) { return r[state.k]; };
        rowsSorted.sort(function (a, b) {
          var x = key(a), y = key(b);
          var cmp = typeof x === "string" ? x.localeCompare(y) : x - y;
          return state.asc ? cmp : -cmp;
        });
      }
      var shown = rowsSorted.slice(0, state.limit);
      el.innerHTML = '<table class="t"><thead><tr>' + cols.map(function (c) {
        return '<th class="' + (c.l ? "l " : "") + (state.k === c.k ? "sorted" + (state.asc ? " asc" : "") : "") + '"' + (c.k && c.nosort !== true ? ' data-k="' + c.k + '"' : "") + ">" + c.label + "</th>";
      }).join("") + "</tr></thead><tbody>" + (shown.length ? shown.map(function (r) {
        return "<tr>" + cols.map(function (c) { return '<td class="' + (c.l ? "l " : "") + (c.cls || "") + '">' + (c.fmt ? c.fmt(r) : esc(r[c.k])) + "</td>"; }).join("") + "</tr>";
      }).join("") : '<tr><td colspan="' + cols.length + '" class="l empty">' + (opts.empty || "Nothing here.") + "</td></tr>") + "</tbody></table>" +
        (rowsSorted.length > state.limit ? '<div class="empty"><a href="javascript:void 0" class="more">Show ' + Math.min(200, rowsSorted.length - state.limit) + " more" + (rowsSorted.length - state.limit > 200 ? " (" + n(rowsSorted.length - state.limit) + " hidden)" : "") + "</a></div>" : "");
      $$("th[data-k]", el).forEach(function (th) {
        th.onclick = function () {
          var k = th.getAttribute("data-k");
          if (state.k === k) state.asc = !state.asc; else { state.k = k; state.asc = typeof data[0] !== "undefined" && typeof data[0][k] === "string"; }
          render();
        };
      });
      var more = $(".more", el);
      if (more) more.onclick = function () { state.limit += 200; render(); };
    }
    render();
  }
  var allRows = null;
  function showHotspotTab(t) {
    $$("#hstabs button").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-t") === t); });
    var el = $("#hstable");
    if (t === "churn") table(el, FILE_COLS, D.churn.map(fileRow), { empty: "No file changes in this window." });
    else if (t === "bugs") table(el, FILE_COLS, D.bugs.map(fileRow), { empty: "No bug-fix commits in this window, or commit messages don't say." });
    else {
      if (!allRows) { allRows = []; for (var i = 0; i < NF; i++) if (!F.noise[i] && F.commits[i]) allRows.push(fileRow(i)); }
      table(el, FILE_COLS, allRows, { sort: "recent", limit: 100 });
    }
  }
  $$("#hstabs button").forEach(function (b) { b.onclick = function () { showHotspotTab(b.getAttribute("data-t")); }; });
  showHotspotTab("churn");
  $("#risky").innerHTML = D.risky.length ? '<div class="risky-list">' + D.risky.map(function (i) {
    return '<div class="risky-item"><span class="diamond">◆</span><span class="p" title="' + esc(F.path[i]) + '">' + fileLink(F.path[i], "<b>" + esc(F.path[i].split("/").pop()) + "</b>") + '<span class="d">' + esc(F.path[i].split("/").slice(0, -1).join("/")) + '/</span></span><span class="s">' + F.recent[i] + " commits<br>" + F.fixes[i] + " fixes</span></div>";
  }).join("") + "</div>" : '<div class="empty" style="padding:0">No file is in both top lists. Change and bug fixes are not concentrated in the same place.</div>';

  // ── people ───────────────────────────────────────────────────────────────
  var tf = D.truckFactor;
  $("#tfcard").innerHTML = "<h3>Truck factor</h3>" + (tf.considered ? '<div class="tf"><div class="big ' + tfLevel + '">' + tf.value + "</div><div>" +
    (tf.value ? "If these " + (tf.value === 1 ? "person leaves" : tf.value + " people leave") + ", <b>" + pct(tf.orphanedAfter) + "</b> of " + n(tf.considered) + " files have nobody who knows them:" : "No single group holds most of the knowledge.") +
    '<div class="chips">' + tf.people.map(function (i) { var p = person(i); return '<span class="chip' + (p && p.departed ? " gone" : "") + '" title="' + (p && p.departed ? "already left" : "") + '">' + esc(pname(i)) + "</span>"; }).join("") + "</div></div></div>" : '<div class="empty" style="padding:0">Not enough files with clear authorship.</div>') +
    (tf.current && tf.considered ? '<div class="explain" style="margin-top:8px"><b>Counting only people still active: ' + tf.current.value + "</b>" + (tf.current.value ? " (" + tf.current.people.slice(0, 4).map(pname).map(esc).join(", ") + ")" : "") + ". " + pct(tf.current.orphanedNow) + " of files already have no active author.</div>" : "") +
    '<div class="explain">Degree-of-authorship algorithm from Avelino et al. (2016).' + (tf.people.some(function (i) { var p = person(i); return p && p.departed; }) ? " <b>Struck-through names have already left</b>: that knowledge is already gone." : "") + (D.quality.squash ? " Squash-merge workflow detected: authorship reflects who merged." : "") + "</div>";
  var top = D.people[0];
  var act = D.activity;
  $("#activecard").innerHTML = "<h3>Then and now</h3>" + '<div class="kv">' +
    "<span>People active, last 6 months</span><span class=\"v\">" + act.activeLast6 + ' <span class="faint" style="font-weight:400">vs ' + act.activePrev6 + " before</span></span>" +
    "<span>Ever contributed</span><span class=\"v\">" + n(D.people.length >= 300 ? T.contributors : D.people.length) + "</span>" +
    (top ? "<span>Top contributor</span><span class=\"v\">" + esc(top.name) + ' <span class="faint" style="font-weight:400">' + pct(top.share) + (top.departed ? ", left " + ago(top.last) : "") + "</span></span>" : "") +
    "<span>Abandoned code</span><span class=\"v\" style=\"color:var(--" + (D.knowledge.orphanShare >= 0.4 ? "risk" : D.knowledge.orphanShare >= 0.2 ? "warn" : "text") + ')">' + pct(D.knowledge.orphanShare) + ' <span class="faint" style="font-weight:400">' + n(D.knowledge.orphanFiles) + " files</span></span>" +
    "<span>Bot commits excluded</span><span class=\"v\">" + n(T.bots) + "</span>" +
    "</div>" + (top && top.departed && D.people.length > 1 ? '<div class="explain"><b>The top contributor has left.</b> The people who built this are not the ones maintaining it.</div>' : "");
  var sparkMonths = 36;
  function spark(monthly) {
    var vals = monthly.slice(-sparkMonths);
    var max = Math.max.apply(null, vals.concat([1]));
    var w = 3, gap = 1, H = 20;
    return '<svg class="spark" width="' + vals.length * (w + gap) + '" height="' + H + '">' + vals.map(function (v, k) {
      var h = v ? Math.max(1.5, (v / max) * H) : 0;
      return h ? '<rect x="' + k * (w + gap) + '" y="' + (H - h) + '" width="' + w + '" height="' + h + '" rx="0.5"' + (v ? "" : "") + "></rect>" : "";
    }).join("") + "</svg>";
  }
  var PEOPLE_COLS = [
    { k: "name", label: "Contributor", l: true, cls: "name", fmt: function (r) { return avatar(r.name) + esc(r.name); } },
    { k: "commits", label: "Commits", fmt: function (r) { return n(r.commits); } },
    { k: "share", label: "Share", fmt: function (r) { return bar(r.share, D.people[0] ? D.people[0].share : 1, "") + pct(r.share); } },
    { k: "recent", label: "Last 6 mo", fmt: function (r) { return r.recent ? n(r.recent) + ' <span class="faint">' + pct(r.recentShare) + "</span>" : '<span class="faint">—</span>'; } },
    { k: "files", label: "Knows", fmt: function (r) { return r.files ? n(r.files) + " files" : '<span class="faint">—</span>'; } },
    { k: "spark", label: "Last 3 years", nosort: true, fmt: function (r) { return r.monthly && r.monthly.length ? spark(r.monthly) : ""; } },
    { k: "first", label: "Since", fmt: function (r) { return date(r.first).slice(0, 7); } },
    { k: "last", label: "Status", fmt: function (r) { return r.departed ? '<span class="status gone">left ' + ago(r.last) + "</span>" : r.recent ? '<span class="status active">active</span>' : '<span class="status quiet">quiet · ' + ago(r.last) + "</span>"; } },
  ];
  table($("#peopletable"), PEOPLE_COLS, D.people, { sort: "commits", limit: 25 });

  // ── knowledge (areas) ────────────────────────────────────────────────────
  var AREA_COLS = [
    { k: "path", label: "Area", l: true, cls: "path", fmt: function (r) { return '<a href="#map" data-area="' + esc(r.path) + '">' + esc(r.path) + (r.path === "(root)" ? "" : "/") + "</a>"; } },
    HAS_LINES ? { k: "lines", label: "Lines", fmt: function (r) { return kloc(r.lines); } } : null,
    { k: "files", label: "Files", fmt: function (r) { return n(r.files); } },
    { k: "owner", label: "Main author", l: true, fmt: function (r) { var p = person(r.owner); return p ? avatar(p.name) + esc(p.name) + ' <span class="faint">' + pct(r.ownerShare) + "</span>" + (p.departed ? ' <span class="pill warn">left</span>' : "") : "—"; }, sort: function (r) { return pname(r.owner); } },
    { k: "busFactor", label: "Bus", fmt: function (r) { return r.busFactor <= 1 ? '<span style="color:var(--warn);font-weight:600">' + r.busFactor + "</span>" : r.busFactor; } },
    { k: "orphanShare", label: "Abandoned", fmt: function (r) { return r.orphanShare >= 0.01 ? bar(r.orphanShare, 1, "risk") + pct(r.orphanShare) : '<span class="faint">—</span>'; } },
    { k: "recent", label: "Commits (window)", fmt: function (r) { return n(r.recent); } },
    { k: "fixes", label: "Fixes", fmt: function (r) { return n(r.fixes); } },
    { k: "lastTouched", label: "Last change", fmt: function (r) { return ago(r.lastTouched); } },
  ].filter(Boolean);
  table($("#areatable"), AREA_COLS, D.areas, { sort: HAS_LINES ? "lines" : "files", limit: 20 });
  $("#areatable").addEventListener("click", function (ev) {
    var a = ev.target.closest("a[data-area]");
    if (!a) return;
    var p = a.getAttribute("data-area");
    mapState.path = p === "(root)" ? "" : p;
    $$("#mode button").forEach(function (x) { x.classList.toggle("on", x.getAttribute("data-m") === "owner"); });
    mapState.mode = "owner";
    drawMap();
  });

  // ── timeline ─────────────────────────────────────────────────────────────
  var range = "24";
  var tl = $("#timeline");
  function drawTimeline() {
    var months = act.months;
    if (range !== "all") months = months.slice(-Number(range));
    var W = tl.clientWidth || 1000, H = 260;
    var m = { l: 34, r: 34, t: 16, b: 26 };
    var iw = W - m.l - m.r, ih = H - m.t - m.b;
    tl.setAttribute("viewBox", "0 0 " + W + " " + H);
    tl.innerHTML = "";
    if (!months.length) return;
    var maxC = Math.max.apply(null, months.map(function (x) { return x.commits; }).concat([1]));
    var maxA = Math.max.apply(null, months.map(function (x) { return x.authors; }).concat([1]));
    var bw = iw / months.length;
    var g = svgEl("g", {});
    // grid + y axis
    var ticks = niceTicks(maxC, 4);
    ticks.forEach(function (v) {
      var y = m.t + ih - (v / ticks[ticks.length - 1]) * ih;
      g.appendChild(svgEl("line", { x1: m.l, x2: m.l + iw, y1: y, y2: y, class: "grid", stroke: "var(--line)" }));
      var t = svgEl("text", { x: m.l - 6, y: y + 3, "text-anchor": "end", class: "axis" });
      t.textContent = v >= 1000 ? (v / 1000) + "k" : v;
      t.setAttribute("style", "font-size:10.5px;fill:var(--faint)");
      g.appendChild(t);
    });
    var top = ticks[ticks.length - 1];
    var aTicks = niceTicks(maxA, 4);
    var aTop = aTicks[aTicks.length - 1];
    aTicks.forEach(function (v) {
      var y = m.t + ih - (v / aTop) * ih;
      var t = svgEl("text", { x: m.l + iw + 6, y: y + 3, "text-anchor": "start" });
      t.textContent = v;
      t.setAttribute("style", "font-size:10.5px;fill:var(--violet);opacity:.8");
      g.appendChild(t);
    });
    months.forEach(function (mo, k) {
      var x = m.l + k * bw;
      var h = (mo.commits / top) * ih;
      var r = svgEl("rect", { x: x + Math.min(1, bw * 0.15), y: m.t + ih - h, width: Math.max(0.5, bw - Math.min(2, bw * 0.3)), height: h, class: "bar", rx: Math.min(2, bw / 4) });
      r.__mo = mo;
      g.appendChild(r);
      if (mo.tags) g.appendChild(svgEl("line", { x1: x + bw / 2, x2: x + bw / 2, y1: m.t - 6, y2: m.t, class: "tagmark", stroke: "var(--blue)", "stroke-width": 2 }));
      var showLabel = months.length <= 30 ? k % 3 === 0 : mo.month.slice(5) === "01" && (months.length <= 120 || Number(mo.month.slice(0, 4)) % Math.ceil(months.length / 120) === 0);
      if (showLabel) {
        var t = svgEl("text", { x: x + bw / 2, y: H - 8, "text-anchor": "middle" });
        t.textContent = months.length <= 30 ? mo.month : mo.month.slice(0, 4);
        t.setAttribute("style", "font-size:10.5px;fill:var(--faint)");
        g.appendChild(t);
      }
    });
    var d = months.map(function (mo, k) { return (k ? "L" : "M") + (m.l + k * bw + bw / 2).toFixed(1) + " " + (m.t + ih - (mo.authors / aTop) * ih).toFixed(1); }).join(" ");
    g.appendChild(svgEl("path", { d: d, class: "authors", fill: "none", stroke: "var(--violet)", "stroke-width": 1.6 }));
    var hover = svgEl("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent" });
    g.appendChild(hover);
    tl.appendChild(g);
    hover.addEventListener("mousemove", function (ev) {
      var box = tl.getBoundingClientRect();
      var x = ((ev.clientX - box.left) / box.width) * W;
      var k = Math.max(0, Math.min(months.length - 1, Math.floor((x - m.l) / bw)));
      var mo = months[k];
      $$(".bar", tl).forEach(function (b, j) { b.classList.toggle("on", j === k); });
      showTip('<div class="p">' + mo.month + "</div>" + rows([["commits", n(mo.commits)], ["active people", n(mo.authors)], mo.tags ? ["release tags", n(mo.tags)] : null]), ev);
    });
    hover.addEventListener("mouseleave", function () { hideTip(); $$(".bar", tl).forEach(function (b) { b.classList.remove("on"); }); });
  }
  function niceTicks(max, count) {
    var step = Math.pow(10, Math.floor(Math.log10(max / count)));
    [1, 2, 2.5, 5, 10].some(function (m) { if (max / (step * m) <= count) { step *= m; return true; } return false; });
    var out = [];
    for (var v = 0; v <= max + step * 0.999; v += step) out.push(Math.round(v * 100) / 100);
    if (out.length < 2) out.push(step);
    return out;
  }
  $$("#range button").forEach(function (b) {
    b.onclick = function () {
      $$("#range button").forEach(function (x) { x.classList.toggle("on", x === b); });
      range = b.getAttribute("data-r");
      drawTimeline();
    };
  });
  var trendText = {
    accelerating: "<b>Accelerating.</b> " + act.last6 + " commits in the last 6 months vs " + act.prev6 + " in the 6 before.",
    steady: "<b>Steady.</b> " + act.last6 + " commits in the last 6 months vs " + act.prev6 + " in the 6 before.",
    slowing: "<b>Slowing.</b> " + act.last6 + " commits in the last 6 months vs " + act.prev6 + " in the 6 before.",
    dormant: "<b>Dormant.</b> No commits since " + date(T.last) + ".",
    new: "<b>New project.</b> Less than a year of history.",
  }[act.trend];
  $("#trend").innerHTML = trendText + " " + act.activeLast6 + " people active now, " + act.activePrev6 + " in the half-year before." +
    (act.drop ? ' <span style="color:var(--warn)">▲ ' + act.drop.month + ": activity halved (" + act.drop.before + "/month → " + act.drop.after + "/month). Did someone leave?</span>" : "") +
    (D.activity.years.length > 1 ? '<div style="margin-top:6px" class="faint">by year: ' + D.activity.years.slice(-12).map(function (y) { return y.year + " " + n(y.commits); }).join(" · ") + "</div>" : "");

  // ── firefighting & releases ──────────────────────────────────────────────
  var ff = D.firefighting;
  $("#firecard").innerHTML = "<h3>Reverts &amp; hotfixes</h3>" +
    '<div class="tf" style="margin-bottom:10px"><div class="big ' + (ff.verdict === "frequent" ? "risk" : ff.verdict === "normal" ? "ok" : "") + '" style="font-size:40px">' + ff.count + '</div><div class="muted">in ' + D.window.months + " months · " + ff.perMonth + " a month · " + ff.reverts + " revert" + (ff.reverts === 1 ? "" : "s") + "<br>" +
    (ff.verdict === "frequent" ? '<b style="color:var(--risk)">Frequent: the team doesn\'t trust its deploys.</b>' : ff.verdict === "normal" ? "Normal level." : "None: stable, or vague commit messages.") + "</div></div>" +
    ff.recent.map(function (x) { return '<div class="fire"><span class="d">' + date(x.time) + "</span><span>" + esc(x.subject) + "</span></div>"; }).join("");
  var rel = D.releases;
  $("#releasecard").innerHTML = "<h3>Releases</h3>" + (rel.count ? '<div class="kv">' +
    "<span>Release tags</span><span class=\"v\">" + n(rel.count) + "</span>" +
    "<span>In the last 12 months</span><span class=\"v\">" + rel.lastYear + "</span>" +
    "<span>Latest</span><span class=\"v\"><code>" + esc(rel.last.name) + "</code> " + ago(rel.last.time) + "</span>" +
    (rel.medianGapDays !== undefined ? "<span>Typical gap</span><span class=\"v\">" + rel.medianGapDays + " days</span>" : "") +
    "</div>" + '<div style="margin-top:12px">' + rel.recent.map(function (t) { return '<div class="fire"><span class="d">' + date(t.time) + "</span><span><code>" + esc(t.name) + "</code></span></div>"; }).join("") + "</div>" : '<div class="empty" style="padding:0">No version tags found.</div>');

  // ── coupling ─────────────────────────────────────────────────────────────
  $("#couplecard").innerHTML = D.coupling.length ? D.coupling.map(function (c) {
    var surprising = c.cross && !c.expected;
    return '<div class="couple"><div class="deg" style="color:var(--' + (surprising ? "warn" : "text") + ')">' + pct(c.degree) + '</div><div class="files"><div>' + fileLink(c.a, pathHtml(c.a, 120)) + "</div><div>" + fileLink(c.b, pathHtml(c.b, 120)) + '</div></div><div class="meta">' + c.shared + " shared commits" +
      (surprising ? ' <span class="pill warn">◇ across areas: hidden dependency?</span>' : c.expected ? ' <span class="pill">expected (tests / same name / CI)</span>' : ' <span class="pill">same area</span>') + "</div></div>";
  }).join("") : '<div class="empty">No strongly coupled file pairs in the last 24 months.</div>';

  // ── health ───────────────────────────────────────────────────────────────
  var ageMax = Math.max.apply(null, D.age.buckets.map(function (b) { return b.lines || b.files; }).concat([1]));
  var AGE_COLORS = ["#1d4ed8", "#3b82f6", "#60a5fa", "#93c5fd", "#bfdbfe", "#d6d3ce"];
  $("#agebars").innerHTML = HAS_LINES ? D.age.buckets.map(function (b, k) {
    return '<div class="agebar"><span>' + esc(b.label) + '</span><span class="track"><span style="width:' + ((b.lines / ageMax) * 100).toFixed(1) + "%;background:" + AGE_COLORS[k] + '"></span></span><span class="v">' + kloc(b.lines) + "</span></div>";
  }).join("") : '<div class="empty" style="padding:0">Needs line counts.</div>';
  $("#ageexplain").innerHTML = HAS_LINES ? "Lines of code by time since the file last changed. <b>" + pct(D.age.staleShare) + "</b> has not changed in over a year: either stable and done, or code nobody dares to touch." : "";
  var q = D.quality;
  $("#quality").innerHTML =
    "<span>Code changes that also touch tests</span><span class=\"v\" style=\"color:var(--" + (q.testTouch < 0.2 ? "warn" : "text") + ')">' + pct(q.testTouch) + "</span>" +
    (HAS_LINES ? "<span>Test code share of lines</span><span class=\"v\">" + pct(q.testLines) + "</span>" : "") +
    "<span>Bug-fix commits</span><span class=\"v\">" + pct(T.commits ? T.fixCommits / T.commits : 0) + "</span>" +
    "<span>Conventional commits</span><span class=\"v\">" + pct(q.conventional) + "</span>" +
    "<span>Vague messages (\"update\", \"wip\")</span><span class=\"v\" style=\"color:var(--" + (q.vague > 0.3 ? "warn" : "text") + ')">' + pct(q.vague) + "</span>" +
    "<span>Median files per commit</span><span class=\"v\">" + q.medianFiles + "</span>" +
    "<span>Huge commits (50+ files)</span><span class=\"v\">" + pct(q.large) + "</span>" +
    "<span>Merge workflow</span><span class=\"v\">" + (q.squash ? "squash" : T.merges ? "merge commits" : "linear") + "</span>";

  // ── nav highlight & resize ───────────────────────────────────────────────
  var links = $$("nav.toc a");
  var secs = SECTIONS.map(function (s) { return document.getElementById(s[0]); });
  window.addEventListener("scroll", function () {
    hideTip();
    var y = window.scrollY + 90, cur = 0;
    secs.forEach(function (s, k) { if (s && s.offsetTop <= y) cur = k; });
    links.forEach(function (a, k) { a.classList.toggle("on", k === cur); });
  }, { passive: true });
  var rt;
  window.addEventListener("resize", function () { clearTimeout(rt); rt = setTimeout(function () { drawMap(); drawTimeline(); }, 120); });
  drawMap();
  drawTimeline();
})();
