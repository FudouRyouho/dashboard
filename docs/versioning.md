# Versioning

## Overview

Versions exist at two independent levels:

| Level                  | Meaning                                    | Source of truth                 | Changes when                              |
| ---------------------- | ------------------------------------------ | ------------------------------- | ----------------------------------------- |
| Package, app or client | Its own maturity                           | `version` in its `package.json` | A release consumes its pending changesets |
| Monorepo               | A named snapshot of which versions coexist | Git tag `vX.Y.Z`                | A monorepo milestone closes               |

An unfinished client never blocks a monorepo release, and a monorepo release makes no promise about a client unless its milestone says so.

Internal dependencies use `workspace:*`, so every package always runs against the current source of the others. A package version communicates maturity; it does not guarantee compatibility. Compatibility is protected by `@dashboard/contracts`, the typecheck and the tests.

## Choosing the bump

| Package version     | `patch`                    | `minor`                                | `major`              |
| ------------------- | -------------------------- | -------------------------------------- | -------------------- |
| `0.0.x`             | Any change                 | First stable promise: moves to `0.1.0` | Not used             |
| `0.x`, from `0.1.0` | Compatible fix or addition | Breaking change or milestone goal      | Reserved for `1.0.0` |

When a package is released, Changesets also gives a `patch` to the packages that depend on it, directly or transitively. That records which source they now run against; it is not a promise of new behavior.

A breaking change in `@dashboard/contracts` must adapt its dependents in the same pull request.

## Recording a change

Every pull request that touches a package includes a changeset:

```bash
pnpm changeset          # choose packages, bump and summary
pnpm changeset --empty  # the change does not deserve a release (tests, docs, tooling)
```

CI runs `pnpm changeset:check` on pull requests and fails when any changed package is not named in a changeset. An empty changeset waives the check for the whole pull request, so use it only when no change deserves a release. To check locally against `master`, commit first and run:

```bash
pnpm changeset:check
```

Never edit `version` or a package `CHANGELOG.md` by hand; both are generated.

## Releasing

1. Confirm that the milestone exit criteria are met.
2. Create a `release/<version>` branch. CI skips the changeset check there, because the next step consumes the changesets.
3. Run `pnpm changeset version` and review the versions and changelogs.
4. Merge the pull request.
5. For a monorepo release, tag that commit on `master` as `vX.Y.Z` and publish release notes that list the version of every package and its known limits.

A client or package milestone ends at step 4 and creates no monorepo tag.

## Milestones

- A milestone is a release: one sentence as its goal, plus verifiable exit criteria.
- Only one milestone is active at a time.
- An issue enters a milestone only if it serves that sentence. Everything else goes to the backlog.
- Work discovered along the way enters only if it blocks the release.

| Milestone            | Goal                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| `v0.0.2`             | Baseline: an honest snapshot of what exists today, with no new features                         |
| `v0.1.0`             | Reliable backend: contracts, persistence, tasks, integrations and server. No client is included |
| `client-react 0.1.0` | The React client shows real data instead of mocks                                               |

## See Also

- [Technical decisions](decisions.md)
- [Testing guide](TESTING.md)
