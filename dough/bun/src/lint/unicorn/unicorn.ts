"use on demand";
"use among threads";
import { Buf, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiBlank, isText } from "../../../rust/bytes.ts";
import { isSomeAnd, orderOf } from "../../../rust/core.ts";
import { numberAbs } from "../../../rust/formatting.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { allFrom } from "../../../rust/lists.ts";
import { lenUtf8Char } from "../../../rust/rare.ts";
import { isWhitespaceChar } from "../../../rust/texts.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, floatOf, letters } from "dough";
import { wtf8FirstCodepoint } from "../../bun-core/string/immutable/wtf8-text.ts";
import { isIdentifierStart, isTypeScriptIdentifierPart } from "../../bun-core/string/index.ts";
import { type Func, KeyKindTag, Member, Modifier, Param, Prop } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { type List, body } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { nodeAsExpr } from "../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import {
  asMemberExpression,
  getInnerExpression,
  isDecoratorExpression,
  isMethodCall,
  staticPropertyInfo,
  staticPropertyName,
} from "../oxlint/ast-util.ts";
import { isSameExpression } from "../oxlint/same-expression.ts";
import type { Span } from "../span.ts";
import type { AncestorMemo } from "../utils/ancestor-memo.ts";
import { lastCodePoint } from "../utils/text.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { BinOp, Chain, ExprTag, PropKind, UnOp } from "../../sema/hir.ts";

export function isEmptyStmt(stmt: Stmt): boolean {
  const pending = pinned(new Vec<Stmt>(96));
  pending.push(stmt);
  while (pending.length > 0) {
    const stmt = pending.pop();
    const kind = stmt.kind();
    if (kind.kind !== StmtKindTag.Empty) {
      if (kind.kind === StmtKindTag.Block) {
        const body = kind.value;
        for (const stmt of body.each(Stmt)) pending.push(stmt);
      } else {
        return false;
      }
    }
  }
  return true;
}

/** `[...a]`, not parenthesized. */
export function isArrayOfOneSpread(e: Expr): boolean {
  if (!!e.isParenthesized()) return false;
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Array) {
    const elements = kind.value;
    if (elements.getLen(Expr) === 1) {
      const expr = elements.first(Expr);
      if (expr !== null && expr.tag() === ExprTag.Spread) return true;
    }
  }
  return false;
}

/** `e;`: the parent is an `ExpressionStatement`, or a `ChainExpression` that's the whole statement. */
export function isExpressionStatement(e: Expr): boolean {
  if (!!e.isParenthesized()) return false;
  const parent = e.parent();
  return parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr;
}

/**
 * The outermost expression that `getInnerExpression()` unwraps to `e`, such as `(e as T)!`. `null` if `e` is a whole
 * optional chain, which `getInnerExpression()` doesn't look into.
 */
export function outermostWrapper(e: Expr): Expr | null {
  "use inline";
  const wrapperAndParent = outermostWrapperAndParent(e);
  return wrapperAndParent !== null ? wrapperAndParent[0] : null;
}

/** `outermostWrapper`, and that wrapper's parent. */
export function outermostWrapperAndParent(e: Expr): [Expr, Node] | null {
  let at = e;
  for (;;) {
    if (at.isChainRoot()) return null;
    const parent = at.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      switch (parent2.tag()) {
        case ExprTag.As:
        case ExprTag.AsConst:
        case ExprTag.Satisfies:
        case ExprTag.NonNull:
        case ExprTag.Instantiation:
          at = parent2;
          continue;
      }
    }
    return [at, parent];
  }
}

/** `Boolean(a)` */
function isBooleanCall(e: Expr): boolean {
  const call = e.asCall();
  return call !== null && call.args().getLen(Expr) === 1 && call.callee().isIdent("Boolean") && !call.callee().isParenthesized();
}

/**
 * True if `node`'s grandparent is `Boolean(..)`, counting parents the way oxlint does: parentheses and the
 * `ChainExpression` around an optional chain are parents too. So not `Boolean(node)`, but `Boolean((node))`,
 * `Boolean(f(node))`, `Boolean(a?.node())`.
 */
function isBooleanCallArgument(node: Expr, parent: Node): boolean {
  if (parent.kind !== NodeKind.Expr) return false;
  const parent2 = parent.value;
  const isChainRoot = bitOf(node.isChainRoot());
  let x: usize;
  if (node.isParenthesized()) {
    const rest = node.parens();
    x = rest.length;
  } else {
    x = 0;
  }
  const x2 = isChainRoot + x;
  if (x2 === 0) {
    const isChainRoot = bitOf(parent2.isChainRoot());
    let x: usize;
    if (parent2.isParenthesized()) {
      const rest = parent2.parens();
      x = rest.length;
    } else {
      x = 0;
    }
    if (isChainRoot + x !== 0) return false;
    const expr = nodeAsExpr(parent2.parent());
    return expr !== null && isBooleanCall(expr);
  }
  if (x2 === 1) return isBooleanCall(parent2);
  return false;
}

/**
 * True if only `node`'s truthiness matters. `known` is the rule's per-file cache of the answers for the `&&` and `||`
 * expressions that several calls walk through.
 */
export function isBooleanNode(node: Expr, known: Pinned<AncestorMemo<boolean>>): boolean {
  const answer = known.find({ kind: NodeKind.Expr, value: node }, (node2: Node, parent: Node): boolean | null => {
    if (node2.kind !== NodeKind.Expr) return false;
    const node3 = node2.value;
    if (node3.unaryOp() === UnOp.Not || isBooleanCall(node3) || isBooleanCallArgument(node3, parent)) return true;
    // The parent is a `ChainExpression`, which oxlint doesn't look through.
    if (node3.isChainRoot()) return false;
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const tag = parent2.tag();
      return tag === StmtTag.If || tag === StmtTag.While || tag === StmtTag.DoWhile || tag === StmtTag.For;
    }
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      switch (kind.kind) {
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not) return true;
          break;
        case ExprKindTag.Cond:
          return kind.test.eq2(node3);
        case ExprKindTag.Binary:
          if (kind.op === BinOp.And || kind.op === BinOp.Or) return null;
          break;
      }
      return false;
    }
    return false;
  });
  return answer ?? false;
}

/** `[]`, not parenthesized. */
export function isEmptyArrayExpression(e: Expr): boolean {
  if (!!e.isParenthesized()) return false;
  const kind = e.kind();
  return kind.kind === ExprKindTag.Array && kind.value.isEmpty(Expr);
}

/**
 * `Array.prototype.property` or `[].property` if `object` is `"Array"`. `Object.prototype.property` or `{}.property`
 * if it's `"Object"`.
 */
export function isPrototypeProperty(member: Expr, property: string, object: string): boolean {
  const of = member.object();
  if (of === null) return false;
  if (member.isOptional() || staticPropertyName(member)?.is(property) !== true) return false;
  const prototype = asMemberExpression(of);
  const isPrototype =
    prototype !== null &&
    !prototype.isOptional() &&
    staticPropertyName(prototype)?.is("prototype") === true &&
    isSomeAnd(prototype.object(), it => it.isIdent(object) && !it.isParenthesized());
  let holds = isPrototype;
  if (!holds) {
    if (object === "Array") {
      holds = isEmptyArrayExpression(of);
    } else if (object === "Object") {
      holds = !of.isParenthesized();
      if (holds) {
        const kind = of.kind();
        holds = kind.kind === ExprKindTag.Object && kind.value.isEmpty(Prop);
      }
    } else {
      holds = false;
    }
  }
  return holds;
}

/** The first parameter's name, unless it's `...rest`. */
export function getFirstParameterName(func: Func): Name | null {
  const params = func.params().first(Param);
  if (!(params !== null && !params.isRest())) return null;
  return params.pat().asIdent();
}

/** The `a` in a body that starts with `return a`, `{ return a }` or `a;`. */
export function getReturnIdentifierName(func: Func): Name | null {
  const bodyStatements = func.bodyStatements();
  if (bodyStatements === null) return null;
  const first = bodyStatements.find(Stmt, stmt => stmt.directive() === null);
  if (first === null) return null;
  const kind = first.kind();
  if (kind.kind === StmtKindTag.Block) {
    const statements = kind.value;
    const stmt = statements.first(Stmt);
    if (stmt === null) return null;
    return returned(stmt);
  }
  if (kind.kind === StmtKindTag.Expr) return identifier(kind.value);
  return returned(first);
}

function identifier(e: Expr): Name | null {
  const ident = e.asIdent();
  return ident !== null && !e.isParenthesized() ? ident : null;
}

function returned(stmt: Stmt): Name | null {
  "use inline";
  const kind = stmt.kind();
  if (kind.kind === StmtKindTag.Return) {
    const argument = kind.value;
    return argument !== null ? identifier(argument) : null;
  }
  return null;
}

/** `Expression.isNumberValue`. A parenthesized number doesn't count there. */
export function isNumberValue(e: Expr, value: number): boolean {
  if (!!e.isParenthesized()) return false;
  const kind = e.kind();
  return kind.kind === ExprKindTag.Number && numberAbs(+(kind.value - value)) < floatOf(0x3cb0000000000000n);
}

/** `Expression.UnaryExpression` */
export function isUnaryExpression(e: Expr): boolean {
  const op = e.unaryOp();
  return op !== null && !(op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec);
}

/** `Expression.isNumber0` */
export function isNumber0(e: Expr): boolean {
  if (!!e.isParenthesized()) return false;
  const kind = e.kind();
  return kind.kind === ExprKindTag.Number && kind.value === 0;
}

/** The statement list that contains `statement`. */
export function enclosingStatementList(statement: Stmt): List<Stmt> | null {
  const parent = statement.parent();
  switch (parent.kind) {
    case NodeKind.File: {
      const file = parent.value;
      return body(file);
    }
    case NodeKind.Func:
      return parent.value.bodyStatements();
    case NodeKind.Stmt:
      return parent.value.asBlock();
    case NodeKind.Case:
      return parent.value.body();
    default:
      return null;
  }
}

/** The arguments of `array.method(first, second)`. */
export class UnnecessaryArgument implements Value {
  constructor(
    readonly first: Expr,
    readonly second: Expr,
    /** How messages refer to `second`. */
    readonly argStr: Cow<Bytes, Pinned<Buf>>,
  ) {}
}

/**
 * `array.method(start, array.length)` or `array.method(start, Infinity)`, for one of `methods`. Shared by
 * `no-unnecessary-slice-end` and `no-unnecessary-array-splice-count`.
 */
export function unnecessaryLengthOrInfinityArgument(call: Call, methods: Lasting<string[]>): UnnecessaryArgument | null {
  const callee = call.callee();
  if (call.isOptional() || !isMethodCall(call, null, methods, 2, 2) || callee.tag() !== ExprTag.Dot || callee.isParenthesized())
    return null;
  const array = callee.object();
  if (array === null) return null;
  const first = call.args().first(Expr);
  if (first === null) return null;
  const second = call.args().get(1, Expr);
  if (second === null) return null;
  if ((array.tag() === ExprTag.Call && !array.isParenthesized()) || first.tag() === ExprTag.Spread || second.tag() === ExprTag.Spread)
    return null;
  const kind = second.kind();
  let description: Bytes;
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      const name = kind.value;
      if (name.is("Infinity")) {
        description = second.text();
        break;
      }
      return null;
    }
    case ExprKindTag.Dot: {
      if (second.isPrivateMember()) return null;
      if (isText(second.text(), "Number.POSITIVE_INFINITY")) {
        description = second.text();
        break;
      }
      const obj = kind.obj;
      if (!kind.name.name.is("length") || array.isParenthesized() || obj.isParenthesized() || !isSameExpression(array, obj)) return null;
      const tag = array.tag();
      const isChainRoot = second.isChainRoot();
      if (tag === ExprTag.Ident) description = second.text();
      else if (isChainRoot) description = letters("\xe2\x80\xa6?.length");
      else description = letters("\xe2\x80\xa6.length");
      break;
    }
    default:
      return null;
  }
  return new UnnecessaryArgument(first, second, { kind: CowKind.Borrowed, value: description });
}

export const GLOBAL_OBJECT_NAMES: [string, string, string, string] = ["global", "globalThis", "self", "window"];

/** `oxc_ecmascript`'s `ValueType`, as far as literals and operators determine it. */
const enum ValueType {
  Undefined,
  Null,
  Number,
  BigInt,
  String,
  Boolean,
  /** An object, or a type that can't be determined. */
  Other,
}

/** The result type of `ToNumeric`. */
function valueTypeToNumeric(self: ValueType): ValueType {
  "use inline";
  if (self === ValueType.BigInt || self === ValueType.Other) return self;
  return ValueType.Number;
}

function valueType(e: Expr): ValueType {
  if (!isSafeToRecurse(init())) return ValueType.Other;
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Number:
      return ValueType.Number;
    case ExprKindTag.BigInt:
      return ValueType.BigInt;
    case ExprKindTag.String:
    case ExprKindTag.Template:
      return ValueType.String;
    case ExprKindTag.True:
    case ExprKindTag.False:
      return ValueType.Boolean;
    case ExprKindTag.Null:
      return ValueType.Null;
    case ExprKindTag.Ident: {
      const name = kind.value;
      if (e.symbol() === null) {
        const bytes = name.bytes();
        if (isText(bytes, "undefined")) return ValueType.Undefined;
        if (isText(bytes, "NaN") || isText(bytes, "Infinity")) return ValueType.Number;
        return ValueType.Other;
      }
      return ValueType.Other;
    }
    case ExprKindTag.Unary: {
      const { op, operand } = kind;
      switch (op) {
        case UnOp.Not:
        case UnOp.Delete:
          return ValueType.Boolean;
        case UnOp.Typeof:
          return ValueType.String;
        case UnOp.Void:
          return ValueType.Undefined;
        case UnOp.Plus:
          return ValueType.Number;
        case UnOp.Minus:
        case UnOp.BitNot:
          return valueTypeToNumeric(valueType(operand));
        default:
          return ValueType.Other;
      }
      break;
    }
    case ExprKindTag.Binary: {
      const { op, left, right } = kind;
      switch (op) {
        case BinOp.Add: {
          const left2 = valueType(left);
          const right2 = valueType(right);
          if (left2 === ValueType.String || right2 === ValueType.String) return ValueType.String;
          if (valueTypeToNumeric(left2) === valueTypeToNumeric(right2)) return valueTypeToNumeric(left2);
          return ValueType.Other;
        }
        case BinOp.Sub:
        case BinOp.Mul:
        case BinOp.Div:
        case BinOp.Rem:
        case BinOp.Pow:
        case BinOp.Shl:
        case BinOp.Shr:
        case BinOp.BitAnd:
        case BinOp.BitOr:
        case BinOp.BitXor: {
          const left2 = valueTypeToNumeric(valueType(left));
          if (left2 === valueTypeToNumeric(valueType(right))) return left2;
          return ValueType.Other;
        }
        case BinOp.UShr:
          return ValueType.Number;
        case BinOp.And:
        case BinOp.Or:
        case BinOp.Nullish:
          return ValueType.Other;
        case BinOp.Comma:
          return valueType(right);
        default:
          return ValueType.Boolean;
      }
      break;
    }
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
    case ExprKindTag.Satisfies:
    case ExprKindTag.NonNull: {
      const operand = e.operand();
      return operand !== null ? valueType(operand) : ValueType.Other;
    }
    default:
      return ValueType.Other;
  }
}

/**
 * `oxc_ecmascript`'s `mayHaveSideEffects`, configured so that reading a property can have side effects and reading
 * a global can't.
 *
 * It's incomplete. It omits what the original knows about globals (`Math.PI`, `Math.abs(1)`, `new Set()`),
 * immediately invoked functions, class members, `{ ...{ a } }`, `[a][0]` and `1 instanceof Array`. All of these "may
 * have side effects" here.
 */
export function mayHaveSideEffects(e: Expr): boolean {
  const pending = pinned(new Vec<Expr>(96));
  pending.push(e);
  while (pending.length > 0) {
    const e = pending.pop();
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident:
      case ExprKindTag.Number:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Null:
      case ExprKindTag.Regex:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.NewTarget:
      case ExprKindTag.Fn:
      case ExprKindTag.Super:
      case ExprKindTag.Missing:
        continue;
      case ExprKindTag.Template: {
        const template = kind.value;
        // A symbol can't be converted to a string.
        if (!template.getExprs().every(Expr, element => valueType(element) !== ValueType.Other)) return true;
        for (const getExpr of template.getExprs().each(Expr)) pending.push(getExpr);
        continue;
      }
      case ExprKindTag.Unary: {
        const { op, operand } = kind;
        switch (op) {
          case UnOp.Void:
          case UnOp.Not:
          case UnOp.Typeof:
            break;
          case UnOp.Plus: {
            const operandValueType = valueType(operand);
            if (operandValueType === ValueType.Other || operandValueType === ValueType.BigInt) return true;
            break;
          }
          case UnOp.Minus:
          case UnOp.BitNot:
            if (valueType(operand) === ValueType.Other) return true;
            break;
          default:
            return true;
        }
        pending.push(operand);
        continue;
      }
      case ExprKindTag.Binary: {
        const { op, left, right } = kind;
        const leftType = valueType(left);
        const rightType = valueType(right);
        let throws: boolean;
        matched2: {
          switch (op) {
            case BinOp.In:
            case BinOp.Instanceof:
              throws = true;
              break matched2;
            case BinOp.Add:
              if (leftType === ValueType.String) {
                throws = rightType === ValueType.Other;
                break matched2;
              }
              if (rightType === ValueType.String) {
                throws = leftType === ValueType.Other;
                break matched2;
              }
              break;
            case BinOp.Sub:
            case BinOp.Mul:
            case BinOp.Div:
            case BinOp.Rem:
            case BinOp.Pow:
            case BinOp.Shl:
            case BinOp.Shr:
            case BinOp.UShr:
            case BinOp.BitAnd:
            case BinOp.BitOr:
            case BinOp.BitXor:
              break;
            default:
              throws = false;
              break matched2;
          }
          const numeric = valueTypeToNumeric(leftType);
          const rightTypeNumeric = valueTypeToNumeric(rightType);
          if (numeric === ValueType.Number && rightTypeNumeric === ValueType.Number) {
            throws = false;
          } else if (numeric === ValueType.BigInt && rightTypeNumeric === ValueType.BigInt) {
            // `1n / 0n`, `1n ** -1n`, `1n >>> 1n`
            switch (op) {
              case BinOp.UShr:
                throws = true;
                break;
              case BinOp.Div:
              case BinOp.Rem: {
                const kind = right.kind();
                throws = !(kind.kind === ExprKindTag.BigInt && !kind.value.is("0"));
                break;
              }
              case BinOp.Pow:
                throws = right.tag() !== ExprTag.BigInt || right.isParenthesized();
                break;
              default:
                throws = false;
            }
          } else {
            throws = true;
          }
        }
        if (throws) return true;
        pending.pushAll(left, right);
        continue;
      }
      case ExprKindTag.Cond: {
        const { test, yes, no } = kind;
        pending.pushAll(test, yes, no);
        continue;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        for (const element of elements.each(Expr)) {
          const kind = element.kind();
          if (kind.kind === ExprKindTag.Spread) {
            const argument = kind.value;
            const tag = argument.tag();
            if (argument.isParenthesized()) return true;
            switch (tag) {
              case ExprTag.Array:
              case ExprTag.String:
              case ExprTag.Template:
                pending.push(argument);
                continue;
              case ExprTag.Ident:
                if (argument.isIdent("arguments")) continue;
                break;
            }
            return true;
          } else {
            pending.push(element);
          }
        }
        continue;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        for (const property of properties.each(Prop)) {
          const key = property.key();
          const keyKind = key !== null ? key.kind : null;
          if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) {
            const key = keyKind.value;
            pending.push(key);
          }
          const kind = property.kind();
          const argument = property.value();
          if (kind === PropKind.Spread && argument !== null) {
            const tag = argument.tag();
            if (argument.isParenthesized()) return true;
            if (tag === ExprTag.Array || tag === ExprTag.String || tag === ExprTag.Template) pending.push(argument);
            else return true;
          } else if ((kind === PropKind.Init || kind === PropKind.Shorthand) && argument !== null) {
            pending.push(argument);
          }
        }
        continue;
      }
      case ExprKindTag.Class: {
        const class_ = kind.value;
        const iterator = class_.modifiers().iter();
        let found: Expr | null = null;
        for (const modifier of class_.modifiers().each(Modifier)) {
          const decorator = modifier.decorator();
          if (decorator === null) continue;
          found = decorator;
          break;
        }
        if (found !== null || !class_.members().isEmpty(Member)) return true;
        const it = class_.extends();
        if (it !== null) {
          if (it.asFn()?.isArrow() === true) return true;
        }
        if (it !== null) pending.push(it);
        continue;
      }
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (kind.name.name.is("length")) {
          // `[].length`, `"a".length`
          const isArray = obj.tag() === ExprTag.Array && !obj.isParenthesized();
          if (!isArray && valueType(obj) !== ValueType.String) return true;
          pending.push(obj);
          continue;
        }
        break;
      }
      case ExprKindTag.As:
      case ExprKindTag.AsConst:
      case ExprKindTag.Satisfies:
      case ExprKindTag.NonNull:
      case ExprKindTag.Instantiation: {
        const operand = e.operand();
        if (operand !== null) pending.push(operand);
        continue;
      }
    }
    return true;
  }
  return false;
}

/** The span of the method's name in `a.method()`, or the whole call if the callee isn't plainly a member with a name. */
export function callExprMemberExprPropertySpan(callExpr: Expr): Span {
  const callee = callExpr.callee();
  const member = callee !== null ? asMemberExpression(callee) : null;
  const property = member !== null ? staticPropertyInfo(member) : null;
  return property !== null ? property[0] : callExpr.span();
}

/** True if `expr` is `a.b.c` for one of `paths`, each of which is `["a", "b", "c"]`. */
export function doesExprMatchAnyPath(expr: Expr, paths: Lasting<Lasting<string[]>[]>): boolean {
  const memberName = expr.memberName();
  const last = memberName !== null ? memberName.name : expr.asIdent();
  if (expr.isParenthesized() || !(last !== null && paths.some(x => x.length > 0 && last.is(x[x.length - 1])))) return false;
  let best: usize | null = null;
  let top: usize | null = null;
  for (const path of paths) {
    const item = path.length;
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const longest = best ?? 0;
  // From the last name to the first.
  const path = pinned(new Vec<Name>(64));
  let at = expr;
  for (;;) {
    const kind = at.kind();
    if (kind.kind !== ExprKindTag.Dot) break;
    const { obj, name } = kind;
    if (at.isChainRoot() || at.isPrivateMember() || path.length >= longest) return false;
    path.push(name.name);
    at = getInnerExpression(obj);
  }
  const first = at.asIdent();
  if (first === null) return false;
  path.push(first);
  let holds: boolean = false;
  for (const expected of paths) {
    if (expected.length === path.length) {
      const all = path.all();
      const count = Math.min(expected.length, all.length);
      if (allFrom(0, count, i => all[all.length - 1 - i].is(expected[i]))) {
        holds = true;
        break;
      }
    }
  }
  return holds;
}

/** True if `expr` is `a.b.c` for one of `paths`, each of which is `["a", "b", "c"]`. */
export function doesExprMatchAnyPath_VecStringString(expr: Expr, paths: Lasting<Pinned<Vec<string>>[]>): boolean {
  const memberName = expr.memberName();
  const last = memberName !== null ? memberName.name : expr.asIdent();
  if (expr.isParenthesized() || !(last !== null && paths.some(x => x.length > 0 && last.is(x.room[x.length - 1])))) return false;
  let best: usize | null = null;
  let top: usize | null = null;
  for (const path of paths) {
    const item = path.length;
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const longest = best ?? 0;
  // From the last name to the first.
  const path = pinned(new Vec<Name>(64));
  let at = expr;
  for (;;) {
    const kind = at.kind();
    if (kind.kind !== ExprKindTag.Dot) break;
    const { obj, name } = kind;
    if (at.isChainRoot() || at.isPrivateMember() || path.length >= longest) return false;
    path.push(name.name);
    at = getInnerExpression(obj);
  }
  const first = at.asIdent();
  if (first === null) return false;
  path.push(first);
  let holds: boolean = false;
  for (const path2 of paths) {
    const expected = path2.all();
    if (expected.length === path.length) {
      const all = path.all();
      const count = Math.min(expected.length, all.length);
      if (allFrom(0, count, i => all[all.length - 1 - i].is(expected[i]))) {
        holds = true;
        break;
      }
    }
  }
  return holds;
}

/** The outermost of the `!` and `Boolean(..)` directly around `node`, and whether they negate it. */
export function getBooleanAncestor(node: Expr): [Expr, boolean] {
  let current = node;
  let isNegative: boolean = false;
  for (;;) {
    const currentParent = current.parent();
    if (currentParent.kind !== NodeKind.Expr) break;
    const parent = currentParent.value;
    if (current.isChainRoot()) break;
    if (parent.unaryOp() === UnOp.Not) isNegative = !isNegative;
    else if (!isBooleanCall(parent)) break;
    current = parent;
  }
  return [current, isNegative];
}

/**
 * Pads `replacement` with spaces where it would otherwise merge with the names before and after `span`. Like oxlint,
 * it treats the bytes next to `span` as characters.
 */
export function padFixWithTokenBoundary(sourceText: Bytes, span: Span, replacement: Pinned<Buf>): void {
  const first = wtf8FirstCodepoint(replacement.bytes());
  const last = replacement.length > 0 ? replacement.room[replacement.length - 1] : null;
  if (!(first !== null && last !== null)) return;
  let before: u8 | null;
  if (span.start >= 1) {
    const at = span.start - 1;
    before = at < sourceText.length ? sourceText[at] : null;
  } else {
    before = null;
  }
  const needsPadStart = before !== null && isTypeScriptIdentifierPart(before) && isTypeScriptIdentifierPart(first | 0);
  const at = span.end;
  const after = at < sourceText.length ? sourceText[at] : null;
  const needsPadEnd = after !== null && isIdentifierStart(after) && !isAsciiBlank(last);
  if (needsPadStart) replacement.insert(0, ch(" "));
  if (needsPadEnd) replacement.push(ch(" "));
}

export const TYPED_ARRAYS: Lasting<string[]> = [
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
];

export const BUILT_IN_ERRORS: Lasting<string[]> = [
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
  "InternalError",
  "AggregateError",
  "SuppressedError",
];

/** True if there's a `?.` in the call or in its callee: `a?.b.c()`, `a.b?.()`, `(a?.b).c()`. */
export function callUsesOptionalChain(callExpr: Call): boolean {
  return callExpr.chain() !== Chain.No || expressionUsesOptionalChain(callExpr.callee());
}

export function expressionUsesOptionalChain(expr: Expr): boolean {
  let at: Expr | null = expr;
  for (;;) {
    const e: Expr | null = at;
    if (e === null) break;
    // An expression that continues a chain has the `?.` further down.
    if (e.isInOptionalChain()) return true;
    switch (e.tag()) {
      case ExprTag.As:
      case ExprTag.AsConst:
      case ExprTag.Satisfies:
      case ExprTag.NonNull:
      case ExprTag.Instantiation:
        at = e.operand();
        break;
      case ExprTag.Dot:
      case ExprTag.Index:
        at = e.object();
        break;
      case ExprTag.Call:
        at = e.callee();
        break;
      default:
        at = null;
    }
  }
  return false;
}

/** `format!` for bytes. */
export function unicornConcat(parts: Lasting<Bytes[]>): Buf {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  return all.moved();
}

/** The parent is an `AstKind.Decorator`, so it's the `e` in `@e`. */
export function isDecorator(e: Expr): boolean {
  "use inline";
  return !e.isParenthesized() && isDecoratorExpression(e);
}

/**
 * From `ast_util.rs`: the text before `start` on its line, if it's all whitespace. `str::lines` has no empty line
 * after the last line break, so at the start of a line this returns the previous line.
 */
export function getPrecedingIndentStr(sourceText: Bytes, start: u32): Bytes | null {
  if (!(start <= sourceText.length && 0 !== start)) return null;
  const precedingSourceText = cut(sourceText, 0, start);
  const lines2 = stripSuffix(precedingSourceText, "\n");
  const lines = lines2 !== null ? (stripSuffix(lines2, "\r") ?? lines2) : precedingSourceText;
  // Walk back to the start of the line only while it's whitespace, because the whole file can be one line.
  let lineStart: usize = lines.length;
  for (;;) {
    if (lineStart > lines.length) return null;
    const codePoint = lastCodePoint(cut(lines, 0, lineStart));
    const c: u32 | null = codePoint !== null ? fromU32(codePoint) : null;
    if (c === null) break;
    if (c === 10) break;
    if (!isWhitespaceChar(c)) return null;
    lineStart -= lenUtf8Char(c);
  }
  return lineStart <= lines.length ? cut(lines, lineStart) : null;
}

/** From `utils/static_value.rs`: the value of an expression made of strings, templates and `+`. */
export function staticStringValue(expression: Expr): Pinned<Buf> | null {
  const value = pinned(new Buf());
  const pending = pinned(new Vec<Part>(128));
  pending.push({ kind: PartKind.Expression, value: expression });
  while (pending.length > 0) {
    const part = pending.pop();
    if (part.kind !== PartKind.Expression) {
      const text = part.value;
      value.add(text.bytes());
      continue;
    }
    const expression = part.value;
    const expr = getInnerExpression(expression);
    const kind = expr.kind();
    switch (kind.kind) {
      case ExprKindTag.String: {
        const literal = kind.value;
        value.add(literal.bytes());
        continue;
      }
      case ExprKindTag.Template: {
        const template = kind.value;
        const end = template.quasiCount();
        for (let index = end - 1; index >= 0; index--) {
          const exprs = template.getExprs().get(index, Expr);
          if (exprs !== null) pending.push({ kind: PartKind.Expression, value: exprs });
          const cooked = template.cooked(index);
          if (cooked === null) return null;
          pending.push({ kind: PartKind.Text, value: cooked });
        }
        continue;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Add) {
          const { left, right } = kind;
          pending.push({ kind: PartKind.Expression, value: right });
          pending.push({ kind: PartKind.Expression, value: left });
          continue;
        }
        break;
    }
    return null;
  }
  return value;
}

const enum PartKind {
  Expression,
  Text,
}
type Part = { readonly kind: PartKind.Expression; readonly value: Expr } | { readonly kind: PartKind.Text; readonly value: Name };
