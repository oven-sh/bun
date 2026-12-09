"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isAsciiLetter } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { atomicU32Default } from "../../common/answers.ts";
import { Kind } from "../../format/markdown/ast.ts";
import type { Cx, Report as ContextReport } from "../context.ts";
import { type Fix, fixerReplace } from "../fix.ts";
import { type Document, type Loc, type Node, type OutOfRange, ThrownOutOfRange } from "./document.ts";
import type { Message } from "../rule.ts";
import type { File } from "../runner.ts";
import { Position, Span } from "../span.ts";

/** A set of node kinds. */
type Kinds = u64;

export const KINDS_ALL: Kinds = 0xffffffffffffffffn;

/** `heading, paragraph, tableCell` */
export const KINDS_WITH_TEXT: Kinds = kindsOf([Kind.Heading, Kind.Paragraph, Kind.TableCell]);

/** The kinds that never appear inside a heading, a paragraph or a table cell. */
const KINDS_BLOCKS: Kinds = kindsOf([
  Kind.Root,
  Kind.FrontMatter,
  Kind.Paragraph,
  Kind.Heading,
  Kind.ThematicBreak,
  Kind.Blockquote,
  Kind.List,
  Kind.ListItem,
  Kind.Code,
  Kind.Definition,
  Kind.FootnoteDefinition,
  Kind.Table,
  Kind.TableRow,
  Kind.TableCell,
  Kind.Math,
]);

export function kindsOf(kinds: Lasting<Kind[]>): Kinds {
  "use inline";
  let bits: u64 = 0n;
  let at: usize = 0;
  while (at < kinds.length) {
    bits |= wrapU64(1n << u64(kinds[at]));
    at++;
  }
  return bits;
}

function kindsHas(self: Kinds, kind: Kind): boolean {
  "use inline";
  return (self & wrapU64(1n << u64(kind))) !== 0n;
}

/** The part of a selector before its last component, which determines which ancestors the node needs. */
export const enum Within {
  Anything,
  /** `heading ..` */
  Heading,
  /** `:matches(heading, paragraph, tableCell) ..` */
  NodeWithText,
  /** `:matches(heading, paragraph, tableCell) > ..` */
  ChildOfNodeWithText,
}

/** A selector that a rule listens on. */
export class Listener implements Value {
  constructor(
    /** The node kinds that the selector's last component matches. */
    readonly kinds: Kinds,
    readonly within: Within,
    readonly isExit: boolean,
    /**
     * True if the selector isn't just a type name. On the same node, ESLint calls such listeners after the plain type
     * names.
     */
    readonly isComplexSelector: boolean,
  ) {}

  withWithin(value: Within): Listener {
    "use inline";
    return new Listener(this.kinds, /* within */ value, this.isExit, this.isComplexSelector);
  }

  /** `selector` is copied from upstream verbatim. */
  static new(selector: string, kinds: Kinds): Listener {
    const isExit =
      selector.length >= 5 &&
      selector.charCodeAt(selector.length - 5) === ch(":") &&
      selector.charCodeAt(selector.length - 4) === ch("e") &&
      selector.charCodeAt(selector.length - 3) === ch("x") &&
      selector.charCodeAt(selector.length - 2) === ch("i") &&
      selector.charCodeAt(selector.length - 1) === ch("t");
    let isComplexSelector: boolean = false;
    let at: usize = 0;
    while (at < selector.length - (isExit ? 5 : 0)) {
      isComplexSelector ||= !isAsciiLetter(selector.charCodeAt(at));
      at++;
    }
    return new Listener(kinds, Within.Anything, isExit, isComplexSelector);
  }

  within2(within: Within): Listener {
    "use inline";
    let self: Listener = this;
    self = self.withWithin(within);
    return self;
  }
}

class Report implements Value {
  constructor(
    public message: Message,
    readonly data: Inline<Pinned<Vec<[string, Pinned<Buf>]>>>,
    public start: Loc,
    public end: Loc,
    public fix: [Span, Pinned<Buf>] | null,
  ) {}

  moved(): Report {
    return new Report(this.message, this.data.moved(), this.start, this.end, this.fix);
  }

  become(this: Pinned<Report>, other: Report): void {
    this.message = other.message;
    this.data.become(other.data);
    this.start = other.start;
    this.end = other.end;
    this.fix = other.fix;
  }

  /** `fixer.replaceTextRange(span, text)` */
  withFix(this: Pinned<Report>, span: Span, text: Bytes): void {
    this.fix = [span, Buf.of(text)];
  }

  /** `fixer.replaceTextRange(span, text)` */
  withFixBuf(this: Pinned<Report>, span: Span, text: Pinned<Buf>): void {
    this.fix = [span, text];
  }
}

/** A rule's `context`. */
export class Context implements Value {
  constructor(
    readonly document: Pinned<Document>,
    readonly reports: Inline<Pinned<Records<Report>>>,
  ) {}

  /** `context.report({ loc: { start, end }, messageId, data })` */
  report(this: Pinned<Context>, given: [Loc, Loc], message: Message, data: Lasting<[string, Bytes][]>): Pinned<Report> {
    const [start, end] = given;
    const all = pinned(new Vec<[string, Pinned<Buf>]>());
    all.reserve(data.length);
    for (const item of data) all.push([item[0], Buf.of(item[1])]);
    this.reports.push(new Report(message, /* data */ all.moved(), start, end, /* fix */ null));
    const last = this.reports.length - 1;
    return this.reports.room[last];
  }

  /** `context.report({ node, .. })`, `context.report({ loc: node.position, .. })` */
  reportNode(this: Pinned<Context>, node: Node, message: Message, data: Lasting<[string, Bytes][]>): Pinned<Report> {
    "use inline";
    return this.report([node.start(), node.end()], message, data);
  }

  /** `{ start: sourceCode.getLocFromIndex(start), end: sourceCode.getLocFromIndex(end) }` */
  locs(this: Pinned<Context>, start: i64, end: i64): [Loc, Loc] | ThrownOutOfRange {
    "use inline";
    const result = this.document.locFromIndex(start);
    if (result instanceof ThrownOutOfRange) return result;
    const locFromIndex = this.document.locFromIndex(end);
    if (locFromIndex instanceof ThrownOutOfRange) return locFromIndex;
    return [result, locFromIndex];
  }

  /** The byte span of an index range. */
  span(this: Pinned<Context>, start: i64, end: i64): Span {
    "use inline";
    return Span.new(this.document.offsetOf(start), this.document.offsetOf(end));
  }
}

/** ESLint's column -1 becomes `u32::MAX` in a `Position`. */
function positionOf(loc: Loc): Position {
  "use inline";
  return new Position(int(loc.line & 0xffffffffn), int(wrapI64(loc.column - 1n) & 0xffffffffn));
}

/** The part of `walk` that runs once a rule has reported. It doesn't depend on the rule. */
function submit(
  reportAt: (a: Span, b: Message) => Pinned<ContextReport>,
  document: Pinned<Document>,
  reports: Pinned<Records<Report>>,
  node: Node,
  given: [boolean, boolean],
): void {
  "use cold";
  const [isExit, isComplexSelector] = given;
  const kind = node.kind();
  for (const item of reports.drainFrom(0)) {
    const start = document.offsetAt(item.start);
    const end = document.offsetAt(item.end);
    const span = Span.new(start ?? node.span().start, end ?? start ?? node.span().start);
    let report = reportAt(span, item.message);
    let reportLives = true;
    try {
      const bufs = item.data.all();
      for (const [name, value] of bufs) {
        reportLives = false;
        const next = pinned(report.data<Pinned<Buf>>(name, value));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      if (start === null) {
        reportLives = false;
        const next = pinned(report.startAt(positionOf(item.start)));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      if (end === null) {
        reportLives = false;
        const next = pinned(report.endAt(positionOf(item.end)));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      let report2: Pinned<ContextReport>;
      if (kind === Kind.Root && isExit) {
        reportLives = false;
        report2 = report.atTheEnd();
      } else if (isExit) {
        reportLives = false;
        report2 = report.listenedOn(node.span()).onExit(true);
      } else if (!isExit && isComplexSelector) {
        reportLives = false;
        report2 = report.listenedOn(node.span()).bySelector();
      } else {
        reportLives = false;
        report2 = pinned(report.listenedOn(node.span()));
      }
      if (reportLives) report.drop();
      report = report2;
      reportLives = true;
      const fix = item.fix;
      if (fix !== null) {
        const [span, text] = fix;
        reportLives = false;
        const next = pinned(report.fix((fixer: File): Pinned<Fix> => fixerReplace<Span, Pinned<Buf>>(fixer, span, text)));
        if (reportLives) report.drop();
        report = next;
        reportLives = true;
      }
      reportLives = false;
      report.drop();
    } finally {
      if (reportLives) report.drop();
    }
  }
}

function outOfRange(error: OutOfRange): string {
  "use cold";
  return `Index out of range (requested index ${error.index}, but source text has length ${error.length}).`;
}

/** Walks the tree in ESLint's order and calls `rule` for every node that one of its selectors matches. */
export function walk<
  R extends { on(given: usize, node: Node, given2: true, cx: Pinned<Context>): true | ThrownOutOfRange },
  RClass extends { readonly LISTENERS: Lasting<Listener[]> },
>(rule: R, cx: Pinned<Cx<R, Pinned<Document>>>, classOfR: RClass): void {
  const document = cx.state;
  const context = pinned(new Context(document, new Records<Report>()));
  // True if a listener can match a node inside a heading, a paragraph or a table cell.
  let looks: boolean = false;
  let at: usize = 0;
  while (at < classOfR.LISTENERS.length) {
    looks ||= (classOfR.LISTENERS[at].kinds & wrapU64(~KINDS_BLOCKS)) !== 0n;
    at++;
  }
  // How many ancestors of the current node are headings, and how many are headings, paragraphs or table cells.
  let headings: u32 = 0;
  let withText: u32 = 0;
  const call = (isExit: boolean, node: Node, headings: u32, withText: u32): boolean => {
    const kind = node.kind();
    const all = classOfR.LISTENERS;
    for (let index = 0; index < all.length; index++) {
      const listener = all[index];
      let isMatch2: boolean = listener.isExit === isExit && kindsHas(listener.kinds, kind);
      if (isMatch2) {
        switch (listener.within) {
          case Within.Anything:
            isMatch2 = true;
            break;
          case Within.Heading:
            isMatch2 = headings > 0;
            break;
          case Within.NodeWithText:
            isMatch2 = withText > 0;
            break;
          default: {
            const parent = node.parent();
            isMatch2 = parent !== null && kindsHas(KINDS_WITH_TEXT, parent.kind());
            break;
          }
        }
      }
      if (!isMatch2) continue;
      const thrown = rule.on(index, node, true, context);
      if (context.reports.length !== 0)
        submit((span, message) => pinned(cx.report(span, message)), document, context.reports, node, [isExit, listener.isComplexSelector]);
      if (thrown instanceof ThrownOutOfRange) {
        const error = thrown.error;
        cx.throw(node.span(), "RangeError", outOfRange(error));
        return false;
      }
    }
    return true;
  };
  let node = document.root();
  for (;;) {
    const kind = node.kind();
    if (!call(false, node, headings, withText)) return;
    const child = looks || !kindsHas(KINDS_WITH_TEXT, kind) ? node.firstChild() : null;
    if (child !== null) {
      headings = (headings + bitOf(kind === Kind.Heading)) >>> 0;
      withText = (withText + bitOf(kindsHas(KINDS_WITH_TEXT, kind))) >>> 0;
      node = child;
      continue;
    }
    for (;;) {
      if (!call(true, node, headings, withText)) return;
      const next = node.next();
      if (next !== null) {
        node = next;
        break;
      }
      const parent = node.parent();
      if (parent === null) return;
      const more = bitOf(parent.kind() === Kind.Heading);
      headings = (headings - more) >>> 0;
      const more2 = bitOf(kindsHas(KINDS_WITH_TEXT, parent.kind()));
      withText = (withText - more2) >>> 0;
      node = parent;
    }
  }
}

/** Walks the tree in ESLint's order and calls `rule` for every node that one of its selectors matches. */
export function walk3<
  R extends { on(listener: usize, node: Node, lastDepth: Ref<u32>, cx: Pinned<Context>): true | ThrownOutOfRange },
  RClass extends { readonly LISTENERS: Lasting<Listener[]> },
>(rule: R, cx: Pinned<Cx<R, Pinned<Document>>>, classOfR: RClass): void {
  const document = cx.state;
  let seen: u32 = atomicU32Default();
  const context = pinned(new Context(document, new Records<Report>()));
  // True if a listener can match a node inside a heading, a paragraph or a table cell.
  let looks: boolean = false;
  let at: usize = 0;
  while (at < classOfR.LISTENERS.length) {
    looks ||= (classOfR.LISTENERS[at].kinds & wrapU64(~KINDS_BLOCKS)) !== 0n;
    at++;
  }
  // How many ancestors of the current node are headings, and how many are headings, paragraphs or table cells.
  let headings: u32 = 0;
  let withText: u32 = 0;
  const call = (isExit: boolean, node: Node, headings: u32, withText: u32): boolean => {
    const kind = node.kind();
    const all = classOfR.LISTENERS;
    for (let index = 0; index < all.length; index++) {
      const listener = all[index];
      let isMatch2: boolean = listener.isExit === isExit && kindsHas(listener.kinds, kind);
      if (isMatch2) {
        switch (listener.within) {
          case Within.Anything:
            isMatch2 = true;
            break;
          case Within.Heading:
            isMatch2 = headings > 0;
            break;
          case Within.NodeWithText:
            isMatch2 = withText > 0;
            break;
          default: {
            const parent = node.parent();
            isMatch2 = parent !== null && kindsHas(KINDS_WITH_TEXT, parent.kind());
            break;
          }
        }
      }
      if (!isMatch2) continue;
      let thrown: true | ThrownOutOfRange;
      {
        const ref = new Ref<u32>(seen);
        const on = rule.on(index, node, ref, context);
        seen = ref.value;
        thrown = on;
      }
      if (context.reports.length !== 0)
        submit((span, message) => pinned(cx.report(span, message)), document, context.reports, node, [isExit, listener.isComplexSelector]);
      if (thrown instanceof ThrownOutOfRange) {
        const error = thrown.error;
        cx.throw(node.span(), "RangeError", outOfRange(error));
        return false;
      }
    }
    return true;
  };
  let node = document.root();
  for (;;) {
    const kind = node.kind();
    if (!call(false, node, headings, withText)) return;
    const child = looks || !kindsHas(KINDS_WITH_TEXT, kind) ? node.firstChild() : null;
    if (child !== null) {
      headings = (headings + bitOf(kind === Kind.Heading)) >>> 0;
      withText = (withText + bitOf(kindsHas(KINDS_WITH_TEXT, kind))) >>> 0;
      node = child;
      continue;
    }
    for (;;) {
      if (!call(true, node, headings, withText)) return;
      const next = node.next();
      if (next !== null) {
        node = next;
        break;
      }
      const parent = node.parent();
      if (parent === null) return;
      const more = bitOf(parent.kind() === Kind.Heading);
      headings = (headings - more) >>> 0;
      const more2 = bitOf(kindsHas(KINDS_WITH_TEXT, parent.kind()));
      withText = (withText - more2) >>> 0;
      node = parent;
    }
  }
}

/** Walks the tree in ESLint's order and calls `rule` for every node that one of its selectors matches. */
export function walk2<
  R extends { on(listener: usize, node: Node, state: Pinned<U>, cx: Pinned<Context>): true | ThrownOutOfRange },
  RClass extends { readonly LISTENERS: Lasting<Listener[]> },
  U,
>(rule: R, cx: Pinned<Cx<R, Pinned<Document>>>, classOfR: RClass, default2: () => Pinned<U>): void {
  const document = cx.state;
  const seen = default2();
  const context = pinned(new Context(document, new Records<Report>()));
  // True if a listener can match a node inside a heading, a paragraph or a table cell.
  let looks: boolean = false;
  let at: usize = 0;
  while (at < classOfR.LISTENERS.length) {
    looks ||= (classOfR.LISTENERS[at].kinds & wrapU64(~KINDS_BLOCKS)) !== 0n;
    at++;
  }
  // How many ancestors of the current node are headings, and how many are headings, paragraphs or table cells.
  let headings: u32 = 0;
  let withText: u32 = 0;
  const call = (isExit: boolean, node: Node, headings: u32, withText: u32): boolean => {
    const kind = node.kind();
    const all = classOfR.LISTENERS;
    for (let index = 0; index < all.length; index++) {
      const listener = all[index];
      let isMatch2: boolean = listener.isExit === isExit && kindsHas(listener.kinds, kind);
      if (isMatch2) {
        switch (listener.within) {
          case Within.Anything:
            isMatch2 = true;
            break;
          case Within.Heading:
            isMatch2 = headings > 0;
            break;
          case Within.NodeWithText:
            isMatch2 = withText > 0;
            break;
          default: {
            const parent = node.parent();
            isMatch2 = parent !== null && kindsHas(KINDS_WITH_TEXT, parent.kind());
            break;
          }
        }
      }
      if (!isMatch2) continue;
      const thrown = rule.on(index, node, seen, context);
      if (context.reports.length !== 0)
        submit((span, message) => pinned(cx.report(span, message)), document, context.reports, node, [isExit, listener.isComplexSelector]);
      if (thrown instanceof ThrownOutOfRange) {
        const error = thrown.error;
        cx.throw(node.span(), "RangeError", outOfRange(error));
        return false;
      }
    }
    return true;
  };
  let node = document.root();
  for (;;) {
    const kind = node.kind();
    if (!call(false, node, headings, withText)) return;
    const child = looks || !kindsHas(KINDS_WITH_TEXT, kind) ? node.firstChild() : null;
    if (child !== null) {
      headings = (headings + bitOf(kind === Kind.Heading)) >>> 0;
      withText = (withText + bitOf(kindsHas(KINDS_WITH_TEXT, kind))) >>> 0;
      node = child;
      continue;
    }
    for (;;) {
      if (!call(true, node, headings, withText)) return;
      const next = node.next();
      if (next !== null) {
        node = next;
        break;
      }
      const parent = node.parent();
      if (parent === null) return;
      const more = bitOf(parent.kind() === Kind.Heading);
      headings = (headings - more) >>> 0;
      const more2 = bitOf(kindsHas(KINDS_WITH_TEXT, parent.kind()));
      withText = (withText - more2) >>> 0;
      node = parent;
    }
  }
}
