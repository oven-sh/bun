"use on demand";
"use among threads";
import { Buf, stripSuffix, trimAsciiEnd } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut } from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { RangeLeft, Vec, pinned } from "../../../rust/vec.ts";
import { addressOfBytes, ch, subarray, u64 } from "dough";
import {
  FillBuilder,
  Indent,
  JoinBuilder,
  JoinNodesBuilder,
  Line,
  LineEnding,
  PrinterBuffers,
  PrinterOptions,
  ThrownPrintError,
  binaryLeftOrRightSideFmt,
  buildersSpace as space,
  chainMemberFmt,
  commentFmt,
  enumMemberFmt,
  exportSpecFmt,
  exprFmt,
  flavorIsOxfmt,
  formatDanglingCommentsFmt,
  formatLeadingCommentsFmt,
  formatTrailingCommasFmt,
  formatTrailingCommentsFmt,
  hardLineBreak,
  importSpecFmt,
  lineBreakSearchStopsAtComma,
  memberFmt,
  oddBlocksIsPlain,
  oddBlocksMark,
  operandFmt,
  paramFmt,
  patElemFmt,
  patFmt,
  print,
  propFmt,
  softLineBreakOrSpace,
  stmtFmt,
  stringWidthAs,
  tupleElemFmt,
  typeNodeFmt,
  typeParamFmt,
  varDeclFmt,
  withoutUnicodeEscapes,
} from "../../ahead.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { ThrownFormatError } from "../index.ts";
import type { FormatWith, Space, Writes } from "./builders.ts";
import { Tracker } from "./document.ts";
import {
  BestFitting,
  type CursorMark,
  FLAT_FLAGS_EXPANDS,
  Fallback,
  Flat,
  Group as IrElementGroup,
  type GroupId,
  GroupMode,
  Interned,
  LINE_MODE_ALL,
  LineMode,
  OfElementInterned,
  PrintMode,
  Skip,
  type Tag,
  TagKind,
  Text,
  type TextWidth,
  equalsTag,
  flatFlagsHas,
  flatFlagsWith,
  groupModeIsFlat,
  lineModeWillBreak,
  newGroupId,
  tagIsStart,
  textWidthFromJavascript,
  textWidthIsMultiline,
  textWidthIsOneString,
  textWidthSingle,
} from "./element.ts";
import type { Comments } from "../js/comments.ts";
import type { JsFormatContext } from "../js/context.ts";
import type { BinaryLeftOrRightSide } from "../js/print/binary-like-expression.ts";
import { sourceTextGetLinesBefore } from "../js/source-text.ts";
import type { FormatDanglingComments, FormatLeadingComments, FormatTrailingComments } from "../js/trivia.ts";
import type { WithSpan } from "../js/utils/assignment-like.ts";
import type { Operand } from "../js/utils/experimental-ternary.ts";
import type { ChainMember } from "../js/utils/member-chain/chain-member.ts";
import type { Flavor, FormatOptions, FormatTrailingCommas } from "../options.ts";
import { CommentsComment } from "../../lint/ast/comments.ts";
import { EnumMember, ExportSpec, ImportSpec, Member, Param, Prop, TypeParam } from "../../lint/ast/decl.ts";
import { Expr } from "../../lint/ast/expr.ts";
import { Pat, PatElem } from "../../lint/ast/pat.ts";
import { Stmt, VarDecl } from "../../lint/ast/stmt.ts";
import { TupleElem, TypeNode } from "../../lint/ast/ty.ts";
import type { File } from "../../lint/runner.ts";
import type { Span } from "../../lint/span.ts";
import { Token } from "../../model/format/ir/element.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

export abstract class Format {
  abstract fmt(a: Pinned<IrFormatterFormatter>): void;
  abstract asIndentedLine(): LineMode | null;
}

export function formatFormatFmt(self: Format, other: Pinned<IrFormatterFormatter>): void {
  self.fmt(other);
}

export function equalsFormatElement(formatElement: FormatElement, formatElement2: FormatElement): boolean {
  switch (formatElement.kind) {
    case FormatElementKind.Nop:
      return formatElement2.kind === FormatElementKind.Nop;
    case FormatElementKind.Skip:
      return formatElement2.kind === FormatElementKind.Skip && formatElement.value.equals(formatElement2.value);
    case FormatElementKind.Space:
      return formatElement2.kind === FormatElementKind.Space;
    case FormatElementKind.Line:
      return formatElement2.kind === FormatElementKind.Line && formatElement.value === formatElement2.value;
    case FormatElementKind.IndentedLineGroup:
      return formatElement2.kind === FormatElementKind.IndentedLineGroup && formatElement.value === formatElement2.value;
    case FormatElementKind.ExpandParent:
      return formatElement2.kind === FormatElementKind.ExpandParent;
    case FormatElementKind.Token:
      return formatElement2.kind === FormatElementKind.Token && formatElement.value.equals(formatElement2.value);
    case FormatElementKind.TokenIfBreaks:
      return formatElement2.kind === FormatElementKind.TokenIfBreaks && formatElement.value.equals(formatElement2.value);
    case FormatElementKind.SourceText:
      return formatElement2.kind === FormatElementKind.SourceText && formatElement.value.equals(formatElement2.value);
    case FormatElementKind.OwnedText:
      return formatElement2.kind === FormatElementKind.OwnedText && formatElement.value.equals(formatElement2.value);
    case FormatElementKind.LineSuffixBoundary:
      return formatElement2.kind === FormatElementKind.LineSuffixBoundary;
    case FormatElementKind.Interned:
      return formatElement2.kind === FormatElementKind.Interned && formatElement.value.equals(formatElement2.value);
    case FormatElementKind.BestFitting:
      return formatElement2.kind === FormatElementKind.BestFitting && formatElement.value.equals(formatElement2.value);
    case FormatElementKind.Cursor:
      return formatElement2.kind === FormatElementKind.Cursor && formatElement.value === formatElement2.value;
    case FormatElementKind.Tag:
      return formatElement2.kind === FormatElementKind.Tag && equalsTag(formatElement.value, formatElement2.value);
  }
}

export function formatFmt<T extends FormatFmt>(self: T, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  if (self === null) return;
  if (Array.isArray(self)) {
    for (const part of self) formatFmt(part, f);
    return;
  }
  if (self instanceof Stmt) return stmtFmt(self, f);
  if (self instanceof Member) return memberFmt(self, f);
  if (self instanceof Expr) return exprFmt(self, f);
  if (self instanceof TypeNode) return typeNodeFmt(self, f);
  if (self instanceof Pat) return patFmt(self, f);
  if (self instanceof Format) return formatFormatFmt(self, f);
  if (self instanceof Param) return paramFmt(self, f);
  if (typeof self === "number") return formatTrailingCommasFmt(self, f);
  if (self instanceof VarDecl) return varDeclFmt(self, f);
  if (typeof self === "string") return strFmtFormat(self, f);
  if (self instanceof CommentsComment) return commentFmt(self, f);
  if (self instanceof TypeParam) return typeParamFmt(self, f);
  if (self instanceof ExportSpec) return exportSpecFmt(self, f);
  if (self instanceof ImportSpec) return importSpecFmt(self, f);
  if (self instanceof EnumMember) return enumMemberFmt(self, f);
  if (self instanceof Prop) return propFmt(self, f);
  if (self instanceof PatElem) return patElemFmt(self, f);
  if (self instanceof TupleElem) return tupleElemFmt(self, f);
  if ("isBinaryLeftOrRightSide" in self) return binaryLeftOrRightSideFmt(self, f);
  if ("isChainMember" in self) return chainMemberFmt(self, f);
  if ("isFormatLeadingComments" in self) return formatLeadingCommentsFmt(self, f);
  if ("isFormatTrailingComments" in self) return formatTrailingCommentsFmt(self, f);
  if ("isFormatDanglingComments" in self) return formatDanglingCommentsFmt(self, f);
  if ("isConditionalOperand" in self) return operandFmt(self, f);
  return self.fmt(f);
}

export type FormatFmt =
  | null
  | FormatFmt[]
  | Stmt
  | Member
  | Expr
  | TypeNode
  | Pat
  | Format
  | Param
  | FormatTrailingCommas
  | VarDecl
  | string
  | CommentsComment
  | TypeParam
  | ExportSpec
  | ImportSpec
  | EnumMember
  | Prop
  | PatElem
  | TupleElem
  | BinaryLeftOrRightSide
  | ChainMember
  | FormatLeadingComments
  | FormatTrailingComments
  | FormatDanglingComments
  | Operand
  | { fmt(f: Pinned<IrFormatterFormatter>): void };

export function formatAsLine<T extends FormatAsLine>(self: T): LineMode | null {
  "use inline";
  if (self instanceof Line) return self.asLine();
  return asLine(self);
}

export type FormatAsLine = unknown;

export function formatAsIndentedLine<T extends FormatAsIndentedLine>(self: T): LineMode | null {
  "use inline";
  if (self instanceof Indent) return self.asIndentedLine();
  return asIndentedLine(self);
}

export type FormatAsIndentedLine = unknown;

export function formatAsToken<T extends FormatAsToken>(self: T): string | null {
  "use inline";
  if (typeof self === "string") return strAsToken(self);
  return FormatAsToken_26(self);
}

export type FormatAsToken = unknown;

/** One after the other */
export function write<A extends FormatFmt[]>(f: Pinned<IrFormatterFormatter>, ...parts: A): void {
  "use inline";
  for (const part of parts) formatFmt(part, f);
}

export const enum FormatElementKind {
  /**
   * A no-op left in the slot reserved for a start tag that turned out not to be needed. See
   * `Formatter.reserveTag`.
   */
  Nop,
  /**
   * The next `len` elements aren't part of the enclosing content, so readers skip them. They're captured content
   * that an `Interned` points to, left where it was written. See `Formatter.capture`.
   */
  Skip,
  /** A space, unless it would end up at the start or at the end of a line. */
  Space,
  Line,
  /**
   * Shorthand for a group with this id that contains an indent that contains a `LineMode.SoftOrSpace`. It breaks,
   * and indents the next line one more level, if what follows doesn't fit on the line.
   */
  IndentedLineGroup,
  /** Forces the enclosing groups to break. */
  ExpandParent,
  /** A keyword or punctuator: ASCII, no line breaks or tabs. */
  Token,
  /**
   * A token that's only printed if the enclosing group breaks. Shorthand for a `FormatElement.Token` in a
   * `Tag.StartConditionalContent` for `PrintMode.Expanded` without a group id.
   */
  TokenIfBreaks,
  /** A range of the source text. */
  SourceText,
  /** A range of the formatter's text buffer. */
  OwnedText,
  /** Line suffixes can't move past this. Any pending ones are printed here, followed by a line break. */
  LineSuffixBoundary,
  /** Content that's stored once and can be written any number of times. */
  Interned,
  /** Several ways to write the same thing. The printer picks the first that fits. */
  BestFitting,
  /** Prettier's `cursor`. The printer records its offset in the output. It has no width and doesn't affect layout. */
  Cursor,
  Tag,
}
export type FormatElement =
  | { readonly kind: FormatElementKind.Nop }
  | { readonly kind: FormatElementKind.Skip; readonly value: Skip }
  | { readonly kind: FormatElementKind.Space }
  | { readonly kind: FormatElementKind.Line; readonly value: LineMode }
  | { readonly kind: FormatElementKind.IndentedLineGroup; readonly value: GroupId }
  | { readonly kind: FormatElementKind.ExpandParent }
  | { readonly kind: FormatElementKind.Token; readonly value: Token }
  | { readonly kind: FormatElementKind.TokenIfBreaks; readonly value: Token }
  | { readonly kind: FormatElementKind.SourceText; readonly value: Text }
  | { readonly kind: FormatElementKind.OwnedText; readonly value: Text }
  | { readonly kind: FormatElementKind.LineSuffixBoundary }
  | { readonly kind: FormatElementKind.Interned; readonly value: Interned }
  | { readonly kind: FormatElementKind.BestFitting; readonly value: BestFitting }
  | { readonly kind: FormatElementKind.Cursor; readonly value: CursorMark }
  | { readonly kind: FormatElementKind.Tag; readonly value: Tag };

/** Returns the text if this is just a keyword or punctuator. */
export function FormatAsToken_26<Self>(self: Self): string | null {
  return null;
}

/** Returns the mode if this is just a line break. */
export function asLine<Self>(self: Self): LineMode | null {
  return null;
}

/** Returns the mode if this is an `indent` that contains only a line break. */
export function asIndentedLine<Self>(self: Self): LineMode | null {
  return null;
}

export function formatterFmt_AstStmtStmt<T_ extends FormatFmt>(self: T_, f: Pinned<IrFormatterFormatter>): void {
  formatFmt(self, f);
}

function strFmtFormat(self: string, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  f.writeToken(self);
}

function strAsToken(self: string): string | null {
  return self;
}

export function argumentsFmt2<A_ extends FormatFmt, B_ extends FormatFmt>(self: [A_, B_], f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  const [A, B] = self;
  formatFmt(A, f);
  formatFmt(B, f);
}

/** The tables that elements index into. */
export class Storage implements Value {
  constructor(
    /** Every element of the document, in the order written. An `Interned` is a range of it. */
    readonly pool: Inline<Pinned<Vec<FormatElement>>>,
    /** A `BestFitting` is a range of this. */
    readonly variants: Inline<Pinned<Vec<Interned>>>,
    /** A `FormatElement.OwnedText` is a range of this. */
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  moved(): Storage {
    return new Storage(this.pool.moved(), this.variants.moved(), this.text.moved());
  }

  become(this: Pinned<Storage>, other: Storage): void {
    this.pool.become(other.pool);
    this.variants.become(other.variants);
    this.text.become(other.text);
  }

  static default(): Storage {
    "use inline";
    return new Storage(new Vec<FormatElement>(), new Vec<Interned>(), new Buf());
  }

  clear(this: Pinned<Storage>): void {
    this.pool.length = 0;
    this.pool.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndLineSuffix } });
    this.pool.push({ kind: FormatElementKind.Line, value: LINE_MODE_ALL[0] });
    this.pool.push({ kind: FormatElementKind.Line, value: LINE_MODE_ALL[1] });
    this.pool.push({ kind: FormatElementKind.Line, value: LINE_MODE_ALL[2] });
    this.pool.push({ kind: FormatElementKind.Line, value: LINE_MODE_ALL[3] });
    this.pool.push({ kind: FormatElementKind.Line, value: LINE_MODE_ALL[4] });
    this.pool.push({ kind: FormatElementKind.Line, value: LINE_MODE_ALL[5] });
    this.pool.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndentWithLine, value: LineMode.SoftOrSpace } });
    this.pool.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
    this.pool.push({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndGroup } });
    this.variants.length = 0;
    this.text.length = 0;
  }

  interned(this: Pinned<Storage>, interned: Interned): Lasting<FormatElement[]> {
    "use inline";
    const [from, to]: [usize, usize] = interned.range();
    return from <= to && to <= this.pool.length ? subarray(this.pool.room, from, to) : [];
  }

  withVariants(this: Pinned<Storage>, bestFitting: BestFitting): Lasting<Interned[]> {
    "use inline";
    const [from, to]: [usize, usize] = bestFitting.range();
    return from <= to && to <= this.variants.length ? subarray(this.variants.room, from, to) : [];
  }

  mostFlat(this: Pinned<Storage>, bestFitting: BestFitting): Lasting<FormatElement[]> {
    const all = this.withVariants(bestFitting);
    if (all.length > 0) {
      const variant = all[0];
      return this.interned(variant);
    }
    return [];
  }

  /**
   * Returns what was recorded about `interned` when it was written: its flat measurements and its
   * `Storage.willBreak` result.
   */
  summaryOf(this: Pinned<Storage>, interned: Interned): [Flat, boolean] {
    const summary = this.summaryOfWhole(interned);
    if (summary !== null) return summary;
    return this.summaryOfPart(interned);
  }

  /** Returns `null` if `interned` is only part of a capture. */
  summaryOfWhole(this: Pinned<Storage>, interned: Interned): [Flat, boolean] | null {
    "use inline";
    let formatElement: FormatElement | null;
    if (interned.start >= 1) {
      const at = interned.start - 1;
      formatElement = at < this.pool.length ? this.pool.room[at] : null;
    } else {
      formatElement = null;
    }
    if (formatElement !== null && formatElement.kind === FormatElementKind.Skip) {
      const skip = formatElement.value;
      if (skip.len === interned.len) return [skip.flat, skip.willBreak];
    }
    return null;
  }

  summaryOfPart(this: Pinned<Storage>, part: Interned): [Flat, boolean] {
    "use cold";
    const flat = new Flat(0, flatFlagsWith(0, FLAT_FLAGS_EXPANDS, this.partExpands(part)));
    return [flat, this.willBreak(this.interned(part))];
  }

  /** True if something in `part` forces the enclosing groups to break. */
  partExpands(this: Pinned<Storage>, part: Interned): boolean {
    // Nested parts still to visit.
    const parts = pinned(new Vec<Interned>(64));
    parts.push(part);
    while (parts.length > 0) {
      const part = parts.pop();
      let elements = this.interned(part);
      for (;;) {
        const left = elements;
        if (left.length > 0) elements = subarray(left, 1);
        if (left.length === 0) break;
        const element = left[0];
        let expands: boolean;
        matched: {
          let text: Text;
          arm: {
            switch (element.kind) {
              case FormatElementKind.Skip: {
                const it = element.value;
                const ref = new Ref<Lasting<FormatElement[]>>(elements);
                skip(ref, it.len);
                elements = ref.value;
                expands = false;
                break matched;
              }
              case FormatElementKind.Line: {
                const mode = element.value;
                expands = lineModeWillBreak(mode);
                break matched;
              }
              case FormatElementKind.Tag:
                if (element.value.kind === TagKind.StartIndentWithLine || element.value.kind === TagKind.EndIndentWithLine) {
                  const mode = element.value.value;
                  expands = lineModeWillBreak(mode);
                  break matched;
                }
                if (element.value.kind === TagKind.StartGroup) {
                  const group = element.value.value;
                  expands = !groupModeIsFlat(group.mode);
                  break matched;
                }
                break;
              case FormatElementKind.ExpandParent:
                expands = true;
                break matched;
              case FormatElementKind.SourceText:
                text = element.value;
                break arm;
              case FormatElementKind.OwnedText:
                text = element.value;
                break arm;
              case FormatElementKind.Interned: {
                const interned = element.value;
                const summaryOfWhole = this.summaryOfWhole(interned);
                if (summaryOfWhole !== null) {
                  const flat = summaryOfWhole[0];
                  expands = flatFlagsHas(flat.flags, FLAT_FLAGS_EXPANDS);
                } else {
                  parts.push(interned);
                  expands = false;
                }
                break matched;
              }
            }
            expands = false;
            break matched;
          }
          expands = textWidthIsMultiline(text.width) && !textWidthIsOneString(text.width);
        }
        if (expands) return true;
      }
    }
    return false;
  }

  /**
   * True if the printer is certain to print `elements` over several lines, because they contain a hard line break, a
   * multiline text or an expanded group.
   */
  willBreak(this: Pinned<Storage>, elements: Lasting<FormatElement[]>): boolean {
    // Nested parts of captures still to visit.
    const parts = pinned(new Vec<Interned>(64));
    let elements2 = elements;
    for (;;) {
      let ignoreDepth: usize = 0;
      for (;;) {
        const left = elements2;
        if (left.length > 0) elements2 = subarray(left, 1);
        if (left.length === 0) break;
        const element = left[0];
        let interned: Interned | null;
        switch (element.kind) {
          case FormatElementKind.Skip: {
            const it = element.value;
            const ref = new Ref<Lasting<FormatElement[]>>(elements2);
            skip(ref, it.len);
            elements2 = ref.value;
            continue;
          }
          case FormatElementKind.Tag: {
            const x = element.value;
            switch (x.kind) {
              case TagKind.StartLineSuffix:
                ignoreDepth++;
                continue;
              case TagKind.EndLineSuffix:
                ignoreDepth = Math.max(ignoreDepth - 1, 0);
                continue;
              case TagKind.StartIndentWithLine: {
                const mode = x.value;
                if (lineModeWillBreak(mode)) return true;
                break;
              }
              case TagKind.EndIndentWithLine: {
                const mode = x.value;
                if (lineModeWillBreak(mode)) return true;
                break;
              }
            }
            break;
          }
          case FormatElementKind.Line: {
            const mode = element.value;
            if (lineModeWillBreak(mode)) return true;
            break;
          }
        }
        if (ignoreDepth !== 0) continue;
        switch (element.kind) {
          case FormatElementKind.ExpandParent:
            // `Propagated` groups don't count. The walk reaches whatever made them break.
            return true;
          case FormatElementKind.Tag:
            if (element.value.kind === TagKind.StartGroup) {
              const group = element.value.value;
              if (group.mode === GroupMode.Expand) return true;
            }
            interned = null;
            break;
          case FormatElementKind.SourceText: {
            const text = element.value;
            if (textWidthIsMultiline(text.width) && !textWidthIsOneString(text.width)) return true;
            interned = null;
            break;
          }
          case FormatElementKind.OwnedText: {
            const text = element.value;
            if (textWidthIsMultiline(text.width) && !textWidthIsOneString(text.width)) return true;
            interned = null;
            break;
          }
          case FormatElementKind.Interned: {
            const elementInterned = element.value;
            interned = elementInterned;
            break;
          }
          case FormatElementKind.BestFitting: {
            // If even the flattest variant has something that forces a break, it breaks.
            const all = this.withVariants(element.value);
            interned = all.length > 0 ? all[0] : null;
            break;
          }
          default:
            interned = null;
        }
        const interned2: [Interned, [Flat, boolean] | null] | null = interned !== null ? [interned, this.summaryOfWhole(interned)] : null;
        if (interned2 !== null && interned2[1] !== null && interned2[1][1]) return true;
        if (interned2 !== null && interned2[1] === null) parts.push(interned2[0]);
      }
      if (parts.length === 0) return false;
      elements2 = this.interned(parts.pop());
    }
  }

  /** True if `elements` contains any `FormatElement.Line`. */
  mayDirectlyBreak(this: Pinned<Storage>, elements: Lasting<FormatElement[]>, flavor: Flavor): boolean {
    // Nested content still to visit.
    const rest = pinned(new Vec<Lasting<FormatElement[]>>(64));
    rest.push(elements);
    while (rest.length > 0) {
      const elements = rest.pop();
      let ignoreDepth: usize = 0;
      let elements2 = elements;
      for (;;) {
        const left = elements2;
        if (left.length > 0) elements2 = subarray(left, 1);
        if (left.length === 0) break;
        const element = left[0];
        switch (element.kind) {
          case FormatElementKind.Skip: {
            const it = element.value;
            const ref = new Ref<Lasting<FormatElement[]>>(elements2);
            skip(ref, it.len);
            elements2 = ref.value;
            continue;
          }
          case FormatElementKind.Tag:
            if (element.value.kind === TagKind.StartLineSuffix) {
              ignoreDepth++;
              continue;
            }
            if (element.value.kind === TagKind.EndLineSuffix) {
              ignoreDepth = Math.max(ignoreDepth - 1, 0);
              continue;
            }
            break;
        }
        if (ignoreDepth !== 0) continue;
        switch (element.kind) {
          case FormatElementKind.Line:
          case FormatElementKind.IndentedLineGroup:
            return true;
          case FormatElementKind.Tag:
            if (element.value.kind === TagKind.StartIndentWithLine || element.value.kind === TagKind.EndIndentWithLine) return true;
            break;
          case FormatElementKind.Interned:
            rest.push(this.interned(element.value));
            continue;
          case FormatElementKind.BestFitting: {
            const it = element.value;
            if (!flavorIsOxfmt(flavor) || it.fallback === Fallback.FlattestIfStable) {
              // oxfmt doesn't look into a `BestFitting`, and it has no `FlattestIfStable`.
              rest.push(this.mostFlat(it));
              continue;
            }
            break;
          }
        }
      }
    }
    return false;
  }

  /** True if `elements` starts with the label. */
  hasLabel(this: Pinned<Storage>, elements: Lasting<FormatElement[]>): boolean {
    let elements2 = elements;
    for (;;) {
      const left = elements2;
      if (left.length > 0) elements2 = subarray(left, 1);
      if (left.length === 0) break;
      const element = left[0];
      switch (element.kind) {
        case FormatElementKind.Skip: {
          const it = element.value;
          const ref = new Ref<Lasting<FormatElement[]>>(elements2);
          skip(ref, it.len);
          elements2 = ref.value;
          continue;
        }
        case FormatElementKind.Nop:
        case FormatElementKind.Cursor:
          continue;
        case FormatElementKind.Tag:
          if (element.value.kind === TagKind.StartLabelled) return true;
          break;
        case FormatElementKind.Interned:
          elements2 = this.interned(element.value);
          continue;
      }
      return false;
    }
    return false;
  }
}

/** Every pool starts with a few fixed elements, because the printer can only queue ranges of the pool. */
export const END_LINE_SUFFIX: Interned = new Interned(0, 1);

/** The content of a `FormatElement.IndentedLineGroup` plus the group's end tag. */
export const REST_OF_INDENTED_LINE_GROUP: Interned = new Interned(1 + 6, 3);

/** A `FormatElement.Line` of `mode`. */
export function lineBreak(mode: LineMode): Interned {
  return new Interned(1 + mode, 1);
}

/** Number of fixed elements at the start of every pool. */
const STORAGE_RESERVED: u32 = (REST_OF_INDENTED_LINE_GROUP.start + REST_OF_INDENTED_LINE_GROUP.len) >>> 0;

/** Advances past the elements that a `FormatElement.Skip` covers. */
function skip(elements: Ref<Lasting<FormatElement[]>>, count: u32): void {
  "use inline";
  if (count > 0) {
    const left = elements.value;
    elements.value = subarray(left, Math.min(count - 1, left.length));
    const elementsLeft = elements.value;
    if (elementsLeft.length > 0) elements.value = subarray(elementsLeft, 1);
  }
}

/** A slice of elements plus the storage needed to follow their references. */
class Elements implements Value {
  constructor(
    readonly storage: Pinned<Storage>,
    readonly elements: Lasting<FormatElement[]>,
    /** Set if already known. */
    readonly willBreak: boolean | null,
  ) {}

  getWillBreak(): boolean {
    "use inline";
    const willBreak = this.willBreak;
    if (willBreak !== null) return willBreak;
    return this.storage.willBreak(this.elements);
  }

  mayDirectlyBreak(flavor: Flavor): boolean {
    return this.storage.mayDirectlyBreak(this.elements, flavor);
  }

  hasLabel(): boolean {
    return this.storage.hasLabel(this.elements);
  }
}

/** See `Storage.willBreak`. */
export function formatElementWillBreak(self: FormatElement, f: Pinned<IrFormatterFormatter>): boolean {
  return f.storage.willBreak([self]);
}

/** A `Formatter`'s vectors, reused across files to keep their capacity. */
export class FormatterBuffers implements Value {
  constructor(
    readonly storage: Inline<Pinned<Storage>>,
    readonly tracker: Inline<Pinned<Tracker>>,
    readonly oddBlocks: Inline<Pinned<Vec<u64>>>,
    readonly spare: Inline<Pinned<Vec<Pinned<Vec<FormatElement>>>>>,
    readonly cleaned: Inline<Pinned<HashMap<Interned, Interned, typeof OfElementInterned>>>,
  ) {}

  moved(): FormatterBuffers {
    return new FormatterBuffers(
      this.storage.moved(),
      this.tracker.moved(),
      this.oddBlocks.moved(),
      this.spare.moved(),
      this.cleaned.moved(),
    );
  }

  become(this: Pinned<FormatterBuffers>, other: FormatterBuffers): void {
    this.storage.become(other.storage);
    this.tracker.become(other.tracker);
    this.oddBlocks.become(other.oddBlocks);
    this.spare.become(other.spare);
    this.cleaned.become(other.cleaned);
  }

  static default(): FormatterBuffers {
    "use inline";
    return new FormatterBuffers(
      Storage.default(),
      Tracker.default(),
      /* oddBlocks */ new Vec<u64>(),
      /* spare */ new Vec<Pinned<Vec<FormatElement>>>(),
      /* cleaned */ HashMap.default2(OfElementInterned),
    );
  }

  makeRoomForDocumentOf(this: Pinned<FormatterBuffers>, source: Bytes): void {
    "use inline";
    // oxc's measurements on the VS Code sources: a median of 0.19 elements per byte, with 95% of files below 0.4. Dense code has over 1.
    this.storage.pool.growsTo(STORAGE_RESERVED + Math.max((source.length * 3) >> 1, 0x1000));
  }
}

/** Collects the elements of a document. */
export class IrFormatterFormatter implements Value {
  constructor(
    /** Sees every element as it's written. */
    readonly tracker: Inline<Pinned<Tracker>>,
    /** `storage.pool` is the document so far. */
    readonly storage: Inline<Pinned<Storage>>,
    /** Scratch vectors. See `Formatter.takeVec`. */
    readonly spare: Inline<Pinned<Vec<Pinned<Vec<FormatElement>>>>>,
    /** Computed from `source`. */
    readonly oddBlocks: Inline<Pinned<Vec<u64>>>,
    readonly context: Inline<Pinned<JsFormatContext>>,
    /** Maps interned content to its copy without soft line breaks. */
    readonly cleaned: Inline<Pinned<HashMap<Interned, Interned, typeof OfElementInterned>>>,
    readonly source: Bytes,
    public nextGroupId: u32,
  ) {}

  /** Returns the number of line breaks before the node at `span`, or before its leading comments. */
  linesBefore(this: Pinned<IrFormatterFormatter>, span: Span): usize {
    "use inline";
    const looksPastComma = !lineBreakSearchStopsAtComma(this);
    if (this.isQuiet()) return sourceTextGetLinesBefore(this.sourceText(), span, null, looksPastComma);
    return this.linesBeforeNodeOrItsComments(span, looksPastComma);
  }

  linesBeforeNodeOrItsComments(this: Pinned<IrFormatterFormatter>, span: Span, looksPastComma: boolean): usize {
    const directlyBefore = this.comments().firstLeadingCommentBefore(span.start);
    // `a\n\n// comment\n, b`: the comment leads `b` too.
    let endOfTokenBefore: usize;
    if (directlyBefore !== null) {
      endOfTokenBefore = directlyBefore.prevTokenEnd();
    } else {
      const all = this.sourceText();
      const before = span.start <= all.length ? cut(all, 0, span.start) : null;
      endOfTokenBefore = trimAsciiEnd(before ?? NOTHING).length;
    }
    const all = this.sourceText();
    const bytes = endOfTokenBefore <= all.length ? stripSuffix(cut(all, 0, endOfTokenBefore), ",") : null;
    const beforeComma = bytes !== null ? this.comments().firstLeadingCommentBefore(bytes.length >>> 0) : null;
    const firstLeadingComment = beforeComma ?? directlyBefore;
    return sourceTextGetLinesBefore(
      this.sourceText(),
      span,
      firstLeadingComment !== null ? firstLeadingComment.span() : null,
      looksPastComma,
    );
  }

  /**
   * True while writing a node that has no comment inside its span, and no node inside it that owns a comment from
   * elsewhere.
   */
  isQuiet(this: Pinned<IrFormatterFormatter>): boolean {
    return this.context.isQuiet;
  }

  /** True if printing the node at `span` can skip all comment handling. */
  hasNoCommentsIn(this: Pinned<IrFormatterFormatter>, span: Span): boolean {
    "use inline";
    return !this.comments().hasCommentOrOwnerIn(span);
  }

  /** Calls `write`, with `Formatter.isQuiet` set if there's no comment in `span`. */
  inScope(this: Pinned<IrFormatterFormatter>, span: Span, write: (a: Pinned<IrFormatterFormatter>) => void): void {
    "use inline";
    if (this.context.cursor.isActive()) {
      this.inScopeWithCursor(span, write);
      return;
    }
    const outer = this.context.isQuiet;
    this.context.isQuiet = outer || this.hasNoCommentsIn(span);
    write(this);
    this.context.isQuiet = outer;
  }

  inScopeWithCursor(this: Pinned<IrFormatterFormatter>, span: Span, write: (a: Pinned<IrFormatterFormatter>) => void): void {
    "use cold";
    const { cursor, isQuiet: outer } = this.context;
    // The nodes that contain the cursor region, and the nodes right before and after it, aren't quiet, so this
    // still gets called for them.
    this.context.isQuiet = outer || (!cursor.overlaps(span) && this.hasNoCommentsIn(span));
    cursor.enter(span, this);
    write(this);
    cursor.exit(span, this);
    this.context.isQuiet = outer;
  }

  /**
   * True if nothing has been written since the start of a group except the indent and soft line break that a broken
   * group starts with.
   *
   * The only effect of a group that contains nothing but text is that the printer measures again from there, as it
   * does at the start of any group. So adding such a group here makes no difference.
   */
  isAtStartOfGroup(this: Pinned<IrFormatterFormatter>): boolean {
    const all = this.elements();
    const count = Math.min(all.length, 3);
    let found: FormatElement | null = null;
    for (let i = 0; i < count; i++) {
      const it = all[all.length - 1 - i];
      if (!(
        (it.kind === FormatElementKind.Tag && it.value.kind === TagKind.StartIndent) ||
        (it.kind === FormatElementKind.Line && it.value === LineMode.Soft)
      )) {
        found = it;
        break;
      }
    }
    if (found !== null && found.kind === FormatElementKind.Tag && found.value.kind === TagKind.StartGroup) return true;
    return false;
  }

  /** Calls `write`, which writes the node at `span`, for callers that don't go through `Formatter.inScope`. */
  trackCursor(this: Pinned<IrFormatterFormatter>, span: Span, write: (a: Pinned<IrFormatterFormatter>) => void): void {
    "use inline";
    const cursor = this.context.cursor;
    if (!cursor.isActive()) {
      write(this);
      return;
    }
    cursor.enter(span, this);
    write(this);
    cursor.exit(span, this);
  }

  joinNodesWithSoftLine(this: Pinned<IrFormatterFormatter>): JoinNodesBuilder<Line> {
    return JoinNodesBuilder.new(softLineBreakOrSpace(), this);
  }

  joinNodesWithHardline(this: Pinned<IrFormatterFormatter>): JoinNodesBuilder<Line> {
    return JoinNodesBuilder.new(hardLineBreak(), this);
  }

  joinNodesWithSpace(this: Pinned<IrFormatterFormatter>): JoinNodesBuilder<Space> {
    return JoinNodesBuilder.new(space(), this);
  }

  /** Formats `content` only to see whether it breaks. The comments in it aren't marked as printed. */
  speculateWillBreak(this: Pinned<IrFormatterFormatter>, content: WithSpan): boolean {
    const snapshot = this.comments().snapshot();
    const element = this.intern(content);
    const willBreak = element !== null && formatElementWillBreak(element, this);
    this.commentsMut().restore(snapshot);
    return willBreak;
  }

  /** `source` is the text that `FormatElement.SourceText` ranges index into. */
  static new(context: Pinned<JsFormatContext>, source: Bytes, buffers: Pinned<FormatterBuffers>): IrFormatterFormatter {
    const storage = pinned(buffers.storage.moved());
    const tracker = pinned(buffers.tracker.moved());
    const oddBlocks = pinned(buffers.oddBlocks.moved());
    const spare = pinned(buffers.spare.moved());
    const cleaned = pinned(buffers.cleaned.moved());
    storage.clear();
    tracker.clear();
    oddBlocksMark(oddBlocks, source);
    cleaned.clear();
    return new IrFormatterFormatter(
      tracker.moved(),
      storage.moved(),
      spare.moved(),
      oddBlocks.moved(),
      context.moved(),
      cleaned.moved(),
      source,
      /* nextGroupId */ 1,
    );
  }

  /** Starts another document for the same source. */
  clear(this: Pinned<IrFormatterFormatter>): void {
    this.storage.pool.truncate(STORAGE_RESERVED);
    this.storage.variants.length = 0;
    this.storage.text.length = 0;
    this.tracker.clear();
    if (this.cleaned.rows.keys.length !== 0) this.cleaned.clear();
    this.nextGroupId = 1;
  }

  /** The document's range. */
  root(this: Pinned<IrFormatterFormatter>): Interned {
    "use inline";
    return new Interned(STORAGE_RESERVED, Math.max(this.storage.pool.length - STORAGE_RESERVED, 0));
  }

  /** Returns the document's range and the buffers for reuse. */
  finish(this: Pinned<IrFormatterFormatter>): [Interned, Pinned<FormatterBuffers>] {
    const root = this.root();
    const buffers = pinned(
      new FormatterBuffers(this.storage.moved(), this.tracker.moved(), this.oddBlocks.moved(), this.spare.moved(), this.cleaned.moved()),
    );
    return [root, buffers];
  }

  /**
   * Calls `write` with a formatter for a different text, `source`, that keeps appending to this document. Used for a
   * script in HTML, for example.
   *
   * The inner formatter takes over the elements, the group id counter and the state of the open groups, so a forced
   * line break it writes still breaks them. Pool ranges stay valid. The `source` ranges it writes are rebased onto
   * this formatter's source if `source` is a slice of it, and otherwise onto a copy of `source`.
   */
  writeEmbedded(
    this: Pinned<IrFormatterFormatter>,
    context: Pinned<JsFormatContext>,
    source: Bytes,
    write: (a: Pinned<IrFormatterFormatter>) => boolean,
  ): boolean {
    "use inline";
    const first = this.storage.pool.length;
    const inner = pinned(this.startEmbedded(context, source));
    const result = write(inner);
    this.endEmbedded(inner, first);
    return result;
  }

  /**
   * Calls `write` with a formatter for a different text, `source`, that keeps appending to this document. Used for a
   * script in HTML, for example.
   *
   * The inner formatter takes over the elements, the group id counter and the state of the open groups, so a forced
   * line break it writes still breaks them. Pool ranges stay valid. The `source` ranges it writes are rebased onto
   * this formatter's source if `source` is a slice of it, and otherwise onto a copy of `source`.
   */
  writeEmbeddedMaybeUsize(
    this: Pinned<IrFormatterFormatter>,
    context: Pinned<JsFormatContext>,
    source: Bytes,
    write: (a: Pinned<IrFormatterFormatter>) => usize,
  ): usize {
    const first = this.storage.pool.length;
    const inner = pinned(this.startEmbedded(context, source));
    const result = caught(() => write(inner), ThrownFormatError);
    this.endEmbedded(inner, first);
    if (result instanceof ThrownFormatError) throw result;
    return result;
  }

  /**
   * Calls `write` with a formatter for a different text, `source`, that keeps appending to this document. Used for a
   * script in HTML, for example.
   *
   * The inner formatter takes over the elements, the group id counter and the state of the open groups, so a forced
   * line break it writes still breaks them. Pool ranges stay valid. The `source` ranges it writes are rebased onto
   * this formatter's source if `source` is a slice of it, and otherwise onto a copy of `source`.
   */
  writeEmbedded_3(
    this: Pinned<IrFormatterFormatter>,
    context: Pinned<JsFormatContext>,
    source: Bytes,
    write: (a: Pinned<IrFormatterFormatter>) => void,
  ): void {
    "use inline";
    const first = this.storage.pool.length;
    const inner = pinned(this.startEmbedded(context, source));
    write(inner);
    this.endEmbedded(inner, first);
  }

  /** Same, but discards what `write` wrote unless it returns true. */
  tryWriteEmbedded(
    this: Pinned<IrFormatterFormatter>,
    context: Pinned<JsFormatContext>,
    source: Bytes,
    write: (a: Pinned<IrFormatterFormatter>) => boolean,
  ): boolean {
    const first = this.storage.pool.length;
    const inner = pinned(this.startEmbedded(context, source));
    const slot = inner.startCapture();
    const isWritten = write(inner);
    const content = inner.endIntern(slot);
    if (content !== null && isWritten) inner.writeElement(content);
    this.endEmbedded(inner, first);
    return isWritten;
  }

  /** Creates a formatter for `source` that takes over this one's state. */
  startEmbedded(this: Pinned<IrFormatterFormatter>, context: Pinned<JsFormatContext>, source: Bytes): IrFormatterFormatter {
    const oddBlocks = pinned(new Vec<u64>());
    oddBlocksMark(oddBlocks, source);
    const old = pinned(this.storage.moved());
    this.storage.become(Storage.default());
    const old2 = pinned(this.tracker.moved());
    this.tracker.become(Tracker.default());
    const x = pinned(this.spare.taken());
    const next = pinned(HashMap.default2<Interned, Interned, typeof OfElementInterned>(OfElementInterned));
    this.cleaned.swapWith(next);
    return new IrFormatterFormatter(
      /* tracker */ old2.moved(),
      /* storage */ old.moved(),
      /* spare */ x.moved(),
      oddBlocks.moved(),
      context.moved(),
      /* cleaned */ next.moved(),
      source,
      this.nextGroupId,
    );
  }

  /** Takes the state back from `inner`, which wrote the elements from `first` on. */
  endEmbedded(this: Pinned<IrFormatterFormatter>, inner: Pinned<IrFormatterFormatter>, first: usize): void {
    const source = inner.source;
    this.context.ranOutOfStack ||= inner.context.ranOutOfStack;
    this.nextGroupId = inner.nextGroupId;
    this.storage.become(inner.storage.moved());
    this.tracker.become(inner.tracker.moved());
    this.spare.become(inner.spare.moved());
    this.cleaned.become(inner.cleaned.moved());
    const x = cut(this.source, this.source.length);
    const x2 = cut(source, source.length);
    const offset =
      addressOfBytes(this.source) <= addressOfBytes(source) && addressOfBytes(x2) <= addressOfBytes(x)
        ? (addressOfBytes(source) - addressOfBytes(this.source)) >>> 0
        : null;
    const { pool, text: owned } = this.storage;
    let copy_: u32 | null = null;
    const all: Lasting<FormatElement[]> = first <= pool.length ? subarray(pool.room, first, pool.length) : [];
    for (let i = 0; i < all.length; i++) {
      const item = all[i];
      if (item.kind === FormatElementKind.SourceText) {
        let text: Text = item.value;
        if (offset !== null) {
          text = text.withStart((text.start + offset) >>> 0);
          all[i] = { kind: FormatElementKind.SourceText, value: text } as FormatElement;
        } else {
          if (copy_ === null) {
            const start = owned.length >>> 0;
            owned.add(source);
            copy_ = start;
          }
          text = text.withStart((text.start + copy_) >>> 0);
          all[i] = { kind: FormatElementKind.SourceText, value: text } as FormatElement;
          all[i] = { kind: FormatElementKind.OwnedText, value: text } as FormatElement;
        }
      }
    }
  }

  options(this: Pinned<IrFormatterFormatter>): Pinned<FormatOptions> {
    return this.context.options;
  }

  file(this: Pinned<IrFormatterFormatter>): File {
    return this.context.getFile();
  }

  /** Prettier's `filepath` option. */
  filepath(this: Pinned<IrFormatterFormatter>): Bytes {
    "use inline";
    const filepath = this.options().filepath;
    if (filepath !== null) return filepath;
    return this.file().path;
  }

  comments(this: Pinned<IrFormatterFormatter>): Pinned<Comments> {
    return this.context.comments;
  }

  commentsMut(this: Pinned<IrFormatterFormatter>): Pinned<Comments> {
    return this.context.comments;
  }

  sourceText(this: Pinned<IrFormatterFormatter>): Bytes {
    return this.source;
  }

  /** Returns a new id. `_debug_name` only documents the group at the call site. */
  groupId(this: Pinned<IrFormatterFormatter>, debugName: string): GroupId {
    "use inline";
    const id = this.nextGroupId;
    this.nextGroupId = saturatingAddU32(id, 1);
    return newGroupId(id !== 0 ? id : 1);
  }

  writeElement(this: Pinned<IrFormatterFormatter>, element: FormatElement): void {
    "use inline";
    const index = this.storage.pool.length;
    this.storage.pool.push(element);
    this.tracker.note(element, index, this.storage);
  }

  writeToken(this: Pinned<IrFormatterFormatter>, text: string): void {
    "use inline";
    const token = Token.new(text);
    if (token !== null) this.writeShortToken(token);
    else this.writeLongToken(text);
  }

  private writeShortToken(this: Pinned<IrFormatterFormatter>, token: Token): void {
    "use noinline";
    this.writeElement({ kind: FormatElementKind.Token, value: token });
  }

  private writeLongToken(this: Pinned<IrFormatterFormatter>, text: string): void {
    "use cold";
    this.writeOwnedText(bytesNear(text), textWidthSingle(text.length >>> 0));
  }

  /** Returns the width of `text`, which may contain anything. */
  textWidth(this: Pinned<IrFormatterFormatter>, text: Bytes): TextWidth {
    const options = this.options();
    return textWidthFromJavascript(text, options.flavor, options.indentWidth);
  }

  /** Returns the width in columns of `text`, which has no line break. */
  stringWidth(this: Pinned<IrFormatterFormatter>, text: Bytes): u32 {
    "use inline";
    return stringWidthAs(text, this.options().flavor);
  }

  join(this: Pinned<IrFormatterFormatter>): JoinBuilder<true> {
    return new JoinBuilder<true>(this, null, false);
  }

  /**
   * True if the source text of `span`, which has no line break or tab, is as many columns wide as it has bytes and
   * has no backslash. False negatives are possible.
   */
  isPlainSource(this: Pinned<IrFormatterFormatter>, span: Span): boolean {
    "use inline";
    return oddBlocksIsPlain(this.oddBlocks, span.start, span.end);
  }

  joinWith<Joiner>(this: Pinned<IrFormatterFormatter>, joiner: Joiner): JoinBuilder<Joiner> {
    return new JoinBuilder<Joiner>(this, joiner, false);
  }

  /** Writes the source text of `span`, which has no line break or tab. */
  writeSourceToken(this: Pinned<IrFormatterFormatter>, span: Span): void {
    if (!this.isPlainSource(span)) {
      this.writeOddSourceToken(span);
      return;
    }
    this.writeElement({ kind: FormatElementKind.SourceText, value: new Text(span.start, span.len(), textWidthSingle(span.len())) });
  }

  fill(this: Pinned<IrFormatterFormatter>): FillBuilder {
    this.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartFill } });
    return new FillBuilder(this, true);
  }

  /** Writes the source text of `span`, which has no line break or tab, as it is. */
  writeSourceLine(this: Pinned<IrFormatterFormatter>, span: Span): void {
    const isPlainSource = this.isPlainSource(span);
    let width: u32;
    if (isPlainSource) {
      width = span.len();
    } else {
      const [from, to]: [usize, usize] = span.range();
      width = this.stringWidth(from <= to && to <= this.source.length ? cut(this.source, from, to) : NOTHING);
    }
    this.writeElement({ kind: FormatElementKind.SourceText, value: new Text(span.start, span.len(), textWidthSingle(width)) });
  }

  writeOddSourceToken(this: Pinned<IrFormatterFormatter>, span: Span): void {
    "use noinline";
    const [from, to]: [usize, usize] = span.range();
    const text = from <= to && to <= this.source.length ? cut(this.source, from, to) : NOTHING;
    if (containsChar(text, ch("\\")) && this.writeNameWithoutEscapes(text)) return;
    this.writeElement({
      kind: FormatElementKind.SourceText,
      value: new Text(span.start, span.len(), textWidthSingle(this.stringWidth(text))),
    });
  }

  /**
   * Writes `\u0061b` as `ab`, because Prettier prints an identifier's name, not its source text. Returns false
   * without writing anything if `text` isn't a name, optionally preceded by `.` or `?.`.
   */
  writeNameWithoutEscapes(this: Pinned<IrFormatterFormatter>, text: Bytes): boolean {
    "use cold";
    if (!(
      text.length > 0 &&
      (text[0] === 92 ||
        text[0] === 35 ||
        text[0] === 46 ||
        text[0] === 63 ||
        text[0] === 36 ||
        text[0] === 95 ||
        (text[0] >= 97 && text[0] <= 122) ||
        (text[0] >= 65 && text[0] <= 90) ||
        text[0] >= 128)
    ))
      return false;
    const name = pinned(withoutUnicodeEscapes(text));
    const width = textWidthSingle(this.stringWidth(name.bytes()));
    this.writeOwnedText(name.bytes(), width);
    return true;
  }

  /** Writes `text`, which may contain anything except `\r`. It isn't copied if it's a slice of the source text. */
  writeText(this: Pinned<IrFormatterFormatter>, text: Bytes, width: TextWidth | null): void {
    const width2 = width ?? this.textWidth(text);
    const x = cut(this.source, this.source.length);
    const x2 = cut(text, text.length);
    if (addressOfBytes(this.source) <= addressOfBytes(text) && addressOfBytes(x2) <= addressOfBytes(x)) {
      this.writeElement({
        kind: FormatElementKind.SourceText,
        value: new Text((addressOfBytes(text) - addressOfBytes(this.source)) >>> 0, text.length >>> 0, width2),
      });
      return;
    }
    this.writeOwnedText(text, width2);
  }

  writeOwnedText(this: Pinned<IrFormatterFormatter>, text: Bytes, width: TextWidth): void {
    const start = this.storage.text.length >>> 0;
    this.storage.text.add(text);
    this.writeElement({ kind: FormatElementKind.OwnedText, value: new Text(start, text.length >>> 0, width) });
  }

  /** Writes whatever `build` appends to its vector as one text. */
  writeBuiltText(this: Pinned<IrFormatterFormatter>, build: (a: Pinned<Buf>) => void): void {
    "use inline";
    const start = this.storage.text.length;
    build(this.storage.text);
    this.writeOwnedTextFrom(start);
  }

  /** Writes `storage.text[start..]` as one text. */
  writeOwnedTextFrom(this: Pinned<IrFormatterFormatter>, start: usize): void {
    const text = start <= this.storage.text.length ? cut(this.storage.text.room, start, this.storage.text.length) : NOTHING;
    const width = this.textWidth(text);
    const len = text.length >>> 0;
    this.writeElement({ kind: FormatElementKind.OwnedText, value: new Text(start >>> 0, len, width) });
  }

  /**
   * Everything written so far. Save its length to inspect what's written after that point with
   * `f.elementsFrom(start)`.
   */
  elements(this: Pinned<IrFormatterFormatter>): Lasting<FormatElement[]> {
    return this.storage.pool.all();
  }

  /** Returns the elements written since `f.elements().len()` was `start`. */
  elementsFrom(this: Pinned<IrFormatterFormatter>, start: usize): Elements {
    "use inline";
    return new Elements(
      this.storage,
      start <= this.storage.pool.length ? subarray(this.storage.pool.room, start, this.storage.pool.length) : [],
      this.tracker.willBreakFrom(start),
    );
  }

  interned(this: Pinned<IrFormatterFormatter>, interned: Interned): Elements {
    return new Elements(this.storage, this.storage.interned(interned), this.storage.summaryOf(interned)[1]);
  }

  /**
   * Starts content that isn't part of what's being written. Nothing gets moved. The content stays where it's
   * written, after a `FormatElement.Skip` that tells readers of the pool to skip it.
   */
  startCapture(this: Pinned<IrFormatterFormatter>): usize {
    "use inline";
    const slot = this.storage.pool.length;
    this.storage.pool.push({ kind: FormatElementKind.Skip, value: Skip.new(0) });
    this.tracker.startSkipped(slot);
    return slot;
  }

  /** Ends the capture that returned `slot`. */
  endCapture(this: Pinned<IrFormatterFormatter>, slot: usize): Interned {
    const len = Math.max(this.storage.pool.length - (slot + 1), 0) >>> 0;
    const [, flat, willBreak]: [u32, Flat, boolean] = this.tracker.endSkipped() ?? [0, Flat.default(), false];
    if (slot < this.storage.pool.length && len > 0) {
      this.storage.pool.room[slot] = { kind: FormatElementKind.Skip, value: new Skip(len, flat, willBreak) } as FormatElement;
    } else {
      this.storage.pool.truncate(slot);
    }
    return new Interned(((slot >>> 0) + 1) >>> 0, len);
  }

  /** Formats `content` without writing it. Returns its range. */
  capture<U extends FormatFmt>(this: Pinned<IrFormatterFormatter>, content: U): Interned {
    "use inline";
    const slot = this.startCapture();
    formatFmt(content, this);
    return this.endCapture(slot);
  }

  /**
   * Formats `content` without writing it. The returned element represents it and can be written any number of times.
   * Returns `null` if `content` writes nothing.
   */
  intern<U extends FormatFmt>(this: Pinned<IrFormatterFormatter>, content: U): FormatElement | null {
    "use inline";
    const slot = this.startCapture();
    formatFmt(content, this);
    return this.endIntern(slot);
  }

  captureWith(this: Pinned<IrFormatterFormatter>, content: Writes): Interned {
    "use inline";
    const slot = this.startCapture();
    content(this);
    return this.endCapture(slot);
  }

  internWith(this: Pinned<IrFormatterFormatter>, content: Writes): FormatElement | null {
    "use inline";
    const slot = this.startCapture();
    content(this);
    return this.endIntern(slot);
  }

  /** Returns an element that represents everything written since `startCapture` returned `slot`. */
  endIntern(this: Pinned<IrFormatterFormatter>, slot: usize): FormatElement | null {
    if (this.storage.pool.length === slot + 2) {
      const only = this.storage.pool.length > 0 ? this.storage.pool.pop() : null;
      this.storage.pool.truncate(slot);
      this.tracker.endSkipped();
      return only;
    }
    const interned = this.endCapture(slot);
    return interned.len > 0 ? { kind: FormatElementKind.Interned, value: interned } : null;
  }

  /** Same, for existing elements. */
  internSlice(this: Pinned<IrFormatterFormatter>, elements: Lasting<FormatElement[]>): FormatElement | null {
    if (elements.length === 0) return null;
    if (elements.length === 1) {
      const one = elements[0];
      return one;
    }
    const slot = this.startCapture();
    for (const element of elements) this.writeElement(element);
    return { kind: FormatElementKind.Interned, value: this.endCapture(slot) };
  }

  /**
   * Returns an element that lets the printer choose among `variants`, ordered from the flattest to the most
   * expanded. Each starts with a `Tag.StartEntry` and ends with a `Tag.EndEntry`.
   */
  bestFittingOf(this: Pinned<IrFormatterFormatter>, variants: Lasting<Interned[]>): FormatElement {
    "use inline";
    return this.bestFittingWith(variants, Fallback.MostExpanded);
  }

  bestFittingWith(this: Pinned<IrFormatterFormatter>, variants: Lasting<Interned[]>, fallback: Fallback): FormatElement {
    "use inline";
    const first = this.storage.variants.length;
    this.storage.variants.add(variants);
    return { kind: FormatElementKind.BestFitting, value: new BestFitting(first, variants.length, fallback) };
  }

  /** Returns an empty vector that may already have capacity. Hand it back with `Formatter.recycleVec`. */
  takeVec(this: Pinned<IrFormatterFormatter>): Pinned<Vec<FormatElement>> {
    "use inline";
    return this.spare.length > 0 ? this.spare.pop() : new Vec<FormatElement>();
  }

  recycleVec(this: Pinned<IrFormatterFormatter>, vec: Pinned<Vec<FormatElement>>): void {
    "use inline";
    vec.length = 0;
    this.spare.push(vec);
  }

  /**
   * Writes what has been captured as it would print on an infinitely long line. Soft line breaks are removed or replaced by
   * spaces, content that's only printed when a group breaks is removed, and a `BestFitting` is replaced by its
   * flattest variant.
   */
  writeWithoutSoftLines(this: Pinned<IrFormatterFormatter>, captured: Interned): void {
    "use inline";
    this.removeSoftLines(captured, pinned(new Vec<PrintMode>()), Variants.Flattest);
  }

  /**
   * Prettier's `removeLines`. Same, but the printer still chooses among the variants and falls back to the most
   * expanded one if none fits.
   */
  writeWithLinesRemoved(this: Pinned<IrFormatterFormatter>, captured: Interned): void {
    "use inline";
    this.removeSoftLines(captured, pinned(new Vec<PrintMode>()), Variants.All);
  }

  /** Writes the elements at `range` without their soft line breaks. */
  removeSoftLines(this: Pinned<IrFormatterFormatter>, range: Interned, conditions: Pinned<Vec<PrintMode>>, variants: Variants): void {
    if (!this.context.hasStackLeft()) return;
    const [from, end]: [usize, usize] = range.range();
    const indices = pinned(new RangeLeft(from, end));
    for (;;) {
      const x = indices.has() ? indices.take() : null;
      const element = x !== null ? (x < this.storage.pool.length ? this.storage.pool.room[x] : null) : null;
      if (element === null) break;
      let cleaned: FormatElement;
      matched: {
        switch (element.kind) {
          case FormatElementKind.Skip: {
            const it = element.value;
            if (it.len > 0) {
              indices.skip(it.len - 1);
              indices.has() ? indices.take() : null;
            }
            continue;
          }
          case FormatElementKind.Tag:
            if (element.value.kind === TagKind.StartConditionalContent) {
              const condition = element.value.value;
              conditions.push(condition.mode);
              continue;
            }
            if (element.value.kind === TagKind.EndConditionalContent) {
              if (conditions.length > 0) conditions.pop();
              continue;
            }
            break;
        }
        if (conditions.length > 0 && conditions.room[conditions.length - 1] === PrintMode.Expanded) continue;
        switch (element.kind) {
          case FormatElementKind.TokenIfBreaks:
            continue;
          case FormatElementKind.IndentedLineGroup: {
            const id = element.value;
            this.writeElement({
              kind: FormatElementKind.Tag,
              value: { kind: TagKind.StartGroup, value: IrElementGroup.new().withWithId(id) },
            });
            this.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
            this.writeElement({ kind: FormatElementKind.Space });
            this.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndIndent } });
            cleaned = { kind: FormatElementKind.Tag, value: { kind: TagKind.EndGroup } };
            break matched;
          }
          case FormatElementKind.Tag:
            if (element.value.kind === TagKind.StartIndentWithLine || element.value.kind === TagKind.EndIndentWithLine) {
              const mode = element.value.value;
              const tag = element.value;
              if (!lineModeWillBreak(mode)) {
                this.writeElement({
                  kind: FormatElementKind.Tag,
                  value: tagIsStart(tag) ? { kind: TagKind.StartIndent } : { kind: TagKind.EndIndent },
                });
                if (mode === LineMode.SoftOrSpace || mode === LineMode.SoftOrSpaceEmpty) cleaned = { kind: FormatElementKind.Space };
                else continue;
                break matched;
              }
            }
            break;
          case FormatElementKind.Line:
            if (element.value === LineMode.Soft || element.value === LineMode.SoftEmpty) continue;
            if (element.value === LineMode.SoftOrSpace || element.value === LineMode.SoftOrSpaceEmpty) {
              cleaned = { kind: FormatElementKind.Space };
              break matched;
            }
            break;
          case FormatElementKind.Interned: {
            const interned = element.value;
            cleaned = { kind: FormatElementKind.Interned, value: this.cleanInterned(interned, conditions, variants) };
            break matched;
          }
          case FormatElementKind.BestFitting: {
            const bestFitting = element.value;
            if (variants === Variants.All) {
              const cleaned2 = pinned(new Vec<Interned>(64));
              const [from2, end]: [usize, usize] = bestFitting.range();
              for (let index = from2; index < end; index++) {
                if (index >= this.storage.variants.length) continue;
                const variant = this.storage.variants.room[index];
                const slot = this.startCapture();
                this.removeSoftLines(variant, conditions, variants);
                cleaned2.push(this.endCapture(slot));
              }
              cleaned = this.bestFittingWith(cleaned2.all(), bestFitting.fallback);
              break matched;
            }
            const elementBestFitting = element.value;
            const withVariants = this.storage.withVariants(elementBestFitting);
            if (withVariants.length > 0) {
              const flattest = withVariants[0];
              this.removeSoftLines(flattest, conditions, variants);
            }
            continue;
          }
        }
        cleaned = element;
      }
      this.writeElement(cleaned);
    }
  }

  cleanInterned(this: Pinned<IrFormatterFormatter>, interned: Interned, conditions: Pinned<Vec<PrintMode>>, variants: Variants): Interned {
    // The cache only holds `Variants.Flattest` results.
    if (variants === Variants.All) {
      const slot = this.startCapture();
      this.removeSoftLines(interned, conditions, variants);
      return this.endCapture(slot);
    }
    const equals = this.cleaned.lookUp(interned);
    if (equals !== undefined) {
      const cleaned = equals;
      return cleaned;
    }
    const all = this.storage.interned(interned);
    let found: boolean = false;
    for (const item of all) {
      let holds: boolean;
      switch (item.kind) {
        case FormatElementKind.Line:
          if (
            item.value === LineMode.Soft ||
            item.value === LineMode.SoftOrSpace ||
            item.value === LineMode.SoftOrSpaceEmpty ||
            item.value === LineMode.SoftEmpty
          ) {
            holds = true;
            break;
          }
          holds = false;
          break;
        case FormatElementKind.TokenIfBreaks:
        case FormatElementKind.IndentedLineGroup:
          holds = true;
          break;
        case FormatElementKind.Tag:
          if (
            item.value.kind === TagKind.StartConditionalContent ||
            item.value.kind === TagKind.EndConditionalContent ||
            item.value.kind === TagKind.StartIndentWithLine ||
            item.value.kind === TagKind.EndIndentWithLine
          ) {
            holds = true;
            break;
          }
          holds = false;
          break;
        case FormatElementKind.BestFitting:
        case FormatElementKind.Interned:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    let cleaned: Interned;
    if (found) {
      const slot = this.startCapture();
      this.removeSoftLines(interned, conditions, variants);
      cleaned = this.endCapture(slot);
    } else {
      cleaned = interned;
    }
    // Cleaning cleaned content is a no-op.
    this.cleaned.insert(interned, cleaned);
    this.cleaned.insert(cleaned, cleaned);
    return cleaned;
  }

  /**
   * Reserves a slot for a start tag when the content, which is written first, decides whether the tag is needed and
   * what it is. Pass the returned index to `Formatter.groupFrom`. The content starts at the next index.
   */
  reserveTag(this: Pinned<IrFormatterFormatter>): usize {
    "use inline";
    const reserved = this.storage.pool.length;
    this.storage.pool.push({ kind: FormatElementKind.Nop });
    this.tracker.reserve(reserved);
    return reserved;
  }

  /** Turns everything written since `reserved` was reserved into a group. */
  groupFrom(this: Pinned<IrFormatterFormatter>, reserved: usize, shouldExpand: boolean): void {
    const mode = shouldExpand ? GroupMode.Expand : GroupMode.Flat;
    const element = reserved < this.storage.pool.length ? this.storage.pool.room[reserved] : null;
    if (element !== null && element.kind === FormatElementKind.Nop) {
      this.storage.pool.room[reserved] = {
        kind: FormatElementKind.Tag,
        value: { kind: TagKind.StartGroup, value: IrElementGroup.new().withWithMode(mode) },
      } as FormatElement;
      this.tracker.useReserved(reserved >>> 0, mode);
      this.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.EndGroup } });
    }
  }

  /** Appends an element that represents `content` to `out` instead of to the document. */
  writeInto(this: Pinned<IrFormatterFormatter>, out: Pinned<Vec<FormatElement>>, content: Writes): void {
    "use inline";
    const intern = this.internWith(content);
    if (intern !== null) out.push(intern);
  }

  /**
   * Prints `content` by itself, starting at column 0 with no indentation, and returns the text. For the rare case
   * where layout depends on the printed text of a part.
   */
  printToText(this: Pinned<IrFormatterFormatter>, content: FormatWith): Buf {
    "use inline";
    const document = this.capture(content);
    return this.printDocument(document);
  }

  printDocument(this: Pinned<IrFormatterFormatter>, document: Interned): Buf {
    const source = this.source;
    const out = pinned(new Buf());
    // The text goes back into the document, where a line break is always `\n` regardless of the file's line ending,
    // and the final print is what marks line breaks in texts for Markdown. Prettier:
    // `printDocToString(.., { endOfLine: "lf" })`.
    const base = PrinterOptions.new(this.options(), source);
    const options = new PrinterOptions(
      base.indentWidth,
      base.printWidth,
      LineEnding.Lf,
      base.indentStyle,
      base.flavor,
      /* marksLineBreaksInTexts */ false,
    );
    let result: true | ThrownPrintError;
    {
      const room = pinned(PrinterBuffers.default());
      result = print(document, this.storage, source, options, room, out);
    }
    if (result instanceof ThrownPrintError) out.length = 0;
    return out.moved();
  }
}

/** Formats its content once, no matter how often it's written. */
export class Memoized<F_ extends FormatFmt> implements Value {
  constructor(
    readonly inner: F_,
    public memory: Interned | null,
  ) {}

  interned(this: Pinned<Memoized<F_>>, f: Pinned<IrFormatterFormatter>): Interned {
    "use inline";
    const interned = this.memory;
    if (interned !== null) return interned;
    const interned2 = f.capture(this.inner);
    this.memory = interned2;
    return interned2;
  }

  /** Returns the content's elements, formatting it first if needed. */
  inspect(this: Pinned<Memoized<F_>>, f: Pinned<IrFormatterFormatter>): Elements {
    "use inline";
    const interned = this.interned(f);
    return f.interned(interned);
  }

  fmt(this: Pinned<Memoized<F_>>, f: Pinned<IrFormatterFormatter>): void {
    const interned = this.interned(f);
    const interned2 = f.storage.interned(interned);
    if (interned2.length === 0) return;
    if (interned2.length === 1) {
      const one = interned2[0];
      f.writeElement(one);
      return;
    }
    f.writeElement({ kind: FormatElementKind.Interned, value: interned });
  }
}

/** Computes the elements the first time it's written or inspected, and reuses them after that. */
export function memoized<Self extends FormatFmt>(self: Self): Memoized<Self> {
  return new Memoized<Self>(self, null);
}

/** Selects the `BestFitting` variants to keep when soft line breaks are removed. */
const enum Variants {
  Flattest,
  All,
}
