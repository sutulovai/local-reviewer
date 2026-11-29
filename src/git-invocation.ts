import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};

const CONSTRAINED_ARGS = [
  "--no-optional-locks",
  "-c",
  "core.fsmonitor=off",
  "-c",
  "core.untrackedCache=off",
] as const;

export async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await run("git", [...CONSTRAINED_ARGS, ...args], {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}
