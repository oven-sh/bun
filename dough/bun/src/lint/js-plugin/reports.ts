"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { numberIsFinite, u32OfFloat } from "../../../rust/formatting.ts";
import { i32OfFloat } from "../../../rust/integers.ts";
import { Records } from "../../../rust/records.ts";
import { pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { floatOf, latin1, load32, load64 } from "dough";
import type { Utf16OffsetTable } from "../../bun-core/string/immutable/utf16-offsets.ts";
import { Fix } from "../fix.ts";
import { Report, Suggested } from "./host.ts";
import { Span } from "../span.ts";

const HAS_ID: u32 = 1;
const HAS_FIX: u32 = 2;
const HAS_DATA: u32 = 4;

function readerTake(self: Ref<Bytes>, len: usize): Bytes | null {
  if (len > self.value.length) return null;
  const taken = cut(self.value, 0, len);
  const rest = cut(self.value, len);
  self.value = rest;
  return taken;
}

function readerWord(self: Ref<Bytes>): u32 | null {
  "use inline";
  const bytes = readerTake(self, 4);
  if (bytes === null) return null;
  if (bytes.length !== 4) return null;
  return load32(bytes, 0);
}

function readerNumber(self: Ref<Bytes>): number | null {
  "use inline";
  const bytes = readerTake(self, 8);
  if (bytes === null) return null;
  if (bytes.length !== 8) return null;
  return floatOf(load64(bytes, 0));
}

function readerString(self: Ref<Bytes>): Bytes | null {
  const len = readerWord(self);
  if (len === null) return null;
  return readerTake(self, len);
}

/** `Some(None)` means it isn't valid UTF-8. */
function readerName(self: Ref<Bytes>): string | null | undefined {
  "use inline";
  const string2 = readerString(self);
  if (string2 === null) return undefined;
  return isUtf8(string2) ? latin1(string2) : null;
}

/** `Some(None)` means its range isn't two numbers. */
function readerFix(self: Ref<Bytes>, offsets: Utf16OffsetTable): Pinned<Fix> | null | undefined {
  // The byte order mark is at -1.
  const start = readerNumber(self);
  if (start === null) return undefined;
  const end = readerNumber(self);
  if (end === null) return undefined;
  const text = readerString(self);
  if (text === null) return undefined;
  const f = (it: number): u32 | null => {
    if (it < 0) return 0;
    const index = finiteIndex(it);
    if (index === null) return null;
    return offsets.toBytes(index);
  };
  const startF = f(start);
  const f2 = (it: number): u32 | null => {
    if (it < 0) return 0;
    const index = finiteIndex(it);
    if (index === null) return null;
    return offsets.toBytes(index);
  };
  const f22 = f2(end);
  return startF !== null && f22 !== null ? new Fix(Span.new(startF, f22), Buf.of(text)) : null;
}

/** `Some(None)` means it has no valid fix. */
function readerSuggestion(self: Ref<Bytes>, offsets: Utf16OffsetTable): Pinned<Suggested> | null | undefined {
  const flags = readerWord(self);
  if (flags === null) return undefined;
  const string2 = readerString(self);
  if (string2 === null) return undefined;
  const message = pinned(Buf.of(string2));
  let messageId: string | null;
  if ((flags & HAS_ID) === 0) {
    messageId = null;
  } else {
    const name2 = readerName(self);
    if (name2 === undefined) return undefined;
    messageId = name2;
  }
  let data: Pinned<Buf> | null;
  if ((flags & HAS_DATA) === 0) {
    data = null;
  } else {
    const string2 = readerString(self);
    if (string2 === null) return undefined;
    data = Buf.of(string2);
  }
  const offsetsFix = readerFix(self, offsets);
  if (offsetsFix === undefined) return undefined;
  return offsetsFix !== null ? new Suggested(messageId, message.moved(), data, offsetsFix.moved()) : null;
}

function readerReport(self: Ref<Bytes>, offsets: Utf16OffsetTable): Pinned<Report> | null {
  const rule = readerWord(self);
  if (rule === null) return null;
  const flags = readerWord(self);
  if (flags === null) return null;
  const line = readerNumber(self);
  if (line === null) return null;
  const column = readerNumber(self);
  if (column === null) return null;
  const number2 = readerNumber(self);
  if (number2 === null) return null;
  const number3 = readerNumber(self);
  if (number3 === null) return null;
  const suggestions = readerWord(self);
  if (suggestions === null) return null;
  const string2 = readerString(self);
  if (string2 === null) return null;
  const message = pinned(Buf.of(string2));
  let messageId: string | null;
  if ((flags & HAS_ID) === 0) {
    messageId = null;
  } else {
    const name2 = readerName(self);
    if (name2 === undefined) return null;
    messageId = name2;
  }
  let fix: Pinned<Fix> | null;
  if ((flags & HAS_FIX) === 0) {
    fix = null;
  } else {
    const offsetsFix = readerFix(self, offsets);
    if (offsetsFix === undefined) return null;
    fix = offsetsFix;
  }
  const suggested = pinned(new Records<Suggested>());
  for (let i = 0; i < suggestions; i++) {
    const offsetsSuggestion = readerSuggestion(self, offsets);
    if (offsetsSuggestion === undefined) return null;
    if (offsetsSuggestion !== null) suggested.push(offsetsSuggestion);
  }
  const lineOrColumn2 = lineOrColumn(number2);
  const lineOrColumn3 = lineOrColumn(number3);
  return new Report(
    rule,
    message.moved(),
    messageId,
    lineOrColumn(line),
    lineOrColumn(column),
    /* end */ lineOrColumn2 !== null && lineOrColumn3 !== null ? [lineOrColumn2, lineOrColumn3] : null,
    fix,
    /* suggestions */ suggested.moved(),
  );
}

/** An index. `null` for NaN and infinities, which JSON can't represent either. */
function finiteIndex(number: number): u32 | null {
  "use inline";
  return numberIsFinite(+number) ? u32OfFloat(number) : null;
}

/**
 * A line or a column. ESLint passes negative ones through, so they're stored as an `i32` in the `u32`. See
 * `LintMessage.line`.
 */
function lineOrColumn(number: number): u32 | null {
  "use inline";
  return numberIsFinite(+number) ? i32OfFloat(number) >>> 0 : null;
}

/** Appends the reports in `bytes` to `reports`. */
export function read(bytes: Bytes, offsets: Utf16OffsetTable, reports: Pinned<Records<Report>>): void {
  "use inline";
  let reader = bytes;
  while (reader.length !== 0) {
    const ref = new Ref<Bytes>(reader);
    const refReport = readerReport(ref, offsets);
    reader = ref.value;
    if (refReport !== null) reports.push(refReport);
    else break;
  }
}
