"use on demand";
import { repeated } from "../../rust/buf.ts";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { orderOf } from "../../rust/core.ts";
import { only, pinned } from "../../rust/vec.ts";
import { Relaxed, int } from "dough";
import { LocalKey } from "../model/std/thread/local.ts";

const AT_FIRST: boolean = false;

let RUNS_NO_COMPILED_PROGRAM_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
function RUNS_NO_COMPILED_PROGRAM(): Pinned<LocalKey<boolean>> {
  return (RUNS_NO_COMPILED_PROGRAM_HERE ??= pinned(new LocalKey<boolean>(AT_FIRST)));
}

export function codeGenerationFromStringsCmp(self: CodeGenerationFromStrings, other: CodeGenerationFromStrings): int {
  return orderOf(self, other);
}

/** Ordered: a level refuses everything the levels below it refuse. */
export const enum CodeGenerationFromStrings {
  Allowed,
  /**
   * `--disallow-code-generation-from-strings`, as Node.js: `eval` and the
   * `Function` constructors throw. `node:vm`, `module._compile` and `data:`
   * imports are not affected.
   */
  DisallowedLikeNode,
  /**
   * `--disallow-code-generation-from-strings=strict`: nothing turns a string
   * into script.
   */
  Strict,
}

/**
 * The value of `--disallow-code-generation-from-strings[=<value>]`; empty
 * is the bare flag.
 */
export function codeGenerationFromStringsFromFlagValue(value: Bytes): CodeGenerationFromStrings | null {
  "use inline";
  if (value.length === 0) return CodeGenerationFromStrings.DisallowedLikeNode;
  if (isText(value, "strict")) return CodeGenerationFromStrings.Strict;
  return null;
}

const LEVEL: Bytes = repeated(0 + 0, 1);
const IS_DISALLOWED_BY_COMPILED_PROGRAM: Lasting<boolean[]> = only<boolean>(false);
const IS_INTERPRETER_REMOVED: Lasting<boolean[]> = only<boolean>(false);

export function codeGenerationFromStringsByFlags(): CodeGenerationFromStrings {
  "use inline";
  const x = LEVEL[0];
  if (x === 0) return CodeGenerationFromStrings.Allowed;
  if (x === 1) return CodeGenerationFromStrings.DisallowedLikeNode;
  return CodeGenerationFromStrings.Strict;
}

export function codeGenerationFromStrings(): CodeGenerationFromStrings {
  if (isInterpreterRemoved() || isCodeGenerationDisallowedByCompiledProgram()) return CodeGenerationFromStrings.Strict;
  return codeGenerationFromStringsByFlags();
}

function isInterpreterRemoved(): boolean {
  return IS_INTERPRETER_REMOVED[0];
}

export function disallowCodeGenerationForRemovedInterpreter(): void {
  IS_INTERPRETER_REMOVED[0] = true;
}

function isCodeGenerationDisallowedByCompiledProgram(): boolean {
  return IS_DISALLOWED_BY_COMPILED_PROGRAM[0] && !runsNoCompiledProgram();
}

/** Whether this is the thread of a Worker that started from text. */
export function runsNoCompiledProgram(): boolean {
  "use inline";
  const localkey = RUNS_NO_COMPILED_PROGRAM();
  return localkey.value;
}

/** No object of the compiled program is reachable from this thread. */
export function runNoCompiledProgramOnThisThread(): void {
  "use inline";
  const localkey = RUNS_NO_COMPILED_PROGRAM();
  localkey.value = true;
}

/** Raises the level. There is no way to lower it. */
export function disallowCodeGenerationFromStrings(level: CodeGenerationFromStrings): void {
  "use inline";
  let was: u8 = LEVEL[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(LEVEL, 0, was, Math.max(was, level));
    isDone = old === was;
    was = old;
  }
}
