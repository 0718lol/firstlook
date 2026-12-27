---
name: firstlook
description: Diagnose an unfamiliar codebase from its git history before reading code. Covers churn hotspots, files that keep getting bug fixes, bus factor (all time vs. last 6 months), activity trend and revert/hotfix frequency. Use when onboarding to a repo, auditing a project, evaluating a dependency, or deciding which files to read first.
---

# firstlook

Run `npx -y firstlook` inside the repository. You can also point it at a directory, or at a remote with `npx -y firstlook owner/repo` or a git URL. A remote is cloned with history only (no file contents) into a temp dir, and the temp dir is deleted afterwards.

## How to use the output

1. Read the `◆` files first: they are both high-churn and high-bug, which makes them the riskiest code. Open them before anything else and look at the recent fix commits (`git log --oneline -- <file>`).
2. Check the bus factor. Pay attention when the top contributor has left (`hasn't committed in 6 months`), or when one person wrote 60% or more. Knowledge then lives with them, so read their commit messages and PRs.
3. Read the trend:
   - `slowing` / `dormant` or a "halved" month means the team lost people or momentum.
   - `frequent` firefighting means deploys are not trusted. Check the tests and CI before changing anything.
4. In a monorepo, scope to one package: `npx -y firstlook packages/api` or `--path src`.
5. Use `--json` for structured data, `--months 6` for a shorter window, `--top 20` for longer lists.

## Caveats

- Squash-merge workflows attribute commits to whoever merged. The report says so when it detects this.
- The bug and firefighting lists depend on commit messages. "update stuff" repos produce empty lists, which is not a clean bill of health.
- Lockfiles, changelogs, generated/vendored code and bot commits are excluded. Use `--all-files` to keep files that would otherwise be filtered out.
