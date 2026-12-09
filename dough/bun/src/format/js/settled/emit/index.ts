"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isSame } from "../../../../../rust/bytes.ts";
import { Vec, partitionPoint, pinned } from "../../../../../rust/vec.ts";
import { bitOf } from "dough";
import { containsChar } from "../../../../bun-core/string/immutable.ts";
import type { OfU32AndFunctionPart } from "../../../../common/manuals.ts";
import { TagKind } from "../../../ir/element.ts";
import { type FormatElement, FormatElementKind, type IrFormatterFormatter } from "../../../ir/formatter.ts";
import { Emitter } from "./call.ts";
import { type Follow, makeGroupFlat } from "./follow.ts";
import type { Part } from "./function.ts";
import { FLAT_OFF, align, compare, group, hardLine, isFlat, notFlat, source, tokenIf, tokenIfBreaks, writeStandIn } from "./sink.ts";
import { statement } from "./statement.ts";
import type { Comment } from "../lexer.ts";
import { CHAIN, COMMENT, K, MULTILINE, type Node, ODD, PARENS, type Tree } from "../tree.ts";
import {
  Expand,
  type FormatTrailingCommas,
  TrailingSeparator,
  flavorIsOxfmt,
  formatTrailingCommasTrailingSeparator,
  indentStyleIsTab,
  quoteStyleAsByte,
  semicolonsIsAlways,
} from "../../../options.ts";
import { isNextLineEmpty as formatTextIsNextLineEmpty } from "../../../text.ts";
import { Span } from "../../../../lint/span.ts";
import { init } from "../../../../model/core/util.ts";
import type { HashMap } from "../../../../model/std/collections/hash/map.ts";

/** The statements and comments of a block, a function body or a `case`, which are checked on their own. */
export class Hole implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly owner: u32,
  ) {}
}

export function newEmitter(
  f: Pinned<IrFormatterFormatter>,
  tree: Pinned<Tree>,
  comments: Lasting<Comment[]>,
  given: [Pinned<Vec<Hole>>, Pinned<HashMap<[u32, Part], FormatElement, typeof OfU32AndFunctionPart>>, Pinned<Follow>],
  given2: [boolean, boolean, boolean],
): Emitter {
  const [holes, cache, follow] = given;
  const [isJavascript, needsCommaAfterTypeParameter, isAscii2] = given2;
  return new Emitter(
    f,
    tree,
    /* src */ f.sourceText(),
    comments,
    /* longLines */ [],
    holes,
    /* hasGivenUp */ false,
    /* hasStandIns */ false,
    /* hasGroup */ false,
    /* exact */ 0,
    FLAT_OFF.copy(),
    follow,
    isAscii2,
    flavorIsOxfmt(f.options().flavor),
    isJavascript,
    quoteStyleAsByte(f.options().quoteStyle),
    semicolonsIsAlways(f.options().semicolons),
    needsCommaAfterTypeParameter,
    cache,
    init(),
  );
}

/**
 * For a statement that's on one line, which isn't too long. Returns whether it has a group, if it's certain to
 * be printed as it is.
 */
export function compareStatement(self: Pinned<Emitter>, id: u32): boolean | null {
  const node = emitterNode(self, id);
  if (!node.has(ODD)) {
    const hasGroup = isKnownToHaveGroup(self, node);
    return hasGroup;
  }
  self.hasGivenUp = false;
  const flat = pinned(
    compare(self, node.start, node.end, e => {
      e.flat.skips = true;
      e.flat.hasGroup = isKnownToHaveGroup(e, node);
      statement(e, id);
    }),
  );
  return flat.matches && !self.hasGivenUp ? flat.hasGroup : null;
}

function isKnownToHaveGroup(self: Pinned<Emitter>, statement: Node): boolean {
  let e = emitterNode(self, statement.a);
  switch (statement.kind) {
    case K.Var:
    case K.If:
    case K.TypeAlias:
      return true;
    case K.ExprStmt:
    case K.Return:
    case K.Throw:
      break;
    default:
      return false;
  }
  if (e.kind === K.Await) e = emitterNode(self, e.a);
  const kind = e.kind;
  if (kind === K.Call || kind === K.New) {
    const list2 = list(self, e.c);
    if (list2.length === 0) return e.kind === K.Call && emitterKind(self, e.a) === K.Dot && !e.has(CHAIN);
    const first = list2[0];
    return emitterKind(self, first) !== K.Str;
  }
  if (kind === K.Object || kind === K.Array) return e.len > 0;
  const k = kind as K;
  if (k === K.Assign || k === K.Binary || k === K.Logical || k === K.Cond) return true;
  return false;
}

/** Replaces the document with `id`, on a line that starts with `indentation`. */
export function writeStatement(self: Pinned<Emitter>, id: u32, indentation: Bytes): void {
  self.f.clear();
  if (self.cache.rows.keys.length !== 0) self.cache.clear();
  self.hasStandIns = false;
  self.hasGroup = false;
  self.hasGivenUp = false;
  const len = indentation.length >>> 0;
  const options = self.f.options();
  let levels: u32;
  let spaces: u32;
  if (indentStyleIsTab(options.indentStyle)) {
    levels = len;
    spaces = 0;
  } else {
    const width = Math.max(options.indentWidth, 1);
    levels = Math.trunc(len / width);
    spaces = len % width;
  }
  for (let i = 0; i < levels; i++) self.f.writeElement({ kind: FormatElementKind.Tag, value: { kind: TagKind.StartIndent } });
  align(self, spaces, e => {
    hardLine(e);
    statement(e, id);
  });
}

export function emitterNode(self: Pinned<Emitter>, id: u32): Node {
  return self.tree.node(id);
}

export function emitterKind(self: Pinned<Emitter>, id: u32): K {
  return self.tree.kind(id);
}

export function list(self: Pinned<Emitter>, id: u32): Lasting<u32[]> {
  "use inline";
  return self.tree.list(id);
}

export function emitterTextOf(self: Pinned<Emitter>, id: u32): Bytes {
  const node = emitterNode(self, id);
  return slice(self, node.start, node.end);
}

export function slice(self: Pinned<Emitter>, from: u32, to: u32): Bytes {
  "use inline";
  return from <= to && to <= self.src.length ? cut(self.src, from, to) : NOTHING;
}

export function span(self: Pinned<Emitter>, id: u32): Span {
  return Span.new(emitterNode(self, id).start, emitterNode(self, id).end);
}

export function sourceText(self: Pinned<Emitter>): Bytes {
  return self.src;
}

export function isName(self: Pinned<Emitter>, id: u32, name: Bytes): boolean {
  "use inline";
  return emitterKind(self, id) === K.Ident && isSame(emitterTextOf(self, id), name);
}

/** `astParent()` */
export function emitterParent(self: Pinned<Emitter>, id: u32): u32 {
  "use inline";
  const parent = emitterNode(self, id).parent;
  const node = emitterNode(self, parent);
  const kind = node.kind;
  if (kind === K.Args || kind === K.Extends) return node.parent;
  return parent;
}

export function parentKind(self: Pinned<Emitter>, id: u32): K {
  return emitterKind(self, emitterParent(self, id));
}

export function isChainRoot(self: Pinned<Emitter>, id: u32): boolean {
  "use inline";
  const node = emitterNode(self, id);
  return (node.has(CHAIN) || node.kind === K.NonNull) && isChainRootSlow(self, id);
}

function isChainRootSlow(self: Pinned<Emitter>, id: u32): boolean {
  let node = emitterNode(self, id);
  const isParenthesized = node.has(PARENS);
  const parent = emitterNode(self, node.parent);
  while (node.kind === K.NonNull) {
    node = emitterNode(self, node.a);
    if (node.has(PARENS)) return false;
  }
  const kind = parent.kind;
  const continues = (kind === K.Dot || kind === K.Index || kind === K.Call || kind === K.NonNull) && parent.a === id;
  return node.has(CHAIN) && (!continues || isParenthesized);
}

export function isCallee(self: Pinned<Emitter>, id: u32): boolean {
  const parent = emitterNode(self, emitterNode(self, id).parent);
  const kind = parent.kind;
  return (kind === K.Call || kind === K.New) && parent.a === id;
}

/** The arguments of a call, `new` or `import()`. */
export function args(self: Pinned<Emitter>, call: u32): Lasting<u32[]> {
  "use inline";
  return list(self, emitterNode(self, call).c);
}

export function params(self: Pinned<Emitter>, function_: u32): Lasting<u32[]> {
  "use inline";
  return list(self, emitterNode(self, function_).list);
}

export function giveUp(self: Pinned<Emitter>): void {
  "use cold";
  self.hasGivenUp = true;
  notFlat(self);
}

export function isOnLongLine(self: Pinned<Emitter>, at: u32): boolean {
  "use inline";
  return self.longLines.length > 0 && self.longLines[0][0] <= at && findLongLine(self, at);
}

function findLongLine(self: Pinned<Emitter>, at: u32): boolean {
  "use inline";
  const after = partitionPoint(self.longLines, 0, self.longLines.length, it => it[1] <= at);
  return after < self.longLines.length && self.longLines[after][0] <= at;
}

/** Returns false if the nodes from `first` to `last` have to be written. */
export function skip(self: Pinned<Emitter>, first: Node, last: Node): boolean {
  "use inline";
  const skips =
    ((first.flags | last.flags) & (ODD | MULTILINE | COMMENT)) === 0 &&
    self.flat.skips &&
    !self.follow.isWaiting &&
    (isFlat(self) || !isOnLongLine(self, first.start));
  if (skips) source(self, first.start, last.end);
  return skips;
}

/**
 * Calls `write`, which writes the node `id` without parentheses. If the node is on one line, a stand-in is
 * written instead.
 */
export function shortcut(self: Pinned<Emitter>, id: u32, write: (a: Pinned<Emitter>) => void): void {
  if (!self.flat.matches) return;
  const node = emitterNode(self, id);
  if (skip(self, node, node)) return;
  if (isFlat(self)) {
    write(self);
    return;
  }
  if (self.exact !== 0 || node.has(MULTILINE | COMMENT) || isOnLongLine(self, node.start)) {
    write(self);
    return;
  }
  if (self.flat.isOn) {
    const inside = (self.flat.depth + 1) >>> 0;
    self.flat.flatFrom = inside;
    write(self);
    if (self.flat.flatFrom === inside) self.flat.flatFrom = 0xffffffff;
    return;
  }
  const flat = pinned(compare(self, node.start, node.end, write));
  if (flat.canStandIn(node.start, slice(self, node.start, node.end))) {
    self.hasStandIns = true;
    writeStandIn(self, node.start, node.end, flat);
    return;
  }
  exactly(self, write);
}

/**
 * Like `Emitter.shortcut`, for the nodes from `first` to `last`, which are all that can break in the group
 * around them.
 */
export function shortcutInGroup(self: Pinned<Emitter>, first: u32, last: u32, write: (a: Pinned<Emitter>) => void): void {
  const firstNode = emitterNode(self, first);
  const lastNode = emitterNode(self, last);
  const end = (lastNode.end + bitOf(lastNode.has(PARENS))) >>> 0;
  if (
    isFlat(self) ||
    self.exact !== 0 ||
    ((firstNode.flags | lastNode.flags) & (MULTILINE | COMMENT)) !== 0 ||
    isOnLongLine(self, firstNode.start)
  ) {
    write(self);
    return;
  }
  if (self.flat.isOn) {
    makeGroupFlat(self);
    write(self);
    return;
  }
  const flat = pinned(
    compare(self, firstNode.start, end, e => {
      group(e, write);
    }),
  );
  if (flat.canStandIn(firstNode.start, slice(self, firstNode.start, end))) {
    flat.hasGroup = false;
    self.hasStandIns = true;
    writeStandIn(self, firstNode.start, end, flat);
    return;
  }
  write(self);
}

/** For what's inspected after it's written. */
export function exactly(self: Pinned<Emitter>, write: (a: Pinned<Emitter>) => void): void {
  "use inline";
  self.exact = (self.exact + 1) >>> 0;
  write(self);
  self.exact = (self.exact - 1) >>> 0;
}

export function semicolon(self: Pinned<Emitter>): void {
  tokenIf(self, self.hasSemicolons, ";");
}

export function trailingComma(self: Pinned<Emitter>, kind: FormatTrailingCommas): void {
  "use inline";
  if (formatTrailingCommasTrailingSeparator(kind, self.f.options()) === TrailingSeparator.Allowed) tokenIfBreaks(self, ",");
}

export function hasBracketSpacing(self: Pinned<Emitter>): boolean {
  return self.f.options().bracketSpacing;
}

export function preservesExpandedObjects(self: Pinned<Emitter>): boolean {
  return self.f.options().expand === Expand.Auto;
}

export function hasNewline(self: Pinned<Emitter>, from: u32, to: u32): boolean {
  "use inline";
  return containsChar(slice(self, from, to), 10);
}

export function isNextLineEmpty(self: Pinned<Emitter>, at: u32): boolean {
  "use inline";
  return !isFlat(self) && formatTextIsNextLineEmpty(self.src, at);
}
