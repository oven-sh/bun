"use on demand";
import { Buf, concat, orderOfBytes, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, endsWithText, isAsciiAlphanumeric, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, orNull, orderOf } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import { absDiff, carryingAddU64, divCeil, log32, usizeOf } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, chunkByList, filled, mappedList, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, int, letters, subarray, u64, wrapU64 } from "dough";
import type { Ast } from "../../ast/ast-result.ts";
import { INDEX_INVALID } from "../../ast/base.ts";
import { NamespaceAlias } from "../../ast/g.ts";
import { FLAGS_IS_INTERNAL, FLAGS_IS_UNUSED, type ImportRecord } from "../../ast/import-record.ts";
import { Indentation, Log, REF_NONE, Source, refInnerIndex, refIsSourceContentsSlice, refIsValid } from "../../ast/index.ts";
import { Loader, loaderIsTypescript } from "../../ast/loader.ts";
import { type NamedExport, storeRefAsPtr } from "../../ast/nodes.ts";
import { type Kind, type MembersIter, type Scope, membersIter, membersIterNext, membersLen } from "../../ast/scope.ts";
import { AstSymbol, AstSymbolMap, SlotNamespace } from "../../ast/symbol.ts";
import { Target } from "../../ast/target.ts";
import { astBox_NamespaceAlias } from "../../bun-alloc/index.ts";
import { contains, immutableLastIndexOfChar, indexOf, split } from "../../bun-core/string/immutable.ts";
import { parts2Cmp, u64Cmp, u8AndU32AndUsizeCmpOrd2, u8Cmp } from "../../common/answers.ts";
import { ParserOptions, StyleSheet, type StylesheetExtra, type ToCssResult } from "../../css/css-parser.ts";
import { ThrownErrParserError, ThrownErrPrinterErrorKind } from "../../css/error.ts";
import { ImportInfo, PrinterOptions } from "../../css/printer.ts";
import { ThrownJsParserErrorError } from "../../js-parser/error.ts";
import { Define, type Result, ResultKind } from "../../js-parser/index.ts";
import { Options as ParseParseEntryOptions, Parser } from "../../js-parser/parse/parse-entry.ts";
import { ThrownJsPrinterErrorError } from "../../js-printer/error.ts";
import {
  BufferWriter,
  CellOptionChunkAsOnSourceMapChunk,
  Options as JsPrinterOptions,
  PrintJsonOptions,
  Writer,
  printAst_FalseFalse2,
  printAst_FalseTrue2,
  printJson,
} from "../../js-printer/index.ts";
import { before, firstNot, mapAfter, put } from "../../model/alloc/collections/btree/map.ts";
import { BTreeSet, Range } from "../../model/alloc/collections/btree/set.ts";
import { alloc, allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { type Bound, BoundKind } from "../../model/core/ops/range.ts";
import { type Receiver, channel } from "../../model/std/sync/mpsc.ts";
import { Format, ModuleType } from "../../options-types/bundle-enums.ts";
import { Pragma } from "../../options-types/jsx.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { parseUtf8 } from "../../parsers/json.ts";
import { filled9Usize } from "./members.ts";
import type { PmDiffCommandThreads } from "./pm-diff-command.ts";
import { profiles as cliPmDiffProfileProfiles } from "./pm-diff-profile.ts";
import { relayout } from "./pm-diff-relayout.ts";
import { Room9Usize } from "./records.ts";
import type { Chunk } from "../../sourcemap/chunk.ts";
import { InternalSourceMap } from "../../sourcemap/internal-source-map.ts";
import { hash } from "../../wyhash/index.ts";

function copied9Usize(x: Lasting<usize[]>): Lasting<usize[]> {
  "use inline";
  return pinned(new Room9Usize(x.slice())).all;
}

/** One source-map point: printed (line, col) came from original (line, col); all 0-based. */
export class MapPoint implements Value {
  constructor(
    readonly genLine: u32,
    readonly genCol: u32,
    readonly origLine: u32,
    readonly origCol: u32,
  ) {}

  withOrigLine(value: u32): MapPoint {
    "use inline";
    return new MapPoint(this.genLine, this.genCol, /* origLine */ value, this.origCol);
  }

  withOrigCol(value: u32): MapPoint {
    "use inline";
    return new MapPoint(this.genLine, this.genCol, this.origLine, /* origCol */ value);
  }

  withGenLine(value: u32): MapPoint {
    "use inline";
    return new MapPoint(/* genLine */ value, this.genCol, this.origLine, this.origCol);
  }
}

export class Normalized implements Value {
  constructor(
    readonly text: Inline<Pinned<Buf>>,
    /** Every source-map point in printed order. Empty for CSS and JSON, and without `Options.sourceMap`. */
    readonly map: Inline<Pinned<Vec<MapPoint>>>,
    /** `import`/`require` specifiers, in source order, internal/unused ones dropped. */
    readonly imports: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** The original had so few newlines relative to its size that original line numbers are meaningless. */
    public wasMinified: boolean,
  ) {}
}

export const enum PmDiffNormalizeKindKind {
  Js,
  Css,
  Json,
}
export type PmDiffNormalizeKind =
  | { readonly kind: PmDiffNormalizeKindKind.Js; readonly value: Loader }
  | { readonly kind: PmDiffNormalizeKindKind.Css }
  | { readonly kind: PmDiffNormalizeKindKind.Json };

export function kindFor(path: Bytes): PmDiffNormalizeKind | null {
  const lastIndex = immutableLastIndexOfChar(path, ch("."));
  if (lastIndex === null) return null;
  const ext = path.subarray(lastIndex + 1);
  // `.d.ts` carries no statements; re-printing it yields an empty file.
  if (endsWithText(path, ".d.ts") || endsWithText(path, ".d.mts") || endsWithText(path, ".d.cts")) return null;
  return kindsGet(ext);
}

export const MAX_BYTES: usize = 64 * 0x400 * 0x400;

/** How hard to normalise before comparing. */
export class Options implements Value {
  constructor(
    /** Fold equivalent syntax too (`!0`/`true`, quote style, redundant parens), not only layout. */
    readonly minifySyntax: boolean,
    /** Drop unreachable code, so a branch that became dead reads as a change where it happened. */
    readonly dce: boolean,
    /** One declaration / call per line: undo `var a, b, c` and `a(), b()` chains (the un-minified display). */
    readonly relayout: boolean,
    /** Fill `Normalized.map` (JS only). */
    readonly sourceMap: boolean,
  ) {}

  static default(): Options {
    return new Options(/* minifySyntax */ false, /* dce */ false, /* relayout */ false, /* sourceMap */ false);
  }

  withoutSourceMap(): Options {
    "use inline";
    return new Options(this.minifySyntax, this.dce, this.relayout, /* sourceMap */ false);
  }
}

/** For the comparison key of readable files: as aggressive as the printer gets without renaming. */
export const OPTIONS_KEY: Options = new Options(/* minifySyntax */ true, /* dce */ true, /* relayout */ false, /* sourceMap */ true);

export function normalize(path: Bytes, bytes: Bytes, options: Options): Pinned<Normalized> | null {
  if (bytes.length > MAX_BYTES) return null;
  const kind = kindFor(path);
  if (kind === null) return null;
  let out: Pinned<Normalized> | null;
  switch (kind.kind) {
    case PmDiffNormalizeKindKind.Js: {
      const loader = kind.value;
      const source = pinned(Source.initPathString(path, bytes));
      const ast = parseJs(source, loader, options);
      if (ast === null) return null;
      const symbols = pinned(takeSymbols(ast));
      relayout(ast, options.relayout);
      const printed = printJs(ast, symbols, source, options);
      out = printed !== null ? printed.decode(bytes) : null;
      break;
    }
    case PmDiffNormalizeKindKind.Css:
      out = normalizeCss(bytes);
      break;
    case PmDiffNormalizeKindKind.Json:
      out = normalizeJson(path, bytes);
      break;
  }
  if (out === null) return null;
  out.wasMinified = looksMinified(bytes);
  return out;
}

/** Like `normalize`, for a caller that only has to know whether the file parses: JS is not printed. */
export function parseOnly(path: Bytes, bytes: Bytes, options: Options): Pinned<Normalized> | null {
  const kind = kindFor(path);
  if (!(kind !== null && bytes.length <= MAX_BYTES)) return null;
  if (kind.kind !== PmDiffNormalizeKindKind.Js) return normalize(path, bytes, options);
  const loader = kind.value;
  const source = pinned(Source.initPathString(path, bytes));
  return parseJs(source, loader, options) !== null
    ? new Normalized(/* text */ new Buf(), new Vec<MapPoint>(), /* imports */ new Vec<Pinned<Buf>>(), /* wasMinified */ false)
    : null;
}

const VALUES_KINDS: Lasting<PmDiffNormalizeKind[]> = [
  { kind: PmDiffNormalizeKindKind.Js, value: Loader.Jsx },
  { kind: PmDiffNormalizeKindKind.Js, value: Loader.Jsx },
  { kind: PmDiffNormalizeKindKind.Js, value: Loader.Jsx },
  { kind: PmDiffNormalizeKindKind.Js, value: Loader.Jsx },
  { kind: PmDiffNormalizeKindKind.Js, value: Loader.Ts },
  { kind: PmDiffNormalizeKindKind.Js, value: Loader.Ts },
  { kind: PmDiffNormalizeKindKind.Js, value: Loader.Ts },
  { kind: PmDiffNormalizeKindKind.Js, value: Loader.Tsx },
  { kind: PmDiffNormalizeKindKind.Css },
  { kind: PmDiffNormalizeKindKind.Json },
];

function kindsGet(key: Bytes): PmDiffNormalizeKind | null {
  "use inline";
  const at = kindsKeyIndex(key);
  return at < 10 ? VALUES_KINDS[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function kindsKeyIndex(key: Bytes): u32 {
  switch (key.length) {
    case 2:
      if (isText(key, "js")) return 0;
      if (isText(key, "ts")) return 4;
      return 0xffffffff;
    case 3:
      if (isText(key, "cjs")) return 2;
      if (isText(key, "css")) return 8;
      if (isText(key, "cts")) return 6;
      if (isText(key, "jsx")) return 3;
      if (isText(key, "mjs")) return 1;
      if (isText(key, "mts")) return 5;
      if (isText(key, "tsx")) return 7;
      return 0xffffffff;
    case 4:
      if (isText(key, "json")) return 9;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

export const enum PairKind {
  Renamed,
  /** What `normalize` returns for each side, except that `old` may be `null` if `new` is. */
  Apart,
}
export type PmDiffNormalizePair =
  | {
      readonly kind: PairKind.Renamed;
      readonly old: Pinned<Normalized>;
      readonly new_: Pinned<Normalized>;
      readonly asWritten: Pinned<Vec<Pinned<Buf>>>;
      readonly apart: Gc<Ref<[Pinned<Normalized> | null, Pinned<Normalized> | null]>>;
    }
  | { readonly kind: PairKind.Apart; readonly old: Pinned<Normalized> | null; readonly new_: Pinned<Normalized> | null };

function notablebuiltinsContains(key: Bytes): boolean {
  switch (key.length) {
    case 2:
      if (isText(key, "fs")) return true;
      if (isText(key, "os")) return true;
      if (isText(key, "vm")) return true;
      return false;
    case 3:
      if (isText(key, "dns")) return true;
      if (isText(key, "net")) return true;
      if (isText(key, "tls")) return true;
      return false;
    case 4:
      if (isText(key, "http")) return true;
      return false;
    case 5:
      if (isText(key, "dgram")) return true;
      if (isText(key, "http2")) return true;
      if (isText(key, "https")) return true;
      return false;
    case 9:
      if (isText(key, "inspector")) return true;
      return false;
    case 11:
      if (isText(key, "fs/promises")) return true;
      return false;
    case 13:
      if (isText(key, "child_process")) return true;
      return false;
    case 14:
      if (isText(key, "worker_threads")) return true;
      return false;
    default:
      return false;
  }
}

/** What to do with two sides whose locals cannot be renamed. */
export const enum Otherwise {
  PrintApart,
  /** Both sides of `Pair.Apart` are `null`. */
  GiveUp,
}

/** Both sides of a minified JS file, re-printed with mangled locals renamed in lockstep (see `Namer`). */
export function normalizeMinifiedPair(
  path: Bytes,
  old: Bytes,
  new_: Bytes,
  options: Options,
  threads: PmDiffCommandThreads,
): PmDiffNormalizePair {
  "use inline";
  const threads2: PmDiffCommandThreads | null = threads;
  return printPair(path, old, new_, [options, options], false, Otherwise.PrintApart, threads2);
}

/**
 * Both sides of a readable JS file printed as the comparison key: aggressive options plus every local renamed
 * in lockstep, so a bundler's `utils` → `utils$1` (or any consistent rename) is not a difference. Never displayed.
 * `options` are `Options.KEY`, with or without a source map.
 */
export function normalizeKeyPair(
  path: Bytes,
  old: Bytes,
  new_: Bytes,
  options: Options,
  otherwise: Otherwise,
  threads: PmDiffCommandThreads,
): PmDiffNormalizePair {
  "use inline";
  const threads2: PmDiffCommandThreads | null = threads;
  return printPair(path, old, new_, [options, options], true, otherwise, threads2);
}

/** The two `options` may differ only in `sourceMap`. On one thread, `new` is parsed first. */
function printPair(
  path: Bytes,
  old: Bytes,
  new_: Bytes,
  options: [Options, Options],
  allNames: boolean,
  otherwise: Otherwise,
  threads: PmDiffCommandThreads | null,
): PmDiffNormalizePair {
  const printsApart = otherwise === Otherwise.PrintApart;
  const oneByOne = (): PmDiffNormalizePair => {
    const normalized = printsApart ? normalize(path, old, options[0]) : undefined;
    const normalized2 = normalized !== undefined ? normalized : null;
    const normalized3 = printsApart ? normalize(path, new_, options[1]) : undefined;
    return { kind: PairKind.Apart, old: normalized2, new_: normalized3 !== undefined ? normalized3 : null };
  };
  const fits = Math.max(old.length, new_.length) <= MAX_BYTES;
  const kind = kindFor(path);
  const kind2 = kind !== null && fits ? kind : null;
  if (!(kind2 !== null && kind2.kind === PmDiffNormalizeKindKind.Js)) return oneByOne();
  const loader = kind2.value;
  let asWritten: Pinned<Vec<Pinned<Buf>>> | null = null as Pinned<Vec<Pinned<Buf>>> | null;
  const notRenamed = (side: Pinned<Locals>): [Pinned<Vec<Pinned<AstSymbol>>>, boolean] | null =>
    printsApart ? [side.symbols, false] : null;
  const symbolsFor = (
    o: Pinned<Locals>,
    n: Pinned<Locals>,
  ): [[Pinned<Vec<Pinned<AstSymbol>>>, boolean] | null, [Pinned<Vec<Pinned<AstSymbol>>>, boolean] | null] => {
    if (Math.max(o.nesting, n.nesting) > MAX_NESTING) return [notRenamed(o), notRenamed(n)];
    const namer = Namer.new([o, n], allNames);
    namer.plan(0, 0, 0);
    asWritten = namer.taken;
    const all: [Pinned<Locals>, Pinned<Locals>] = [namer.sides[0], namer.sides[1]];
    return [
      [all[0].symbols.moved(), true],
      [all[1].symbols.moved(), true],
    ];
  };
  const decode = (printed: [Printed, Printed | null] | null, source: Bytes): [Pinned<Normalized>, Pinned<Normalized> | null] | null => {
    const normalized: [Pinned<Normalized>, Pinned<Normalized> | null] | null =
      printed !== null ? [printed[0].decode(source), printed[1] !== null ? printed[1].decode(source) : null] : null;
    return normalized;
  };
  const onTwoThreads = (
    threads: PmDiffCommandThreads,
  ): [[Pinned<Normalized>, Pinned<Normalized> | null] | null, [Pinned<Normalized>, Pinned<Normalized> | null] | null] | null => {
    const localss = channel<Pinned<Locals>>();
    const channel2: [
      Pinned<Vec<[Pinned<Vec<Pinned<AstSymbol>>>, boolean] | null>> | null,
      Receiver<[Pinned<Vec<Pinned<AstSymbol>>>, boolean] | null>,
    ] = channel<[Pinned<Vec<Pinned<AstSymbol>>>, boolean] | null>();
    const symbols = channel2[1];
    // If `old` is not parsed, the other thread still waits for its symbols. Otherwise this waits for it to end.
    // Drops `send_locals` when it ends, which ends a wait for them.
    return null;
  };
  const onThisThread = (): [
    [Pinned<Normalized>, Pinned<Normalized> | null] | null,
    [Pinned<Normalized>, Pinned<Normalized> | null] | null,
  ] => {
    let printedO: [Printed, Printed | null] | null = null as [Printed, Printed | null] | null;
    const printedN = printWith(path, new_, loader, options[1], !allNames, n => {
      let n2: Pinned<Locals> | null = n;
      let symbolsN: [Pinned<Vec<Pinned<AstSymbol>>>, boolean] | null = null as [Pinned<Vec<Pinned<AstSymbol>>>, boolean] | null;
      printedO = printWith(path, old, loader, options[0], !allNames, o => {
        const old2 = n2;
        n2 = null;
        if (old2 === null) return null;
        const [symbolsO, n] = symbolsFor(o, old2);
        symbolsN = n;
        return symbolsO;
      });
      const symbols = symbolsN;
      if (symbols !== null) return symbols;
      const locals = n2;
      return locals !== null ? notRenamed(locals) : null;
    });
    return [decode(printedO, old), decode(printedN, new_)];
  };
  const normalized:
    [[Pinned<Normalized>, Pinned<Normalized> | null] | null, [Pinned<Normalized>, Pinned<Normalized> | null] | null] | null =
    threads !== null ? onTwoThreads(threads) : null;
  const [o, n] = normalized ?? onThisThread();
  const apart = (print: Pinned<Normalized> | null, bytes: Bytes): Pinned<Normalized> | null =>
    print !== null
      ? new Normalized(print.text.moved(), print.map.moved(), print.imports.moved(), /* wasMinified */ looksMinified(bytes))
      : null;
  const asWritten2 = asWritten;
  if (o !== null && n !== null && asWritten2 !== null) {
    return {
      kind: PairKind.Renamed,
      old: o[0],
      new_: n[0],
      asWritten: asWritten2,
      apart: boxed<[Pinned<Normalized> | null, Pinned<Normalized> | null]>([apart(o[1], old), apart(n[1], new_)]),
    };
  }
  if (asWritten2 === null) {
    return { kind: PairKind.Apart, old: apart(o !== null ? o[0] : null, old), new_: apart(n !== null ? n[0] : null, new_) };
  }
  // The printer gave up after the symbols were renamed.
  return oneByOne();
}

/**
 * Parses a file, and prints it with the symbols that `symbolsFor` returns. If it says that they are renamed,
 * `alsoApart` asks for a second print, with the names as written and no source map.
 */
function printWith(
  path: Bytes,
  bytes: Bytes,
  loader: Loader,
  options: Options,
  alsoApart: boolean,
  symbolsFor: (a: Pinned<Locals>) => [Pinned<Vec<Pinned<AstSymbol>>>, boolean] | null,
): [Printed, Printed | null] | null {
  const source = pinned(Source.initPathString(path, bytes));
  const ast = parseJs(source, loader, options);
  if (ast === null) return null;
  const locals = Locals.takeFrom(ast);
  let asParsed: Pinned<Vec<Pinned<AstSymbol>>> | null;
  if (alsoApart) {
    const all = locals.symbols.all();
    const vec = pinned(new Vec<Pinned<AstSymbol>>());
    vec.reserve(all.length);
    for (const item of all) vec.push(copySymbol(item));
    asParsed = vec;
  } else {
    asParsed = null;
  }
  const localsSymbolsFor = symbolsFor(locals);
  if (localsSymbolsFor === null) return null;
  const [symbols, renamed] = localsSymbolsFor;
  relayout(ast, options.relayout);
  const printed = printJs(ast, symbols, source, options);
  if (printed === null) return null;
  const apart = asParsed !== null && renamed ? printJs(ast, asParsed, source, options.withoutSourceMap()) : null;
  return [printed, apart];
}

/**
 * Returns true if `old` and `shown` have the same comparison key, which makes them the same
 * program apart from layout and the names of locals.
 *
 * `removed` lists the lines of `shown` (0-based, ascending) that the diff marks as removed. A name
 * mismatch there is accepted, because such a line may still use a local's old name.
 */
export function sameProgram(path: Bytes, old: Bytes, shown: Bytes, removed: Lasting<u32[]>): boolean {
  "use inline";
  // No second thread, so that `old` is not parsed if `shown` fails to parse.
  return sameKey(path, old, shown, removed, OPTIONS_KEY, null);
}

function sameKey(
  path: Bytes,
  old: Bytes,
  shown: Bytes,
  removed: Lasting<u32[]>,
  options: Options,
  threads: PmDiffCommandThreads | null,
): boolean {
  const options2 = options.withoutSourceMap();
  const pair = printPair(path, old, shown, [options2, options], true, Otherwise.GiveUp, threads);
  if (pair.kind !== PairKind.Renamed) return false;
  const { old: old2, new_: shown2, asWritten } = pair;
  const a = old2.text.bytes();
  const b = shown2.text.bytes();
  const inName = (c: u8): boolean => isAsciiAlphanumeric(c) || c === ch("_") || c === ch("$") || c >= 128;
  const nameEnd = (text: Bytes, at: usize): usize => {
    let count = 0;
    for (let i = at; i < text.length; i++) {
      if (!inName(text[i])) break;
      count++;
    }
    return at + count;
  };
  let i: usize = 0;
  let j: usize = 0;
  // The line of `b` that `j` is on, and the offset in `b` where that line starts.
  let line: u32 = 0;
  let lineStart: usize = 0;
  // From `lineStart` up to here the line is known to be ASCII.
  let asciiTo: usize = 0;
  for (;;) {
    const sameFrom = j;
    while (i < a.length && j < b.length && a[i] === b[j]) {
      if (b[j] === 10) {
        line = (line + 1) >>> 0;
        lineStart = j + 1;
      }
      i++;
      j++;
    }
    if (i === a.length && j === b.length) return true;
    // If the texts diverge in the middle of a name, back up to where the name starts.
    while (j > sameFrom && inName(b[j - 1])) {
      i--;
      j--;
    }
    const aEnd = nameEnd(a, i);
    const bEnd = nameEnd(b, j);
    const at = line;
    const at2 = (j - lineStart) >>> 0;
    const first = partitionPoint(shown2.map.room, 0, shown2.map.length, m => (orderOf(m.genLine, at) || orderOf(m.genCol, at2)) < 0);
    const all = pinned(new Vec<MapPoint>());
    for (let i2 = first; i2 < shown2.map.length; i2++) {
      const m = shown2.map.room[i2];
      if (!(m.genLine === at && m.genCol === at2)) break;
      all.push(m);
    }
    let from = all.all();
    // The map counts columns in UTF-16 units, which only equal bytes after ASCII text.
    let holds: boolean =
      aEnd > i && bEnd > j && !(searchBy(asWritten.all(), name => orderOfBytes(name.bytes(), b.subarray(j, bEnd))) instanceof ThrownUsize);
    if (holds) holds = isAscii(b.subarray(Math.max(lineStart, asciiTo), j));
    let letThrough: boolean = holds && from.length > 0;
    if (letThrough) {
      let found: boolean = true;
      for (;;) {
        const left = from;
        if (left.length === 0) break;
        from = subarray(left, 1);
        const item = left[0];
        if (!!(searchBy(removed, x => orderOf(x, item.origLine)) instanceof ThrownUsize)) {
          found = false;
          break;
        }
      }
      letThrough = found;
    }
    if (!letThrough) return false;
    asciiTo = j;
    i = aEnd;
    j = bEnd;
  }
}

/**
 * Returns true if `shown`, which is displayed in place of a file, still parses as that file.
 * `print` is what `normalize` returns for the file with `options`.
 */
export function standsFor(path: Bytes, print: Pinned<Normalized>, shown: Bytes, options: Options): boolean {
  "use inline";
  const normalized = normalize(path, shown, options.withoutSourceMap());
  return normalized !== null && isSame(normalized.text.bytes(), print.text.bytes());
}

/** Like `standsFor`, for a re-print of the file `raw` in which locals are renamed. */
export function standsForRenamed(path: Bytes, raw: Bytes, shown: Bytes, options: Options, threads: PmDiffCommandThreads): boolean {
  return sameKey(path, raw, shown, [], options.withoutSourceMap(), threads);
}

/** Most of the file's bytes sit on very long lines (a banner comment or a trailing source-map line aside). */
export function looksMinified(bytes: Bytes): boolean {
  const iterator = split(bytes, letters("\n"));
  let sum: usize = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const item = next.length;
    if (item <= 0x100) continue;
    sum += item;
  }
  return bytes.length > 0x100 && sum * 2 > bytes.length;
}

function parseJs(source: Pinned<Source>, loader: Loader, options: Options): Pinned<Ast> | null {
  const opts = pinned(ParseParseEntryOptions.init(Pragma.default(), loader));
  // Print what is there: no dead-code removal, no macro execution, no import trimming.
  opts.features.deadCodeElimination = options.dce;
  opts.features.noMacros = true;
  opts.features.trimUnusedImports = false;
  opts.features.minifySyntax = options.minifySyntax;
  // A call marked `@__PURE__` still runs unless a bundler removes it, so it is not dead code.
  opts.ignoreDceAnnotations = true;
  opts.keepDirectives = true;
  // Accept the same syntax as the runtime.
  opts.features.topLevelAwait = true;
  opts.features.standardDecorators = !loaderIsTypescript(loader);
  opts.suppressWarningsAboutWeirdCode = true;
  const define = alloc<Pinned<Define>>(Define.default());
  const log = Log.init();
  const parser: Parser | null = orNull(() => Parser.init(opts, log, source, define), ThrownJsParserErrorError);
  if (parser === null) return null;
  const orNull2: Result | null = orNull(() => parser.getParse(), ThrownJsParserErrorError);
  if (orNull2 === null) return null;
  if (orNull2.kind !== ResultKind.Ast) return null;
  const ast = orNull2.value;
  return log.errors === 0 ? ast : null;
}

/**
 * In a source map, a lone `\r`, U+2028 and U+2029 also end a line. This maps each such line of
 * `text` to the `\n` line it starts on and its byte offset there. `null` means both counts agree.
 */
function newlineLines(text: Bytes): Pinned<Vec<[u32, u32]>> | null {
  const iterator = split(text, letters("\r"));
  let found: boolean = true;
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    if (!startsWithText(next, "\n")) {
      found = false;
      break;
    }
  }
  if (found && !contains(text, letters("\xe2\x80\xa8")) && !contains(text, letters("\xe2\x80\xa9"))) return null;
  const starts = pinned(vecOf<[u32, u32]>([[0, 0]]));
  let line: u32 = 0;
  let lineStart: usize = 0;
  let i: usize = 0;
  while (i < text.length) {
    const c = text[i];
    let endsALine: usize;
    switch (c) {
      case 10:
        endsALine = 1;
        break;
      case 13: {
        const at = i + 1;
        if (at < text.length && text[at] === 10) {
          endsALine = 2;
          break;
        }
        endsALine = 1;
        break;
      }
      case 226: {
        const from = i + 1;
        const to = i + 3;
        if (
          from <= to &&
          to <= text.length &&
          (isText(text.subarray(from, to), "\x80\xa8") || isText(text.subarray(from, to), "\x80\xa9"))
        ) {
          endsALine = 3;
          break;
        }
        endsALine = 0;
        break;
      }
      default:
        endsALine = 0;
    }
    i += Math.max(endsALine, 1);
    if (endsALine === 0) continue;
    if (text[i - 1] === 10) {
      line = (line + 1) >>> 0;
      lineStart = i;
    }
    starts.push([line, (i - lineStart) >>> 0]);
  }
  return starts;
}

function takeSymbols(ast: Pinned<Ast>): Vec<Pinned<AstSymbol>> {
  "use inline";
  return vecOf<Pinned<AstSymbol>>(ast.symbols.taken().all());
}

function copySymbol(symbol: Pinned<AstSymbol>): Pinned<AstSymbol> {
  const namespaceAlias = symbol.namespaceAlias;
  return new AstSymbol(
    symbol.originalName,
    namespaceAlias !== null
      ? astBox_NamespaceAlias(
          new NamespaceAlias(
            namespaceAlias.value.namespaceRef,
            namespaceAlias.value.alias,
            namespaceAlias.value.wasOriginallyPropertyAccess,
            namespaceAlias.value.importRecordIndex,
          ),
        )
      : null,
    symbol.link,
    symbol.useCountEstimate,
    pinned(AstSymbol.default()).chunkIndexAt[0],
    symbol.nestedScopeSlot,
    symbol.kind,
    symbol.importItemStatus,
    symbol.flags,
  );
}

/** A print whose source map is still encoded, which keeps it small until the AST is freed. */
class Printed implements Value {
  constructor(
    readonly text: Pinned<Buf>,
    readonly map: Pinned<Chunk> | null,
    readonly imports: Pinned<Vec<Pinned<Buf>>>,
    readonly hashbang: Pinned<Buf>,
  ) {}

  /** `source` is the text that was parsed. */
  decode(source: Bytes): Pinned<Normalized> {
    let text = this.text;
    const { map: chunk, imports, hashbang } = this;
    const map = pinned(new Vec<MapPoint>());
    if (chunk !== null) {
      const printed = newlineLines(text.bytes());
      const original = newlineLines(source);
      const place = (lines: Pinned<Vec<[u32, u32]>> | null, line: i32, col: i32): [u32, u32] => {
        const line2 = line >>> 0;
        const col2 = Math.max(col, 0);
        const x = lines !== null ? (line2 < lines.length ? lines.room[line2] : null) : null;
        if (x !== null) {
          const [line, start] = x;
          return [line, (start + col2) >>> 0];
        }
        return [line2, col2];
      };
      const points = InternalSourceMap.new(chunk.buffer.list.bytes());
      if (points !== null) {
        map.reserve(usizeOf(points.mappingCount));
        points.forEach(point => {
          const { generated: g, original: o } = point;
          const [genLine, genCol]: [u32, u32] = place(printed, g.lines, g.columns);
          const [origLine, origCol]: [u32, u32] = place(original, o.lines, o.columns);
          map.push(new MapPoint(genLine, genCol, origLine, origCol));
        });
      }
    }
    // The printer leaves the hashbang to its caller. The hashbang decides what runs the file, so it
    // is kept as the first line of the output.
    if (hashbang.length !== 0) {
      text = concat(hashbang.bytes(), letters("\n"), text.bytes());
      const all = map.all();
      for (let i = 0; i < all.length; i++) all[i] = all[i].withGenLine((all[i].genLine + 1) >>> 0);
      if (chunk !== null) map.insert(0, new MapPoint(/* genLine */ 0, /* genCol */ 0, /* origLine */ 0, /* origCol */ 0));
    }
    return new Normalized(text.moved(), map.moved(), imports.moved(), /* wasMinified */ false);
  }
}

function printJs(ast: Pinned<Ast>, symbols: Pinned<Vec<Pinned<AstSymbol>>>, source: Pinned<Source>, options: Options): Printed | null {
  const all = ast.importRecords.all();
  const imports = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    if ((item.flags & (FLAGS_IS_INTERNAL | FLAGS_IS_UNUSED)) !== 0) continue;
    imports.push(Buf.of(item.path.text));
  }
  const chunk: Gc<Ref<Pinned<Chunk> | null>> = new Ref<Pinned<Chunk> | null>(null);
  const printer = pinned(Writer.init(BufferWriter.init()));
  const symbols2 = pinned(AstSymbolMap.initWithOneList(symbols));
  const printOpts = pinned(
    new JsPrinterOptions(
      /* bundling */ false,
      /* toCommonjsRef */ REF_NONE,
      /* toEsmRef */ REF_NONE,
      /* modulePreloadRef */ REF_NONE,
      ast.requireRef,
      ast.importMetaRef,
      /* hmrRef */ REF_NONE,
      Indentation.default(),
      /* sourceMapHandler */ new CellOptionChunkAsOnSourceMapChunk(chunk),
      /* internalSourceMap */ true,
      Target.Browser,
      /* moduleInfo */ null,
      /* inputFilesForDevServer */ null,
      /* commonjsNamedExports */ null,
      /* commonjsNamedExportsDeoptimized */ false,
      /* commonjsModuleExportsAssignedDeoptimized */ false,
      /* commonjsNamedExportsRef */ REF_NONE,
      /* commonjsModuleRef */ REF_NONE,
      /* minifyWhitespace */ false,
      /* minifyIdentifiers */ false,
      options.minifySyntax,
      /* printDceAnnotations */ true,
      /* codeCoverage */ false,
      /* inlineRequireAndImportErrors */ true,
      /* hasRunSymbolRenamer */ false,
      /* requireOrImportMetaSource */ null,
      ModuleType.Unknown,
      /* moduleType */ Format.Esm,
      /* tsEnums */ null,
      /* importMemberBindings */ null,
      /* hasDynamicImportItems */ false,
      /* hasDeferredRequires */ false,
      /* lineOffsetTables */ null,
      /* mangledProps */ null,
    ),
  );
  const printAst = options.sourceMap ? printAst_FalseTrue2 : printAst_FalseFalse2;
  const printerPrintAst = printAst(printer, ast, symbols2, source, printOpts);
  const result = printerPrintAst instanceof ThrownJsPrinterErrorError ? null : printerPrintAst;
  if (result === null) return null;
  return new Printed(/* text */ printer.ctx.buffer.list, /* map */ chunk.value, imports, Buf.of(ast.hashbang));
}

/**
 * Renames short (mangled-looking) locals on both sides of a diff so that the same code prints with the same names.
 *
 * A name is `<letters for the symbol's index in its scope><scope depth>`, so nothing inner can capture something
 * outer and sibling scopes are independent. Within a scope the two sides are aligned (LCS on symbol kind + use
 * count) and matched symbols share an index, so inserting a function does not renumber everything after it.
 */
class Namer implements Value {
  constructor(
    readonly sides: Inline<Lasting<Pinned<Locals>[]>, 2>,
    /** Per side, per symbol: `candidates` has returned it, so no other scope names it too. */
    readonly listed: Inline<Lasting<Pinned<Vec<boolean>>[]>, 2>,
    /**
     * Every name that is not renamed, such as a global or a long local, sorted. A renamed local is
     * never given one of these names.
     */
    readonly taken: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** Per depth, the name for each index. A scope hands them out from 0 up. */
    readonly given: Inline<Pinned<Vec<Pinned<Vec<Bytes>>>>>,
    readonly scratch: Inline<Pinned<Buf>>,
    /** Rename every local (the comparison key), not only mangled-looking ones (the un-minified display). */
    readonly allNames: boolean,
  ) {}

  static new(sides: [Pinned<Locals>, Pinned<Locals>], allNames: boolean): Pinned<Namer> {
    const sides2: Lasting<Pinned<Locals>[]> = [sides[0], sides[1]];
    // The printer reads this flag too, so only renamed sides get it.
    for (const side of sides2) {
      for (const pinned2 of side.pinned.all()) {
        const symbol = Namer.root(side.symbols.all(), pinned2);
        side.symbols.room[symbol].setMustNotBeRenamed(true);
      }
    }
    // Locals the parser pinned (direct eval, `with`) keep their names, as globals do.
    const taken = pinned(new Vec<Bytes>());
    for (const part of sides2) {
      for (const symbol2 of part.symbols.all()) {
        if (!(symbol2.slotNamespace() === SlotNamespace.MustNotBeRenamed || (!allNames && symbol2.originalName.length > 2))) continue;
        taken.push(symbol2.originalName);
      }
    }
    sortPart(taken.room, 0, taken.length, (x, y) => orderOfBytes(x, y));
    taken.dedup((x, y) => isSame(x, y));
    const locals: [Pinned<Locals>, Pinned<Locals>] = [sides2[0], sides2[1]];
    const x = pinned(vecOf(filled(locals[0].symbols.length, false)));
    const x2 = pinned(vecOf(filled(locals[1].symbols.length, false)));
    const list = mappedList<Bytes, Pinned<Buf>>(taken.all(), item => Buf.of(item));
    return new Namer(
      sides2.slice(),
      /* listed */ [x, x2],
      /* taken */ list.moved(),
      /* given */ new Vec<Pinned<Vec<Bytes>>>(),
      /* scratch */ new Buf(),
      allNames,
    );
  }

  static root(symbols: Lasting<Pinned<AstSymbol>[]>, i: usize): usize {
    for (let i2 = 0; i2 < 64; i2++) {
      const link = symbols[i].link;
      if (!refIsValid(link) || refIsSourceContentsSlice(link)) break;
      i = refInnerIndex(link);
    }
    return i;
  }

  /** Members of `scope` on `side` that should get positional names, in source order. */
  candidates(this: Pinned<Namer>, side: usize, scope: u32): Vec<Candidate> {
    const side2 = this.sides[side];
    const { symbols, profiles, scopes, members } = side2;
    const [start, end] = scopes.room[scope].members;
    const members2 = subarray(members.room, start, end);
    const out = pinned(roomy<Candidate>(members2.length));
    for (const inner of members2) {
      const i = Namer.root(symbols.all(), inner);
      const sym = symbols.room[i];
      if (this.listed[side].room[i] || (!this.allNames && sym.originalName.length > 2) || sym.slotNamespace() !== SlotNamespace.Default)
        continue;
      this.listed[side].room[i] = true;
      const profile = inner < profiles.length ? profiles.room[inner] : 0n;
      out.push(
        new Candidate(
          /* symbol */ i,
          sym.kind,
          /* fingerprint */ wrapU64(u64(sym.kind) << 32n) | countBucket(sym.useCountEstimate),
          profile,
          /* nameHash */ hash(sym.originalName),
        ),
      );
    }
    return out.moved();
  }

  assign(this: Pinned<Namer>, side: usize, symbol: usize, index: usize, depth: usize): void {
    let name2: Bytes | null;
    if (depth < this.given.length) {
      const all = this.given.room[depth];
      name2 = index < all.length ? all.room[index] : null;
    } else {
      name2 = null;
    }
    const name: Bytes = name2 !== null ? name2 : this.newName(index, depth);
    this.sides[side].symbols.room[symbol].originalName = name;
  }

  newName(this: Pinned<Namer>, index: usize, depth: usize): Bytes {
    const out = this.scratch;
    out.length = 0;
    let n: usize = index;
    for (;;) {
      out.push(LETTERS[n % LETTERS.length]);
      n = Math.trunc(n / LETTERS.length);
      if (n === 0) break;
      n--;
    }
    if (depth > 0) out.addDigits(depth);
    // Keep suffixing until the name is free: `a` taken → `a_`, and `a_` may be taken too.
    while (
      isText(out.bytes(), "do") ||
      isText(out.bytes(), "if") ||
      isText(out.bytes(), "in") ||
      isText(out.bytes(), "of") ||
      !(searchBy(this.taken.all(), x => orderOfBytes(x.bytes(), out.bytes())) instanceof ThrownUsize)
    ) {
      out.push(ch("_"));
    }
    const name = allocSliceCopy2(out.bytes());
    if (this.given.length <= depth) {
      const each = pinned(new Vec<Bytes>());
      this.given.resizeWith(depth + 1, () => each.clone());
    }
    this.given.room[depth].push(name);
    return name;
  }

  /** `depth` is the naming digit (only scopes that named something bump it). */
  plan(this: Pinned<Namer>, old: u32 | null, new_: u32 | null, depth: usize): void {
    const co = old !== null ? pinned(this.candidates(0, old)) : pinned(new Vec<Candidate>());
    const cn = new_ !== null ? pinned(this.candidates(1, new_)) : pinned(new Vec<Candidate>());
    let index: usize = 0;
    // Strongest evidence first: identical use-site profile (+kind), then kind + use bucket, then kind alone. The
    // spelling only ever breaks a tie between candidates the structure cannot tell apart.
    const key = (c: Candidate): u64 => {
      if (c.profile !== 0n) return wrapU64(u64(c.kind) << 56n) ^ c.profile;
      return c.fingerprint;
    };
    const aligned = pinned(align(co.all(), cn.all(), key));
    rematchRuns2(aligned, co.all(), cn.all(), c => [c.fingerprint, c.nameHash], u64Cmp);
    rematchRuns(aligned, co.all(), cn.all(), c => c.fingerprint, u64Cmp);
    rematchRuns2(aligned, co.all(), cn.all(), c => [c.kind, c.nameHash], u8Cmp);
    rematchRuns(aligned, co.all(), cn.all(), c => c.kind, u8Cmp);
    for (const pair of aligned.all()) {
      if (pair[0] !== null) {
        const i = pair[0];
        this.assign(0, co.room[i].symbol, index, depth);
      }
      if (pair[1] !== null) {
        const j = pair[1];
        this.assign(1, cn.room[j].symbol, index, depth);
      }
      index++;
    }
    // Scopes that declare nothing (arg lists, plain blocks) do not use up a depth digit.
    const childDepth = depth + bitOf(index > 0);
    const scopes = pairScopes(children(this.sides[0].scopes.all(), old), children(this.sides[1].scopes.all(), new_)).all();
    for (const [o, n] of scopes) this.plan(o, n, childDepth);
  }
}

/** `Namer.plan` recurses once per level, so locals are not renamed in files that nest deeper. */
const MAX_NESTING: u32 = 0x100;

/** What `Namer` needs of one side. The strings in `symbols` live as long as the AST. */
class Locals implements Value {
  constructor(
    readonly symbols: Inline<Pinned<Vec<Pinned<AstSymbol>>>>,
    /** Per symbol: name-free use-site profile hash (0 = unused / not computed). */
    readonly profiles: Inline<Pinned<Vec<u64>>>,
    readonly scopes: Inline<Pinned<Vec<Pinned<FlatScope>>>>,
    /** The symbols that each scope declares, in source order. See `FlatScope.members`. */
    readonly members: Inline<Pinned<Vec<u32>>>,
    /** 0 if the module's scope is the only one. */
    readonly nesting: u32,
    /**
     * Exports, which are the module's interface, and what direct eval reads by name. The parser only sees to that in
     * nested scopes.
     */
    readonly pinned: Inline<Pinned<Vec<u32>>>,
  ) {}

  static takeFrom(ast: Pinned<Ast>): Pinned<Locals> {
    const [scopes, members, nesting]: [Pinned<Vec<Pinned<FlatScope>>>, Pinned<Vec<u32>>, u32] = flatten(ast.moduleScope);
    const pinned2 = mappedList<NamedExport, u32>(ast.namedExports.inner.getValues<NamedExport, Vec<NamedExport>, NamedExport>(), item =>
      refInnerIndex(item.ref_),
    );
    if (ast.moduleScope.containsDirectEval) {
      let iterator = membersIter(ast.moduleScope.members);
      for (;;) {
        const ref = new Ref<MembersIter>(iterator);
        const result = membersIterNext(ref);
        iterator = ref.value;
        if (result === null) break;
        pinned2.push(refInnerIndex(result[1].ref_));
      }
    }
    const profiles = pinned(cliPmDiffProfileProfiles(ast, ast.symbols.length));
    const symbols = pinned(takeSymbols(ast));
    return new Locals(symbols.moved(), profiles.moved(), scopes.moved(), members.moved(), nesting, pinned2.moved());
  }
}

class Candidate implements Value {
  constructor(
    readonly symbol: usize,
    readonly kind: u8,
    /** kind + bucketed use count: hub symbols keep their bucket when a release adds a call site or two. */
    readonly fingerprint: u64,
    /** How the symbol is used (properties read, call arities, …); 0 when unknown. */
    readonly profile: u64,
    /** The spelling, used only to break ties between structurally identical candidates. */
    readonly nameHash: u64,
  ) {}
}

function countBucket(n: u32): u64 {
  "use inline";
  if (n < 6) return u64(n);
  return 6n + u64(log32(Math.trunc(n / 3)));
}

const LETTERS: Bytes = bytesOf("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ");

/** A scope in a list of a file's scopes, in which the scopes inside it come directly after it. */
class FlatScope implements Value {
  constructor(
    /** Its part of `Locals.members`. */
    readonly members: [u32, u32],
    readonly kind: Kind,
    /** Its index in the list. */
    public at: u32,
    /** The index of the scope around it. 0 for the root. */
    readonly parent: u32,
    /** The number of scopes in its subtree, itself included. */
    public scopes: u32,
    /** The number of members in its subtree. */
    public weight: u32,
  ) {}
}

function flatten(root: Pinned<Scope>): [Pinned<Vec<Pinned<FlatScope>>>, Pinned<Vec<u32>>, u32] {
  const out = pinned(new Vec<Pinned<FlatScope>>());
  const members = pinned(new Vec<u32>());
  const own = pinned(new Vec<[i32, u32]>());
  const stack = pinned(vecOf<[Pinned<Scope>, u32, u32]>([[root, 0, 0]]));
  let nesting: u32 = 0;
  while (stack.length > 0) {
    const [scope, parent, level] = stack.pop();
    nesting = Math.max(nesting, level);
    const at = out.length;
    let iterator = membersIter(scope.members);
    for (;;) {
      const ref = new Ref<MembersIter>(iterator);
      const result = membersIterNext(ref);
      iterator = ref.value;
      if (result === null) break;
      const m = result[1];
      own.push([m.loc, refInnerIndex(m.ref_)]);
    }
    for (const item of scope.generated.all()) own.push([0x7fffffff, refInnerIndex(item)]);
    sortPart(own.room, 0, own.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    const start = members.length;
    for (const item of own.drainFrom(0)) members.push(item[1]);
    out.push(new FlatScope([start, members.length], scope.kind, at, parent, /* scopes */ 1, /* weight */ membersLen(scope.members) >>> 0));
    const scopes = scope.children.all();
    for (let i = scopes.length - 1; i >= 0; i--) stack.push([storeRefAsPtr<Pinned<Scope>>(scopes[i])!, at, (level + 1) >>> 0]);
  }
  const end = out.length;
  for (let at = end - 1; at >= 1; at--) {
    const scopes = out.room[at].scopes;
    const weight = out.room[at].weight;
    const parent = out.room[at].parent;
    out.room[parent].scopes = (out.room[parent].scopes + scopes) >>> 0;
    out.room[parent].weight = (out.room[parent].weight + weight) >>> 0;
  }
  return [out, members, nesting];
}

function children(scopes: Lasting<Pinned<FlatScope>[]>, of: u32 | null): Vec<Pinned<FlatScope>> {
  const out = pinned(new Vec<Pinned<FlatScope>>());
  if (of !== null) {
    let at: u32 = (of + 1) >>> 0;
    while (at < (of + scopes[of].scopes) >>> 0) {
      const child = scopes[at];
      out.push(child);
      at = (at + child.scopes) >>> 0;
    }
  }
  return out.moved();
}

/**
 * Which child scope on the old side is "the same" scope on the new side. Only scopes that declare a lot need a
 * good answer (small ones name positionally either way), so those are matched by kind and closest member count
 * first; the rest are aligned in order by kind and member count, and what that leaves by kind alone.
 */
function pairScopes(old: Pinned<Vec<Pinned<FlatScope>>>, new_: Pinned<Vec<Pinned<FlatScope>>>): Vec<[u32 | null, u32 | null]> {
  const out = pinned(new Vec<[u32 | null, u32 | null]>());
  const end = new_.length;
  const order = pinned(new Vec<usize>());
  for (let item = 0; item < end; item++) {
    if (new_.room[item].weight < BIG) continue;
    order.push(item);
  }
  if (order.length !== 0) {
    // (kind, weight, index) of each old scope that has no pair yet.
    const end = old.length;
    const all = pinned(new Vec<[u8, u32, usize]>());
    for (let item = 0; item < end; item++) {
      if (!(old.room[item].weight >= Math.trunc(BIG / 2))) continue;
      all.push([old.room[item].kind, old.room[item].weight, item]);
    }
    sortPart(all.room, 0, all.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      const x6 = x[2];
      const x7 = y[2];
      return orderOf(x2, x3) || orderOf(x4, x5) || orderOf(x6, x7);
    });
    all.dedup((x, y) => x[0] === y[0] && x[1] === y[1] && x[2] === y[2]);
    const set = pinned(new BTreeSet<[u8, u32, usize]>(new Vec<Pinned<Vec<[u8, u32, usize]>>>(), all.length));
    for (const it of all.all()) {
      const end = set.all.length;
      put<[u8, u32, usize]>(set.all, [end, 0], it);
    }
    const oldUsed = pinned(vecOf(filled(old.length, false)));
    const newUsed = pinned(vecOf(filled(new_.length, false)));
    // Heaviest first, so the one scope that matters most gets first pick.
    sortPart(order.room, 0, order.length, (x, y) => {
      return orderOf(new_.room[y].weight, new_.room[x].weight);
    });
    for (const j of order.all()) {
      const kind = new_.room[j].kind;
      const weight = new_.room[j].weight;
      const first = (from: u32, to: u32): [u8, u32, usize] | null => {
        const from2: [u8, u32, usize] = [kind, from, 0];
        const to2: [u8, u32, usize] = [kind, to, 0];
        const bound: Bound<[u8, u32, usize]> = { kind: BoundKind.Included, value: from2 } as Bound<[u8, u32, usize]>;
        let from3: [usize, usize];
        switch (bound.kind) {
          case BoundKind.Included: {
            const it = bound.value;
            from3 = firstNot(set.all.all(), k => {
              const x = k[0];
              const x2 = it[0];
              const x3 = k[1];
              const x4 = it[1];
              const x5 = k[2];
              const x6 = it[2];
              return (orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6)) < 0;
            });
            break;
          }
          case BoundKind.Excluded: {
            const it = bound.value;
            from3 = firstNot(set.all.all(), k => {
              const x = k[0];
              const x2 = it[0];
              const x3 = k[1];
              const x4 = it[1];
              const x5 = k[2];
              const x6 = it[2];
              return (orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6)) <= 0;
            });
            break;
          }
          case BoundKind.Unbounded:
            from3 = [0, 0];
            break;
        }
        const bound2: Bound<[u8, u32, usize]> = { kind: BoundKind.Excluded, value: to2 } as Bound<[u8, u32, usize]>;
        let to3: [usize, usize];
        switch (bound2.kind) {
          case BoundKind.Included: {
            const it = bound2.value;
            to3 = firstNot(set.all.all(), k => {
              const x = k[0];
              const x2 = it[0];
              const x3 = k[1];
              const x4 = it[1];
              const x5 = k[2];
              const x6 = it[2];
              return (orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6)) <= 0;
            });
            break;
          }
          case BoundKind.Excluded: {
            const it = bound2.value;
            to3 = firstNot(set.all.all(), k => {
              const x = k[0];
              const x2 = it[0];
              const x3 = k[1];
              const x4 = it[1];
              const x5 = k[2];
              const x6 = it[2];
              return (orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6)) < 0;
            });
            break;
          }
          case BoundKind.Unbounded:
            to3 = [set.all.length, 0];
            break;
        }
        const room = pinned(new Range<[u8, u32, usize]>(set.all.all(), from3, to3));
        const x = room.from[0];
        const roomX = room.to[0];
        const x2 = room.from[1];
        const x3 = room.to[1];
        let lighter: [u8, u32, usize] | null;
        if ((orderOf(x, roomX) || orderOf(x2, x3)) < 0) {
          const [part, at] = room.from;
          room.from = mapAfter(room.all, room.from);
          lighter = room.all[part].room[at];
        } else {
          lighter = null;
        }
        return lighter;
      };
      const from: [u8, u32, usize] = [kind, 0, 0];
      const to: [u8, u32, usize] = [kind, weight, 0];
      const bound: Bound<[u8, u32, usize]> = { kind: BoundKind.Included, value: from } as Bound<[u8, u32, usize]>;
      let from2: [usize, usize];
      switch (bound.kind) {
        case BoundKind.Included: {
          const it = bound.value;
          from2 = firstNot(set.all.all(), k => {
            const x = k[0];
            const x2 = it[0];
            const x3 = k[1];
            const x4 = it[1];
            const x5 = k[2];
            const x6 = it[2];
            return (orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6)) < 0;
          });
          break;
        }
        case BoundKind.Excluded: {
          const it = bound.value;
          from2 = firstNot(set.all.all(), k => {
            const x = k[0];
            const x2 = it[0];
            const x3 = k[1];
            const x4 = it[1];
            const x5 = k[2];
            const x6 = it[2];
            return (orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6)) <= 0;
          });
          break;
        }
        case BoundKind.Unbounded:
          from2 = [0, 0];
          break;
      }
      const bound2: Bound<[u8, u32, usize]> = { kind: BoundKind.Excluded, value: to } as Bound<[u8, u32, usize]>;
      let to2: [usize, usize];
      switch (bound2.kind) {
        case BoundKind.Included: {
          const it = bound2.value;
          to2 = firstNot(set.all.all(), k => {
            const x = k[0];
            const x2 = it[0];
            const x3 = k[1];
            const x4 = it[1];
            const x5 = k[2];
            const x6 = it[2];
            return (orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6)) <= 0;
          });
          break;
        }
        case BoundKind.Excluded: {
          const it = bound2.value;
          to2 = firstNot(set.all.all(), k => {
            const x = k[0];
            const x2 = it[0];
            const x3 = k[1];
            const x4 = it[1];
            const x5 = k[2];
            const x6 = it[2];
            return (orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6)) < 0;
          });
          break;
        }
        case BoundKind.Unbounded:
          to2 = [set.all.length, 0];
          break;
      }
      const room = pinned(new Range<[u8, u32, usize]>(set.all.all(), from2, to2));
      const x = room.from[0];
      const roomX = room.to[0];
      const x2 = room.from[1];
      const x3 = room.to[1];
      let lighter: [u8, u32, usize] | null;
      if ((orderOf(x, roomX) || orderOf(x2, x3)) < 0) {
        room.to = before(room.all, room.to);
        lighter = room.all[room.to[0]].room[room.to[1]];
      } else {
        lighter = null;
      }
      // The closest weight is the next lower or the next higher one. Ties go to the earlier scope.
      const all: Lasting<([u8, u32, usize] | null)[]> = [lighter !== null ? first(lighter[1], weight) : null, first(weight, 0xffffffff)];
      let best: [u8, u32, usize] | null = null;
      let top: [u32, usize] | null = null;
      for (const item of all) {
        if (item === null) continue;
        const key: [u32, usize] = [absDiff(item[1], weight), item[2]];
        let holds: boolean;
        if (top === null) {
          holds = true;
        } else {
          const x = key[0];
          const topX = top[0];
          const keyX = key[1];
          const x2 = top[1];
          holds = (orderOf(x, topX) || orderOf(keyX, x2)) < 0;
        }
        if (holds) {
          best = item;
          top = key;
        }
      }
      if (best !== null) {
        const [, other, i] = best;
        if (Math.imul(absDiff(other, weight), 2) >>> 0 <= weight) {
          set.remove(best, u8AndU32AndUsizeCmpOrd2);
          oldUsed.room[i] = true;
          newUsed.room[j] = true;
          out.push([old.room[i].at, new_.room[j].at]);
        }
      }
    }
    const flatScopes: Lasting<[Pinned<Vec<Pinned<FlatScope>>>, Pinned<Vec<boolean>>][]> = [
      [old, oldUsed],
      [new_, newUsed],
    ];
    for (const [scopes, used] of flatScopes) {
      let used2 = vecOf(used.all()).all();
      scopes.retain(given => {
        const left = used2;
        if (left.length > 0) used2 = subarray(left, 1);
        return left.length > 0 && left[0] === false;
      });
    }
  }
  const rest = pinned(align(old.all(), new_.all(), s => wrapU64(u64(s.kind) << 32n) | u64(s.weight)));
  rematchRuns(rest, old.all(), new_.all(), s => s.kind, u8Cmp);
  const all = rest.all();
  for (const [i, j] of all) out.push([i !== null ? old.room[i].at : null, j !== null ? new_.room[j].at : null]);
  return out.moved();
}

const BIG: u32 = 24;

/**
 * Between two matched anchors, leftovers whose fingerprint drifted (a use count crossed a bucket) are still
 * almost certainly the same symbols; pair off those with the same `key` in order.
 */
function rematchRuns<T, K>(
  aligned: Pinned<Vec<[usize | null, usize | null]>>,
  a: Lasting<T[]>,
  b: Lasting<T[]>,
  key: (a: T) => K,
  cmp: (self: K, other: K) => int,
): void {
  const isPair = (p: [usize | null, usize | null]): boolean => p[0] !== null && p[1] !== null;
  if (aligned.all().every(x => isPair(x))) return;
  const out = pinned(roomy<[usize | null, usize | null]>(aligned.length));
  for (const run of chunkByList(aligned.all(), (x, y) => isPair(x) === isPair(y))) {
    if (run.every(x => x[0] !== null) || run.every(x => x[1] !== null)) {
      out.add(run);
      continue;
    }
    const olds = pinned(new Vec<usize>());
    for (const [item2] of run) {
      if (item2 === null) continue;
      olds.push(item2);
    }
    const news = pinned(new Vec<usize>());
    for (const [, item2] of run) {
      if (item2 === null) continue;
      news.push(item2);
    }
    sortPart(olds.room, 0, olds.length, (x, y) => {
      return orderOf(key(a[x]), key(a[y]));
    });
    sortPart(news.room, 0, news.length, (x, y) => {
      return orderOf(key(b[x]), key(b[y]));
    });
    const runStart = out.length;
    let o: usize = 0;
    let n: usize = 0;
    while (o < olds.length || n < news.length) {
      let order: int;
      if (o < olds.length && n < news.length) {
        const i = olds.room[o];
        const j = news.room[n];
        order = cmp(key(a[i]), key(b[j]));
      } else if (o < olds.length && n >= news.length) {
        order = -1;
      } else {
        order = 1;
      }
      const takeOld = order <= 0;
      const takeNew = order >= 0;
      out.push([takeOld ? olds.room[o] : null, takeNew ? news.room[n] : null]);
      o += bitOf(takeOld);
      n += bitOf(takeNew);
    }
    // The old side's order, then the new side's for what is only there.
    sortPart(out.room, runStart, out.length, (x, y) => {
      const i = x[0];
      const i2 = y[0];
      const x2 = i === null;
      const x3 = i2 === null;
      return bitOf(x2) - bitOf(x3) || orderOfOptions(i, i2, (x, y) => orderOf(x, y)) || orderOfOptions(x[1], y[1], (x, y) => orderOf(x, y));
    });
  }
  aligned.become(out);
}

/**
 * Between two matched anchors, leftovers whose fingerprint drifted (a use count crossed a bucket) are still
 * almost certainly the same symbols; pair off those with the same `key` in order.
 */
function rematchRuns2<U>(
  aligned: Pinned<Vec<[usize | null, usize | null]>>,
  a: Lasting<Candidate[]>,
  b: Lasting<Candidate[]>,
  key: (a: Candidate) => [U, u64],
  cmp: (self: U, other: U) => int,
): void {
  const isPair = (p: [usize | null, usize | null]): boolean => p[0] !== null && p[1] !== null;
  if (aligned.all().every(x => isPair(x))) return;
  const out = pinned(roomy<[usize | null, usize | null]>(aligned.length));
  for (const run of chunkByList(aligned.all(), (x, y) => isPair(x) === isPair(y))) {
    if (run.every(x => x[0] !== null) || run.every(x => x[1] !== null)) {
      out.add(run);
      continue;
    }
    const olds = pinned(new Vec<usize>());
    for (const [item2] of run) {
      if (item2 === null) continue;
      olds.push(item2);
    }
    const news = pinned(new Vec<usize>());
    for (const [, item2] of run) {
      if (item2 === null) continue;
      news.push(item2);
    }
    sortPart(olds.room, 0, olds.length, (x, y) => {
      const key2 = key(a[x]);
      const key3 = key(a[y]);
      const x2 = key2[0];
      const x3 = key3[0];
      const x4 = key2[1];
      const x5 = key3[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    sortPart(news.room, 0, news.length, (x, y) => {
      const key2 = key(b[x]);
      const key3 = key(b[y]);
      const x2 = key2[0];
      const x3 = key3[0];
      const x4 = key2[1];
      const x5 = key3[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    const runStart = out.length;
    let o: usize = 0;
    let n: usize = 0;
    while (o < olds.length || n < news.length) {
      let order: int;
      if (o < olds.length && n < news.length) {
        const i = olds.room[o];
        const j = news.room[n];
        order = parts2Cmp<U, u64>(key(a[i]), key(b[j]), cmp, u64Cmp);
      } else if (o < olds.length && n >= news.length) {
        order = -1;
      } else {
        order = 1;
      }
      const takeOld = order <= 0;
      const takeNew = order >= 0;
      out.push([takeOld ? olds.room[o] : null, takeNew ? news.room[n] : null]);
      o += bitOf(takeOld);
      n += bitOf(takeNew);
    }
    // The old side's order, then the new side's for what is only there.
    sortPart(out.room, runStart, out.length, (x, y) => {
      const i = x[0];
      const i2 = y[0];
      const x2 = i === null;
      const x3 = i2 === null;
      return bitOf(x2) - bitOf(x3) || orderOfOptions(i, i2, (x, y) => orderOf(x, y)) || orderOfOptions(x[1], y[1], (x, y) => orderOf(x, y));
    });
  }
  aligned.become(out);
}

/** LCS alignment of two keyed sequences: yields every element of both, matched ones together, in merged order. */
function align<T>(a: Lasting<T[]>, b: Lasting<T[]>, key: (a: T) => u64): Vec<[usize | null, usize | null]> {
  const n = a.length;
  const m = b.length;
  const out = pinned(roomy<[usize | null, usize | null]>(Math.max(n, m)));
  // Trim the common head and tail so the quadratic part only sees the churn.
  const count = Math.min(a.length, b.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const item = a[i];
    const y = b[i];
    if (key(item) !== key(y)) break;
    count2++;
  }
  const count3 = Math.min(a.length - count2, b.length - count2);
  let count4 = 0;
  for (let i = 0; i < count3; i++) {
    const item = a[a.length - 1 - i];
    const y = b[b.length - 1 - i];
    if (key(item) !== key(y)) break;
    count4++;
  }
  for (let i = 0; i < count2; i++) out.push([i, i]);
  const to = n - count4;
  const to2 = m - count4;
  const a2 = subarray(a, count2, to);
  const b2 = subarray(b, count2, to2);
  const n2 = a2.length;
  const m2 = b2.length;
  if (n2 === 0 || m2 === 0) {
    const end = Math.max(n2, m2);
    for (let k = 0; k < end; k++) out.push([k < n2 ? count2 + k : null, k < m2 ? count2 + k : null]);
  } else if (n2 * m2 > 0x3d0900) {
    // Too big for the table: greedy resync within a window, which is what insert/delete runs need anyway.
    let i: usize = 0;
    let j: usize = 0;
    while (i < n2 && j < m2) {
      if (key(a2[i]) === key(b2[j])) {
        out.push([count2 + i, count2 + j]);
        i++;
        j++;
        continue;
      }
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, WINDOW]);
      const from = ref.value[0];
      const end = ref.value[1];
      let da: usize | null = null;
      for (let item = from; item < end; item++) {
        if (i + item < n2 && key(a2[i + item]) === key(b2[j])) {
          da = item;
          break;
        }
      }
      const ref2: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, WINDOW]);
      const from2 = ref2.value[0];
      const end2 = ref2.value[1];
      let db: usize | null = null;
      for (let item = from2; item < end2; item++) {
        if (j + item < m2 && key(b2[j + item]) === key(a2[i])) {
          db = item;
          break;
        }
      }
      if (da !== null && (db === null || da <= db)) {
        const from2 = i;
        const end = i + da;
        for (let i2 = from2; i2 < end; i2++) out.push([count2 + i2, null]);
        i += da;
      } else if (db !== null) {
        const from2 = j;
        const end = j + db;
        for (let i2 = from2; i2 < end; i2++) out.push([null, count2 + i2]);
        j += db;
      } else {
        out.push([count2 + i, null]);
        out.push([null, count2 + j]);
        i++;
        j++;
      }
    }
    const from = i;
    for (let i2 = from; i2 < n2; i2++) out.push([count2 + i2, null]);
    const from2 = j;
    for (let i2 = from2; i2 < m2; i2++) out.push([null, count2 + i2]);
  } else {
    // Bit-parallel LCS (Crochemore et al., 2001): in row `i`, bit `m2 - 1 - j` is set if `b2[j]` adds nothing to
    // the LCS of `a2[i..]` and `b2[j..]`.
    const words = divCeil(m2, 64);
    const keys = pinned(new Vec<u64>());
    keys.reserve(a2.length);
    for (const item of a2) keys.push(key(item));
    sortPart(keys.room, 0, keys.length, (x, y) => orderOf(x, y));
    keys.dedup((x, y) => x === y);
    const places = pinned(vecOf(filled(keys.length * words, 0n)));
    const count = b2.length;
    for (let j = 0; j < count; j++) {
      const key2 = key(b2[b2.length - 1 - j]);
      const k = searchBy(keys.all(), x => orderOf(x, key2));
      if (!(k instanceof ThrownUsize)) places.room[k * words + Math.trunc(j / 64)] |= wrapU64(1n << u64(j % 64));
    }
    const same = pinned(vecOf(filled((n2 + 1) * words, 0xffffffffffffffffn)));
    for (let i = n2 - 1; i >= 0; i--) {
      const at = partitionPoint(keys.room, 0, keys.length, given => given < key(a2[i])) * words;
      const from = i * words;
      const to = from + words;
      const from2 = from + words;
      const row = subarray(same.room, from, to);
      const below = subarray(same.room, from2, same.length);
      let carry: boolean = false;
      for (let w = 0; w < words; w++) {
        const [sum, c] = carryingAddU64(below[w], below[w] & places.room[at + w], carry);
        row[w] = sum | (below[w] & wrapU64(~places.room[at + w]));
        carry = c;
      }
    }
    const isSame = (i: usize, j: usize): boolean =>
      ((same.room[i * words + Math.trunc((m2 - 1 - j) / 64)] >> u64((m2 - 1 - j) % 64)) & 1n) !== 0n;
    let i: usize = 0;
    let j: usize = 0;
    while (i < n2 || j < m2) {
      if (i < n2 && j < m2 && key(a2[i]) === key(b2[j])) {
        out.push([count2 + i, count2 + j]);
        i++;
        j++;
      } else if (j < m2 && isSame(i, j)) {
        out.push([null, count2 + j]);
        j++;
      } else {
        out.push([count2 + i, null]);
        i++;
      }
    }
  }
  for (let i = 0; i < count4; i++) out.push([n - count4 + i, m - count4 + i]);
  return out.moved();
}

const WINDOW: usize = 96;

function normalizeCss(bytes: Bytes): Pinned<Normalized> | null {
  const importRecords = pinned(new Vec<Pinned<ImportRecord>>());
  const result: [Pinned<StyleSheet>, StylesheetExtra] | null = orNull(
    () => StyleSheet.parse(bytes, ParserOptions.default(null), importRecords, INDEX_INVALID),
    ThrownErrParserError,
  );
  if (result === null) return null;
  const sheet = result[0];
  const symbols = pinned(AstSymbolMap.initList(new Vec<Pinned<Vec<Pinned<AstSymbol>>>>()));
  let result3: ToCssResult | null;
  try {
    const base = pinned(PrinterOptions.default());
    result3 = sheet.toCss(
      new PrinterOptions(/* minify */ false, base.projectRoot, base.targets.copy(), base.pseudoClasses, base.indent),
      ImportInfo.initOutsideOfBundler(importRecords.all()),
      null,
      symbols,
    );
  } catch (e) {
    if (!(e instanceof ThrownErrPrinterErrorKind)) throw e;
    result3 = null;
  }
  if (result3 === null) return null;
  const all = importRecords.all();
  const imports = pinned(new Vec<Pinned<Buf>>());
  imports.reserve(all.length);
  for (const item of all) imports.push(Buf.of(item.path.text));
  return new Normalized(/* text */ result3.code.moved(), new Vec<MapPoint>(), imports.moved(), /* wasMinified */ false);
}

function normalizeJson(path: Bytes, bytes: Bytes): Pinned<Normalized> | null {
  const source = pinned(Source.initPathString(path, bytes));
  const utf8 = parseUtf8(source, Log.init());
  const expr = utf8 instanceof ThrownParsersErrorError ? null : utf8;
  if (expr === null) return null;
  const writer = pinned(BufferWriter.init());
  writer.appendNewline = true;
  const printer = pinned(Writer.init(writer));
  const json = printJson(printer, expr, source, new PrintJsonOptions(Indentation.default(), null, false));
  const result2 = json instanceof ThrownJsPrinterErrorError ? null : json;
  if (result2 === null) return null;
  return new Normalized(
    /* text */ printer.ctx.buffer.list.moved(),
    new Vec<MapPoint>(),
    /* imports */ new Vec<Pinned<Buf>>(),
    /* wasMinified */ false,
  );
}

/** Things a reviewer wants called out when they newly appear in a release. Counted on canonical text so formatting cannot hide them. */
export const SIGNALS: Lasting<[Bytes, string][]> = [
  [letters("eval("), "eval()"],
  [letters("eval)("), "eval()"],
  [letters("Function("), "Function()"],
  [letters("process.env"), "process.env"],
  [letters("fetch("), "fetch()"],
  [letters("XMLHttpRequest"), "XMLHttpRequest"],
  [letters("WebSocket("), "WebSocket"],
  [letters("http://"), "http:// URL"],
  [letters("https://"), "https:// URL"],
];

export function countSignals(text: Bytes): Lasting<usize[]> {
  const out = filled9Usize(0);
  for (let i = 0; i < SIGNALS.length; i++) {
    const needle = SIGNALS[i][0];
    let at: usize = 0;
    for (;;) {
      const pos = indexOf(text.subarray(at), needle);
      if (pos === null) break;
      const start = at + pos;
      // `refetch(`/`_eval(` are someone's own function, not the global.
      let own: boolean = start > 0;
      if (own) {
        switch (text[start - 1]) {
          case 97:
          case 98:
          case 99:
          case 100:
          case 101:
          case 102:
          case 103:
          case 104:
          case 105:
          case 106:
          case 107:
          case 108:
          case 109:
          case 110:
          case 111:
          case 112:
          case 113:
          case 114:
          case 115:
          case 116:
          case 117:
          case 118:
          case 119:
          case 120:
          case 121:
          case 122:
          case 65:
          case 66:
          case 67:
          case 68:
          case 69:
          case 70:
          case 71:
          case 72:
          case 73:
          case 74:
          case 75:
          case 76:
          case 77:
          case 78:
          case 79:
          case 80:
          case 81:
          case 82:
          case 83:
          case 84:
          case 85:
          case 86:
          case 87:
          case 88:
          case 89:
          case 90:
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
          case 56:
          case 57:
          case 95:
          case 36:
          case 46:
            own = true;
            break;
          default:
            own = false;
        }
      }
      if (!own) out[i]++;
      at = start + needle.length;
    }
  }
  return copied9Usize(out);
}

/** Node builtins whose first appearance in a package deserves a line in the summary. */
export function notableBuiltin(spec: Bytes): boolean {
  "use inline";
  return notablebuiltinsContains(stripPrefix(spec, "node:") ?? spec);
}
