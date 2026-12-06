/** Pure parsing and classification of git output. No process or file access. */

export interface StatusEntry {
  /** Index state letter (`M`, `A`, `D`, `R`, `T`, or space). */
  x: string;
  /** Working tree state letter. */
  y: string;
  path: string;
  /** Previous path for renames and copies. */
  origPath?: string;
}

export interface WorkState {
  staged: StatusEntry[];
  unstaged: StatusEntry[];
  untracked: string[];
  ignored: string[];
  /** Paths with unresolved merge conflicts. */
  unmerged: string[];
}

const UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

/** Parses `git status --porcelain=v1 -z`. */
export const parseStatus = (raw: string): WorkState => {
  const state: WorkState = {
    staged: [],
    unstaged: [],
    untracked: [],
    ignored: [],
    unmerged: [],
  };
  const tokens = raw.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? "";
    if (token.length < 4) continue;
    const x = token[0] as string;
    const y = token[1] as string;
    const path = token.slice(3);
    if (x === "?" && y === "?") {
      state.untracked.push(path);
    } else if (x === "!" && y === "!") {
      state.ignored.push(path);
    } else if (UNMERGED.has(x + y)) {
      state.unmerged.push(path);
    } else {
      const entry: StatusEntry = { x, y, path };
      if (x === "R" || x === "C") entry.origPath = tokens[++i] ?? "";
      if (x !== " ") state.staged.push(entry);
      if (y !== " ") state.unstaged.push(entry);
    }
  }
  return state;
};

export interface BranchInfo {
  name: string;
  sha: string;
  upstream: string;
  /** `[gone]`, `[ahead 2]`, ... or empty. */
  track: string;
  date: string;
  subject: string;
  current: boolean;
}

/** Parses the `for-each-ref` format used by `Git.branches()`. */
export const parseBranches = (raw: string): BranchInfo[] =>
  raw
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [
        name = "",
        sha = "",
        upstream = "",
        track = "",
        date = "",
        subject = "",
        head = "",
      ] = line.split("\0");
      return {
        name,
        sha,
        upstream,
        track,
        date,
        subject,
        current: head === "*",
      };
    });

export type BranchKind = "gone" | "unpushed" | "tracked";

export interface BranchCandidate extends BranchInfo {
  kind: BranchKind;
  merged: boolean;
}

export interface SkippedBranch {
  name: string;
  reason: string;
}

export interface BranchInputs {
  branches: BranchInfo[];
  /** Branch names present on the remote after the last fetch. */
  remoteNames: Set<string>;
  /** Branches fully merged into the default branch. */
  merged: Set<string>;
  defaultBranch: string | undefined;
  worktreeBranches: Set<string>;
  protectedPatterns: string[];
}

export const matchesPattern = (name: string, pattern: string): boolean => {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`).test(name);
};

export interface BranchOptions {
  /** Also offer branches that were never pushed. */
  includeUnpushed: boolean;
  /** Also offer branches merged into the default branch. */
  merged: boolean;
}

/**
 * Splits local branches into deletable candidates and protected ones.
 * A branch is a candidate when its upstream is gone, when it was never pushed
 * (`includeUnpushed`), or when it is merged into the default branch (`merged`).
 */
export const classifyBranches = (
  input: BranchInputs,
  options: BranchOptions,
): {
  candidates: BranchCandidate[];
  skipped: SkippedBranch[];
  unpushedHidden: number;
} => {
  const candidates: BranchCandidate[] = [];
  const skipped: SkippedBranch[] = [];
  let unpushedHidden = 0;
  for (const b of input.branches) {
    const kind: BranchKind =
      b.track === "[gone]"
        ? "gone"
        : b.upstream === "" && !input.remoteNames.has(b.name)
          ? "unpushed"
          : "tracked";
    const merged = input.merged.has(b.name);
    const wanted =
      kind === "gone" ||
      (kind === "unpushed" && options.includeUnpushed) ||
      (merged && options.merged);
    if (!wanted) {
      if (kind === "unpushed") unpushedHidden++;
      continue;
    }
    const reason = b.current
      ? "checked out"
      : b.name === input.defaultBranch
        ? "default branch"
        : input.worktreeBranches.has(b.name)
          ? "checked out in another worktree"
          : input.protectedPatterns.some((p) => matchesPattern(b.name, p))
            ? "protected"
            : undefined;
    if (reason) skipped.push({ name: b.name, reason });
    else candidates.push({ ...b, kind, merged });
  }
  return { candidates, skipped, unpushedHidden };
};

/** True when `path` is `scope` or lies inside it (both repo-relative, `/`-separated). */
export const inScope = (path: string, scope: string): boolean => {
  const s = scope.replace(/\/+$/, "");
  return path === s || path.startsWith(`${s}/`);
};
