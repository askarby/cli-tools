import { inspectBranches } from "./branches.ts";
import type { Config } from "./config.ts";
import type { Git } from "./git.ts";

export interface RepoSummary {
  staged: number;
  unstaged: number;
  untracked: number;
  ignored: number;
  stashes: number;
  conflicts: number;
  busy: string | undefined;
  /** Undefined when the repository has no usable remote. */
  gone: number | undefined;
  unpushed: number | undefined;
}

/** Read-only overview of one repository. Fetches only when `fetch` is set. */
export const summarize = (
  git: Git,
  config: Config,
  fetch: boolean,
): RepoSummary => {
  const work = git.status();
  const summary: RepoSummary = {
    staged: work.staged.length,
    unstaged: work.unstaged.length,
    untracked: work.untracked.length,
    ignored: work.ignored.length,
    stashes: git.stashes().length,
    conflicts: work.unmerged.length,
    busy: git.inProgress(),
    gone: undefined,
    unpushed: undefined,
  };
  if (git.remotes().includes(config.remote)) {
    const report = inspectBranches(git, config, {
      includeUnpushed: true,
      merged: false,
      fetch,
    });
    summary.gone = report.candidates.filter((b) => b.kind === "gone").length;
    summary.unpushed = report.candidates.filter(
      (b) => b.kind === "unpushed",
    ).length;
  }
  return summary;
};
