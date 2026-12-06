import type { Command } from "commander";
import { CliError } from "../../shared/errors.ts";
import { c, hint, ok, say, table, warn } from "../../shared/ui.ts";
import { applyBranches, inspectBranches } from "../branches.ts";
import type { Deps } from "../cli.ts";
import { loadConfig, expandHome } from "../config.ts";
import { discoverRepos } from "../discover.ts";
import { Git } from "../git.ts";
import type { BranchCandidate } from "../inspect.ts";
import {
  addCategoryOptions,
  categoriesFromFlags,
  confirmAction,
  dryRunNote,
  plural,
  tildify,
  type CategoryFlags,
} from "../ops.ts";
import { summarize } from "../summary.ts";
import {
  applyWork,
  planSize,
  planWork,
  snapshotWork,
  type WorkPlan,
} from "../work.ts";
import { SUMMARY_HEADER, summaryRow } from "./status.ts";

interface Opts extends CategoryFlags {
  branches?: boolean;
  includeUnpushed?: boolean;
  merged?: boolean;
  fetch: boolean;
  maxDepth?: string;
  yes?: boolean;
  dryRun?: boolean;
}

interface RepoPlan {
  git: Git;
  work?: WorkPlan;
  branches?: BranchCandidate[];
}

export const register = (program: Command, deps: Deps): void => {
  const command = program
    .command("sweep")
    .description(
      "Look at, or clean, every repository below one or more directories",
    )
    .argument(
      "[dirs...]",
      "directories to search (default: `roots` from the config file)",
    )
    .option(
      "--max-depth <n>",
      "how many levels deep to look for repositories (default 3)",
    )
    .option("--branches", "delete branches gone from the remote")
    .option(
      "--include-unpushed",
      "with --branches: also branches that were never pushed",
    )
    .option(
      "--merged",
      "with --branches: also branches merged into the default branch",
    )
    .option("--no-fetch", "with --branches: skip `git fetch --prune`")
    .option("-y, --yes", "don't ask for confirmation")
    .option("-n, --dry-run", "show what would be cleared, change nothing")
    .addHelpText(
      "after",
      `
Without --branches or a category flag this only prints a status table for each repository.
With them, scrubby builds the full plan for every repository, shows it, and asks once.
There is no per-file picking here: use \`scrubby work\` inside one repository for that.
Repositories are found by looking for .git directories; symlinks are not followed and
linked worktrees and bare repositories are skipped. A repository that fails (conflicts, a
rebase in progress, no remote) is reported and skipped; the others are still handled.
`,
    );
  addCategoryOptions(command).action(async (dirs: string[], opts: Opts) => {
    const config = loadConfig();
    const roots = (dirs.length > 0 ? dirs.map(expandHome) : config.roots).map(
      (d) => d.trim(),
    );
    if (roots.length === 0 || roots.some((r) => r === "")) {
      throw new CliError(
        "No directories to search",
        "Pass one or more directories, or set `roots` in the scrubby config file",
      );
    }
    const depth =
      opts.maxDepth === undefined ? config.maxDepth : Number(opts.maxDepth);
    if (!Number.isInteger(depth) || depth < 1 || depth > 8) {
      throw new CliError("--max-depth must be an integer from 1 to 8");
    }
    const repos = [...new Set(roots.flatMap((r) => discoverRepos(r, depth)))];
    if (repos.length === 0) {
      ok("No repositories found");
      return;
    }

    const categories = categoriesFromFlags(opts);
    const acting = Boolean(opts.branches) || categories.length > 0;
    const failures: string[] = [];
    const open = (path: string): Git | undefined => {
      try {
        return Git.open(path, deps.exec);
      } catch (error) {
        failures.push(`${tildify(path)}: ${(error as Error).message}`);
        return undefined;
      }
    };

    if (!acting) {
      const rows: string[][] = [];
      for (const path of repos) {
        const git = open(path);
        if (!git) continue;
        try {
          rows.push(summaryRow(git.root, summarize(git, config, false)));
        } catch (error) {
          failures.push(`${tildify(path)}: ${(error as Error).message}`);
        }
      }
      table(SUMMARY_HEADER, rows);
      say();
      for (const f of failures) warn(f);
      hint(
        "GONE reflects the remote as last fetched; `sweep --branches` fetches first",
      );
      return;
    }

    const plans: RepoPlan[] = [];
    for (const path of repos) {
      const git = open(path);
      if (!git) continue;
      try {
        const plan: RepoPlan = { git };
        if (categories.length > 0) {
          plan.work = planWork(snapshotWork(git), categories);
        }
        if (opts.branches) {
          plan.branches = inspectBranches(git, config, {
            includeUnpushed: Boolean(opts.includeUnpushed),
            merged: Boolean(opts.merged),
            fetch: opts.fetch,
          }).candidates;
        }
        const items =
          (plan.work ? planSize(plan.work) : 0) + (plan.branches?.length ?? 0);
        if (items > 0) {
          plans.push(plan);
        }
      } catch (error) {
        failures.push(`${tildify(path)}: ${(error as Error).message}`);
      }
    }

    if (plans.length > 0) {
      table(
        ["REPO", "WORK ITEMS", "BRANCHES"],
        plans.map((p) => [
          c.bold(tildify(p.git.root)),
          p.work ? String(planSize(p.work)) : c.gray("-"),
          p.branches
            ? p.branches.map((b) => b.name).join(", ") || c.gray("0")
            : c.gray("-"),
        ]),
      );
      say();
    }
    for (const f of failures) warn(`skipped ${f}`);
    if (failures.length > 0) process.exitCode = 1;
    if (plans.length === 0) {
      ok("Nothing to clear");
      if (failures.length > 0) process.exitCode = 1;
      return;
    }
    if (opts.dryRun) return dryRunNote();

    await confirmAction(
      deps,
      opts.yes,
      `Apply this to ${plural(plans.length, "repository")}? This cannot be undone`,
    );
    let cleaned = 0;
    const applyFailures: string[] = [];
    for (const p of plans) {
      try {
        if (p.work) applyWork(p.git, p.work);
        const done = p.branches ? applyBranches(p.git, p.branches) : [];
        cleaned++;
        for (const d of done) {
          say(
            `  ${tildify(p.git.root)}  ${d.name}  ${c.dim(`restore: git branch ${d.name} ${d.sha}`)}`,
          );
        }
      } catch (error) {
        applyFailures.push(
          `${tildify(p.git.root)}: ${(error as Error).message}`,
        );
      }
    }
    ok(`Cleaned ${plural(cleaned, "repository")}`);
    if (applyFailures.length > 0) {
      for (const f of applyFailures) warn(f);
      process.exitCode = 1;
    }
  });
};
