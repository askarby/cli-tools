import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { parse } from "smol-toml";
import { CliError } from "../shared/errors.ts";

export interface Config {
  /** Branch name patterns (`*` wildcard) that are never deleted. */
  protected: string[];
  /** Remote that "gone" is judged against. */
  remote: string;
  /** Directories `sweep` scans when none are given. */
  roots: string[];
  /** How deep `sweep` looks for repositories. */
  maxDepth: number;
}

export const DEFAULT_PROTECTED = [
  "main",
  "master",
  "develop",
  "trunk",
  "release/*",
];

export const configPath = (): string =>
  join(
    process.env["XDG_CONFIG_HOME"] || join(homedir(), ".config"),
    "scrubby",
    "config.toml",
  );

export const expandHome = (path: string): string =>
  path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;

const strings = (file: string, key: string, value: unknown): string[] => {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
    throw new CliError(`${file}: '${key}' must be a list of strings`);
  }
  return value as string[];
};

/** Reads the optional config file; a missing file means defaults. */
export const loadConfig = (): Config => {
  const defaults: Config = {
    protected: DEFAULT_PROTECTED,
    remote: "origin",
    roots: [],
    maxDepth: 3,
  };
  const file = configPath();
  if (!existsSync(file)) return defaults;
  let raw: Record<string, unknown>;
  try {
    raw = parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new CliError(`Could not parse ${file}`, (error as Error).message);
  }
  const remote = raw["remote"] ?? defaults.remote;
  if (
    typeof remote !== "string" ||
    remote.trim() === "" ||
    remote.startsWith("-")
  ) {
    throw new CliError(`${file}: 'remote' must be a remote name`);
  }
  const depth = raw["max_depth"] ?? defaults.maxDepth;
  if (
    typeof depth !== "number" ||
    !Number.isInteger(depth) ||
    depth < 1 ||
    depth > 8
  ) {
    throw new CliError(`${file}: 'max_depth' must be an integer from 1 to 8`);
  }
  const roots = strings(file, "roots", raw["roots"] ?? []).map(expandHome);
  for (const root of roots) {
    if (!isAbsolute(root)) {
      throw new CliError(
        `${file}: root "${root}" must be absolute or start with ~/`,
      );
    }
  }
  return {
    protected:
      raw["protected"] === undefined
        ? defaults.protected
        : strings(file, "protected", raw["protected"]),
    remote,
    roots,
    maxDepth: depth,
  };
};
