"use on demand";
import { latin1, TextBuilder } from "dough";
import { quote } from "../../text-diff/patch.ts";
import { countFrom, diffTexts, eachHunk } from "../../text-diff/texts.ts";
import { numberElements } from "../../../rust/numbering.ts";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref, caught, holdsFor, unreachable } from "../../../rust/core.ts";
import { displayed, formatted, u32OfFloat, usizeOfFloat } from "../../../rust/formatting.ts";
import { anyFrom, at2, either } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, floatOf, letters, rawEquals, subarray } from "dough";
import { double } from "../../bun-core/fmt.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import { type CodeUnits, CodeUnitsKind, u16Units, u8Units } from "../../bun-core/index.ts";
import { CoreString } from "../../bun-core/string/index.ts";
import {
  ERROR_CODE_INVALID_ARG_VALUE,
  ERROR_CODE_OUT_OF_RANGE,
  ERROR_CODE_PATCH_DOES_NOT_APPLY,
} from "../../codegen/error-code.generated.ts";
import {
  type ApplyOptions,
  ArrayChange,
  Change,
  FilePatch as GeneratedBindgenBunRuntimeFilePatch,
  Hunk as GeneratedBindgenBunRuntimeHunk,
  type HunkToApply as GeneratedBindgenBunRuntimeHunkToApply,
  type HunksOptions,
  type LinesOptions,
  type Options,
  type PatchOptions,
  type PatchToApply,
  PatchToApplyKind,
  type TextOptions,
} from "../../codegen/generated-bindgen-bun-runtime.ts";
import { ThrownBindgenError } from "../../common/records.ts";
import {
  type ErrorState,
  jsHeapCreateArrayOf,
  jsHeapErrorWithCode,
  jsHeapMemoryAllocationFailed,
  jsHeapStringTooLong,
  jsHeapSyntaxError,
  via_bindgenErrorFromJsError_ThrownJsError,
} from "../../jsc/bindgen.ts";
import { JSArrayIterator } from "../../jsc/jsarray-iterator.ts";
import { jsGlobalObjectThrowOutOfMemory } from "../../jsc/jsglobal-object.ts";
import { jsMapCreate, jsMapFromJs, jsMapGet, jsMapSet } from "../../jsc/jsmap.ts";
import { jsValueAsNumber } from "../../jsc/jsvalue.ts";
import { type Cow, CowKind, cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { cloneUtf16, maxLength, made, string_TextOf } from "../../model/core/string.ts";
import { createArray2 } from "../../model/jsc/bindgen.ts";
import { JSValue } from "../../model/jsc/js-value.ts";
import { markedArgumentBufferAppend, markedArgumentBufferSize, newMarkedArgumentBuffer } from "../../model/jsc/marked-argument-buffer.ts";
import type { Hunk as TextDiffHunk } from "../../text-diff/index.ts";
import {
  ApplyErrorKind,
  type FilePatch as TextDiffPatchFilePatch,
  HunkToApply as PatchHunkToApply,
  NO_NEWLINE,
  PatchHunk,
  ThrownPatchApplyError,
  ThrownPatchParseError,
  apply as patchApply,
  apply_U8 as textDiffPatchApply_U8,
  canLackHunks,
  canLackHunks_U8,
  mismatchFmt,
  parse as patchParse,
  parseErrorFmt,
  parse_U8 as textDiffPatchParse_U8,
} from "../../text-diff/patch.ts";
import { Edit, Ignore, Split, diffIds, stripTrailingCr } from "../../text-diff/tokens.ts";

function u8Of(string_: CoreString): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Borrowed, value: string_.latin1() };
}

function u16Of(string_: CoreString): Cow<Lasting<u16[]>, Pinned<Vec<u16>>> {
  if (string_.isUtf16()) return { kind: CowKind.Borrowed, value: string_.utf16() };
  const all = string_.latin1();
  const vec = pinned(new Vec<u16>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item);
  return { kind: CowKind.Owned, value: vec };
}

/** They have just been made, and nobody else has them. */
function cloneUnits<U>(units: U, units2: (s: U) => CodeUnits): CoreString {
  const codeUnits: CodeUnits = units2(units);
  if (codeUnits.value.length === 0) return CoreString.EMPTY();
  return codeUnits.kind === CodeUnitsKind.U8 ? made(null, codeUnits.value, null) : made(null, NOTHING, codeUnits.value);
}

function limit(name: string, value: number): usize {
  if (value >= 0 && Math.trunc(+value) === value) return usizeOfFloat(value);
  throw new ThrownBindgenError(
    jsHeapErrorWithCode(
      ERROR_CODE_OUT_OF_RANGE,
      `The value of "options.${name}" is out of range. It must be an integer >= 0 or Infinity. Received ${displayed(double(value))}`,
    ),
  );
}

function unsupported(options: Lasting<[string, boolean][]>): ErrorState {
  "use cold";
  const name = (options.find(item => item[1]) ?? ["", false])[0];
  return jsHeapErrorWithCode(ERROR_CODE_INVALID_ARG_VALUE, `The property 'options.${name}' is not supported`);
}

const enum Kind {
  Kept,
  Removed,
  Added,
}

/** `range` is in the old input if the run is removed, and in the new one if not. */
class Run implements Value {
  constructor(
    readonly kind: Kind,
    readonly range: [usize, usize],
    readonly count: usize,
  ) {}
}

/** `keptAtEnd` counts the tokens from the end of the last edit to `newLength`. */
function diffObjectRuns(edits: Lasting<Edit[]>, newLength: usize, keptAtEnd: (a: usize) => usize): Vec<Run> {
  const runs = pinned(new Vec<Run>());
  const push = (kind: Kind, range: [usize, usize], count: usize): void => {
    if (count > 0) {
      runs.push(new Run(kind, range, count));
      return;
    }
  };
  let unit: usize = 0;
  let token: usize = 0;
  for (const edit of edits) {
    const { units, tokens } = edit;
    push(Kind.Kept, [unit, units.bLo], tokens.bLo - token);
    push(Kind.Removed, [units.aLo, units.aHi], tokens.deleted());
    push(Kind.Added, [units.bLo, units.bHi], tokens.inserted());
    unit = units.bHi;
    token = tokens.bHi;
  }
  push(Kind.Kept, [unit, newLength], keptAtEnd(unit));
  return runs.moved();
}

function withinMemory<R>(run: () => R): R {
  "use inline";
  try {
    return run();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new ThrownBindgenError(jsHeapMemoryAllocationFailed());
  }
}

/** It is good for nothing but its text. */
function onlyText(text: string): CoreString {
  return made(text, NOTHING, null);
}

/** The options of all functions that compare text. */
class Compare implements Value {
  constructor(
    readonly ignore: Ignore,
    readonly maxEdits: usize,
  ) {}

  diff(split: Split, a: string, b: string): Pinned<Vec<Edit>> | null {
    return withinMemory<Pinned<Vec<Edit>> | null>(() => diffTexts(split, a, b, this.ignore, this.maxEdits));
  }
}

/** The old one and the new one. */
class Texts implements Value {
  constructor(
    readonly given: [CoreString, CoreString],
    readonly withoutCr: Gc<Ref<[CoreString, CoreString]>> | null,
  ) {}

  static new(given: [CoreString, CoreString], stripTrailingCr: boolean): Texts {
    "use inline";
    let withoutCr2: Gc<Ref<[CoreString, CoreString]>> | null;
    if (stripTrailingCr) {
      const rest = withoutCr(given);
      if (rest === null) throw new ThrownBindgenError(jsHeapMemoryAllocationFailed());
      withoutCr2 = rest;
    } else {
      withoutCr2 = null;
    }
    return new Texts(given, withoutCr2);
  }

  get(): [CoreString, CoreString] {
    "use inline";
    const withoutCr = this.withoutCr;
    return withoutCr !== null ? [withoutCr.value[0], withoutCr.value[1]] : this.given;
  }
}

function withoutCr(texts: [CoreString, CoreString]): Gc<Ref<[CoreString, CoreString]>> | null {
  "use cold";
  const stripped = (text: CoreString): CoreString => onlyText(withinMemory<string>(() => string_TextOf(text).replaceAll("\r\n", "\n")));
  return boxed<[CoreString, CoreString]>([stripped(texts[0]), stripped(texts[1])]);
}

function textRuns(split: Split, old: CoreString, new_: CoreString, compare: Compare): Pinned<Vec<Run>> | null {
  "use noinline";
  const b = string_TextOf(new_);
  const edits: Pinned<Vec<Edit>> | null = compare.diff(split, string_TextOf(old), b);
  if (edits === null) return null;
  return diffObjectRuns(edits.all(), b.length, (from: usize): usize => countFrom(split, b, from));
}

function changes(split: Split, texts: Texts, compare: Compare): Lasting<Change[]> | null {
  "use inline";
  const [old, new_]: [CoreString, CoreString] = texts.get();
  const runs = textRuns(split, old, new_, compare);
  const change = (given: Run): Change => {
    const { kind, range, count } = given;
    return new Change(
      /* value */ onlyText(string_TextOf(at2(texts.get(), bitOf(kind !== Kind.Removed))).slice(range[0], range[1])),
      kind === Kind.Added,
      kind === Kind.Removed,
      count,
    );
  };
  if (runs === null) return null;
  return mappedList<Run, Change>(runs.all(), item => change(item)).all();
}

export function lines(old: CoreString, new_: CoreString, options: Pinned<LinesOptions>): Lasting<Change[]> | null {
  const ignore = new Ignore(options.ignoreCase, options.ignoreWhitespace);
  if (
    either(
      either(
        either(either(either(options.timeout, options.callback), options.comparator), options.oneChangePerToken),
        options.newlineIsToken,
      ),
      options.ignoreNewlineAtEof,
    )
  )
    throw new ThrownBindgenError(
      unsupported([
        ["timeout", options.timeout],
        ["callback", options.callback],
        ["comparator", options.comparator],
        ["oneChangePerToken", options.oneChangePerToken],
        ["newlineIsToken", options.newlineIsToken],
        ["ignoreNewlineAtEof", options.ignoreNewlineAtEof],
      ]),
    );
  const max = options.maxEditLength ?? floatOf(0x7ff0000000000000n);
  const compare = new Compare(ignore, limit("maxEditLength", max));
  const texts = Texts.new([old, new_], options.stripTrailingCr);
  return changes(Split.Lines, texts, compare);
}

export function diffObjectChars(old: CoreString, new_: CoreString, options: TextOptions): Lasting<Change[]> | null {
  const ignore = new Ignore(options.ignoreCase, false);
  if (
    either(either(either(either(options.timeout, options.callback), options.comparator), options.oneChangePerToken), options.intlSegmenter)
  )
    throw new ThrownBindgenError(
      unsupported([
        ["timeout", options.timeout],
        ["callback", options.callback],
        ["comparator", options.comparator],
        ["oneChangePerToken", options.oneChangePerToken],
        ["intlSegmenter", options.intlSegmenter],
      ]),
    );
  const max = options.maxEditLength ?? floatOf(0x7ff0000000000000n);
  const maxEdits = limit("maxEditLength", max);
  return changes(Split.Chars, Texts.new([old, new_], false), new Compare(ignore, maxEdits));
}

export function words(old: CoreString, new_: CoreString, options: TextOptions): Lasting<Change[]> | null {
  const ignore = new Ignore(options.ignoreCase, false);
  if (
    either(either(either(either(options.timeout, options.callback), options.comparator), options.oneChangePerToken), options.intlSegmenter)
  )
    throw new ThrownBindgenError(
      unsupported([
        ["timeout", options.timeout],
        ["callback", options.callback],
        ["comparator", options.comparator],
        ["oneChangePerToken", options.oneChangePerToken],
        ["intlSegmenter", options.intlSegmenter],
      ]),
    );
  const max = options.maxEditLength ?? floatOf(0x7ff0000000000000n);
  const maxEdits = limit("maxEditLength", max);
  return changes(Split.Words, Texts.new([old, new_], false), new Compare(ignore, maxEdits));
}

/** `MAX_STORAGE_VECTOR_LENGTH`. Asking for a longer array with every element in place ends the process. */
const MAX_COPY_LENGTH: u32 = 1 << 28;

/** Numbers values so that two have the same number if they are `===`. */
class ValueIds implements Value {
  constructor(
    readonly map: JSValue,
    public distinct: u32,
  ) {}

  /** The number of each element. The elements go into `copy`, which is empty, because a getter can change `array`. */
  read(this: Pinned<ValueIds>, array: JSValue, copy_: Pinned<Vec<JSValue>>): Vec<u32> {
    const map = jsMapFromJs(this.map);
    if (map === null) throw new ThrownJsError(jsGlobalObjectThrowOutOfMemory());
    const elements = JSArrayIterator.init(array);
    if (elements.len > MAX_COPY_LENGTH) throw new ThrownJsError(jsGlobalObjectThrowOutOfMemory());
    const ids = pinned(new Vec<u32>());
    copy_.reserve(elements.len);
    ids.reserve(elements.len);
    const distinct = numberElements(map, array.given(), this.distinct, (element, number) => {
      copy_.push(JSValue.taken(element));
      ids.push(number);
    });
    if (distinct >= 0) {
      this.distinct = distinct >>> 0;
      return ids.moved();
    }
    for (let element = elements.next(); element !== null; element = elements.next()) {
      markedArgumentBufferAppend(copy_, element);
      if (markedArgumentBufferSize(copy_) === ids.length) throw new ThrownJsError(jsGlobalObjectThrowOutOfMemory());
      // To a `Map`, NaN is the same as NaN.
      const isNan = element.isNumber() && holdsFor(jsValueAsNumber(element), number2 => !rawEquals(number2, number2));
      if (!isNan) {
        const known = jsMapGet(map, element);
        if (known.isNumber()) {
          ids.push(u32OfFloat(jsValueAsNumber(known)));
          continue;
        }
        jsMapSet(map, element, JSValue.jsNumber(this.distinct));
      }
      ids.push(this.distinct);
      this.distinct = (this.distinct + 1) >>> 0;
    }
    return ids.moved();
  }
}

function arrayChanges(given: [JSValue, Pinned<Vec<JSValue>>], given2: [JSValue, Pinned<Vec<JSValue>>], maxEdits: usize): JSValue | null {
  const [old, oldCopy] = given;
  const [new_, newCopy] = given2;
  const ids = pinned(new ValueIds(jsMapCreate(), 0));
  const a: Pinned<Vec<u32>> = via_bindgenErrorFromJsError_ThrownJsError(() => ids.read(old, oldCopy));
  const b: Pinned<Vec<u32>> = via_bindgenErrorFromJsError_ThrownJsError(() => ids.read(new_, newCopy));
  const hunks = diffIds(a.all(), b.all(), ids.distinct, maxEdits);
  if (hunks === null) return null;
  const list = mappedList<TextDiffHunk, Edit>(hunks.all(), item => new Edit(item, item));
  const runs = pinned(diffObjectRuns(list.all(), b.length, from => b.length - from));
  const changes = createArray2(runs, run => {
    const { kind, range, count } = run;
    const from = kind === Kind.Removed ? oldCopy : newCopy;
    const change = new ArrayChange(/* value */ jsHeapCreateArrayOf(from, range), kind === Kind.Added, kind === Kind.Removed, count);
    return change.intoJs();
  });
  return changes;
}

export function arrays(old: JSValue, new_: JSValue, options: Options): JSValue | null {
  if (either(either(either(either(options.timeout, options.callback), options.comparator), options.oneChangePerToken), options.ignoreCase))
    throw new ThrownBindgenError(
      unsupported([
        ["timeout", options.timeout],
        ["callback", options.callback],
        ["comparator", options.comparator],
        ["oneChangePerToken", options.oneChangePerToken],
        ["ignoreCase", options.ignoreCase],
      ]),
    );
  const max = options.maxEditLength ?? floatOf(0x7ff0000000000000n);
  const maxEdits = limit("maxEditLength", max);
  return newMarkedArgumentBuffer<JSValue | null>(oldCopy =>
    newMarkedArgumentBuffer(newCopy => arrayChanges([old, oldCopy], [new_, newCopy], maxEdits)),
  );
}

function hunkWith<L>(hunk: Pinned<PatchHunk<L>>, line: (a: L) => CoreString): GeneratedBindgenBunRuntimeHunk {
  const { oldStart: x, oldLines: x2, newStart: x3, newLines: x4 } = hunk;
  const all = hunk.lines.all();
  const lines = pinned(new Vec<CoreString>());
  lines.reserve(all.length);
  for (const item of all) lines.push(line(item));
  return new GeneratedBindgenBunRuntimeHunk(/* oldStart */ x, /* oldLines */ x2, /* newStart */ x3, /* newLines */ x4, lines);
}

function hunksOf(old: CoreString, new_: CoreString, context: usize, compare: Compare): Pinned<Vec<GeneratedBindgenBunRuntimeHunk>> | null {
  const a = string_TextOf(old);
  const b = string_TextOf(new_);
  const edits: Pinned<Vec<Edit>> | null = compare.diff(Split.Lines, a, b);
  if (edits === null) return null;
  const hunks = pinned(new Vec<GeneratedBindgenBunRuntimeHunk>());
  let lines = pinned(new Vec<CoreString>());
  eachHunk(
    a,
    b,
    edits.all(),
    context,
    (oldStart, oldLines, newStart, newLines) => {
      lines = pinned(roomy<CoreString>(oldLines + newLines + 2));
      hunks.push(new GeneratedBindgenBunRuntimeHunk(oldStart, oldLines, newStart, newLines, lines));
    },
    (operation, text, from, to, hasNewline) => {
      lines.push(onlyText(operation + text.slice(from, to)));
      if (!hasNewline) lines.push(onlyText(latin1(NO_NEWLINE)));
    },
  );
  return hunks;
}

export function hunks(
  old: CoreString,
  new_: CoreString,
  options: Pinned<HunksOptions>,
): Pinned<Vec<GeneratedBindgenBunRuntimeHunk>> | null {
  const context = limit("context", options.context);
  const ignore = new Ignore(options.ignoreCase, options.ignoreWhitespace);
  if (
    either(
      either(
        either(either(either(options.timeout, options.callback), options.comparator), options.oneChangePerToken),
        options.newlineIsToken,
      ),
      options.ignoreNewlineAtEof,
    )
  )
    throw new ThrownBindgenError(
      unsupported([
        ["timeout", options.timeout],
        ["callback", options.callback],
        ["comparator", options.comparator],
        ["oneChangePerToken", options.oneChangePerToken],
        ["newlineIsToken", options.newlineIsToken],
        ["ignoreNewlineAtEof", options.ignoreNewlineAtEof],
      ]),
    );
  const max = options.maxEditLength ?? floatOf(0x7ff0000000000000n);
  const compare = new Compare(ignore, limit("maxEditLength", max));
  const texts = Texts.new([old, new_], options.stripTrailingCr);
  const [old2, new2]: [CoreString, CoreString] = texts.get();
  return hunksOf(old2, new2, context, compare);
}

class FileHeader implements Value {
  constructor(
    readonly marker: Bytes,
    readonly name: Bytes,
    readonly header: CoreString,
  ) {}
}

function formatPatch(
  old: CoreString,
  new_: CoreString,
  headers: Lasting<FileHeader[]>,
  context: usize,
  compare: Compare,
): CoreString | null {
  const a = string_TextOf(old);
  const b = string_TextOf(new_);
  const edits: Pinned<Vec<Edit>> | null = compare.diff(Split.Lines, a, b);
  if (edits === null) return null;
  const out = new TextBuilder();
  // As `diff -u`: no differences, no output.
  for (const file of headers) {
    if (edits.length === 0) break;
    const header = string_TextOf(file.header);
    out.add(latin1(file.marker));
    out.add(latin1(pinned(quote(file.name)).bytes()));
    // Without the tab, GNU patch ends the name at a space.
    if (header.length !== 0 || file.name.includes(32)) out.add("\t" + header);
    out.addCode(10);
  }
  // An empty range names the line before it.
  const range = (start: usize, lines: usize): string => (lines === 0 ? `${start - 1},0` : lines === 1 ? `${start}` : `${start},${lines}`);
  eachHunk(
    a,
    b,
    edits.all(),
    context,
    (oldStart, oldLines, newStart, newLines) => out.add(`@@ -${range(oldStart, oldLines)} +${range(newStart, newLines)} @@\n`),
    (operation, text, from, to, hasNewline) => {
      out.addCode(operation.charCodeAt(0));
      out.addPart(text, from, hasNewline ? to + 1 : to);
      if (!hasNewline) out.add("\n" + latin1(NO_NEWLINE) + "\n");
    },
  );
  return onlyText(withinMemory<string>(() => out.finish()));
}

function hasLineBreak(string_: CoreString): boolean {
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, string_.getLength()]);
  const from = ref.value[0];
  const end = ref.value[1];
  return anyFrom(from, end, i => {
    const charAt = string_.charAt(i);
    return charAt === 10 || charAt === 13;
  });
}

export function createPatch(old: CoreString, new_: CoreString, options: Pinned<PatchOptions>): CoreString | null {
  if (options.headerOptions) throw new ThrownBindgenError(unsupported([["headerOptions", options.headerOptions]]));
  const context = limit("context", options.context);
  const ignore = new Ignore(options.ignoreCase, options.ignoreWhitespace);
  if (
    either(
      either(
        either(either(either(options.timeout, options.callback), options.comparator), options.oneChangePerToken),
        options.newlineIsToken,
      ),
      options.ignoreNewlineAtEof,
    )
  )
    throw new ThrownBindgenError(
      unsupported([
        ["timeout", options.timeout],
        ["callback", options.callback],
        ["comparator", options.comparator],
        ["oneChangePerToken", options.oneChangePerToken],
        ["newlineIsToken", options.newlineIsToken],
        ["ignoreNewlineAtEof", options.ignoreNewlineAtEof],
      ]),
    );
  const max = options.maxEditLength ?? floatOf(0x7ff0000000000000n);
  const compare = new Compare(ignore, limit("maxEditLength", max));
  const texts = Texts.new([old, new_], options.stripTrailingCr);
  const [old2, new2]: [CoreString, CoreString] = texts.get();
  const { oldFileName: oldName, newFileName: newName } = options;
  const headers = pinned(new Vec<FileHeader>());
  const all: Lasting<[Bytes, Bytes | null, string, CoreString | null][]> = [
    [letters("--- "), oldName ?? newName, "oldHeader", options.oldHeader],
    [letters("+++ "), newName ?? oldName, "newHeader", options.newHeader],
  ];
  for (const [marker, name, option, header] of all) {
    const invalid = (reason: string): ErrorState =>
      jsHeapErrorWithCode(ERROR_CODE_INVALID_ARG_VALUE, `The property 'options.${option}' ${reason}`);
    if (header !== null && hasLineBreak(header)) throw new ThrownBindgenError(invalid("must not contain a line break"));
    if (name !== null) {
      headers.push(new FileHeader(marker, name, header ?? CoreString.EMPTY()));
    } else if (name === null && header !== null) {
      throw new ThrownBindgenError(invalid("requires 'options.oldFileName' or 'options.newFileName'"));
    }
  }
  return formatPatch(old2, new2, headers.all(), context, compare);
}

/** The lines of the hunks are places in `text` as it is afterwards. */
function parse(text: Ref<Cow<Lasting<u16[]>, Pinned<Vec<u16>>>>): Records<TextDiffPatchFilePatch> {
  let files: Pinned<Records<TextDiffPatchFilePatch>>;
  try {
    files = patchParse(cowDeref(text.value));
  } catch (e) {
    if (!(e instanceof ThrownPatchParseError)) throw e;
    throw new ThrownBindgenError(jsHeapSyntaxError(formatted(f => parseErrorFmt(e.error, f))));
  }
  if (files.length > 0 && files.room[files.length - 1].lostCr) {
    const x = text.value;
    if (x.kind === CowKind.Borrowed) {
      text.value = { kind: CowKind.Owned, value: pinned(vecOf(x.value.slice())) } as Cow<Lasting<u16[]>, Pinned<Vec<u16>>>;
    }
    const textX = text.value;
    if (textX.kind === CowKind.Borrowed) unreachable();
    textX.value.push(13);
  }
  return files.moved();
}

/** The lines of the hunks are places in `text` as it is afterwards. */
function parse_U8(text: Ref<Cow<Bytes, Pinned<Buf>>>): Records<TextDiffPatchFilePatch> {
  let files: Pinned<Records<TextDiffPatchFilePatch>>;
  try {
    files = textDiffPatchParse_U8(cowDeref_U8s(text.value));
  } catch (e) {
    if (!(e instanceof ThrownPatchParseError)) throw e;
    throw new ThrownBindgenError(jsHeapSyntaxError(formatted(f => parseErrorFmt(e.error, f))));
  }
  if (files.length > 0 && files.room[files.length - 1].lostCr) {
    const x = text.value;
    if (x.kind === CowKind.Borrowed) text.value = { kind: CowKind.Owned, value: pinned(Buf.of(x.value)) } as Cow<Bytes, Pinned<Buf>>;
    const textX = text.value;
    if (textX.kind === CowKind.Borrowed) unreachable();
    textX.value.push(13);
  }
  return files.moved();
}

function parseString(text: CoreString): [CoreString, Pinned<Records<TextDiffPatchFilePatch>>] {
  let units = u16Of(text);
  const ref = new Ref<Cow<Lasting<u16[]>, Pinned<Vec<u16>>>>(units);
  let given: Pinned<Records<TextDiffPatchFilePatch>>;
  try {
    given = parse(ref);
  } finally {
    units = ref.value;
  }
  if (cowDeref<u16>(units).length === text.getLength()) return [text.clone(), given];
  if (cowDeref<u16>(units).length > maxLength()) throw new ThrownBindgenError(jsHeapStringTooLong());
  const restored = cloneUnits(cowDeref<u16>(units), u16Units);
  if (restored.isDead()) throw new ThrownBindgenError(jsHeapMemoryAllocationFailed());
  return [restored, given];
}

function parseString_U8(text: CoreString): [CoreString, Pinned<Records<TextDiffPatchFilePatch>>] {
  let units = u8Of(text);
  const ref = new Ref<Cow<Bytes, Pinned<Buf>>>(units);
  let given: Pinned<Records<TextDiffPatchFilePatch>>;
  try {
    given = parse_U8(ref);
  } finally {
    units = ref.value;
  }
  if (cowDeref_U8s(units).length === text.getLength()) return [text.clone(), given];
  if (cowDeref_U8s(units).length > maxLength()) throw new ThrownBindgenError(jsHeapStringTooLong());
  const restored = cloneUnits(cowDeref_U8s(units), u8Units);
  if (restored.isDead()) throw new ThrownBindgenError(jsHeapMemoryAllocationFailed());
  return [restored, given];
}

export function parsePatch(text: CoreString): Lasting<Pinned<GeneratedBindgenBunRuntimeFilePatch>[]> {
  const all: Lasting<CoreString[]> = [text];
  const [text2, files]: [CoreString, Pinned<Records<TextDiffPatchFilePatch>>] = all.some(x => x.isUtf16())
    ? parseString(text)
    : parseString_U8(text);
  const name = (name2: Pinned<Vec<u16>> | null): CoreString | null => (name2 !== null ? cloneUtf16(name2.all()) : null);
  const flag = (isSet: boolean): boolean | null => (isSet ? true : null);
  const hunk = (hunk2: Pinned<PatchHunk<[usize, usize]>>): GeneratedBindgenBunRuntimeHunk =>
    hunkWith(hunk2, line => text2.sharedSubstring(line));
  const filePatchs = files.all();
  const vec = pinned(new Vec<Pinned<GeneratedBindgenBunRuntimeFilePatch>>());
  vec.reserve(filePatchs.length);
  for (const filePatch of filePatchs) {
    const index = name(filePatch.index);
    const oldFileName = name(filePatch.oldFileName);
    const oldHeader = name(filePatch.oldHeader);
    const newFileName = name(filePatch.newFileName);
    const newHeader = name(filePatch.newHeader);
    const oldMode = name(filePatch.oldMode);
    const newMode = name(filePatch.newMode);
    const isGit = flag(filePatch.isGit);
    const isRename = flag(filePatch.isRename);
    const isCopy = flag(filePatch.isCopy);
    const isCreate = flag(filePatch.isCreate);
    const isDelete = flag(filePatch.isDelete);
    const isBinary = flag(filePatch.isBinary);
    const patchHunks = filePatch.hunks.all();
    const vec2 = pinned(new Vec<GeneratedBindgenBunRuntimeHunk>());
    vec2.reserve(patchHunks.length);
    for (const patchHunk of patchHunks) vec2.push(hunk(patchHunk));
    vec.push(
      new GeneratedBindgenBunRuntimeFilePatch(
        index,
        oldFileName,
        oldHeader,
        newFileName,
        newHeader,
        oldMode,
        newMode,
        isGit,
        isRename,
        isCopy,
        isCreate,
        isDelete,
        isBinary,
        /* hunks */ vec2.moved(),
      ),
    );
  }
  return vec.all();
}

function apply(source: CoreString, hunks: Lasting<PatchHunkToApply<u16, Lasting<u16[]>>[]>): CoreString {
  // A widened source is freed before the result is copied.
  const patched = caught((): Pinned<Vec<u16>> => patchApply(cowDeref(u16Of(source)), hunks), ThrownPatchApplyError);
  if (!(patched instanceof ThrownPatchApplyError)) {
    const patched2 = patched;
    return cloneUnits<Lasting<u16[]>>(patched2.all(), u16Units);
  }
  if (patched instanceof ThrownPatchApplyError && patched.error.kind === ApplyErrorKind.Mismatch) {
    const hunk = patched.error.hunk;
    const reason = patched.error.reason;
    throw new ThrownBindgenError(
      jsHeapErrorWithCode(ERROR_CODE_PATCH_DOES_NOT_APPLY, `Hunk ${hunk + 1} does not apply: ${formatted(f => mismatchFmt(reason, f))}`),
    );
  }
  if (!(patched instanceof ThrownPatchApplyError && patched.error.kind === ApplyErrorKind.InvalidOperation)) unreachable();
  const hunk = patched.error.hunk;
  throw new ThrownBindgenError(
    jsHeapErrorWithCode(
      ERROR_CODE_INVALID_ARG_VALUE,
      `The property 'patch[${hunk}].lines[${patched.error.line}]' must start with " ", "-", "+" or "\\"`,
    ),
  );
}

function apply_U8(source: CoreString, hunks: Lasting<PatchHunkToApply<u8, Bytes>[]>): CoreString {
  // A widened source is freed before the result is copied.
  const patched = caught((): Pinned<Buf> => textDiffPatchApply_U8(cowDeref_U8s(u8Of(source)), hunks), ThrownPatchApplyError);
  if (!(patched instanceof ThrownPatchApplyError)) return cloneUnits<Bytes>(patched.bytes(), u8Units);
  if (patched instanceof ThrownPatchApplyError && patched.error.kind === ApplyErrorKind.Mismatch) {
    const hunk = patched.error.hunk;
    const reason = patched.error.reason;
    throw new ThrownBindgenError(
      jsHeapErrorWithCode(ERROR_CODE_PATCH_DOES_NOT_APPLY, `Hunk ${hunk + 1} does not apply: ${formatted(f => mismatchFmt(reason, f))}`),
    );
  }
  if (!(patched instanceof ThrownPatchApplyError && patched.error.kind === ApplyErrorKind.InvalidOperation)) unreachable();
  const hunk = patched.error.hunk;
  throw new ThrownBindgenError(
    jsHeapErrorWithCode(
      ERROR_CODE_INVALID_ARG_VALUE,
      `The property 'patch[${hunk}].lines[${patched.error.line}]' must start with " ", "-", "+" or "\\"`,
    ),
  );
}

function binaryPatch(): ErrorState {
  "use inline";
  return jsHeapErrorWithCode(ERROR_CODE_INVALID_ARG_VALUE, "The argument 'patch' must change a text file. Received a binary patch");
}

function applyText(source: CoreString, text: CoreString): CoreString {
  let text2 = u16Of(text);
  const ref = new Ref<Cow<Lasting<u16[]>, Pinned<Vec<u16>>>>(text2);
  let given: Pinned<Records<TextDiffPatchFilePatch>>;
  try {
    given = parse(ref);
  } finally {
    text2 = ref.value;
  }
  if (given.length > 1) {
    throw new ThrownBindgenError(
      jsHeapErrorWithCode(
        ERROR_CODE_INVALID_ARG_VALUE,
        `The argument 'patch' must change one file. Received a patch for ${given.length} files`,
      ),
    );
  }
  const file = given.length > 0 ? given.room[0] : null;
  if (file !== null && file.isBinary) throw new ThrownBindgenError(binaryPatch());
  const hunks: Lasting<PatchHunk<[usize, usize]>[]> = file !== null ? file.hunks.all() : [];
  if (hunks.length === 0 && !canLackHunks(cowDeref(text2), file))
    throw new ThrownBindgenError(jsHeapSyntaxError('The patch has no line that starts with "@@ -start,lines +start,lines @@"'));
  const all = pinned(new Vec<PatchHunkToApply<u16, Lasting<u16[]>>>());
  all.reserve(hunks.length);
  for (const hunk of hunks) {
    const x = hunk.oldStart >>> 0;
    const hunkAll = hunk.lines.all();
    const vec = pinned(new Vec<Lasting<u16[]>>());
    vec.reserve(hunkAll.length);
    for (const item of hunkAll) vec.push(subarray(cowDeref(text2), item[0], item[1]));
    all.push(new PatchHunkToApply<u16, Lasting<u16[]>>(x, vec));
  }
  return apply(source, all.all());
}

function applyText_U8(source: CoreString, text: CoreString): CoreString {
  let text2 = u8Of(text);
  const ref = new Ref<Cow<Bytes, Pinned<Buf>>>(text2);
  let given: Pinned<Records<TextDiffPatchFilePatch>>;
  try {
    given = parse_U8(ref);
  } finally {
    text2 = ref.value;
  }
  if (given.length > 1) {
    throw new ThrownBindgenError(
      jsHeapErrorWithCode(
        ERROR_CODE_INVALID_ARG_VALUE,
        `The argument 'patch' must change one file. Received a patch for ${given.length} files`,
      ),
    );
  }
  const file = given.length > 0 ? given.room[0] : null;
  if (file !== null && file.isBinary) throw new ThrownBindgenError(binaryPatch());
  const hunks: Lasting<PatchHunk<[usize, usize]>[]> = file !== null ? file.hunks.all() : [];
  if (hunks.length === 0 && !canLackHunks_U8(cowDeref_U8s(text2), file))
    throw new ThrownBindgenError(jsHeapSyntaxError('The patch has no line that starts with "@@ -start,lines +start,lines @@"'));
  const all = pinned(new Vec<PatchHunkToApply<u8, Bytes>>());
  all.reserve(hunks.length);
  for (const hunk of hunks) {
    const x = hunk.oldStart >>> 0;
    const hunkAll = hunk.lines.all();
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(hunkAll.length);
    for (const item of hunkAll) vec.push(cowDeref_U8s(text2).subarray(item[0], item[1]));
    all.push(new PatchHunkToApply<u8, Bytes>(x, vec));
  }
  return apply_U8(source, all.all());
}

function applyHunks(source: CoreString, hunks: Lasting<GeneratedBindgenBunRuntimeHunkToApply[]>): CoreString {
  const lines = pinned(new Vec<Pinned<Vec<Cow<Lasting<u16[]>, Pinned<Vec<u16>>>>>>());
  lines.reserve(hunks.length);
  for (const hunk of hunks) {
    const strings = hunk.lines.all();
    lines.push(mappedList<CoreString, Cow<Lasting<u16[]>, Pinned<Vec<u16>>>>(strings, item => u16Of(item)));
  }
  const cows = lines.all();
  const count = Math.min(hunks.length, cows.length);
  const vec = pinned(new Vec<PatchHunkToApply<u16, Lasting<u16[]>>>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) {
    const hunk = hunks[i];
    const lines = cows[i];
    const oldStart = hunk.oldStart;
    const linesCows = lines.all();
    const vec2 = pinned(new Vec<Lasting<u16[]>>());
    vec2.reserve(linesCows.length);
    for (const linesCow of linesCows) vec2.push(cowDeref(linesCow));
    vec.push(new PatchHunkToApply<u16, Lasting<u16[]>>(oldStart, vec2));
  }
  return apply(source, vec.all());
}

function applyHunks_U8(source: CoreString, hunks: Lasting<GeneratedBindgenBunRuntimeHunkToApply[]>): CoreString {
  const lines = mappedList<GeneratedBindgenBunRuntimeHunkToApply, Pinned<Vec<Cow<Bytes, Pinned<Buf>>>>>(hunks, item =>
    mappedList<CoreString, Cow<Bytes, Pinned<Buf>>>(item.lines.all(), item => u8Of(item)),
  );
  const cows = lines.all();
  const count = Math.min(hunks.length, cows.length);
  const vec = pinned(new Vec<PatchHunkToApply<u8, Bytes>>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) {
    const hunk = hunks[i];
    const lines = cows[i];
    const oldStart = hunk.oldStart;
    const linesCows = lines.all();
    const vec2 = pinned(new Vec<Bytes>());
    vec2.reserve(linesCows.length);
    for (const linesCow of linesCows) vec2.push(cowDeref_U8s(linesCow));
    vec.push(new PatchHunkToApply<u8, Bytes>(oldStart, vec2));
  }
  return apply_U8(source, vec.all());
}

export function applyPatch(source: CoreString, patch: PatchToApply, options: ApplyOptions): CoreString {
  if (either(either(options.fuzzFactor, options.compareLine), !options.autoConvertLineEndings))
    throw new ThrownBindgenError(
      unsupported([
        ["fuzzFactor", options.fuzzFactor],
        ["compareLine", options.compareLine],
        ["autoConvertLineEndings", !options.autoConvertLineEndings],
      ]),
    );
  let hunks: Pinned<Vec<GeneratedBindgenBunRuntimeHunkToApply>>;
  switch (patch.kind) {
    case PatchToApplyKind.Text: {
      const text = patch.value;
      const all: Lasting<CoreString[]> = [source, text];
      if (all.some(x => x.isUtf16())) return applyText(source, text);
      return applyText_U8(source, text);
    }
    case PatchToApplyKind.File: {
      const file = patch.value;
      if (file.isBinary) throw new ThrownBindgenError(binaryPatch());
      hunks = patch.value.hunks;
      break;
    }
    case PatchToApplyKind.Hunks:
      hunks = patch.value;
      break;
  }
  const hunks2 = hunks;
  const lines = (): Lasting<CoreString[]> => {
    const all = hunks2.all();
    const vec = pinned(new Vec<CoreString>());
    for (const part of all) {
      for (const line of part.lines.all()) vec.push(line);
    }
    return vec.all();
  };
  // One string can be in there many times.
  const left = lines();
  let sum: usize = 0;
  for (const item of left) sum += item.getLength();
  if (sum > maxLength()) throw new ThrownBindgenError(jsHeapStringTooLong());
  const left2 = lines();
  let found: boolean = false;
  outer: {
    for (const item of left2) {
      if (item.isUtf16()) {
        found = true;
        break outer;
      }
    }
    for (const item of [source] as const) {
      if (item.isUtf16()) {
        found = true;
        break outer;
      }
    }
  }
  if (found) return applyHunks(source, hunks2.all());
  return applyHunks_U8(source, hunks2.all());
}
