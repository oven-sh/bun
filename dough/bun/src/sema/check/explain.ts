"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame, kept } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch } from "dough";
import { Reported, Spans, atoms, checkerHir, toValidUtf8 } from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { SemaAtom } from "../atom.ts";
import type { DiagnosticClass } from "./aot/diagnostic-class.ts";
import type { DiagnosticSubject } from "./aot/diagnostic-subject.ts";
import type { Checker } from "./flow.ts";
import { Category, format, message } from "../messages.ts";
import type { FileId } from "../program.ts";

/** One line of a `DiagnosticMessageChain`. */
export class Line implements Value {
  constructor(
    readonly code: u32,
    readonly args: Lasting<Bytes[]>,
    /** Indentation level relative to the first line, which is at 0. */
    readonly level: u32,
  ) {}

  withArgs(value: Lasting<Bytes[]>): Line {
    "use inline";
    return new Line(this.code, value, this.level);
  }

  withLevel(value: u32): Line {
    "use inline";
    return new Line(this.code, this.args, value);
  }
}

/**
 * Placeholder location for items without one: chain lines, and related information that has no
 * location.
 */
export const NOWHERE: [FileId, u32, u32] = [0xffffffff, 0, 0];

/**
 * Sentinel for the end of an error with an empty span. TypeScript reports such errors on missing
 * nodes and at bare positions.
 */
export const NO_LENGTH: u32 = 0xffffffff;

/**
 * Appends `lines` to `chain`, nesting each under the last line one level up. The first line is at
 * level 1.
 */
export function addLines(chain: Pinned<Records<Reported>>, lines: Pinned<Vec<Line>>): void {
  for (const line of lines.all()) {
    let under = chain;
    const end = line.level;
    for (let i = 1; i < end; i++) {
      if (under.length === 0) break;
      const last = under.length - 1;
      if (under.length === 0) unreachable();
      under = under.room[last].messageChain;
    }
    under.push(Reported.new(NOWHERE, line.code, line.args));
  }
}

/** One entry of a diagnostic's `MessageChain`. */
export class MessageChain implements Value {
  constructor(
    readonly code: u32,
    readonly args: Lasting<Bytes[]>,
    readonly messageChain: Pinned<Vec<MessageChain>>,
  ) {}

  clone(): MessageChain {
    return new MessageChain(
      this.code,
      this.args.map(x => kept(x)),
      vecOf(this.messageChain.all().map(x => x.clone())),
    );
  }

  equals(messageChain: MessageChain): boolean {
    return (
      this.code === messageChain.code &&
      isSameList(this.args, messageChain.args, (x, y) => isSame(x, y)) &&
      isSameList(this.messageChain.all(), messageChain.messageChain.all(), (x, y) => x.equals(y))
    );
  }

  static fromReported(chain: Pinned<Records<Reported>>): Vec<MessageChain> {
    const all = chain.all();
    const vec = pinned(new Vec<MessageChain>());
    vec.reserve(all.length);
    for (const item of all) vec.push(new MessageChain(item.code, item.args, MessageChain.fromReported(item.messageChain.moved())));
    return vec.moved();
  }

  /** `flattenDiagnosticMessageChain` */
  flatten(text: Pinned<Buf>, level: usize): void {
    text.push(10);
    const count = 2 * level;
    for (let i = 0; i < count; i++) text.push(ch(" "));
    const category = message(this.code);
    const template = category !== null ? category[1] : "";
    format(text, template, this.args);
    for (const child of this.messageChain.all()) child.flatten(text, level + 1);
  }
}

/** Related information formatted for display. */
export class RelatedExplained implements Value {
  constructor(
    public at: [FileId, u32, u32] | null,
    public code: u32,
    public category: Category,
    readonly text: Inline<Pinned<Buf>>,
    public args: Lasting<Bytes[]>,
    readonly messageChain: Inline<Pinned<Vec<MessageChain>>>,
  ) {}

  moved(): RelatedExplained {
    return new RelatedExplained(this.at, this.code, this.category, this.text.moved(), this.args, this.messageChain.moved());
  }

  become(this: Pinned<RelatedExplained>, other: RelatedExplained): void {
    this.at = other.at;
    this.code = other.code;
    this.category = other.category;
    this.text.become(other.text);
    this.args = other.args;
    this.messageChain.become(other.messageChain);
  }
}

/** A diagnostic formatted for display. */
export class Explained implements Value {
  constructor(
    public start: u32,
    public end: u32,
    public code: u32,
    public category: Category,
    /** The message's lines. Each line after the first is indented two spaces per level. */
    readonly text: Inline<Pinned<Buf>>,
    /** The arguments `text` was formatted from. `CompareDiagnostics` compares them. */
    public args: Lasting<Bytes[]>,
    readonly messageChain: Inline<Pinned<Vec<MessageChain>>>,
    readonly related: Inline<Pinned<Records<RelatedExplained>>>,
    public class_: DiagnosticClass,
    public subject: DiagnosticSubject,
  ) {}

  moved(): Explained {
    return new Explained(
      this.start,
      this.end,
      this.code,
      this.category,
      this.text.moved(),
      this.args,
      this.messageChain.moved(),
      this.related.moved(),
      this.class_,
      this.subject,
    );
  }

  become(this: Pinned<Explained>, other: Explained): void {
    this.start = other.start;
    this.end = other.end;
    this.code = other.code;
    this.category = other.category;
    this.text.become(other.text);
    this.args = other.args;
    this.messageChain.become(other.messageChain);
    this.related.become(other.related);
    this.class_ = other.class_;
    this.subject = other.subject;
  }

  /** Formats `d` for display. */
  static new(d: Pinned<Reported>): Explained {
    // `WriteFlattenedDiagnosticMessage`. Also returns `d`'s chain.
    const { class_, subject } = d;
    const [category, text, messageChain]: [Category, Pinned<Buf>, Pinned<Vec<MessageChain>>] = reported(d, Category.Error);
    const { start: x, end: x2, code: x3 } = d;
    const x4 = d.isSuggestion ? Category.Suggestion : category;
    const args = d.args;
    const all = d.relatedInformation.all();
    const records = pinned(new Records<RelatedExplained>());
    records.reserve(all.length);
    for (const item of all) {
      const [category, text, messageChain2]: [Category, Pinned<Buf>, Pinned<Vec<MessageChain>>] = reported(item, Category.Message);
      let end: u32;
      if (item.end === NO_LENGTH) {
        end = item.start;
      } else {
        const end2 = item.end;
        end = end2;
      }
      const at = item.file;
      const at2 = item.start;
      records.push(
        new RelatedExplained(
          item.file !== NOWHERE[0] ? [at, at2, end] : null,
          item.code,
          category,
          text.moved(),
          item.args,
          messageChain2.moved(),
        ),
      );
    }
    return new Explained(
      /* start */ x,
      /* end */ x2,
      /* code */ x3,
      /* category */ x4,
      text.moved(),
      args,
      messageChain.moved(),
      /* related */ records.moved(),
      class_,
      subject,
    );
  }
}

/** True if `GetSuggestionDiagnostics` results are reported too. */
export function capturesSuggestions(self: Checker): boolean {
  return self.files.options.capturesSuggestions;
}

/** Returns `name`'s text for use in a message. */
export function atomText(self: Checker, name: SemaAtom): Buf {
  return Buf.of(atoms(self).bytes(name));
}

/** Returns `file`'s source text from `start` to `end`. */
export function sourceText(self: Checker, file: FileId, start: u32, end: u32): Buf {
  const text = checkerHir(self, file).text;
  const end2 = Math.min(end, cowDeref_U8s(text).length);
  return Buf.of(cut(cowDeref_U8s(text), Math.min(start, end2), end2));
}

/** Computes `d`'s end if it isn't set yet. */
export function resolveSpanEnd(self: Checker, d: Pinned<Reported>): void {
  d.wasBare = d.isBare();
  d.end = Spans.of(checkerHir(self, d.file)).diagnosticEnd(d.start, d.end);
}

function reported(d: Pinned<Reported>, defaultCategory: Category): [Category, Pinned<Buf>, Pinned<Vec<MessageChain>>] {
  const [category, template]: [Category, string] = message(d.code) ?? [defaultCategory, "Unknown error."];
  const text = pinned(new Buf());
  format(text, template, d.args);
  const messageChain = pinned(MessageChain.fromReported(pinned(d.messageChain.taken())));
  for (const chain of messageChain.all()) chain.flatten(text, 1);
  return [category, toValidUtf8(text), messageChain];
}
