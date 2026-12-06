import { CliError } from "../shared/errors.ts";
import type { Git } from "./git.ts";
import { inScope, type StatusEntry, type WorkState } from "./inspect.ts";

export const CATEGORIES = [
  "staged",
  "unstaged",
  "untracked",
  "ignored",
  "stashes",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** What `work` found in a repository, with submodules and conflicts already excluded. */
export interface WorkSnapshot {
  staged: StatusEntry[];
  unstaged: StatusEntry[];
  untracked: string[];
  ignored: string[];
  stashes: { index: number; subject: string }[];
  /** Submodule paths that were left out. */
  skippedSubmodules: string[];
}

/** The concrete things chosen for discarding. */
export interface WorkPlan {
  staged: StatusEntry[];
  unstaged: StatusEntry[];
  untracked: string[];
  ignored: string[];
  stashes: { index: number; subject: string }[];
}

export const emptyPlan = (): WorkPlan => ({
  staged: [],
  unstaged: [],
  untracked: [],
  ignored: [],
  stashes: [],
});

export const planSize = (plan: WorkPlan): number =>
  plan.staged.length +
  plan.unstaged.length +
  plan.untracked.length +
  plan.ignored.length +
  plan.stashes.length;

/** Repo-relative scopes only: no absolute paths, no `..`, no empty strings. */
export const validateScopes = (scopes: string[]): string[] =>
  scopes.map((s) => {
    const trimmed = s.trim();
    if (
      trimmed === "" ||
      trimmed.startsWith("/") ||
      trimmed.startsWith("-") ||
      trimmed.includes("\0") ||
      trimmed.split("/").includes("..")
    ) {
      throw new CliError(
        `Invalid --path "${s}"`,
        "Use paths relative to the repository root, without '..'",
      );
    }
    return trimmed.replace(/^\.\//, "");
  });

export const snapshotWork = (git: Git): WorkSnapshot => {
  const state: WorkState = git.status();
  if (state.unmerged.length > 0) {
    throw new CliError(
      `${git.root} has unresolved merge conflicts`,
      "Resolve or abort the merge first",
    );
  }
  const busy = git.inProgress();
  if (busy) {
    throw new CliError(
      `${git.root} is in the middle of ${busy}`,
      "Finish or abort it first; scrubby will not clear a repository mid-operation",
    );
  }
  const subs = git.submodules();
  const isSub = (p: string): boolean => subs.some((s) => inScope(p, s));
  return {
    staged: state.staged.filter((e) => !isSub(e.path)),
    unstaged: state.unstaged.filter((e) => !isSub(e.path)),
    untracked: state.untracked.filter((p) => !isSub(p)),
    ignored: state.ignored.filter((p) => !isSub(p)),
    stashes: git.stashes(),
    skippedSubmodules: subs,
  };
};

const scoped = <T>(
  items: T[],
  pathOf: (item: T) => string,
  scopes: string[],
): T[] =>
  scopes.length === 0
    ? items
    : items.filter((i) => scopes.some((s) => inScope(pathOf(i), s)));

/** Builds a plan from a snapshot: every chosen category, limited to `scopes` (stashes ignore scopes). */
export const planWork = (
  snap: WorkSnapshot,
  categories: Category[],
  scopes: string[] = [],
): WorkPlan => {
  const has = (c: Category): boolean => categories.includes(c);
  return {
    staged: has("staged") ? scoped(snap.staged, (e) => e.path, scopes) : [],
    unstaged: has("unstaged")
      ? scoped(snap.unstaged, (e) => e.path, scopes)
      : [],
    untracked: has("untracked") ? scoped(snap.untracked, (p) => p, scopes) : [],
    ignored: has("ignored") ? scoped(snap.ignored, (p) => p, scopes) : [],
    stashes: has("stashes") && scopes.length === 0 ? snap.stashes : [],
  };
};

/** Discards what the plan lists. Order: staged, unstaged, untracked, ignored, stashes. */
export const applyWork = (git: Git, plan: WorkPlan): void => {
  const handled = new Set<string>();

  // Staged: restore known files fully; files that only exist in the index are removed.
  const added: string[] = [];
  const restore: string[] = [];
  for (const e of plan.staged) {
    if (e.x === "A") added.push(e.path);
    else if (e.x === "R" || e.x === "C") {
      added.push(e.path);
      if (e.x === "R" && e.origPath) restore.push(e.origPath);
    } else restore.push(e.path);
    handled.add(e.path);
  }
  git.restoreToHead(restore);
  git.removeAdded(added);

  git.restoreWorktree(
    plan.unstaged
      .filter((e) => !handled.has(e.path) && e.y !== "A")
      .map((e) => e.path),
  );
  git.cleanUntracked(plan.untracked);
  git.cleanIgnored(plan.ignored);
  // Highest index first so earlier drops don't renumber the rest.
  for (const s of [...plan.stashes].sort((a, b) => b.index - a.index)) {
    git.dropStash(s.index);
  }
};
