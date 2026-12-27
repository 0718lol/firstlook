# 🔦 firstlook

[![CI](https://github.com/0718lol/firstlook/actions/workflows/ci.yml/badge.svg)](https://github.com/0718lol/firstlook/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/firstlook)](https://www.npmjs.com/package/firstlook)
[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

> **The git history report to read before the code.** Churn hotspots, the files that keep breaking, bus factor, whether the project is accelerating or dying, and how often the team is firefighting, on one page, for any local repo or GitHub URL.
>
> 接手一个陌生代码库，先别急着打开文件。**firstlook** 读完 git 历史，一页告诉你该先读哪几个文件、谁最懂这份代码、项目是在加速还是在衰退。

```bash
npx firstlook              # the repo you're in
npx firstlook expressjs/express
```

Inspired by [*The Git Commands I Run Before Reading Any Code*](https://piechowski.io/post/git-commands-before-reading-code/). It is those five `git log` pipelines done properly:
- lockfiles, changelogs, generated code and bot commits are filtered out;
- files that no longer exist are dropped;
- name/email aliases are merged;
- the churn × bug-fix intersection is computed for you.

```text
  firstlook expressjs/express
  5,701 commits · 387 contributors · 2009-06-26 → 2026-11-02 (last commit 2mo ago)

  at a glance
    ◆ read first: lib/response.js (+2 more high-churn + high-bug files)
    ▲ bus factor 1: visionmedia wrote 62% of commits, and hasn't committed in 6 months
    ✔ steady: 40 commits in the last 6 months vs 49 before
    ✔ 1 revert / hotfix in 12 months: normal

  1 What changes the most  Dec 2025 → Dec 2026
    commits fixes authors  last      file
          9     2       9  3mo ago   lib/response.js ◆
          9     1       7  2mo ago   Readme.md
          5     2       5  3mo ago   lib/request.js ◆
          3     2       3  3mo ago   test/res.send.js ◆
    …

  2 Where bugs cluster  files touched by fix/bug commits · 10% of all commits are fixes
    ◆ high churn + high bugs: keeps breaking, keeps getting patched, never really fixed
      lib/response.js 9 commits, 2 fixes, 9 authors
      lib/request.js 5 commits, 2 fixes, 5 authors

  3 Who built this  387 people ever · 17 active in the last 6 months
                                all time                     last 6 months
    visionmedia                 ████████████          62%    — last 12.8y ago
    Douglas Christopher Wilson  ████                  21%    — last 3.2y ago
    Ulises Gascon               █                      1%   11% (2)
    …
    ▲ the top contributor is gone: the people who built it are not the ones maintaining it

  4 Is it accelerating or dying  commits per month
    2025-01 ▅██▂▅▃▄▃▁▃▅▅▇▆▃▂▃▄▃▃▅▅▂  2026-12  peak 17/month
    by year: 2017 188 · 2018 63 · 2019 59 · 2020 38 · 2021 44 · 2022 110 · 2023 30 · 2024 129 · 2025 101 · 2026 80
    ▲ 2025-04: activity halved (14/month → 6/month). Did someone leave?

  5 How often is the team firefighting  reverts, hotfixes, rollbacks
    1 in 12 months (0.1/month)
```

## Usage

```bash
npx firstlook                      # current repo; run it from src/ to scope it
npx firstlook packages/api         # a subdirectory of a monorepo
npx firstlook owner/repo           # GitHub shorthand; also full https / ssh URLs, gitlab.com/…, codeberg.org/…
npx firstlook --months 6 --top 20  # shorter window, longer lists
npx firstlook --path src --path lib
npx firstlook --json               # everything, machine-readable
```

Remote repos are cloned with `--filter=blob:none --bare`, so you get the full history and trees but no file contents. That is a few MB even for big projects. The clone goes to a temp dir and is deleted afterwards. Requires git and Node.js ≥ 22.18. Zero dependencies.

## What each section means

| # | Question | How | Read it as |
|---|---|---|---|
| 1 | What changes the most? | commits per file in the window, human commits only, files that still exist | the top file is usually the one people warn you about. Many commits from `(one author)` means one person owns it |
| 2 | Where do bugs cluster? | the same, for commits saying fix / bug / crash / regression / hotfix (not "fix typo", `docs:` or `chore:`) | **◆ = in both lists**: keeps breaking, keeps getting patched. Read these first |
| 3 | Who built this? | commits per person, all time and last 6 months, aliases merged, bots excluded | bus factor = how many people wrote half the commits. ▲ when the top contributor has left |
| 4 | Accelerating or dying? | commits per month (24-month sparkline, yearly totals) | last 6 vs previous 6 months; flags any month where the 3-month average halved |
| 5 | Firefighting? | reverts, hotfixes, rollbacks in the window | ≥ 2/month means the team doesn't trust its deploys. Zero means stable, or vague commit messages |

A repo with no commits in 6 months is still analysed: the windows end at its last commit.

Caveats: squash-merge workflows credit the merger, and the report says so when it detects one. Sections 2 and 5 depend on commit-message discipline.

## More from 0718lol

- **[wormcheck](https://github.com/0718lol/wormcheck)**: are any known-malicious npm/PyPI versions installed on this machine?
- **[stealable](https://github.com/0718lol/stealable)**: what could malware steal from your dev machine?
- **[perm-slim](https://github.com/0718lol/perm-slim)** · **[tokenpenny](https://github.com/0718lol/tokenpenny)** · **[skill-slim](https://github.com/0718lol/skill-slim)**

## 中文说明

**firstlook** 把"读代码前先跑的五条 git 命令"做成一页报告：

1. **改得最多的文件**：自动排除 lockfile、CHANGELOG、生成代码、机器人提交和已删除的文件。
2. **bug 集中的文件**：取修复类提交改动过的文件，和第 1 项求交集，用 ◆ 标出"改得多、修得也多"的高危文件，这些最该先读。
3. **谁写的**：分别统计全部历史和最近 6 个月的贡献占比，给出 bus factor。头号贡献者已经半年没提交时会特别提示。
4. **项目在加速还是衰退**：按月画提交曲线，对比最近 6 个月和之前 6 个月，并标出活跃度突然腰斩的月份。
5. **救火频率**：统计 revert、hotfix、rollback 的次数。

可以分析本地仓库或子目录，也可以直接给 `owner/repo` 或 git URL。远程仓库只克隆历史、不下载文件内容，用完自动删除。

## License

MIT
