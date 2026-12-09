"use on demand";
"use among threads";
import { Buf, charInBytes, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText, startsWith } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { immutableLastIndexOfChar, indexOf, split } from "../../bun-core/string/immutable.ts";
import { isJsWhitespace, trimJsWhitespace, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { wtf8CodepointAt, wtf8LenUtf16, wtf8OffsetOfUtf16Index } from "../../bun-core/string/immutable/wtf8-text.ts";
import { type Config, type Scratch, formatNormalized } from "./index.ts";
import { Kind, type Node, type Tree, parse } from "./parser.ts";
import type { FormatOptions } from "../options.ts";
import { BOM } from "../text.ts";

function equalsStep(step: Step, step2: Step): boolean {
  switch (step.kind) {
    case StepKind.Root:
      return step2.kind === StepKind.Root;
    case StepKind.Node:
      return step2.kind === StepKind.Node && step.value === step2.value;
    case StepKind.Property:
      return step2.kind === StepKind.Property && step.value === step2.value;
  }
}

const enum End {
  Start,
  End,
}

/** A node that contains an offset. A property, which isn't a node in the tree, is identified by its name. */
const enum StepKind {
  Root,
  Node,
  Property,
}
type Step =
  | { readonly kind: StepKind.Root }
  | { readonly kind: StepKind.Node; readonly value: u32 }
  | { readonly kind: StepKind.Property; readonly value: u32 };

/**
 * Prettier's `findNodeAtOffset`: the path from the document through each node that contains the offset, down to the
 * innermost one that can be formatted by itself. Empty if there is none.
 */
function findNodeAtOffset(nodes: Lasting<Node[]>, text: Bytes, offset: u32, end: End, path: Pinned<Vec<Step>>): void {
  path.length = 0;
  const start = 0 as u32;
  const nodeEnd = text.length >>> 0;
  if (!(offset >= start && offset <= nodeEnd && !(end === End.End && offset === start) && !(end === End.Start && offset === nodeEnd)))
    return;
  path.push({ kind: StepKind.Root });
  // The nodes to search for the next step.
  const limit = nodes.length;
  let index: u32 = 0;
  let limit2: u32 = limit;
  let isInObject: boolean = false;
  while (index < limit2) {
    const at = index;
    if (at >= nodes.length) break;
    const node = nodes[at];
    if (isInObject) {
      // `node` is a name.
      const at = index + 1;
      if (at >= nodes.length) break;
      const value = nodes[at];
      const start = node.start;
      const nodeEnd = value.end;
      if (!(offset >= start && offset <= nodeEnd && !(end === End.End && offset === start) && !(end === End.Start && offset === nodeEnd))) {
        index = value.next;
        continue;
      }
      path.push({ kind: StepKind.Property, value: index });
      limit2 = value.next;
      isInObject = false;
      continue;
    }
    const holds =
      node.kind === Kind.Hole ||
      !(
        offset >= node.start &&
        offset <= node.end &&
        !(end === End.End && offset === node.start) &&
        !(end === End.Start && offset === node.end)
      );
    if (holds) {
      index = node.next;
      continue;
    }
    path.push({ kind: StepKind.Node, value: index });
    index = (index + 1) >>> 0;
    limit2 = node.next;
    isInObject = (node.kind as Kind) === Kind.Object;
  }
  // Neither a property nor an identifier can be formatted by itself. `null`, `true` and `false` are identifiers when
  // they're names.
  while (path.length >= 2) {
    const before = path.room[path.length - 2];
    const last = path.room[path.length - 1];
    let isSourceElement: boolean;
    switch (last.kind) {
      case StepKind.Root:
        isSourceElement = true;
        break;
      case StepKind.Property:
        isSourceElement = false;
        break;
      case StepKind.Node: {
        const index = last.value;
        if (index < nodes.length) {
          const node = nodes[index];
          const source = node.start <= node.end && node.end <= text.length ? cut(text, node.start, node.end) : NOTHING;
          isSourceElement =
            node.kind !== Kind.Identifier ||
            (!equalsStep(before, { kind: StepKind.Property, value: index }) &&
              (isText(source, "null") || isText(source, "true") || isText(source, "false")));
        } else {
          isSourceElement = false;
        }
        break;
      }
    }
    if (isSourceElement) break;
    if (path.length > 0) path.pop();
  }
}

/** Prettier's `calculateRange`. `start` and `end` are offsets in bytes. */
function calculateRange(text: Bytes, tree: Pinned<Tree>, start: usize, end: usize): [usize, usize] | null {
  // Without the whitespace at its ends.
  if (!(start <= end && end <= text.length)) return null;
  const range = cut(text, start, end);
  const trimmed = trimJsWhitespace(range);
  const isAllWhitespace = trimmed.length === 0;
  if (!isAllWhitespace) {
    start += range.length - trimJsWhitespaceStart(range).length;
    end = start + trimmed.length;
  }
  const startPath = pinned(new Vec<Step>());
  const endPath = pinned(new Vec<Step>());
  let endPath2 = endPath;
  findNodeAtOffset(tree.nodes.all(), text, start >>> 0, End.Start, startPath);
  if (isAllWhitespace) endPath2 = startPath.clone();
  else findNodeAtOffset(tree.nodes.all(), text, end >>> 0, End.End, endPath2);
  if (startPath.length === 0 || endPath2.length === 0) return null;
  // Prettier's `findCommonAncestor`
  const all = startPath.all();
  let common: Step | null = null as Step | null;
  for (let i = all.length - 1; i >= 0; i--) {
    const step = all[i];
    if (step.kind !== StepKind.Property && endPath2.all().some(other => equalsStep(other, step))) {
      common = step;
      break;
    }
  }
  if (common === null) return null;
  if (common.kind === StepKind.Node) {
    const index = common.value;
    if (index < tree.nodes.length) {
      const node = tree.nodes.room[index];
      return [node.start, node.end];
    }
    return null;
  }
  return [0, text.length];
}

/** `original` is the text as given. `text` has no byte order mark and `\n` for every line break. */
export function format(
  original: Bytes,
  text: Bytes,
  config: Pinned<Config>,
  options: Pinned<FormatOptions>,
  scratch: Pinned<Scratch>,
  out: Pinned<Buf>,
): void {
  const hasBom = startsWith(original, BOM);
  // The offsets count UTF-16 code units of the original. An offset outside the text is ignored.
  const originalLen = wtf8LenUtf16(original);
  const body = stripPrefixBytes(original, BOM) ?? original;
  const f = (offset: u32 | null): usize | null => {
    if (!(offset !== null && offset <= originalLen)) return null;
    let offset2: u32;
    if (hasBom) {
      if (offset < 1) return null;
      offset2 = offset - 1;
    } else {
      offset2 = offset;
    }
    const to = wtf8OffsetOfUtf16Index(body, offset2);
    const before = to <= body.length ? cut(body, 0, to) : NOTHING;
    // A `\r\n` is one byte in `text`.
    let pairs: usize = 0;
    let rest = before;
    for (;;) {
      const found = indexOf(rest, letters("\r\n"));
      if (found === null) break;
      pairs++;
      rest = cut(rest, found + 2);
    }
    return before.length - pairs;
  };
  const start = f(options.rangeStart) ?? 0;
  const f2 = (offset: u32 | null): usize | null => {
    if (!(offset !== null && offset <= originalLen)) return null;
    let offset2: u32;
    if (hasBom) {
      if (offset < 1) return null;
      offset2 = offset - 1;
    } else {
      offset2 = offset;
    }
    const to = wtf8OffsetOfUtf16Index(body, offset2);
    const before = to <= body.length ? cut(body, 0, to) : NOTHING;
    let pairs: usize = 0;
    let rest = before;
    for (;;) {
      const found = indexOf(rest, letters("\r\n"));
      if (found === null) break;
      pairs++;
      rest = cut(rest, found + 2);
    }
    return before.length - pairs;
  };
  const end = f2(options.rangeEnd) ?? text.length;
  if (start >= end && text.length !== 0) {
    out.add(original);
    return;
  }
  const lineEnding = config.lineEnding;
  config.lineEnding = letters("\n");
  if (hasBom) out.add(BOM);
  if (start === 0 && end >= text.length) {
    config.lineEnding = lineEnding;
    formatNormalized(text, config, options, scratch, out);
    return;
  }
  parse(text, config, scratch.tree);
  let start2: usize;
  let end2: usize;
  if (config.isStringify()) {
    // Prettier's `json-stringify` printer doesn't expose a node's children, so the only candidate is the whole
    // document.
    start2 = 0;
    end2 = text.length;
  } else {
    const range = calculateRange(text, scratch.tree, start, end) ?? [0, 0];
    start2 = range[0];
    end2 = range[1];
  }
  // The indentation of the line it starts on.
  const lastIndex = immutableLastIndexOfChar(cut(text, 0, start2), 10);
  const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
  const indentation = cut(text, lineStart, start2);
  let indentationLen: usize = 0;
  for (;;) {
    if (indentationLen >= indentation.length) break;
    const byte = indentation[indentationLen];
    let c: u32;
    let len: usize;
    if (byte < 128) {
      c = byte;
      len = 1;
    } else {
      const wtf8CodepointAt2 = wtf8CodepointAt(indentation, indentationLen);
      c = wtf8CodepointAt2[0];
      len = wtf8CodepointAt2[1];
    }
    if (!isJsWhitespace(c)) break;
    indentationLen += len;
  }
  // Prettier's `getAlignmentSize`
  const tabWidth = Math.max(config.indentWidth, 1);
  const text2 = cut(indentation, 0, indentationLen);
  let alignment: u32 = 0;
  for (let next: usize = 0; next < text2.length;) {
    const found = charInBytes(text2, next);
    next = next + found[1];
    const c = found[0];
    alignment = c === 9 ? (((alignment + tabWidth) >>> 0) - (alignment % tabWidth)) >>> 0 : (alignment + 1) >>> 0;
  }
  config.alignment = alignment;
  const formatted = pinned(new Buf());
  formatNormalized(cut(text, start2, end2), config, options, scratch, formatted);
  const result = pinned(new Buf(text.length + formatted.length));
  result.add(cut(text, 0, start2));
  result.add(trimJsWhitespace(formatted.bytes()));
  result.add(cut(text, end2));
  const iterator = split(result.bytes(), letters("\n"));
  let count = 0;
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) out.add(lineEnding);
    out.add(line);
  }
}
