import type { Command } from "commander";
import { CliError } from "../../shared/errors.ts";
import { c, hint, ok, say, table } from "../../shared/ui.ts";
import { applyBranches, inspectBranches } from "../branches.ts";
import type { Deps } from "../cli.ts";
import { loadConfig } from "../config.ts";
import { Git } from "../git.ts";
import {
  branchLabel,
  confirmAction,
  dryRunNote,
  kindPill,
  plural,
  printSkipped,
  tildify,
} from "../ops.ts";

interface Opts {
  repo?: string;
  all?: boolean;
  includeUnpushed?: boolean;
  merged?: boolean;
  fetch: boolean;
  yes?: boolean;
  dryRun?: boolean;
}

export const register = (program: Command, deps: Deps): void => {
  program
    .command("branches")
    .description("Delete local branches that no longer exist on the remote")
    .option(
      "-C, --repo <path>",
      "repository to clean (default: current directory)",
    )
    .option("-a, --all", "delete every candidate without picking")
    .option(
      "--include-unpushed",
      "also offer branches that were never pushed (their commits exist nowhere else)",
    )
    .option(
      "--merged",
      "also offer branches already merged into the default branch",
    )
    .option(
      "--no-fetch",
      "do not run `git fetch --prune` first (uses refs as last fetched)",
    )
    .option("-y, --yes", "don't ask for confirmation")
    .option("-n, --dry-run", "show what would be deleted, change nothing")
    .addHelpText(
      "after",
      `
First runs \`git fetch --prune\` so the remote's current state is known. A branch is "gone" when
its upstream branch was deleted on the remote. Branches that were never pushed are listed but
kept unless --include-unpushed is given, because git cannot tell them from branches that were
pushed without tracking and deleted later.
Never deleted: the current branch, the default branch, branches checked out in another worktree,
and branches matching the protected list (default: main, master, develop, trunk, release/*;
set \`protected\` in the config file).
Branches are deleted with -D (squash-merged branches look unmerged to git). The sha of each
deleted branch is printed; restore one with \`git branch <name> <sha>\`.
Without --yes it asks first; without a terminal it refuses.
`,
    )
    .action(async (opts: Opts) => {
      const config = loadConfig();
      const git = Git.open(opts.repo ?? process.cwd(), deps.exec);
      const report = inspectBranches(git, config, {
        includeUnpushed: Boolean(opts.includeUnpushed),
        merged: Boolean(opts.merged),
        fetch: opts.fetch,
      });
      say(`📁 ${c.bold(tildify(git.root))}`);
      printSkipped(report.skipped);
      if (report.unpushedHidden > 0) {
        hint(
          `${plural(report.unpushedHidden, "never-pushed branch")} kept (use --include-unpushed to offer them)`,
        );
      }
      if (report.candidates.length === 0) {
        ok("No branches to delete");
        return;
      }
      table(
        ["BRANCH", "STATE", "SHA", "LAST COMMIT"],
        report.candidates.map((b) => [
          c.bold(b.name),
          kindPill(b),
          b.sha,
          `${b.date} ${c.dim(b.subject.slice(0, 50))}`,
        ]),
      );
      if (opts.dryRun) return dryRunNote();

      let chosen = report.candidates;
      if (!opts.all && !opts.yes) {
        if (!deps.isInteractive()) {
          throw new CliError(
            "Refusing to choose branches without a terminal",
            "Pass --all (or --yes) to delete every candidate, or use --dry-run to look",
          );
        }
        const picked = new Set(
          await deps.prompts.multiselect(
            "Which branches should be deleted?",
            report.candidates.map((b) => ({
              value: b.name,
              label: branchLabel(b),
            })),
          ),
        );
        chosen = report.candidates.filter((b) => picked.has(b.name));
        if (chosen.length === 0) {
          ok("Nothing selected");
          return;
        }
      }
      await confirmAction(
        deps,
        opts.yes,
        `Delete ${plural(chosen.length, "local branch")}?`,
      );
      const done = applyBranches(git, chosen);
      ok(`Deleted ${plural(done.length, "branch")}`);
      for (const d of done) {
        say(`  ${d.name}  ${c.dim(`restore: git branch ${d.name} ${d.sha}`)}`);
      }
    });
};
