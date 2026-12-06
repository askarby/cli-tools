import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEnvironment, type Environment } from "../shared/test-harness.ts";
import { discoverRepos } from "./discover.ts";

let env: Environment;
beforeEach(() => {
  env = createEnvironment();
});
afterEach(() => env.cleanup());

const repo = (rel: string): string => {
  const dir = join(env.work, "root", rel);
  mkdirSync(join(dir, ".git"), { recursive: true });
  return dir;
};

describe("discoverRepos", () => {
  it("finds repositories up to the depth limit and does not descend into them", () => {
    const a = repo("a");
    const b = repo("group/b");
    repo("a/nested");
    repo("g1/g2/g3/deep");
    const found = discoverRepos(join(env.work, "root"), 3);
    expect(found.map((p) => p.replace(/^.*\/root\//, ""))).toEqual([
      "a",
      "group/b",
    ]);
    expect(a && b).toBeTruthy();
  });

  it("skips linked worktrees (.git is a file), bare repos and node_modules", () => {
    const root = join(env.work, "root");
    env.write(join(root, "wt", ".git"), "gitdir: /elsewhere\n");
    mkdirSync(join(root, "bare.git", "objects"), { recursive: true });
    repo("node_modules/pkg");
    expect(discoverRepos(root, 3)).toEqual([]);
  });

  it("does not follow symlinks", () => {
    const real = repo("real");
    symlinkSync(real, join(env.work, "root", "link"));
    const found = discoverRepos(join(env.work, "root"), 3);
    expect(found).toHaveLength(1);
  });

  it("returns nothing for a missing directory", () => {
    expect(discoverRepos(join(env.work, "nope"), 3)).toEqual([]);
  });
});
