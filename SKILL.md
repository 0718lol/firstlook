---
name: firstlook
description: Diagnose an unfamiliar codebase from its git history before reading code. Gives hotspots (change frequency × complexity), recency-weighted bug clusters, Avelino truck factor (historic and current), abandoned code, hidden change coupling, activity trend, releases and firefighting. Every verdict comes with evidence and the people to ask. Use it when onboarding to a repo, auditing a project, evaluating a dependency, planning a refactor, or deciding which files to read first.
---

# firstlook

Run `npx -y firstlook --md` inside the repository. That is the compact briefing for you. Other ways to run it:

- `npx -y firstlook <dir>` for a local repo or a subdirectory.
- `npx -y firstlook owner/repo` or a git URL for a remote. It is cloned without old file contents into a temp dir, which is deleted afterwards.
- `--json` for every number.
- `--html report.html` for an interactive report a human can open. Offer it when the user wants to explore.

## How to use the output

1. **At a glance** comes first, ordered by severity. Each line can carry three extras:
   - `evidence`: what the claim rests on.
   - `but`: another way to read it.
   - `ask`: people who know that code and are still active. Mention them when the user needs a human.
2. **Read the ◆ files first.** They are in both the hotspot list and the bug-cluster list, so they change constantly and keep getting fixed. Before editing one, look at its recent fix commits with `git log --oneline -- <file>`.
3. **Truck factor.** The historic value says how concentrated knowledge was. The *current* value counts only people active in the last 12 months.
   - If current is 0–1, or the top contributor has left, the code was inherited. Read commit messages and PRs instead of assuming someone can explain it.
4. **Abandoned code** means every author left and nobody active has touched it. It is fine to read but risky to change. Plan extra tests there.
5. **Hidden dependencies** in the coupling section are file pairs that change together across areas for no visible reason. When you edit one, check the other.
6. **Activity:**
   - `slowing` / `dormant`, or a halved month, means the team lost people or momentum. Check the `but` line, because releases may still be happening.
   - `frequent` firefighting means deploys are not trusted. Check the tests and CI before changing anything.
7. **Monorepos:** scope to one package with `npx -y firstlook packages/api` or `--path src`.

## Caveats

- Squash-merge workflows credit whoever merged. The report says so when it detects one.
- Bug and firefighting numbers depend on commit messages. When many messages are vague the report says the numbers are underestimates; an empty list is not a clean bill of health.
- Lockfiles, changelogs, generated and vendored code, bots and AI co-authors are excluded. Pass `--all-files` to keep the files.
- Departures are inferred from a gap in commits. Someone who now reviews but doesn't commit counts as "left".
