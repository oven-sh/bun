"use on demand";
"use among threads";
import { type Bytes, startsWithText } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { Loader, loaderFromString } from "../ast/loader.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import { utf8BytesSlice } from "../bun-core/string/index.ts";
import { jsGlobalObjectThrowInvalidArguments } from "../jsc/jsglobal-object.ts";
import { jsStringViewToUtf8 } from "../jsc/jsstring.ts";
import { jsValueIsString, jsValueToUtf8 } from "../jsc/jsvalue.ts";
import type { JSValue } from "../model/jsc/js-value.ts";
import { CompileTarget, ThrownCompileTargetParseError } from "../options-types/compile-target.ts";

export function loaderFromJs(loader: JSValue): Loader | null {
  if (loader.isUndefinedOrNull()) return null;
  if (!jsValueIsString(loader)) throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments("loader must be a string"));
  const loaderStr = loader.toJsStringView();
  if (loaderStr.view.isEmpty()) return null;
  const slice = jsStringViewToUtf8(loaderStr);
  const v = loaderFromString(utf8BytesSlice(slice));
  if (v === null)
    throw new ThrownJsError(
      jsGlobalObjectThrowInvalidArguments(
        "invalid loader - must be js, jsx, tsx, ts, css, json, jsonc, json5, toml, yaml, xml, text, wasm, or md",
      ),
    );
  // These are valid `Loader` variants for the bundler but have no source-text
  // transform; letting them through hits `parseUnsupportedLoader` and aborts.
  switch (v) {
    case Loader.File:
    case Loader.Napi:
    case Loader.C:
    case Loader.Base64:
    case Loader.Dataurl:
    case Loader.Bunsh:
    case Loader.Sqlite:
    case Loader.SqliteEmbedded:
    case Loader.Html:
      throw new ThrownJsError(
        jsGlobalObjectThrowInvalidArguments(`loader "${asUtf8(utf8BytesSlice(slice))}" is not supported in Bun.Transpiler`),
      );
  }
  return v;
}

export function compileTargetFromJs(value: JSValue): Pinned<CompileTarget> {
  const slice = jsValueToUtf8(value);
  if (!startsWithText(utf8BytesSlice(slice), "bun-")) {
    throw new ThrownJsError(
      jsGlobalObjectThrowInvalidArguments(`Expected compile target to start with 'bun-', got ${asUtf8(utf8BytesSlice(slice))}`),
    );
  }
  return compileTargetFromSlice(utf8BytesSlice(slice));
}

export function compileTargetFromSlice(sliceWithBunPrefix: Bytes): Pinned<CompileTarget> {
  const slice = sliceWithBunPrefix.subarray(4);
  const result = caught(() => CompileTarget.tryFrom(slice), ThrownCompileTargetParseError);
  if (!!(result instanceof ThrownCompileTargetParseError)) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`Unknown compile target: ${asUtf8(sliceWithBunPrefix)}`));
  }
  const targetParsed = pinned(result.copy());
  if (!targetParsed.isSupported()) {
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArguments(`Unsupported compile target: ${asUtf8(sliceWithBunPrefix)}`));
  }
  return targetParsed.copy();
}
