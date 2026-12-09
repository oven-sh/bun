"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { numberFract, numberIsFinite } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Details } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT_TYPE_CHECKED } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { nodeScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { unionConstituents } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isBuiltinSymbolLike } from "../../types/utils/builtin-symbol-likes.ts";
import { fnsN2Includes_Str2, getConstrainedTypeAtLocation } from "../../types/utils/index.ts";
import { isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import { WrappingFixerParams, getWrappingFixerForChainElement, getWrappingFixerWithoutWrap } from "../../utils/ts-utils/wrapping-fixer.ts";
import {
  SYMBOL_FLAGS_ENUM_MEMBER,
  TYPE_FLAGS_BIG_INT_LIKE,
  TYPE_FLAGS_BOOLEAN_LIKE,
  TYPE_FLAGS_ENUM_LIKE,
  TYPE_FLAGS_NUMBER_LIKE,
  TYPE_FLAGS_NUMBER_LITERAL,
  TYPE_FLAGS_STRING_LIKE,
  type TypeFlags,
} from "../../../sema/check/services/vocabulary.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow conversion idioms when they do not change the type or value of the expression. */
export class NoUnnecessaryTypeConversion implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-unnecessary-type-conversion", Kind.Suggestion)
      .getHasSuggestions()
      .withPresets(PRESETS_STRICT_TYPE_CHECKED)
      .getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign, ExprTag.Binary, ExprTag.Call, ExprTag.Unary]);
  }

  static new(given: Lasting<Json[]>): NoUnnecessaryTypeConversion {
    return new NoUnnecessaryTypeConversion();
  }

  onExpr(node: Expr, cx: Pinned<Cx<NoUnnecessaryTypeConversion>>): void {
    switch (node.tag()) {
      case ExprTag.Assign:
        checkAssignment(node, cx);
        return;
      case ExprTag.Binary:
        checkBinary(node, cx);
        return;
      case ExprTag.Call:
        checkCall(node, cx);
        return;
      case ExprTag.Unary:
        checkUnary(node, cx);
        return;
      default:
        return;
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const SUGGEST_REMOVE: Message = Message.new("suggestRemove", "Remove the type conversion.");
const SUGGEST_SATISFIES: Message = Message.new("suggestSatisfies", "Instead, assert that the value satisfies the {{type}} type.");

const UNNECESSARY_TYPE_CONVERSION: Message = Message.new(
  "unnecessaryTypeConversion",
  "{{violation}} does not change the type or value of the {{type}}.",
);

function isEnumType(ty: Type): boolean {
  return ty.hasFlags(TYPE_FLAGS_ENUM_LIKE);
}

function isEnumMemberType(ty: Type): boolean {
  return ty.getSymbol()?.hasFlags(SYMBOL_FLAGS_ENUM_MEMBER) === true;
}

function doesUnderlyingTypeMatchFlag(ty: Type, typeFlag: TypeFlags): boolean {
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!isTypeFlagSet(next, typeFlag)) {
      found = false;
      break;
    }
  }
  return found;
}

/** Returns an operand's type. tsgolint replaces a type parameter with its constraint. */
function typeOfOperand(e: Expr): Type {
  "use inline";
  if (e.file.language.isOxlint) return getConstrainedTypeAtLocation(e);
  return e.ty();
}

function isEmptyStringLiteral(e: Expr): boolean {
  "use inline";
  const string2 = e.asString();
  return string2 !== null && string2.bytes().length === 0;
}

/** True for the body of an `if`, a loop, a label or a `with`. Removing it would leave no statement there. */
function isEmbeddedStatement(statement: Stmt): boolean {
  const parent = statement.parent();
  if (parent.kind !== NodeKind.Stmt) return false;
  const owner = parent.value;
  switch (owner.tag()) {
    case StmtTag.If:
    case StmtTag.For:
    case StmtTag.ForIn:
    case StmtTag.ForOf:
    case StmtTag.While:
    case StmtTag.DoWhile:
    case StmtTag.Labeled:
      return true;
    case StmtTag.Block:
      // A `with` statement.
      return owner.asBlock() === null;
    default:
      return false;
  }
}

class Conversion implements Value {
  constructor(
    readonly loc: Span,
    readonly violation: string,
    readonly typeString: string,
    /** The node the suggestions replace. */
    readonly node: Expr,
    /** The part of it they keep. */
    readonly innerNode: Expr,
  ) {}
}

function report(cx: Pinned<Cx<NoUnnecessaryTypeConversion>>, conversion: Conversion): void {
  const { loc, violation, typeString, node, innerNode } = conversion;
  // The whole statement `a += '';` is removed.
  const kind = node.kind();
  const parent = node.parent();
  const statement =
    kind.kind === ExprKindTag.Assign && parent.kind === NodeKind.Stmt && parent.value.kind().kind === StmtKindTag.Expr
      ? parent.value
      : null;
  // For tsgolint the parentheses are part of the operand, and a `+`'s range extends up to it.
  const operand = innerNode.outerSpan();
  const isOxlint = cx.base.file.language.isOxlint;
  const nodeKind = node.kind();
  const loc2 =
    isOxlint && nodeKind.kind === ExprKindTag.Unary && nodeKind.op === UnOp.Plus
      ? Span.new(loc.start, operand.start)
      : isOxlint && nodeKind.kind === ExprKindTag.Binary && loc.start < operand.start
        ? Span.new(loc.start, operand.start)
        : isOxlint && nodeKind.kind === ExprKindTag.Binary
          ? Span.new(operand.end, loc.end)
          : loc;
  const isOxlint2 = cx.base.file.language.isOxlint;
  // oxlint points at the converted expression.
  const gone = pinned(
    cx
      .report(isOxlint2 ? operand : loc2, UNNECESSARY_TYPE_CONVERSION)
      .commentsApplyAt(loc2)
      .data("type", typeString)
      .data("violation", violation)
      .labelsWith((labels: Pinned<Details>): void => {
        const ty = pinned(typeOfOperand(innerNode).toText());
        labels.first_2(`This expression already has type '${asUtf8(ty.bytes())}'.`);
        // tsgolint also removes the body of an `if` or a loop, which leaves `if (a) else` or makes the next
        // statement the loop's body.
        labels.push(loc2, "");
      })
      .suggest(SUGGEST_REMOVE, (fixer: File): Pinned<Fix> => {
        if (statement !== null && (!isOxlint2 || !isEmbeddedStatement(statement))) return pinned(fixerRemove(fixer, statement));
        return getWrappingFixerWithoutWrap(fixer, node, [innerNode]);
      })
      .suggestWith(SUGGEST_SATISFIES, [["type", bytesNear(typeString)]], (fixer: File): Pinned<Fix> =>
        getWrappingFixerForChainElement(
          fixer,
          new WrappingFixerParams(node, [innerNode], (code: Lasting<Bytes[]>): Pinned<Buf> =>
            concat(code[0], letters(" satisfies "), bytesNear(typeString)),
          ),
        ),
      ),
  );
  gone.drop();
}

function checkAssignment(node: Expr, cx: Pinned<Cx<NoUnnecessaryTypeConversion>>): void {
  const kind = node.kind();
  if (!(kind.kind === ExprKindTag.Assign && kind.op !== 255 && (kind.op as BinOp) === BinOp.Add)) return;
  const { target, value } = kind;
  // tsgolint only looks at an identifier.
  if (cx.base.file.language.isOxlint && (target.tag() !== ExprTag.Ident || target.isParenthesized())) return;
  if (isEmptyStringLiteral(value) && doesUnderlyingTypeMatchFlag(typeOfOperand(target), TYPE_FLAGS_STRING_LIKE)) {
    report(
      cx,
      new Conversion(
        /* loc */ node.span(),
        /* violation */ "Concatenating a string with ''",
        /* typeString */ "string",
        node,
        /* innerNode */ target,
      ),
    );
  }
}

function checkBinary(node: Expr, cx: Pinned<Cx<NoUnnecessaryTypeConversion>>): void {
  const kind = node.kind();
  if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) return;
  const { left, right } = kind;
  if (isEmptyStringLiteral(right) && doesUnderlyingTypeMatchFlag(typeOfOperand(left), TYPE_FLAGS_STRING_LIKE)) {
    report(
      cx,
      new Conversion(
        /* loc */ Span.new(left.span().end, node.span().end),
        /* violation */ "Concatenating a string with ''",
        /* typeString */ "string",
        node,
        /* innerNode */ left,
      ),
    );
    return;
  }
  if (isEmptyStringLiteral(left) && doesUnderlyingTypeMatchFlag(typeOfOperand(right), TYPE_FLAGS_STRING_LIKE)) {
    report(
      cx,
      new Conversion(
        /* loc */ Span.new(node.span().start, right.span().start),
        /* violation */ "Concatenating '' with a string",
        /* typeString */ "string",
        node,
        /* innerNode */ right,
      ),
    );
  }
}

function checkCall(node: Expr, cx: Pinned<Cx<NoUnnecessaryTypeConversion>>): void {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Call) return;
  const call = kind.value;
  const callee = call.callee().withJsdocCast();
  const calleeKind = callee.kind();
  let object: Expr;
  let property: Span;
  switch (calleeKind.kind) {
    case ExprKindTag.Ident: {
      const name = calleeKind.value;
      checkBuiltInCall(node, call, name, cx);
      return;
    }
    case ExprKindTag.Dot: {
      const { obj, name } = calleeKind;
      if (isText(name.bytes(), "toString")) {
        // tsgolint only looks at a `PropertyAccessExpression`.
        object = obj;
        property = name.span();
        break;
      }
      return;
    }
    case ExprKindTag.Index: {
      const { obj, index } = calleeKind;
      if (!cx.base.file.language.isOxlint && index.isIdent("toString")) {
        object = obj;
        property = index.span();
        break;
      }
      return;
    }
    default:
      return;
  }
  // `(a?.toString)()` calls a `ChainExpression`. tsgolint ignores a call with arguments.
  if (callee.isChainRoot() || (cx.base.file.language.isOxlint && !call.args().isEmpty(Expr))) return;
  const ty = getConstrainedTypeAtLocation(object);
  if (isEnumType(ty) || isEnumMemberType(ty)) return;
  if (doesUnderlyingTypeMatchFlag(ty, TYPE_FLAGS_STRING_LIKE)) {
    report(
      cx,
      new Conversion(
        /* loc */ Span.new(property.start, node.span().end),
        /* violation */ "Calling a string's .toString() method",
        /* typeString */ "string",
        node,
        /* innerNode */ object,
      ),
    );
  }
}

function checkBuiltInCall(node: Expr, call: Call, name: Name, cx: Pinned<Cx<NoUnnecessaryTypeConversion>>): void {
  const bytes = name.bytes();
  let typeFlag: u32;
  let typeString: string;
  let violation: string;
  let builtins: [string, string];
  if (isText(bytes, "BigInt")) {
    typeFlag = TYPE_FLAGS_BIG_INT_LIKE;
    typeString = "bigint";
    violation = "Passing a bigint to BigInt()";
    builtins = ["BigInt", "BigIntConstructor"];
  } else if (isText(bytes, "Boolean")) {
    typeFlag = TYPE_FLAGS_BOOLEAN_LIKE;
    typeString = "boolean";
    violation = "Passing a boolean to Boolean()";
    builtins = ["Boolean", "BooleanConstructor"];
  } else if (isText(bytes, "Number")) {
    typeFlag = TYPE_FLAGS_NUMBER_LIKE;
    typeString = "number";
    violation = "Passing a number to Number()";
    builtins = ["Number", "NumberConstructor"];
  } else if (isText(bytes, "String")) {
    typeFlag = TYPE_FLAGS_STRING_LIKE;
    typeString = "string";
    violation = "Passing a string to String()";
    builtins = ["String", "StringConstructor"];
  } else {
    return;
  }
  const callee = call.callee();
  const argument = call.args().first(Expr);
  if (argument === null) return;
  if (cx.base.file.language.isOxlint) {
    // tsgolint requires a single argument, and checks the callee's type, not what the name is bound to.
    if (
      call.args().getLen(Expr) > 1 ||
      !isBuiltinSymbolLike(callee.ty(), builtins, fnsN2Includes_Str2) ||
      !doesUnderlyingTypeMatchFlag(getConstrainedTypeAtLocation(argument), typeFlag)
    ) {
      return;
    }
  } else if (
    callee.symbol() !== null ||
    !doesUnderlyingTypeMatchFlag(getConstrainedTypeAtLocation(argument), typeFlag) ||
    nodeScope({ kind: NodeKind.Expr, value: node }).resolveName(name) !== null
  ) {
    return;
  }
  report(cx, new Conversion(/* loc */ callee.span(), violation, typeString, node, /* innerNode */ argument));
}

function isIntegerLiteralType(ty: Type): boolean {
  if (!isTypeFlagSet(ty, TYPE_FLAGS_NUMBER_LITERAL)) return false;
  const value = ty.numberValue();
  return value !== null && numberIsFinite(+value) && numberFract(+value) === 0;
}

function checkUnary(outerNode: Expr, cx: Pinned<Cx<NoUnnecessaryTypeConversion>>): void {
  const kind = outerNode.kind();
  if (kind.kind !== ExprKindTag.Unary) return;
  const { op, operand } = kind;
  // `node` is the operator next to the argument: the second of `!!` and `~~`.
  let node: Expr;
  const operandKind = operand.kind();
  let argument: Expr;
  if (op === UnOp.Plus) {
    node = outerNode;
    argument = operand;
  } else if ((op === UnOp.Not || op === UnOp.BitNot) && operandKind.kind === ExprKindTag.Unary && operandKind.op === op) {
    const operandKindArgument = operandKind.operand;
    node = operand;
    argument = operandKindArgument;
  } else {
    return;
  }
  const ty = typeOfOperand(argument);
  const unOp = op as UnOp;
  let isUnnecessary: boolean;
  let typeString: string;
  let violation: string;
  if (unOp === UnOp.Plus) {
    isUnnecessary = doesUnderlyingTypeMatchFlag(ty, TYPE_FLAGS_NUMBER_LIKE);
    typeString = "number";
    violation = "Using the unary + operator on a number";
  } else if (unOp === UnOp.Not) {
    isUnnecessary = doesUnderlyingTypeMatchFlag(ty, TYPE_FLAGS_BOOLEAN_LIKE);
    typeString = "boolean";
    violation = "Using !! on a boolean";
  } else {
    const iterator = pinned(unionConstituents(ty).iter());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!isIntegerLiteralType(next)) {
        found = false;
        break;
      }
    }
    isUnnecessary = found;
    typeString = "number";
    violation = "Using ~~ on an integer";
  }
  if (isUnnecessary) {
    report(
      cx,
      new Conversion(
        /* loc */ Span.new(outerNode.span().start, (node.span().start + 1) >>> 0),
        violation,
        typeString,
        outerNode,
        /* innerNode */ argument,
      ),
    );
  }
}
