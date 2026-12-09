"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { Log } from "../../ahead.ts";
import { createParserOptions } from "./source-provider.ts";
import { Source } from "../../ast/index.ts";
import type { Loader } from "../../ast/loader.ts";
import { ThrownJsParserErrorError } from "../../js-parser/error.ts";
import { Define, type Result } from "../../js-parser/index.ts";
import { Parser } from "../../js-parser/parse/parse-entry.ts";
import type { TranspileSettings } from "../../sema/resolve/code/config.ts";

export function parsesInBunRun(path: Bytes, text: Bytes, loader: Loader, settings: Pinned<TranspileSettings>): boolean {
  const source = pinned(Source.initPathString(path, text));
  const options = createParserOptions(loader, settings);
  options.features.commonjsAtRuntime = true;
  options.features.lowerUsing = false;
  const define = Define.withPureGlobals(false, true);
  const log = Log.init();
  let parsed: Result | ThrownJsParserErrorError;
  try {
    parsed = Parser.init(options, log, source, define).getParse();
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    parsed = e;
  }
  return !(parsed instanceof ThrownJsParserErrorError) && !log.hasErrors();
}
