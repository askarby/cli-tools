import { CliError } from "../shared/errors.ts";
import type { Config } from "./config.ts";
import type { Git } from "./git.ts";
import {
  classifyBranches,
  type BranchCandidate,
  type BranchOptions,
  type SkippedBranch,
} from "./inspect.ts";

export interface BranchReport {
  candidates: BranchCandidate[];
  skipped: SkippedBranch[];
  unpushedHidden: number;
  defaultBranch: string | undefined;
}

/** Looks at local branches (optionally after `fetch --prune`) and says which can go. */
export const inspectBranches = (
  git: Git,
  config: Config,
  options: BranchOptions & { fetch: boolean },
): BranchReport => {
  if (!git.remotes().includes(config.remote)) {
    throw new CliError(
      `${git.root} has no remote named "${config.remote}"`,
      "Without a remote nothing can be 'gone'; set `remote` in the scrubby config if it is named differently",
    );
  }
  if (options.fetch) git.fetchPrune(config.remote);
  const branches = git.branches();
  const defaultBranch = git.defaultBranch(
    config.remote,
    branches.map((b) => b.name),
  );
  const merged =
    options.merged && defaultBranch
      ? git.mergedInto(defaultBranch)
      : new Set<string>();
  if (options.merged && !defaultBranch) {
    throw new CliError(
      "Cannot tell which branch is the default branch",
      `Run \`git remote set-head ${config.remote} --auto\` and retry`,
    );
  }
  const { candidates, skipped, unpushedHidden } = classifyBranches(
    {
      branches,
      remoteNames: git.remoteBranchNames(config.remote),
      merged,
      defaultBranch,
      worktreeBranches: git.worktreeBranches(),
      protectedPatterns: config.protected,
    },
    options,
  );
  return { candidates, skipped, unpushedHidden, defaultBranch };
};

/** Deletes the branches and returns `name -> sha` so the caller can print recovery lines. */
export const applyBranches = (
  git: Git,
  branches: BranchCandidate[],
): { name: string; sha: string }[] => {
  const done: { name: string; sha: string }[] = [];
  for (const b of branches) {
    git.deleteBranch(b.name);
    done.push({ name: b.name, sha: b.sha });
  }
  return done;
};
