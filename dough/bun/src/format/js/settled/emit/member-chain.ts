"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isAsciiUpper } from "../../../../../rust/bytes.ts";
import { positionFrom } from "../../../../../rust/lists.ts";
import { Vec, pinned, reversePart } from "../../../../../rust/vec.ts";
import { bitOf, ch, subarray } from "dough";
import { containsChar, immutableCountChar, immutableLastIndexOfChar } from "../../../../bun-core/string/immutable.ts";
import { Fallback } from "../../../ir/element.ts";
import { type FormatElement, formatElementWillBreak } from "../../../ir/formatter.ts";
import { stringWidth } from "../../../ir/width.ts";
import type { Emitter } from "./call.ts";
import { expr } from "./expression.ts";
import {
  findFirstLine,
  forceBreak,
  makeGroupFlat,
  mustFit,
  mustNotFit,
  position,
  startExpandedVariant,
  startFlatVariant,
} from "./follow.ts";
import { typeArguments } from "./function.ts";
import { args as emitArgs, emitterKind, emitterNode, emitterTextOf, giveUp, isChainRoot, slice } from "./index.ts";
import { needsParentheses } from "./parentheses.ts";
import {
  bestFitting,
  boundary,
  emitterElement,
  emitterToken,
  endGroup,
  expandParent,
  group as sinkGroup,
  groupIf,
  groupWith,
  hardLine,
  indent,
  intern,
  isFlat,
  mayBreak,
  memberChainLabel,
  notFlat,
  softBlockIndent,
  softLine,
  tokenIf,
  variant,
} from "./sink.ts";
import { T } from "../lexer.ts";
import { COMPUTED, K, MULTILINE, NONE, type Node, OPTIONAL, PARENS } from "../tree.ts";

function isFactory(name: Bytes): boolean {
  if (name.length > 0 && (name[0] === ch("_") || name[0] === ch("$"))) {
    const rest = cut(name, 1);
    return rest.every(x => x === 95 || x === 36);
  }
  if (name.length > 0) {
    const first = name[0];
    return isAsciiUpper(first);
  }
  return false;
}

function startsChain(self: Pinned<Emitter>, member: Node): boolean {
  "use inline";
  return self.isOxfmt && member.kind === K.Dot && emitterKind(self, member.b) === K.PrivateName;
}

/** Also returns true if there's another call among the links. */
function chainMembers(self: Pinned<Emitter>, root: u32): [Pinned<Vec<u32>>, boolean] {
  const members = pinned(new Vec<u32>(64));
  members.push(root);
  let current: u32 = emitterNode(self, root).a;
  let hasInnerCall: boolean = false;
  for (;;) {
    members.push(current);
    const node = emitterNode(self, current);
    const kind = node.kind;
    let continues: boolean;
    if (kind === K.Call) {
      continues = (self.isMemberExpression(node.a) && !startsChain(self, emitterNode(self, node.a))) || self.isCallExpression(node.a);
    } else if (kind === K.Dot) {
      continues = !startsChain(self, node);
    } else {
      const k = kind as K;
      if (k === K.Index || k === K.NonNull) continues = true;
      else continues = false;
    }
    if (!continues || (isChainRoot(self, current) && needsParentheses(self, current))) break;
    hasInnerCall ||= node.kind === K.Call;
    current = node.a;
  }
  reversePart(members.room, 0, members.length);
  return [members, hasInnerCall];
}

function isComputedArrayMemberAccess(self: Pinned<Emitter>, id: u32): boolean {
  const node = emitterNode(self, id);
  return node.kind === K.Index && emitterKind(self, node.b) === K.Num;
}

function chainGroups(self: Pinned<Emitter>, root: u32, members: Lasting<u32[]>): Vec<usize> {
  let count = 0;
  for (let i = 1; i < members.length; i++) {
    const it = members[i];
    const kind2 = emitterKind(self, it);
    if (!(kind2 === K.Call || kind2 === K.NonNull || isComputedArrayMemberAccess(self, it))) break;
    count++;
  }
  let headEnd: usize = 1 + count;
  if (!(members.length > 0 && self.isCallExpression(members[0]))) {
    const rest: Lasting<u32[]> = headEnd <= members.length ? subarray(members, headEnd) : [];
    const x = positionFrom(0, rest.length, i => {
      const id = rest[i];
      const idKind = emitterKind(self, id);
      return !(idKind === K.Dot || idKind === K.Index);
    });
    headEnd += x !== null ? Math.max(x - 1, 0) : rest.length;
  }
  const ends = pinned(new Vec<usize>(64));
  ends.push(headEnd);
  let hasSeenCall: boolean = false;
  for (let i = headEnd; i < members.length; i++) {
    const member = members[i];
    if (emitterKind(self, member) === K.Call) {
      hasSeenCall = true;
    } else if (hasSeenCall) {
      const memberKind = emitterKind(self, member);
      if ((memberKind === K.Dot || memberKind === K.Index) && !isComputedArrayMemberAccess(self, member)) {
        ends.push(i);
        hasSeenCall = false;
      }
    }
  }
  if (headEnd < members.length) {
    ends.push(members.length);
    if (shouldMergeTailWithHead(self, root, members, headEnd)) ends.remove(0);
  }
  return ends.moved();
}

function shouldMergeTailWithHead(self: Pinned<Emitter>, root: u32, members: Lasting<u32[]>, headEnd: usize): boolean {
  const hasComputedProperty = emitterKind(self, headEnd < members.length ? members[headEnd] : NONE) === K.Index;
  const at = headEnd - 1;
  const last = emitterNode(self, at < members.length ? members[at] : NONE);
  if (headEnd === 1) {
    const name = emitterTextOf(self, 0 < members.length ? members[0] : NONE);
    const kind = last.kind;
    if (kind === K.Ident)
      return (
        hasComputedProperty ||
        isFactory(name) ||
        (name.length <= self.f.options().indentWidth && emitterKind(self, emitterNode(self, root).parent) === K.ExprStmt)
      );
    return (kind as K) === K.This;
  }
  const hasName = emitterKind(self, last.b) === K.Ident && (last.kind === K.Dot || (last.kind === K.Index && !self.isOxfmt));
  return hasName && (hasComputedProperty || isFactory(emitterTextOf(self, last.b)));
}

export function isMemberCallChain(self: Pinned<Emitter>, call: u32): boolean {
  "use inline";
  const [members, hasInnerCall]: [Pinned<Vec<u32>>, boolean] = chainMembers(self, call);
  return hasInnerCall && pinned(chainGroups(self, call, members.all())).length > 2;
}

export function computedMember(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const isNumber = emitterKind(self, node.b) === K.Num;
  groupIf(self, !isNumber, e => {
    tokenIf(e, node.has(OPTIONAL), "?.");
    emitterToken(e, "[");
    if (isNumber) {
      expr(e, node.b);
    } else {
      softBlockIndent(e, e2 => {
        expr(e2, node.b);
      });
    }
    emitterToken(e, "]");
  });
}

function chainLinks(self: Pinned<Emitter>, members: Lasting<u32[]>, from: usize, to: usize): void {
  const count = Math.min(members.length, to);
  for (let i = from; i < count; i++) {
    const member = members[i];
    const node = emitterNode(self, member);
    const kind = node.kind;
    if (i === 0) {
      expr(self, member);
      continue;
    }
    switch (kind) {
      case K.Dot:
        self.lookup(node);
        continue;
      case K.NonNull:
        emitterToken(self, "!");
        continue;
      case K.Index:
        if (self.isOxfmt) boundary(self);
        computedMember(self, member);
        continue;
    }
    tokenIf(self, node.has(OPTIONAL), "?.");
    typeArguments(self, node.b);
    self.withArguments(member);
  }
}

function hasEmptyLineBetweenLinks(self: Pinned<Emitter>, members: Lasting<u32[]>): boolean {
  const count = Math.max(members.length + 1 - 2, 0);
  let found: boolean = false;
  for (let i = 0; i < count; i++) {
    const object = members[i];
    const link = members[i + 1];
    const end = emitterNode(self, object).end;
    const next = emitterNode(self, link);
    const kind = next.kind;
    let after: u32;
    switch (kind) {
      case K.Dot:
      case K.Index:
        after = emitterNode(self, next.b).start;
        break;
      case K.Call:
        if (next.b !== NONE) {
          after = emitterNode(self, next.b).start;
          break;
        }
        after = emitterNode(self, next.c).start;
        break;
      default:
        after = next.end;
    }
    if (after > (end + 2) >>> 0 && immutableCountChar(slice(self, end, after), 10) > 1) {
      found = true;
      break;
    }
  }
  return found;
}

function hasManyCallsWithComplexArguments(self: Pinned<Emitter>, members: Lasting<u32[]>): boolean {
  let count = 0;
  for (let item = 0; item < members.length; item++) {
    const id = members[item];
    const it = item === 0 ? (self.isCallExpression(id) ? id : null) : emitterKind(self, id) === K.Call ? id : null;
    if (it === null) continue;
    count++;
  }
  if (count <= 2) return false;
  let found: boolean = false;
  for (let item = 0; item < members.length; item++) {
    const id = members[item];
    const it = item === 0 ? (self.isCallExpression(id) ? id : null) : emitterKind(self, id) === K.Call ? id : null;
    if (it === null) continue;
    if (!emitArgs(self, it).every(x => isSimpleArgument(self, x, 0))) {
      found = true;
      break;
    }
  }
  return found;
}

export function memberChain(self: Pinned<Emitter>, root: u32): void {
  const [members, hasInnerCall]: [Pinned<Vec<u32>>, boolean] = chainMembers(self, root);
  if (!isFlat(self) && hasEmptyLineBetweenLinks(self, members.all())) {
    giveUp(self);
    return;
  }
  const ends = hasInnerCall ? pinned(chainGroups(self, root, members.all())) : pinned(new Vec<usize>(64));
  if (ends.length <= 2) {
    groupIf(self, !self.isLongCurriedCall(root), e => {
      chainLinks(e, members.all(), 0, members.length);
    });
    return;
  }
  const mustBreak = hasManyCallsWithComplexArguments(self, members.all());
  const headEnd = ends.length > 0 ? ends.room[0] : 0;
  if (isFlat(self)) {
    groupWith(self, mustBreak, null, e => {
      chainLinks(e, members.all(), 0, headEnd);
      mayBreak(e);
      chainLinks(e, members.all(), headEnd, members.length);
    });
    return;
  }
  const all = members.all();
  let hasFunctionArgument: boolean = false;
  for (const item of all) {
    let holds: boolean =
      item !== root &&
      emitterKind(self, item) === K.Call &&
      (!(members.length > 0 && members.room[0] === item) || self.isCallExpression(item));
    if (holds) {
      holds = emitArgs(self, item).some(x => {
        const kind2 = emitterKind(self, x);
        return kind2 === K.Fn || kind2 === K.Arrow;
      });
    }
    if (holds) {
      hasFunctionArgument = true;
      break;
    }
  }
  if (self.flat.isOn) {
    followMemberChain(self, members.all(), ends.all(), mustBreak, hasFunctionArgument);
    return;
  }
  const formatted = pinned(new Vec<FormatElement | null>(192));
  let start: usize = 0;
  for (const end of ends.all()) {
    formatted.push(
      intern(self, e => {
        chainLinks(e, members.all(), start, end);
      }),
    );
    start = end;
  }
  if (formatted.length === 0) return;
  const last = formatted.room[formatted.length - 1];
  const others = subarray(formatted.room, 0, formatted.length - 1);
  const lastGroupBreaks = last !== null && formatElementWillBreak(last, self.f);
  const mustBreak2 =
    mustBreak || others.some(x => x !== null && formatElementWillBreak(x, self.f)) || (lastGroupBreaks && hasFunctionArgument);
  const expanded = (e: Pinned<Emitter>): void => {
    emitterElement(e, formatted.length > 0 ? formatted.room[0] : null);
    indent(e, e2 => {
      const formatElements = formatted.all();
      for (let i = 1; i < formatElements.length; i++) {
        const group = formatElements[i];
        hardLine(e2);
        emitterElement(e2, group);
      }
    });
  };
  memberChainLabel(self, e => {
    if (mustBreak2) {
      sinkGroup(e, expanded);
      return;
    }
    if (lastGroupBreaks) expandParent(e);
    const oneLine = variant(e, e2 => {
      for (const item of formatted.all()) emitterElement(e2, item);
    });
    const expanded2 = variant(e, expanded);
    bestFitting(e, [oneLine, expanded2], Fallback.MostExpanded);
  });
}

function followMemberChain(
  self: Pinned<Emitter>,
  members: Lasting<u32[]>,
  ends: Lasting<usize[]>,
  mustBreak: boolean,
  hasFunctionArgument: boolean,
): void {
  if (!(ends.length >= 1 && ends.length >= 2)) {
    notFlat(self);
    return;
  }
  const headEnd = ends[0];
  const lastStart = ends[ends.length - 2];
  const at = headEnd - 1;
  const membersAt = members.length - 1;
  const head = emitterNode(self, at < members.length ? members[at] : NONE);
  const root = emitterNode(self, membersAt < members.length ? members[membersAt] : NONE);
  const afterHead = (head.end + bitOf(headEnd === 1 && head.has(PARENS))) >>> 0;
  const start = position(self);
  const isInFlatVariant = self.follow.isInFlatVariant();
  const before = self.follow.forcedBreaks;
  if (afterHead < self.src.length && self.src[afterHead] === 10) {
    let firstLine: i32 | null = null as i32 | null;
    let beforeLast: u32 = before;
    startExpandedVariant(self);
    chainLinks(self, members, 0, headEnd);
    indent(self, e => {
      const count = Math.max(ends.length + 1 - 2, 0);
      for (let i = 0; i < count; i++) {
        const to = i + 2;
        const from = ends[i];
        const toEnd = ends[i + 1];
        softLine(e);
        beforeLast = e.follow.forcedBreaks;
        firstLine = findFirstLine(e, NONE, true, e2 => {
          chainLinks(e2, members, from, toEnd);
        });
      }
    });
    endGroup(self);
    const lastGroupBreaks = self.follow.forcedBreaks !== beforeLast;
    if (mustBreak || beforeLast !== before || (lastGroupBreaks && hasFunctionArgument)) {
      forceBreak(self);
      return;
    }
    self.flat.matches &&= !isInFlatVariant;
    const x = firstLine;
    mustNotFit(self, start, x !== null && lastGroupBreaks ? x : null);
    return;
  }
  self.flat.matches &&= !mustBreak;
  if (!root.has(MULTILINE)) {
    sinkGroup(self, e => {
      makeGroupFlat(e);
      chainLinks(e, members, 0, headEnd);
      mayBreak(e);
      chainLinks(e, members, headEnd, members.length);
    });
    return;
  }
  startFlatVariant(self);
  if (!isInFlatVariant) mustFit(self);
  chainLinks(self, members, 0, headEnd);
  mayBreak(self);
  chainLinks(self, members, headEnd, lastStart);
  self.flat.matches &&= self.follow.forcedBreaks === before && !hasFunctionArgument;
  chainLinks(self, members, lastStart, members.length);
  endGroup(self);
}

export function isSimpleArgument(self: Pinned<Emitter>, id: u32, depth: usize): boolean {
  if (depth >= 2) return false;
  for (;;) {
    const node = emitterNode(self, id);
    const items = self.tree.listOf(node);
    const nodeKind = node.kind;
    matched: {
      switch (nodeKind) {
        case K.Null:
        case K.Bool:
        case K.Str:
        case K.Num:
        case K.BigInt:
        case K.This:
        case K.Ident:
        case K.PrivateName:
        case K.Super:
          return true;
        case K.Regex: {
          const text = emitterTextOf(self, id);
          const end = immutableLastIndexOfChar(text, ch("/")) ?? 0;
          const pattern: Bytes = 1 <= end && end <= text.length ? cut(text, 1, end) : NOTHING;
          if (self.isOxfmt) return pattern.length <= 5;
          return stringWidth(pattern) <= 5;
        }
        case K.Template:
          return items.every(x => {
            return emitterKind(self, x) === K.Quasi ? !containsChar(emitterTextOf(self, x), 10) : isSimpleArgument(self, x, depth + 1);
          });
        case K.Object:
          return items.every(x => {
            const property = emitterNode(self, x);
            return (
              property.op === T.Ident ||
              ((property.op as T) === T.Colon && !property.has(COMPUTED) && isSimpleArgument(self, property.b, depth + 1))
            );
          });
        case K.Array:
          return items.every(x => emitterKind(self, x) === K.Hole || isSimpleArgument(self, x, depth + 1));
        case K.Unary: {
          const op = node.op;
          if (op === T.Bang || op === T.Minus || op === T.Plus || op === T.Tilde) break matched;
          break;
        }
        case K.Update:
          if (!self.isOxfmt || emitterKind(self, node.a) === K.Ident) break matched;
          break;
        case K.NonNull:
        case K.Dot:
          break matched;
        case K.Index:
          if (isSimpleArgument(self, node.b, depth)) break matched;
          break;
        case K.New:
        case K.Call: {
          const args = emitArgs(self, id);
          if (args.length + depth <= 2 && args.every(x => isSimpleArgument(self, x, depth + 1))) break matched;
          break;
        }
        case K.ImportCall: {
          const args = emitArgs(self, id);
          return args.length + depth <= 2 && args.every(x => isSimpleArgument(self, x, depth + 1));
        }
      }
      return false;
    }
    id = node.a;
  }
}
