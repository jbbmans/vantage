# Deployment and handoff: the platform redesign

_What a person taking over Vantage after the redesign needs: the order to merge it in, what an upgrade does, what to
do afterwards, how to keep the documents true, and where everything is recorded. The deployment itself is unchanged:
[deploy-mcen.md](../deploy-mcen.md), [deploy-render.md](../deploy-render.md) and [operations.md](../operations.md)
still hold. Written on 2026-12-15._

## 1. Merge the pull requests in order

The open pull requests are stacked: each is built on the one before it, so merge them in this order, each once the one
before it is in.

| Order | Pull requests | What they bring |
|---|---|---|
| 1 | #186 to #191 | Part 5: the writing page's name, Statistics as Analysis's By month view, and one component each for unit roles, units and teams, invitations and join codes, and a unit's access log. |
| 2 | #192 to #197 | Part 6: the manual, its eighteen chapters, its pictures and its PDF. |
| 3 | #198 | Invented people and an invented command in every sample, fixture and placeholder. |
| 4 | #199 | The permissions document, drawn from the code. |
| 5 | #200 | This handoff, the security assessment, the removed and consolidated features, and the limitations. |
| 6 | The readiness gate's pull request | The gate run on the candidate, with its test results. |

Two checks fail on these pull requests by design. **Commit identity** fails because the commits are not made under
the repository owner's name; to put them under your own name before merging, run
`git rebase origin/main --exec "git commit --amend --reset-author --no-edit"` on the branch, then
`git push --force-with-lease`. A branch that has had `main` merged into it cannot be rebased this way: it meets the
same conflicts again. Put its commits under your name where they stand instead, which changes no file, then push with
`--force-with-lease`:

```sh
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --env-filter '
  GIT_AUTHOR_NAME="$(git config user.name)"; GIT_AUTHOR_EMAIL="$(git config user.email)"
  GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME"; GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
  export GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
' origin/main..HEAD
```

Do this before a squash merge as well: GitHub names the other authors of the commits it joins as co-authors, and the
check refuses that line on `main`.
**HawkScan** failed because StackHawk refuses the scan: the plan for this repository has
expired (402 Payment Required). It now runs only where the repository variable `VANTAGE_HAWKSCAN` is `true`, and the
free OWASP ZAP scan (`.github/workflows/zap.yml`) is the dynamic scan.

## 2. What an upgrade does

The redesign adds five migrations. Each adds tables (and, for the first, triggers) and changes no row already written.

| Migration | What it adds |
|---|---|
| `051_diagnosis_feedback` | What people say about a diagnosis's recommendations, kept as given and inside its Unit Instance (ADR-0073). |
| `052_setting_drafts` | Changes drafted in either console and published later (ADR-0075). |
| `053_demo_instances` | Demonstration instances and the people in them (ADR-0076). |
| `054_welcome_messages` | Each Unit Instance's welcome message, kept apart from its settings (ADR-0077). |
| `055_brand_marks` | The marks uploaded for the service and each Unit Instance (ADR-0078). |

There is no new environment variable, dependency or service, and the process is the same: one Node server over
SQLite. To upgrade:

1. Take a backup off the host first, as [operations.md](../operations.md#backups) describes. The copy the start keeps
   (below) is for undoing an upgrade on this host and does not replace it.
2. Deploy the new build and start it. Before it migrates anything, the start keeps a checked, owner-only copy of the
   database as the last build left it, and stops with nothing migrated if the copy cannot be made or does not check
   out ([operations.md, Upgrades](../operations.md#upgrades)).
3. In the Vantage Administrator console, open **Database → Schema upgrades** and check that 051 to 055 are listed and
   verified, with no rows lost.

To undo the upgrade, stop the service and restore that copy with the previous build, as operations.md describes.

## 3. After the upgrade

Every new setting starts empty or following Vantage's own choice, so nothing looks or works differently for anyone
until an administrator chooses.

**A Vantage Administrator** may, in the Vantage Administrator console:

- write the sign-in message (**Settings**, under Configuration);
- choose the service's palette, density, text size and mark (**Branding**, under Configuration);
- turn modules off for every Unit Instance that follows the service, and set the order of the menu's groups
  (**Modules**, under Configuration);
- lay out Today for everyone whose Unit Instance has not (**Dashboard layout**, under Configuration);
- make a demonstration instance and add people to it (**Demonstration**).

**A Unit Manager** may, in the Unit Manager console:

- write the Unit Instance's welcome message (**Settings**, under Configuration);
- brand the Unit Instance, choose its modules and lay out Today for its members (**Branding**, **Modules** and
  **Dashboard layout**, under Configuration);
- invite people and make join codes for any unit (**Invitations**, under People and units);
- read what people said about the diagnoser's recommendations, and put a correction on file as the command's guidance
  (**Case guidance**).

Settings in either console can be saved at once, or held with **Save as draft** where it is offered and put in force
together from the bar that appears (**Preview**, **Publish**, **Discard**). Any change the reader may undo can be put
back from its history (**Put back**).

**Everyone** finds the manual under **Help → Manual**, a chapter at a time, and can download the whole of it as a PDF.

## 4. Keep the documents true

| When you change | Do this | What fails until you do |
|---|---|---|
| A screen the manual pictures | `npm run build && npm run manual:screens`, then commit the new pictures | Nothing: look at the pictures |
| A menu label or a Settings section the manual names | Change the chapter in `shared/manual/chapters/` | `tests/server/manual.test.ts` |
| A permission, a role or a privileged route | `node scripts/permissions-doc.ts --write` | `tests/server/permissionsDoc.test.ts` |
| The readiness gate's register | `node scripts/readiness-gate.ts --write` | `tests/server/readinessGate.test.ts` |
| A sample, fixture or example | Name an invented person | `tests/server/samplePeople.test.ts` |
| A release that ships | `node scripts/database-fixtures.ts freeze <ref>`, once | Nothing: the next migration is then tested against it |

## 5. Where things are recorded

| What | Where |
|---|---|
| The specification's plan, and what landed for each part | [REDESIGN_PLAN.md](../product/REDESIGN_PLAN.md) |
| The decisions | [ADR-0073](ADR/0073-diagnosis-confidence-actions-and-feedback.md) to [ADR-0082](ADR/0082-the-manual.md) |
| Every permission, role and privileged route | [PERMISSIONS.md](../security/PERMISSIONS.md) |
| The security assessment | [REDESIGN_ASSESSMENT.md](../security/REDESIGN_ASSESSMENT.md) |
| Each static-analysis result and what was done about it | [STATIC_ANALYSIS.md](../security/STATIC_ANALYSIS.md) |
| The dynamic scan, how it runs and what it found | [DYNAMIC_SCAN.md](../security/DYNAMIC_SCAN.md) |
| What was removed or consolidated | [REMOVED_AND_CONSOLIDATED.md](../product/REMOVED_AND_CONSOLIDATED.md) |
| What remains | [LIMITATIONS.md](../product/LIMITATIONS.md) |
| The automated test results | [READINESS_GATE.md](READINESS_GATE.md) |
| The SOP | The manual under Help, written in `shared/manual/` |
| How the writer writes | [NARRATIVE_WRITER.md](../product/NARRATIVE_WRITER.md) |
| The security model as a whole | [security.md](../security.md) |

## 6. Decisions

Decided by the owner on 2026-12-15: the repository is made private (its visibility is a setting only the owner
changes); people outside the organization are offered the synthetic demonstration site; a counseling's review stays the
Marine's; and who approves a support reset of an account that holds authority is left to MCEN's answer to I-31.

Still open:

1. Whether AI may draft evaluation text where a deployment has it on.
2. Whether the manual is also wanted as a Word file.
3. Whether Microsoft 365 mailbox connections are wanted on MCEN (I-22).
4. The items the readiness gate lists as waiting on owners outside the code, starting with the decision to operate on
   MCEN.
