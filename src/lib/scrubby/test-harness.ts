import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import {
  createHarness as createBaseHarness,
  fakePrompts,
  type Harness as BaseHarness,
} from "../shared/test-harness.ts";
import { run, type Deps } from "./cli.ts";
import { execGit } from "./git.ts";

export { fakePrompts, type FakePrompts } from "../shared/test-harness.ts";

export interface Repo {
  /** Working clone. */
  dir: string;
  /** Bare repository it pushes to. */
  origin: string;
}

export interface Harness extends BaseHarness<Deps> {
  /** Runs real git in `cwd` (isolated from any real git config) and returns stdout. */
  git: (cwd: string, ...args: string[]) => string;
  /** Creates `<work>/<name>` cloned from a bare `<work>/<name>.git`, with `main` pushed. */
  makeRepo: (name: string) => Repo;
  /** Writes a repo-relative file. */
  put: (repo: Repo, rel: string, content?: string) => string;
  /** Commits everything currently in the working tree. */
  commit: (repo: Repo, message: string) => void;
  /** Creates a branch at HEAD and pushes it with an upstream; leaves `main` checked out. */
  pushBranch: (repo: Repo, name: string) => void;
  /** Deletes a branch on the origin (what a merged pull request does). */
  deleteRemote: (repo: Repo, name: string) => void;
  branches: (repo: Repo) => string[];
  /** Runs scrubby in-process (alias of `cli`). */
  scrubby: BaseHarness<Deps>["cli"];
}

const ISOLATION = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

/** scrubby's harness: the shared one plus real throwaway git repositories. */
export const createHarness = (): Harness => {
  const base = createBaseHarness<Deps>({
    run,
    defaultDeps: () => ({
      prompts: fakePrompts([]),
      isInteractive: () => false,
      exec: execGit,
    }),
    setup: () => {
      for (const [k, v] of Object.entries(ISOLATION)) vi.stubEnv(k, v);
    },
  });
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });
  const put = (repo: Repo, rel: string, content = "x\n"): string =>
    base.write(join(repo.dir, rel), content);
  const commit = (repo: Repo, message: string): void => {
    git(repo.dir, "add", "-A");
    git(repo.dir, "commit", "-q", "-m", message);
  };
  return {
    ...base,
    git,
    put,
    commit,
    scrubby: base.cli,
    makeRepo: (name) => {
      const origin = join(base.work, `${name}.git`);
      const dir = join(base.work, name);
      mkdirSync(origin, { recursive: true });
      mkdirSync(dir, { recursive: true });
      git(origin, "init", "-q", "--bare", "-b", "main");
      git(dir, "init", "-q", "-b", "main");
      git(dir, "remote", "add", "origin", origin);
      const repo = { dir, origin };
      put(repo, "README.md", "hello\n");
      commit(repo, "initial");
      git(dir, "push", "-q", "-u", "origin", "main");
      git(dir, "remote", "set-head", "origin", "main");
      return repo;
    },
    pushBranch: (repo, name) => {
      git(repo.dir, "branch", name);
      git(repo.dir, "push", "-q", "-u", "origin", name);
    },
    deleteRemote: (repo, name) => {
      git(repo.dir, "push", "-q", "origin", "--delete", name);
    },
    branches: (repo) =>
      git(repo.dir, "branch", "--format=%(refname:short)")
        .split("\n")
        .filter(Boolean)
        .sort(),
  };
};
