# 🔦 firstlook

[![CI](https://github.com/0718lol/firstlook/actions/workflows/ci.yml/badge.svg)](https://github.com/0718lol/firstlook/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/firstlook)](https://www.npmjs.com/package/firstlook)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

> **The git history report to read before the code.** Which files to read first, who still knows what, what nobody understands any more, what secretly changes together, and whether the project is accelerating or dying. Every verdict comes with its evidence and the person to ask. One command, any local repo or GitHub URL, as a terminal page or a single-file interactive HTML report.
>
> 接手陌生代码库的第一份体检报告：零安装、几十秒出结果，每条结论都附证据和该去问的人。[中文说明 ↓](#中文说明)

```bash
npx firstlook                          # the repo you're in
npx firstlook facebook/react --open    # any GitHub repo, as an interactive report
```

![firstlook HTML report for facebook/react: verdicts with evidence](https://raw.githubusercontent.com/0718lol/firstlook/main/docs/overview.jpg)

![Hotspot map: every file sized by lines, coloured by change frequency; hovering a file draws the files it changes together with](https://raw.githubusercontent.com/0718lol/firstlook/main/docs/hotspot-map.jpg)

## Why another git-stats tool

[*The Git Commands I Run Before Reading Any Code*](https://piechowski.io/post/git-commands-before-reading-code/) hit 2,300 points on Hacker News. The tools around it fall into four groups, and none of them gives a newcomer a verdict:

| | Examples | What's missing |
|---|---|---|
| Stats and vanity | git-quick-stats, onefetch, git-who, git-fame | They rank people by commits. No risk, no hotspots, no conclusions |
| The right methods, hard to use | code-maat, hercules, Truck-Factor | You need a JVM, TensorFlow or a hand-made log format. CSV output, slow on big repos; hercules is unmaintained |
| Pretty pictures | Gource, git-truck, repo-visualizer | Animation or a local server. Nothing you can attach to an issue, nothing that tells you what to do |
| Commercial | CodeScene | It's the reference for hotspots and knowledge loss. It's paid, needs project setup, and you mark departed developers by hand |

firstlook takes the methods that research and CodeScene validated, infers everything it can from history, and runs in seconds with no setup:

| | firstlook | the 5 shell commands | git-truck | code-maat | CodeScene |
|---|:-:|:-:|:-:|:-:|:-:|
| Zero install (`npx`), remote URL | ✅ | ✅ (local only) | ✅ | ❌ JVM | ❌ |
| Hotspots = change frequency × complexity | ✅ | ❌ raw counts | ❌ | ✅ (manual join) | ✅ |
| Recency-weighted bug clusters (Bugspots) | ✅ | ❌ | ❌ | ❌ | ✅ (Jira) |
| Avelino truck factor, historic **and** current | ✅ | ❌ | ✅ historic | ❌ | ✅ |
| Abandoned code, with departures **inferred** | ✅ | ❌ | ❌ | ❌ | ✅ manual |
| Change coupling, expected vs hidden | ✅ | ❌ | ❌ | ✅ | ✅ |
| Verdicts with evidence and who to ask | ✅ | ❌ | ❌ | ❌ | partly |
| Noise filter (lockfiles, generated, bots, AI co-authors) | ✅ | ❌ | partly | ❌ | ✅ |
| Aliases, renames, `Co-authored-by` | ✅ | ❌ | partly | ❌ | ✅ |
| Single-file HTML you can email or attach | ✅ | — | ❌ server | ❌ | ❌ |
| Markdown / JSON for PRs, CI and AI agents | ✅ | — | ❌ | CSV | API |

## The HTML report

`firstlook --html` (or `--open`) writes one self-contained file: no CDN, no network, opens from `file://`.

- **At a glance**: risks first, each with *evidence*, a *but* (another way to read it) and *ask* (people who know the code and are still around).
- **Hotspot map**: a squarified, nested treemap of every file at HEAD, sized by lines. Colour it by **churn, bug fixes, code age, knowledge owner or abandoned code**. Click a folder to zoom, use breadcrumbs to go back, search for a file, hide tests or generated files. **Hover a file to draw lines to the files it changes together with.** Click a file to open it on GitHub, GitLab, Codeberg or Bitbucket.
- **Where to look first**: sortable tables (most changed / bug clusters / all files) with a hotspot score, and the ◆ files that are in both lists.
- **People**: truck factor (historic and current), then and now, and a contributor table with 3-year sparklines and active / quiet / left status.
- **Knowledge**: each area's main author by degree of authorship, bus factor and abandoned share. Click an area to see it on the map.
- **Activity**: commits per month, active people, and release tags as ticks. Switch between 24 months, 5 years and all; the month where activity halved is flagged.
- Firefighting, releases, change coupling, code age, engineering habits, and the full methodology.
- Light and dark themes. React's 7,000 files produce a 1.3 MB file that renders in well under a second.

Example outputs (download and open in a browser): [facebook/react](https://github.com/0718lol/firstlook/blob/main/docs/firstlook-facebook-react.html) · [expressjs/express](https://github.com/0718lol/firstlook/blob/main/docs/firstlook-expressjs-express.html).

## Terminal

```text
  firstlook expressjs/express
  5,701 commits · 393 contributors · 23k lines (JavaScript 100%) · 2009-06-26 → 2026-11-02

  at a glance
    ▲ Read first: lib/response.js. 9 commits and 2 bug fixes in 12 months (+2 more files that keep breaking)
      ask Sebastian Beltran (most active on it lately)
    ▲ Truck factor 2: visionmedia and Douglas Christopher Wilson hold most of the knowledge (both have left)
    ▲ The original authors are gone: 98% of files were mainly written by people with no commit in 12 months; today's maintainers inherited them
    ▲ 32% of the code is abandoned: its authors left and nobody still active has touched it (150 files)
      but: old, finished code can be fine; it matters when you need to change it
    ✔ Steady: 40 commits in the last 6 months vs 49 before, 18 active people
    ✔ 1 revert / hotfix in 12 months: normal

  1 What changes the most  Dec 2025 → Dec 2026 · ranked by commits × size
    commits fixes authors  lines  last      file
          9     2      10   1.1k  3mo ago   lib/response.js ◆
          5     2       7    527  3mo ago   lib/request.js ◆
          3     2       4    635  3mo ago   test/res.send.js ◆
    …
  3 Who built this  393 people · 18 active in the last 6 months
                                all time               last 6 mo   knows
    visionmedia                 ██████████        62%  left, last 12.8y ago  125 files
    Douglas Christopher Wilson  ███               20%  left, last 3.2y ago  77 files
    Ulises Gascon               █                  1%    9% (2)    4 files
    …
    truck factor 2 (Avelino et al.): remove visionmedia, Douglas Christopher Wilson and 80% of 210 files have nobody who knows them

  5 Is it accelerating or dying  commits per month, last 24 months
    commits 2025-01 ▅██▂▅▃▄▃▁▃▅▅▇▆▃▂▃▄▃▃▅▅▂  2026-12  peak 17/month
    people          █▇▆▄▆▃▄▃▂▁▄▃██▄▁▃▆▂▂▆█▁   peak 10 active
    ▲ 2025-04: activity halved (14/month → 6/month). Did someone leave?
    releases: 3 in the last 12 months · last v5.3.0 3mo ago · typically every 25 days
```

Sections: hotspots · bug clusters · people and truck factor · who knows which part · activity and releases · firefighting · change coupling · health signals.

## Usage

```bash
npx firstlook                        # current repo; run it from src/ to scope it
npx firstlook packages/api           # a subdirectory of a monorepo
npx firstlook owner/repo             # GitHub shorthand; also https / ssh URLs, gitlab.com/…, codeberg.org/…
npx firstlook --html report.html     # interactive single-file report (default name: firstlook-<repo>.html)
npx firstlook --open                 # write it and open it in the browser
npx firstlook --md > FIRSTLOOK.md    # Markdown for a PR, a wiki page or an AI agent
npx firstlook --json                 # everything, machine-readable
npx firstlook --months 6 --top 20    # shorter window, longer lists
npx firstlook --path src --path lib  # only these paths
npx firstlook --no-lines             # skip line counts on huge repos
```

Exit codes: `0` OK, `1` runtime error (not a repo, clone failed), `2` usage error.

**Remote repos** are cloned twice in parallel into a temp dir that is deleted afterwards: a blobless bare clone for the full history (commits and trees, no old file contents), and a depth-1 clone of HEAD for line counts. Tags that live on release branches are fetched as commits only. Requires git and Node.js ≥ 20. Zero dependencies.

### Speed

Wall time including the clone, on a laptop over a proxy:

| Repo | Commits | Lines at HEAD | Time | Peak memory |
|---|--:|--:|--:|--:|
| expressjs/express | 5.7k | 23k | 3–4 s | 115 MB |
| facebook/react | 19k (+2.6k merges) | 1.0M | 15 s | 230 MB |
| rails/rails | 75k (+28k merges) | 779k | 42 s | 330 MB |

Local repos skip the clone. Nothing runs `git blame`, which is why blame-based tools take minutes to days on the same repos.

## How the numbers are computed

| Metric | Method | Source |
|---|---|---|
| Hotspot score | commits in the window × log(indentation complexity), each normalised to the repo maximum | Tornhill, *Your Code as a Crime Scene*; [CodeScene](https://codescene.io/docs/guides/technical/hotspots.html); Nagappan & Ball, ICSE 2005 (relative churn) |
| Bug clusters | each fix commit weighs 1 / (1 + e<sup>−12t+12</sup>), t = position in the repo's lifetime | [Bugspots](https://github.com/igrigorik/bugspots) (Google) |
| Bug fix | `fix / bug / crash / regression / hotfix / leak…` with word boundaries (`debugger` is not a bug), not typo / lint / format / `docs:` / `chore:` | |
| Degree of authorship | DOA = 3.293 + 1.098·FA + 0.164·DL − 0.321·ln(1 + AC); authors have normalised DOA ≥ 0.75 and DOA ≥ 3.293 | [Avelino et al., ICPC 2016](https://arxiv.org/abs/1604.06766) |
| Truck factor | remove the top author until more than half the files have no author. *Current*: the same, counting only people with a commit in the last 12 months | Avelino et al. |
| Abandoned code | files whose DOA authors all left and that nobody still active ever touched, weighted by lines. Departures are inferred (no commit in 12 months) | CodeScene knowledge loss, without the manual setup |
| Change coupling | degree = shared commits / mean commits, over commits touching 2–30 files in 24 months; ≥ 3–5 shared, ≥ 30 %. Test ↔ code, same name, CI files and package manifests are *expected*; cross-area pairs without a reason are *hidden dependencies* | [code-maat](https://github.com/adamtornhill/code-maat); Zimmermann et al., TSE 2005 |
| Identities | same email or name merged; `Co-authored-by:` credits every co-author; bots and AI assistants dropped | |
| Noise | lockfiles, changelogs, release bookkeeping, generated / vendored / build output, translation catalogs. Docs are excluded from hotspots | |

A repo with no commits in 6 months is still analysed: the windows end at its last commit.

**Caveats.** Squash-merge workflows credit the merger, and the report says so when it detects one. Bug and firefighting numbers depend on commit messages; the report flags repos where too many messages are vague. firstlook describes code, not people: it is not a performance tool.

## For AI agents

`SKILL.md` is included in the package. `firstlook --md` gives an agent a compact briefing before it starts editing, and `--json` exposes every number.

## More from 0718lol

- **[wormcheck](https://github.com/0718lol/wormcheck)**: are any known-malicious npm/PyPI versions installed on this machine?
- **[stealable](https://github.com/0718lol/stealable)**: what could malware steal from your dev machine?
- **[perm-slim](https://github.com/0718lol/perm-slim)** · **[tokenpenny](https://github.com/0718lol/tokenpenny)** · **[skill-slim](https://github.com/0718lol/skill-slim)**

## 中文说明

**firstlook** 读一遍 git 历史，告诉你接手一个陌生代码库前最需要知道的事：

- **先读哪些文件**：hotspot 按“修改频率 × 缩进复杂度”排序；bug 热点用 Google Bugspots 的时间衰减评分，越近的修复权重越高。两份榜单都上榜的文件用 ◆ 标出，这些文件反复出问题、反复被修补。
- **谁还懂这份代码**：
  - 用 Avelino 等人的 DOA 算法算 truck factor，同时给出历史值和只算在职者的当前值；
  - 自动推断离职（12 个月没有提交），算出“没人懂了”的代码占比；
  - 每条结论都附上该去问的、仍然活跃的人。
- **隐性依赖**：变更耦合分析会过滤掉测试和实现、CI 文件、包清单这类预期内的耦合，只把跨模块、又说不出理由的耦合标出来。
- **项目状态**：活跃度趋势、腰斩月份、发布节奏、救火频率、测试覆盖习惯和提交信息质量。
- **每条结论附证据、反面解读和该问的人**，避免武断的判断。
- **单文件交互 HTML 报告**：
  - 可缩放的嵌套 treemap，能在修改频率、bug、代码年龄、知识归属、无人维护之间切换着色；
  - 悬停文件会画出和它一起改动的文件；
  - 另有时间线、人员表和区域知识表；
  - 支持深色模式，离线可开，可以直接发给同事或附在 issue 里。

安装零依赖，`npx firstlook owner/repo` 就能分析远程仓库：只克隆历史和当前版本的文件，用完自动删除。

## License

MIT
