"use on demand";
"use among threads";
import { Buf, fourBytes, listed, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { Formatter, shownFloat32, u8OfFloat } from "../../rust/formatting.ts";
import { i64OfFloat } from "../../rust/integers.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch, int, rawEquals, storeLatin1 } from "dough";
import {
  ColorDepth,
  CoreString,
  CssColorKind,
  OfHSL,
  OfLAB,
  OfSRGB,
  PARSER_OPTS_CLIP_COLORS,
  Parser,
  ParserInput,
  RGBA,
  ThrownJsError,
  ThrownParseErrorParserError,
  cssColorParse,
  cssColorToCss,
  jsValueAsNumber,
  jsValueGetIndex,
  jsValueGetLength,
  sourceColorDepth,
  spareParseErrorParserError,
  tryFromCssColor,
} from "../ahead.ts";
import { type AstSymbol, AstSymbolMap } from "../ast/symbol.ts";
import { VecU8AsWrite } from "../bun-core/util.ts";
import {
  ColorChannels,
  type ColorInput,
  ColorInputKind,
  type ColorOutput,
  ColorOutputChannels,
  ColorOutputKind,
  OutputColorFormat,
} from "../codegen/generated-bindgen-bun-css-jsc.ts";
import { ThrownBindgenError, ThrownPrintErr } from "../common/records.ts";
import { printErrName } from "../css/index.ts";
import { Printer, PrinterOptions } from "../css/printer.ts";
import type { CssColor, HSL, LAB, SRGB } from "../css/values/color.ts";
import { errorFromJsError, jsHeapError, toJsU8, via_bindgenErrorFromJsError_ThrownJsError } from "../jsc/bindgen.ts";
import { jsGlobalObjectThrow, jsGlobalObjectThrowInvalidArgumentType } from "../jsc/jsglobal-object.ts";
import { JSTYPE_DataView } from "../jsc/jstype.ts";
import { cloneLatin1 } from "../model/core/string.ts";
import { createArray } from "../model/jsc/bindgen.ts";
import type { JSValue } from "../model/jsc/js-value.ts";

const Q2C: Lasting<u32[]> = [0, 95, 135, 175, 215, 255];
const Q2C_AT_HAND: Inline<Lasting<u32[]>, 6> = Q2C.slice();

const TABLE_256_TABLE: Bytes = listed([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 0, 4, 4, 4, 12, 12, 2, 6, 4, 4, 12, 12, 2, 2, 6, 4, 12, 12, 2, 2, 2, 6, 12, 12, 10,
  10, 10, 10, 14, 12, 10, 10, 10, 10, 10, 14, 1, 5, 4, 4, 12, 12, 3, 8, 4, 4, 12, 12, 2, 2, 6, 4, 12, 12, 2, 2, 2, 6, 12, 12, 10, 10, 10,
  10, 14, 12, 10, 10, 10, 10, 10, 14, 1, 1, 5, 4, 12, 12, 1, 1, 5, 4, 12, 12, 3, 3, 8, 4, 12, 12, 2, 2, 2, 6, 12, 12, 10, 10, 10, 10, 14,
  12, 10, 10, 10, 10, 10, 14, 1, 1, 1, 5, 12, 12, 1, 1, 1, 5, 12, 12, 1, 1, 1, 5, 12, 12, 3, 3, 3, 7, 12, 12, 10, 10, 10, 10, 14, 12, 10,
  10, 10, 10, 10, 14, 9, 9, 9, 9, 13, 12, 9, 9, 9, 9, 13, 12, 9, 9, 9, 9, 13, 12, 9, 9, 9, 9, 13, 12, 11, 11, 11, 11, 7, 12, 10, 10, 10, 10,
  10, 14, 9, 9, 9, 9, 9, 13, 9, 9, 9, 9, 9, 13, 9, 9, 9, 9, 9, 13, 9, 9, 9, 9, 9, 13, 9, 9, 9, 9, 9, 13, 11, 11, 11, 11, 11, 15, 0, 0, 0, 0,
  0, 0, 8, 8, 8, 8, 8, 8, 7, 7, 7, 7, 7, 7, 15, 15, 15, 15, 15, 15,
]);

const TABLE_256: Bytes = TABLE_256_TABLE;
const TABLE_256_AT_HAND: Inline<Bytes, 256> = TABLE_256.slice();

function colorIntFromJs(input: JSValue, property: string): u8 {
  if (input.isEmpty() || input.isUndefined() || !input.isNumber())
    throw new ThrownJsError(jsGlobalObjectThrowInvalidArgumentType("color", property, "integer"));
  return u8OfFloat(jsValueAsNumber(input));
}

/** `list` is an array, a typed array or an `ArrayBuffer`. */
function rgbaFromList(list: JSValue): RGBA {
  const length = jsValueGetLength(list);
  if (!(length === 3n || length === 4n)) throw new ThrownJsError(jsGlobalObjectThrow("Expected array length 3 or 4"));
  return new RGBA(
    /* red */ colorIntFromJs(jsValueGetIndex(list, 0), "[0]"),
    /* green */ colorIntFromJs(jsValueGetIndex(list, 1), "[1]"),
    /* blue */ colorIntFromJs(jsValueGetIndex(list, 2), "[2]"),
    /* alpha */ length === 4n ? colorIntFromJs(jsValueGetIndex(list, 3), "[3]") : 255,
  );
}

function rgbaFromChannels(channels: ColorChannels): RGBA {
  "use inline";
  const a = channels.a;
  return new RGBA(
    /* red */ u8OfFloat(channels.r),
    /* green */ u8OfFloat(channels.g),
    /* blue */ u8OfFloat(channels.b),
    /* alpha */ a !== null ? u8OfFloat(a * 255) : 255,
  );
}

function sqdist(r_: u32, g_: u32, b_: u32, r: u32, g: u32, b: u32): u32 {
  "use inline";
  return (
    ((((Math.imul((r_ - r) >>> 0, (r_ - r) >>> 0) >>> 0) + (Math.imul((g_ - g) >>> 0, (g_ - g) >>> 0) >>> 0)) >>> 0) +
      (Math.imul((b_ - b) >>> 0, (b_ - b) >>> 0) >>> 0)) >>>
    0
  );
}

function to6Cube(v: u32): u32 {
  "use inline";
  if (v < 48) return 0;
  if (v < 114) return 1;
  return Math.trunc(((v - 35) >>> 0) / 40);
}

function ansi256Get(r: u32, g: u32, b: u32): u32 {
  const qr = to6Cube(r);
  const cr = Q2C_AT_HAND[qr];
  const qg = to6Cube(g);
  const cg = Q2C_AT_HAND[qg];
  const qb = to6Cube(b);
  const cb = Q2C_AT_HAND[qb];
  if (cr === r && cg === g && cb === b) return (((((16 + (Math.imul(36, qr) >>> 0)) >>> 0) + (Math.imul(6, qg) >>> 0)) >>> 0) + qb) >>> 0;
  const greyAvg = Math.trunc(((((r + g) >>> 0) + b) >>> 0) / 3);
  // tmux does this in signed int, where (2 - 3) / 10 truncates to 0.
  // Wrapping on u32 would send the palette index into the hundreds of
  // millions for any average below 3.
  const greyIdx = greyAvg > 238 ? 23 : Math.trunc(Math.max(greyAvg - 3, 0) / 10);
  const grey = (8 + (Math.imul(10, greyIdx) >>> 0)) >>> 0;
  const d = sqdist(cr, cg, cb, r, g, b);
  if (sqdist(grey, grey, grey, r, g, b) < d) return (232 + greyIdx) >>> 0;
  return (((((16 + (Math.imul(36, qr) >>> 0)) >>> 0) + (Math.imul(6, qg) >>> 0)) >>> 0) + qb) >>> 0;
}

function get16(r: u32, g: u32, b: u32): u8 {
  "use inline";
  const val = ansi256Get(r, g, b);
  return TABLE_256_AT_HAND[val & 255];
}

/**
 * Takes the channels directly so the pure escape-sequence builder
 * doesn't depend on `color`.
 */
function ansi256From(red: u8, green: u8, blue: u8, buf: Bytes): Bytes {
  const val = ansi256Get(red, green, blue);
  // 0x1b is the escape character
  buf[0] = 27;
  buf[1] = ch("[");
  buf[2] = ch("3");
  buf[3] = ch("8");
  buf[4] = ch(";");
  buf[5] = ch("5");
  buf[6] = ch(";");
  let cursor = buf.subarray(7, 24);
  const before = cursor.length;
  const bytes = bytesOf(`${val}m`);
  const fits = Math.min(bytes.length, cursor.length);
  cursor.set(bytes.subarray(0, fits));
  cursor = cursor.subarray(fits);
  const extraLen = before - cursor.length;
  return buf.subarray(0, 7 + extraLen);
}

/**
 * A missing color component (CSS Color 4's `none`, or the hue of an achromatic
 * color) is stored as NaN, and behaves as zero outside of interpolation. Printing
 * it as `NaN` would produce a string no CSS parser accepts.
 */
function zeroIfNone(component: f32): f32 {
  "use inline";
  const x = +component;
  if (!rawEquals(x, x)) return Math.fround(0);
  return component;
}

function channelList(channels: Bytes): ColorOutput | null {
  "use inline";
  return { kind: ColorOutputKind.List, value: createArray<Bytes, u8>(channels, toJsU8) };
}

export function color(input: ColorInput, outputFormat: OutputColorFormat): ColorOutput | null {
  let parsedColor: CssColor | null;
  switch (input.kind) {
    case ColorInputKind.Missing:
      throw new ThrownBindgenError(errorFromJsError(jsGlobalObjectThrowInvalidArgumentType("color", "input", "string, number, or object")));
    case ColorInputKind.Number: {
      const number = input.value;
      // The color is the low 32 bits, LSB-first: blue, green, red,
      // alpha (one byte each).
      const int_ = int(i64OfFloat(number) & 0xffffffffn);
      const blue = int_ & 255;
      const green = (int_ >>> 8) & 255;
      const red = (int_ >>> 16) & 255;
      // A 24-bit 0xRRGGBB number has no alpha byte and means an opaque
      // color; only values wider than 24 bits carry alpha in the top byte.
      const alpha = int_ > 0xffffff ? int_ >>> 24 : 255;
      parsedColor = { kind: CssColorKind.Rgba, value: new RGBA(red, green, blue, alpha) };
      break;
    }
    case ColorInputKind.List: {
      const list = input.value;
      parsedColor = { kind: CssColorKind.Rgba, value: via_bindgenErrorFromJsError_ThrownJsError(() => rgbaFromList(list)) };
      break;
    }
    case ColorInputKind.Buffer: {
      const buffer = input.value;
      const x =
        buffer.jsType() === JSTYPE_DataView
          ? rgbaFromChannels(via_bindgenErrorFromJsError_ThrownJsError(() => ColorChannels.fromJs(buffer)))
          : via_bindgenErrorFromJsError_ThrownJsError(() => rgbaFromList(buffer));
      parsedColor = { kind: CssColorKind.Rgba, value: x };
      break;
    }
    case ColorInputKind.Channels: {
      const channels = input.value;
      parsedColor = { kind: CssColorKind.Rgba, value: rgbaFromChannels(channels) };
      break;
    }
    case ColorInputKind.Text: {
      const text = input.value;
      // MimallocArena::new() calls mi_heap_new(), so defer creation to the
      // paths that actually allocate.
      const parserInput = pinned(ParserInput.new(text));
      const parser = pinned(Parser.new(parserInput, null, PARSER_OPTS_CLIP_COLORS, null));
      try {
        parsedColor = cssColorParse(parser);
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        parsedColor = null;
      }
      break;
    }
  }
  if (parsedColor === null) return null;
  let format: OutputColorFormat;
  if (outputFormat === OutputColorFormat.Ansi) {
    switch (sourceColorDepth()) {
      case ColorDepth.None:
        // No color terminal, therefore return an empty string
        return { kind: ColorOutputKind.Text, value: CoreString.EMPTY() };
      case ColorDepth.C16:
        format = OutputColorFormat.Ansi16;
        break;
      case ColorDepth.C16m:
        format = OutputColorFormat.Ansi16m;
        break;
      default:
        format = OutputColorFormat.Ansi256;
        break;
    }
  } else {
    format = outputFormat;
  }
  block: {
    let str: CoreString;
    block2: {
      const tag = format as OutputColorFormat;
      switch (tag) {
        case OutputColorFormat.Ansi:
          unreachable();
        case OutputColorFormat.Css:
          // resolved above.
          // Use the CSS printer.
          break block;
        case OutputColorFormat.Number:
        case OutputColorFormat.Rgb:
        case OutputColorFormat.Rgba:
        case OutputColorFormat.Hex:
        case OutputColorFormat.HexUpper:
        case OutputColorFormat.Ansi16:
        case OutputColorFormat.Ansi16m:
        case OutputColorFormat.Ansi256:
        case OutputColorFormat.RgbaObject:
        case OutputColorFormat.RgbObject:
        case OutputColorFormat.RgbaArray:
        case OutputColorFormat.RgbArray: {
          // `currentColor`, a system color and `light-dark()` have no channels.
          const srgba = tryFromCssColor<SRGB, typeof OfSRGB>(parsedColor, OfSRGB);
          if (srgba === null) return null;
          const rgba = srgba.intoRgba();
          switch (tag as OutputColorFormat) {
            case OutputColorFormat.RgbaObject:
              return { kind: ColorOutputKind.Channels, value: new ColorOutputChannels(rgba.red, rgba.green, rgba.blue, +rgba.alphaF32()) };
            case OutputColorFormat.RgbObject:
              return { kind: ColorOutputKind.Channels, value: new ColorOutputChannels(rgba.red, rgba.green, rgba.blue, /* a */ null) };
            case OutputColorFormat.RgbArray:
              return channelList(listed([rgba.red, rgba.green, rgba.blue]));
            case OutputColorFormat.RgbaArray:
              return channelList(fourBytes(rgba.red, rgba.green, rgba.blue, rgba.alpha));
            case OutputColorFormat.Number: {
              let int_: u32 = 0;
              int_ = (int_ | (rgba.red << 16)) >>> 0;
              int_ = (int_ | (rgba.green << 8)) >>> 0;
              int_ = (int_ | rgba.blue) >>> 0;
              return { kind: ColorOutputKind.Number, value: int_ };
            }
            case OutputColorFormat.Hex: {
              const how = Formatter.with(1761607712, 2, null);
              const how2 = Formatter.with(1761607712, 2, null);
              const how3 = Formatter.with(1761607712, 2, null);
              str = CoreString.createFormat(
                `#${how.number(rgba.red.toString(16), "0x")}${how2.number(rgba.green.toString(16), "0x")}${how3.number(rgba.blue.toString(16), "0x")}`,
              );
              break block2;
            }
            case OutputColorFormat.HexUpper: {
              const how = Formatter.with(1761607712, 2, null);
              const how2 = Formatter.with(1761607712, 2, null);
              const how3 = Formatter.with(1761607712, 2, null);
              str = CoreString.createFormat(
                `#${how.number(rgba.red.toString(16).toUpperCase(), "0x")}${how2.number(rgba.green.toString(16).toUpperCase(), "0x")}${how3.number(rgba.blue.toString(16).toUpperCase(), "0x")}`,
              );
              break block2;
            }
            case OutputColorFormat.Rgb:
              str = CoreString.createFormat(`rgb(${rgba.red}, ${rgba.green}, ${rgba.blue})`);
              break block2;
            case OutputColorFormat.Rgba:
              str = CoreString.createFormat(`rgba(${rgba.red}, ${rgba.green}, ${rgba.blue}, ${shownFloat32(rgba.alphaF32(), null)})`);
              break block2;
            case OutputColorFormat.Ansi16: {
              const index = get16(rgba.red, rgba.green, rgba.blue);
              // 16-color SGR: 30..=37 for the first eight, 90..=97
              // for their bright variants. The 38;5;{index} form
              // only a 256-color terminal reads is ansi-256's job.
              const sgr = index < 8 ? (30 + index) & 255 : (82 + index) & 255;
              const buf = zeros(8);
              storeLatin1(buf, 0, "\u001b[");
              let cursor = buf.subarray(2, 8);
              const before = cursor.length;
              const bytes = bytesOf(`${sgr}m`);
              const fits = Math.min(bytes.length, cursor.length);
              cursor.set(bytes.subarray(0, fits));
              cursor = cursor.subarray(fits);
              const extraLen = before - cursor.length;
              str = cloneLatin1(buf.subarray(0, 2 + extraLen));
              break block2;
            }
            case OutputColorFormat.Ansi16m: {
              // true color ansi
              const buf = zeros(48);
              // 0x1b is the escape character
              buf[0] = 27;
              buf[1] = ch("[");
              buf[2] = ch("3");
              buf[3] = ch("8");
              buf[4] = ch(";");
              buf[5] = ch("2");
              buf[6] = ch(";");
              let cursor = buf.subarray(7, 48);
              const before = cursor.length;
              const bytes = bytesOf(`${rgba.red};${rgba.green};${rgba.blue}m`);
              const fits = Math.min(bytes.length, cursor.length);
              cursor.set(bytes.subarray(0, fits));
              cursor = cursor.subarray(fits);
              const additionalLen = before - cursor.length;
              str = cloneLatin1(buf.subarray(0, 7 + additionalLen));
              break block2;
            }
            case OutputColorFormat.Ansi256: {
              // ANSI escape sequence
              const buf = zeros(24);
              const val = ansi256From(rgba.red, rgba.green, rgba.blue, buf);
              str = cloneLatin1(val);
              break block2;
            }
            default:
              unreachable();
          }
          break;
        }
        case OutputColorFormat.Hsl: {
          const hsl = tryFromCssColor<HSL, typeof OfHSL>(parsedColor, OfHSL);
          if (hsl === null) return null;
          // Saturation and lightness are stored as 0..1 but hsl()
          // takes percentages. A missing component (an achromatic
          // hue, or `none`) is a zero value in a concrete color.
          str = CoreString.createFormat(
            `hsl(${shownFloat32(zeroIfNone(hsl.h), null)}, ${shownFloat32(Math.fround(+zeroIfNone(hsl.s) * +Math.fround(100)), null)}%, ${shownFloat32(Math.fround(+zeroIfNone(hsl.l) * +Math.fround(100)), null)}%)`,
          );
          break block2;
        }
        default: {
          const lab = tryFromCssColor<LAB, typeof OfLAB>(parsedColor, OfLAB);
          if (lab === null) return null;
          // lab() is space-separated and takes lightness as a
          // percentage, matching what the CSS printer emits.
          str = CoreString.createFormat(
            `lab(${shownFloat32(Math.fround(+zeroIfNone(lab.l) * +Math.fround(100)), null)}% ${shownFloat32(zeroIfNone(lab.a), null)} ${shownFloat32(zeroIfNone(lab.b), null)})`,
          );
          break block2;
        }
      }
    }
    return { kind: ColorOutputKind.Text, value: str };
  }
  // Fallback to CSS string output
  const dest = pinned(new Buf());
  const symbols = pinned(AstSymbolMap.initList(new Vec<Pinned<Vec<Pinned<AstSymbol>>>>()));
  const printer = pinned(Printer.new(new Buf(), new VecU8AsWrite(dest), PrinterOptions.default(), null, null, symbols));
  if (cssColorToCss(parsedColor, printer) instanceof ThrownPrintErr) {
    throw new ThrownBindgenError(jsHeapError(`color() internal error: ${printErrName()}`));
  }
  return { kind: ColorOutputKind.Css, value: dest };
}
