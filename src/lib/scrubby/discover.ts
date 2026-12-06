import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

const SKIP = new Set(["node_modules", ".git"]);

/**
 * Finds repositories (directories holding a `.git` directory) below `root`.
 * Symlinks are not followed, linked worktrees (`.git` is a file) and bare
 * repositories are skipped, and a found repository is not searched further.
 */
export const discoverRepos = (root: string, maxDepth: number): string[] => {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    const dotGit = join(dir, ".git");
    if (existsSync(dotGit)) {
      try {
        if (lstatSync(dotGit).isDirectory()) found.push(dir);
      } catch {
        // unreadable: skip
      }
      return;
    }
    if (depth >= maxDepth) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP.has(entry.name)) continue;
      walk(join(dir, entry.name), depth + 1);
    }
  };
  let start = root;
  try {
    start = realpathSync(root);
  } catch {
    return [];
  }
  walk(start, 0);
  return found.sort();
};
