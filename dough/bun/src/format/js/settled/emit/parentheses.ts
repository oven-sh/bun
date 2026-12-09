"use on demand";
"use among threads";
import { holdsFor } from "../../../../../rust/core.ts";
import { ADD, SHIFT, precedence, shouldFlatten } from "./binary.ts";
import type { Emitter } from "./call.ts";
import { emitterKind, emitterNode, isChainRoot } from "./index.ts";
import { T } from "../lexer.ts";
import { K, NONE, type Node, OPTIONAL, PREFIX, TARGET, TYPEOF } from "../tree.ts";

/** For an operand of `parent` that has an operator itself. */
export function operandNeedsParentheses(parent: T, op: T, isRight: boolean): boolean {
  const above = precedence(parent);
  const own = precedence(op);
  if (above <= 3 && own <= 3) return parent !== op;
  return (
    above > own ||
    (above === own && (isRight || !shouldFlatten(parent, op))) ||
    (above < own && op === T.Percent && above === ADD) ||
    (above >= 4 && above <= 6) ||
    above === SHIFT
  );
}

export function needsParentheses(self: Pinned<Emitter>, id: u32): boolean {
  const node = emitterNode(self, id);
  switch (node.kind) {
    case K.Ident:
      return node.op !== T.Ident && identifierNeedsParentheses(self, id);
    case K.This:
    case K.Super:
    case K.Null:
    case K.Bool:
    case K.BigInt:
    case K.Str:
    case K.Regex:
    case K.Template:
    case K.Meta:
    case K.PrivateName:
    case K.Array:
    case K.Spread:
      return false;
    default:
      return needsParenthesesInPosition(self, id, node);
  }
}

function identifierNeedsParentheses(self: Pinned<Emitter>, id: u32): boolean {
  const node = emitterNode(self, id);
  switch (node.op) {
    case T.Module:
    case T.Using:
    case T.Component:
    case T.Hook:
    case T.Type:
      break;
    default:
      return false;
  }
  let ancestor: u32 = node.parent;
  for (;;) {
    const ancestorKind = emitterKind(self, ancestor);
    if (!(ancestorKind === K.As || ancestorKind === K.Satisfies)) break;
    ancestor = emitterNode(self, ancestor).parent;
  }
  return ancestor !== node.parent && emitterKind(self, ancestor) === K.ExprStmt;
}

/** Returns the last expression that starts with `id`, and its parent. */
export function leftEdgeEnd(self: Pinned<Emitter>, id: u32): [u32, u32] {
  let current: u32 = id;
  for (;;) {
    const parent = emitterNode(self, current).parent;
    const node = emitterNode(self, parent);
    const nodeKind = node.kind;
    let continues: boolean;
    switch (nodeKind) {
      case K.Assign:
        continues = node.a === current && !node.has(TARGET);
        break;
      case K.Binary:
      case K.Logical:
      case K.Dot:
      case K.Index:
      case K.Cond:
        continues = node.a === current;
        break;
      case K.Tagged:
      case K.Call:
        continues = node.a === current && emitterKind(self, current) !== K.Fn;
        break;
      case K.Update:
        continues = !node.has(PREFIX);
        break;
      case K.Seq: {
        const all = self.tree.listOf(node);
        continues = all.length > 0 && all[0] === current;
        break;
      }
      case K.NonNull:
      case K.As:
      case K.Satisfies:
        continues = true;
        break;
      default:
        continues = false;
    }
    if (!continues) return [current, parent];
    current = parent;
  }
}

function needsParenthesesInPosition(self: Pinned<Emitter>, id: u32, node: Node): boolean {
  const parent = emitterNode(self, node.parent);
  const isFirst = parent.a === id;
  const isObjectOrCallee =
    isFirst && holdsFor(parent.kind, kind2 => kind2 === K.Dot || kind2 === K.Index || kind2 === K.Call || kind2 === K.New);
  const parentKind = parent.kind;
  switch (parentKind) {
    case K.Args:
    case K.Declarator:
    case K.Array: {
      const nodeKind = node.kind;
      if (!(nodeKind === K.Assign || nodeKind === K.Seq)) return false;
      break;
    }
    case K.Extends: {
      let superclass = node;
      while (superclass.kind === K.NonNull) superclass = emitterNode(self, superclass.a);
      switch (superclass.kind as K) {
        case K.Dot:
        case K.Index:
        case K.Call:
        case K.Ident:
        case K.Class:
          break;
        default:
          return true;
      }
      break;
    }
    case K.ExportDefault:
      if (shouldWrapFunctionForExportDefault(self, id)) return true;
      break;
  }
  const nodeKind = node.kind;
  matched2: {
    switch (nodeKind) {
      case K.Dot:
      case K.Index:
      case K.Call:
      case K.NonNull:
        if (isChainRoot(self, id)) {
          switch (parent.kind) {
            case K.NonNull:
            case K.Tagged:
            case K.New:
              return isFirst;
            case K.Dot:
            case K.Index:
            case K.Call:
              return isFirst && !parent.has(OPTIONAL);
            default:
              return false;
          }
          break matched2;
        }
        break;
      case K.Tagged:
      case K.ImportCall:
        break;
      case K.Object: {
        if (node.has(TARGET)) return false;
        const [top, end]: [u32, u32] = leftEdgeEnd(self, id);
        const endKind = emitterKind(self, end);
        if (endKind === K.ExprStmt) return true;
        if (endKind === K.Arrow) {
          const topKind = emitterKind(self, top);
          return !(topKind === K.Assign || topKind === K.Seq);
        }
        return false;
      }
      case K.Fn:
      case K.Class: {
        const holds =
          emitterKind(self, leftEdgeEnd(self, id)[1]) === K.ExprStmt ||
          (node.kind === K.Fn
            ? isFirst && holdsFor(parent.kind, kind2 => kind2 === K.Tagged || kind2 === K.Call || kind2 === K.New)
            : isFirst && parent.kind === K.New);
        return holds;
      }
      case K.Num: {
        if (self.isOxfmt) return parent.kind === K.Dot;
        if (!isFirst) return false;
        const parentKind = parent.kind;
        return parentKind === K.Dot || parentKind === K.Index;
      }
      case K.Unary:
      case K.Update:
        switch (parent.kind) {
          case K.Unary: {
            const nodeKind = node.kind;
            const op = node.op;
            if (nodeKind === K.Update && !node.has(PREFIX)) return false;
            if (op === T.PlusPlus) return parent.op === T.Plus;
            if (op === T.MinusMinus) return parent.op === T.Minus;
            if (op === T.Plus || op === T.Minus) return parent.op === op;
            return false;
          }
          case K.Tagged:
          case K.NonNull:
            return true;
          case K.Binary: {
            if (!isFirst) return false;
            const op = parent.op;
            return op === T.StarStar || ((op === T.In || op === T.Instanceof) && node.kind === K.Unary);
          }
          default:
            return isObjectOrCallee;
        }
        break matched2;
      case K.Seq: {
        const parentKind = parent.kind;
        return !(parentKind === K.For || parentKind === K.Arrow);
      }
      case K.Binary:
      case K.Logical:
      case K.As:
      case K.Satisfies:
        return binaryOrCastNeedsParentheses(self, id, node, parent);
      case K.Yield:
      case K.Await:
        switch (parent.kind) {
          case K.Await:
            return node.kind === K.Yield;
          case K.Tagged:
          case K.Unary:
          case K.Logical:
          case K.Binary:
          case K.Spread:
          case K.As:
          case K.Satisfies:
          case K.NonNull:
            return true;
          case K.Cond:
            return isFirst;
          default:
            return isObjectOrCallee;
        }
        break matched2;
      case K.Assign:
        return assignmentNeedsParentheses(self, id, node, parent);
      case K.Cond:
        switch (parent.kind) {
          case K.Tagged:
          case K.Unary:
          case K.Spread:
          case K.Binary:
          case K.Logical:
          case K.Await:
          case K.JsxSpreadAttr:
          case K.As:
          case K.Satisfies:
          case K.NonNull:
            return true;
          case K.Cond:
            return isFirst;
          default:
            return isObjectOrCallee;
        }
        break matched2;
      case K.Arrow:
        switch (parent.kind) {
          case K.Binary:
          case K.As:
          case K.Satisfies:
          case K.NonNull:
          case K.Tagged:
          case K.Unary:
          case K.Logical:
          case K.Await:
            return true;
          case K.Cond:
            return isFirst;
          default:
            return isObjectOrCallee;
        }
        break matched2;
      case K.Jsx:
        return jsxNeedsParentheses(self, id, parent);
      default:
        return false;
    }
    return parent.kind === K.New && isFirst && hasCallOnLeftEdge(self, id);
  }
}

function shouldWrapFunctionForExportDefault(self: Pinned<Emitter>, declaration: u32): boolean {
  let current: u32 = declaration;
  for (;;) {
    const node = emitterNode(self, current);
    const isDeclaration = current === declaration;
    const kind = node.kind;
    if (kind === K.Fn || kind === K.Class) return isDeclaration || !needsParentheses(self, current);
    if (!isDeclaration && needsParentheses(self, current)) return false;
    switch (node.kind) {
      case K.Seq: {
        const all = self.tree.listOf(node);
        current = all.length > 0 ? all[0] : NONE;
        break;
      }
      case K.Update:
        if (node.has(PREFIX)) return false;
        current = node.a;
        break;
      case K.Binary:
      case K.Logical:
      case K.Assign:
      case K.Cond:
      case K.Dot:
      case K.Index:
      case K.Call:
      case K.Tagged:
      case K.As:
      case K.Satisfies:
      case K.NonNull:
        current = node.a;
        break;
      default:
        return false;
    }
  }
}

function assignmentNeedsParentheses(self: Pinned<Emitter>, id: u32, node: Node, parent: Node): boolean {
  if (node.has(TARGET)) return false;
  switch (parent.kind) {
    case K.For:
      return !(parent.a === id || parent.c === id);
    case K.ExprStmt:
      return emitterKind(self, node.a) === K.Object;
    case K.Assign:
      return parent.has(TARGET);
    case K.Seq: {
      const above = emitterNode(self, parent.parent);
      return !(above.kind === K.For && (above.a === node.parent || above.c === node.parent));
    }
    default:
      return true;
  }
}

function binaryOrCastNeedsParentheses(self: Pinned<Emitter>, id: u32, node: Node, parent: Node): boolean {
  const kind = node.kind;
  const isCast = kind === K.As || kind === K.Satisfies;
  switch (parent.kind) {
    case K.As:
    case K.Satisfies:
      return !isCast;
    case K.Cond:
      return isCast || node.op === T.QuestionQuestion;
    case K.Tagged:
    case K.JsxSpreadAttr:
    case K.Spread:
    case K.Await:
    case K.NonNull:
    case K.Update:
    case K.Unary:
      return true;
    case K.Assign:
      return isCast && parent.a === id;
    case K.Logical:
    case K.Binary:
      return isCast || operandNeedsParentheses(parent.op, node.op, parent.b === id);
    case K.Dot:
    case K.Index:
    case K.Call:
    case K.New:
      return parent.a === id;
    default:
      return false;
  }
}

function hasCallOnLeftEdge(self: Pinned<Emitter>, id: u32): boolean {
  let current: u32 = id;
  for (;;) {
    if (current !== id && isChainRoot(self, current)) return false;
    const node = emitterNode(self, current);
    switch (node.kind) {
      case K.Call:
      case K.ImportCall:
        return true;
      case K.Index:
      case K.Dot:
      case K.Tagged:
      case K.NonNull:
        current = node.a;
        break;
      default:
        return false;
    }
  }
}

function jsxNeedsParentheses(self: Pinned<Emitter>, id: u32, parent: Node): boolean {
  const kind = parent.kind;
  if (kind === K.Binary) return parent.op === T.Lt && parent.a === id;
  if (kind === K.Call || kind === K.New) return true;
  if (self.isOxfmt) {
    switch (kind as K) {
      case K.As:
      case K.Satisfies:
      case K.Await:
      case K.Dot:
      case K.Index:
      case K.Seq:
      case K.Unary:
      case K.NonNull:
      case K.Spread:
      case K.Tagged:
      case K.JsxSpreadAttr:
        return true;
      default:
        return false;
    }
  } else {
    const k = kind as K;
    let holds: boolean;
    switch (k) {
      case K.Assign:
      case K.AssignPattern:
      case K.Param:
      case K.Cond:
      case K.ExprStmt:
      case K.Arrow:
      case K.Jsx:
      case K.JsxContainer:
      case K.Logical:
      case K.Prop:
      case K.Return:
      case K.Throw:
      case K.Yield:
      case K.ExportDefault:
        holds = true;
        break;
      default:
        holds = false;
    }
    return !holds;
  }
}

export function typeNeedsParentheses(self: Pinned<Emitter>, id: u32, node: Node): boolean {
  const parent = emitterNode(self, node.parent);
  const kind = parent.kind;
  let isInOperator: boolean;
  switch (kind) {
    case K.ArrayType:
    case K.TypeOperator:
    case K.RestType:
    case K.OptionalType:
      isInOperator = true;
      break;
    case K.IndexedAccess:
      isInOperator = parent.a === id;
      break;
    default:
      isInOperator = false;
  }
  const parentKind = parent.kind;
  const isMember = parentKind === K.Union || parentKind === K.Intersection;
  const nodeKind = node.kind;
  {
    switch (nodeKind) {
      case K.FnType: {
        const kind = parent.kind;
        if (kind === K.Arrow) return node.op !== T.New;
        if (kind === K.Conditional) return parent.a === id || (parent.b === id && returnsPredicateOrInfer(self, node));
        return isMember || isInOperator;
      }
      case K.Infer: {
        const kind = parent.kind;
        if (isMember) return emitterNode(self, node.a).b !== NONE || self.isOxfmt;
        if (kind === K.RestType) return false;
        return isInOperator;
      }
      case K.Union:
      case K.Intersection:
        return isMember || isInOperator;
      case K.Conditional: {
        const kind = parent.kind;
        if (kind === K.Conditional) return parent.a === id || parent.b === id;
        if (kind === K.TypeParam) return parent.b === id;
        return isMember || isInOperator;
      }
      case K.TypeOperator:
        return isInOperator;
      case K.ImportType:
        if (!node.has(TYPEOF)) return false;
        break;
      case K.TypeQuery:
        break;
      default:
        return false;
    }
    if (!isInOperator) return false;
    const kind = parent.kind;
    return kind === K.ArrayType || kind === K.IndexedAccess;
  }
}

function returnsPredicateOrInfer(self: Pinned<Emitter>, function_: Node): boolean {
  let returned = emitterNode(self, function_.c);
  if (returned.kind === K.Predicate && returned.b !== NONE) {
    if (self.isOxfmt) return true;
    returned = emitterNode(self, returned.b);
  }
  return returned.kind === K.Infer && emitterNode(self, returned.a).b !== NONE;
}
