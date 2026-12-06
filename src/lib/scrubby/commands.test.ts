import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  fakePrompts,
  createHarness,
  type Harness,
  type Repo,
} from "./test-harness.ts";

let h: Harness;
let repo: Repo;
beforeEach(() => {
  h = createHarness();
  repo = h.makeRepo("app");
});
afterEach(() => h.cleanup());

const at = (rel: string): string => join(repo.dir, rel);
const status = (): string => h.git(repo.dir, "status", "--porcelain");

/** A repo with one of everything: staged edit, staged new file, unstaged edit, untracked, ignored. */
const dirty = (): void => {
  h.put(repo, ".gitignore", "build/\n");
  h.put(repo, "a.txt", "a\n");
  h.put(repo, "b.txt", "b\n");
  h.commit(repo, "files");
  h.put(repo, "a.txt", "a staged edit\n");
  h.git(repo.dir, "add", "a.txt");
  h.put(repo, "new.txt", "brand new\n");
  h.git(repo.dir, "add", "new.txt");
  h.put(repo, "b.txt", "b unstaged edit\n");
  h.put(repo, "junk.txt", "untracked\n");
  h.put(repo, "build/out.js", "ignored\n");
};

describe("scrubby work", () => {
  it("refuses to guess what to clear without a terminal", async () => {
    dirty();
    const out = await h.scrubby(["work", "-C", repo.dir]);
    expect(out).toContain("Say what to clear");
    expect(process.exitCode).toBe(1);
    expect(existsSync(at("junk.txt"))).toBe(true);
  });

  it("--dry-run lists everything and changes nothing", async () => {
    dirty();
    const before = status();
    const out = await h.scrubby(["work", "-C", repo.dir, "--everything", "-n"]);
    expect(out).toContain("junk.txt");
    expect(out).toContain("new.txt");
    expect(out).toContain("dry run");
    expect(status()).toBe(before);
    expect(process.exitCode).toBeUndefined();
  });

  it("refuses without --yes when there is no terminal", async () => {
    dirty();
    const before = status();
    const out = await h.scrubby(["work", "-C", repo.dir, "--everything"]);
    expect(out).toContain("Refusing to change anything");
    expect(process.exitCode).toBe(1);
    expect(status()).toBe(before);
  });

  it("--everything --yes clears staged, unstaged and untracked but keeps ignored files", async () => {
    dirty();
    await h.scrubby(["work", "-C", repo.dir, "--everything", "--yes"]);
    expect(status()).toBe("");
    expect(readFileSync(at("a.txt"), "utf8")).toBe("a\n");
    expect(readFileSync(at("b.txt"), "utf8")).toBe("b\n");
    expect(existsSync(at("new.txt"))).toBe(false);
    expect(existsSync(at("junk.txt"))).toBe(false);
    expect(existsSync(at("build/out.js"))).toBe(true);
  });

  it("--untracked only touches untracked files", async () => {
    dirty();
    await h.scrubby(["work", "-C", repo.dir, "--untracked", "--yes"]);
    expect(existsSync(at("junk.txt"))).toBe(false);
    expect(readFileSync(at("b.txt"), "utf8")).toBe("b unstaged edit\n");
    expect(existsSync(at("new.txt"))).toBe(true);
  });

  it("--unstaged keeps what is staged", async () => {
    dirty();
    await h.scrubby(["work", "-C", repo.dir, "--unstaged", "--yes"]);
    expect(readFileSync(at("b.txt"), "utf8")).toBe("b\n");
    expect(readFileSync(at("a.txt"), "utf8")).toBe("a staged edit\n");
    expect(h.git(repo.dir, "diff", "--cached", "--name-only")).toContain(
      "a.txt",
    );
  });

  it("--staged discards staged edits and removes staged new files", async () => {
    dirty();
    await h.scrubby(["work", "-C", repo.dir, "--staged", "--yes"]);
    expect(readFileSync(at("a.txt"), "utf8")).toBe("a\n");
    expect(existsSync(at("new.txt"))).toBe(false);
    expect(readFileSync(at("b.txt"), "utf8")).toBe("b unstaged edit\n");
    expect(existsSync(at("junk.txt"))).toBe(true);
  });

  it("handles a staged rename", async () => {
    h.put(repo, "old.txt", "content that is long enough to be a rename\n");
    h.commit(repo, "old");
    h.git(repo.dir, "mv", "old.txt", "moved.txt");
    await h.scrubby(["work", "-C", repo.dir, "--staged", "--yes"]);
    expect(existsSync(at("old.txt"))).toBe(true);
    expect(existsSync(at("moved.txt"))).toBe(false);
    expect(status()).toBe("");
  });

  it("--ignored is opt-in and removes only ignored files", async () => {
    dirty();
    await h.scrubby(["work", "-C", repo.dir, "--ignored", "--yes"]);
    expect(existsSync(at("build/out.js"))).toBe(false);
    expect(existsSync(at("junk.txt"))).toBe(true);
  });

  it("--path limits the change to a path", async () => {
    dirty();
    h.put(repo, "src/x.txt", "x\n");
    await h.scrubby([
      "work",
      "-C",
      repo.dir,
      "--untracked",
      "--path",
      "src",
      "--yes",
    ]);
    expect(existsSync(at("src/x.txt"))).toBe(false);
    expect(existsSync(at("junk.txt"))).toBe(true);
  });

  it.each([["/etc"], ["../x"], ["-rf"], [""]])(
    "rejects the --path %j",
    async (p) => {
      dirty();
      const out = await h.scrubby([
        "work",
        "-C",
        repo.dir,
        "--untracked",
        "--path",
        p || " ",
        "--yes",
      ]);
      expect(out).toContain("Invalid --path");
      expect(existsSync(at("junk.txt"))).toBe(true);
    },
  );

  it("--stashes drops every stash", async () => {
    h.put(repo, "README.md", "changed\n");
    h.git(repo.dir, "stash", "push", "-q");
    h.put(repo, "README.md", "changed again\n");
    h.git(repo.dir, "stash", "push", "-q");
    await h.scrubby(["work", "-C", repo.dir, "--stashes", "--yes"]);
    expect(h.git(repo.dir, "stash", "list")).toBe("");
  });

  it("refuses in the middle of a merge", async () => {
    dirty();
    h.write(
      join(repo.dir, ".git", "MERGE_HEAD"),
      h.git(repo.dir, "rev-parse", "HEAD"),
    );
    const out = await h.scrubby([
      "work",
      "-C",
      repo.dir,
      "--everything",
      "--yes",
    ]);
    expect(out).toContain("middle of a merge");
    expect(process.exitCode).toBe(1);
    expect(existsSync(at("junk.txt"))).toBe(true);
  });

  it("says so when there is nothing to clear", async () => {
    expect(
      await h.scrubby(["work", "-C", repo.dir, "--everything", "--yes"]),
    ).toContain("Nothing to clear");
  });

  it("refuses a directory that is not a repository", async () => {
    const out = await h.scrubby([
      "work",
      "-C",
      h.work,
      "--everything",
      "--yes",
    ]);
    expect(out).toContain("not inside a git repository");
    expect(process.exitCode).toBe(1);
  });

  it("refuses when $HOME itself is a repository", async () => {
    h.git(h.home, "init", "-q", "-b", "main");
    h.write(join(h.home, "precious.txt"), "keep me\n");
    const out = await h.scrubby([
      "work",
      "-C",
      h.home,
      "--everything",
      "--yes",
    ]);
    expect(out).toContain("home directory");
    expect(existsSync(join(h.home, "precious.txt"))).toBe(true);
  });

  it("lets you pick categories and files interactively", async () => {
    dirty();
    h.put(repo, "junk2.txt", "also untracked\n");
    const prompts = fakePrompts([
      ["untracked"], // categories
      "pick", // narrow the two untracked files
      ["junk.txt"], // choose one
      true, // confirm
    ]);
    await h.scrubby(["work", "-C", repo.dir], {
      prompts,
      isInteractive: () => true,
    });
    expect(existsSync(at("junk.txt"))).toBe(false);
    expect(existsSync(at("junk2.txt"))).toBe(true);
    expect(readFileSync(at("b.txt"), "utf8")).toBe("b unstaged edit\n");
  });

  it("changes nothing when the interactive confirmation is declined", async () => {
    dirty();
    const before = status();
    const prompts = fakePrompts([["untracked"], false]);
    const out = await h.scrubby(["work", "-C", repo.dir], {
      prompts,
      isInteractive: () => true,
    });
    expect(out).toContain("Cancelled");
    expect(status()).toBe(before);
  });
});

describe("scrubby branches", () => {
  it("deletes a branch whose upstream is gone and prints how to restore it", async () => {
    h.pushBranch(repo, "feature");
    const sha = h.git(repo.dir, "rev-parse", "--short", "feature").trim();
    h.deleteRemote(repo, "feature");
    const out = await h.scrubby(["branches", "-C", repo.dir, "--yes"]);
    expect(out).toContain("feature");
    expect(out).toContain(`git branch feature ${sha}`);
    expect(h.branches(repo)).toEqual(["main"]);
  });

  it("keeps branches that still exist on the remote", async () => {
    h.pushBranch(repo, "alive");
    h.pushBranch(repo, "done");
    h.deleteRemote(repo, "done");
    await h.scrubby(["branches", "-C", repo.dir, "--all", "--yes"]);
    expect(h.branches(repo)).toEqual(["alive", "main"]);
  });

  it("keeps never-pushed branches unless --include-unpushed", async () => {
    h.git(repo.dir, "branch", "local-only");
    const out = await h.scrubby(["branches", "-C", repo.dir, "--yes"]);
    expect(out).toContain("1 never-pushed branch kept");
    expect(h.branches(repo)).toEqual(["local-only", "main"]);
    await h.scrubby([
      "branches",
      "-C",
      repo.dir,
      "--include-unpushed",
      "--yes",
    ]);
    expect(h.branches(repo)).toEqual(["main"]);
  });

  it("never deletes the checked out branch", async () => {
    h.pushBranch(repo, "feature");
    h.git(repo.dir, "checkout", "-q", "feature");
    h.deleteRemote(repo, "feature");
    const out = await h.scrubby(["branches", "-C", repo.dir, "--yes"]);
    expect(out).toContain("keeping feature (checked out)");
    expect(h.branches(repo)).toEqual(["feature", "main"]);
  });

  it("never deletes protected branches", async () => {
    h.pushBranch(repo, "release/1.0");
    h.deleteRemote(repo, "release/1.0");
    const out = await h.scrubby(["branches", "-C", repo.dir, "--yes"]);
    expect(out).toContain("keeping release/1.0 (protected)");
    expect(h.branches(repo)).toContain("release/1.0");
  });

  it("never deletes a branch checked out in another worktree", async () => {
    h.pushBranch(repo, "wt");
    h.git(repo.dir, "worktree", "add", "-q", join(h.work, "wt-dir"), "wt");
    h.deleteRemote(repo, "wt");
    const out = await h.scrubby(["branches", "-C", repo.dir, "--yes"]);
    expect(out).toContain("keeping wt (checked out in another worktree)");
    expect(h.branches(repo)).toContain("wt");
  });

  it("never deletes the default branch even when its upstream is gone", async () => {
    h.pushBranch(repo, "other");
    h.git(repo.dir, "checkout", "-q", "other");
    h.git(repo.origin, "branch", "-m", "main", "primary");
    const out = await h.scrubby(["branches", "-C", repo.dir, "--yes"]);
    expect(out).toContain("keeping main (default branch)");
    expect(h.branches(repo)).toContain("main");
  });

  it("--dry-run lists candidates and deletes nothing", async () => {
    h.pushBranch(repo, "feature");
    h.deleteRemote(repo, "feature");
    const out = await h.scrubby(["branches", "-C", repo.dir, "-n"]);
    expect(out).toContain("feature");
    expect(out).toContain("dry run");
    expect(h.branches(repo)).toContain("feature");
  });

  it("refuses to choose branches without a terminal", async () => {
    h.pushBranch(repo, "feature");
    h.deleteRemote(repo, "feature");
    const out = await h.scrubby(["branches", "-C", repo.dir]);
    expect(out).toContain("Refusing");
    expect(process.exitCode).toBe(1);
    expect(h.branches(repo)).toContain("feature");
  });

  it("lets you choose which gone branches to delete", async () => {
    for (const n of ["one", "two"]) {
      h.pushBranch(repo, n);
      h.deleteRemote(repo, n);
    }
    const prompts = fakePrompts([["one"], true]);
    await h.scrubby(["branches", "-C", repo.dir], {
      prompts,
      isInteractive: () => true,
    });
    expect(h.branches(repo)).toEqual(["main", "two"]);
  });

  it("--merged also offers branches merged into the default branch", async () => {
    h.pushBranch(repo, "merged-and-alive");
    await h.scrubby(["branches", "-C", repo.dir, "--yes"]);
    expect(h.branches(repo)).toContain("merged-and-alive");
    await h.scrubby(["branches", "-C", repo.dir, "--merged", "--yes"]);
    expect(h.branches(repo)).toEqual(["main"]);
  });

  it("--no-fetch trusts the refs already known locally", async () => {
    h.pushBranch(repo, "feature");
    // Removed behind scrubby's back, so only a fetch would notice.
    h.git(repo.origin, "branch", "-q", "-D", "feature");
    await h.scrubby(["branches", "-C", repo.dir, "--no-fetch", "--yes"]);
    expect(h.branches(repo)).toContain("feature");
    await h.scrubby(["branches", "-C", repo.dir, "--yes"]);
    expect(h.branches(repo)).toEqual(["main"]);
  });

  it("explains when the repository has no remote", async () => {
    const lonely = join(h.work, "lonely");
    h.git(h.work, "init", "-q", "-b", "main", lonely);
    const out = await h.scrubby(["branches", "-C", lonely, "--yes"]);
    expect(out).toContain('no remote named "origin"');
    expect(process.exitCode).toBe(1);
  });
});

describe("scrubby status", () => {
  it("counts what could be cleared", async () => {
    dirty();
    h.pushBranch(repo, "feature");
    h.deleteRemote(repo, "feature");
    const out = await h.scrubby(["status", "-C", repo.dir, "--fetch"]);
    expect(out).toContain("STAGED");
    expect(out).toMatch(/app\s+2\s+1\s+1\s+1\s+0\s+1\s+0/);
  });

  it("changes nothing", async () => {
    dirty();
    const before = status();
    await h.scrubby(["status", "-C", repo.dir]);
    expect(status()).toBe(before);
  });
});

describe("scrubby sweep", () => {
  let second: Repo;
  beforeEach(() => {
    second = h.makeRepo("second");
  });

  it("prints a status table for every repository found", async () => {
    const out = await h.scrubby(["sweep", h.work]);
    expect(out).toContain("app");
    expect(out).toContain("second");
  });

  it("needs directories from the command line or the config", async () => {
    const out = await h.scrubby(["sweep"]);
    expect(out).toContain("No directories to search");
    expect(process.exitCode).toBe(1);
  });

  it("reads roots from the config file", async () => {
    h.write(
      join(h.home, ".config", "scrubby", "config.toml"),
      `roots = ["${h.work}"]\n`,
    );
    expect(await h.scrubby(["sweep"])).toContain("second");
  });

  it("--dry-run shows the plan for each repository and changes nothing", async () => {
    for (const r of [repo, second]) {
      h.pushBranch(r, "feature");
      h.deleteRemote(r, "feature");
    }
    const out = await h.scrubby(["sweep", h.work, "--branches", "-n"]);
    expect(out).toContain("feature");
    expect(out).toContain("dry run");
    expect(h.branches(repo)).toContain("feature");
    expect(h.branches(second)).toContain("feature");
  });

  it("refuses to change anything without --yes when there is no terminal", async () => {
    h.pushBranch(repo, "feature");
    h.deleteRemote(repo, "feature");
    const out = await h.scrubby(["sweep", h.work, "--branches"]);
    expect(out).toContain("Refusing to change anything");
    expect(h.branches(repo)).toContain("feature");
  });

  it("cleans every repository with --yes", async () => {
    for (const r of [repo, second]) {
      h.pushBranch(r, "feature");
      h.deleteRemote(r, "feature");
    }
    h.put(second, "junk.txt");
    await h.scrubby(["sweep", h.work, "--branches", "--untracked", "--yes"]);
    expect(h.branches(repo)).toEqual(["main"]);
    expect(h.branches(second)).toEqual(["main"]);
    expect(existsSync(join(second.dir, "junk.txt"))).toBe(false);
  });

  it("skips a repository that cannot be cleaned and still handles the others", async () => {
    h.put(repo, "junk.txt");
    h.write(
      join(repo.dir, ".git", "MERGE_HEAD"),
      h.git(repo.dir, "rev-parse", "HEAD"),
    );
    h.put(second, "junk.txt");
    const out = await h.scrubby(["sweep", h.work, "--untracked", "--yes"]);
    expect(out).toContain("middle of a merge");
    expect(existsSync(join(repo.dir, "junk.txt"))).toBe(true);
    expect(existsSync(join(second.dir, "junk.txt"))).toBe(false);
    expect(process.exitCode).toBe(1);
  });

  it("rejects a silly --max-depth", async () => {
    const out = await h.scrubby(["sweep", h.work, "--max-depth", "99"]);
    expect(out).toContain("--max-depth");
  });
});
