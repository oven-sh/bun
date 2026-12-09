"use on demand";
"use among threads";
import { type Bytes, NOTHING, bytesNear } from "../../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { DedentMode } from "../../../ir/element.ts";
import type { Emitter } from "./call.ts";
import {
  commentsAfterOperator,
  commentsLeading,
  flushTrailingComments,
  hasLineBreakAfter,
  leadingCommentsOf,
  lineCommentAfter,
  trailingComments,
} from "./comments.ts";
import { expr } from "./expression.ts";
import { args, emitterKind, emitterNode, emitterParent, giveUp, isCallee, isChainRoot, isName, list, parentKind } from "./index.ts";
import {
  align,
  dedent,
  emitterToken,
  group,
  groupId as sinkGroupId,
  groupIf,
  groupWith,
  indent,
  indentIf,
  indentIfGroupBreaks,
  isFlat,
  keyword,
  line,
  softBlockIndent,
  softLine,
  space,
  tokenIfBreaks,
  tokenIfFits,
} from "./sink.ts";
import { emitterTy } from "./types.ts";
import { type Comment, T } from "../lexer.ts";
import { COMMENT, K, type Node, OPTIONAL, TARGET, kCmp } from "../tree.ts";
import { indentStyleIsSpace } from "../../../options.ts";
import { isSafeToRecurse } from "../../../../model/core/util.ts";

const PRECEDENCE_TABLE_3: Inline<Bytes, 155> = new Uint8Array([
  8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 1, 2, 3, 4, 5, 6, 7, 7, 7,
  7, 8, 8, 8, 8, 9, 9, 9, 10, 10, 11, 11, 11, 12, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8,
  8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8,
  8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8,
]);

export function precedence(op: T): u8 {
  return PRECEDENCE_TABLE_3[op];
}

const EQUALS: u8 = 7;
export const SHIFT: u8 = 9;
export const ADD: u8 = 10;
const MULTIPLY: u8 = 11;
const EXPONENT: u8 = 12;

export function shouldFlatten(parent: T, op: T): boolean {
  "use inline";
  const level = precedence(op);
  return (
    precedence(parent) === level &&
    !(level === EXPONENT || level === EQUALS || level === SHIFT) &&
    (level === MULTIPLY ? parent === op && op !== T.Percent : true)
  );
}

function operatorAfterSpace(op: T): string {
  switch (op) {
    case T.Plus:
      return " +";
    case T.Minus:
      return " -";
    case T.Star:
      return " *";
    case T.Slash:
      return " /";
    case T.Percent:
      return " %";
    case T.StarStar:
      return " **";
    case T.Shl:
      return " <<";
    case T.Shr:
      return " >>";
    case T.UShr:
      return " >>>";
    case T.Amp:
      return " &";
    case T.Bar:
      return " |";
    case T.Caret:
      return " ^";
    case T.Lt:
      return " <";
    case T.LtEq:
      return " <=";
    case T.Gt:
      return " >";
    case T.GtEq:
      return " >=";
    case T.EqEq:
      return " ==";
    case T.BangEq:
      return " !=";
    case T.EqEqEq:
      return " ===";
    case T.BangEqEq:
      return " !==";
    case T.In:
      return " in";
    case T.Instanceof:
      return " instanceof";
    case T.AmpAmp:
      return " &&";
    case T.BarBar:
      return " ||";
    default:
      return " ??";
  }
}

const enum Layout {
  Root,
  NestedTest,
  NestedConsequent,
  NestedAlternate,
}

export function isBinaryish(self: Pinned<Emitter>, id: u32): boolean {
  "use inline";
  const idKind = emitterKind(self, id);
  if (idKind === K.Binary || idKind === K.Logical) return true;
  return false;
}

function isInlinedOperand(self: Pinned<Emitter>, right: u32): boolean {
  const node = emitterNode(self, right);
  const kind = node.kind;
  if (kind === K.Object || kind === K.Array) return node.len > 0;
  return (kind as K) === K.Jsx;
}

export function shouldInlineLogicalExpression(self: Pinned<Emitter>, id: u32): boolean {
  "use inline";
  const node = emitterNode(self, id);
  return node.kind === K.Logical && isInlinedOperand(self, node.b);
}

function isInsideCondition(self: Pinned<Emitter>, id: u32): boolean {
  const parent = emitterNode(self, emitterNode(self, id).parent);
  const kind = parent.kind;
  if (kind === K.If || kind === K.While || kind === K.Switch) return parent.a === id;
  if (kind === K.DoWhile) return parent.b === id;
  return false;
}

function shouldNotIndentIfParentIndents(self: Pinned<Emitter>, id: u32, parent: u32): boolean {
  const node = emitterNode(self, parent);
  switch (node.kind) {
    case K.Return:
    case K.Throw:
    case K.For:
    case K.Template:
    case K.Arrow:
      return true;
    case K.JsxContainer:
      return emitterKind(self, node.parent) === K.JsxAttr;
    case K.Cond: {
      const parentKind2 = parentKind(self, parent);
      return !(parentKind2 === K.Return || parentKind2 === K.Throw || parentKind2 === K.Call || parentKind2 === K.New);
    }
    case K.Call:
      return node.a !== id && !node.has(OPTIONAL) && args(self, parent).length === 1 && isName(self, node.a, letters("Boolean"));
    default:
      return false;
  }
}

function shouldIndentIfParentInlines(self: Pinned<Emitter>, parent: u32): boolean {
  const node = emitterNode(self, parent);
  switch (node.kind) {
    case K.Prop:
      if (node.op === T.Ident) return false;
      return (node.op as T) === T.Colon || self.isOxfmt;
    case K.Assign:
      return !node.has(TARGET);
    case K.Declarator:
    case K.Field:
      return true;
    default:
      return false;
  }
}

export function binary(self: Pinned<Emitter>, id: u32): void {
  // The chain from its end to its start.
  const chain = pinned(new Vec<u32>(64));
  let current: u32 = id;
  for (;;) {
    chain.push(current);
    const node = emitterNode(self, current);
    const right = emitterNode(self, node.b);
    if (right.kind === K.Logical && right.op === node.op) {
      giveUp(self);
      return;
    }
    const left = emitterNode(self, node.a);
    if (isBinaryish(self, node.a) && shouldFlatten(node.op, left.op)) current = node.a;
    else break;
  }
  const first = emitterNode(self, current).a;
  if (isInsideCondition(self, id)) {
    operands(self, first, chain.all(), true);
    return;
  }
  const parent = emitterParent(self, id);
  const parentKind = emitterKind(self, parent);
  if (parentKind === K.Dot || parentKind === K.Unary || isCallee(self, id)) {
    group(self, e => {
      softBlockIndent(e, e2 => {
        operands(e2, first, chain.all(), false);
      });
    });
    return;
  }
  const isInlined = shouldInlineLogicalExpression(self, id);
  if (
    isFlat(self) ||
    shouldNotIndentIfParentIndents(self, id, parent) ||
    (isInlined && chain.length === 1) ||
    (!isInlined && shouldIndentIfParentInlines(self, parent))
  ) {
    group(self, e => {
      operands(e, first, chain.all(), false);
    });
    return;
  }
  const endsWithJsx = emitterKind(self, emitterNode(self, id).b) === K.Jsx;
  const from = bitOf(endsWithJsx);
  const tail: Lasting<u32[]> = from <= chain.length ? subarray(chain.room, from, chain.length) : [];
  const groupId = sinkGroupId(self);
  groupIf(self, endsWithJsx, e => {
    groupWith(e, false, groupId, e2 => {
      firstOperand(e2, first);
      if (tail.length !== 0) {
        indent(e2, e => {
          for (let i = tail.length - 1; i >= 0; i--) rightSide(e, tail[i], false);
        });
        return;
      }
    });
    if (endsWithJsx) {
      indentIfGroupBreaks(e, groupId, e2 => {
        rightSide(e2, id, false);
      });
      return;
    }
  });
}

function operands(self: Pinned<Emitter>, first: u32, chain: Lasting<u32[]>, isInsideCondition: boolean): void {
  "use inline";
  firstOperand(self, first);
  for (let i = chain.length - 1; i >= 0; i--) rightSide(self, chain[i], isInsideCondition);
}

function firstOperand(self: Pinned<Emitter>, id: u32): void {
  "use inline";
  group(self, e => {
    expr(e, id);
    trailingComments(e, commentAfterOperator(e, emitterNode(e, emitterNode(e, id).parent)));
  });
}

function commentAfterOperator(self: Pinned<Emitter>, binary: Node): Lasting<Comment[]> {
  "use inline";
  return lineCommentAfter(self, binary, binary.a, bytesNear(operatorAfterSpace(binary.op)));
}

function rightSideWithComments(self: Pinned<Emitter>, id: u32, shouldGroup: boolean, isInlined: boolean): void {
  const node = emitterNode(self, id);
  const afterLeft = commentAfterOperator(self, node);
  const parent = emitterNode(self, node.parent);
  const leading: Lasting<Comment[]> = emitterKind(self, node.b) === K.Jsx ? [] : commentsLeading(self, node, node.b);
  const afterLeftLeading: Lasting<Comment[]> = afterLeft.length <= leading.length ? subarray(leading, afterLeft.length) : [];
  if (
    (afterLeft.length !== 0 && (isInlined || isChainRoot(self, node.a) || emitterKind(self, node.a) === K.Jsx)) ||
    (isInlined && hasLineBreakAfter(self, afterLeftLeading))
  ) {
    giveUp(self);
    return;
  }
  const write = (e: Pinned<Emitter>): void => {
    emitterToken(e, operatorAfterSpace(node.op));
    flushTrailingComments(e, afterLeft);
    if (isInlined) space(e);
    else line(e);
    leadingCommentsOf(e, node.b, afterLeftLeading);
    expr(e, node.b);
  };
  if (shouldGroup) groupWith(self, afterLeft.length !== 0, null, write);
  else write(self);
  if (parent.a === id && isBinaryish(self, node.parent) && shouldFlatten(parent.op, node.op)) {
    trailingComments(self, commentAfterOperator(self, parent));
  }
}

function rightSide(self: Pinned<Emitter>, id: u32, isInsideCondition: boolean): void {
  const node = emitterNode(self, id);
  const left = emitterNode(self, node.a);
  const right = emitterNode(self, node.b);
  const shouldGroup = !(
    emitterKind(self, node.parent) === node.kind ||
    left.kind === node.kind ||
    right.kind === node.kind ||
    (isInsideCondition && node.kind === K.Logical)
  );
  const wouldEndTypeArguments = node.op === T.Gt && left.kind === K.Binary && left.op === T.Lt && !self.isJavascript;
  const isInlined = shouldInlineLogicalExpression(self, id) || wouldEndTypeArguments;
  if (((node.flags | emitterNode(self, node.parent).flags) & COMMENT) !== 0) {
    rightSideWithComments(self, id, shouldGroup, isInlined);
    return;
  }
  groupIf(self, shouldGroup, e => {
    emitterToken(e, operatorAfterSpace(node.op));
    if (isInlined) space(e);
    else line(e);
    expr(e, node.b);
  });
}

function shouldExtraIndent(self: Pinned<Emitter>, conditional: u32): boolean {
  let e: u32 = conditional;
  outer: for (;;) {
    const parent = emitterNode(self, e).parent;
    const node = emitterNode(self, parent);
    const kind = node.kind;
    switch (kind) {
      case K.Dot:
      case K.Index:
      case K.Call:
      case K.NonNull:
        if (node.a === e) {
          e = parent;
          continue;
        }
        break;
      case K.New:
      case K.As:
      case K.Satisfies:
        if (node.a === e) {
          e = parent;
          break outer;
        }
        break;
    }
    break;
  }
  const parent = emitterNode(self, emitterNode(self, e).parent);
  let holds = e !== conditional;
  if (holds) {
    switch (parent.kind) {
      case K.Declarator:
        holds = parent.c === e;
        break;
      case K.Return:
      case K.Throw:
      case K.Unary:
      case K.Yield:
      case K.Await:
        holds = true;
        break;
      case K.Assign:
        holds = parent.b === e && !parent.has(TARGET);
        break;
      default:
        holds = false;
    }
  }
  return holds;
}

function isJsxConditionalChain(self: Pinned<Emitter>, id: u32): boolean {
  const node = emitterNode(self, id);
  const all: Lasting<u32[]> = [node.a, node.b, node.c];
  return all.some(x => {
    const kind2 = emitterKind(self, x);
    return kind2 === K.Jsx || (kind2 === K.Cond && isJsxConditionalChain(self, x));
  });
}

export function conditionalLike(self: Pinned<Emitter>, id: u32, isInJsxChain: boolean): void {
  if (!isSafeToRecurse(self.stack)) {
    giveUp(self);
    return;
  }
  const node = emitterNode(self, id);
  const isType = node.kind === K.Conditional;
  const [yes, no]: [u32, u32] = isType ? [node.c, node.d] : [node.b, node.c];
  const parent = emitterNode(self, node.parent);
  const x = parent.kind === node.kind;
  const x2: [u32, u32] = isType ? [parent.c, parent.d] : [parent.b, parent.c];
  let layout: Layout;
  if (!x) {
    layout = Layout.Root;
  } else {
    if (x && x2[0] === id) layout = Layout.NestedConsequent;
    else if (x && x2[1] === id) layout = Layout.NestedAlternate;
    else layout = Layout.NestedTest;
  }
  const layout2 = layout;
  const isHead = layout2 === Layout.Root || layout2 === Layout.NestedTest;
  const shouldExtraIndent2 = layout2 === Layout.Root && !isType && shouldExtraIndent(self, id);
  const isJsxChain = isInJsxChain || (isHead && !isType && isJsxConditionalChain(self, id));
  const afterTest: Lasting<Comment[]> = isType || isJsxChain ? [] : lineCommentAfter(self, node, node.a, NOTHING);
  const inner = (e: Pinned<Emitter>): void => {
    align(e, layout2 === Layout.NestedAlternate ? 2 : 0, (e2: Pinned<Emitter>): void => {
      operand(e2, node.a);
      trailingComments(e2, afterTest);
      if (isType) {
        space(e2);
        keyword(e2, "extends");
        emitterTy(e2, node.b);
        return;
      }
    });
    if (isJsxChain) {
      space(e);
      keyword(e, "?");
      jsxChainExpression(e, yes, false);
      space(e);
      keyword(e, ":");
      jsxChainExpression(e, no, true);
      return;
    }
    flushTrailingComments(e, afterTest);
    const tail = (e: Pinned<Emitter>): void => {
      consequentAndAlternate(e, node, yes, no);
    };
    switch (layout2) {
      case Layout.Root:
      case Layout.NestedTest:
        indent(e, tail);
        break;
      case Layout.NestedConsequent:
        dedent(e, DedentMode.Level, e2 => {
          indent(e2, tail);
        });
        break;
      default:
        tail(e);
        break;
    }
    if (!shouldExtraIndent2 && layout2 === Layout.Root && parent.kind === K.Dot) {
      softLine(e);
      return;
    }
  };
  if (layout2 === Layout.NestedTest || shouldExtraIndent2) {
    group(self, e => {
      softBlockIndent(e, e2 => {
        group(e2, inner);
      });
    });
    return;
  }
  groupIf(self, isHead, inner);
}

function operand(self: Pinned<Emitter>, id: u32): void {
  if (kCmp(emitterKind(self, id), K.TypeKeyword) >= 0) {
    emitterTy(self, id);
    return;
  }
  expr(self, id);
}

function consequentAndAlternate(self: Pinned<Emitter>, node: Node, yes: u32, no: u32): void {
  const space = indentStyleIsSpace(self.f.options().indentStyle);
  const yesKind = emitterKind(self, yes);
  const isNested = yesKind === K.Cond || yesKind === K.Conditional;
  line(self);
  keyword(self, "?");
  if (isNested) tokenIfFits(self, "(");
  const afterYes: Lasting<Comment[]> = isNested || node.kind !== K.Cond ? [] : lineCommentAfter(self, node, yes, NOTHING);
  const write = (e: Pinned<Emitter>): void => {
    if (node.kind === K.Cond) commentsAfterOperator(e, yes, commentsLeading(e, node, yes));
    const kind2 = emitterKind(e, yes);
    if (kind2 === K.Cond || kind2 === K.Conditional) conditionalLike(e, yes, false);
    else operand(e, yes);
    trailingComments(e, afterYes);
  };
  if (space) align(self, 2, write);
  else indent(self, write);
  flushTrailingComments(self, afterYes);
  if (isNested) tokenIfFits(self, ")");
  line(self);
  keyword(self, ":");
  const all: Lasting<Comment[]> = [];
  const write2 = (e: Pinned<Emitter>): void => {
    if (node.kind === K.Cond) commentsAfterOperator(e, no, commentsLeading(e, node, no));
    const kind2 = emitterKind(e, no);
    if (kind2 === K.Cond || kind2 === K.Conditional) conditionalLike(e, no, false);
    else operand(e, no);
    trailingComments(e, all);
  };
  if (space) align(self, 2, write2);
  else indent(self, write2);
}

function jsxChainExpression(self: Pinned<Emitter>, id: u32, isAlternate: boolean): void {
  const node = emitterNode(self, id);
  const isConditional = node.kind === K.Cond;
  const kind = node.kind;
  const isBare = kind === K.Ident ? node.op === T.Undefined : kind === K.Null || (isConditional && isAlternate);
  if (isBare) {
    if (isConditional) conditionalLike(self, id, true);
    else expr(self, id);
    return;
  }
  const comments = commentsLeading(self, emitterNode(self, node.parent), id);
  if (!comments.every(x => x.isFirstOnLine)) {
    giveUp(self);
    return;
  }
  tokenIfBreaks(self, "(");
  softBlockIndent(self, e => {
    leadingCommentsOf(e, id, comments);
    if (isConditional) conditionalLike(e, id, true);
    else expr(e, id);
  });
  tokenIfBreaks(self, ")");
}

export function sequence(self: Pinned<Emitter>, id: u32): void {
  const all = list(self, id);
  const parent = parentKind(self, id);
  const isHead = parent === K.For || parent === K.ExprStmt;
  const inner = (e: Pinned<Emitter>): void => {
    for (let i = 0; i < all.length; i++) {
      const id = all[i];
      if (i === 0) {
        expr(e, id);
        continue;
      }
      emitterToken(e, ",");
      indentIf(e, isHead, e2 => {
        line(e2);
        expr(e2, id);
      });
    }
  };
  if (parent === K.Arrow) {
    group(self, e => {
      softBlockIndent(e, inner);
    });
    return;
  }
  if (parent === K.Return || parent === K.Throw) {
    group(self, e => {
      softBlockIndent(e, e2 => {
        groupIf(e2, e2.isOxfmt, inner);
      });
    });
    return;
  }
  group(self, inner);
}
