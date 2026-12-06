import type { Command } from "commander";
import { CliError } from "../../shared/errors.ts";
import { c, hint, ok, say } from "../../shared/ui.ts";
import type { Deps } from "../cli.ts";
import { Git } from "../git.ts";
import {
  addCategoryOptions,
  categoriesFromFlags,
  confirmAction,
  dryRunNote,
  plural,
  printWorkPlan,
  tildify,
  type CategoryFlags,
} from "../ops.ts";
import {
  applyWork,
  emptyPlan,
  planSize,
  planWork,
  snapshotWork,
  validateScopes,
  type Category,
  type WorkPlan,
  type WorkSnapshot,
} from "../work.ts";

interface Opts extends CategoryFlags {
  repo?: string;
  path?: string[];
  yes?: boolean;
  dryRun?: boolean;
}

/** Interactive selection: which categories, then everything or a hand-picked list in each. */
const pickInteractively = async (
  deps: Deps,
  snap: WorkSnapshot,
  scopes: string[],
): Promise<WorkPlan> => {
  const everything = planWork(
    snap,
    ["staged", "unstaged", "untracked", "ignored", "stashes"],
    scopes,
  );
  const counts: [Category, number][] = [
    ["staged", everything.staged.length],
    ["unstaged", everything.unstaged.length],
    ["untracked", everything.untracked.length],
    ["ignored", everything.ignored.length],
    ["stashes", everything.stashes.length],
  ];
  const available = counts.filter(([, n]) => n > 0);
  if (available.length === 0) return emptyPlan();
  const chosen = await deps.prompts.multiselect<Category>(
    "What should be cleared?",
    available.map(([value, n]) => ({
      value,
      label: `${value} ${c.dim(`(${plural(n, "item")})`)}`,
      ...(value === "ignored"
        ? { hint: "build output, caches; usually regenerable" }
        : {}),
    })),
  );
  const plan = planWork(snap, chosen, scopes);
  const narrow = async (
    category: Category,
    items: { key: string; label: string }[],
  ): Promise<Set<string> | undefined> => {
    if (items.length < 2) return undefined;
    const mode = await deps.prompts.select<"all" | "pick">(
      `${category}: ${plural(items.length, "item")}`,
      [
        { value: "all", label: "Clear all of them" },
        { value: "pick", label: "Let me choose which" },
      ],
    );
    if (mode === "all") return undefined;
    const picked = await deps.prompts.multiselect(
      `Which ${category} items should be cleared?`,
      items.map((i) => ({ value: i.key, label: i.label })),
    );
    return new Set(picked);
  };
  const staged = await narrow(
    "staged",
    plan.staged.map((e) => ({ key: e.path, label: `${e.x}${e.y} ${e.path}` })),
  );
  if (staged) plan.staged = plan.staged.filter((e) => staged.has(e.path));
  const unstaged = await narrow(
    "unstaged",
    plan.unstaged.map((e) => ({
      key: e.path,
      label: `${e.x}${e.y} ${e.path}`,
    })),
  );
  if (unstaged)
    plan.unstaged = plan.unstaged.filter((e) => unstaged.has(e.path));
  const untracked = await narrow(
    "untracked",
    plan.untracked.map((p) => ({ key: p, label: p })),
  );
  if (untracked)
    plan.untracked = plan.untracked.filter((p) => untracked.has(p));
  const ignored = await narrow(
    "ignored",
    plan.ignored.map((p) => ({ key: p, label: p })),
  );
  if (ignored) plan.ignored = plan.ignored.filter((p) => ignored.has(p));
  const stashes = await narrow(
    "stashes",
    plan.stashes.map((s) => ({
      key: String(s.index),
      label: `stash@{${s.index}} ${s.subject}`,
    })),
  );
  if (stashes)
    plan.stashes = plan.stashes.filter((s) => stashes.has(String(s.index)));
  return plan;
};

export const register = (program: Command, deps: Deps): void => {
  const command = program
    .command("work")
    .description(
      "Clear working state: staged, unstaged, untracked and ignored files, stashes",
    )
    .option(
      "-C, --repo <path>",
      "repository to clean (default: current directory)",
    )
    .option(
      "-p, --path <pathspec...>",
      "only touch these paths, relative to the repository root (not used for stashes)",
    )
    .option("-y, --yes", "don't ask for confirmation")
    .option("-n, --dry-run", "show what would be cleared, change nothing")
    .addHelpText(
      "after",
      `
With no category flag, you pick categories (and optionally single files) interactively.
--everything is staged + unstaged + untracked; ignored files and stashes are always opt-in.
Staged new files are deleted, staged edits are reverted to HEAD. Submodules are never touched.
Refuses while a merge, rebase, cherry-pick or bisect is in progress, or when conflicts exist.
Without --yes it asks first; without a terminal it refuses. Cleared work cannot be recovered,
so use --dry-run to look first.
`,
    );
  addCategoryOptions(command).action(async (opts: Opts) => {
    const git = Git.open(opts.repo ?? process.cwd(), deps.exec);
    const scopes = validateScopes(opts.path ?? []);
    const snap = snapshotWork(git);
    const categories = categoriesFromFlags(opts);
    let plan: WorkPlan;
    if (categories.length > 0) {
      plan = planWork(snap, categories, scopes);
    } else if (deps.isInteractive()) {
      plan = await pickInteractively(deps, snap, scopes);
    } else {
      throw new CliError(
        "Say what to clear",
        "Pass --everything or --staged/--unstaged/--untracked/--ignored/--stashes, or run in a terminal",
      );
    }
    say(`📁 ${c.bold(tildify(git.root))}`);
    if (planSize(plan) === 0) {
      ok("Nothing to clear");
      return;
    }
    printWorkPlan(plan);
    if (opts.dryRun) return dryRunNote();
    await confirmAction(
      deps,
      opts.yes,
      `Discard these ${plural(planSize(plan), "item")}? This cannot be undone`,
    );
    applyWork(git, plan);
    ok(`Cleared ${plural(planSize(plan), "item")}`);
    if (plan.ignored.length === 0 && snap.ignored.length > 0) {
      hint(
        `${plural(snap.ignored.length, "ignored file")} left alone (use --ignored)`,
      );
    }
  });
};
