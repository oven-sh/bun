"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { caught } from "../../rust/core.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import { ThrownBindgenError } from "../common/records.ts";
import { JS_LOCAL_NULL, JS_LOCAL_UNDEFINED, hostFnReturn, hostFnReturn2, hostFnReturn3, toJsString, utf8_VecU8 } from "../jsc/bindgen.ts";
import { adoptString } from "../jsc/bindgen/extern-types.ts";
import type { BuildMessage } from "../jsc/build-message.ts";
import { escapeRegExp, escapeRegExpForPackageNameMatching, toUtf16AllocSentinel } from "../jsc/bun-string-jsc.ts";
import { namesForTesting } from "../jsc/bytecode-order-recorder.ts";
import { fmtString } from "../jsc/fmt-jsc.ts";
import { WrapperGuard } from "../jsc/index.ts";
import type { ResolveMessage } from "../jsc/resolve-message.ts";
import type { WTFStringImplStruct } from "../model/alloc.ts";
import { JsScopeWith } from "../model/jsc/bindgen.ts";
import { externBytesGet } from "../model/jsc/bindgen/extern-types.ts";
import type { JSValue } from "../model/jsc/js-value.ts";

export const enum BytecodeOrderNamesKind {
  Unknown,
  Unnamed,
  Lines,
}
export type BytecodeOrderNames =
  | { readonly kind: BytecodeOrderNamesKind.Unknown }
  | { readonly kind: BytecodeOrderNamesKind.Unnamed }
  | { readonly kind: BytecodeOrderNamesKind.Lines; readonly value: Pinned<Buf> };

function bytecodeOrderNamesIntoJs(self: BytecodeOrderNames): JSValue {
  switch (self.kind) {
    case BytecodeOrderNamesKind.Unknown:
      return JS_LOCAL_UNDEFINED;
    case BytecodeOrderNamesKind.Unnamed:
      return JS_LOCAL_NULL;
    case BytecodeOrderNamesKind.Lines:
      return utf8_VecU8(self.value);
  }
}

export const enum BytecodeOrderTextKind {
  /** `"module"` */
  Module,
  /** `"script"` */
  Script,
  /** `"builtin"` */
  Builtin,
  /** `"internal"` */
  Internal,
}

export function Bun__Bindgen__BytecodeOrderRecorder__namesForTesting(
  global: true | null,
  text: Bytes | null,
  kind: BytecodeOrderTextKind,
  chunkPaths: Bytes | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const text2 = externBytesGet(text);
    return hostFnReturn2<BytecodeOrderNames>(namesForTesting(text2, kind, chunkPaths), value => bytecodeOrderNamesIntoJs(value));
  });
}

export function Bun__Bindgen__BunStringJsc__escapeRegExp(global: true | null, input: Pinned<WTFStringImplStruct> | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const input2 = adoptString(input);
    const result = caught((): Pinned<Buf> => escapeRegExp(input2), ThrownJsError);
    return hostFnReturn3<Pinned<Buf> | ThrownJsError, Pinned<Buf>>(result, (value: Pinned<Buf>): JSValue => utf8_VecU8(value));
  });
}

export function Bun__Bindgen__BunStringJsc__escapeRegExpForPackageNameMatching(
  global: true | null,
  input: Pinned<WTFStringImplStruct> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const input2 = adoptString(input);
    const result = caught((): Pinned<Buf> => escapeRegExpForPackageNameMatching(input2), ThrownJsError);
    return hostFnReturn3<Pinned<Buf> | ThrownJsError, Pinned<Buf>>(result, (value: Pinned<Buf>): JSValue => utf8_VecU8(value));
  });
}

export function Bun__Bindgen__BunStringJsc__toUTF16AllocSentinel(global: true | null, bytes: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const bytes2 = externBytesGet(bytes);
    const result = caught(() => toUtf16AllocSentinel(bytes2), ThrownBindgenError);
    return hostFnReturn<CoreString | ThrownBindgenError, CoreString>(result, value => toJsString(value));
  });
}

export const enum FmtJscFormatter {
  /** `"highlight-javascript"` */
  HighlightJavascript,
  /** `"highlight-javascript-redacted"` */
  HighlightJavascriptRedacted,
  /** `"escape-powershell"` */
  EscapePowershell,
}

export function Bun__Bindgen__FmtJsc__fmtString(global: true | null, code: Bytes | null, formatter: FmtJscFormatter): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const code2 = externBytesGet(code);
    const result = caught(() => fmtString(code2, formatter), ThrownJsError);
    return hostFnReturn3<CoreString | ThrownJsError, CoreString>(result, value => toJsString(value));
  });
}

export function jsBuildMessageFromJs(value: JSValue): WrapperGuard<BuildMessage> | null {
  return WrapperGuard.new<BuildMessage>(value, null);
}

export function jsResolveMessageFromJs(value: JSValue): WrapperGuard<ResolveMessage> | null {
  return WrapperGuard.new<ResolveMessage>(value, null);
}
