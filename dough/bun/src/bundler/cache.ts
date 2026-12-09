"use on demand";
"use among threads";
import { bytesNear } from "../../rust/bytes.ts";
import { caught, failureOf } from "../../rust/core.ts";
import { letters } from "dough";
import { Log, RANGE_None, type Source } from "../ast/index.ts";
import { trim } from "../bun-alloc/index.ts";
import { ThrownBundlerErrorError, errorFromJsParserErrorError } from "./error.ts";
import { ThrownJsParserErrorError, errorName } from "../js-parser/error.ts";
import type { Define, Result } from "../js-parser/index.ts";
import { type Options, Parser, type TranspilerCache } from "../js-parser/parse/parse-entry.ts";
import type { ScanPassResult } from "../js-parser/parser.ts";
import { appendTo } from "../model/ast.ts";

export function javaScriptParse(
  opts: Pinned<Options>,
  defines: Pinned<Define>,
  log: Log,
  source: Pinned<Source>,
  cache: TranspilerCache | null,
): Result | null {
  const tempLog = Log.init();
  tempLog.level = log.level;
  const parser = caught(() => Parser.init(opts, tempLog, source, defines), ThrownJsParserErrorError);
  if (parser instanceof ThrownJsParserErrorError) {
    appendTo(tempLog, log);
    return null;
  }
  const r = caught(() => parser.parseWithCache(cache), ThrownJsParserErrorError);
  if (r instanceof ThrownJsParserErrorError) {
    const err = r.error;
    // `Parser.parse` consumes `self`, so `parser` is gone in this
    // arm. The `&'a mut temp_log` it held is released, so read
    // `tempLog.errors` directly. The lexer range is lost; fall
    // back to `Range.None`.
    // TODO: thread the failing token range through the `Err`
    // payload (make `_parse` return a `(Error, Range)` pair) so the
    // diagnostic points at the failing token.
    if (tempLog.errors === 0) log.addRangeError(source, RANGE_None, bytesNear(errorName(err)));
    appendTo(tempLog, log);
    return null;
  }
  let result3: Result;
  // The parser halts on every logged error.
  result3 = r;
  appendTo(tempLog, log);
  return result3;
}

export function javaScriptScan(
  scanPassResult: Pinned<ScanPassResult>,
  opts: Pinned<Options>,
  defines: Pinned<Define>,
  log: Log,
  source: Pinned<Source>,
): void {
  if (trim(source.getContents(), letters("\n\t\r ")).length === 0) return;
  const tempLog = Log.init();
  // scopeguard cannot capture &mut temp_log while it's used below;
  // explicit `appendTo` calls at each exit.
  const parser = caught(() => Parser.init(opts, tempLog, source, defines), ThrownJsParserErrorError);
  if (parser instanceof ThrownJsParserErrorError) {
    appendTo(tempLog, log);
    return;
  }
  const res = failureOf(() => parser.scanImports(scanPassResult), ThrownJsParserErrorError);
  appendTo(tempLog, log);
  try {
    if (res instanceof ThrownJsParserErrorError) throw res;
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    throw new ThrownBundlerErrorError(errorFromJsParserErrorError(e.error));
  }
}
