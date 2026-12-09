"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { caught, failureOf } from "../../rust/core.ts";
import { formatted } from "../../rust/formatting.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import {
  ArrayHashMap,
  AutoContext,
  Log,
  MinifyOptions,
  PARSER_FLAGS_DEEP_SELECTOR_COMBINATOR,
  ParserOptions,
  StyleAttribute,
  StyleSheet,
  ThrownErrMinifyErrorKind,
  ThrownErrParserError,
  ThrownErrPrinterErrorKind,
  ThrownJsError,
  cssParser_1InternalBitFlagsDefault,
  minifyErrorKindFmt,
  parserErrorFmt,
  printerErrorKindFmt,
} from "../ahead.ts";
import { INDEX_INVALID } from "../ast/base.ts";
import type { ImportRecord } from "../ast/import-record.ts";
import type { AstRef } from "../ast/index.ts";
import { type AstSymbol, AstSymbolMap } from "../ast/symbol.ts";
import {
  type BrowserTargets,
  type CssParserFlag,
  type CssParserOptions,
  type CssTestOutput,
  CssTestOutputKind,
} from "../codegen/generated-bindgen-bun-css-jsc.ts";
import { ThrownPrintErr } from "../common/records.ts";
import type { ParserFlags, ToCssResult } from "../css/css-parser.ts";
import { ImportInfo, PrinterOptions } from "../css/printer.ts";
import { Browsers, Targets, featuresDefault } from "../css/targets.ts";
import { JS_LOCAL_UNDEFINED } from "../jsc/bindgen.ts";
import { logToJs } from "../jsc/index.ts";
import { jsGlobalObjectCreateErrorInstance, jsGlobalObjectThrow, jsGlobalObjectThrowValue } from "../jsc/jsglobal-object.ts";

const enum TestKind {
  Normal,
  Minify,
  Prefix,
}

export function minifyErrorTestWithOptions(source: Bytes, given: Bytes, options: CssParserOptions | null): CssTestOutput {
  return testingImpl(source, null, parserFlags(options), TestKind.Minify);
}

export function minifyTestWithOptions(source: Bytes, given: Bytes, options: CssParserOptions | null): CssTestOutput {
  return testingImpl(source, null, parserFlags(options), TestKind.Minify);
}

export function prefixTestWithOptions(source: Bytes, given: Bytes, options: CssParserOptions | null): CssTestOutput {
  return testingImpl(source, null, parserFlags(options), TestKind.Prefix);
}

export function testWithOptions(source: Bytes, given: Bytes, options: CssParserOptions | null): CssTestOutput {
  return testingImpl(source, null, parserFlags(options), TestKind.Normal);
}

export function minifyTest(source: Bytes, given: Bytes, options: Pinned<BrowserTargets> | null): CssTestOutput {
  return testingImpl(source, options, cssParser_1InternalBitFlagsDefault(), TestKind.Minify);
}

export function prefixTest(source: Bytes, given: Bytes, options: Pinned<BrowserTargets> | null): CssTestOutput {
  return testingImpl(source, options, cssParser_1InternalBitFlagsDefault(), TestKind.Prefix);
}

export function test(source: Bytes, given: Bytes, options: Pinned<BrowserTargets> | null): CssTestOutput {
  return testingImpl(source, options, cssParser_1InternalBitFlagsDefault(), TestKind.Normal);
}

function testingImpl(source: Bytes, targets: Pinned<BrowserTargets> | null, flags: ParserFlags, testKind: TestKind): CssTestOutput {
  const browsers = targets !== null ? browsersFrom(targets) : null;
  const log = Log.init();
  const parserOptions = pinned(ParserOptions.default(log));
  parserOptions.flags |= flags;
  const importRecords = pinned(new Vec<Pinned<ImportRecord>>());
  const ret = caught(() => StyleSheet.parse(source, parserOptions, importRecords, INDEX_INVALID), ThrownErrParserError);
  if (!(ret instanceof ThrownErrParserError)) {
    const [stylesheet, extra] = ret;
    const minifyOptions = pinned(MinifyOptions.default());
    minifyOptions.targets.browsers = browsers === null ? null : browsers.copy();
    const result2 = failureOf(() => stylesheet.minify(minifyOptions, extra), ThrownErrMinifyErrorKind);
    if (!!(result2 instanceof ThrownErrMinifyErrorKind)) {
      const err = result2.error;
      throw new ThrownJsError(jsGlobalObjectThrowValue(jsGlobalObjectCreateErrorInstance(formatted(f => minifyErrorKindFmt(err.kind, f)))));
    }
    const symbols = pinned(AstSymbolMap.initList(new Vec<Pinned<Vec<Pinned<AstSymbol>>>>()));
    const localNames = pinned(ArrayHashMap.default2<AstRef, Bytes, AutoContext, typeof AutoContext>(AutoContext));
    let toCssResult: ToCssResult | ThrownErrPrinterErrorKind;
    try {
      let minify: boolean;
      switch (testKind) {
        case TestKind.Minify:
          minify = true;
          break;
        case TestKind.Normal:
          minify = false;
          break;
        default:
          minify = false;
          break;
      }
      const base = pinned(PrinterOptions.defaultDefault());
      toCssResult = stylesheet.toCss(
        new PrinterOptions(
          minify,
          base.projectRoot,
          new Targets(browsers === null ? null : browsers.copy(), featuresDefault(), featuresDefault()),
          base.pseudoClasses,
          base.indent,
        ),
        ImportInfo.initOutsideOfBundler(importRecords.all()),
        localNames,
        symbols,
      );
    } catch (e) {
      if (!(e instanceof ThrownErrPrinterErrorKind)) throw e;
      toCssResult = e;
    }
    if (toCssResult instanceof ThrownErrPrinterErrorKind) {
      const err = toCssResult.error;
      throw new ThrownJsError(
        jsGlobalObjectThrowValue(jsGlobalObjectCreateErrorInstance(formatted(f => printerErrorKindFmt(err.kind, f)))),
      );
    }
    return { kind: CssTestOutputKind.Code, value: toCssResult.code };
  }
  const err = ret.error;
  if (log.hasErrors()) {
    const errors = logToJs(log, "parsing failed:");
    return { kind: CssTestOutputKind.Failure, value: errors };
  }
  throw new ThrownJsError(jsGlobalObjectThrow(`parsing failed: ${formatted(f => parserErrorFmt(err.kind, f))}`));
}

function parserFlags(options: CssParserOptions | null): ParserFlags {
  let flags: ParserFlags = cssParser_1InternalBitFlagsDefault();
  const cssParserFlags = options !== null ? (options.flags !== null ? options.flags.all() : null) : null;
  const all: Lasting<CssParserFlag[]> = cssParserFlags !== null ? cssParserFlags : [];
  for (const flag of all) flags |= PARSER_FLAGS_DEEP_SELECTOR_COMBINATOR;
  return flags;
}

function browsersFrom(targets: Pinned<BrowserTargets>): Browsers {
  "use inline";
  return new Browsers(
    targets.android,
    targets.chrome,
    targets.edge,
    targets.firefox,
    targets.ie,
    targets.iosSaf,
    targets.opera,
    targets.safari,
    targets.samsung,
  );
}

export function attrTest(source: Bytes, given: Bytes, minify: boolean, targets: Pinned<BrowserTargets> | null): CssTestOutput {
  const targets2 = pinned(new Targets(targets !== null ? browsersFrom(targets) : null, featuresDefault(), featuresDefault()));
  const log = Log.init();
  const parserOptions = pinned(ParserOptions.default(log));
  const importRecords = pinned(new Vec<Pinned<ImportRecord>>());
  const stylesheet_ = caught(
    (): Pinned<StyleAttribute> => StyleAttribute.parse(source, parserOptions, importRecords, INDEX_INVALID),
    ThrownErrParserError,
  );
  if (!(stylesheet_ instanceof ThrownErrParserError)) {
    let toCssResult: ToCssResult | ThrownPrintErr;
    {
      const base = pinned(PrinterOptions.defaultDefault());
      toCssResult = stylesheet_.toCss(
        new PrinterOptions(minify, base.projectRoot, targets2.copy(), base.pseudoClasses, base.indent),
        ImportInfo.initOutsideOfBundler(importRecords.all()),
      );
    }
    if (toCssResult instanceof ThrownPrintErr) {
      // The error is intentionally swallowed here.
      return { kind: CssTestOutputKind.Failure, value: JS_LOCAL_UNDEFINED };
    }
    return { kind: CssTestOutputKind.Code, value: toCssResult.code };
  }
  const err = stylesheet_.error;
  if (log.hasAny()) {
    const errors = logToJs(log, "parsing failed:");
    return { kind: CssTestOutputKind.Failure, value: errors };
  }
  throw new ThrownJsError(jsGlobalObjectThrow(`parsing failed: ${formatted(f => parserErrorFmt(err.kind, f))}`));
}
