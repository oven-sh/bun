// Copyright (C) 2020 Igalia S. L.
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

// Wrapper for a .cpp -> .o compilation command. It
// 1. converts the command to generate a `.s' file
// 2. runs the ASM postprocessor on it to generate the final `.s` file
// 3. assembles the `.s` file to a `.o` file

import { renameSync, rmSync } from "node:fs";
import { resolveAsmFileConflicts } from "./resolve-asm-file-conflicts.ts";

const args = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(3);
}

function indexNoFail(matches: (arg: string) => boolean, message: string): number {
  const index = args.findIndex(matches);
  return index < 0 ? fail(message) : index;
}

// The path as it appears here (coming from a cmake rule) is likely to be different to the
// anonymous argument to the compilation command. However, it will be a suffix of that.
function extractInput(): string {
  const prefix = "-DPOSTPROCESS_ASM=";
  const index = indexNoFail(arg => arg.startsWith(prefix), "No `-DPOSTPROCESS_ASM` argument");
  const path = args[index]!.slice(prefix.length);
  if (!path) fail("Empty path in -DPOSTPROCESS_ASM=");
  // We only need this to be defined for the preprocessor (not any wrapper) from now on.
  args[index] = "-DPOSTPROCESS_ASM";
  return path;
}

function runCmd(cmd: string[]): void {
  const { success, exitCode, signalCode } = Bun.spawnSync(cmd, { stdio: ["inherit", "inherit", "inherit"] });
  if (success) return;
  console.error(`Error running cmd: ${cmd[0]}: ${signalCode ?? `exit ${exitCode}`}`);
  process.exit(exitCode || 1);
}

const inputPath = extractInput();
const inputIndex = indexNoFail(arg => arg.endsWith(inputPath), `No argument ends with ${inputPath}`);
const compileIndex = indexNoFail(arg => arg === "-c", "No `-c` argument");
const outputIndex = indexNoFail(arg => arg === "-o", "No `-o` argument") + 1;
const objectPath = args[outputIndex] ?? fail("No argument to `-o`");
if (!objectPath.endsWith(".o")) fail(`Output file name not an object file: \`${objectPath}\``);

// The name of the .dwo file that the compiler embeds comes from this name, so only the extension may differ from the object's.
const asmPath = `${objectPath.slice(0, -2)}.s`;
const unresolvedPath = `${objectPath.slice(0, -2)}.pre.s`;
process.on("exit", () => [asmPath, unresolvedPath].forEach(path => rmSync(path, { force: true })));

runCmd(args.with(compileIndex, "-S").with(outputIndex, asmPath));
// Not in place: what ccache leaves there can be a hard link into its cache.
renameSync(asmPath, unresolvedPath);
resolveAsmFileConflicts(unresolvedPath, asmPath);
runCmd(args.with(inputIndex, asmPath));
