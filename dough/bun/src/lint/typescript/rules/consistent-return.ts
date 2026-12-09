"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import type { Func } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAsFunc, nodeFromAstFile, nodeFromDeclFunc } from "../../ast/node.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  MISSING_RETURN_VALUE,
  UNEXPECTED_RETURN_VALUE,
  consistentReturnCheck,
  hasReturnValue,
  isRelevant,
} from "../../eslint/rules/consistent-return.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { IdSet } from "../../types/id-set.ts";
import type { TsNode } from "../../types/node.ts";
import { isIntrinsicVoidType, isThenableType_TsNode, isTypeReference, isUnionOrIntersectionType } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isTypeFlagSet } from "../../types/utils/type-flag-utils.ts";
import { isSpecificId } from "../../utils/ast-utils.ts";
import { TYPE_FLAGS_UNDEFINED, TYPE_FLAGS_VOID } from "../../../sema/check/services/vocabulary.ts";
import { EMPTY_ID_LIST, ExprTag, FnKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require `return` statements to either always or never specify values. */
export class ConsistentReturn implements Value {
  constructor(readonly treatUndefinedAsUnspecified: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("consistent-return", Kind.Suggestion).getRequiresTypes().withExtendsBaseRule("consistent-return");
  }

  static get ON(): Pinned<On> {
    return On.new().funcs().finish();
  }

  check(node: Node, cx: Pinned<Cx<ConsistentReturn>>): void {
    let returnsVoid: boolean | null = null as boolean | null;
    consistentReturnCheck(node, cx, statement => {
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Return) return null;
      const argument = kind.value;
      if (argument === null) {
        if (returnsVoid === null) {
          returnsVoid = null;
          const func = nodeAsFunc(node);
          returnsVoid = func !== null && isReturnVoidOrThenableVoid(func);
        }
        const isIgnored = returnsVoid!;
        return !isIgnored ? false : null;
      }
      if (this.treatUndefinedAsUnspecified && argument.ty().flags() === TYPE_FLAGS_UNDEFINED) return false;
      return hasReturnValue(argument, this.treatUndefinedAsUnspecified);
    });
  }

  /**
   * tsgolint 7.0's rule. A function that can return `void` may end without a `return`, and so may one where a
   * `return` has already been reported. It makes no exception for constructors, and it points at the whole function.
   */
  checkAsTsgolint(func: Func, cx: Pinned<Cx<ConsistentReturn>>): void {
    let returnsVoid: boolean | null = null;
    let expected: boolean | null = null;
    let hasMismatch: boolean = false;
    const { file, id: at } = func;
    const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
    const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
    for (const id of ids) {
      const statement = Stmt.new(file, id);
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Return) continue;
      const argument = kind.value;
      if (argument === null) {
        if (returnsVoid === null) {
          returnsVoid = null;
          returnsVoid = isReturnVoidOrThenableVoid(func);
        }
        if (returnsVoid) continue;
      }
      const hasValue =
        argument !== null &&
        (!this.treatUndefinedAsUnspecified || (argument.ty().flags() !== TYPE_FLAGS_UNDEFINED && !isSpecificId(argument, "undefined")));
      if (expected === null) expected = hasValue;
      if (expected !== hasValue) {
        hasMismatch = true;
        const message = hasValue ? UNEXPECTED_RETURN_VALUE : MISSING_RETURN_VALUE;
        cx.report(statement, message).data<Pinned<Buf>>("name", tsgolintFunctionName(func)).drop();
      }
    }
    if (expected === true && !hasMismatch && func.hasImplicitReturn()) {
      if (returnsVoid === null) {
        returnsVoid = null;
        returnsVoid = isReturnVoidOrThenableVoid(func);
      }
      if (!returnsVoid) cx.report(func.span(), MISSING_RETURN_VALUE).data<Pinned<Buf>>("name", tsgolintFunctionName(func)).drop();
    }
  }

  static new(options: Lasting<Json[]>): ConsistentReturn {
    "use inline";
    return new ConsistentReturn(objectBoolOr(optionsObject(options, 0), "treatUndefinedAsUnspecified", false));
  }

  narrow(file: File): On {
    if (file.language.isOxlint) return On.new().funcs();
    return On.new().funcs().finish();
  }

  start(file: File): true | null {
    "use inline";
    if (!isRelevant(file)) return null;
    return true;
  }

  onFunc(func: Func, cx: Pinned<Cx<ConsistentReturn>>): void {
    "use inline";
    if (cx.base.file.language.isOxlint) {
      this.checkAsTsgolint(func, cx);
      return;
    }
    this.check(nodeFromDeclFunc(func), cx);
  }

  finish(cx: Pinned<Cx<ConsistentReturn>>): void {
    this.check(nodeFromAstFile(cx.base.file), cx);
  }
}

function isPromiseVoid(node: TsNode, ty: Type): boolean {
  const seen = pinned(IdSet.new<Type>());
  while (seen.insert(ty)) {
    if (!isThenableType_TsNode(node, ty) || !isTypeReference(ty)) return false;
    const awaitedType = ty.getTypeArguments().first();
    if (awaitedType === null) return false;
    if (isTypeFlagSet(awaitedType, TYPE_FLAGS_VOID)) return true;
    ty = awaitedType;
  }
  return false;
}

/** tsgolint's `isThenableTypeWithVoidValue`. */
function isThenableTypeWithVoidValue(node: TsNode, ty: Type, visited: Pinned<IdSet<Type>>): boolean {
  if (!visited.insert(ty)) return false;
  if (isIntrinsicVoidType(ty)) return true;
  if (isUnionOrIntersectionType(ty)) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let part = iterator.next(); part !== null; part = iterator.next()) {
      if (isThenableTypeWithVoidValue(node, part, visited)) {
        found = true;
        break;
      }
    }
    return found;
  }
  if (!isThenableType_TsNode(node, ty)) return false;
  const awaited = ty.getAwaitedType();
  return awaited !== null && isThenableTypeWithVoidValue(node, awaited, visited);
}

/** tsgo's `GetFunctionFlags(node) & FunctionFlagsAsync`, which is never set for an accessor or a constructor. */
function hasFunctionFlagsAsync(func: Func): boolean {
  const kind = func.kind();
  return (kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Arrow || kind === FnKind.Method) && func.isAsync();
}

function isReturnVoidOrThenableVoid(func: Func): boolean {
  const tsNode = func.tsNode();
  const isOxlint = func.file.language.isOxlint;
  const isAsync = isOxlint ? hasFunctionFlagsAsync(func) : func.isAsync();
  const iterator = pinned(func.typeAtLocation().getCallSignatures().iter());
  let found: boolean = false;
  for (let signature = iterator.next(); signature !== null; signature = iterator.next()) {
    const returnType = signature.getReturnType();
    const holds =
      isAsync && isOxlint
        ? isThenableTypeWithVoidValue(tsNode, returnType, pinned(IdSet.new<Type>()))
        : isAsync
          ? isPromiseVoid(tsNode, returnType)
          : isTypeFlagSet(returnType, TYPE_FLAGS_VOID);
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** tsgo's `GetAssignedName`: the name a function expression gets from its position. */
function assignedName(e: Expr, file: File): Bytes | null {
  const parent = e.parent();
  let left: Expr;
  if (e.isParenthesized()) return null;
  switch (parent.kind) {
    case NodeKind.Prop: {
      const prop = parent.value;
      if (prop.value()?.eq2(e) === true && !prop.isJsxAttribute()) {
        const key = prop.key();
        if (key === null) return null;
        return slice(file, key.span(file));
      }
      return null;
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      if (prop.default()?.eq2(e) === true) return prop.value().text();
      return null;
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      if (element.default()?.eq2(e) === true) {
        const pat = element.pat();
        if (pat === null) return null;
        return pat.text();
      }
      return null;
    }
    case NodeKind.VarDecl: {
      const declarator = parent.value;
      const ident = declarator.pat().asIdent();
      return ident !== null ? ident.bytes() : null;
    }
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Binary && kind.right.eq2(e)) {
        left = kind.left;
      } else {
        if (kind.kind !== ExprKindTag.Assign) return null;
        const target = kind.target;
        if (!kind.value.eq2(e)) return null;
        const parent = parent2.parent();
        if (parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Shorthand) return null;
        // For tsgo a shorthand property's default isn't a `BinaryExpression`.
        left = target;
      }
      break;
    }
    default:
      return null;
  }
  const kind = left.kind();
  if (left.isParenthesized()) return null;
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return kind.value.bytes();
    case ExprKindTag.Dot:
      return kind.name.bytes();
    case ExprKindTag.Index: {
      const index = kind.index;
      const indexKind = index.kind();
      let isStringOrNumericLiteralLike: boolean;
      if (indexKind.kind === ExprKindTag.Template) {
        const template = indexKind.value;
        isStringOrNumericLiteralLike = template.getExprs().isEmpty(Expr);
      } else {
        const tag = index.tag();
        if (tag === ExprTag.String || tag === ExprTag.Number) isStringOrNumericLiteralLike = true;
        else isStringOrNumericLiteralLike = false;
      }
      return isStringOrNumericLiteralLike ? index.text() : null;
    }
  }
  return null;
}

/** tsgolint's name for a function. */
function tsgolintFunctionName(func: Func): Buf {
  const file = func.file;
  const funcName = func.getName();
  const owner = func.owner();
  let name: Bytes | null;
  if (funcName !== null) {
    name = funcName.bytes();
  } else if (funcName === null && owner.kind === NodeKind.Member) {
    const member = owner.value;
    const key = member.key();
    name = key !== null ? slice(file, key.span(file)) : null;
  } else if (funcName === null && owner.kind === NodeKind.Prop) {
    const prop = owner.value;
    const key = prop.key();
    name = key !== null ? slice(file, key.span(file)) : null;
  } else if (funcName === null && owner.kind === NodeKind.Expr) {
    name = assignedName(owner.value, file);
  } else {
    name = null;
  }
  const kind = hasFunctionFlagsAsync(func) ? letters("Async function") : letters("Function");
  if (name !== null) return concat(kind, letters(" '"), name, letters("'"));
  return Buf.of(kind);
}
