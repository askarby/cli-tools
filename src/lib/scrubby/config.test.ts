import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { join } from "node:path";
import { createEnvironment, type Environment } from "../shared/test-harness.ts";
import { DEFAULT_PROTECTED, loadConfig } from "./config.ts";

let env: Environment;
beforeEach(() => {
  env = createEnvironment();
});
afterEach(() => env.cleanup());

const write = (body: string): void => {
  env.write(join(env.home, ".config", "scrubby", "config.toml"), body);
};

describe("loadConfig", () => {
  it("uses defaults without a file", () => {
    expect(loadConfig()).toEqual({
      protected: DEFAULT_PROTECTED,
      remote: "origin",
      roots: [],
      maxDepth: 3,
    });
  });

  it("reads and expands values", () => {
    write(
      'remote = "upstream"\nroots = ["~/code"]\nmax_depth = 2\nprotected = ["main"]\n',
    );
    expect(loadConfig()).toEqual({
      protected: ["main"],
      remote: "upstream",
      roots: [join(env.home, "code")],
      maxDepth: 2,
    });
  });

  it.each([
    ['remote = "-x"'],
    ["max_depth = 99"],
    ['roots = ["relative/dir"]'],
    ["protected = 3"],
    ["this is not toml"],
  ])("rejects %s", (body) => {
    write(body + "\n");
    expect(() => loadConfig()).toThrow();
  });
});
