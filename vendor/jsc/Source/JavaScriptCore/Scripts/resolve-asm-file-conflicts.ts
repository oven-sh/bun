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

// Resolve conflicts in `.file` directives in assembler files. Those
// may result from inline asm statements which themselves have `.file`
// directives. As the inline asm has no idea what the next free file
// number is, it'll generally have its own numbering. To get things to
// work we have to
// 1. remap conflicting file numbers
// 2. change `.loc` directives to reference the appropriate file number.
//
// To be able to do that, we need some concept of "scope", i.e. which
// set of files a given `.loc` directive refers to. We get that by
// tracking the #APP/#NOAPP directives that the compiler emits when it
// switch to/from inline asm.
//
// In effect, we convert
//     .file 1 "foo"
//     #APP
//     .file 1 "bar"
//     .file 2 "foo"
//     .loc 1, X
//     #NOAPP
//     .loc 1, Y
// to
//     .file 1 "foo"
//     #APP
//     .file 2 "bar"
//     .file 1 "foo"
//     .loc 2, X
//     #NOAPP
//     .loc 1, Y

import { readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";

function cleanpath(path: string): string {
  return posix.normalize(path).replace(/(?<=.)\/$/, "");
}

/** What follows the number of a `.file` directive: `"path"`, or `"directory" "path"` and maybe an md5. */
function parseFileDirectiveArgs(args: string): string {
  const match = /^"((?:[^"\\]|\\.)*)"\s*(?:"((?:[^"\\]|\\.)*)"\s*(?:md5\s+(?:0x)?[0-9a-fA-F]+\s*)?)?$/.exec(args);
  if (!match) throw new Error(`Error parsing path argument to .file directive: ${args}`);
  const first = match[1]!;
  const second = match[2];
  return cleanpath(second === undefined ? first : posix.isAbsolute(second) ? second : posix.join(first, second));
}

// Keep track of which fileno is assigned to which file path. We call
// the fileno a 'slot'.
class FileSlotTracker {
  readonly parent: FileSlotTracker | undefined;
  /** From a path to its global slot. */
  readonly paths: Map<string, number>;
  /** From our own local slots (i.e. within an APP section) to a global slot. */
  readonly slotMap = new Map<number, number>();

  constructor(parent?: FileSlotTracker) {
    this.parent = parent;
    this.paths = parent?.paths ?? new Map();
  }

  /** Returns the global slot, which .file directives that specify the same path share. */
  registerPath(path: string, slot: number): number {
    let globalSlot = this.paths.get(path);
    if (globalSlot === undefined) {
      globalSlot = this.paths.size + 1;
      // Don't allow slot gaps. Technically we could handle them, but
      // they should never happen; bail now rather than papering over
      // an earlier error.
      if (slot > globalSlot) throw new Error(`File wants slot ${slot} but only seen ${globalSlot} so far`);
      this.paths.set(path, globalSlot);
    }
    this.slotMap.set(slot, globalSlot);
    return globalSlot;
  }

  remapSlot(slot: number): number {
    // A top-level inline asm statement defines its own files. One in a function defines none, and refers to the compiler's.
    const globalSlot = this.slotMap.size ? this.slotMap.get(slot) : this.parent?.remapSlot(slot);
    if (globalSlot === undefined) throw new Error(`No global slot for ${slot}`);
    return globalSlot;
  }
}

class FileConflictResolver {
  tracker = new FileSlotTracker();

  resolve(line: string): string {
    const loc = /^(\s*\.loc\s+)(\d+)(\s+\d.*)$/s.exec(line);
    if (loc) return `${loc[1]}${this.tracker.remapSlot(Number(loc[2]))}${loc[3]}`;

    const file = /^\s*\.file\s+(\d+)(?:\s+|$)(.*)$/s.exec(line);
    if (file) {
      const slot = Number(file[1]);
      const path = parseFileDirectiveArgs(file[2]!);
      return `\t.file\t${slot === 0 ? 0 : this.tracker.registerPath(path, slot)} ${file[2]}`;
    }

    if (/^#\s*APP/.test(line)) {
      if (this.tracker.parent) throw new Error("#APP but already in #APP");
      this.tracker = new FileSlotTracker(this.tracker);
    } else if (/^#\s*NO_APP/.test(line)) {
      if (!this.tracker.parent) throw new Error("#NO_APP but was not in #APP");
      this.tracker = this.tracker.parent;
    }
    return line;
  }
}

export function resolveAsmFileConflicts(inpath: string, outpath: string): void {
  const resolver = new FileConflictResolver();
  // latin1 passes every byte through.
  const input = readFileSync(inpath, "latin1");
  const output = input.replace(/^(?:[ \t]*\.(?:file|loc)|#)[^\n]*/gm, (line, offset: number) => {
    try {
      return resolver.resolve(line);
    } catch (error) {
      throw new Error(`${inpath}:${input.slice(0, offset).split("\n").length}: ${(error as Error).message}`);
    }
  });
  writeFileSync(outpath, output, "latin1");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    console.error(`Usage: ${import.meta.file} input output`);
    process.exit(2);
  }
  resolveAsmFileConflicts(args[0]!, args[1]!);
}
