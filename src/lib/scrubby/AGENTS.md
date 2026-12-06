# scrubby

Notes for working in `src/lib/scrubby/`. Read before touching the tool, and read the `safety` skill: this tool discards user work.

`scrubby` cleans git repositories. Entry: `src/tools/scrubby.ts` (thin). User docs: `scrubby --help` and per-command `--help`; `README.md` here is a short intro only.

## Layout

- `git.ts`: `Git` wraps the `git` CLI for one repository over an injectable `Exec` (`execGit` by default, always `git -C <root> <args>`, args arrays only). `Git.open` fails closed: not a repository, bare, `/` and `$HOME` itself are refused.
- `inspect.ts`: pure parsing and classification (`parseStatus`, `parseBranches`, `classifyBranches`, `inScope`). No I/O.
- `work.ts`: `snapshotWork` / `planWork` / `applyWork` for `scrubby work`. `branches.ts`: `inspectBranches` / `applyBranches`. `summary.ts`: read-only counts for `status` and `sweep`. `discover.ts`: repository discovery for `sweep`. `config.ts`: optional `config.toml`. `ops.ts`: confirmation, previews, shared flags.
- `commands/*.ts`: one `register(program, deps)` per subcommand. `Deps = { prompts, isInteractive, exec }`.
- Tests use real git in a sandbox (`test-harness.ts`: `makeRepo` makes a clone plus a bare origin; git config is isolated with `GIT_CONFIG_GLOBAL=/dev/null`). Pure modules are tested with canned output.

## Invariants (keep)

- scrubby never calls `rm`/`unlink`; everything destructive is a git command, so `safeRemove` does not apply. The guardrails are these invariants instead.
- Always preview, then ask. `--dry-run` has no side effects. Without `--yes` and without a TTY every destructive command refuses.
- `work`: `--everything` is staged + unstaged + untracked. Ignored files and stashes are always opt-in. `git clean` is only ever given an explicit list of paths and never `-x`. Submodules are skipped. Refuses mid merge/rebase/cherry-pick/revert/bisect and with conflicts. `--path` must be repo-relative, no `..`, no leading `-`.
- `branches`: never deletes the current branch, the default branch, branches checked out in any worktree, or protected patterns. Deletion is `git branch -D`; the sha is printed with a restore command. "Gone" means the upstream is gone after `git fetch --prune`. Never-pushed branches are indistinguishable from branches pushed without tracking and deleted later, so they are kept unless `--include-unpushed`.
- `sweep`: one confirmation for the whole plan, one repository at a time, failures are reported and skipped (exit code 1), the rest continue. No interactive per-file picking.
- macOS: `/var` is `/private/var`; `Git.open` resolves through `realpath`.

## Backlog

Prune stale worktrees, prune dead remote-tracking refs, `git gc`, a `--backup` that stashes before discarding.
