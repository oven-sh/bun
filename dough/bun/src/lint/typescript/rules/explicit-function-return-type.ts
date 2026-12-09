"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { both } from "../../../../rust/lists.ts";
import { Vec, mappedList } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { FnBodyKind, type Func, type Key, KeyKindTag, type Member, TypeParam } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isFunctionWithBody } from "../../utils/ast-utils.ts";
import {
  ReturnTypeOptions,
  ancestorHasReturnType,
  checkFunctionReturnType,
  isValidFunctionExpressionReturnType,
} from "../../utils/ts-scope/explicit-return-type-utils.ts";
import { EMPTY_ID_LIST, ExprTag, FLAGS_ACCESSOR, FnKind, MemberKind, PropKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require explicit return types on functions and class methods. */
export class ExplicitFunctionReturnType implements Value {
  constructor(
    readonly allowConciseArrowFunctionExpressionsStartingWithVoid: boolean,
    readonly allowedNames: Pinned<Vec<Bytes>>,
    readonly allowFunctionsWithoutTypeParameters: boolean,
    readonly allowIifes: boolean,
    readonly options: ReturnTypeOptions,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("explicit-function-return-type", Kind.Problem).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  isAllowedFunction(func: Func): boolean {
    if ((this.allowFunctionsWithoutTypeParameters && func.typeParams().isEmpty(TypeParam)) || (this.allowIifes && isIife(func)))
      return true;
    if (this.allowedNames.length === 0) return false;
    const name = explicitFunctionReturnTypeNameOf(func);
    return name !== null && this.allowedNames.all().some(x => isSame(x, name.bytes()));
  }

  check(func: Func, cx: Pinned<Cx<ExplicitFunctionReturnType, Pinned<AncestorMemo<boolean>>>>): void {
    if (func.returnType() !== null) return;
    // oxlint also checks functions and class methods that have no body.
    const isOxlint = cx.base.file.language.isOxlint;
    let isOnlyDeclared: boolean = isOxlint && !func.hasBody();
    if (isOnlyDeclared) {
      const owner = func.owner();
      if (owner.kind === NodeKind.Member) {
        const member = owner.value;
        const kind = func.kind();
        isOnlyDeclared = (kind === FnKind.Method || kind === FnKind.Getter) && member.parent().kind === NodeKind.Class;
      } else {
        isOnlyDeclared = func.kind() === FnKind.Decl;
      }
    }
    if (!isFunctionWithBody(func) && !isOnlyDeclared) return;
    // oxlint allows a function without a body wherever it allows a function expression.
    const isExpression = func.kind() !== FnKind.Decl || isOnlyDeclared;
    if (this.allowConciseArrowFunctionExpressionsStartingWithVoid && func.isArrow()) {
      const body = func.body();
      if (body.kind === FnBodyKind.Expr) {
        const body2 = body.value;
        const kind = body2.kind();
        if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void) return;
      }
    }
    if (this.isAllowedFunction(func)) return;
    if (isOnlyDeclared && func.owner().kind === NodeKind.Member) {
      const owner = func.owner();
      const start =
        owner.kind === NodeKind.Stmt
          ? owner.value.spanWithoutExport().start
          : owner.kind === NodeKind.Member
            ? owner.value.span().start
            : func.span().start;
      const funcOwner = func.owner();
      const name = func.getName();
      const end = funcOwner.kind === NodeKind.Stmt && name !== null ? name.span().end : func.openParen();
      cx.report(Span.new(start, end !== null && end >= start ? end : start), MISSING_RETURN_TYPE)
        .calledWith(func)
        .drop();
      return;
    }
    let options = this.options;
    const more = !(isOxlint && oxlintHidesConstAssertion(func));
    options = options.withAllowDirectConstAssertionInArrowFunctions(both(options.allowDirectConstAssertionInArrowFunctions, more));
    const untyped = new ReturnTypeOptions(
      options.allowDirectConstAssertionInArrowFunctions,
      options.allowExpressions,
      options.allowHigherOrderFunctions,
      /* allowTypedFunctionExpressions */ false,
    );
    const isDefault = isOxlint && oxlintIsParameterDefault(func);
    if (
      isExpression &&
      this.options.allowTypedFunctionExpressions &&
      (isValidFunctionExpressionReturnType(func, isDefault ? untyped : options) ||
        ancestorHasReturnType(func) ||
        (isOxlint && oxlintAncestorHasReturnType(func, cx.state)))
    )
      return;
    // oxlint allows `() => 1 as const` whatever `allowTypedFunctionExpressions` is.
    const onlyConst = new ReturnTypeOptions(
      untyped.allowDirectConstAssertionInArrowFunctions,
      /* allowExpressions */ false,
      untyped.allowHigherOrderFunctions,
      untyped.allowTypedFunctionExpressions,
    );
    if (isOxlint && isExpression && isValidFunctionExpressionReturnType(func, onlyConst)) return;
    if (isOnlyDeclared) {
      const owner = func.owner();
      const start =
        owner.kind === NodeKind.Stmt
          ? owner.value.spanWithoutExport().start
          : owner.kind === NodeKind.Member
            ? owner.value.span().start
            : func.span().start;
      const funcOwner = func.owner();
      const name = func.getName();
      const end = funcOwner.kind === NodeKind.Stmt && name !== null ? name.span().end : func.openParen();
      cx.report(Span.new(start, end !== null && end >= start ? end : start), MISSING_RETURN_TYPE)
        .calledWith(func)
        .drop();
      return;
    }
    if (isOxlint && options.allowHigherOrderFunctions && oxlintReturnsFunctions(func)) return;
    checkFunctionReturnType(func, options, loc => {
      // For a member, oxlint's span starts at the decorators.
      if (isOxlint) {
        const member = memberOf(func);
        if (member !== null) loc = loc.withStart(member.span().start);
      }
      // For a declaration, it ends after the name, without `<T>`.
      if (isOxlint && func.kind() === FnKind.Decl) {
        const name = func.getName();
        if (name !== null) {
          const next = name.span().end;
          loc = loc.withEnd(next);
        }
      }
      // Instead of the `=>`, it covers the two bytes that start one byte after the parameters.
      if (isOxlint && func.arrowSpan()?.equals(loc) === true) {
        const params = func.paramsSpan();
        if (params !== null) loc = Span.new((params.end + 1) >>> 0, (params.end + 3) >>> 0);
      }
      cx.report(loc, MISSING_RETURN_TYPE).calledWith(func).drop();
    });
  }

  static new(options: Lasting<Json[]>): ExplicitFunctionReturnType {
    const object = optionsObject(options, 0);
    const allowConciseArrowFunctionExpressionsStartingWithVoid = objectBoolOr(
      object,
      "allowConciseArrowFunctionExpressionsStartingWithVoid",
      false,
    );
    const allowedNames = mappedList<string, Bytes>(objectStrings(object, "allowedNames").all(), item => bytesNear(item));
    return new ExplicitFunctionReturnType(
      allowConciseArrowFunctionExpressionsStartingWithVoid,
      allowedNames,
      /* allowFunctionsWithoutTypeParameters */ objectBoolOr(object, "allowFunctionsWithoutTypeParameters", false),
      /* allowIifes */ objectBoolOr(object, "allowIIFEs", false),
      new ReturnTypeOptions(
        /* allowDirectConstAssertionInArrowFunctions */ objectBoolOr(object, "allowDirectConstAssertionInArrowFunctions", true),
        /* allowExpressions */ objectBoolOr(object, "allowExpressions", false),
        /* allowHigherOrderFunctions */ objectBoolOr(object, "allowHigherOrderFunctions", true),
        /* allowTypedFunctionExpressions */ objectBoolOr(object, "allowTypedFunctionExpressions", true),
      ),
    );
  }

  start(given: File): Pinned<AncestorMemo<boolean>> | null {
    return AncestorMemo.default();
  }

  onFunc(func: Func, cx: Pinned<Cx<ExplicitFunctionReturnType, Pinned<AncestorMemo<boolean>>>>): void {
    this.check(func, cx);
  }
}

const MISSING_RETURN_TYPE: Message = Message.new("missingReturnType", "Missing return type on function.");

/**
 * The name `allowedNames` is matched against: the function's own, or that of the variable, method or property it's the
 * value of.
 */
function explicitFunctionReturnTypeNameOf(func: Func): Name | null {
  const name = func.getName();
  if (name !== null) return name.name;
  const owner = func.owner();
  let key: Key;
  if (owner.kind === NodeKind.Member) {
    const member = owner.value;
    const memberKey = member.key();
    if (memberKey !== null) {
      key = memberKey;
    } else {
      const constructorKeyword = member.constructorKeyword();
      return constructorKeyword !== null && !constructorKeyword.isString() ? constructorKeyword.name : null;
    }
  } else if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    switch (parent.kind) {
      case NodeKind.VarDecl:
        return parent.value.pat().asIdent();
      case NodeKind.Member: {
        const member = parent.value;
        if (member.init()?.eq2(e) === true && (member.flags() & FLAGS_ACCESSOR) === 0) {
          // Not an `AccessorProperty`.
          const memberKey = member.key();
          if (memberKey === null) return null;
          key = memberKey;
          break;
        }
        return null;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        if (!prop.isJsxAttribute()) {
          const propKey = prop.key();
          if (propKey === null) return null;
          key = propKey;
          break;
        }
        return null;
      }
      default:
        return null;
    }
  } else {
    return null;
  }
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Ident) return kind.value;
  return null;
}

/** typescript-eslint's `isIIFE`, which is also true for a call's argument. */
function isIife(func: Func): boolean {
  const owner = func.owner();
  if (owner.kind === NodeKind.Expr) {
    const parent = owner.value.parent();
    if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call) return true;
  }
  return false;
}

/**
 * oxlint's `ancestorHasReturnType`, which doesn't check that the function is returned. It's enough that it's
 * somewhere inside a function with a return type, or inside the value of a variable or property with a type
 * annotation, with no expression statement in between.
 */
function oxlintAncestorHasReturnType(func: Func, known: Pinned<AncestorMemo<boolean>>): boolean {
  // A `catch` parameter isn't a declarator, and an `accessor` isn't a property.
  const answer = known.find({ kind: NodeKind.Func, value: func }, (given: Node, ancestor: Node): boolean | null => {
    switch (ancestor.kind) {
      case NodeKind.Func: {
        const outer = ancestor.value;
        if (outer.returnType() !== null) return true;
        break;
      }
      case NodeKind.VarDecl: {
        const declaration = ancestor.value;
        const parent = declaration.parent();
        if (!(parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Try)) return declaration.ty() !== null;
        break;
      }
      case NodeKind.Member: {
        const member = ancestor.value;
        if (member.kind() === MemberKind.Property && (member.flags() & FLAGS_ACCESSOR) === 0) return member.ty() !== null;
        break;
      }
      case NodeKind.Stmt: {
        const statement = ancestor.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Expr) {
          if (kind.value.asFn()?.isArrow() !== true) return false;
        }
        return null;
      }
    }
    return null;
  });
  return answer === true;
}

/** `(a: () => void = () => {}) => {}`: oxlint doesn't apply the parameter's type to its default value. */
function oxlintIsParameterDefault(func: Func): boolean {
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  let e = owner.value;
  // `(a: A = { b: { c: () => {} } }) => {}`
  for (;;) {
    const parent = e.parent();
    if (parent.kind === NodeKind.Param) {
      const param = parent.value;
      return param.default()?.eq2(e) === true;
    }
    if (parent.kind === NodeKind.Prop && parent.value.kind() !== PropKind.Spread) {
      const prop = parent.value;
      const propParent = prop.parent();
      if (propParent.kind === NodeKind.Expr && propParent.value.tag() === ExprTag.Object) e = propParent.value;
      else return false;
    } else {
      return false;
    }
  }
}

/** `() => ({ a: 1 } as const)`: oxlint doesn't look inside parentheses. */
function oxlintHidesConstAssertion(func: Func): boolean {
  const funcBody = func.body();
  if (funcBody.kind !== FnBodyKind.Expr) return false;
  let body = funcBody.value;
  while (!body.isParenthesized()) {
    const kind = body.kind();
    if (kind.kind === ExprKindTag.Satisfies) body = kind.expr;
    else return false;
  }
  return true;
}

/** Returns the method that `func` is, or the class property it's the value of. An `accessor` doesn't count. */
function memberOf(func: Func): Member | null {
  const owner = func.owner();
  if (owner.kind === NodeKind.Member) return owner.value;
  if (owner.kind === NodeKind.Expr) {
    const e = owner.value;
    const parent = e.parent();
    if (parent.kind === NodeKind.Member) {
      const member = parent.value;
      if (member.init()?.eq2(e) === true && (member.flags() & FLAGS_ACCESSOR) === 0) return member;
    }
    return null;
  }
  return null;
}

/**
 * oxlint's `doesImmediatelyReturnFunctionExpression` for this rule. It looks through `as`, `satisfies` and `!`
 * around the returned value.
 */
function oxlintReturnsFunctions(func: Func): boolean {
  const body = func.body();
  if (body.kind === FnBodyKind.Expr) {
    const body2 = body.value;
    return body2.skipTypeWrappers().asFn() !== null;
  }
  const { file, id: at } = func;
  const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
  const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
  let returns: Lasting<Stmt[]> = mappedList<u32, Stmt>(ids, item => Stmt.new(file, item)).all();
  if (returns.length === 0) return false;
  let found: boolean = true;
  for (;;) {
    const left = returns;
    if (left.length === 0) break;
    returns = subarray(left, 1);
    const statement = left[0];
    const kind = statement.kind();
    if (!(kind.kind === StmtKindTag.Return && kind.value !== null && kind.value.skipTypeWrappers().asFn() !== null)) {
      found = false;
      break;
    }
  }
  return found;
}
