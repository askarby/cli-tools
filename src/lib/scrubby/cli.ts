import type { Command } from "commander";
import { buildProgram as build, runCli, type CliSpec } from "../shared/cli.ts";
import { clackPrompts, type Prompts } from "../shared/prompts.ts";
import { c } from "../shared/ui.ts";
import type { Exec } from "./git.ts";
import { execGit } from "./git.ts";
import { register as branches } from "./commands/branches.ts";
import { register as status } from "./commands/status.ts";
import { register as sweep } from "./commands/sweep.ts";
import { register as work } from "./commands/work.ts";

const EXAMPLES =
  "\n" +
  c.bold("Examples:") +
  "\n  scrubby status               " +
  c.gray("what could be cleared here") +
  "\n  scrubby work                 " +
  c.gray("pick what to discard (interactive)") +
  "\n  scrubby work --everything -n " +
  c.gray("preview clearing all changes") +
  "\n  scrubby branches             " +
  c.gray("delete branches gone from origin") +
  "\n  scrubby sweep ~/code         " +
  c.gray("status of every repo below a directory") +
  "\n  scrubby sweep ~/code --branches -n " +
  c.gray("preview deleting gone branches everywhere") +
  "\n";

/** Everything interactive, injectable for tests. */
export interface Deps {
  prompts: Prompts;
  isInteractive: () => boolean;
  /** Runs git; replaced in tests. */
  exec: Exec;
}

export const defaultDeps: Deps = {
  prompts: clackPrompts,
  isInteractive: () => Boolean(process.stdin.isTTY && process.stdout.isTTY),
  exec: execGit,
};

const spec: CliSpec<Deps> = {
  name: "scrubby",
  description: "Clean git repositories: discard work, delete gone branches",
  helpText: EXAMPLES,
  registrars: [status, work, branches, sweep],
};

export const buildProgram = (deps: Deps = defaultDeps): Command =>
  build(spec, deps);

export const run = (argv: string[], deps: Deps = defaultDeps): Promise<void> =>
  runCli(spec, argv, deps);
