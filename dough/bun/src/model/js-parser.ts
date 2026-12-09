"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { putOffParsing } from "../../rust/threads.ts";
import { isWithThreads } from "dough";
import type { Expr } from "../ast/expr.ts";
import type { Log, Range, Source } from "../ast/index.ts";
import { bunMacroContextCall } from "../js-parser-jsc/macro.ts";
import { ErrorKind, ThrownJsParserErrorError } from "../js-parser/error.ts";
import type { MacroContext } from "../js-parser/index.ts";

export function call(
  it: MacroContext,
  path: Bytes,
  dir: Bytes,
  log: Log,
  source: Pinned<Source>,
  range: Range,
  caller: Expr,
  name: Bytes,
): Expr {
  "use inline";
  if (isWithThreads()) {
    putOffParsing();
    throw new ThrownJsParserErrorError({ kind: ErrorKind.MacroFailed });
  }
  return bunMacroContextCall(it, path, dir, log, source, range, caller, name);
}
