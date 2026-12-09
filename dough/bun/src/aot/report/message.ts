"use on demand";
"use among threads";
import { Buf, concat, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { type Data, Kind0, Label, type Msg, kindLabel } from "../../ast/index.ts";
import { ANSI_CYAN, ANSI_DIM, ANSI_GREEN, ANSI_YELLOW } from "../../bun-output-tags/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import {
  EXPLAIN_SET_ALLOCATIONS,
  EXPLAIN_SET_CHECKS,
  EXPLAIN_SET_CHECKS_JSON,
  EXPLAIN_SET_FORMS,
  EXPLAIN_SET_JSON,
  EXPLAIN_SET_RUNTIME_USE,
  EXPLAIN_SET_TEXT,
  type ExplainSet,
} from "../../options-types/aot-options.ts";

const LINE_LABEL: Bytes = bytesOf("aot: ");

/** What a line below the headline of an entry answers. */
export const enum NoteLabel {
  Note,
  Slow,
  Also,
  Fix,
  Docs,
}

function noteLabelLabel(self: NoteLabel): Label {
  let word: Bytes;
  let color: string;
  let textColor: string;
  switch (self) {
    case NoteLabel.Note:
      return kindLabel(Kind0.Note);
    case NoteLabel.Slow:
      word = letters("slow");
      color = ANSI_YELLOW;
      textColor = "";
      break;
    case NoteLabel.Also:
      word = letters("also");
      color = ANSI_YELLOW;
      textColor = "";
      break;
    case NoteLabel.Fix:
      word = letters(" fix");
      color = ANSI_GREEN;
      textColor = "";
      break;
    default:
      word = letters("docs");
      color = ANSI_DIM;
      textColor = ANSI_CYAN;
      break;
  }
  return new Label(word, color, textColor);
}

export class ReportMessage implements Value {
  constructor(
    readonly kind: ExplainSet,
    public message: Msg,
    /** A heading or a closing line goes without `warn:` or `note:`. */
    readonly isPlain: boolean,
    /** One for each note of `message`. */
    readonly noteLabels: Inline<Pinned<Vec<NoteLabel>>>,
  ) {}

  /** A log of a build has one level and one kind of note, so a label becomes the start of the text. */
  intoLogMessage(this: Pinned<ReportMessage>): Msg {
    const prepend = (label: Label, data: Data): void => {
      data.text = { kind: CowKind.Owned, value: pinned(concat(trimAsciiStart(label.word), letters(": "), cowDeref_U8s(data.text))) } as Cow<
        Bytes,
        Pinned<Buf>
      >;
    };
    const message = this.message;
    if (isMessageReport(this.kind) && !this.isPlain) prepend(kindLabel(message.kind), message.data);
    const all = message.notes;
    const noteLabels = this.noteLabels.all();
    const count = Math.min(all.length, noteLabels.length);
    for (let i = 0; i < count; i++) {
      const note = all[i];
      const label = noteLabels[i];
      if (label !== NoteLabel.Note) prepend(noteLabelLabel(label), note);
    }
    return message;
  }
}

export function isJsonReport(kind: ExplainSet): boolean {
  "use inline";
  return (kind & (EXPLAIN_SET_JSON | EXPLAIN_SET_CHECKS_JSON)) !== 0;
}

function isMessageReport(kind: ExplainSet): boolean {
  "use inline";
  return (kind & (EXPLAIN_SET_TEXT | EXPLAIN_SET_CHECKS)) !== 0;
}

function hasLineLabel(kind: ExplainSet): boolean {
  "use inline";
  return (kind & (EXPLAIN_SET_RUNTIME_USE | EXPLAIN_SET_ALLOCATIONS | EXPLAIN_SET_FORMS)) !== 0;
}

export function writeLines(messages: Pinned<Vec<Pinned<ReportMessage>>>, isJson: boolean, out: Pinned<Buf>): void {
  for (const message of messages.all()) {
    const { kind, message: message2 } = message;
    if (isMessageReport(kind) || isJsonReport(kind) !== isJson) continue;
    if (hasLineLabel(kind)) out.add(LINE_LABEL);
    out.add(cowDeref_U8s(message2.data.text));
    out.push(10);
  }
}

function writeLabeled(data: Data, kind: Kind0, label: Label, hasColors: boolean, out: Pinned<Buf>): void {
  "use inline";
  hasColors ? data.writeLabeled_5(out, kind, label, false, true) : data.writeLabeled_5(out, kind, label, false, false);
  out.push(10);
}

/** An empty line follows whatever has a place in the code, and two follow an entry of several parts. */
export function writeMessages(messages: Lasting<Pinned<ReportMessage>[]>, hasColors: boolean, out: Pinned<Buf>): void {
  let separator = NOTHING;
  for (const report of messages) {
    if (!isMessageReport(report.kind)) continue;
    out.add(separator);
    const message = report.message;
    if (report.isPlain) {
      out.add(cowDeref_U8s(message.data.text));
      out.push(10);
    } else {
      const label = kindLabel(message.kind);
      const kind = message.kind;
      writeLabeled(message.data, kind, label, hasColors, out);
    }
    let followsPlace = message.data.location !== null;
    const all = message.notes;
    const noteLabels = report.noteLabels.all();
    const count = Math.min(all.length, noteLabels.length);
    for (let i = 0; i < count; i++) {
      const note = all[i];
      const label = noteLabels[i];
      const hasPlace = note.location !== null;
      if (followsPlace || hasPlace) out.push(10);
      writeLabeled(note, Kind0.Note, noteLabelLabel(label), hasColors, out);
      followsPlace = hasPlace;
    }
    separator = message.notes.length === 0 ? letters("\n") : letters("\n\n");
  }
}
