"use on demand";
import { Buf, oneByte } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, orderOf, unreachable } from "../../rust/core.ts";
import { Formatter, orderOfOptions, saturatingAddUsize, shownFloat64 } from "../../rust/formatting.ts";
import { isAscii } from "../../rust/highway.ts";
import { checkedAddU32, checkedMulUsize, divCeil, saturatingAddU32 } from "../../rust/integers.ts";
import { either } from "../../rust/lists.ts";
import { loadedAll, storedAll } from "../../rust/pointers.ts";
import { Vec, filled, mappedList, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, int, letters, load32, store32, subarray, u64 } from "dough";
import type { Index } from "../ast/base.ts";
import { Indentation, Log, REF_NONE, Source } from "../ast/index.ts";
import { Loader } from "../ast/loader.ts";
import { AstSymbolMap } from "../ast/symbol.ts";
import { Target } from "../ast/target.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { ThrownParseIntError, parseInt } from "../bun-core/fmt.ts";
import { ThrownJsError, handleOom } from "../bun-core/global.ts";
import { strIntoPrettyBuf } from "../bun-core/output.ts";
import { split } from "../bun-core/string/immutable.ts";
import { type CoreString, type Utf8Bytes, stringViewFromBytes, utf8BytesSlice } from "../bun-core/string/index.ts";
import type { MutableString } from "../bun-core/string/mutable-string.ts";
import {
  OfBridgeVecU8AsWrite_2,
  type Ordinal,
  VecU8AsWrite,
  type Write,
  WriteWriteFmt,
  ordinalFromZeroBased,
  splatByteAll,
  vecWriteAll,
} from "../bun-core/util.ts";
import { DynamicBitSet } from "../collections/bit-set.ts";
import { type IdentityContext, OfIdentityContextU64 } from "../collections/identity-context.ts";
import { vecSlice } from "../collections/vec-ext.ts";
import { HashMap } from "../collections/zig-hash-map.ts";
import { u32AndUsizeCmpOrd2, u32TryFromTryFrom, u32TryFromWide } from "../common/answers.ts";
import { ThrownJsParserErrorError } from "../js-parser/error.ts";
import { Define, type Result, ResultKind } from "../js-parser/index.ts";
import { Options as ParseParseEntryOptions, Parser } from "../js-parser/parse/parse-entry.ts";
import { ThrownJsPrinterErrorError } from "../js-printer/error.ts";
import { BufferWriter, CellOptionChunkAsOnSourceMapChunk, Options as JsPrinterOptions, Writer, printAst } from "../js-printer/index.ts";
import { createUtf8ForJs } from "../jsc/bun-string-jsc.ts";
import { jsGlobalObjectThrowOutOfMemoryValue } from "../jsc/jsglobal-object.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { BTreeSet } from "../model/alloc/collections/btree/set.ts";
import { JSVALUE_NULL, JSVALUE_UNDEFINED, JSVALUE_ZERO, type JSValue, ThrownJSValue } from "../model/jsc/js-value.ts";
import { virtualMachineGet } from "../model/jsc/virtual-machine.ts";
import { CodeCoverage__withBlocksAndFunctions } from "../model/runtime/test-runner.ts";
import { LocalKey2 } from "../model/std/thread/local.ts";
import { Format, ModuleType } from "../options-types/bundle-enums.ts";
import { Fraction } from "../options-types/code-coverage-options.ts";
import { Pragma } from "../options-types/jsx.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { Chunk } from "../sourcemap/chunk.ts";
import type { LineColumnOffset } from "../sourcemap/index.ts";
import { InternalSourceMap } from "../sourcemap/internal-source-map.ts";
import type { ParsedSourceMap } from "../sourcemap/parsed-source-map.ts";
import { hash as wyhashHash } from "../wyhash/index.ts";

let CODE_COVERAGE_MAP_HERE: PerThread<Pinned<
  LocalKey2<Pinned<HashMap<u64, Pinned<ByteRangeMapping>, IdentityContext<u64>, typeof OfIdentityContextU64>>>
> | null> = null;

function MAP(): Pinned<LocalKey2<Pinned<HashMap<u64, Pinned<ByteRangeMapping>, IdentityContext<u64>, typeof OfIdentityContextU64>>>> {
  return (CODE_COVERAGE_MAP_HERE ??= pinned(
    new LocalKey2<Pinned<HashMap<u64, Pinned<ByteRangeMapping>, IdentityContext<u64>, typeof OfIdentityContextU64>>>(atFirst().moved()),
  ));
}

/**
 * Line and function coverage of one source file.
 *
 * A line is executable if the source map has code of it in the text JSC compiled, so comments,
 * blank lines and types are not. What ran does not change which lines are executable.
 */
export class Report implements Value {
  constructor(
    readonly sourceUrl: Cow<Bytes, Pinned<Buf>>,
    readonly executableLines: Inline<Pinned<DynamicBitSet>>,
    readonly linesWhichHaveExecuted: Inline<Pinned<DynamicBitSet>>,
    readonly lineHits: Inline<Pinned<Vec<u32>>>,
    /** Indexed in step with `functionsWhichHaveExecuted`. */
    readonly functions: Inline<Pinned<Vec<ByteRange>>>,
    readonly functionsWhichHaveExecuted: Inline<Pinned<DynamicBitSet>>,
    /** Indexed in step with `stmtsWhichHaveExecuted`. */
    readonly stmts: Inline<Pinned<Vec<ByteRange>>>,
    readonly stmtsWhichHaveExecuted: Inline<Pinned<DynamicBitSet>>,
  ) {}

  linesCoverageFraction(this: Pinned<Report>): number {
    const intersected = pinned(this.executableLines.clone());
    intersected.setIntersection(this.linesWhichHaveExecuted);
    const totalCount: number = this.executableLines.count();
    if (totalCount === 0) return 1;
    const intersectedCount = intersected.count();
    return intersectedCount / totalCount;
  }

  stmtsCoverageFraction(this: Pinned<Report>): number {
    const totalCount: number = this.stmts.length;
    if (totalCount === 0) return 1;
    return this.stmtsWhichHaveExecuted.count() / totalCount;
  }

  functionCoverageFraction(this: Pinned<Report>): number {
    const totalCount: number = this.functions.length;
    if (totalCount === 0) return 1;
    return this.functionsWhichHaveExecuted.count() / totalCount;
  }

  /** This file's fractions, with `failing` judged against `thresholds`. */
  fraction(this: Pinned<Report>, thresholds: Fraction): Fraction {
    const functions = this.functionCoverageFraction();
    const lines = this.linesCoverageFraction();
    return new Fraction(
      functions,
      lines,
      this.stmtsCoverageFraction(),
      /* failing */ functions < thresholds.functions || lines < thresholds.lines,
    );
  }

  /** Detach from the `ByteRangeMapping` this was generated from. */
  intoOwned(this: Pinned<Report>): Pinned<Report> {
    const sourceUrl = this.sourceUrl;
    const buf: Pinned<Buf> = sourceUrl.kind === CowKind.Borrowed ? Buf.of(sourceUrl.value) : sourceUrl.value;
    return new Report(
      /* sourceUrl */ { kind: CowKind.Owned, value: buf },
      this.executableLines.moved(),
      this.linesWhichHaveExecuted.moved(),
      this.lineHits.moved(),
      this.functions.moved(),
      this.functionsWhichHaveExecuted.moved(),
      this.stmts.moved(),
      this.stmtsWhichHaveExecuted.moved(),
    );
  }

  static generate(byteRangeMapping: Pinned<ByteRangeMapping>, ignoreSourcemap_: boolean): Pinned<Report> | null {
    const generator = CodeCoverageGenerator.default();
    for (const sourceId of byteRangeMapping.sourceIds.all()) if (!CodeCoverage__withBlocksAndFunctions(sourceId, generator)) return null;
    if (generator.loads === 0 && byteRangeMapping.compiled === null) return null;
    if (generator.loads > 1) {
      fold(generator.blocks);
      fold(generator.functionBlocks);
    }
    return handleOom<Pinned<Report>>(
      byteRangeMapping.generateReportFromBlocks(generator.blocks.all(), generator.functionBlocks.all(), ignoreSourcemap_),
    );
  }
}

function atFirst(): Pinned<HashMap<u64, Pinned<ByteRangeMapping>, IdentityContext<u64>, typeof OfIdentityContextU64>> {
  return HashMap.default2(OfIdentityContextU64);
}

function putU32(out: Pinned<Buf>, v: u32): void {
  out.add32(v);
}

function putRanges(out: Pinned<Buf>, ranges: Lasting<ByteRange[]>, executed: Pinned<DynamicBitSet>): void {
  putU32(out, ranges.length);
  for (const r of ranges) {
    putU32(out, r.start);
    putU32(out, r.end);
  }
  out.add(executed.bytes());
}

export function encode(report: Pinned<Report>, out: Pinned<Buf>): void {
  const lineCount = report.lineHits.length;
  putU32(out, cowDeref_U8s(report.sourceUrl).length);
  out.add(cowDeref_U8s(report.sourceUrl));
  putU32(out, lineCount);
  out.add(report.executableLines.bytes());
  out.add(report.linesWhichHaveExecuted.bytes());
  out.add(
    storedAll(report.lineHits.all(), 4, (bytes, to, at) => {
      store32(to, at, (load32(to, at) | bytes) >>> 0);
    }),
  );
  putRanges(out, report.functions.all(), report.functionsWhichHaveExecuted);
  putRanges(out, report.stmts.all(), report.stmtsWhichHaveExecuted);
}

function readerBytes(self: Ref<Bytes>, n: usize): Bytes | null {
  if (n > self.value.length) return null;
  const head = self.value.subarray(0, n);
  const tail = self.value.subarray(n);
  self.value = tail;
  return head;
}

function readerU32(self: Ref<Bytes>): u32 | null {
  "use inline";
  const bytes2 = readerBytes(self, 4);
  if (bytes2 === null) return null;
  return load32(bytes2, 0);
}

function readerLen(self: Ref<Bytes>): usize | null {
  "use inline";
  return readerU32(self);
}

function readerBitset(self: Ref<Bytes>, bitLength: usize): Pinned<DynamicBitSet> | null {
  "use inline";
  const words = divCeil(bitLength, 64) * 8;
  const wordsBytes = readerBytes(self, words);
  if (wordsBytes === null) return null;
  return DynamicBitSet.fromBytes(bitLength, wordsBytes);
}

function readerRanges(self: Ref<Bytes>): [Pinned<Vec<ByteRange>>, Pinned<DynamicBitSet>] | null {
  const n = readerLen(self);
  if (n === null) return null;
  const ranges = pinned(roomy<ByteRange>(Math.min(n, Math.trunc(self.value.length / 8))));
  for (let i = 0; i < n; i++) {
    const start = readerU32(self);
    if (start === null) return null;
    const end = readerU32(self);
    if (end === null) return null;
    ranges.push(new ByteRange(start, end));
  }
  const dynamicBitSet = readerBitset(self, n);
  if (dynamicBitSet === null) return null;
  return [ranges, dynamicBitSet];
}

export function decode(bytes: Bytes): Pinned<Report> | null {
  let r = bytes;
  const ref = new Ref<Bytes>(r);
  const urlLen = readerLen(ref);
  r = ref.value;
  if (urlLen === null) return null;
  const ref2 = new Ref<Bytes>(r);
  const result = readerBytes(ref2, urlLen);
  r = ref2.value;
  if (result === null) return null;
  const sourceUrl: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: pinned(Buf.of(result)) };
  const ref3 = new Ref<Bytes>(r);
  const lineCount = readerLen(ref3);
  r = ref3.value;
  if (lineCount === null) return null;
  // Bound the allocations below by the input size, not by a length
  // field read from it.
  const mulUsize = checkedMulUsize(lineCount, 4);
  if (mulUsize === null) return null;
  if (mulUsize > r.length) return null;
  const ref4 = new Ref<Bytes>(r);
  const executableLines = readerBitset(ref4, lineCount);
  r = ref4.value;
  if (executableLines === null) return null;
  const ref5 = new Ref<Bytes>(r);
  const linesWhichHaveExecuted = readerBitset(ref5, lineCount);
  r = ref5.value;
  if (linesWhichHaveExecuted === null) return null;
  const lineHits = pinned(vecOf(filled<u32>(lineCount, 0)));
  const ref6 = new Ref<Bytes>(r);
  const result2 = readerBytes(ref6, lineCount * 4);
  r = ref6.value;
  if (result2 === null) return null;
  lineHits.writeAt(
    0,
    loadedAll(result2, 4, (from, at) => load32(from, at)),
  );
  const ref7 = new Ref<Bytes>(r);
  const ranges2 = readerRanges(ref7);
  r = ref7.value;
  if (ranges2 === null) return null;
  const [functions, functionsWhichHaveExecuted] = ranges2;
  const ref8 = new Ref<Bytes>(r);
  const ranges3 = readerRanges(ref8);
  r = ref8.value;
  if (ranges3 === null) return null;
  const [stmts, stmtsWhichHaveExecuted] = ranges3;
  if (r.length !== 0) return null;
  return new Report(
    sourceUrl,
    executableLines.moved(),
    linesWhichHaveExecuted.moved(),
    lineHits.moved(),
    functions.moved(),
    functionsWhichHaveExecuted.moved(),
    stmts.moved(),
    stmtsWhichHaveExecuted.moved(),
  );
}

/**
 * Folds several processes' `Report`s for one source file into one, for
 * `bun test --parallel` where each worker that loaded the file reports it.
 *
 * Hits add up; everything else is a union.
 */
export class MergedReport implements Value {
  constructor(
    readonly sourceUrl: Inline<Pinned<Buf>>,
    readonly executableLines: Inline<Pinned<DynamicBitSet>>,
    readonly linesWhichHaveExecuted: Inline<Pinned<DynamicBitSet>>,
    readonly lineHits: Inline<Pinned<Vec<u32>>>,
    /** Every report's ranges with their executed bit; deduplicated in `finish`. */
    readonly functions: Inline<Pinned<Vec<[ByteRange, boolean]>>>,
    readonly stmts: Inline<Pinned<Vec<[ByteRange, boolean]>>>,
  ) {}

  moved(): MergedReport {
    return new MergedReport(
      this.sourceUrl.moved(),
      this.executableLines.moved(),
      this.linesWhichHaveExecuted.moved(),
      this.lineHits.moved(),
      this.functions.moved(),
      this.stmts.moved(),
    );
  }

  become(this: Pinned<MergedReport>, other: MergedReport): void {
    this.sourceUrl.become(other.sourceUrl);
    this.executableLines.become(other.executableLines);
    this.linesWhichHaveExecuted.become(other.linesWhichHaveExecuted);
    this.lineHits.become(other.lineHits);
    this.functions.become(other.functions);
    this.stmts.become(other.stmts);
  }

  static default(): Pinned<MergedReport> {
    return MergedReport.default2();
  }

  static default2(): Pinned<MergedReport> {
    "use inline";
    return new MergedReport(
      /* sourceUrl */ new Buf(),
      /* executableLines */ DynamicBitSet.default(),
      /* linesWhichHaveExecuted */ DynamicBitSet.default(),
      /* lineHits */ new Vec<u32>(),
      /* functions */ new Vec<[ByteRange, boolean]>(),
      /* stmts */ new Vec<[ByteRange, boolean]>(),
    );
  }

  add(this: Pinned<MergedReport>, report: Pinned<Report>): void {
    if (this.sourceUrl.length === 0) this.sourceUrl.become(Buf.of(cowDeref_U8s(report.sourceUrl)));
    // Workers can see different contents at one path.
    const len = Math.max(report.lineHits.length, this.lineHits.length);
    this.executableLines.resize(len, false);
    this.linesWhichHaveExecuted.resize(len, false);
    this.lineHits.resize(len, 0);
    const executable = pinned(report.executableLines.clone());
    const executed = pinned(report.linesWhichHaveExecuted.clone());
    executable.resize(len, false);
    executed.resize(len, false);
    this.executableLines.setUnion(executable);
    this.linesWhichHaveExecuted.setUnion(executed);
    const all = this.lineHits.all();
    const reportAll = report.lineHits.all();
    const count = Math.min(all.length, reportAll.length);
    for (let i = 0; i < count; i++) {
      const hits = reportAll[i];
      all[i] = saturatingAddU32(all[i], hits);
    }
    const byteRanges = report.functions.all();
    for (let i = 0; i < byteRanges.length; i++) {
      const r = byteRanges[i];
      this.functions.push([r, report.functionsWhichHaveExecuted.isSet(i)]);
    }
    const reportByteRanges = report.stmts.all();
    for (let i = 0; i < reportByteRanges.length; i++) {
      const r = reportByteRanges[i];
      this.stmts.push([r, report.stmtsWhichHaveExecuted.isSet(i)]);
    }
  }

  static dedupe(all: Pinned<Vec<[ByteRange, boolean]>>): [Pinned<Vec<ByteRange>>, Pinned<DynamicBitSet>] {
    sortPart(all.room, 0, all.length, (x, y) => x[0].cmp(y[0]));
    all.dedupAt((i, k) => {
      if (!all.room[i][0].equals(all.room[k][0])) return false;
      all.room[k] = [all.room[k][0], either(all.room[k][1], all.room[i][1])];
      return true;
    });
    const executed = pinned(DynamicBitSet.initEmpty(all.length));
    const ranges = pinned(roomy<ByteRange>(all.length));
    const byteRanges = all.all();
    for (let i = 0; i < byteRanges.length; i++) {
      const [r, hit] = byteRanges[i];
      if (hit) executed.set(i);
      ranges.push(r);
    }
    return [ranges, executed];
  }

  finish(this: Pinned<MergedReport>): Pinned<Report> {
    const [functions, functionsWhichHaveExecuted]: [Pinned<Vec<ByteRange>>, Pinned<DynamicBitSet>] = MergedReport.dedupe(this.functions);
    const [stmts, stmtsWhichHaveExecuted]: [Pinned<Vec<ByteRange>>, Pinned<DynamicBitSet>] = MergedReport.dedupe(this.stmts);
    return new Report(
      { kind: CowKind.Owned, value: this.sourceUrl },
      this.executableLines.moved(),
      this.linesWhichHaveExecuted.moved(),
      this.lineHits.moved(),
      functions.moved(),
      functionsWhichHaveExecuted.moved(),
      stmts.moved(),
      stmtsWhichHaveExecuted.moved(),
    );
  }
}

export function writeFormatWithValues<ENABLE_COLORS extends Exact<boolean>>(
  filename: Bytes,
  maxFilenameLength: usize,
  vals: Fraction,
  failing: Fraction,
  failed: boolean,
  writer: Pinned<Buf>,
  indentName: boolean,
  enableColors: ENABLE_COLORS,
): void {
  if (enableColors) {
    if (failed) vecWriteAll(writer, strIntoPrettyBuf("<r><b><red>", true).bytes());
    else vecWriteAll(writer, strIntoPrettyBuf("<r><b><green>", true).bytes());
  }
  if (indentName) vecWriteAll(writer, letters(" "));
  vecWriteAll(writer, filename);
  splatByteAll<Pinned<Buf>>(writer, ch(" "), maxFilenameLength - filename.length + bitOf(!indentName), vecWriteAll);
  vecWriteAll(writer, strIntoPrettyBuf("<r><d> | <r>", enableColors).bytes());
  if (enableColors) {
    if (vals.functions < failing.functions) vecWriteAll(writer, strIntoPrettyBuf("<b><red>", true).bytes());
    else vecWriteAll(writer, strIntoPrettyBuf("<b><green>", true).bytes());
  }
  const how = Formatter.with(939524128, 7, 2);
  WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
    writer,
    how.number(shownFloat64(vals.functions * 100, how.precision)),
    OfBridgeVecU8AsWrite_2,
  );
  // writer.write_all(&pretty_fmt("<r><d> | <r>", ENABLE_COLORS))?;
  // if ENABLE_COLORS {
  //     // if vals.stmts < failing.stmts {
  //     writer.write_all(&pretty_fmt("<d>", true))?;
  //     // } else {
  //     //     writer.write_all(&pretty_fmt("<d>", true))?;
  //     // }
  // }
  // write!(writer, "{:>8.2}", vals.stmts * 100.0)?;
  vecWriteAll(writer, strIntoPrettyBuf("<r><d> | <r>", enableColors).bytes());
  if (enableColors) {
    if (vals.lines < failing.lines) vecWriteAll(writer, strIntoPrettyBuf("<b><red>", true).bytes());
    else vecWriteAll(writer, strIntoPrettyBuf("<b><green>", true).bytes());
  }
  const how2 = Formatter.with(939524128, 7, 2);
  WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
    writer,
    how2.number(shownFloat64(vals.lines * 100, how2.precision)),
    OfBridgeVecU8AsWrite_2,
  );
}

/**
 * One table row: name, the two percentages from `fraction` (coloured
 * against `thresholds`), and the uncovered line ranges.
 */
export function textWriteFormat<ENABLE_COLORS extends Exact<boolean>>(
  report: Pinned<Report>,
  maxFilenameLength: usize,
  fraction: Fraction,
  thresholds: Fraction,
  basePath: Bytes,
  writer: Pinned<Buf>,
  enableColors: ENABLE_COLORS,
): void {
  let filename = cowDeref_U8s(report.sourceUrl);
  let relative: Pinned<GenericPath<Pinned<HeapBackend>>>;
  if (basePath.length !== 0) {
    relative = GenericPath.relative(basePath, filename);
    filename = relative.asSlice();
  }
  writeFormatWithValues(filename, maxFilenameLength, fraction, thresholds, fraction.failing, writer, true, enableColors);
  vecWriteAll(writer, strIntoPrettyBuf("<r><d> | <r>", enableColors).bytes());
  const executableLinesThatHaventBeenExecuted = pinned(report.linesWhichHaveExecuted.clone());
  executableLinesThatHaventBeenExecuted.toggleAll();
  // This sets statements in executed scopes
  executableLinesThatHaventBeenExecuted.setIntersection(report.executableLines);
  const iter = pinned(executableLinesThatHaventBeenExecuted.iterator());
  // `concat!(pretty_fmt!(..), "{}")` requires a literal; split into a
  // prefix `writeAll` + plain `write!` so the const-generic `ENABLE_COLORS` can
  // route through the runtime rewriter.
  const red = pinned(strIntoPrettyBuf("<red>", enableColors));
  const comma = pinned(strIntoPrettyBuf("<r><d>,<r>", enableColors));
  let isFirst: boolean = true;
  const emit = (writer: Write, start: usize, end: usize): void => {
    const old = isFirst;
    isFirst = false;
    if (!old) writer.writeAll(comma.bytes());
    writer.writeAll(red.bytes());
    if (start === end) {
      writer.writeFmt(`${start + 1}`);
      return;
    }
    writer.writeFmt(`${start + 1}-${end + 1}`);
  };
  let range: [usize, usize] | null = null as [usize, usize] | null;
  for (let line: usize | null = iter.next(); line !== null; line = iter.next()) {
    const x = range;
    if (x !== null) {
      const [start, end] = x;
      if (line === end + 1) {
        range = [start, line];
        continue;
      }
    }
    if (x !== null) {
      const [start, end] = x;
      emit(new VecU8AsWrite(writer), start, end);
      range = [line, line];
    } else {
      range = [line, line];
    }
  }
  if (range !== null) {
    const [start, end] = range;
    emit(new VecU8AsWrite(writer), start, end);
  }
}

export function lcovWriteFormat(report: Pinned<Report>, basePath: Bytes, writer: Pinned<Buf>): void {
  let filename = cowDeref_U8s(report.sourceUrl);
  let relative: Pinned<GenericPath<Pinned<HeapBackend>>>;
  if (basePath.length !== 0) {
    relative = GenericPath.relative(basePath, filename);
    filename = relative.asSlice();
  }
  // TN: test name
  // Empty value appears fine. For example, `TN:`.
  vecWriteAll(writer, letters("TN:\n"));
  // SF: Source File path
  // For example, `SF:path/to/source.ts`
  // Sanitize newlines so a crafted source path cannot inject extra LCOV records.
  vecWriteAll(writer, letters("SF:"));
  for (const byte of filename) {
    if (byte === 10 || byte === 13) vecWriteAll(writer, letters("?"));
    else vecWriteAll(writer, oneByte(byte));
  }
  vecWriteAll(writer, letters("\n"));
  // ** Per-function coverage not supported yet, since JSC does not support function names yet. **
  // FN: line number,function name
  // FNF: functions found
  WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(writer, `FNF:${report.functions.length}\n`, OfBridgeVecU8AsWrite_2);
  // FNH: functions hit
  WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
    writer,
    `FNH:${report.functionsWhichHaveExecuted.count()}\n`,
    OfBridgeVecU8AsWrite_2,
  );
  // ** Track all executable lines **
  // Executable lines that were not hit should be marked as 0
  // `DynamicBitSet.iterator` borrows `&self`, so no clone is needed.
  const iter = pinned(report.executableLines.iterator());
  // ** Branch coverage not supported yet, since JSC does not support those yet. ** //
  // BRDA: line, block, (expressions,count)+
  // BRF: branches found
  // BRH: branches hit
  const lineHits = vecSlice<Vec<Index>, u32>(report.lineHits);
  for (let line: usize | null = iter.next(); line !== null; line = iter.next()) {
    // DA: line number, hit count
    WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(writer, `DA:${line + 1},${lineHits[line]}\n`, OfBridgeVecU8AsWrite_2);
  }
  // LF: lines found
  WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(writer, `LF:${report.executableLines.count()}\n`, OfBridgeVecU8AsWrite_2);
  // LH: lines hit
  WriteWriteFmt<Pinned<Buf>, typeof OfBridgeVecU8AsWrite_2>(
    writer,
    `LH:${report.linesWhichHaveExecuted.count()}\n`,
    OfBridgeVecU8AsWrite_2,
  );
  vecWriteAll(writer, letters("end_of_record\n"));
}

/** What JSC recorded for one file, under each of its SourceIDs. */
export class CodeCoverageGenerator {
  constructor(
    readonly blocks: Inline<Pinned<Vec<BasicBlockRange>>>,
    readonly functionBlocks: Inline<Pinned<Vec<BasicBlockRange>>>,
    /** SourceIDs that had anything compiled. */
    public loads: usize,
  ) {}

  static default(): CodeCoverageGenerator {
    "use inline";
    return new CodeCoverageGenerator(new Vec<BasicBlockRange>(), new Vec<BasicBlockRange>(), 0);
  }
}

/** One range per `[start, end)`, executed if it executed under any SourceID. */
function fold(ranges: Pinned<Vec<BasicBlockRange>>): void {
  sortPart(ranges.room, 0, ranges.length, (x, y) => orderOf(x.startOffset, y.startOffset) || orderOf(x.endOffset, y.endOffset));
  ranges.dedupAt((i, k) => {
    if (!(ranges.room[i].startOffset === ranges.room[k].startOffset && ranges.room[i].endOffset === ranges.room[k].endOffset)) return false;
    ranges.room[k] = ranges.room[k].withHasExecuted(either(ranges.room[k].hasExecuted, ranges.room[i].hasExecuted));
    ranges.room[k] = ranges.room[k].withExecutionCount(saturatingAddUsize(ranges.room[k].executionCount, ranges.room[i].executionCount));
    return true;
  });
}

export class BasicBlockRange implements Value {
  constructor(
    readonly startOffset: i32,
    readonly endOffset: i32,
    readonly hasExecuted: boolean,
    readonly executionCount: usize,
  ) {}

  withHasExecuted(value: boolean): BasicBlockRange {
    "use inline";
    return new BasicBlockRange(this.startOffset, this.endOffset, /* hasExecuted */ value, this.executionCount);
  }

  withExecutionCount(value: usize): BasicBlockRange {
    "use inline";
    return new BasicBlockRange(this.startOffset, this.endOffset, this.hasExecuted, /* executionCount */ value);
  }
}

export class ByteRangeMapping implements Value {
  constructor(
    /**
     * A bit for each code unit of the text JSC compiled, which is what JSC's offsets and the
     * source map's generated columns count. Set if the unit can make its line executable:
     * not white space, `{` or `}`, or marked as a brace of an object literal. The text itself is
     * only borrowed while this is made.
     */
    readonly executableUnits: Inline<Pinned<DynamicBitSet>>,
    /** Code unit offset of the first unit of each line of the text. */
    readonly lineStarts: Inline<Pinned<Vec<u32>>>,
    /** JSC records coverage per `SourceProvider`, and each load of the file makes one. */
    readonly sourceIds: Inline<Pinned<Vec<i32>>>,
    /** Of the text. */
    readonly sourceHash: u64,
    readonly sourceUrl: Utf8Bytes,
    /** `bun test --aot --coverage`: JSC has compiled no text of the file, or not every time it was loaded. */
    public compiled: CompiledCounts | null,
  ) {}

  /** Panics if `f` re-enters and mutates the map. */
  static withMap(
    f: (a: Pinned<HashMap<u64, Pinned<ByteRangeMapping>, IdentityContext<u64>, typeof OfIdentityContextU64>>) => boolean,
  ): boolean {
    "use inline";
    const localkey = MAP();
    return f(localkey.value);
  }

  /** Panics if `f` re-enters and mutates the map. */
  static withMap_2(
    f: (a: Pinned<HashMap<u64, Pinned<ByteRangeMapping>, IdentityContext<u64>, typeof OfIdentityContextU64>>) => void,
  ): void {
    "use inline";
    const localkey = MAP();
    f(localkey.value);
  }

  generateReportFromBlocks(
    this: Pinned<ByteRangeMapping>,
    blocks: Lasting<BasicBlockRange[]>,
    functionBlocks: Lasting<BasicBlockRange[]>,
    ignoreSourcemap: boolean,
  ): Pinned<Report> {
    const sourceUrl = utf8BytesSlice(this.sourceUrl);
    const savedSourceMap = (): Pinned<ParsedSourceMap> | null => virtualMachineGet().sourceMappings.get(sourceUrl);
    const sourceMap = ignoreSourcemap ? null : savedSourceMap();
    const blocks2 = pinned(new Vec<CountedRange>());
    for (const block of blocks) {
      const fromJsc = CountedRange.fromJsc(block);
      if (fromJsc === null) continue;
      blocks2.push(fromJsc);
    }
    sortPart(blocks2.room, 0, blocks2.length, (x, y) => x.range.cmp(y.range));
    const sourceLen = this.executableUnits.bitLength;
    const functions = pinned(roomy<CountedRange>(functionBlocks.length));
    for (const function_ of functionBlocks) {
      const function2 = CountedRange.fromJsc(function_);
      if (function2 === null) continue;
      let function3 = function2;
      // JSC does not count calls. The function's first block runs once per call.
      if (function3.count > 0) {
        const first = partitionPoint(blocks2.room, 0, blocks2.length, b => b.range.start < function3.range.start);
        if (first < blocks2.length) {
          const entry = blocks2.room[first];
          if (entry.range.start < function3.range.end) function3 = function3.withCount(entry.count);
        }
      }
      functions.push(function3);
    }
    sortPart(functions.room, 0, functions.length, (x, y) => x.range.cmp(y.range));
    const counts = ExecutionCounts.new(blocks2.all(), functions.all());
    const lines = pinned(new Vec<u32 | null>());
    // Compiled code knows where it stands in the file as written, so each mapping is asked after by where it comes from.
    const compiled2 = this.compiled;
    const compiledCounts = compiled2 !== null ? ExecutionCounts.new(compiled2.blocks.all(), compiled2.functions.all()) : null;
    const sourceMapOfCompiled = this.compiled !== null ? (sourceMap ?? savedSourceMap()) : null;
    if (compiledCounts !== null && sourceMapOfCompiled === null) {
      // A `// @bun` file runs as it is written.
      const all = this.lineStarts.all();
      for (let line = 0; line < all.length; line++) {
        const start = all[line];
        const at = line + 1;
        const end = at < this.lineStarts.length ? this.lineStarts.room[at] : null;
        const end2 = end ?? sourceLen;
        for (let offset = start; offset < end2; offset++) this.countLine(compiledCounts, offset, line, lines);
      }
    }
    const compiled = this.compiled;
    if (compiled !== null && compiledCounts !== null && sourceMapOfCompiled !== null) {
      let previousOriginal: [i32, i32] | null = null as [i32, i32] | null;
      const countLine = (place: u32, line: [usize, u32] | null): void => {
        if (line !== null) {
          const [line2, fromText] = line;
          const count = compiledCounts.at(place);
          if (count !== null) {
            // The file may have run from its text as well, and loads add up.
            lineCountsAdd(lines, line2, saturatingAddU32(count, fromText));
            return;
          }
        }
      };
      const places = pinned(new PlacesOfMappings(compiled.readsOfConstants.all(), 0, new Vec<[u32, [usize, u32] | null]>()));
      sourceMapOfCompiled.forEachMapping(mapping => {
        // As below.
        const { lines: original, columns: original2 } = mapping.original;
        const old = previousOriginal;
        previousOriginal = [original, original2];
        if (old !== null && old[0] === original && old[1] === original2) return;
        const compiledOriginal = compiled.offsetOf(mapping.original);
        if (compiledOriginal === null) return;
        const shown = ignoreSourcemap ? mapping.generated : mapping.original;
        const offsetOf = this.offsetOf(mapping.generated);
        const x: [usize, u32] | null =
          shown.lines >= 0 && offsetOf !== null && this.executableUnits.isSet(offsetOf) ? [shown.lines, counts.at(offsetOf) ?? 0] : null;
        places.add(compiledOriginal, x, countLine);
      });
      places.placeWaiting(0, countLine);
    }
    if (sourceMap !== null) {
      let previousOriginal: [i32, i32] | null = null as [i32, i32] | null;
      sourceMap.forEachMapping(mapping => {
        // The printer repeats a mapping at column 0 of a line that starts without one.
        const { lines: original, columns: original2 } = mapping.original;
        const old = previousOriginal;
        previousOriginal = [original, original2];
        if (old !== null && old[0] === original && old[1] === original2) return;
        const offset = this.offsetOf(mapping.generated);
        if (!(mapping.original.lines >= 0 && offset !== null)) return;
        const line = mapping.original.lines;
        this.countLine(counts, offset, line, lines);
      });
    } else {
      const all = this.lineStarts.all();
      for (let line = 0; line < all.length; line++) {
        const start = all[line];
        const at = line + 1;
        const end = at < this.lineStarts.length ? this.lineStarts.room[at] : sourceLen;
        for (let offset = start; offset < end; offset++) this.countLine(counts, offset, line, lines);
      }
    }
    // A function the source does not have, such as the CommonJS wrapper, is a range of JSC's
    // like any function.
    if (sourceMap !== null) {
      functions.retain(function_ => {
        const [line, column]: [Ordinal, Ordinal] = this.lineAndColumnOf(function_.range.start);
        return sourceMap.findMapping(line, column) !== null;
      });
    }
    const compiled3 = this.compiled;
    if (compiled3 !== null) {
      // A function that JSC has found in the text is one of the file's: the one whose head the start of JSC's range comes from, or the
      // next one, where the transpiler maps no token of the head.
      const ofFile = pinned(vecOf(compiled3.allFunctions.all().map(x => pinned(x.copy()))));
      if (sourceMapOfCompiled !== null) {
        functions.retain(function_ => {
          const [line, column]: [Ordinal, Ordinal] = this.lineAndColumnOf(function_.range.start);
          const mapping = sourceMapOfCompiled.findMapping(line, column);
          const at = mapping !== null ? compiled3.offsetOf(mapping.original) : null;
          if (at === null) return true;
          const after = partitionPoint(ofFile.room, 0, ofFile.length, it => it.range.range.start <= at);
          let index: usize;
          done3: {
            if (after >= 1) {
              const before = after - 1;
              if (at <= ofFile.room[before].endOfHead) {
                index = before;
                break done3;
              }
            }
            index = after;
          }
          if (index >= ofFile.length) return true;
          const same = ofFile.room[index];
          same.range = same.range.withCount(saturatingAddU32(same.range.count, function_.count));
          same.isKnown = true;
          return false;
        });
      }
      for (const item of ofFile.all()) {
        if (!item.isKnown) continue;
        functions.push(item.range);
      }
      blocks2.add(compiled3.blocks.all());
    }
    const [executableLines, linesWhichHaveExecuted]: [Pinned<DynamicBitSet>, Pinned<DynamicBitSet>] = lineCountsBitsets(lines);
    const [functions2, functionsWhichHaveExecuted]: [Pinned<Vec<ByteRange>>, Pinned<DynamicBitSet>] = splitExecuted(functions.all());
    const [stmts, stmtsWhichHaveExecuted]: [Pinned<Vec<ByteRange>>, Pinned<DynamicBitSet>] = splitExecuted(blocks2.all());
    const sourceUrl2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: sourceUrl };
    const lineHits = pinned(lineCountsHits(lines));
    return new Report(
      sourceUrl2,
      executableLines.moved(),
      linesWhichHaveExecuted.moved(),
      lineHits.moved(),
      functions2.moved(),
      functionsWhichHaveExecuted.moved(),
      stmts.moved(),
      stmtsWhichHaveExecuted.moved(),
    );
  }

  /**
   * `line` ran as often as the code at `offset`, if it is code. A block's brace is not: the `{`
   * of a loop body shares a line with a header that runs once, and after a `return` JSC has
   * the `}` in a block of its own that never runs.
   */
  countLine(this: Pinned<ByteRangeMapping>, counts: ExecutionCounts, offset: u32, line: usize, lines: Pinned<Vec<u32 | null>>): void {
    if (this.executableUnits.isSet(offset)) {
      const count = counts.at(offset);
      if (count !== null) lineCountsAdd(lines, line, count);
    }
  }

  offsetOf(this: Pinned<ByteRangeMapping>, position: LineColumnOffset): u32 | null {
    if (position.lines < 0) return null;
    const line = position.lines;
    if (position.columns < 0) return null;
    const column = position.columns;
    if (line >= this.lineStarts.length) return null;
    const offset = checkedAddU32(this.lineStarts.room[line], column);
    if (offset === null) return null;
    return offset < this.executableUnits.bitLength ? offset : null;
  }

  lineAndColumnOf(this: Pinned<ByteRangeMapping>, offset: u32): [Ordinal, Ordinal] {
    const line = partitionPoint(this.lineStarts.room, 0, this.lineStarts.length, given => given <= offset) - 1;
    const int_ = (offset - this.lineStarts.room[line]) >>> 0;
    return [ordinalFromZeroBased(line), ordinalFromZeroBased(int_)];
  }

  static compute(source: CoreString, sourceHash: u64, sourceId: i32, sourceUrl: Utf8Bytes): Pinned<ByteRangeMapping> {
    let lineStarts: Pinned<Vec<u32>>;
    let executableUnits: Pinned<DynamicBitSet>;
    if (source.isUtf16()) {
      const all = source.utf16();
      const starts = pinned(vecOf<u32>([0]));
      const executable = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(all.length));
      const vec = pinned(new Vec<[usize, u16]>());
      vec.reserve(all.length);
      for (let item = 0; item < all.length; item++) vec.push([item, all[item]]);
      let units = vec.all();
      for (;;) {
        const left = units;
        if (left.length > 0) units = subarray(left, 1);
        if (left.length === 0) break;
        const i = left[0][0];
        const unit = left[0][1];
        matched: {
          switch (unit) {
            case 13:
              if (units.length > 0 && units[0][1] === 10) break matched;
              break;
            case 10:
            case 8232:
            case 8233:
              break;
            default:
              break matched;
          }
          starts.push(i + 1);
        }
        switch (unit) {
          case 9:
          case 10:
          case 13:
          case 32:
          case 123:
          case 125:
            break;
          default:
            executable.set(i);
        }
      }
      lineStarts = starts;
      executableUnits = executable;
    } else {
      const all = source.latin1();
      const starts = pinned(vecOf<u32>([0]));
      const executable = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(all.length));
      const vec = pinned(new Vec<[usize, u16]>());
      vec.reserve(all.length);
      for (let item = 0; item < all.length; item++) vec.push([item, all[item]]);
      let units = vec.all();
      for (;;) {
        const left = units;
        if (left.length > 0) units = subarray(left, 1);
        if (left.length === 0) break;
        const i = left[0][0];
        const unit = left[0][1];
        matched: {
          switch (unit) {
            case 13:
              if (units.length > 0 && units[0][1] === 10) break matched;
              break;
            case 10:
            case 8232:
            case 8233:
              break;
            default:
              break matched;
          }
          starts.push(i + 1);
        }
        switch (unit) {
          case 9:
          case 10:
          case 13:
          case 32:
          case 123:
          case 125:
            break;
          default:
            executable.set(i);
        }
      }
      lineStarts = starts;
      executableUnits = executable;
    }
    return new ByteRangeMapping(executableUnits.moved(), lineStarts.moved(), vecOf([sourceId]), sourceHash, sourceUrl, /* compiled */ null);
  }

  /**
   * For a file that ran as compiled code. `transpiled` is what JSC would have compiled of `text`, and its source map is saved.
   * `ranges` and `counts`: `CompiledCounts.parse`.
   */
  static addCompiledFile(
    path: Bytes,
    text: Bytes,
    transpiled: CoreString,
    alreadyBundled: boolean,
    ranges: Bytes,
    counts: Lasting<u64[]>,
  ): void {
    const compiled = CompiledCounts.parse(ranges, counts, text);
    if (compiled === null) return;
    const localkey = MAP();
    const map = localkey.value;
    const path2 = stringViewFromBytes(path);
    findOrInsert(map, path2, transpiled, null, alreadyBundled).compiled = compiled as CompiledCounts | null;
  }

  /** `scan` sets no brace. Those of an object literal are code, and the printer marks them. */
  setObjectBracesExecutable(this: Pinned<ByteRangeMapping>, text: Bytes, alreadyBundled: boolean): void {
    if (alreadyBundled) {
      // JSC compiles a `// @bun` file as written, so the original positions are in `text`.
      const blob = printForCoverage(utf8BytesSlice(this.sourceUrl), text);
      if (blob !== null) {
        const map = InternalSourceMap.new(blob.list.bytes());
        if (map !== null) {
          map.forEachObjectBrace(brace => {
            this.setExecutable(brace.original);
          });
          return;
        }
      }
      return;
    }
    const sourceMap = virtualMachineGet().sourceMappings.get(utf8BytesSlice(this.sourceUrl));
    if (sourceMap !== null) {
      sourceMap.forEachObjectBrace(brace => {
        this.setExecutable(brace.generated);
      });
    }
  }

  setExecutable(this: Pinned<ByteRangeMapping>, position: LineColumnOffset): void {
    const offset = this.offsetOf(position);
    if (offset !== null) this.executableUnits.set(offset);
  }
}

/**
 * How often the parts of a file ran as compiled code. The offsets count code units of the file as it is written, which is what the
 * source map's original columns count.
 */
class CompiledCounts implements Value {
  constructor(
    readonly blocks: Pinned<Vec<CountedRange>>,
    /** Those that JSC would know of: a function is found when what is around it runs. */
    readonly functions: Pinned<Vec<CountedRange>>,
    /** Every function of the file, by where it starts. */
    readonly allFunctions: Pinned<Vec<Pinned<CompiledFunction>>>,
    /** `(start of the value of a constant, start of a read of the constant)`, in that order. */
    readonly readsOfConstants: Pinned<Vec<[u32, u32]>>,
    /** Offset of the first unit of each line. */
    readonly lineStarts: Pinned<Vec<u32>>,
  ) {}

  /**
   * `ranges` has a line for each counter, in bytes of `text`: `b <start> <end>`; `f <start> <end> <counter of the code that makes the function> <end of head>`;
   * `s <start> <end> <counter>` for text that another counter counts as well; `e <start> <end> <counter of the code around it> <end of head>` for a function
   * that the transpiler makes and calls where it stands; `o <start> <end> <offset>` for text that the transpiler prints a second time where the text at the offset runs: it ran as often as the place that ran most;
   * `r <start> <end> <offset>` for the value of a constant that is read at the offset: see `PlacesOfMappings`.
   */
  static parse(ranges: Bytes, counts: Lasting<u64[]>, text: Bytes): CompiledCounts | null {
    // By byte offset: how many code units are in front of it.
    let x: Pinned<Vec<u32>> | null;
    if (!isAscii(text)) {
      const before = pinned(roomy<u32>(text.length + 1));
      let units: u32 = 0;
      for (const byte of text) {
        before.push(units);
        let x: u32;
        matched: {
          if (byte >= 128 && byte <= 191) {
            x = 0;
            break matched;
          }
          switch (byte) {
            case 240:
            case 241:
            case 242:
            case 243:
            case 244:
            case 245:
            case 246:
            case 247:
            case 248:
            case 249:
            case 250:
            case 251:
            case 252:
            case 253:
            case 254:
            case 255:
              x = 2;
              break matched;
          }
          x = 1;
        }
        units = (units + x) >>> 0;
      }
      before.push(units);
      x = before;
    } else {
      x = null;
    }
    const unitsBefore = x;
    const inUnits = (offset: u32): u32 => {
      if (unitsBefore !== null) {
        const x =
          offset < unitsBefore.length ? unitsBefore.room[offset] : unitsBefore.length > 0 ? unitsBefore.room[unitsBefore.length - 1] : null;
        return x ?? 0;
      }
      return offset;
    };
    const countOf = (counter: usize): u32 => {
      const x = counter < counts.length ? counts[counter] : 0n;
      return x <= 0xffffffffn ? int(x) : 0xffffffff;
    };
    const blocks = pinned(new Vec<CountedRange>());
    const functions = pinned(new Vec<CountedRange>());
    const allFunctions = pinned(new Vec<Pinned<CompiledFunction>>());
    const calledWhereTheyStand = pinned(new Vec<[CountedRange, u32, boolean]>());
    const printedTwice = pinned(new Vec<[CountedRange, u32]>());
    const readsOfConstants = pinned(new Vec<[u32, u32]>());
    const iterator = split(ranges, letters("\n"));
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      if (line.length === 0) break;
      const words = split(line, letters(" "));
      const kind = words.next();
      if (kind === null) return null;
      const number = (): u32 | null => {
        try {
          const bytes = words.next();
          if (bytes === null) return null;
          return parseInt<u32>(bytes, 10, u32TryFromTryFrom, u32TryFromWide);
        } catch (e) {
          if (!(e instanceof ThrownParseIntError)) throw e;
          return null;
        }
      };
      const number2 = number();
      if (number2 === null) return null;
      const start = inUnits(number2);
      const number3 = number();
      if (number3 === null) return null;
      let range: CountedRange = new CountedRange(new ByteRange(start, inUnits(number3)), countOf(i));
      if (kind.length === 1 && kind[0] === ch("b")) {
        blocks.push(range);
      } else if (kind.length === 1 && kind[0] === ch("s")) {
        const number2 = number();
        if (number2 === null) return null;
        const next = countOf(number2);
        range = range.withCount(next);
        blocks.push(range);
      } else if (kind.length === 1 && kind[0] === ch("o")) {
        const x = range;
        const number2 = number();
        if (number2 === null) return null;
        printedTwice.push([x, inUnits(number2)]);
      } else if (kind.length === 1 && kind[0] === ch("r")) {
        const start = range.range.start;
        const number2 = number();
        if (number2 === null) return null;
        readsOfConstants.push([start, inUnits(number2)]);
      } else if (kind.length === 1 && kind[0] === ch("e")) {
        const number2 = number();
        if (number2 === null) return null;
        const isKnown = countOf(number2) > 0;
        const x = range;
        const number3 = number();
        if (number3 === null) return null;
        calledWhereTheyStand.push([x, inUnits(number3), isKnown]);
      } else if (kind.length === 1 && kind[0] === ch("f")) {
        const number2 = number();
        if (number2 === null) return null;
        const isKnown = countOf(number2) > 0;
        if (isKnown) functions.push(range);
        else blocks.push(range);
        const x = range;
        const number3 = number();
        if (number3 === null) return null;
        allFunctions.push(new CompiledFunction(x, inUnits(number3), isKnown));
      } else {
        return null;
      }
    }
    const lineStarts = pinned(vecOf<u32>([0]));
    const all = pinned(new Vec<[usize, u8]>());
    all.reserve(text.length);
    for (let item = 0; item < text.length; item++) all.push([item, text[item]]);
    let bytes = all.all();
    for (;;) {
      const left = bytes;
      if (left.length > 0) bytes = subarray(left, 1);
      if (left.length === 0) break;
      const i = left[0][0];
      const byte = left[0][1];
      let endsLine: boolean;
      switch (byte) {
        case 13:
          endsLine = bytes.length === 0 || bytes[0][1] !== 10;
          break;
        case 10:
          endsLine = true;
          break;
        case 168:
        case 169:
          // U+2028 and U+2029
          endsLine = i >= 2 && text[i - 2] === 226 && text[i - 1] === 128;
          break;
        default:
          endsLine = false;
      }
      if (endsLine) {
        const x = i + 1;
        if (x > 0xffffffff) return null;
        lineStarts.push(inUnits(x));
      }
    }
    if (calledWhereTheyStand.length !== 0 || printedTwice.length !== 0) {
      const counts = ExecutionCounts.new(blocks.all(), functions.all());
      for (const item of calledWhereTheyStand.all()) {
        let range = item[0];
        const [, endOfHead, isKnown] = item;
        const next = counts.at(range.range.start) ?? 0;
        range = range.withCount(next);
        if (isKnown) functions.push(range);
        allFunctions.push(new CompiledFunction(range, endOfHead, isKnown));
      }
      for (const item of printedTwice.all()) {
        let range = item[0];
        const elsewhere = item[1];
        const x = counts.at(range.range.start);
        const y = counts.at(elsewhere);
        const x2 = orderOfOptions(y, x, (x, y) => orderOf(x, y)) < 0 ? x : y;
        range = range.withCount(x2 ?? 0);
        blocks.push(range);
      }
    }
    sortPart(blocks.room, 0, blocks.length, (x, y) => x.range.cmp(y.range) || orderOf(y.count, x.count));
    sortPart(functions.room, 0, functions.length, (x, y) => x.range.cmp(y.range));
    sortPart(allFunctions.room, 0, allFunctions.length, (x, y) => x.range.range.cmp(y.range.range));
    sortPart(readsOfConstants.room, 0, readsOfConstants.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    return new CompiledCounts(blocks, functions, allFunctions, readsOfConstants, lineStarts);
  }

  offsetOf(position: LineColumnOffset): u32 | null {
    if (position.lines < 0) return null;
    const line = position.lines;
    if (position.columns < 0) return null;
    const column = position.columns;
    if (line >= this.lineStarts.length) return null;
    return checkedAddU32(this.lineStarts.room[line], column);
  }
}

class CompiledFunction implements Value {
  constructor(
    public range: CountedRange,
    /** No other function starts between the start of this one and there. */
    public endOfHead: u32,
    public isKnown: boolean,
  ) {}

  copy(): CompiledFunction {
    return new CompiledFunction(this.range, this.endOfHead, this.isKnown);
  }
}

/**
 * Where in the file as written the code runs that each mapping stands for, asked in the order of the mappings.
 *
 * The transpiler prints the value of a constant in the place of a read, with the position of the value, unless it computes with it.
 * So a mapping that comes from the value of a constant and goes back in the file stands for a read. What is printed comes in the
 * order of the file, so the read lies between the places of the mappings around it. It is the last one there: what has been
 * computed bears a position at or in front of what it was computed from. Where none lies there it is the last one in front:
 * a constant on the left of `===` is printed on the right, and the value of `{ name }` behind its key.
 */
class PlacesOfMappings implements Value {
  constructor(
    readonly readsOfConstants: Lasting<[u32, u32][]>,
    /** Of the last mapping that stands for the text it comes from. */
    public previous: u32,
    /** `(start of the value of a constant, what was handed in with the mapping)`: the mappings since then. */
    readonly waiting: Inline<Pinned<Vec<[u32, [usize, u32] | null]>>>,
  ) {}

  readsOf(this: Pinned<PlacesOfMappings>, constant: u32): Lasting<[u32, u32][]> {
    const reads = this.readsOfConstants;
    const start = partitionPoint(reads, 0, reads.length, read => read[0] < constant);
    return subarray(
      reads,
      start,
      partitionPoint(reads, 0, reads.length, read => read[0] <= constant),
    );
  }

  /** `found` gets the place of each mapping once, with what was handed in with it. */
  add(this: Pinned<PlacesOfMappings>, original: u32, with_: [usize, u32] | null, found: (a: u32, b: [usize, u32] | null) => void): void {
    "use inline";
    if (original <= this.previous && this.readsOf(original).length !== 0) {
      this.waiting.push([original, with_]);
      return;
    }
    this.placeWaiting(original, found);
    this.previous = original;
    found(original, with_);
  }

  /** `next`: the place of the mapping behind those that wait. */
  placeWaiting(this: Pinned<PlacesOfMappings>, next: u32, found: (a: u32, b: [usize, u32] | null) => void): void {
    const previous = this.previous;
    let end: u32 = next > previous ? next : 0xffffffff;
    while (this.waiting.length > 0) {
      const [constant, with_] = this.waiting.pop();
      const reads = this.readsOf(constant);
      const behind = partitionPoint(reads, 0, reads.length, read => read[1] <= previous);
      const between = partitionPoint(reads, 0, reads.length, read => read[1] < end);
      const place = reads[Math.max(Math.max(between, behind) - 1, 0)][1];
      if (place > previous) end = place;
      found(place, with_);
    }
  }
}

/** The `InternalSourceMap` from parsing and printing `text`, if both succeed. */
function printForCoverage(path: Bytes, text: Bytes): Pinned<MutableString> | null {
  "use noinline";
  const source = pinned(Source.initPathString(path, text));
  const options = pinned(ParseParseEntryOptions.init(Pragma.default(), Loader.Js));
  options.features.deadCodeElimination = false;
  options.features.noMacros = true;
  options.features.topLevelAwait = true;
  const define = pinned(Define.default());
  const log = Log.init();
  const parser: Parser | null = orNull(() => Parser.init(options, log, source, define), ThrownJsParserErrorError);
  if (parser === null) return null;
  const orNull2: Result | null = orNull(() => parser.getParse(), ThrownJsParserErrorError);
  if (orNull2 === null) return null;
  if (orNull2.kind !== ResultKind.Ast) return null;
  const ast = orNull2.value;
  const symbols = pinned(AstSymbolMap.initWithOneList(vecOf(ast.symbols.taken().all())));
  const chunk: Gc<Ref<Pinned<Chunk> | null>> = new Ref<Pinned<Chunk> | null>(null);
  // ASCII_ONLY = true: the chunk is an `InternalSourceMap`, not VLQ text.
  let e: ThrownJsPrinterErrorError;
  const room = pinned(Writer.init(BufferWriter.init()));
  const roomPrintAst = printAst(
    room,
    ast,
    symbols,
    source,
    pinned(
      new JsPrinterOptions(
        /* bundling */ false,
        /* toCommonjsRef */ REF_NONE,
        /* toEsmRef */ REF_NONE,
        /* modulePreloadRef */ REF_NONE,
        /* requireRef */ null,
        /* importMetaRef */ REF_NONE,
        /* hmrRef */ REF_NONE,
        Indentation.default(),
        /* sourceMapHandler */ new CellOptionChunkAsOnSourceMapChunk(chunk),
        /* internalSourceMap */ false,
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
        /* minifySyntax */ false,
        /* printDceAnnotations */ true,
        /* codeCoverage */ true,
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
    ),
    true,
    true,
  );
  let result2: usize | null;
  if (roomPrintAst instanceof ThrownJsPrinterErrorError) {
    e = roomPrintAst;
    result2 = null;
  } else {
    result2 = roomPrintAst;
  }
  if (result2 === null) return null;
  const chunk2 = chunk.value;
  if (chunk2 === null) return null;
  return chunk2.buffer.moved();
}

class CountedRange implements Value {
  constructor(
    readonly range: ByteRange,
    readonly count: u32,
  ) {}

  withCount(value: u32): CountedRange {
    "use inline";
    return new CountedRange(this.range, value);
  }

  /** JSC's ranges include their end. The program of an empty file ends at -1. */
  static fromJsc(range: BasicBlockRange): CountedRange | null {
    if (range.startOffset < 0) return null;
    const start = range.startOffset;
    if (range.endOffset < 0) return null;
    const end = checkedAddU32(range.endOffset, 1);
    if (end === null) return null;
    return new CountedRange(new ByteRange(start, end), range.executionCount <= 0xffffffff ? range.executionCount : 0xffffffff);
  }
}

function splitExecuted(ranges: Lasting<CountedRange[]>): [Pinned<Vec<ByteRange>>, Pinned<DynamicBitSet>] {
  const executed = pinned(DynamicBitSet.initEmpty(ranges.length));
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i];
    if (range.count > 0) executed.set(i);
  }
  return [mappedList<CountedRange, ByteRange>(ranges, item => item.range), executed];
}

/**
 * How often each code unit of a text ran: as often as the smallest of JSC's ranges that holds
 * it, which is how `ControlFlowProfiler::findBasicBlockAtTextOffset` reads them.
 */
class ExecutionCounts implements Value {
  constructor(
    /** `(offset, count)`: the count from `offset` up to the next step's. `null`: in no range. */
    readonly steps: Pinned<Vec<[u32, u32 | null]>>,
  ) {}

  /** A block and a function of one extent are the same code, and the block has the count. */
  static new(blocks: Lasting<CountedRange[]>, functions: Lasting<CountedRange[]>): ExecutionCounts {
    const ranges = pinned(new Vec<CountedRange>());
    ranges.add(blocks);
    ranges.add(functions);
    const end = ranges.length;
    const byStart = pinned(new Vec<usize>());
    byStart.reserve(end);
    for (let item = 0; item < end; item++) byStart.push(item);
    const byEnd = pinned(byStart.clone());
    sortPart(byStart.room, 0, byStart.length, (x, y) => {
      return orderOf(ranges.room[x].range.start, ranges.room[y].range.start);
    });
    sortPart(byEnd.room, 0, byEnd.length, (x, y) => {
      return orderOf(ranges.room[x].range.end, ranges.room[y].range.end);
    });
    const key = (i: usize): [u32, usize] => [(ranges.room[i].range.end - ranges.room[i].range.start) >>> 0, i];
    const open = pinned(new BTreeSet<[u32, usize]>(new Vec<Pinned<Vec<[u32, usize]>>>(), 0));
    const steps = pinned(new Vec<[u32, u32 | null]>());
    const all = byStart.all();
    const byEndAll = byEnd.all();
    let starting = all;
    let ending = byEndAll;
    for (;;) {
      const left = ending;
      if (left.length === 0) break;
      const nextEnd = left[0];
      let offset: u32 = ranges.room[nextEnd].range.end;
      if (starting.length > 0) {
        const nextStart = starting[0];
        offset = Math.min(offset, ranges.room[nextStart].range.start);
      }
      for (;;) {
        const left = ending;
        if (!(left.length > 0 && ranges.room[left[0]].range.end === offset)) break;
        ending = subarray(left, 1);
        const i: usize | null = left[0];
        if (i === null) break;
        open.remove(key(i), u32AndUsizeCmpOrd2);
      }
      for (;;) {
        const left = starting;
        if (!(left.length > 0 && ranges.room[left[0]].range.start === offset)) break;
        starting = subarray(left, 1);
        const i: usize | null = left[0];
        if (i === null) break;
        open.insert(key(i), u32AndUsizeCmpOrd2);
      }
      const x = open.first();
      const count: u32 | null = x !== null ? ranges.room[x[1]].count : null;
      if (steps.length === 0 || steps.room[steps.length - 1][1] !== count) steps.push([offset, count]);
    }
    return new ExecutionCounts(steps);
  }

  at(offset: u32): u32 | null {
    const after = partitionPoint(this.steps.room, 0, this.steps.length, ([start]) => {
      return start <= offset;
    });
    if (after < 1) return null;
    const at = after - 1;
    if (at >= this.steps.length) return null;
    return this.steps.room[at][1];
  }
}

function lineCountsAdd(self: Pinned<Vec<u32 | null>>, line: usize, count: u32): void {
  if (line >= self.length) self.resize(line + 1, null);
  const item = self.room[line];
  self.room[line] = orderOfOptions(count, item, (x, y) => orderOf(x, y)) < 0 ? item : count;
}

/** Executable lines, and those of them that ran. */
function lineCountsBitsets(self: Pinned<Vec<u32 | null>>): [Pinned<DynamicBitSet>, Pinned<DynamicBitSet>] {
  const executable = pinned(DynamicBitSet.initEmpty(self.length));
  const executed = pinned(DynamicBitSet.initEmpty(self.length));
  const all = self.all();
  for (let line = 0; line < all.length; line++) {
    const hits = all[line];
    if (hits !== null) executable.set(line);
    if (orderOfOptions(hits, 0, (x, y) => orderOf(x, y)) > 0) executed.set(line);
  }
  return [executable, executed];
}

function lineCountsHits(self: Pinned<Vec<u32 | null>>): Vec<u32> {
  "use inline";
  const all = self.all();
  const vec = pinned(new Vec<u32>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item ?? 0);
  return vec.moved();
}

export function ByteRangeMapping__generate(str_: CoreString, sourceContentsStr: CoreString, sourceId: i32, alreadyBundled: boolean): void {
  "use inline";
  const localkey = MAP();
  const map = localkey.value;
  findOrInsert(map, str_, sourceContentsStr, sourceId, alreadyBundled);
}

/** The entry of the file with that text, which JSC knows under `sourceId` too. */
function findOrInsert(
  map: Pinned<HashMap<u64, Pinned<ByteRangeMapping>, IdentityContext<u64>, typeof OfIdentityContextU64>>,
  str_: CoreString,
  sourceContentsStr: CoreString,
  sourceId: i32 | null,
  alreadyBundled: boolean,
): Pinned<ByteRangeMapping> {
  const sourceUrl = str_.clone().intoUtf8();
  const hash = wyhashHash(utf8BytesSlice(sourceUrl));
  const sourceContents = sourceContentsStr.toUtf8();
  const sourceHash = wyhashHash(utf8BytesSlice(sourceContents));
  // Another text replaces the entry: the line table and the saved source map describe one text.
  const existing = map.getMut(hash);
  if (existing !== null && existing.sourceHash === sourceHash) {
    if (sourceId !== null) existing.sourceIds.push(sourceId);
    return existing;
  }
  const newValue = ByteRangeMapping.compute(sourceContentsStr, sourceHash, 0, sourceUrl);
  newValue.sourceIds.length = 0;
  if (sourceId !== null) newValue.sourceIds.push(sourceId);
  // `node:inspector` turns the profiler on too. Nothing is marked for it.
  if (virtualMachineGet().transpiler.options.codeCoverage)
    newValue.setObjectBracesExecutable(utf8BytesSlice(sourceContents), alreadyBundled);
  map.insert(hash, newValue);
  return map.getMut(hash)!;
}

function find(
  map: Pinned<HashMap<u64, Pinned<ByteRangeMapping>, IdentityContext<u64>, typeof OfIdentityContextU64>>,
  path: CoreString,
): Pinned<ByteRangeMapping> | null {
  if (map.isEmpty()) return null;
  return map.getMut(wyhashHash(utf8BytesSlice(path.toUtf8())));
}

/** The table row of `sourceUrl`. `undefined`: nothing compiled yet. `null`: not instrumented. */
export function ByteRangeMapping__findExecutedLines(sourceUrl: CoreString, ignoreSourcemap: boolean): JSValue {
  const buf = pinned(new Buf());
  let written: true | ThrownErrorError | ThrownJSValue;
  try {
    const localkey = MAP();
    const map = localkey.value;
    const this_ = find(map, sourceUrl);
    if (this_ === null) throw new ThrownJSValue(JSVALUE_NULL);
    const report = Report.generate(this_, ignoreSourcemap);
    if (report === null) throw new ThrownJSValue(JSVALUE_UNDEFINED);
    const thresholds = Fraction.default();
    const result = failureOf(
      () => textWriteFormat(report, sourceUrl.utf8ByteLength(), report.fraction(thresholds), thresholds, NOTHING, buf, false),
      ThrownErrorError,
    );
    written = result;
  } catch (e) {
    if (!(e instanceof ThrownJSValue)) throw e;
    written = e;
  }
  if (!(!(written instanceof ThrownJSValue) && !(written instanceof ThrownErrorError))) {
    if (!(written instanceof ThrownJSValue) && written instanceof ThrownErrorError) return jsGlobalObjectThrowOutOfMemoryValue();
    if (!(written instanceof ThrownJSValue)) unreachable();
    const noRow = written.error;
    return noRow;
  }
  const result = caught(() => createUtf8ForJs(buf.bytes()), ThrownJsError);
  if (!!(result instanceof ThrownJsError)) return JSVALUE_ZERO;
  return result;
}

/**
 * A basic block or function as `[start, end)` code unit offsets into the text JSC compiled, so
 * it identifies the same block across processes that loaded the same file.
 */
class ByteRange implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
  ) {}

  equals(byteRange: ByteRange): boolean {
    return this.start === byteRange.start && this.end === byteRange.end;
  }

  cmp(other: ByteRange): int {
    "use inline";
    const cmp = orderOf(this.start, other.start);
    if (cmp === 0) return orderOf(this.end, other.end);
    return cmp;
  }
}
