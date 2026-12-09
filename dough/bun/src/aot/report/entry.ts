"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { formatted } from "../../../rust/formatting.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { newDriverDiagnostic } from "../diagnostics.ts";
import type { Position } from "../engine/records.ts";
import { type NoteLabel, ReportMessage, isJsonReport } from "./message.ts";
import { ModuleLocator, type SourceTexts } from "./source-texts.ts";
import { Kind0 } from "../../ast/index.ts";
import { escapeControlCharsFmt_BStr, escapeControlCharsMultilineFmt } from "../../bun-core/fmt.ts";
import { isAllAscii } from "../../bun-core/index.ts";
import { split } from "../../bun-core/string/immutable.ts";
import type { ExplainSet } from "../../options-types/aot-options.ts";
import { logMessage } from "../../sema/driver/compile/log-message.ts";
import type { Diagnostic } from "../../sema/driver/index.ts";
import { Category } from "../../sema/messages.ts";
import { sharedSortUnstableByKey_UsizeOptionRecordsPositionFn } from "../../sema/util.ts";

const enum EntryLevel {
  Plain,
  Note,
  Warning,
}

class ReportNote implements Value {
  constructor(
    readonly label: NoteLabel,
    readonly text: Pinned<Buf>,
    readonly position: Position | null,
  ) {}

  clone(): ReportNote {
    return new ReportNote(this.label, this.text.clone(), this.position);
  }
}

export class ReportEntry implements Value {
  constructor(
    readonly kind: ExplainSet,
    readonly level: EntryLevel,
    readonly text: Pinned<Buf>,
    readonly position: Position | null,
    readonly notes: Pinned<Vec<ReportNote>>,
  ) {}

  clone(): ReportEntry {
    return new ReportEntry(this.kind, this.level, this.text.clone(), this.position, vecOf(this.notes.all().map(x => x.clone())));
  }

  static line(kind: ExplainSet, text: Pinned<Buf>): ReportEntry {
    "use inline";
    const base = ReportEntry.at(kind, text, null);
    return new ReportEntry(base.kind, EntryLevel.Plain, base.text, base.position, base.notes);
  }

  static at(kind: ExplainSet, text: Pinned<Buf>, position: Position | null): ReportEntry {
    "use inline";
    return new ReportEntry(kind, EntryLevel.Note, text, position, /* notes */ new Vec<ReportNote>());
  }
}

/** JSON has the `\u202e` of the escaper, but not its `\x7f`. */
function printableJson(text: Bytes): Buf {
  if (isAllAscii(text)) return Buf.of(text);
  const iterator = split(text, letters("\x7f"));
  const all = pinned(new Vec<string>());
  for (;;) {
    const next = iterator.iteratorNext();
    if (next === null) break;
    all.push(formatted(f => escapeControlCharsFmt_BStr(next, f)));
  }
  return Buf.ofText(all.all().join("\x7f"));
}

/** The name of a property or a function can be any string. */
function printable(text: Bytes, entry: ReportEntry): Buf {
  const level = entry.level;
  if (isJsonReport(entry.kind)) return printableJson(text);
  if (level === EntryLevel.Plain) return Buf.ofText(formatted(f => escapeControlCharsMultilineFmt(text, f)));
  return Buf.ofText(formatted(f => escapeControlCharsFmt_BStr(text, f)));
}

export function toMessages(texts: Pinned<SourceTexts>, entries: Lasting<ReportEntry[]>): Vec<Pinned<ReportMessage>> {
  const parts = pinned(new Vec<[Pinned<Buf>, Position | null]>());
  for (const entry of entries) {
    parts.push([printable(entry.text.bytes(), entry), entry.position]);
    for (const note of entry.notes.all()) parts.push([printable(note.text.bytes(), entry), note.position]);
  }
  const end = parts.length;
  const order = pinned(new Vec<usize>());
  order.reserve(end);
  for (let item = 0; item < end; item++) order.push(item);
  sharedSortUnstableByKey_UsizeOptionRecordsPositionFn(order.all(), given => parts.room[given][1]);
  const locator = ModuleLocator.new(texts);
  const bufs = parts.all();
  const located2 = pinned(new Vec<Pinned<Diagnostic> | null>());
  located2.reserve(bufs.length);
  for (const buf of bufs) located2.push(null);
  for (const index of order.all()) {
    const old = parts.room[index];
    parts.room[index] = [pinned(new Buf()), null];
    const [text, position] = old;
    const reported = newDriverDiagnostic(0, Category.Warning, text, []);
    const next = position !== null ? locator.locate(position, reported) : reported;
    located2.room[index] = next;
  }
  const diagnostics = located2.all();
  const vec = pinned(new Vec<Pinned<Diagnostic>>());
  for (const diagnostic of diagnostics) {
    if (diagnostic === null) continue;
    vec.push(diagnostic);
  }
  let located = vec.all();
  const vec2 = pinned(new Vec<Pinned<ReportMessage>>());
  vec2.reserve(entries.length);
  for (const entry of entries) {
    const left = located;
    if (left.length > 0) located = subarray(left, 1);
    if (left.length === 0) unreachable();
    const reported = left[0];
    const most = entry.notes.length;
    const records = pinned(new Records<Diagnostic>());
    let count = 0;
    while (count < most) {
      const left = located;
      if (left.length === 0) break;
      located = subarray(left, 1);
      const item = left[0];
      count++;
      records.push(item);
    }
    reported.related.become(records);
    const message = logMessage(reported)!;
    if (entry.level !== EntryLevel.Warning) message.kind = Kind0.Note as Kind0;
    vec2.push(
      new ReportMessage(
        entry.kind,
        message,
        entry.level === EntryLevel.Plain,
        mappedList<ReportNote, NoteLabel>(entry.notes.all(), item => item.label).moved(),
      ),
    );
  }
  return vec2.moved();
}
