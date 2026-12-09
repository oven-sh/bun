"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isText } from "../../../../../rust/bytes.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { containsChar, immutableLastIndexOfChar, indexOfAny } from "../../../../bun-core/string/immutable.ts";
import { wtf8LenUtf16 } from "../../../../bun-core/string/immutable/wtf8-text.ts";
import { textWidthIsMultiline } from "../../../ir/element.ts";
import { type FormatElement, FormatElementKind, formatElementWillBreak } from "../../../ir/formatter.ts";
import { stringWidth } from "../../../ir/width.ts";
import { shouldInlineLogicalExpression } from "./binary.ts";
import type { Emitter } from "./call.ts";
import { memberDecorators } from "./class.ts";
import { commentsLeading, hasCommentsAroundItems, hasIndentableBlock, hasLineBreakAfter, leadingCommentsOf } from "./comments.ts";
import { emitterNumber, emitterString, expr, exprWith, exprWithoutShortcut } from "./expression.ts";
import { hasLine } from "./follow.ts";
import { ArrowOptions, type ExprOptions, ExprOptionsKind, typeArguments } from "./function.ts";
import { args, emitterKind, emitterNode, emitterTextOf, exactly, giveUp, isChainRoot, list, shortcut, sourceText, span } from "./index.ts";
import { isMemberCallChain } from "./member-chain.ts";
import { pattern, patternWithoutShortcut } from "./object.ts";
import {
  boundary,
  emitterToken,
  group,
  groupFrom,
  groupId as sinkGroupId,
  groupIf,
  indentIfGroupBreaks,
  indentedLineGroup,
  intern,
  isFlat,
  line,
  notFlat,
  softLineIndentOrSpace,
  source,
  sourceOf,
  space,
  tokenIf,
} from "./sink.ts";
import { typeAnnotation } from "./types.ts";
import { type Comment, T } from "../lexer.ts";
import {
  ABSTRACT,
  COMMENT,
  COMPUTED,
  DECLARE,
  DEFINITE,
  K,
  MULTILINE,
  NONE,
  type Node,
  ODD,
  OPTIONAL,
  OVERRIDE,
  PRIVATE,
  PROTECTED,
  PUBLIC,
  READONLY,
  STATIC,
  TARGET,
} from "../tree.ts";
import { sourceTextSpanWidth } from "../../source-text.ts";
import { isNameWithoutQuotes, isSimpleNumber } from "../../utils/string.ts";
import { QuoteProperties, quotePropertiesIsConsistent } from "../../../options.ts";

export const enum Layout {
  Fluid,
  BreakAfterOperator,
  NeverBreakAfterOperator,
  Chain,
  ChainTail,
  BreakLeftHandSide,
  ChainTailArrowFunction,
}

function layoutHasGroupAroundIt(self: Layout, isLeftText: boolean): boolean {
  "use inline";
  if (self === Layout.Chain || self === Layout.ChainTail || self === Layout.ChainTailArrowFunction) return false;
  if (self === Layout.BreakAfterOperator) return !isLeftText;
  return true;
}

function isTextOnOneLine(element: FormatElement): boolean {
  if (element.kind === FormatElementKind.Token || element.kind === FormatElementKind.Space) return true;
  if (element.kind === FormatElementKind.SourceText || element.kind === FormatElementKind.OwnedText) {
    const text = element.value;
    return !textWidthIsMultiline(text.width);
  }
  return false;
}

function operator(node: Node): string {
  const { kind: x, op: x2 } = node;
  if (x === K.Prop || x === K.PatternProp) return ":";
  switch (x2) {
    case T.PlusEq:
      return " +=";
    case T.MinusEq:
      return " -=";
    case T.StarEq:
      return " *=";
    case T.StarStarEq:
      return " **=";
    case T.SlashEq:
      return " /=";
    case T.PercentEq:
      return " %=";
    case T.ShlEq:
      return " <<=";
    case T.ShrEq:
      return " >>=";
    case T.UShrEq:
      return " >>>=";
    case T.AmpEq:
      return " &=";
    case T.BarEq:
      return " |=";
    case T.CaretEq:
      return " ^=";
    case T.AmpAmpEq:
      return " &&=";
    case T.BarBarEq:
      return " ||=";
    case T.QuestionQuestionEq:
      return " ??=";
  }
  return " =";
}

/** The key of `owner`, a property or member, with its brackets. */
export function emitterKey(self: Pinned<Emitter>, owner: u32): void {
  const node = emitterNode(self, owner);
  if (node.has(COMPUTED)) {
    emitterToken(self, "[");
    expr(self, node.a);
    emitterToken(self, "]");
    return;
  }
  const key = emitterNode(self, node.a);
  const kind = key.kind;
  if (kind === K.Str) {
    stringKey(self, node);
    return;
  }
  if (kind === K.Num) {
    emitterNumber(self, node.a);
    return;
  }
  source(self, key.start, key.end);
}

/** True if all the keys next to that of `owner` are strings, and one of them needs its quotes. */
function areKeysConsistentlyQuoted(self: Pinned<Emitter>, owner: Node): boolean {
  const list2 = list(self, owner.parent);
  let found: Node | null = null;
  for (const item of list2) {
    const it = emitterNode(self, item);
    const kind = it.kind;
    if (kind === K.Prop || kind === K.PatternProp) {
      if (it.op === T.Ident) continue;
    } else {
      const k = kind as K;
      if (!(k === K.PropertySignature || k === K.MethodSignature || k === K.EnumMember)) continue;
    }
    if (it.has(COMPUTED)) continue;
    found = it;
    break;
  }
  const first = found;
  if (first !== null && first.a === owner.a) {
    const found = list(self, owner.parent).every(item => {
      const it = emitterNode(self, item);
      const kind = it.kind;
      if (kind === K.Prop || kind === K.PatternProp) {
        if (it.op === T.Ident) return true;
      } else {
        const k = kind as K;
        if (!(k === K.PropertySignature || k === K.MethodSignature || k === K.EnumMember)) return true;
      }
      if (it.has(COMPUTED)) return true;
      return emitterKind(self, it.a) === K.Str;
    });
    if (!found) return false;
    const found2 = list(self, owner.parent).some(item => {
      const it = emitterNode(self, item);
      const kind = it.kind;
      if (kind === K.Prop || kind === K.PatternProp) {
        if (it.op === T.Ident) return false;
      } else {
        const k = kind as K;
        if (!(k === K.PropertySignature || k === K.MethodSignature || k === K.EnumMember)) return false;
      }
      if (it.has(COMPUTED)) return false;
      const text = emitterTextOf(self, it.a);
      return indexOfAny(text, letters("-/ :@")) !== null && !containsChar(text, ch("\\"));
    });
    return found2;
  }
  return first !== null && emitterKind(self, first.a) === K.Str;
}

function stringKey(self: Pinned<Emitter>, owner: Node): void {
  if (quotePropertiesIsConsistent(self.f.options().quoteProperties) && !areKeysConsistentlyQuoted(self, owner)) {
    giveUp(self);
    return;
  }
  if (self.f.options().quoteProperties === QuoteProperties.AsNeeded) {
    const text = emitterTextOf(self, owner.a);
    const to = Math.max(text.length - 1, 0);
    const content: Bytes = 1 <= to && to <= text.length ? cut(text, 1, to) : NOTHING;
    const kind = owner.kind;
    const keepsQuotes =
      (kind === K.MethodSignature && isText(content, "new")) ||
      (kind === K.Field && !self.isJavascript && !owner.has(ABSTRACT)) ||
      (!isNameWithoutQuotes(content, self.f.options().flavor) && !(self.isJavascript && isSimpleNumber(content)));
    if (!keepsQuotes) {
      giveUp(self);
      return;
    }
  }
  emitterString(self, owner.a);
}

function isShortKey(self: Pinned<Emitter>, owner: Node): boolean {
  const limit = self.f.options().indentWidth + 3;
  const text = emitterTextOf(self, owner.a);
  if (!owner.has(COMPUTED)) return text.length < limit || stringWidth(text) < limit;
  if (sourceTextSpanWidth(sourceText(self), span(self, owner.a)) + 2 >= limit) return false;
  const kind2 = emitterKind(self, owner.a);
  switch (kind2) {
    case K.Ident:
    case K.Num:
    case K.Str:
      return true;
  }
  if (self.isOxfmt) return true;
  switch (kind2) {
    case K.Dot:
    case K.Index:
    case K.Call:
    case K.Template:
    case K.Binary:
      return false;
  }
  giveUp(self);
  return false;
}

export function memberModifiers(self: Pinned<Emitter>, node: Node): void {
  if ((node.flags & ~ODD) < DECLARE) return;
  const all: Lasting<[u32, string][]> = [
    [DECLARE, "declare "],
    [PUBLIC, "public "],
    [PROTECTED, "protected "],
    [PRIVATE, "private "],
    [STATIC, "static "],
    [ABSTRACT, "abstract "],
    [OVERRIDE, "override "],
    [READONLY, "readonly "],
  ];
  for (const [modifier, keyword] of all) tokenIf(self, node.has(modifier), keyword);
}

function leftSide(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  switch (node.kind) {
    case K.Declarator:
      patternWithoutShortcut(self, node.a);
      tokenIf(self, node.has(DEFINITE), "!");
      typeAnnotation(self, node.b);
      return;
    case K.Assign:
      expr(self, node.a);
      return;
    case K.Field:
      memberDecorators(self, node);
      memberModifiers(self, node);
      emitterKey(self, id);
      tokenIf(self, node.has(OPTIONAL), "?");
      tokenIf(self, node.has(DEFINITE), "!");
      typeAnnotation(self, node.b);
      return;
    default:
      emitterKey(self, id);
      return;
  }
}

/** A `Declarator`, `Assign` or `Field`, or a `Prop` or `PatternProp` with a colon. */
export function assignmentLike(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const nodeKind = node.kind;
  const right = nodeKind === K.Declarator || nodeKind === K.Field ? node.c : node.b;
  if (right === NONE) {
    leftSide(self, id);
    return;
  }
  if (isFlat(self)) {
    const isInChain =
      node.kind === K.Assign && holdsFor(emitterKind(self, node.parent), kind2 => kind2 === K.Declarator || kind2 === K.Assign);
    groupIf(self, !isInChain, e => {
      leftSide(e, id);
      emitterToken(e, operator(node));
      line(e);
      rightSideOfAssignment(e, node, right, Layout.Fluid);
    });
    return;
  }
  const kind2 = node.kind;
  const isKey = kind2 === K.Prop || kind2 === K.PatternProp;
  let isName2 = emitterKind(self, node.a) === K.Ident;
  if (isName2) {
    const nodeKind = node.kind;
    isName2 = nodeKind === K.Declarator ? node.b === NONE : nodeKind !== K.Field && !node.has(COMPUTED);
  }
  const isLeftShort = isKey && isShortKey(self, node);
  if (isName2) {
    const layout = assignmentLayout(self, id, right, isLeftShort, false);
    groupIf(self, layoutHasGroupAroundIt(layout, true), e => {
      sourceOf(e, node.a);
      emitterToken(e, operator(node));
      afterOperator(e, node, right, layout);
    });
    return;
  }
  if (self.flat.isOn) {
    const leftMayBreak = leftSideMayBreak(self, id);
    const layout = assignmentLayout(self, id, right, isLeftShort, leftMayBreak);
    groupIf(self, layoutHasGroupAroundIt(layout, false), e => {
      groupIf(e, layout !== Layout.BreakLeftHandSide, e2 => {
        leftSide(e2, id);
      });
      emitterToken(e, operator(node));
      afterOperator(e, node, right, layout);
    });
    return;
  }
  const outerGroup = self.f.reserveTag();
  const leftGroup = self.f.reserveTag();
  exactly(self, e => {
    leftSide(e, id);
  });
  const all = self.f.elements();
  const from = leftGroup + 1;
  const left: Lasting<FormatElement[]> = from <= all.length ? subarray(all, from) : [];
  const isLeftText = left.length <= 12 && left.every(x => isTextOnOneLine(x));
  const flavor = self.f.options().flavor;
  const leftMayBreak = !isLeftText && self.f.elementsFrom(leftGroup + 1).mayDirectlyBreak(flavor);
  const layout = assignmentLayout(self, id, right, isLeftShort, leftMayBreak);
  const groupsLeft = layout !== Layout.BreakLeftHandSide && !(isLeftText && layoutHasGroupAroundIt(layout, false));
  if (groupsLeft) groupFrom(self, leftGroup, false);
  emitterToken(self, operator(node));
  afterOperator(self, node, right, layout);
  if (layoutHasGroupAroundIt(layout, isLeftText)) groupFrom(self, outerGroup, false);
}

/** `mayDirectlyBreak`, during a comparison */
function leftSideMayBreak(self: Pinned<Emitter>, id: u32): boolean {
  const node = emitterNode(self, id);
  const target = emitterNode(self, node.a);
  const kind = target.kind;
  const isPattern = kind === K.ObjectPattern || kind === K.ArrayPattern || kind === K.Object || kind === K.Array;
  if ((isPattern && target.len > 0 && !node.has(COMPUTED)) || (node.kind === K.Field && node.d !== NONE)) return true;
  const nodeKind = node.kind;
  const ty = nodeKind === K.Declarator || nodeKind === K.Field ? node.b : NONE;
  const it = emitterNode(self, ty);
  if (it.has(MULTILINE)) {
    const more = !containsChar(emitterTextOf(self, ty), ch("`"));
    self.flat.matches &&= more;
    return true;
  }
  const kind2 = it.kind;
  if (kind2 === K.None || kind2 === K.TypeKeyword) {
    const kind = target.kind;
    if (kind === K.Ident || kind === K.Str || kind === K.Num || kind === K.PrivateName) return false;
  }
  if (indexOfAny(emitterTextOf(self, node.a), letters("(\n")) !== null) {
    notFlat(self);
    return false;
  }
  return hasLine(self, (e: Pinned<Emitter>): void => {
    leftSide(e, id);
  });
}

function commentsBeforeRightSide(self: Pinned<Emitter>, node: Node, right: u32): Lasting<Comment[]> {
  if (node.kind === K.PatternProp || emitterKind(self, right) === K.Jsx) return [];
  return commentsLeading(self, node, right);
}

function rightSideOfAssignment(self: Pinned<Emitter>, node: Node, right: u32, layout: Layout): void {
  const comments = commentsBeforeRightSide(self, node, right);
  if (comments.length !== 0) {
    const value = emitterNode(self, right);
    if (value.kind === K.Assign || ((value.kind as K) === K.Arrow && emitterKind(self, value.d) === K.Arrow)) {
      giveUp(self);
      return;
    }
    leadingCommentsOf(self, right, comments);
  }
  const nodeKind = node.kind;
  const rightKind = emitterKind(self, right);
  if (nodeKind === K.PatternProp) {
    pattern(self, right);
    return;
  }
  if (rightKind === K.Arrow) {
    const options: ExprOptions = { kind: ExprOptionsKind.Arrow, value: new ArrowOptions(layout, null, false) };
    if (layout === Layout.ChainTailArrowFunction) {
      giveUp(self);
      return;
    }
    shortcut(self, right, e => {
      exprWith(e, right, options);
    });
    return;
  }
  if (rightKind === K.Assign) {
    exprWithoutShortcut(self, right);
    return;
  }
  expr(self, right);
}

function afterOperator(self: Pinned<Emitter>, node: Node, right: u32, layout: Layout): void {
  const write = (e: Pinned<Emitter>): void => {
    rightSideOfAssignment(e, node, right, layout);
  };
  switch (layout) {
    case Layout.Fluid: {
      const groupId = sinkGroupId(self);
      indentedLineGroup(self, groupId);
      boundary(self);
      indentIfGroupBreaks(self, groupId, write);
      return;
    }
    case Layout.BreakAfterOperator:
      group(self, e => {
        softLineIndentOrSpace(e, write);
      });
      return;
    case Layout.NeverBreakAfterOperator:
      space(self);
      write(self);
      return;
    case Layout.ChainTailArrowFunction:
      write(self);
      return;
    case Layout.BreakLeftHandSide:
      space(self);
      group(self, write);
      return;
    case Layout.Chain:
      line(self);
      write(self);
      return;
    default:
      softLineIndentOrSpace(self, write);
      return;
  }
}

function assignmentLayout(self: Pinned<Emitter>, id: u32, right: u32, isLeftShort: boolean, leftMayBreak: boolean): Layout {
  const node = emitterNode(self, id);
  const value = emitterNode(self, right);
  const isExpression = node.kind !== K.PatternProp;
  const isDefault = value.kind === K.Assign && value.has(TARGET);
  if (isExpression) {
    const layout = chainLayout(self, id, value);
    if (layout !== null) return layout;
    if (value.kind === K.Assign && !isDefault && emitterKind(self, value.b) === K.Assign) return Layout.BreakAfterOperator;
    const comments = commentsBeforeRightSide(self, node, right);
    if (hasLineBreakAfter(self, comments) || hasIndentableBlock(self, comments)) return Layout.BreakAfterOperator;
    if (
      value.kind === K.Call &&
      emitterNode(self, value.a).op === T.Require &&
      emitterKind(self, value.a) === K.Ident &&
      !isChainRoot(self, right)
    )
      return Layout.NeverBreakAfterOperator;
  }
  if (
    isComplexDestructuring(self, node) ||
    (node.kind === K.Declarator && (isComplexTypeAnnotation(self, node.b) || (leftMayBreak && value.kind === K.Arrow)))
  )
    return Layout.BreakLeftHandSide;
  if (isExpression && shouldBreakAfterOperator(self, right, isLeftShort)) return Layout.BreakAfterOperator;
  let staysOnLine = isExpression;
  if (staysOnLine) {
    switch (value.kind) {
      case K.Class:
      case K.Template:
      case K.Tagged:
      case K.Bool:
      case K.Num:
        staysOnLine = true;
        break;
      default:
        staysOnLine = false;
    }
  }
  if (!leftMayBreak && (isLeftShort || staysOnLine)) return Layout.NeverBreakAfterOperator;
  return Layout.Fluid;
}

function chainLayout(self: Pinned<Emitter>, id: u32, right: Node): Layout | null {
  const node = emitterNode(self, id);
  if (node.kind !== K.Assign) return null;
  const parent = emitterNode(self, node.parent);
  const rightIsTail = right.kind !== K.Assign;
  const parentKind = parent.kind;
  let isEligible: boolean;
  switch (parentKind) {
    case K.Declarator:
      isEligible = !rightIsTail;
      break;
    case K.Assign:
      if (parent.has(TARGET)) {
        isEligible = false;
        break;
      }
      isEligible = !rightIsTail || emitterKind(self, parent.parent) !== K.ExprStmt;
      break;
    default:
      isEligible = false;
  }
  if (isEligible) {
    const rightKind = right.kind;
    return rightKind === K.Assign
      ? Layout.Chain
      : rightKind === K.Arrow && emitterKind(self, right.d) === K.Arrow
        ? Layout.ChainTailArrowFunction
        : Layout.ChainTail;
  }
  return null;
}

function isComplexDestructuring(self: Pinned<Emitter>, node: Node): boolean {
  const left = emitterNode(self, node.a);
  const nodeKind = node.kind;
  const leftKind = left.kind;
  let holds: boolean =
    ((nodeKind === K.Declarator && leftKind === K.ObjectPattern) || (nodeKind === K.Assign && leftKind === K.Object)) && left.len > 2;
  if (holds) {
    holds = self.tree.listOf(left).some(x => {
      const property = emitterNode(self, x);
      const propertyKind = property.kind;
      return propertyKind === K.PatternProp
        ? property.op !== T.Ident || emitterKind(self, property.b) === K.AssignPattern
        : propertyKind === K.Prop && (property.op !== T.Ident || property.b !== NONE);
    });
  }
  return holds;
}

function isComplexTypeAnnotation(self: Pinned<Emitter>, ty: u32): boolean {
  const node = emitterNode(self, ty);
  const args = list(self, node.b);
  return (
    node.kind === K.TypeRef &&
    args.length > 1 &&
    args.some(x => {
      const kind2 = emitterKind(self, x);
      return kind2 === K.Conditional || (kind2 === K.TypeRef && emitterNode(self, x).b !== NONE);
    })
  );
}

function shouldBreakAfterOperator(self: Pinned<Emitter>, right: u32, isLeftShort: boolean): boolean {
  const rightKind = emitterKind(self, right);
  switch (rightKind) {
    case K.Binary:
    case K.Logical: {
      const kind = emitterKind(self, right);
      return kind === K.Logical ? !shouldInlineLogicalExpression(self, right) : (kind as K) === K.Binary;
    }
    case K.Seq:
      return true;
    case K.Cond: {
      const id = emitterNode(self, right).a;
      const kind = emitterKind(self, id);
      return kind === K.Logical ? !shouldInlineLogicalExpression(self, id) : (kind as K) === K.Binary;
    }
    case K.Class:
      return false;
  }
  if (isLeftShort) return false;
  let inner: u32 = right;
  for (;;) {
    const node = emitterNode(self, inner);
    const nodeKind = node.kind;
    switch (nodeKind) {
      case K.Unary:
      case K.Await:
        inner = node.a;
        continue;
      case K.Yield:
        if (node.a !== NONE) {
          inner = node.a;
          continue;
        }
        break;
      case K.NonNull:
        if (!isChainRoot(self, inner)) {
          inner = node.a;
          continue;
        }
        break;
    }
    break;
  }
  return emitterKind(self, inner) === K.Str || isPoorlyBreakableMemberOrCallChain(self, inner);
}

function isPoorlyBreakableMemberOrCallChain(self: Pinned<Emitter>, id: u32): boolean {
  const threshold = Math.trunc(self.f.options().lineWidth / 4);
  const calls = pinned(new Vec<u32>(64));
  let current: u32 = id;
  let isChain: boolean = false;
  outer: for (;;) {
    const node = emitterNode(self, current);
    switch (node.kind) {
      case K.NonNull:
        break;
      case K.Call: {
        const currentArgs = args(self, current);
        if (
          currentArgs.length !== 0 &&
          (currentArgs.length !== 1 || !isShortArgument(self, currentArgs[0], threshold) || hasCommentsAroundItems(self, node.c))
        )
          return false;
        isChain = true;
        calls.push(current);
        break;
      }
      case K.Dot:
      case K.Index:
        isChain = true;
        break;
      case K.Ident:
      case K.This:
        break outer;
      default:
        return false;
    }
    current = node.a;
  }
  if (calls.length === 0) return isChain;
  const firstCall = calls.room[0];
  if (self.isOxfmt && emitterNode(self, firstCall).has(COMMENT)) return false;
  if (calls.all().some(x => isComplexTypeArguments(self, emitterNode(self, x).b))) return false;
  const checked = self.isOxfmt ? 1 : calls.length;
  const all = calls.all();
  const count = Math.min(all.length, checked);
  let found: boolean = false;
  for (let i = 0; i < count; i++) {
    const call = all[i];
    const callee = emitterNode(self, call).a;
    if (!isChainRoot(self, callee)) {
      const calleeKind = emitterKind(self, callee);
      if ((calleeKind === K.Dot || calleeKind === K.Index || (calleeKind === K.Call && self.isOxfmt)) && isMemberCallChain(self, call)) {
        found = true;
        break;
      }
    }
  }
  return !found;
}

function isShortArgument(self: Pinned<Emitter>, id: u32, threshold: usize): boolean {
  while (emitterKind(self, id) === K.Unary) {
    id = emitterNode(self, id).a;
  }
  const node = emitterNode(self, id);
  const text = emitterTextOf(self, id);
  switch (node.kind) {
    case K.Ident:
      return text.length <= threshold;
    case K.Regex: {
      const end = immutableLastIndexOfChar(text, ch("/")) ?? 0;
      const text2 = 1 <= end && end <= text.length ? cut(text, 1, end) : NOTHING;
      return (self.isOxfmt ? text2.length : wtf8LenUtf16(text2)) <= threshold;
    }
    case K.Str:
      if (self.isOxfmt) return stringWidth(text) <= threshold;
      return ((self.isOxfmt as boolean) ? text.length : wtf8LenUtf16(text)) <= threshold;
    case K.Template:
      return node.len === 1 && (self.isOxfmt ? text.length : wtf8LenUtf16(text)) <= threshold + 2 && !node.has(MULTILINE);
    case K.Call:
      return (
        args(self, id).length === 0 &&
        emitterKind(self, node.a) === K.Ident &&
        emitterTextOf(self, node.a).length <= Math.max(threshold - 2, 0) &&
        !isChainRoot(self, id)
      );
    case K.This:
    case K.Null:
    case K.BigInt:
    case K.Bool:
    case K.Num:
      return true;
    default:
      return false;
  }
}

function isComplexTypeArguments(self: Pinned<Emitter>, typeArgs: u32): boolean {
  const typeArgsList = list(self, typeArgs);
  if (typeArgsList.length === 0) return false;
  if (typeArgsList.length === 1) {
    const id = typeArgsList[0];
    const idKind = emitterKind(self, id);
    let holds: boolean = idKind === K.Union || idKind === K.Intersection || idKind === K.TypeLiteral;
    if (!holds) {
      if (self.flat.isOn) {
        self.flat.matches &&= !emitterNode(self, typeArgs).has(MULTILINE);
        holds = false;
      } else {
        const formatElement = intern(self, e => {
          typeArguments(e, typeArgs);
        });
        holds = formatElement !== null && formatElementWillBreak(formatElement, self.f);
      }
    }
    return holds;
  }
  return true;
}
