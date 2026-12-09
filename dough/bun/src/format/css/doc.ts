"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, storeLatin1, subarray } from "dough";
import { containsChar, split } from "../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { type FormatError, FormatErrorKind, ThrownFormatError, isTooLong } from "../index.ts";
import { stringWidth as irWidthStringWidth } from "../ir/width.ts";
import { type FormatOptions, IndentStyle, LineEnding, lineEndingResolve } from "../options.ts";
import { Stack } from "../stack.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";

function cloneDoc(doc: Doc): Doc {
  switch (doc.kind) {
    case DocKind.Text: {
      const cow = doc.value;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      return { kind: DocKind.Text, value: cow2 };
    }
    case DocKind.Array:
      return { kind: DocKind.Array, value: pinned(vecOf(doc.value.all().map(x => cloneDoc(x)))) };
    case DocKind.Indent:
      return { kind: DocKind.Indent, value: boxed<Doc>(cloneDoc(doc.value.value)) };
    case DocKind.Align:
      return { kind: DocKind.Align, first: doc.first, second: boxed<Doc>(cloneDoc(doc.second.value)) };
    case DocKind.Dedent:
      return { kind: DocKind.Dedent, value: boxed<Doc>(cloneDoc(doc.value.value)) };
    case DocKind.DedentToRoot:
      return { kind: DocKind.DedentToRoot, value: boxed<Doc>(cloneDoc(doc.value.value)) };
    case DocKind.MarkAsRoot:
      return { kind: DocKind.MarkAsRoot, value: boxed<Doc>(cloneDoc(doc.value.value)) };
    case DocKind.Group:
      return {
        kind: DocKind.Group,
        contents: boxed<Doc>(cloneDoc(doc.contents.value)),
        shouldBreak: doc.shouldBreak,
        id: doc.id,
        isConditional: doc.isConditional,
      };
    case DocKind.Fill:
      return { kind: DocKind.Fill, value: pinned(vecOf(doc.value.all().map(x => cloneDoc(x)))) };
    case DocKind.IfBreak:
      return {
        kind: DocKind.IfBreak,
        breakContents: boxed<Doc>(cloneDoc(doc.breakContents.value)),
        flatContents: boxed<Doc>(cloneDoc(doc.flatContents.value)),
        groupId: doc.groupId,
      };
    case DocKind.LineSuffix:
      return { kind: DocKind.LineSuffix, value: boxed<Doc>(cloneDoc(doc.value.value)) };
    case DocKind.LineSuffixBoundary:
      return { kind: DocKind.LineSuffixBoundary };
    case DocKind.BreakParent:
      return { kind: DocKind.BreakParent };
    case DocKind.Line:
      return { kind: DocKind.Line, value: doc.value };
    case DocKind.KeepTrailingWhitespace:
      return { kind: DocKind.KeepTrailingWhitespace };
  }
}

function equalsAlignment(alignment: Alignment, alignment2: Alignment): boolean {
  switch (alignment.kind) {
    case AlignmentKind.Spaces:
      return alignment2.kind === AlignmentKind.Spaces && alignment.value === alignment2.value;
    case AlignmentKind.Text:
      return alignment2.kind === AlignmentKind.Text && alignment.value === alignment2.value;
    case AlignmentKind.IfBreak:
      return (
        alignment2.kind === AlignmentKind.IfBreak &&
        alignment.groupId === alignment2.groupId &&
        alignment.broken === alignment2.broken &&
        alignment.flat === alignment2.flat
      );
  }
}

function equalsIndentCommand(indentCommand: IndentCommand, indentCommand2: IndentCommand): boolean {
  switch (indentCommand.kind) {
    case IndentCommandKind.Indent:
      return indentCommand2.kind === IndentCommandKind.Indent;
    case IndentCommandKind.Align:
      return indentCommand2.kind === IndentCommandKind.Align && equalsAlignment(indentCommand.value, indentCommand2.value);
    case IndentCommandKind.Dedent:
      return indentCommand2.kind === IndentCommandKind.Dedent;
    case IndentCommandKind.DedentToRoot:
      return indentCommand2.kind === IndentCommandKind.DedentToRoot;
    case IndentCommandKind.MarkAsRoot:
      return indentCommand2.kind === IndentCommandKind.MarkAsRoot;
  }
}

function getLenOfElement(element: Element): u32 {
  switch (element.kind) {
    case ElementKind.Text:
      return element.len;
    default:
      unreachable();
  }
}

function getStartOfElement(element: Element): u32 {
  switch (element.kind) {
    case ElementKind.Text:
      return element.start;
    default:
      unreachable();
  }
}

function getWidthOfElement(element: Element): u32 {
  switch (element.kind) {
    case ElementKind.Text:
      return element.width;
    default:
      unreachable();
  }
}

function withEndOfElement(element: Element, value: u32): Element {
  switch (element.kind) {
    case ElementKind.StartGroup:
      return {
        kind: ElementKind.StartGroup,
        end: value,
        id: element.id,
        shouldBreak: element.shouldBreak,
        isConditional: element.isConditional,
        isPlain: element.isPlain,
      };
    case ElementKind.StartItem:
      return { kind: ElementKind.StartItem, end: value };
    case ElementKind.StartIfBreak:
      return { kind: ElementKind.StartIfBreak, otherwise: element.otherwise, end: value, groupId: element.groupId };
    case ElementKind.Else:
      return { kind: ElementKind.Else, end: value };
    case ElementKind.StartLineSuffix:
      return { kind: ElementKind.StartLineSuffix, end: value };
    default:
      unreachable();
  }
}

function withIsPlainOfElement(element: Element, value: boolean): Element {
  switch (element.kind) {
    case ElementKind.StartGroup:
      return {
        kind: ElementKind.StartGroup,
        end: element.end,
        id: element.id,
        shouldBreak: element.shouldBreak,
        isConditional: element.isConditional,
        isPlain: value,
      };
    default:
      unreachable();
  }
}

function withLenOfElement(element: Element, value: u32): Element {
  switch (element.kind) {
    case ElementKind.Text:
      return { kind: ElementKind.Text, start: element.start, len: value, width: element.width };
    default:
      unreachable();
  }
}

function withOtherwiseOfElement(element: Element, value: u32): Element {
  switch (element.kind) {
    case ElementKind.StartIfBreak:
      return { kind: ElementKind.StartIfBreak, otherwise: value, end: element.end, groupId: element.groupId };
    default:
      unreachable();
  }
}

function withShouldBreakOfElement(element: Element, value: boolean): Element {
  switch (element.kind) {
    case ElementKind.StartGroup:
      return {
        kind: ElementKind.StartGroup,
        end: element.end,
        id: element.id,
        shouldBreak: value,
        isConditional: element.isConditional,
        isPlain: element.isPlain,
      };
    default:
      unreachable();
  }
}

function withWidthOfElement(element: Element, value: u32): Element {
  switch (element.kind) {
    case ElementKind.Text:
      return { kind: ElementKind.Text, start: element.start, len: element.len, width: value };
    default:
      unreachable();
  }
}

export const enum Line {
  /** `line` */
  Space,
  /** `softline` */
  Soft,
  /** `hardlineWithoutBreakParent` */
  Hard,
  /** `literallineWithoutBreakParent` */
  Literal,
}

/** How much `align` indents by. */
export const enum AlignmentKind {
  /** `align(" ".repeat(n), ..)` */
  Spaces,
  /** `align("> ", ..)` */
  Text,
  /**
   * `ifBreak(align(" ".repeat(broken), x), align(" ".repeat(flat), x), { groupId })`, storing `x` only once.
   * Prettier's documents can share a subtree between two places. These can't.
   */
  IfBreak,
}
export type Alignment =
  | { readonly kind: AlignmentKind.Spaces; readonly value: u32 }
  | { readonly kind: AlignmentKind.Text; readonly value: string }
  | { readonly kind: AlignmentKind.IfBreak; readonly groupId: u32; readonly broken: u32; readonly flat: u32 };

export const enum DocKind {
  Text,
  Array,
  Indent,
  Align,
  /** `align(-1, ..)` */
  Dedent,
  /** `align(Number.NEGATIVE_INFINITY, ..)` */
  DedentToRoot,
  /** `align({ type: "root" }, ..)` */
  MarkAsRoot,
  Group,
  /** Alternating content and separators. */
  Fill,
  IfBreak,
  LineSuffix,
  LineSuffixBoundary,
  BreakParent,
  Line,
  /** Stops later line breaks from trimming the spaces and tabs printed before it. Prettier has no equivalent. */
  KeepTrailingWhitespace,
}
export type Doc =
  | { readonly kind: DocKind.Text; readonly value: Cow<Bytes, Pinned<Buf>> }
  | { readonly kind: DocKind.Array; readonly value: Pinned<Vec<Doc>> }
  | { readonly kind: DocKind.Indent; readonly value: Gc<Ref<Doc>> }
  | { readonly kind: DocKind.Align; readonly first: Alignment; readonly second: Gc<Ref<Doc>> }
  | { readonly kind: DocKind.Dedent; readonly value: Gc<Ref<Doc>> }
  | { readonly kind: DocKind.DedentToRoot; readonly value: Gc<Ref<Doc>> }
  | { readonly kind: DocKind.MarkAsRoot; readonly value: Gc<Ref<Doc>> }
  | {
      readonly kind: DocKind.Group;
      readonly contents: Gc<Ref<Doc>>;
      readonly shouldBreak: boolean;
      readonly id: u32;
      readonly isConditional: boolean;
    }
  | { readonly kind: DocKind.Fill; readonly value: Pinned<Vec<Doc>> }
  | { readonly kind: DocKind.IfBreak; readonly breakContents: Gc<Ref<Doc>>; readonly flatContents: Gc<Ref<Doc>>; readonly groupId: u32 }
  | { readonly kind: DocKind.LineSuffix; readonly value: Gc<Ref<Doc>> }
  | { readonly kind: DocKind.LineSuffixBoundary }
  | { readonly kind: DocKind.BreakParent }
  | { readonly kind: DocKind.Line; readonly value: Line }
  | { readonly kind: DocKind.KeepTrailingWhitespace };

export function DOC_EMPTY(): Doc {
  return { kind: DocKind.Text, value: { kind: CowKind.Borrowed, value: NOTHING } };
}

export function DOC_LINE(): Doc {
  return { kind: DocKind.Line, value: Line.Space };
}

export function DOC_SOFTLINE(): Doc {
  return { kind: DocKind.Line, value: Line.Soft };
}

export function docIsEmptyText(self: Doc): boolean {
  if (self.kind === DocKind.Text) {
    const text = self.value;
    if (cowDeref_U8s(text).length === 0) return true;
  }
  return false;
}

/** Moves the document out and leaves `EMPTY`. */
function docTake(self: Ref<Doc>): Doc {
  "use inline";
  const old = self.value;
  self.value = DOC_EMPTY();
  return old;
}

export function docFromString(text: string): Doc {
  "use inline";
  return { kind: DocKind.Text, value: { kind: CowKind.Borrowed, value: bytesNear(text) } };
}

export function docFromBytes(text: Bytes): Doc {
  "use inline";
  return { kind: DocKind.Text, value: { kind: CowKind.Borrowed, value: text } };
}

export function docFromBuf(text: Pinned<Buf>): Doc {
  "use inline";
  return { kind: DocKind.Text, value: { kind: CowKind.Owned, value: text } };
}

export function docFromCowU8s(text: Cow<Bytes, Pinned<Buf>>): Doc {
  return { kind: DocKind.Text, value: text };
}

export function hardline(): Doc {
  "use inline";
  return { kind: DocKind.Array, value: pinned(vecOf([{ kind: DocKind.Line, value: Line.Hard }, { kind: DocKind.BreakParent }])) };
}

export function indent(contents: Doc): Doc {
  return { kind: DocKind.Indent, value: boxed<Doc>(contents) };
}

export function group(contents: Doc): Doc {
  return groupWith(contents, false);
}

function group_VecU8(contents: Pinned<Buf>): Doc {
  return groupWith_VecU8(contents, false);
}

function groupWith(contents: Doc, shouldBreak: boolean): Doc {
  "use inline";
  return { kind: DocKind.Group, contents: boxed<Doc>(contents), shouldBreak, id: 0, isConditional: false };
}

function groupWith_VecU8(contents: Pinned<Buf>, shouldBreak: boolean): Doc {
  "use inline";
  return { kind: DocKind.Group, contents: boxed<Doc>(docFromBuf(contents)), shouldBreak, id: 0, isConditional: false };
}

/** `align(" ".repeat(width), contents)` */
export function alignWithSpaces(width: u32, contents: Doc): Doc {
  "use inline";
  return { kind: DocKind.Align, first: { kind: AlignmentKind.Spaces, value: width }, second: boxed<Doc>(contents) };
}

export function fill(parts: Pinned<Vec<Doc>>): Doc {
  return { kind: DocKind.Fill, value: parts };
}

function join(separator: Doc, docs: Pinned<Vec<Doc>>): Vec<Doc> {
  const parts = pinned(roomy<Doc>(docs.length * 2));
  const all = docs.all();
  for (let index = 0; index < all.length; index++) {
    const doc = all[index];
    if (index !== 0) parts.push(cloneDoc(separator));
    parts.push(doc);
  }
  return parts.moved();
}

/** Does what Prettier's `textToDoc` does to an embedded language's document: `stripTrailingHardline(cleanDoc(doc))`. */
export function textToDoc(doc: Doc): Doc {
  const stack: Gc<Ref<Pinned<Stack>>> = new Ref<Pinned<Stack>>(Stack.new());
  const doc2 = stripTrailingHardline(clean(doc, stack.value), stack.value);
  if (stack.value.getRanOut()) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
  return doc2;
}

/** Prettier's `cleanDoc`: flattens nested arrays, drops empty strings and merges adjacent strings. */
function clean(doc: Doc, stack: Pinned<Stack>): Doc {
  if (!stack.hasRoom()) return doc;
  const leaf = doc;
  switch (leaf.kind) {
    case DocKind.Fill: {
      const parts = leaf.value;
      const parts2 = mappedList<Doc, Doc>(parts.taken().all(), item => clean(item, stack));
      const x = parts2.length;
      if (parts2.all().every(x => docIsEmptyText(x))) return DOC_EMPTY();
      if (x === 1) return parts2.swapRemove(0);
      return { kind: DocKind.Fill, value: parts2 };
    }
    case DocKind.Group: {
      const contents = leaf.contents;
      const shouldBreak = leaf.shouldBreak;
      const id = leaf.id;
      const isConditional = leaf.isConditional;
      const contents2 = clean(docTake(contents), stack);
      if (docIsEmptyText(contents2) && !shouldBreak && id === 0 && !isConditional) return DOC_EMPTY();
      if (contents2.kind === DocKind.Group && contents2.id === 0 && !contents2.isConditional) {
        const inner = contents2.shouldBreak;
        if (inner === shouldBreak && id === 0 && !isConditional) return contents2;
      }
      return { kind: DocKind.Group, contents: boxed<Doc>(contents2), shouldBreak, id, isConditional };
    }
    case DocKind.Indent: {
      const contents = leaf.value;
      const contents2 = clean(docTake(contents), stack);
      return docIsEmptyText(contents2) ? DOC_EMPTY() : { kind: DocKind.Indent, value: boxed<Doc>(contents2) };
    }
    case DocKind.Align: {
      const width = leaf.first;
      const contents = leaf.second;
      const contents2 = clean(docTake(contents), stack);
      if (docIsEmptyText(contents2)) return DOC_EMPTY();
      return { kind: DocKind.Align, first: width, second: boxed<Doc>(contents2) };
    }
    case DocKind.Dedent: {
      const contents = leaf.value;
      const contents2 = clean(docTake(contents), stack);
      return docIsEmptyText(contents2) ? DOC_EMPTY() : { kind: DocKind.Dedent, value: boxed<Doc>(contents2) };
    }
    case DocKind.DedentToRoot: {
      const contents = leaf.value;
      const contents2 = clean(docTake(contents), stack);
      return docIsEmptyText(contents2) ? DOC_EMPTY() : { kind: DocKind.DedentToRoot, value: boxed<Doc>(contents2) };
    }
    case DocKind.MarkAsRoot: {
      const contents = leaf.value;
      const contents2 = clean(docTake(contents), stack);
      return docIsEmptyText(contents2) ? DOC_EMPTY() : { kind: DocKind.MarkAsRoot, value: boxed<Doc>(contents2) };
    }
    case DocKind.LineSuffix: {
      const contents = leaf.value;
      const contents2 = clean(docTake(contents), stack);
      return docIsEmptyText(contents2) ? DOC_EMPTY() : { kind: DocKind.LineSuffix, value: boxed<Doc>(contents2) };
    }
    case DocKind.IfBreak: {
      const { breakContents, flatContents } = leaf;
      const groupId = leaf.groupId;
      const breakContents2 = clean(docTake(breakContents), stack);
      const flatContents2 = clean(docTake(flatContents), stack);
      if (docIsEmptyText(breakContents2) && docIsEmptyText(flatContents2)) return DOC_EMPTY();
      return { kind: DocKind.IfBreak, breakContents: boxed<Doc>(breakContents2), flatContents: boxed<Doc>(flatContents2), groupId };
    }
    case DocKind.Array: {
      const parts = leaf.value;
      const cleaned = pinned(roomy<Doc>(parts.length));
      for (const part of parts.taken().all()) {
        const part2 = clean(part, stack);
        if (part2.kind === DocKind.Array) {
          const parts = part2.value;
          for (const item of parts.taken().all()) {
            const last = cleaned.length - 1;
            const x = cleaned.length > 0 ? cleaned.room[last] : null;
            if (x !== null && x.kind === DocKind.Text && item.kind === DocKind.Text) {
              let cow = x.value;
              const text = item.value;
              if (cow.kind === CowKind.Borrowed) {
                cow = { kind: CowKind.Owned, value: pinned(Buf.of(cow.value)) } as Cow<Bytes, Pinned<Buf>>;
                cleaned.room[last] = { kind: DocKind.Text, value: cow } as Doc;
              }
              if (cow.kind === CowKind.Borrowed) unreachable();
              cow.value.add(cowDeref_U8s(text));
            } else {
              cleaned.push(item);
            }
          }
        } else if (!docIsEmptyText(part2)) {
          const last = cleaned.length - 1;
          const x = cleaned.length > 0 ? cleaned.room[last] : null;
          if (x !== null && x.kind === DocKind.Text && part2.kind === DocKind.Text) {
            let cow = x.value;
            const text = part2.value;
            if (cow.kind === CowKind.Borrowed) {
              cow = { kind: CowKind.Owned, value: pinned(Buf.of(cow.value)) } as Cow<Bytes, Pinned<Buf>>;
              cleaned.room[last] = { kind: DocKind.Text, value: cow } as Doc;
            }
            if (cow.kind === CowKind.Borrowed) unreachable();
            cow.value.add(cowDeref_U8s(text));
          } else {
            cleaned.push(part2);
          }
        }
      }
      const x = cleaned.length;
      if (x === 0) return DOC_EMPTY();
      if (x === 1) return cleaned.swapRemove(0);
      return { kind: DocKind.Array, value: cleaned };
    }
    case DocKind.Text:
    case DocKind.Line:
    case DocKind.LineSuffixBoundary:
    case DocKind.BreakParent:
    case DocKind.KeepTrailingWhitespace: {
      const ref = new Ref<Doc>(doc);
      const result = docTake(ref);
      doc = ref.value;
      return result;
    }
  }
}

/** Prettier's `stripTrailingHardlineFromDoc`. `doc` must already be clean. */
function stripTrailingHardline(doc: Doc, stack: Pinned<Stack>): Doc {
  if (!stack.hasRoom()) return doc;
  const x = doc;
  matched: {
    let contents: Gc<Ref<Doc>>;
    let parts: Pinned<Vec<Doc>>;
    arm2: {
      switch (x.kind) {
        case DocKind.Indent:
          contents = x.value;
          break;
        case DocKind.LineSuffix:
          contents = x.value;
          break;
        case DocKind.Group:
          contents = x.contents;
          break;
        case DocKind.IfBreak: {
          const { breakContents, flatContents } = x;
          breakContents.value = stripTrailingHardline(docTake(breakContents), stack);
          flatContents.value = stripTrailingHardline(docTake(flatContents), stack);
          break matched;
        }
        case DocKind.Fill:
          parts = x.value;
          break arm2;
        case DocKind.Array:
          parts = x.value;
          break arm2;
        case DocKind.Text: {
          let text = x.value;
          const all = cowDeref_U8s(text);
          const x2 = lastPositionFrom(0, all.length, i => {
            const b = all[i];
            return !(b === 10 || b === 13);
          });
          const len = x2 !== null ? x2 + 1 : 0;
          const x3 = text;
          if (x3.kind === CowKind.Borrowed) {
            let text2 = x3.value;
            text2 = cut(text2, 0, len);
            text = { kind: CowKind.Borrowed, value: text2 } as Cow<Bytes, Pinned<Buf>>;
            doc = { kind: DocKind.Text, value: text } as Doc;
          } else {
            x3.value.truncate(len);
          }
          break matched;
        }
        case DocKind.Align:
        case DocKind.Dedent:
        case DocKind.DedentToRoot:
        case DocKind.MarkAsRoot:
        case DocKind.Line:
        case DocKind.LineSuffixBoundary:
        case DocKind.BreakParent:
        case DocKind.KeepTrailingWhitespace:
          break matched;
      }
      contents.value = stripTrailingHardline(docTake(contents), stack);
      break matched;
    }
    for (;;) {
      const item = parts.length >= 2 ? parts.room[parts.length - 2] : null;
      const partsItem = parts.length >= 2 ? parts.room[parts.length - 1] : null;
      if (!(
        parts.length >= 2 &&
        item !== null &&
        item.kind === DocKind.Line &&
        partsItem !== null &&
        partsItem.kind === DocKind.BreakParent
      ))
        break;
      parts.truncate(parts.length - 2);
    }
    const last = parts.length - 1;
    if (parts.length > 0) {
      const ref = new Ref<Doc>(parts.room[last]);
      const doc = docTake(ref);
      parts.room[last] = ref.value;
      const next = stripTrailingHardline(doc, stack);
      parts.room[last] = next;
    }
  }
  return doc;
}

/** Prettier's `replaceEndOfLine(text, literallineWithoutBreakParent)`. */
export function replaceEndOfLineWithLiteralLines(text: Cow<Bytes, Pinned<Buf>>): Doc {
  if (!containsChar(cowDeref_U8s(text), 10)) return { kind: DocKind.Text, value: text };
  const iterator = split(cowDeref_U8s(text), letters("\n"));
  const lines = pinned(new Vec<Doc>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) lines.push(docFromBuf(Buf.of(next)));
  return { kind: DocKind.Array, value: pinned(join({ kind: DocKind.Line, value: Line.Literal }, lines)) };
}

/** How `indent`, `align` and friends change the indentation. */
export const enum IndentCommandKind {
  Indent,
  Align,
  Dedent,
  DedentToRoot,
  MarkAsRoot,
}
export type IndentCommand =
  | { readonly kind: IndentCommandKind.Indent }
  | { readonly kind: IndentCommandKind.Align; readonly value: Alignment }
  | { readonly kind: IndentCommandKind.Dedent }
  | { readonly kind: IndentCommandKind.DedentToRoot }
  | { readonly kind: IndentCommandKind.MarkAsRoot };

/**
 * One entry of a flattened document. A container is a start element and an end element, and the start stores the end's
 * index.
 */
const enum ElementKind {
  /** A range of `Elements.texts`, and its width. */
  Text,
  Line,
  /** `hardline` */
  HardLine,
  /** Already applied when it was written (see `breakGroups`). */
  BreakParent,
  LineSuffixBoundary,
  /** A removed element. */
  Nothing,
  /** `Doc.KeepTrailingWhitespace` */
  KeepTrailingWhitespace,
  /**
   * A group that contains only the text that follows. It only affects the printer at its start, so it has no end
   * element.
   */
  TextGroup,
  StartGroup,
  /** An index into `Elements.indents`. */
  StartIndent,
  /** Ends a group or an indentation. */
  End,
  StartFill,
  EndFill,
  /** An item of a `fill`. Contents and separators alternate. */
  StartItem,
  EndItem,
  /** Followed by the contents for a broken group, then `Else`, then the flat contents. */
  StartIfBreak,
  Else,
  StartLineSuffix,
}
type Element =
  | { readonly kind: ElementKind.Text; readonly start: u32; readonly len: u32; readonly width: u32 }
  | { readonly kind: ElementKind.Line; readonly value: Line }
  | { readonly kind: ElementKind.HardLine }
  | { readonly kind: ElementKind.BreakParent }
  | { readonly kind: ElementKind.LineSuffixBoundary }
  | { readonly kind: ElementKind.Nothing }
  | { readonly kind: ElementKind.KeepTrailingWhitespace }
  | { readonly kind: ElementKind.TextGroup }
  | {
      readonly kind: ElementKind.StartGroup;
      readonly end: u32;
      readonly id: u32;
      readonly shouldBreak: boolean;
      readonly isConditional: boolean;
      readonly isPlain: boolean;
    }
  | { readonly kind: ElementKind.StartIndent; readonly value: u32 }
  | { readonly kind: ElementKind.End }
  | { readonly kind: ElementKind.StartFill }
  | { readonly kind: ElementKind.EndFill }
  | { readonly kind: ElementKind.StartItem; readonly end: u32 }
  | { readonly kind: ElementKind.EndItem }
  | { readonly kind: ElementKind.StartIfBreak; readonly otherwise: u32; readonly end: u32; readonly groupId: u32 }
  | { readonly kind: ElementKind.Else; readonly end: u32 }
  | { readonly kind: ElementKind.StartLineSuffix; readonly end: u32 };

/** Arguments of `startGroup`. */
export class Group implements Value {
  constructor(
    readonly shouldBreak: boolean,
    /** If nonzero, an `ifBreak` can refer to the group by this id. */
    readonly id: u32,
    /** `conditionalGroup([contents])` */
    readonly isConditional: boolean,
  ) {}

  static default(): Group {
    return new Group(false, 0, false);
  }
}

/** A flattened document. It's written front to back. */
export class Elements implements Value {
  constructor(
    /** Index 0 is a `hardlineWithoutBreakParent`, which the printer jumps to at a `lineSuffixBoundary`. */
    readonly list: Inline<Pinned<Vec<Element>>>,
    readonly texts: Inline<Pinned<Buf>>,
    readonly indents: Inline<Pinned<Vec<IndentCommand>>>,
    /** Start indexes of the containers that are still open. */
    readonly open: Inline<Pinned<Vec<u32>>>,
    /** The same, for groups only. */
    readonly openGroups: Inline<Pinned<Vec<u32>>>,
    /** The first `groupsMarkedNotPlain` entries of `openGroups` are already marked as not plain. */
    public groupsMarkedNotPlain: usize,
    /**
     * The first `settled` elements of `list` can't be merged or moved anymore, because `position` handed out an index
     * after them.
     */
    public settled: usize,
    /** A `Doc` was too deep to write completely. */
    public isNestedTooDeeply: boolean,
  ) {}

  moved(): Elements {
    return new Elements(
      this.list.moved(),
      this.texts.moved(),
      this.indents.moved(),
      this.open.moved(),
      this.openGroups.moved(),
      this.groupsMarkedNotPlain,
      this.settled,
      this.isNestedTooDeeply,
    );
  }

  static default(): Elements {
    "use inline";
    return new Elements(
      /* list */ vecOf<Element>([{ kind: ElementKind.Line, value: Line.Hard }]),
      /* texts */ new Buf(),
      /* indents */ new Vec<IndentCommand>(),
      /* open */ new Vec<u32>(),
      /* openGroups */ new Vec<u32>(),
      /* groupsMarkedNotPlain */ 0,
      /* settled */ 1,
      /* isNestedTooDeeply */ false,
    );
  }

  clear(this: Pinned<Elements>): void {
    this.list.truncate(1);
    this.texts.length = 0;
    this.indents.length = 0;
    this.open.length = 0;
    this.openGroups.length = 0;
    this.groupsMarkedNotPlain = 0;
    this.settled = 1;
    this.isNestedTooDeeply = false;
  }

  /** Marks every open group as not plain. Called before writing anything that prints differently in a broken group. */
  markGroupsNotPlain(this: Pinned<Elements>): void {
    const from = this.groupsMarkedNotPlain;
    const end = this.openGroups.length;
    for (let index = from; index < end; index++) {
      const at = this.openGroups.room[index];
      const item = this.list.room[at];
      if (item.kind === ElementKind.StartGroup) {
        let isPlain2 = item.isPlain;
        isPlain2 = false;
        this.list.room[at] = withIsPlainOfElement(this.list.room[at], isPlain2);
      }
    }
    this.groupsMarkedNotPlain = this.openGroups.length;
  }

  text(this: Pinned<Elements>, text: Bytes): void {
    "use inline";
    if (text.length === 0) return;
    const start = this.texts.length >>> 0;
    this.texts.add(text);
    this.addText(start, text.length >>> 0, stringWidth(text) >>> 0);
  }

  /**
   * Like `text`, for the printers' own literals. They're printable ASCII, so the width equals the length. Inlined
   * because the length is usually a constant at the call site.
   */
  token(this: Pinned<Elements>, text: string): void {
    "use inline";
    if (text === "") return;
    const start = this.texts.length >>> 0;
    const len = text.length >>> 0;
    this.texts.addText(text);
    this.addText(start, len, len);
  }

  /** Merges the text into the previous element if the two are adjacent both in `list` and in `texts`. */
  addText(this: Pinned<Elements>, start: u32, len: u32, width: u32): void {
    const item = this.settled <= this.list.length && this.list.length - this.settled >= 1 ? this.list.room[this.list.length - 1] : null;
    if (this.settled <= this.list.length && this.list.length - this.settled >= 1 && item !== null && item.kind === ElementKind.Text) {
      const lastStart = item.start;
      let lastLen: u32 = item.len;
      let lastWidth: u32 = item.width;
      if ((lastStart + lastLen) >>> 0 === start) {
        lastLen = (lastLen + len) >>> 0;
        this.list.room[this.list.length - 1] = withLenOfElement(this.list.room[this.list.length - 1], lastLen);
        lastWidth = (lastWidth + width) >>> 0;
        this.list.room[this.list.length - 1] = withWidthOfElement(this.list.room[this.list.length - 1], lastWidth);
        return;
      }
    }
    this.list.push({ kind: ElementKind.Text, start, len, width });
  }

  /**
   * Starts a group around the text written next. Its position within a run of text doesn't matter, nor does the
   * number of groups, so a single marker goes before the whole run.
   */
  textGroup(this: Pinned<Elements>): void {
    const item = this.settled <= this.list.length && this.list.length - this.settled >= 1 ? this.list.room[this.list.length - 1] : null;
    const item2 = this.settled <= this.list.length && this.list.length - this.settled >= 2 ? this.list.room[this.list.length - 2] : null;
    const item3 = this.settled <= this.list.length && this.list.length - this.settled >= 2 ? this.list.room[this.list.length - 1] : null;
    if (
      this.settled <= this.list.length &&
      ((this.list.length - this.settled >= 1 && item !== null && item.kind === ElementKind.TextGroup) ||
        (this.list.length - this.settled >= 2 &&
          item2 !== null &&
          item2.kind === ElementKind.TextGroup &&
          item3 !== null &&
          item3.kind === ElementKind.Text))
    )
      return;
    if (
      this.settled <= this.list.length &&
      this.list.length - this.settled >= 1 &&
      this.list.room[this.list.length - 1].kind === ElementKind.Text
    ) {
      const text = this.list.room[this.list.length - 1];
      this.list.room[this.list.length - 1] = { kind: ElementKind.TextGroup } as Element;
      this.list.push(text);
      return;
    }
    this.list.push({ kind: ElementKind.TextGroup });
  }

  line(this: Pinned<Elements>, line: Line): void {
    "use inline";
    this.markGroupsNotPlain();
    this.list.push({ kind: ElementKind.Line, value: line });
  }

  /** `hardline` */
  hardLine(this: Pinned<Elements>): void {
    "use inline";
    this.markGroupsNotPlain();
    this.list.push({ kind: ElementKind.HardLine });
    this.breakGroups();
  }

  breakParent(this: Pinned<Elements>): void {
    "use inline";
    this.list.push({ kind: ElementKind.BreakParent });
    this.breakGroups();
  }

  /** Does what Prettier's `propagateBreaks` does for a `breakParent`. */
  breakGroups(this: Pinned<Elements>): void {
    const all = this.openGroups.all();
    outer: for (let i = all.length - 1; i >= 0; i--) {
      const group = all[i];
      // The groups around it are already broken too.
      const item = this.list.room[group];
      switch (item.kind) {
        case ElementKind.StartGroup: {
          if (item.shouldBreak) break outer;
          if (item.isConditional) break outer;
          let shouldBreak: boolean = item.shouldBreak;
          shouldBreak = true;
          this.list.room[group] = withShouldBreakOfElement(this.list.room[group], shouldBreak);
          break;
        }
      }
    }
  }

  keepTrailingWhitespace(this: Pinned<Elements>): void {
    this.list.push({ kind: ElementKind.KeepTrailingWhitespace });
  }

  lineSuffixBoundary(this: Pinned<Elements>): void {
    "use inline";
    this.markGroupsNotPlain();
    this.list.push({ kind: ElementKind.LineSuffixBoundary });
  }

  start(this: Pinned<Elements>, element: Element): void {
    "use inline";
    this.open.push(this.list.length);
    this.list.push(element);
  }

  /** Closes the innermost open container, if any, with `last`. */
  end(this: Pinned<Elements>, last: Element): void {
    if (this.open.length === 0) return;
    const start = this.open.pop();
    const at = this.list.length;
    const item = this.list.room[start];
    switch (item.kind) {
      case ElementKind.StartGroup: {
        let end: u32 = item.end;
        end = at;
        this.list.room[start] = withEndOfElement(this.list.room[start], end);
        break;
      }
      case ElementKind.StartItem: {
        let end: u32 = item.end;
        end = at;
        this.list.room[start] = { kind: ElementKind.StartItem, end } as Element;
        break;
      }
      case ElementKind.StartIfBreak: {
        let end: u32 = item.end;
        end = at;
        this.list.room[start] = withEndOfElement(this.list.room[start], end);
        break;
      }
      case ElementKind.Else: {
        let end: u32 = item.end;
        end = at;
        this.list.room[start] = { kind: ElementKind.Else, end } as Element;
        break;
      }
      case ElementKind.StartLineSuffix: {
        let end: u32 = item.end;
        end = at;
        this.list.room[start] = { kind: ElementKind.StartLineSuffix, end } as Element;
        break;
      }
    }
    this.list.push(last);
  }

  startGroup(this: Pinned<Elements>, group: Group): void {
    const { shouldBreak, id, isConditional } = group;
    if (shouldBreak) this.breakGroups();
    // This group's mode depends on the groups around it, and an `ifBreak` elsewhere depends on this group's mode.
    if (id !== 0) this.markGroupsNotPlain();
    this.openGroups.push(this.list.length);
    this.start({ kind: ElementKind.StartGroup, end: 0, id, shouldBreak, isConditional, isPlain: id === 0 });
  }

  endGroup(this: Pinned<Elements>): void {
    if (this.openGroups.length > 0) this.openGroups.pop();
    this.groupsMarkedNotPlain = Math.min(this.groupsMarkedNotPlain, this.openGroups.length);
    const start = this.open.length > 0 ? this.open.room[this.open.length - 1] : 0;
    if (start < this.settled) {
      this.end({ kind: ElementKind.End });
      return;
    }
    const item = start <= this.list.length && this.list.length - start >= 1 ? this.list.room[start] : null;
    let text: [u32, u32, u32] | null;
    if (
      start <= this.list.length &&
      this.list.length - start >= 1 &&
      item !== null &&
      item.kind === ElementKind.StartGroup &&
      item.isPlain &&
      !item.shouldBreak
    ) {
      const contents = subarray(this.list.room, start + 1, this.list.length);
      const contentsItem = contents.length === 1 ? contents[0] : null;
      if (contents.length === 0 || (contents.length === 1 && contentsItem !== null && contentsItem.kind === ElementKind.TextGroup)) {
        text = null;
      } else {
        const item = contents.length === 1 ? contents[0] : null;
        const contentsItem = contents.length === 2 ? contents[0] : null;
        const item2 = contents.length === 2 ? contents[1] : null;
        const item3 = contents.length === 1 ? contents[0] : null;
        const item4 = contents.length === 2 ? contents[1] : null;
        if (
          (contents.length === 1 && item !== null && item.kind === ElementKind.Text) ||
          (contents.length === 2 &&
            contentsItem !== null &&
            contentsItem.kind === ElementKind.TextGroup &&
            item2 !== null &&
            item2.kind === ElementKind.Text)
        ) {
          const start =
            contents.length === 1 && item !== null && item.kind === ElementKind.Text
              ? getStartOfElement(item3!)
              : contents.length === 2 &&
                  contentsItem !== null &&
                  contentsItem.kind === ElementKind.TextGroup &&
                  item2 !== null &&
                  item2.kind === ElementKind.Text
                ? getStartOfElement(item4!)
                : unreachable();
          const len =
            contents.length === 1 && item !== null && item.kind === ElementKind.Text
              ? getLenOfElement(item3!)
              : contents.length === 2 &&
                  contentsItem !== null &&
                  contentsItem.kind === ElementKind.TextGroup &&
                  item2 !== null &&
                  item2.kind === ElementKind.Text
                ? getLenOfElement(item4!)
                : unreachable();
          const width =
            contents.length === 1 && item !== null && item.kind === ElementKind.Text
              ? getWidthOfElement(item3!)
              : contents.length === 2 &&
                  contentsItem !== null &&
                  contentsItem.kind === ElementKind.TextGroup &&
                  item2 !== null &&
                  item2.kind === ElementKind.Text
                ? getWidthOfElement(item4!)
                : unreachable();
          text = [start, len, width];
        } else {
          this.end({ kind: ElementKind.End });
          return;
        }
      }
    } else {
      this.end({ kind: ElementKind.End });
      return;
    }
    if (this.open.length > 0) this.open.pop();
    this.list.truncate(start);
    this.textGroup();
    if (text !== null) {
      const [start, len, width] = text;
      this.addText(start, len, width);
    }
  }

  startIndent(this: Pinned<Elements>, command: IndentCommand): void {
    let known: usize | null;
    if (command.kind === IndentCommandKind.Align && command.value.kind === AlignmentKind.IfBreak) {
      // Each group id has only one of these, so there's nothing to reuse.
      known = null;
    } else {
      const all = this.indents.all();
      known = positionFrom(0, all.length, i => equalsIndentCommand(all[i], command));
    }
    let index: usize;
    if (known !== null) {
      index = known;
    } else {
      this.indents.push(command);
      index = this.indents.length - 1;
    }
    this.start({ kind: ElementKind.StartIndent, value: index >>> 0 });
  }

  endIndent(this: Pinned<Elements>): void {
    this.end({ kind: ElementKind.End });
  }

  startFill(this: Pinned<Elements>): void {
    this.start({ kind: ElementKind.StartFill });
  }

  endFill(this: Pinned<Elements>): void {
    this.end({ kind: ElementKind.EndFill });
  }

  startItem(this: Pinned<Elements>): void {
    this.start({ kind: ElementKind.StartItem, end: 0 });
  }

  endItem(this: Pinned<Elements>): void {
    this.end({ kind: ElementKind.EndItem });
  }

  /** Starts an `ifBreak`. The contents for a broken group come first. */
  startIfBreak(this: Pinned<Elements>, groupId: u32): void {
    "use inline";
    this.markGroupsNotPlain();
    this.start({ kind: ElementKind.StartIfBreak, otherwise: 0, end: 0, groupId });
  }

  /** Starts the flat contents of an `ifBreak`. */
  otherwise(this: Pinned<Elements>): void {
    const at = this.list.length;
    if (this.open.length > 0) {
      const start = this.open.room[this.open.length - 1];
      const item = this.list.room[start];
      if (item.kind === ElementKind.StartIfBreak) {
        let otherwise: u32 = item.otherwise;
        otherwise = at;
        this.list.room[start] = withOtherwiseOfElement(this.list.room[start], otherwise);
      }
    }
    this.start({ kind: ElementKind.Else, end: 0 });
  }

  endIfBreak(this: Pinned<Elements>): void {
    "use inline";
    // `Else` and `StartIfBreak` have the same end index.
    this.end({ kind: ElementKind.Nothing });
    if (this.list.length > 0) this.list.pop();
    this.end({ kind: ElementKind.Nothing });
  }

  startLineSuffix(this: Pinned<Elements>): void {
    "use inline";
    this.markGroupsNotPlain();
    this.start({ kind: ElementKind.StartLineSuffix, end: 0 });
  }

  endLineSuffix(this: Pinned<Elements>): void {
    this.end({ kind: ElementKind.Nothing });
  }

  /** Returns the index of the next element, for `removeLinesFrom`. Pins the elements before it. */
  position(this: Pinned<Elements>): usize {
    "use inline";
    this.settled = this.list.length;
    return this.settled;
  }

  /** Prettier's `removeLines`, applied to every element from `start` on. */
  removeLinesFrom(this: Pinned<Elements>, start: usize): void {
    let from: usize = start;
    for (;;) {
      if (from >= this.list.length) break;
      const item = this.list.room[from];
      switch (item.kind) {
        case ElementKind.Line:
          if (item.value === Line.Space) {
            const start = this.texts.length >>> 0;
            this.texts.push(ch(" "));
            this.list.room[from] = { kind: ElementKind.Text, start, len: 1, width: 1 } as Element;
            break;
          }
          if (item.value === Line.Soft) {
            this.list.room[from] = { kind: ElementKind.Nothing } as Element;
            break;
          }
          break;
        case ElementKind.StartIfBreak: {
          const otherwise = item.otherwise;
          // Keep only the flat contents.
          const to = Math.max(otherwise, from) + 1;
          this.list.room.fill({ kind: ElementKind.Nothing }, from, to);
          from = otherwise;
          break;
        }
      }
      from++;
    }
  }

  insert(this: Pinned<Elements>, at: usize, inserted: Lasting<Element[]>): void {
    const count = inserted.length;
    const all = this.list.all();
    for (let i = 0; i < all.length; i++) {
      const item = all[i];
      switch (item.kind) {
        case ElementKind.StartGroup: {
          let end: u32 = item.end;
          if (end >= at) {
            end = (end + count) >>> 0;
            all[i] = withEndOfElement(all[i], end);
          }
          break;
        }
        case ElementKind.StartItem: {
          let end: u32 = item.end;
          if (end >= at) {
            end = (end + count) >>> 0;
            all[i] = { kind: ElementKind.StartItem, end } as Element;
          }
          break;
        }
        case ElementKind.Else: {
          let end: u32 = item.end;
          if (end >= at) {
            end = (end + count) >>> 0;
            all[i] = { kind: ElementKind.Else, end } as Element;
          }
          break;
        }
        case ElementKind.StartLineSuffix: {
          let end: u32 = item.end;
          if (end >= at) {
            end = (end + count) >>> 0;
            all[i] = { kind: ElementKind.StartLineSuffix, end } as Element;
          }
          break;
        }
        case ElementKind.StartIfBreak: {
          let otherwise: u32 = item.otherwise;
          let end: u32 = item.end;
          if (otherwise >= at) {
            otherwise = (otherwise + count) >>> 0;
            all[i] = withOtherwiseOfElement(all[i], otherwise);
          }
          if (end >= at) {
            end = (end + count) >>> 0;
            all[i] = withEndOfElement(all[i], end);
          }
          break;
        }
      }
    }
    const all2 = this.open.all();
    for (let i = 0; i < all2.length; i++) if (all2[i] >= at) all2[i] = (all2[i] + count) >>> 0;
    const all3 = this.openGroups.all();
    for (let i = 0; i < all3.length; i++) if (all3[i] >= at) all3[i] = (all3[i] + count) >>> 0;
    this.list.splice(at, at, vecOf(inserted.slice()));
    this.settled = this.list.length;
  }

  /**
   * Call inside an item of a `fill`. Closes the `fill` and nests it at the start of the first item of a new `fill`.
   * That item stays open.
   */
  nestFill(this: Pinned<Elements>): void {
    this.endItem();
    if (this.open.length === 0) return;
    const start = this.open.room[this.open.length - 1];
    this.endFill();
    this.insert(start, [{ kind: ElementKind.StartFill }, { kind: ElementKind.StartItem, end: 0 }]);
    this.open.pushAll(start, (start + 1) >>> 0);
  }

  /** Call inside an item of a `fill`. Inserts an empty item and a `hardline` separator before the `fill`'s items. */
  startFillWithHardLine(this: Pinned<Elements>): void {
    if (this.open.length < 2) return;
    const fill = this.open.room[this.open.length - 2];
    const at = (fill + 1) >>> 0;
    this.insert(at, [
      { kind: ElementKind.StartItem, end: (at + 1) >>> 0 },
      { kind: ElementKind.EndItem },
      { kind: ElementKind.StartItem, end: (at + 4) >>> 0 },
      { kind: ElementKind.HardLine },
      { kind: ElementKind.EndItem },
    ]);
    this.markGroupsNotPlain();
    this.breakGroups();
  }

  /** Ends a `fill` the way `cleanDoc` would leave it: a `fill` with a single item becomes that item. */
  endCleanedFill(this: Pinned<Elements>): void {
    if (this.open.length > 0) {
      const start = this.open.room[this.open.length - 1];
      const at = start + 1;
      const element = at < this.list.length ? this.list.room[at] : null;
      if (element !== null && element.kind === ElementKind.StartItem && element.end + 1 === this.list.length) {
        this.endFillAsArray();
        return;
      }
    }
    this.endFill();
  }

  /** Ends a `fill`, but turns it into a plain array of its items. */
  endFillAsArray(this: Pinned<Elements>): void {
    if (this.open.length === 0) return;
    const start = this.open.pop();
    let at: usize = start;
    this.list.room[at] = { kind: ElementKind.Nothing } as Element;
    at++;
    for (;;) {
      const element = at < this.list.length ? this.list.room[at] : null;
      if (!(element !== null && element.kind === ElementKind.StartItem)) break;
      const end = element.end;
      this.list.room[at] = { kind: ElementKind.Nothing } as Element;
      this.list.room[end] = { kind: ElementKind.Nothing } as Element;
      at = end + 1;
    }
  }

  /** Appends `doc`. */
  document(this: Pinned<Elements>, doc: Doc): void {
    this.write(doc, init());
  }

  write(this: Pinned<Elements>, doc: Doc, stackCheck: StackCheck): void {
    if (!isSafeToRecurse(stackCheck)) {
      this.isNestedTooDeeply = true;
      return;
    }
    switch (doc.kind) {
      case DocKind.Text: {
        const text = doc.value;
        this.text(cowDeref_U8s(text));
        return;
      }
      case DocKind.Array: {
        const parts = doc.value;
        for (const part of parts.all()) this.write(part, stackCheck);
        return;
      }
      case DocKind.Indent: {
        const contents = doc.value;
        const command: IndentCommand = { kind: IndentCommandKind.Indent };
        const contents2 = contents.value;
        this.startIndent(command);
        this.write(contents2, stackCheck);
        this.endIndent();
        return;
      }
      case DocKind.Align: {
        if (doc.first.kind === AlignmentKind.Spaces && (doc.first.value as u32) === 0) {
          const contents = doc.second;
          this.write(contents.value, stackCheck);
          return;
        }
        const alignment = doc.first;
        const contents = doc.second;
        const command: IndentCommand = { kind: IndentCommandKind.Align, value: alignment };
        const contents2 = contents.value;
        this.startIndent(command);
        this.write(contents2, stackCheck);
        this.endIndent();
        return;
      }
      case DocKind.Dedent: {
        const contents = doc.value;
        const command: IndentCommand = { kind: IndentCommandKind.Dedent };
        const contents2 = contents.value;
        this.startIndent(command);
        this.write(contents2, stackCheck);
        this.endIndent();
        return;
      }
      case DocKind.DedentToRoot: {
        const contents = doc.value;
        const command: IndentCommand = { kind: IndentCommandKind.DedentToRoot };
        const contents2 = contents.value;
        this.startIndent(command);
        this.write(contents2, stackCheck);
        this.endIndent();
        return;
      }
      case DocKind.MarkAsRoot: {
        const contents = doc.value;
        const command: IndentCommand = { kind: IndentCommandKind.MarkAsRoot };
        const contents2 = contents.value;
        this.startIndent(command);
        this.write(contents2, stackCheck);
        this.endIndent();
        return;
      }
      case DocKind.Group: {
        const contents = doc.contents;
        this.startGroup(new Group(doc.shouldBreak, doc.id, doc.isConditional));
        this.write(contents.value, stackCheck);
        this.endGroup();
        return;
      }
      case DocKind.Fill: {
        const parts = doc.value;
        this.startFill();
        for (const part of parts.all()) {
          this.startItem();
          this.write(part, stackCheck);
          this.endItem();
        }
        this.endFill();
        return;
      }
      case DocKind.IfBreak: {
        const { breakContents, flatContents } = doc;
        this.startIfBreak(doc.groupId);
        this.write(breakContents.value, stackCheck);
        this.otherwise();
        this.write(flatContents.value, stackCheck);
        this.endIfBreak();
        return;
      }
      case DocKind.LineSuffix: {
        const contents = doc.value;
        this.startLineSuffix();
        this.write(contents.value, stackCheck);
        this.endLineSuffix();
        return;
      }
      case DocKind.LineSuffixBoundary:
        this.lineSuffixBoundary();
        return;
      case DocKind.BreakParent:
        this.breakParent();
        return;
      case DocKind.Line: {
        const line = doc.value;
        this.line(line);
        return;
      }
      case DocKind.KeepTrailingWhitespace:
        this.keepTrailingWhitespace();
        return;
    }
  }

  toTree(this: Pinned<Elements>): Doc {
    const stack = pinned(Stack.forTree());
    let at: usize = 1;
    const stack2: Gc<Ref<Pinned<Stack>>> = new Ref<Pinned<Stack>>(stack);
    const ref = new Ref<usize>(at);
    const result = pinned(this.treeUpTo(ref, this.list.length, stack2.value));
    at = ref.value;
    const tree: Doc = { kind: DocKind.Array, value: result };
    if (this.isNestedTooDeeply || stack2.value.getRanOut()) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
    return tree;
  }

  treeUpTo(this: Pinned<Elements>, at: Ref<usize>, end: usize, stack: Pinned<Stack>): Vec<Doc> {
    const parts = pinned(new Vec<Doc>());
    if (!stack.hasRoom()) return parts.moved();
    while (at.value < end) {
      const element = this.list.room[at.value];
      at.value++;
      let doc: Doc;
      switch (element.kind) {
        case ElementKind.Text: {
          const { start, len } = element;
          doc = docFromBuf(Buf.of(cut(this.texts.room, start, (start + len) >>> 0)));
          break;
        }
        case ElementKind.HardLine:
          doc = hardline();
          break;
        case ElementKind.BreakParent:
          doc = { kind: DocKind.BreakParent };
          break;
        case ElementKind.Line: {
          const line = element.value;
          doc = { kind: DocKind.Line, value: line };
          break;
        }
        case ElementKind.LineSuffixBoundary:
          doc = { kind: DocKind.LineSuffixBoundary };
          break;
        case ElementKind.KeepTrailingWhitespace:
          doc = { kind: DocKind.KeepTrailingWhitespace };
          break;
        case ElementKind.TextGroup: {
          const at2 = at.value;
          const element = at2 < this.list.length ? this.list.room[at2] : null;
          if (element !== null && element.kind === ElementKind.Text && at.value < end) {
            const { start, len } = element;
            at.value++;
            doc = group_VecU8(Buf.of(cut(this.texts.room, start, (start + len) >>> 0)));
          } else {
            doc = group(DOC_EMPTY());
          }
          break;
        }
        case ElementKind.StartGroup: {
          const { end, id, shouldBreak, isConditional } = element;
          // Reads a container's contents and skips its end element.
          const contents: Doc = { kind: DocKind.Array, value: this.treeUpTo(at, end, stack) };
          at.value = end + 1;
          doc = { kind: DocKind.Group, contents: boxed<Doc>(contents), shouldBreak, id, isConditional };
          break;
        }
        case ElementKind.StartIndent: {
          const command = element.value;
          const end = this.endOfIndent(at.value);
          const end2 = end >>> 0;
          const contents: Doc = { kind: DocKind.Array, value: this.treeUpTo(at, end2, stack) } as Doc;
          at.value = end2 + 1;
          const contents2 = boxed(contents);
          const indent = this.indents.room[command];
          switch (indent.kind) {
            case IndentCommandKind.Indent:
              doc = { kind: DocKind.Indent, value: contents2 };
              break;
            case IndentCommandKind.Align: {
              const alignment = indent.value;
              doc = { kind: DocKind.Align, first: alignment, second: contents2 };
              break;
            }
            case IndentCommandKind.Dedent:
              doc = { kind: DocKind.Dedent, value: contents2 };
              break;
            case IndentCommandKind.DedentToRoot:
              doc = { kind: DocKind.DedentToRoot, value: contents2 };
              break;
            case IndentCommandKind.MarkAsRoot:
              doc = { kind: DocKind.MarkAsRoot, value: contents2 };
              break;
          }
          break;
        }
        case ElementKind.StartFill: {
          const items = pinned(new Vec<Doc>());
          for (;;) {
            const at2 = at.value;
            const element = at2 < this.list.length ? this.list.room[at2] : null;
            if (!(element !== null && element.kind === ElementKind.StartItem)) break;
            const end = element.end;
            at.value++;
            const contents: Doc = { kind: DocKind.Array, value: this.treeUpTo(at, end, stack) } as Doc;
            at.value = end + 1;
            items.push(boxed(contents).value);
          }
          at.value++;
          doc = { kind: DocKind.Fill, value: items };
          break;
        }
        case ElementKind.StartIfBreak: {
          const { otherwise, end, groupId } = element;
          const contents: Doc = { kind: DocKind.Array, value: this.treeUpTo(at, otherwise, stack) } as Doc;
          at.value = otherwise + 1;
          const breakContents = boxed(contents);
          const contents2: Doc = { kind: DocKind.Array, value: this.treeUpTo(at, end, stack) } as Doc;
          at.value = end + 1;
          doc = { kind: DocKind.IfBreak, breakContents, flatContents: boxed<Doc>(contents2), groupId };
          break;
        }
        case ElementKind.StartLineSuffix: {
          const end = element.end;
          const contents: Doc = { kind: DocKind.Array, value: this.treeUpTo(at, end, stack) } as Doc;
          at.value = end + 1;
          doc = { kind: DocKind.LineSuffix, value: boxed<Doc>(contents) };
          break;
        }
        case ElementKind.Nothing:
        case ElementKind.End:
        case ElementKind.EndFill:
        case ElementKind.StartItem:
        case ElementKind.EndItem:
        case ElementKind.Else:
          continue;
      }
      parts.push(doc);
    }
    return parts.moved();
  }

  /** Returns the index of the `End` of the indentation whose contents start at `from`. */
  endOfIndent(this: Pinned<Elements>, from: usize): usize {
    let depth: usize = 0;
    let at: usize = from;
    outer: for (;;) {
      if (at >= this.list.length) break;
      const element = this.list.room[at];
      switch (element.kind) {
        case ElementKind.StartGroup:
          at = element.end;
          break;
        case ElementKind.StartIndent:
          depth++;
          break;
        case ElementKind.End:
          if (depth === 0) break outer;
          depth--;
          break;
      }
      at++;
    }
    return at;
  }
}

const enum Mode {
  Break,
  Flat,
}

/** Prettier's `Indent`. */
class Indent implements Value {
  constructor(
    /**
     * The indentation whose `queue` is this one's without its last entry. The queue only has `Indent` and `Align`
     * entries. `null` if the queue is empty.
     */
    public beforeLast: u32 | null,
    /**
     * `value` is `after`'s `value` followed by `last`. Storing the whole string for each indentation would be
     * quadratic in the depth.
     */
    public after: u32,
    public last: IndentPart,
    /** Length of `value` in bytes. */
    public bytes: usize,
    /** Set if `value` is a single byte repeated, which it nearly always is. */
    public only: u8 | null,
    public length: usize,
    public root: u32,
    /** Indentations already derived from this one. */
    readonly derived: Inline<Pinned<Vec<[IndentCommand, u32]>>>,
  ) {}

  moved(): Indent {
    return new Indent(this.beforeLast, this.after, this.last, this.bytes, this.only, this.length, this.root, this.derived.moved());
  }

  become(this: Pinned<Indent>, other: Indent): void {
    this.beforeLast = other.beforeLast;
    this.after = other.after;
    this.last = other.last;
    this.bytes = other.bytes;
    this.only = other.only;
    this.length = other.length;
    this.root = other.root;
    this.derived.become(other.derived);
  }
}

const enum IndentPartKind {
  Nothing,
  Tab,
  Padding,
  Text,
}
type IndentPart =
  | { readonly kind: IndentPartKind.Nothing }
  | { readonly kind: IndentPartKind.Tab }
  | { readonly kind: IndentPartKind.Padding; readonly value: usize }
  | { readonly kind: IndentPartKind.Text; readonly value: string };

/** State to restore when the container being printed ends. */
class Frame implements Value {
  constructor(
    readonly mode: Mode,
    readonly indent: u32,
    /**
     * For a `fill`: the mode of the separator after the contents being printed, and whether the next item is a
     * separator.
     */
    readonly separatorMode: Mode,
    readonly isAtSeparator: boolean,
  ) {}

  withSeparatorMode(value: Mode): Frame {
    "use inline";
    return new Frame(this.mode, this.indent, /* separatorMode */ value, this.isAtSeparator);
  }

  withIsAtSeparator(value: boolean): Frame {
    "use inline";
    return new Frame(this.mode, this.indent, this.separatorMode, /* isAtSeparator */ value);
  }
}

/** A range of elements to print later. */
class Task implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly mode: Mode,
    readonly indent: u32,
  ) {}
}

export class Printer implements Value {
  constructor(
    readonly width: usize,
    readonly useTabs: boolean,
    readonly tabWidth: usize,
    readonly newLine: Bytes,
    /** Printed for a line break inside a text and for a literal line. See `FormatOptions.isInMarkdown`. */
    readonly literalNewLine: Bytes,
    readonly out: Pinned<Buf>,
    /** Trailing whitespace isn't trimmed past this offset. Starts as `out`'s initial length. */
    public start: usize,
    /** Index 0 is `ROOT_INDENT`. */
    readonly indents: Inline<Pinned<Records<Indent>>>,
    /** Modes of the printed groups that have an id. */
    readonly groupModes: Inline<Pinned<Vec<[u32, Mode]>>>,
    readonly frames: Inline<Pinned<Vec<Frame>>>,
    readonly tasks: Inline<Pinned<Vec<Task>>>,
    readonly lineSuffixes: Inline<Pinned<Vec<Task>>>,
    /** Scratch space for `fits`: the modes of the containers around the current element. */
    readonly outerModes: Inline<Pinned<Vec<Mode>>>,
    /** Set once the output is unusable. Nothing is indented after that. */
    public failure: FormatError | null,
  ) {}

  /** `text` is the source being formatted, for `endOfLine: "auto"`. */
  static new(options: Pinned<FormatOptions>, text: Bytes, out: Pinned<Buf>): Printer {
    const start = out.length;
    const width = options.lineWidth;
    const useTabs = options.indentStyle === IndentStyle.Tab;
    const tabWidth = options.indentWidth;
    const resolve2 = lineEndingResolve(options.lineEnding, text);
    const newLine = resolve2 === LineEnding.Crlf ? letters("\r\n") : resolve2 === LineEnding.Cr ? letters("\r") : letters("\n");
    const resolve3 = lineEndingResolve(options.lineEnding, text);
    return new Printer(
      width,
      useTabs,
      tabWidth,
      newLine,
      /* literalNewLine */ options.isInMarkdown
        ? letters("\r\n")
        : resolve3 === LineEnding.Crlf
          ? letters("\r\n")
          : resolve3 === LineEnding.Cr
            ? letters("\r")
            : letters("\n"),
      out,
      start,
      /* indents */ recordsOver<Indent>(
        recordsOf([
          new Indent(
            /* beforeLast */ null,
            /* after */ 0,
            /* last */ { kind: IndentPartKind.Nothing },
            /* bytes */ 0,
            /* only */ null,
            /* length */ 0,
            /* root */ 0,
            /* derived */ new Vec<[IndentCommand, u32]>(),
          ),
        ]),
      ),
      /* groupModes */ new Vec<[u32, Mode]>(),
      /* frames */ new Vec<Frame>(),
      /* tasks */ new Vec<Task>(),
      /* lineSuffixes */ new Vec<Task>(),
      /* outerModes */ new Vec<Mode>(),
      /* failure */ null,
    );
  }

  /** Marks the output as unusable. */
  fail(this: Pinned<Printer>, failure: FormatError): void {
    this.failure = failure;
  }

  /** Returns the failure, if any, that made the output unusable. */
  result(this: Pinned<Printer>): void {
    "use inline";
    const failure = this.failure;
    if (failure !== null) throw new ThrownFormatError(failure);
  }

  /** Returns `indent` with one more `indent` level. The root indentation is 0. */
  indented(this: Pinned<Printer>, indent: u32): u32 {
    return this.makeIndent(indent, { kind: IndentCommandKind.Indent });
  }

  /** Returns `indent` after a `dedent`. */
  dedented(this: Pinned<Printer>, indent: u32): u32 {
    return this.makeIndent(indent, { kind: IndentCommandKind.Dedent });
  }

  /** Prints a `hardline`. Returns the column after the indentation. */
  writeHardLine(this: Pinned<Printer>, indent: u32): usize {
    "use inline";
    this.trim();
    this.out.add(this.newLine);
    return this.writeIndent(indent);
  }

  trim(this: Pinned<Printer>): void {
    while (
      this.out.length > this.start &&
      this.out.length > 0 &&
      (this.out.room[this.out.length - 1] === 32 || this.out.room[this.out.length - 1] === 9)
    ) {
      if (this.out.length > 0) this.out.pop();
    }
  }

  /** Prettier's `makeIndent` and `makeAlign`. */
  makeIndent(this: Pinned<Printer>, indent: u32, command: IndentCommand): u32 {
    if (this.failure !== null) return indent;
    const parent = this.indents.room[indent];
    if (command.kind === IndentCommandKind.DedentToRoot) return parent.root;
    const result = parent.derived.all().find(item => equalsIndentCommand(item[0], command)) ?? null;
    if (result !== null) {
      const derived = result[1];
      return derived;
    }
    // The printed indentation depends only on the queue.
    let sameQueue: u32;
    const indentCommand = command as IndentCommand;
    let root: u32;
    if (indentCommand.kind === IndentCommandKind.Dedent) {
      sameQueue = parent.beforeLast ?? indent;
      root = parent.root;
    } else if (indentCommand.kind === IndentCommandKind.MarkAsRoot) {
      sameQueue = indent;
      root = indent;
    } else {
      sameQueue = indent;
      root = parent.root;
    }
    const same = this.indents.room[sameQueue];
    const indentCommand2 = command as IndentCommand;
    let after: u32;
    let last: IndentPart;
    let bytes: usize;
    let width: usize;
    matched: {
      arm: {
        switch (indentCommand2.kind) {
          case IndentCommandKind.Indent: {
            if (this.useTabs) {
              after = sameQueue;
              last = { kind: IndentPartKind.Tab };
              bytes = 1;
              width = this.tabWidth;
              break matched;
            }
            const width2 = this.tabWidth;
            after = sameQueue;
            last = { kind: IndentPartKind.Padding, value: width2 };
            bytes = width2;
            width = width2;
            break matched;
          }
          case IndentCommandKind.Align: {
            const x = indentCommand2.value;
            switch (x.kind) {
              case AlignmentKind.Spaces: {
                const width2 = x.value;
                after = sameQueue;
                last = { kind: IndentPartKind.Padding, value: width2 };
                bytes = width2;
                width = width2;
                break matched;
              }
              case AlignmentKind.Text: {
                const text = x.value;
                after = sameQueue;
                last = { kind: IndentPartKind.Text, value: text };
                bytes = text.length;
                width = text.length;
                break matched;
              }
              case AlignmentKind.IfBreak:
                break arm;
            }
            unreachable();
          }
          case IndentCommandKind.Dedent:
          case IndentCommandKind.DedentToRoot:
          case IndentCommandKind.MarkAsRoot:
            break arm;
        }
        unreachable();
      }
      // `print` has already turned `IfBreak` into `Spaces`.
      after = same.after;
      last = same.last;
      bytes = 0;
      width = 0;
    }
    const only =
      bytes === 0
        ? same.only
        : last.kind === IndentPartKind.Padding && (same.bytes === 0 || same.only === ch(" "))
          ? ch(" ")
          : last.kind === IndentPartKind.Tab && (same.bytes === 0 || same.only === 9)
            ? 9
            : null;
    const sameBytes = same.bytes + bytes;
    const length = same.length + width;
    if (isTooLong(sameBytes)) {
      this.failure = { kind: FormatErrorKind.TooLong } as FormatError | null;
      return indent;
    }
    const indentCommand3 = command as IndentCommand;
    const beforeLast =
      indentCommand3.kind === IndentCommandKind.Indent || indentCommand3.kind === IndentCommandKind.Align ? indent : same.beforeLast;
    const id = this.indents.length;
    this.indents.push(new Indent(beforeLast, after, last, sameBytes, only, length, root, /* derived */ new Vec<[IndentCommand, u32]>()));
    this.indents.room[indent].derived.push([command, id]);
    return id;
  }

  /** Writes the indentation. Returns its width. */
  writeIndent(this: Pinned<Printer>, indent: u32): usize {
    if (isTooLong(this.out.length)) this.failure = { kind: FormatErrorKind.TooLong } as FormatError | null;
    if (this.failure !== null) return 0;
    const indent2 = this.indents.room[indent];
    const { bytes, length } = indent2;
    const start = this.out.length;
    let end: usize = start + bytes;
    this.out.resize(end, ch(" "));
    let at: u32 = indent;
    while (end > start) {
      const indent = this.indents.room[at];
      const { after, last, only } = indent;
      if (only !== null) {
        this.out.room.fill(only, start, end);
        break;
      }
      switch (last.kind) {
        case IndentPartKind.Nothing:
          break;
        case IndentPartKind.Padding: {
          const count = last.value;
          end -= count;
          break;
        }
        case IndentPartKind.Tab:
          end--;
          this.out.room[end] = 9;
          break;
        case IndentPartKind.Text: {
          const text = last.value;
          end -= text.length;
          storeLatin1(this.out.room, end, text);
          break;
        }
      }
      at = after;
    }
    return length;
  }

  writeText(this: Pinned<Printer>, text: Bytes): void {
    const literalNewLine = this.literalNewLine;
    if ((literalNewLine.length === 1 && literalNewLine[0] === 10) || !containsChar(text, 10)) {
      this.out.add(text);
      return;
    }
    const iterator = split(text, letters("\n"));
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) this.out.add(this.literalNewLine);
      this.out.add(line);
    }
  }

  /**
   * Prettier's `fits` for `elements[start..end]` in flat mode. `rest` is the range that follows, with the mode it's
   * printed in, and `this.tasks` come after that. With `null`, only the elements themselves are measured.
   */
  fits(
    this: Pinned<Printer>,
    elements: Pinned<Elements>,
    given: [usize, usize],
    rest: [usize, usize, Mode] | null,
    remainingWidth: int,
    mustBeFlat: boolean,
  ): boolean {
    const [start, end] = given;
    const list = elements.list.all();
    let hasLineSuffix = this.lineSuffixes.length !== 0;
    let hasPendingSpace: boolean = false;
    let at: usize = start;
    let end2: usize = end;
    let mode = Mode.Flat;
    // What's left to measure after the elements: the frames that end in `rest`, and the tasks.
    let rest2 = rest;
    const framesLeft = this.frames.length;
    const tasksLeft = rest2 !== null ? this.tasks.length : 0;
    let framesLeft2: usize = framesLeft;
    let tasksLeft2: usize = tasksLeft;
    // The mode of the next item of the `fill` being printed, if that's already decided.
    let separatorMode: Mode | null = null;
    const outerModes = this.outerModes;
    outerModes.length = 0;
    while (remainingWidth >= 0) {
      if (at >= end2) {
        const next = rest2;
        rest2 = null;
        if (next !== null) {
          const [lhs, nextLhs, lhs2] = next;
          at = lhs;
          end2 = nextLhs;
          mode = lhs2;
        } else if (tasksLeft2 > 0) {
          tasksLeft2--;
          const task = this.tasks.room[tasksLeft2];
          at = task.start;
          end2 = task.end;
          mode = task.mode;
        } else {
          return true;
        }
        continue;
      }
      const element = list[at];
      at++;
      switch (element.kind) {
        case ElementKind.Text: {
          const width = element.width;
          if (hasPendingSpace) {
            remainingWidth--;
            hasPendingSpace = false;
          }
          remainingWidth -= width;
          break;
        }
        case ElementKind.HardLine:
          return true;
        case ElementKind.Line: {
          const line = element.value;
          if (mode === Mode.Break || line === Line.Hard || line === Line.Literal) return true;
          if ((line as Line) === Line.Space) hasPendingSpace = true;
          break;
        }
        case ElementKind.StartGroup: {
          const shouldBreak = element.shouldBreak;
          if (mustBeFlat && shouldBreak) return false;
          outerModes.push(mode);
          if (shouldBreak) mode = Mode.Break as Mode;
          break;
        }
        case ElementKind.StartIndent:
        case ElementKind.StartFill:
          outerModes.push(mode);
          break;
        case ElementKind.StartItem: {
          outerModes.push(mode);
          const old = separatorMode;
          separatorMode = null;
          mode = old ?? mode;
          break;
        }
        case ElementKind.End:
        case ElementKind.EndFill:
        case ElementKind.EndItem: {
          const outer = outerModes.length > 0 ? outerModes.pop() : null;
          if (outer !== null) {
            mode = outer;
          } else {
            // This ends a container that the printer is currently inside.
            framesLeft2 = Math.max(framesLeft2 - 1, 0);
            const at = framesLeft2;
            if (at >= this.frames.length) continue;
            const frame = this.frames.room[at];
            mode = frame.mode;
            if ((element as Element).kind === ElementKind.EndItem) {
              if (framesLeft2 >= 1) {
                const at = framesLeft2 - 1;
                const frame = at < this.frames.length ? this.frames.room[at] : null;
                if (frame !== null) {
                  if (!frame.isAtSeparator) separatorMode = frame.separatorMode;
                }
              }
            }
          }
          break;
        }
        case ElementKind.StartIfBreak: {
          const { otherwise, groupId } = element;
          const groupMode2 = groupId === 0 ? mode : (groupMode(this.groupModes.all(), groupId) ?? Mode.Flat);
          if (groupMode2 === Mode.Flat) at = otherwise + 1;
          break;
        }
        case ElementKind.Else:
          at = element.end;
          break;
        case ElementKind.StartLineSuffix: {
          const end = element.end;
          hasLineSuffix = true;
          at = end;
          break;
        }
        case ElementKind.LineSuffixBoundary:
          if (hasLineSuffix) return false;
          break;
        case ElementKind.BreakParent:
        case ElementKind.Nothing:
        case ElementKind.TextGroup:
        case ElementKind.KeepTrailingWhitespace:
          break;
      }
    }
    return false;
  }

  /**
   * Prints `elements` with indentation `indent`, starting at column `position`, and returns the column after them.
   * They must be a part of a document that isn't inside a group and is followed by a line break.
   *
   * This is Prettier's `printDocToString`. Its command stack is split in two here: `frames` for the containers
   * around the current element, and `tasks` for ranges that are printed out of order.
   */
  print(this: Pinned<Printer>, elements: Pinned<Elements>, indent: u32, position: usize): usize {
    const list = elements.list.all();
    const end = list.length;
    let at: usize = 1;
    let end2: usize = end;
    let mode: Mode = Mode.Break;
    let indent2: u32 = indent;
    let shouldRemeasure: boolean = false;
    if (elements.isNestedTooDeeply) this.failure = { kind: FormatErrorKind.NestedTooDeeply } as FormatError | null;
    if (this.failure !== null) return position;
    this.frames.length = 0;
    this.tasks.length = 0;
    this.lineSuffixes.length = 0;
    for (;;) {
      if (at >= end2) {
        if (this.tasks.length === 0) {
          const all = this.lineSuffixes.drainFrom(0);
          for (let i = all.length - 1; i >= 0; i--) this.tasks.push(all[i]);
        }
        if (this.tasks.length === 0) break;
        const task = this.tasks.pop();
        at = task.start;
        end2 = task.end;
        mode = task.mode;
        indent2 = task.indent;
        continue;
      }
      const frame: Frame = new Frame(mode, indent2, /* separatorMode */ Mode.Break, /* isAtSeparator */ false);
      const element = list[at];
      at++;
      switch (element.kind) {
        case ElementKind.Text: {
          const { start, len, width } = element;
          this.writeText(cut(elements.texts.room, start, (start + len) >>> 0));
          position += width;
          break;
        }
        case ElementKind.TextGroup:
          shouldRemeasure = false;
          break;
        case ElementKind.StartIndent: {
          const command = element.value;
          this.frames.push(frame);
          const elementsCommand = elements.indents.room[command];
          let command2: IndentCommand;
          if (elementsCommand.kind === IndentCommandKind.Align && elementsCommand.value.kind === AlignmentKind.IfBreak) {
            const { groupId, broken, flat } = elementsCommand.value;
            const mode = groupMode(this.groupModes.all(), groupId);
            command2 = {
              kind: IndentCommandKind.Align,
              value: { kind: AlignmentKind.Spaces, value: mode !== null && mode === Mode.Break ? broken : flat },
            };
          } else {
            command2 = elementsCommand;
          }
          indent2 = this.makeIndent(indent2, command2);
          break;
        }
        case ElementKind.StartGroup: {
          const { end: groupEnd, id, shouldBreak, isPlain: isPlain2 } = element;
          let groupMode2: Mode;
          if (mode === Mode.Flat && !shouldRemeasure) {
            if (shouldBreak) groupMode2 = Mode.Break;
            else groupMode2 = Mode.Flat;
          } else if (isPlain2) {
            shouldRemeasure = false;
            groupMode2 = Mode.Flat;
          } else {
            shouldRemeasure = false;
            const remainingWidth = this.width - position;
            const rest = groupEnd + 1;
            if (!shouldBreak && this.fits(elements, [at, groupEnd], [rest, end2, mode], remainingWidth, false)) groupMode2 = Mode.Flat;
            else groupMode2 = Mode.Break;
          }
          this.frames.push(frame);
          mode = groupMode2;
          if (id !== 0) this.groupModes.push([id, groupMode2]);
          break;
        }
        case ElementKind.StartFill:
          this.frames.push(frame);
          break;
        case ElementKind.End:
        case ElementKind.EndFill: {
          const frame: Frame | null = this.frames.length > 0 ? this.frames.pop() : null;
          if (frame !== null) {
            mode = frame.mode;
            indent2 = frame.indent;
          }
          break;
        }
        case ElementKind.StartItem: {
          const itemEnd = element.end;
          const isSeparator = this.frames.length > 0 && this.frames.room[this.frames.length - 1].isAtSeparator;
          let itemMode: Mode;
          if (isSeparator) {
            itemMode = this.frames.length > 0 ? this.frames.room[this.frames.length - 1].separatorMode : mode;
          } else {
            const [contentsMode, separatorMode]: [Mode, Mode] = this.measureFill(elements, at, itemEnd, position);
            const last = this.frames.length - 1;
            if (this.frames.length > 0) this.frames.room[last] = this.frames.room[last].withSeparatorMode(separatorMode);
            itemMode = contentsMode;
          }
          this.frames.push(frame);
          mode = itemMode;
          break;
        }
        case ElementKind.EndItem: {
          const frame: Frame | null = this.frames.length > 0 ? this.frames.pop() : null;
          if (frame !== null) {
            mode = frame.mode;
            indent2 = frame.indent;
          }
          const last = this.frames.length - 1;
          if (this.frames.length > 0)
            this.frames.room[last] = this.frames.room[last].withIsAtSeparator(!this.frames.room[last].isAtSeparator);
          break;
        }
        case ElementKind.StartIfBreak: {
          const { otherwise, end: ifBreakEnd, groupId } = element;
          const mode2 = groupId === 0 ? mode : groupMode(this.groupModes.all(), groupId);
          if (!(mode2 !== null && mode2 === Mode.Break)) {
            if (mode2 !== null && mode2 === Mode.Flat) at = otherwise + 1;
            else at = ifBreakEnd;
          }
          break;
        }
        case ElementKind.Else:
          at = element.end;
          break;
        case ElementKind.StartLineSuffix: {
          const suffixEnd = element.end;
          this.lineSuffixes.push(new Task(/* start */ at >>> 0, suffixEnd, mode, indent2));
          at = suffixEnd;
          break;
        }
        case ElementKind.LineSuffixBoundary:
          if (this.lineSuffixes.length !== 0) {
            // Print the `hardlineWithoutBreakParent` at index 0, then continue from here.
            this.tasks.push(new Task(/* start */ at >>> 0, end2 >>> 0, mode, indent2));
            at = 0;
            end2 = 1;
          }
          break;
        case ElementKind.Line:
        case ElementKind.HardLine: {
          const element2 = element as Element;
          const line = element2.kind === ElementKind.Line ? element2.value : Line.Hard;
          const isHard = line === Line.Hard || line === Line.Literal;
          if (mode === Mode.Flat && !isHard) {
            if ((line as Line) === Line.Space) {
              this.out.push(ch(" "));
              position++;
            }
            continue;
          }
          // The groups that follow were measured without this line break.
          if (mode === Mode.Flat) shouldRemeasure = true;
          if (this.lineSuffixes.length !== 0) {
            // Print the line suffixes first, then this line again.
            this.tasks.push(new Task(/* start */ ((at >>> 0) - 1) >>> 0, end2 >>> 0, mode, indent2));
            const all = this.lineSuffixes.drainFrom(0);
            for (let i = all.length - 1; i >= 0; i--) this.tasks.push(all[i]);
            at = end2;
          } else if (line === Line.Literal) {
            this.out.add(this.literalNewLine);
            position = this.writeIndent(this.indents.room[indent2].root);
          } else {
            this.trim();
            this.out.add(this.newLine);
            position = this.writeIndent(indent2);
          }
          break;
        }
        case ElementKind.KeepTrailingWhitespace:
          this.start = this.out.length;
          break;
        case ElementKind.BreakParent:
        case ElementKind.Nothing:
          break;
      }
    }
    return position;
  }

  /**
   * Prettier's `fill` logic. Returns the mode of the contents in `elements[start..end]` and the mode of the
   * separator after them.
   */
  measureFill(this: Pinned<Printer>, elements: Pinned<Elements>, start: usize, end: usize, position: usize): [Mode, Mode] {
    const remainingWidth = this.width - position;
    const contentsFit = this.fits(elements, [start, end], null, remainingWidth, true);
    const at = end + 1;
    const element = at < elements.list.length ? elements.list.room[at] : null;
    if (!(element !== null && element.kind === ElementKind.StartItem)) return [contentsFit ? Mode.Flat : Mode.Break, Mode.Break];
    const separatorEnd = element.end;
    const at2 = separatorEnd + 1;
    const element2 = at2 < elements.list.length ? elements.list.room[at2] : null;
    if (!(element2 !== null && element2.kind === ElementKind.StartItem))
      return [contentsFit ? Mode.Flat : Mode.Break, contentsFit ? Mode.Flat : Mode.Break];
    const secondEnd = element2.end;
    const firstAndSecondFit = this.fits(elements, [start - 1, secondEnd + 1], null, remainingWidth, true);
    return [firstAndSecondFit || contentsFit ? Mode.Flat : Mode.Break, firstAndSecondFit ? Mode.Flat : Mode.Break];
  }
}

function stringWidth(text: Bytes): usize {
  return irWidthStringWidth(text);
}

function groupMode(groupModes: Lasting<[u32, Mode][]>, id: u32): Mode | null {
  let found: [u32, Mode] | null = null;
  for (let i = groupModes.length - 1; i >= 0; i--) {
    const groupModesGroupMode = groupModes[i];
    const group = groupModesGroupMode[0];
    if (group === id) {
      found = groupModesGroupMode;
      break;
    }
  }
  const mode = found !== null ? found[1] : null;
  return mode;
}

/** Prints `doc` and appends the result to `out`. `text` is the source being formatted, for `endOfLine: "auto"`. */
export function print(doc: Doc, options: Pinned<FormatOptions>, text: Bytes, out: Pinned<Buf>): void {
  const elements = pinned(Elements.default());
  elements.document(doc);
  const printer = pinned(Printer.new(options, text, out));
  printer.print(elements, 0, 0);
  printer.result();
}
