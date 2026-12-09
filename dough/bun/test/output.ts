"use dough";
import { getenv } from "dough";
import { isatty } from "node:tty";

function isSet(name: string): boolean {
  const v = getenv(name);
  return v !== undefined && v !== "" && v !== "0" && v !== "false";
}

export let hasColors = false;
export let isAgent = false;
export let isCI = false;

function code(n: string): string {
  return hasColors ? "\x1b[" + n + "m" : "";
}

export let RESET = "", BOLD = "", DIM = "", RED = "", GREEN = "", YELLOW = "", BLUE = "", MAGENTA = "", WHITE = "";

/** Before any of these is used. */
export function lookAtOutput(): void {
  hasColors = isSet("FORCE_COLOR") || (isatty(2) && !isSet("NO_COLOR"));
  isAgent = getenv("AGENT") !== undefined ? getenv("AGENT") === "1" : isSet("CLAUDECODE") || isSet("REPL_ID");
  isCI = getenv("CI") !== undefined ? isSet("CI") : ["GITHUB_ACTIONS", "BUILDKITE", "GITLAB_CI", "BUILD_ID", "CIRCLECI"].some(isSet);
  [RESET, BOLD, DIM, RED, GREEN, YELLOW, BLUE, MAGENTA, WHITE] = ["0", "1", "2", "31", "32", "33", "34", "35", "97"].map(code);
}

export function bold(s: string): string {
  return BOLD + s + RESET;
}

export function dim(s: string): string {
  return DIM + s + RESET;
}

export function red(s: string): string {
  return RED + s + RESET;
}

export function green(s: string): string {
  return GREEN + s + RESET;
}

export function say(s: string): void {
  process.stderr.write(s);
}
