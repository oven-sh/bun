/**
 * What a command says it read, in the two forms compilers say it.
 */

import { BuildError } from "./error.ts";

/**
 * A backslash escapes a space, a `#` or a colon, as gcc and clang write them; any other one is part of a Windows
 * path. Before a space, 2N+1 backslashes are N and the space, and 2N end the name.
 */
const word = /(?:(?:\\\\)*\\ |\\+|[^\\ \t\r]+)+/g;
const escape = /(\\+)( |#|:)|\$\$/g;
const unescape = (_: string, run?: string, char?: string): string =>
  run === undefined ? "$" : run.slice(char === " " ? (run.length + 1) / 2 : 1) + char;

/** The prerequisites of every rule of a Makefile-style depfile. */
export function parseDepfile(text: string, path: string): string[] {
  const read = new Set<string>();
  for (const rule of text.replace(/\\\r?\n/g, "\t").split("\n")) {
    const words = rule.match(word) ?? [];
    const colon = words.findIndex(w => w.endsWith(":"));
    if (colon < 0 && words.length > 0) throw new BuildError(`a depfile has no colon in: ${rule}`, { file: path });
    for (const prerequisite of words.slice(colon + 1)) read.add(prerequisite.replace(escape, unescape));
  }
  return [...read];
}

const INCLUDING = "Note: including file: ";

/** The path in a line of `/showIncludes`, or undefined for any other line. */
export function includedFile(line: string): string | undefined {
  return line.startsWith(INCLUDING) ? line.slice(INCLUDING.length).trimStart() : undefined;
}

/** `/showIncludes` has no `-MMD`: it names the toolchain's and the SDK's headers too, thousands of times over. */
export function isSystemInclude(path: string): boolean {
  return /program files|microsoft visual studio/i.test(path);
}
