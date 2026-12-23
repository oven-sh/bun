// Copyright (C) 2011-2022 Apple Inc. All rights reserved.
// Copyright (C) 2026 Anthropic PBC.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.

// What the three programs have in common: the command line, and how an output is written.

import { closeSync, existsSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { IncludeOptions, Program } from "./parser.ts";

interface CommandLine extends IncludeOptions {
  readonly operands: readonly string[];
  readonly options: ReadonlyMap<string, string>;
  readonly depfile: string | undefined;
}

export function parseCommandLine(operandNames: readonly string[], extraOptionNames: readonly string[] = []): CommandLine {
  const optionNames = [...extraOptionNames, "webkit-additions-path", "depfile"];
  function fail(problem: string): never {
    const usage = [process.argv[1], "[-I<directory>...]", ...operandNames, ...optionNames.map(name => `[--${name}=<value>]`)];
    console.error(`${problem}\nUsage: bun ${usage.join(" ")}`);
    process.exit(1);
  }

  const includeDirs: string[] = [];
  const operands: string[] = [];
  const options = new Map<string, string>();
  const rest = process.argv.slice(2);
  for (let argument; (argument = rest.shift()) !== undefined;) {
    if (argument.startsWith("-I")) {
      includeDirs.push(argument.slice("-I".length));
    } else if (argument.startsWith("-")) {
      const [, name, value = rest.shift()] = /^--([^=]*)(?:=(.*))?$/.exec(argument) ?? fail(`Invalid option: ${argument}`);
      if (!optionNames.includes(name)) fail(`Invalid option: ${argument}`);
      options.set(name, value ?? fail(`Missing value: ${argument}`));
    } else {
      operands.push(argument);
    }
  }
  if (operands.length < operandNames.length) fail(`Missing ${operandNames[operands.length]}`);
  return { includeDirs, operands, options, webkitAdditionsPath: options.get("webkit-additions-path"), depfile: options.get("depfile") };
}

export function splitList(list: string): string[] {
  return list.match(/[^,\s]+/g) ?? [];
}

/** Whether an earlier run has left its depfile, and `inputHash` as the first or last line of its output. */
export function isUpToDate({ depfile }: CommandLine, outputFile: string, inputHash: string, line: "first" | "last"): boolean {
  if (!existsSync(outputFile) || (depfile !== undefined && !existsSync(depfile))) return false;
  const output = readFileSync(outputFile);
  return (line === "first" ? output.subarray(0, inputHash.length) : output.subarray(-inputHash.length)).toString() === inputHash;
}

function shellEscape(word: string): string {
  return word.replace(/[^\w\-.,:+/@]/gu, "\\$&");
}

export function writeOutput(
  { depfile }: CommandLine,
  program: Program,
  outputFile: string,
  text: string | Buffer,
  hashLine: "first" | "last",
): void {
  if (depfile !== undefined)
    writeFileSync(depfile, `${shellEscape(outputFile)}: ${[...program.sources].sort().map(shellEscape).join(" ")}\n`);
  if (hashLine === "first") {
    // Half an output would have its hash, and pass for a whole one.
    writeFileSync(`${outputFile}.part`, text);
    renameSync(`${outputFile}.part`, outputFile);
    return;
  }
  // In place, because Windows does not rename over a file that something has open. Given a path, Bun's writeFileSync() truncates only
  // afterwards, so an interrupted one would leave the old hash at the end.
  const file = openSync(outputFile, "w");
  writeFileSync(file, text);
  closeSync(file);
}
