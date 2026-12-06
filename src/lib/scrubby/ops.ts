import { homedir } from "node:os";
import { sep } from "node:path";
import type { Command } from "commander";
import { CliError } from "../shared/errors.ts";
import { c, say, warn } from "../shared/ui.ts";
import type { BranchCandidate } from "./inspect.ts";
import type { Category, WorkPlan } from "./work.ts";

export const plural = (n: number, word: string): string =>
  `${n} ${word}${n === 1 ? "" : "s"}`;

/** `/Users/me/x` -> `~/x`, for display only. */
export const tildify = (path: string): string => {
  const home = homedir();
  if (path === home) return "~";
  return path.startsWith(home + sep)
    ? `~/${path.slice(home.length + 1)}`
    : path;
};

export const dryRunNote = (): void =>
  say(`💡 ${c.dim("dry run: nothing was changed")}`);

export interface CategoryFlags {
  everything?: boolean;
  staged?: boolean;
  unstaged?: boolean;
  untracked?: boolean;
  ignored?: boolean;
  stashes?: boolean;
}

/** Adds the category flags shared by `work` and `sweep`. */
export const addCategoryOptions = (command: Command): Command =>
  command
    .option(
      "--everything",
      "staged, unstaged and untracked changes (not ignored files or stashes)",
    )
    .option("--staged", "changes in the index (new files are removed)")
    .option("--unstaged", "edits to tracked files that are not staged")
    .option("--untracked", "files git does not know about")
    .option("--ignored", "files matched by .gitignore (build output, caches)")
    .option("--stashes", "all stash entries");

export const categoriesFromFlags = (flags: CategoryFlags): Category[] => {
  const out = new Set<Category>();
  if (flags.everything) {
    out.add("staged");
    out.add("unstaged");
    out.add("untracked");
  }
  for (const c of [
    "staged",
    "unstaged",
    "untracked",
    "ignored",
    "stashes",
  ] as const) {
    if (flags[c]) out.add(c);
  }
  return [...out];
};

/** Asks before doing anything destructive; without a TTY it refuses unless `--yes`. */
export const confirmAction = async (
  deps: {
    prompts: { confirm(message: string): Promise<boolean> };
    isInteractive: () => boolean;
  },
  yes: boolean | undefined,
  message: string,
): Promise<void> => {
  if (yes) return;
  if (!deps.isInteractive()) {
    throw new CliError(
      "Refusing to change anything without confirmation",
      "Run in a terminal, or pass --yes (use --dry-run to preview first)",
    );
  }
  if (!(await deps.prompts.confirm(message))) {
    throw new CliError("Cancelled, nothing was changed");
  }
};

const LIMIT = 15;

const list = (title: string, items: string[]): void => {
  if (items.length === 0) return;
  say(`${c.bold(title)} ${c.dim(`(${items.length})`)}`);
  for (const item of items.slice(0, LIMIT)) say(`  ${item}`);
  if (items.length > LIMIT) {
    say(c.dim(`  ... and ${items.length - LIMIT} more`));
  }
};

export const printWorkPlan = (plan: WorkPlan): void => {
  list(
    "Staged changes (discarded, new files removed)",
    plan.staged.map((e) => `${c.red(`${e.x}${e.y}`)} ${e.path}`),
  );
  list(
    "Unstaged changes (reverted to the index)",
    plan.unstaged.map((e) => `${c.red(`${e.x}${e.y}`)} ${e.path}`),
  );
  list(
    "Untracked files (deleted)",
    plan.untracked.map((p) => `${c.red("??")} ${p}`),
  );
  list(
    "Ignored files (deleted)",
    plan.ignored.map((p) => `${c.red("!!")} ${p}`),
  );
  list(
    "Stashes (dropped)",
    plan.stashes.map((s) => `stash@{${s.index}} ${c.dim(s.subject)}`),
  );
};

export const printSkipped = (
  skipped: { name: string; reason: string }[],
): void => {
  for (const s of skipped) warn(`keeping ${s.name} (${s.reason})`);
};

export const kindPill = (b: BranchCandidate): string =>
  b.kind === "gone"
    ? `🔴 ${c.red("GONE")}`
    : b.kind === "unpushed"
      ? `🟡 ${c.yellow("UNPUSHED")}`
      : `🟢 ${c.green("MERGED")}`;

const truncate = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export const branchLabel = (b: BranchCandidate): string =>
  `${b.name}  ${c.dim(`${b.sha} ${b.date} ${truncate(b.subject, 50)}`)}`;
