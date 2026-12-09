"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { ToPlace } from "../../rust/pointers.ts";
import { Vec } from "../../rust/vec.ts";
import { Bun__Bindgen__ColorChannels__fromJS, ThrownJsError } from "../ahead.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import { ThrownBindgenError } from "../common/records.ts";
import { color } from "../css-jsc/color-js.ts";
import {
  attrTest,
  minifyErrorTestWithOptions,
  minifyTest,
  minifyTestWithOptions,
  prefixTest,
  prefixTestWithOptions,
  test,
  testWithOptions,
} from "../css-jsc/css-internals.ts";
import { JS_LOCAL_NULL, hostFnReturn, hostFnReturn3, toJsF64, toJsString, toJsU32, toJsU8, utf8_VecU8 } from "../jsc/bindgen.ts";
import { JsScopeWith } from "../model/jsc/bindgen.ts";
import { externBytesGet } from "../model/jsc/bindgen/extern-types.ts";
import { toJsObject } from "../model/jsc/bindgen/to-js.ts";
import { JSVALUE_ZERO, type JSValue } from "../model/jsc/js-value.ts";
import { callFalseIsThrow } from "../model/jsc/top-exception-scope.ts";

export class ColorChannels implements Value {
  constructor(
    readonly r: number,
    readonly g: number,
    readonly b: number,
    readonly a: number | null,
  ) {}

  static fromExtern(value: ExternColorChannels): ColorChannels {
    "use inline";
    return new ColorChannels(value.r, value.g, value.b, value.a);
  }

  static fromJs(value: JSValue): ColorChannels {
    let result: ExternColorChannels | null = null as ExternColorChannels | null;
    callFalseIsThrow(() =>
      Bun__Bindgen__ColorChannels__fromJS(
        value,
        new ToPlace<ExternColorChannels>(
          () => result!,
          externColorChannels => {
            result = externColorChannels;
          },
        ),
      ),
    );
    return ColorChannels.fromExtern(result!);
  }
}

export class ExternColorChannels implements Value {
  constructor(
    readonly r: number,
    readonly g: number,
    readonly b: number,
    readonly a: number | null,
  ) {}
}

export const enum ColorInputKind {
  Missing,
  Number,
  List,
  Buffer,
  Channels,
  Text,
}
export type ColorInput =
  | { readonly kind: ColorInputKind.Missing }
  | { readonly kind: ColorInputKind.Number; readonly value: number }
  | { readonly kind: ColorInputKind.List; readonly value: JSValue }
  | { readonly kind: ColorInputKind.Buffer; readonly value: JSValue }
  | { readonly kind: ColorInputKind.Channels; readonly value: ColorChannels }
  | { readonly kind: ColorInputKind.Text; readonly value: Bytes };

export class ExternColorInput implements Value {
  constructor(
    readonly data: Pinned<ExternColorInputData>,
    readonly tag: u8,
  ) {}
}

export class ExternColorInputData implements Value {
  constructor(
    public number: number,
    readonly list: JSValue,
    readonly channels: ExternColorChannels,
    readonly text: Bytes | null,
  ) {}
}

function colorInputFromExtern(value: ExternColorInput): ColorInput {
  switch (value.tag) {
    case 0:
      return { kind: ColorInputKind.Missing };
    case 1:
      return { kind: ColorInputKind.Number, value: value.data.number };
    case 2:
      return { kind: ColorInputKind.List, value: value.data.list };
    case 3:
      return { kind: ColorInputKind.Buffer, value: value.data.list };
    case 4:
      return { kind: ColorInputKind.Channels, value: ColorChannels.fromExtern(value.data.channels) };
    case 5:
      return { kind: ColorInputKind.Text, value: externBytesGet(value.data.text) };
    default:
      unreachable();
  }
}

export class ColorOutputChannels implements Value {
  constructor(
    readonly r: u8,
    readonly g: u8,
    readonly b: u8,
    readonly a: number | null,
  ) {}

  intoJs(): JSValue {
    const u82 = toJsU8(this.r);
    const u83 = toJsU8(this.g);
    const u84 = toJsU8(this.b);
    const value = this.a;
    const values = value !== null ? toJsF64(value) : JSVALUE_ZERO;
    return toJsObject(4, 0, false, [u82, u83, u84, values]);
  }
}

export const enum ColorOutputKind {
  Text,
  Css,
  Number,
  List,
  Channels,
}
export type ColorOutput =
  | { readonly kind: ColorOutputKind.Text; readonly value: CoreString }
  | { readonly kind: ColorOutputKind.Css; readonly value: Pinned<Buf> }
  | { readonly kind: ColorOutputKind.Number; readonly value: u32 }
  | { readonly kind: ColorOutputKind.List; readonly value: JSValue }
  | { readonly kind: ColorOutputKind.Channels; readonly value: ColorOutputChannels };

function colorOutputIntoJs(self: ColorOutput): JSValue {
  switch (self.kind) {
    case ColorOutputKind.Text:
      return toJsString(self.value);
    case ColorOutputKind.Css:
      return utf8_VecU8(self.value);
    case ColorOutputKind.Number:
      return toJsU32(self.value);
    case ColorOutputKind.List:
      return self.value;
    case ColorOutputKind.Channels:
      return self.value.intoJs();
  }
}

export const enum OutputColorFormat {
  /** `"ansi"` */
  Ansi,
  /** `"ansi-16"` */
  Ansi16,
  /** `"ansi-16m"` */
  Ansi16m,
  /** `"ansi-256"` */
  Ansi256,
  /** `"css"` */
  Css,
  /** `"hex"` */
  Hex,
  /** `"HEX"` */
  HexUpper,
  /** `"hsl"` */
  Hsl,
  /** `"lab"` */
  Lab,
  /** `"number"` */
  Number,
  /** `"rgb"` */
  Rgb,
  /** `"rgba"` */
  Rgba,
  /** `"[rgb]"` */
  RgbArray,
  /** `"[rgba]"` */
  RgbaArray,
  /** `"{rgb}"` */
  RgbObject,
  /** `"{rgba}"` */
  RgbaObject,
}

export function Bun__Bindgen__ColorJs__color(
  global: true | null,
  input: Gc<Ref<ExternColorInput>> | null,
  outputFormat: OutputColorFormat,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const input2 = colorInputFromExtern(input!.value);
    const result = caught(() => color(input2, outputFormat), ThrownBindgenError);
    return hostFnReturn<ColorOutput | null | ThrownBindgenError, ColorOutput | null>(result, value => {
      if (value !== null) return colorOutputIntoJs(value);
      return JS_LOCAL_NULL;
    });
  });
}

export class BrowserTargets implements Value {
  constructor(
    public android: u32 | null,
    readonly chrome: u32 | null,
    readonly edge: u32 | null,
    readonly firefox: u32 | null,
    readonly ie: u32 | null,
    readonly iosSaf: u32 | null,
    readonly opera: u32 | null,
    readonly safari: u32 | null,
    readonly samsung: u32 | null,
  ) {}

  static fromExtern(value: Pinned<ExternBrowserTargets>): Pinned<BrowserTargets> {
    "use inline";
    return new BrowserTargets(
      value.android,
      value.chrome,
      value.edge,
      value.firefox,
      value.ie,
      value.iosSaf,
      value.opera,
      value.safari,
      value.samsung,
    );
  }
}

export class ExternBrowserTargets implements Value {
  constructor(
    public android: u32 | null,
    readonly chrome: u32 | null,
    readonly edge: u32 | null,
    readonly firefox: u32 | null,
    readonly ie: u32 | null,
    readonly iosSaf: u32 | null,
    readonly opera: u32 | null,
    readonly safari: u32 | null,
    readonly samsung: u32 | null,
  ) {}
}

export const enum CssParserFlag {
  /** `"DEEP_SELECTOR_COMBINATOR"` */
  DeepSelectorCombinator,
}

export class CssParserOptions implements Value {
  constructor(readonly flags: Pinned<Vec<CssParserFlag>> | null) {}

  static fromExtern(value: Pinned<Vec<CssParserFlag>> | null): CssParserOptions {
    return new CssParserOptions(value);
  }
}

export const enum CssTestOutputKind {
  Code,
  Failure,
}
export type CssTestOutput =
  | { readonly kind: CssTestOutputKind.Code; readonly value: Pinned<Buf> }
  | { readonly kind: CssTestOutputKind.Failure; readonly value: JSValue };

function cssTestOutputIntoJs(self: CssTestOutput): JSValue {
  if (self.kind === CssTestOutputKind.Code) return utf8_VecU8(self.value);
  return self.value;
}

export function Bun__Bindgen__CssInternals__attrTest(
  global: true | null,
  source: Bytes | null,
  expected: Bytes | null,
  minify: boolean,
  targets: Gc<Ref<Pinned<ExternBrowserTargets> | null>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = externBytesGet(source);
    const expected2 = externBytesGet(expected);
    const externBrowserTargets = targets!.value;
    const targets2 = externBrowserTargets !== null ? BrowserTargets.fromExtern(externBrowserTargets) : null;
    const result = caught((): CssTestOutput => attrTest(source2, expected2, minify, targets2), ThrownJsError);
    return hostFnReturn3<CssTestOutput | ThrownJsError, CssTestOutput>(result, value => cssTestOutputIntoJs(value));
  });
}

export function Bun__Bindgen__CssInternals__minifyErrorTestWithOptions(
  global: true | null,
  source: Bytes | null,
  expected: Bytes | null,
  options: Gc<Ref<Pinned<Vec<CssParserFlag>> | null | undefined>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = externBytesGet(source);
    const expected2 = externBytesGet(expected);
    const cssParserFlags = options!.value;
    const options2 = cssParserFlags !== undefined ? CssParserOptions.fromExtern(cssParserFlags) : null;
    const result = caught(() => minifyErrorTestWithOptions(source2, expected2, options2), ThrownJsError);
    return hostFnReturn3<CssTestOutput | ThrownJsError, CssTestOutput>(result, value => cssTestOutputIntoJs(value));
  });
}

export function Bun__Bindgen__CssInternals__minifyTest(
  global: true | null,
  source: Bytes | null,
  expected: Bytes | null,
  options: Gc<Ref<Pinned<ExternBrowserTargets> | null>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = externBytesGet(source);
    const expected2 = externBytesGet(expected);
    const externBrowserTargets = options!.value;
    const options2 = externBrowserTargets !== null ? BrowserTargets.fromExtern(externBrowserTargets) : null;
    const result = caught(() => minifyTest(source2, expected2, options2), ThrownJsError);
    return hostFnReturn3<CssTestOutput | ThrownJsError, CssTestOutput>(result, value => cssTestOutputIntoJs(value));
  });
}

export function Bun__Bindgen__CssInternals__minifyTestWithOptions(
  global: true | null,
  source: Bytes | null,
  expected: Bytes | null,
  options: Gc<Ref<Pinned<Vec<CssParserFlag>> | null | undefined>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = externBytesGet(source);
    const expected2 = externBytesGet(expected);
    const cssParserFlags = options!.value;
    const options2 = cssParserFlags !== undefined ? CssParserOptions.fromExtern(cssParserFlags) : null;
    const result = caught(() => minifyTestWithOptions(source2, expected2, options2), ThrownJsError);
    return hostFnReturn3<CssTestOutput | ThrownJsError, CssTestOutput>(result, value => cssTestOutputIntoJs(value));
  });
}

export function Bun__Bindgen__CssInternals__prefixTest(
  global: true | null,
  source: Bytes | null,
  expected: Bytes | null,
  options: Gc<Ref<Pinned<ExternBrowserTargets> | null>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = externBytesGet(source);
    const expected2 = externBytesGet(expected);
    const externBrowserTargets = options!.value;
    const options2 = externBrowserTargets !== null ? BrowserTargets.fromExtern(externBrowserTargets) : null;
    const result = caught(() => prefixTest(source2, expected2, options2), ThrownJsError);
    return hostFnReturn3<CssTestOutput | ThrownJsError, CssTestOutput>(result, value => cssTestOutputIntoJs(value));
  });
}

export function Bun__Bindgen__CssInternals__prefixTestWithOptions(
  global: true | null,
  source: Bytes | null,
  expected: Bytes | null,
  options: Gc<Ref<Pinned<Vec<CssParserFlag>> | null | undefined>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = externBytesGet(source);
    const expected2 = externBytesGet(expected);
    const cssParserFlags = options!.value;
    const options2 = cssParserFlags !== undefined ? CssParserOptions.fromExtern(cssParserFlags) : null;
    const result = caught(() => prefixTestWithOptions(source2, expected2, options2), ThrownJsError);
    return hostFnReturn3<CssTestOutput | ThrownJsError, CssTestOutput>(result, value => cssTestOutputIntoJs(value));
  });
}

export function Bun__Bindgen__CssInternals__test(
  global: true | null,
  source: Bytes | null,
  expected: Bytes | null,
  options: Gc<Ref<Pinned<ExternBrowserTargets> | null>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = externBytesGet(source);
    const expected2 = externBytesGet(expected);
    const externBrowserTargets = options!.value;
    const options2 = externBrowserTargets !== null ? BrowserTargets.fromExtern(externBrowserTargets) : null;
    const result = caught(() => test(source2, expected2, options2), ThrownJsError);
    return hostFnReturn3<CssTestOutput | ThrownJsError, CssTestOutput>(result, value => cssTestOutputIntoJs(value));
  });
}

export function Bun__Bindgen__CssInternals__testWithOptions(
  global: true | null,
  source: Bytes | null,
  expected: Bytes | null,
  options: Gc<Ref<Pinned<Vec<CssParserFlag>> | null | undefined>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = externBytesGet(source);
    const expected2 = externBytesGet(expected);
    const cssParserFlags = options!.value;
    const options2 = cssParserFlags !== undefined ? CssParserOptions.fromExtern(cssParserFlags) : null;
    const result = caught(() => testWithOptions(source2, expected2, options2), ThrownJsError);
    return hostFnReturn3<CssTestOutput | ThrownJsError, CssTestOutput>(result, value => cssTestOutputIntoJs(value));
  });
}
