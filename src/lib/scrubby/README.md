# scrubby

scrubby cleans git repositories. It clears work in progress (staged, unstaged, untracked and ignored files, stashes) and deletes local branches whose remote branch is gone, either in one repository or across every repository below a directory. Each destructive step is previewed first and needs a confirmation.

It exists because the plain git commands for this (`git clean`, `git restore`, `git fetch --prune` plus a `grep gone | xargs git branch -D` pipeline) are easy to mistype and mostly irreversible.

## Requirements

`git` on `PATH`.

## Where things live

Optional config in `$XDG_CONFIG_HOME/scrubby/config.toml` (default `~/.config/scrubby/config.toml`): `remote`, `protected` (branch patterns that are never deleted), `roots` (directories `sweep` scans) and `max_depth`. Without it, defaults apply. scrubby keeps no other state.

## Usage

See `scrubby --help` (and `scrubby <command> --help`) for commands and options.
