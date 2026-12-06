import type { Command } from "commander";
import { c, say, table } from "../../shared/ui.ts";
import type { Deps } from "../cli.ts";
import { loadConfig } from "../config.ts";
import { Git } from "../git.ts";
import { tildify } from "../ops.ts";
import { summarize, type RepoSummary } from "../summary.ts";

interface Opts {
  repo?: string;
  fetch?: boolean;
}

const n = (value: number | undefined): string =>
  value === undefined
    ? c.gray("-")
    : value === 0
      ? c.gray("0")
      : c.yellow(String(value));

export const summaryRow = (path: string, s: RepoSummary): string[] => [
  c.bold(tildify(path)),
  n(s.staged),
  n(s.unstaged),
  n(s.untracked),
  n(s.ignored),
  n(s.stashes),
  n(s.gone),
  n(s.unpushed),
  s.busy ? c.red(s.busy) : s.conflicts > 0 ? c.red("conflicts") : "",
];

export const SUMMARY_HEADER = [
  "REPO",
  "STAGED",
  "UNSTAGED",
  "UNTRACKED",
  "IGNORED",
  "STASHES",
  "GONE",
  "UNPUSHED",
  "NOTE",
];

export const register = (program: Command, deps: Deps): void => {
  program
    .command("status")
    .description("Show what scrubby could clear in a repository (read only)")
    .option(
      "-C, --repo <path>",
      "repository to look at (default: current directory)",
    )
    .option(
      "--fetch",
      "run `git fetch --prune` first for an up to date GONE count",
    )
    .addHelpText(
      "after",
      `
Counts staged, unstaged, untracked and ignored files, stashes, branches gone from the remote
and branches never pushed. Nothing is changed; without --fetch no network is used, so GONE
reflects the remote as last fetched.
`,
    )
    .action((opts: Opts) => {
      const git = Git.open(opts.repo ?? process.cwd(), deps.exec);
      const summary = summarize(git, loadConfig(), Boolean(opts.fetch));
      table(SUMMARY_HEADER, [summaryRow(git.root, summary)]);
      say();
    });
};
