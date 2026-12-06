import { describe, expect, it } from "vitest";
import {
  classifyBranches,
  inScope,
  matchesPattern,
  parseBranches,
  parseStatus,
  type BranchInfo,
} from "./inspect.ts";

describe("parseStatus", () => {
  it("sorts entries into categories", () => {
    const raw = [
      "M  staged.txt",
      " M unstaged.txt",
      "MM both.txt",
      "A  added.txt",
      "?? new.txt",
      "!! build/",
      "R  moved.txt",
      "old.txt",
      "UU conflict.txt",
      "",
    ].join("\0");
    const s = parseStatus(raw);
    expect(s.staged.map((e) => e.path)).toEqual([
      "staged.txt",
      "both.txt",
      "added.txt",
      "moved.txt",
    ]);
    expect(s.unstaged.map((e) => e.path)).toEqual(["unstaged.txt", "both.txt"]);
    expect(s.untracked).toEqual(["new.txt"]);
    expect(s.ignored).toEqual(["build/"]);
    expect(s.unmerged).toEqual(["conflict.txt"]);
    expect(s.staged.find((e) => e.path === "moved.txt")?.origPath).toBe(
      "old.txt",
    );
  });

  it("copes with empty output and spaces in names", () => {
    expect(parseStatus("").staged).toEqual([]);
    expect(parseStatus("?? with space.txt\0").untracked).toEqual([
      "with space.txt",
    ]);
  });
});

const branch = (name: string, extra: Partial<BranchInfo> = {}): BranchInfo => ({
  name,
  sha: "abc1234",
  upstream: `origin/${name}`,
  track: "",
  date: "2026-01-01",
  subject: "msg",
  current: false,
  ...extra,
});

describe("parseBranches", () => {
  it("reads the for-each-ref format", () => {
    const [b] = parseBranches(
      "feat\0abc\0origin/feat\0[gone]\x002026-01-02\0do it\0*\n",
    );
    expect(b).toEqual({
      name: "feat",
      sha: "abc",
      upstream: "origin/feat",
      track: "[gone]",
      date: "2026-01-02",
      subject: "do it",
      current: true,
    });
  });
});

describe("classifyBranches", () => {
  const base = {
    remoteNames: new Set(["main"]),
    merged: new Set<string>(),
    defaultBranch: "main",
    worktreeBranches: new Set<string>(),
    protectedPatterns: ["main", "release/*"],
  };
  const opts = { includeUnpushed: false, merged: false };

  it("offers gone branches and counts hidden unpushed ones", () => {
    const r = classifyBranches(
      {
        ...base,
        branches: [
          branch("gone", { track: "[gone]" }),
          branch("alive", { track: "[ahead 1]" }),
          branch("local", { upstream: "" }),
        ],
      },
      opts,
    );
    expect(r.candidates.map((b) => b.name)).toEqual(["gone"]);
    expect(r.unpushedHidden).toBe(1);
  });

  it("offers unpushed and merged branches only on request", () => {
    const input = {
      ...base,
      merged: new Set(["done"]),
      branches: [branch("local", { upstream: "" }), branch("done")],
    };
    expect(
      classifyBranches(input, {
        includeUnpushed: true,
        merged: false,
      }).candidates.map((b) => b.name),
    ).toEqual(["local"]);
    expect(
      classifyBranches(input, {
        includeUnpushed: false,
        merged: true,
      }).candidates.map((b) => b.name),
    ).toEqual(["done"]);
  });

  it("never offers current, default, worktree or protected branches", () => {
    const gone = { track: "[gone]" };
    const r = classifyBranches(
      {
        ...base,
        worktreeBranches: new Set(["wt"]),
        branches: [
          branch("cur", { ...gone, current: true }),
          branch("main", gone),
          branch("wt", gone),
          branch("release/2", gone),
          branch("ok", gone),
        ],
      },
      opts,
    );
    expect(r.candidates.map((b) => b.name)).toEqual(["ok"]);
    expect(r.skipped.map((s) => s.reason)).toEqual([
      "checked out",
      "default branch",
      "checked out in another worktree",
      "protected",
    ]);
  });
});

describe("matchesPattern / inScope", () => {
  it("matches wildcards literally otherwise", () => {
    expect(matchesPattern("release/1.0", "release/*")).toBe(true);
    expect(matchesPattern("releases", "release/*")).toBe(false);
    expect(matchesPattern("a.b", "a.b")).toBe(true);
    expect(matchesPattern("axb", "a.b")).toBe(false);
  });

  it("treats scope as a path prefix on segment boundaries", () => {
    expect(inScope("src/a.ts", "src")).toBe(true);
    expect(inScope("src", "src/")).toBe(true);
    expect(inScope("srcs/a.ts", "src")).toBe(false);
  });
});
