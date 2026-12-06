import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, parse as parsePath } from "node:path";
import { CliError } from "../shared/errors.ts";
import {
  parseBranches,
  parseStatus,
  type BranchInfo,
  type WorkState,
} from "./inspect.ts";

/** Runs `git -C <cwd> <args>` and returns stdout; throws the raw child-process error on failure. */
export type Exec = (cwd: string, args: string[]) => string;

export const execGit: Exec = (cwd, args) =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });

const IN_PROGRESS: [string, string][] = [
  ["MERGE_HEAD", "a merge"],
  ["CHERRY_PICK_HEAD", "a cherry-pick"],
  ["REVERT_HEAD", "a revert"],
  ["rebase-merge", "a rebase"],
  ["rebase-apply", "a rebase"],
  ["BISECT_LOG", "a bisect"],
];

const lines = (raw: string): string[] => raw.split("\n").filter(Boolean);

/** Typed wrapper over the `git` CLI for one repository. Every call is an args array, never a shell string. */
export class Git {
  readonly root: string;
  readonly #run: Exec;

  private constructor(root: string, run: Exec) {
    this.root = root;
    this.#run = run;
  }

  /**
   * Opens the repository containing `path`. Fails closed: not a repository,
   * a bare repository, `/` and `$HOME` itself are all refused.
   */
  static open(path: string, run: Exec = execGit): Git {
    if (path.trim() === "") throw new CliError("Empty repository path");
    let top: string;
    try {
      top = run(path, ["rev-parse", "--show-toplevel"]).trim();
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code === "ENOENT") {
        throw new CliError("git was not found on PATH", "Install git first");
      }
      throw new CliError(
        `${path} is not inside a git repository (or is a bare repository)`,
        "Run inside a repository or pass -C <path>",
      );
    }
    if (top === "") {
      throw new CliError(`${path} is not a working tree`);
    }
    let real = top;
    try {
      real = realpathSync(top);
    } catch {
      // keep what git said
    }
    if (real === parsePath(real).root) {
      throw new CliError("Refusing to operate on the filesystem root");
    }
    let home = "";
    try {
      home = realpathSync(process.env["HOME"] || homedir());
    } catch {
      home = process.env["HOME"] || homedir();
    }
    if (real === home) {
      throw new CliError(
        "Refusing to operate on your home directory",
        "It looks like $HOME itself is a git repository; pass -C <repo> for a real one",
      );
    }
    return new Git(real, run);
  }

  #git(args: string[]): string {
    try {
      return this.#run(this.root, args);
    } catch (error) {
      const err = error as { stderr?: string | Buffer; message: string };
      const detail = (err.stderr?.toString() || err.message).trim();
      throw new CliError(`git ${args[0] ?? ""} failed in ${this.root}`, detail);
    }
  }

  /** Name of what is currently happening (merge, rebase, ...), if anything. */
  inProgress(): string | undefined {
    const gitDir = this.#git(["rev-parse", "--absolute-git-dir"]).trim();
    for (const [file, label] of IN_PROGRESS) {
      if (existsSync(join(gitDir, file))) return label;
    }
    return undefined;
  }

  status(): WorkState {
    return parseStatus(
      this.#git([
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=all",
        "--ignored=matching",
      ]),
    );
  }

  /** Paths of submodules (gitlinks), which scrubby never touches. */
  submodules(): string[] {
    return this.#git(["ls-files", "--stage", "-z"])
      .split("\0")
      .filter((l) => l.startsWith("160000 "))
      .map((l) => l.slice(l.indexOf("\t") + 1));
  }

  /** Stash refs, newest first (`stash@{0}` is index 0). */
  stashes(): { index: number; subject: string }[] {
    return lines(this.#git(["stash", "list", "--format=%gs"])).map(
      (subject, index) => ({ index, subject }),
    );
  }

  remotes(): string[] {
    return lines(this.#git(["remote"]));
  }

  fetchPrune(remote: string): void {
    this.#git(["fetch", "--prune", remote]);
  }

  branches(): BranchInfo[] {
    return parseBranches(
      this.#git([
        "for-each-ref",
        "refs/heads",
        "--format=%(refname:short)%00%(objectname:short)%00%(upstream:short)%00%(upstream:track)%00%(committerdate:short)%00%(contents:subject)%00%(HEAD)",
      ]),
    );
  }

  /** Short names of the remote's branches as last fetched (`main`, not `origin/main`). */
  remoteBranchNames(remote: string): Set<string> {
    const prefix = `refs/remotes/${remote}/`;
    return new Set(
      lines(this.#git(["for-each-ref", prefix, "--format=%(refname)"]))
        .map((r) => r.slice(prefix.length))
        .filter((n) => n !== "HEAD"),
    );
  }

  /** The remote's default branch (`origin/HEAD`), else a local `main`/`master`. */
  defaultBranch(remote: string, locals: string[]): string | undefined {
    try {
      const ref = this.#run(this.root, [
        "symbolic-ref",
        "--short",
        `refs/remotes/${remote}/HEAD`,
      ]).trim();
      if (ref.startsWith(`${remote}/`)) return ref.slice(remote.length + 1);
    } catch {
      // origin/HEAD is not always set
    }
    return ["main", "master"].find((n) => locals.includes(n));
  }

  /** Local branches checked out in any worktree (including this one). */
  worktreeBranches(): Set<string> {
    const prefix = "branch refs/heads/";
    return new Set(
      lines(this.#git(["worktree", "list", "--porcelain"]))
        .filter((l) => l.startsWith(prefix))
        .map((l) => l.slice(prefix.length)),
    );
  }

  mergedInto(branch: string): Set<string> {
    return new Set(
      lines(
        this.#git(["branch", "--merged", branch, "--format=%(refname:short)"]),
      ),
    );
  }

  // Mutators. Callers handle --dry-run before reaching these.

  deleteBranch(name: string): void {
    this.#git(["branch", "-D", "--", name]);
  }

  /** Discards a tracked path completely (index and working tree) back to HEAD. */
  restoreToHead(paths: string[]): void {
    if (paths.length > 0) {
      this.#git([
        "restore",
        "--source=HEAD",
        "--staged",
        "--worktree",
        "--",
        ...paths,
      ]);
    }
  }

  /** Removes paths that were added to the index (and their working copy). */
  removeAdded(paths: string[]): void {
    if (paths.length > 0) this.#git(["rm", "-f", "-q", "--", ...paths]);
  }

  /** Resets the working copy of tracked paths to the index. */
  restoreWorktree(paths: string[]): void {
    if (paths.length > 0) this.#git(["restore", "--", ...paths]);
  }

  /** Deletes the named untracked files. Never uses -x, never unscoped. */
  cleanUntracked(paths: string[]): void {
    if (paths.length > 0) this.#git(["clean", "-f", "-q", "--", ...paths]);
  }

  /** Deletes the named ignored files or directories. */
  cleanIgnored(paths: string[]): void {
    if (paths.length > 0)
      this.#git(["clean", "-f", "-d", "-X", "-q", "--", ...paths]);
  }

  dropStash(index: number): void {
    this.#git(["stash", "drop", "-q", `stash@{${index}}`]);
  }
}
