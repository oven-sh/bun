"use on demand";
"use among threads";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { FnBodyKind, type Func, type Member, Modifier, type Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Span } from "../../span.ts";
import { isPropertyDefinition } from "../ast-utils.ts";
import { isExpressionStatement } from "./estree.ts";
import { getFunctionHeadLoc } from "../ts-utils/head-loc.ts";
import { EMPTY_ID_LIST, ExprTag, FLAGS_ABSTRACT, MemberKind, PropKind } from "../../../sema/hir.ts";

/**
 * typescript-eslint's `Options` of `explicitReturnTypeUtils`: the options shared by
 * `explicit-function-return-type` and `explicit-module-boundary-types`. An option that a rule
 * doesn't have is `false`.
 */
export class ReturnTypeOptions implements Value {
  constructor(
    readonly allowDirectConstAssertionInArrowFunctions: boolean,
    readonly allowExpressions: boolean,
    readonly allowHigherOrderFunctions: boolean,
    readonly allowTypedFunctionExpressions: boolean,
  ) {}

  withAllowDirectConstAssertionInArrowFunctions(value: boolean): ReturnTypeOptions {
    "use inline";
    return new ReturnTypeOptions(
      /* allowDirectConstAssertionInArrowFunctions */ value,
      this.allowExpressions,
      this.allowHigherOrderFunctions,
      this.allowTypedFunctionExpressions,
    );
  }

  withAllowHigherOrderFunctions(value: boolean): ReturnTypeOptions {
    "use inline";
    return new ReturnTypeOptions(
      this.allowDirectConstAssertionInArrowFunctions,
      this.allowExpressions,
      /* allowHigherOrderFunctions */ value,
      this.allowTypedFunctionExpressions,
    );
  }
}

/** An expression's ESTree parent, as far as this module distinguishes them. */
const enum ParentKind {
  /** `TSAsExpression`, `TSTypeAssertion` */
  TypeAssertion,
  VariableDeclarator,
  /** A parameter's default. */
  AssignmentPattern,
  PropertyDefinition,
  MethodDefinition,
  CallExpression,
  NewExpression,
  /** `JSXExpressionContainer`, `JSXSpreadAttribute` */
  Jsx,
  /** In an object literal. */
  Property,
  ExportDefaultDeclaration,
  ReturnStatement,
  /** The expression is the body of this arrow function. */
  ArrowFunctionExpression,
  Other,
}
type Parent =
  | { readonly kind: ParentKind.TypeAssertion }
  | { readonly kind: ParentKind.VariableDeclarator; readonly isTyped: boolean }
  | { readonly kind: ParentKind.AssignmentPattern; readonly isTyped: boolean }
  | { readonly kind: ParentKind.PropertyDefinition; readonly isTyped: boolean }
  | { readonly kind: ParentKind.MethodDefinition; readonly value: Member }
  | { readonly kind: ParentKind.CallExpression; readonly isCallee: boolean }
  | { readonly kind: ParentKind.NewExpression }
  | { readonly kind: ParentKind.Jsx }
  | { readonly kind: ParentKind.Property; readonly value: Prop }
  | { readonly kind: ParentKind.ExportDefaultDeclaration }
  | { readonly kind: ParentKind.ReturnStatement; readonly value: Stmt }
  | { readonly kind: ParentKind.ArrowFunctionExpression; readonly value: Func }
  | { readonly kind: ParentKind.Other };

function parentOfExpr(e: Expr): Parent {
  if (e.jsxContainerSpan() !== null) return { kind: ParentKind.Jsx };
  const parent = e.parent();
  matched: {
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        switch (kind.kind) {
          case ExprKindTag.As:
          case ExprKindTag.AsConst:
            return { kind: ParentKind.TypeAssertion };
          case ExprKindTag.Call: {
            const call = kind.value;
            return { kind: ParentKind.CallExpression, isCallee: call.callee().eq2(e) };
          }
          case ExprKindTag.New:
            return { kind: ParentKind.NewExpression };
          default:
            return { kind: ParentKind.Other };
        }
        break matched;
      }
      case NodeKind.VarDecl: {
        const declaration = parent.value;
        return { kind: ParentKind.VariableDeclarator, isTyped: declaration.ty() !== null };
      }
      case NodeKind.Param: {
        const param = parent.value;
        if (param.default()?.eq2(e) === true) return { kind: ParentKind.AssignmentPattern, isTyped: param.ty() !== null };
        break;
      }
      case NodeKind.Member: {
        const member = parent.value;
        const found = member.modifiers().some(Modifier, modifier => {
          const decorator = modifier.decorator();
          if (decorator === null) return false;
          return decorator.eq2(e);
        });
        if (found) return { kind: ParentKind.Other };
        const parentMember = parent.value;
        if (isPropertyDefinition(parentMember)) return { kind: ParentKind.PropertyDefinition, isTyped: parentMember.ty() !== null };
        const member2 = parent.value;
        return parentOfMethod(member2);
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        const propParent = prop.parent();
        const kind = prop.kind();
        if (propParent.kind === NodeKind.Expr && kind === PropKind.Spread) {
          const owner = propParent.value;
          if (owner.tag() === ExprTag.Jsx) return { kind: ParentKind.Jsx };
        }
        if (propParent.kind === NodeKind.Expr) {
          const owner = propParent.value;
          if (kind !== PropKind.Spread && owner.tag() === ExprTag.Object) return { kind: ParentKind.Property, value: prop };
        }
        return { kind: ParentKind.Other };
      }
      case NodeKind.Stmt: {
        const parent2 = parent.value;
        const tag = parent2.tag();
        if (tag === StmtTag.Return) return { kind: ParentKind.ReturnStatement, value: parent2 };
        if (tag === StmtTag.ExportDefault) return { kind: ParentKind.ExportDefaultDeclaration };
        return { kind: ParentKind.Other };
      }
      case NodeKind.Func: {
        const func = parent.value;
        if (func.isArrow()) return { kind: ParentKind.ArrowFunctionExpression, value: func };
        break;
      }
    }
    return { kind: ParentKind.Other };
  }
}

function parentOfMethod(member: Member): Parent {
  const kind = member.kind();
  const isMethod =
    kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor;
  if (isMethod && (member.flags() & FLAGS_ABSTRACT) === 0 && member.parent().kind === NodeKind.Class) {
    return { kind: ParentKind.MethodDefinition, value: member };
  }
  return { kind: ParentKind.Other };
}

function parentOf(func: Func): Parent {
  const owner = func.owner();
  if (owner.kind === NodeKind.Expr) return parentOfExpr(owner.value);
  if (owner.kind === NodeKind.Member) {
    const member = owner.value;
    return parentOfMethod(member);
  }
  return { kind: ParentKind.Other };
}

/**
 * `isFunction`: the parent is a function's parent. A function that's the callee isn't an
 * argument.
 */
function isTypedParent(parent: Parent, isFunction: boolean): boolean {
  switch (parent.kind) {
    case ParentKind.TypeAssertion:
    case ParentKind.Jsx:
      return true;
    case ParentKind.VariableDeclarator:
      return parent.isTyped;
    case ParentKind.AssignmentPattern:
      return parent.isTyped;
    case ParentKind.PropertyDefinition:
      return parent.isTyped;
    case ParentKind.CallExpression: {
      const isCallee = parent.isCallee;
      return !(isFunction && isCallee);
    }
    default:
      return false;
  }
}

/** `const x: Foo = { bar: { prop: () => {} } }` */
function isPropertyOfObjectWithType(parent: Parent): boolean {
  for (;;) {
    if (parent.kind !== ParentKind.Property) break;
    const prop = parent.value;
    const propParent = prop.parent();
    if (propParent.kind !== NodeKind.Expr) break;
    const object = propParent.value;
    parent = parentOfExpr(object);
    if (isTypedParent(parent, false)) return true;
  }
  return false;
}

/**
 * typescript-eslint's `doesImmediatelyReturnFunctionExpression`: `() => () => ..`, or the function
 * has at least one `return` and every `return` returns a function.
 */
export function doesImmediatelyReturnFunctionExpression(func: Func): boolean {
  if (func.isArrow()) {
    const body = func.body();
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      if (body2.asFn() !== null) return true;
    }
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
    const value = statement.asReturn();
    if (!(value !== undefined && value !== null && value.asFn() !== null)) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * typescript-eslint's `isTypedFunctionExpression`: with `allowTypedFunctionExpressions`, the
 * function expression gets a type from its context.
 */
export function isTypedFunctionExpression(func: Func, options: ReturnTypeOptions): boolean {
  "use inline";
  if (!options.allowTypedFunctionExpressions) return false;
  const parent = parentOf(func);
  return isTypedParent(parent, true) || isPropertyOfObjectWithType(parent) || parent.kind === ParentKind.NewExpression;
}

/**
 * typescript-eslint's `isValidFunctionExpressionReturnType`: the function expression is typed, or
 * the options allow it to omit the return type.
 */
export function isValidFunctionExpressionReturnType(func: Func, options: ReturnTypeOptions): boolean {
  if (isTypedFunctionExpression(func, options)) return true;
  if (options.allowExpressions) {
    const parent = parentOf(func);
    if (!(
      parent.kind === ParentKind.VariableDeclarator ||
      parent.kind === ParentKind.MethodDefinition ||
      parent.kind === ParentKind.ExportDefaultDeclaration ||
      parent.kind === ParentKind.PropertyDefinition
    ))
      return true;
  }
  if (!options.allowDirectConstAssertionInArrowFunctions || !func.isArrow()) return false;
  const funcBody = func.body();
  if (funcBody.kind !== FnBodyKind.Expr) return false;
  let body = funcBody.value;
  for (let item = body.asSatisfies(); item !== null; item = body.asSatisfies()) {
    const expr = item[0];
    body = expr;
  }
  if (body.tag() === ExprTag.AsConst) return true;
  return false;
}

function isValidFunctionReturnType(func: Func, options: ReturnTypeOptions): boolean {
  if (options.allowHigherOrderFunctions && doesImmediatelyReturnFunctionExpression(func)) return true;
  if (func.returnType() !== null) return true;
  const parent = parentOf(func);
  if (parent.kind === ParentKind.MethodDefinition) {
    const member = parent.value;
    // `static constructor() {}` is a method.
    const kind = member.kind();
    if (kind === MemberKind.Constructor) return !member.isStatic();
    return (kind as MemberKind) === MemberKind.Setter;
  }
  if (parent.kind === ParentKind.Property) {
    const prop = parent.value;
    return prop.kind() === PropKind.Setter;
  }
  return false;
}

/**
 * typescript-eslint's `checkFunctionReturnType`. Calls `report` with the function's
 * `getFunctionHeadLoc` if it needs a return type and has none.
 */
export function checkFunctionReturnType(func: Func, options: ReturnTypeOptions, report: (a: Span) => void): void {
  "use inline";
  if (!isValidFunctionReturnType(func, options)) report(getFunctionHeadLoc(func));
}

/**
 * typescript-eslint's `checkFunctionExpressionReturnType`:
 * `isValidFunctionExpressionReturnType`, then `checkFunctionReturnType`.
 */
export function checkFunctionExpressionReturnType(func: Func, options: ReturnTypeOptions, report: (a: Span) => void): void {
  "use inline";
  if (!isValidFunctionExpressionReturnType(func, options)) checkFunctionReturnType(func, options, report);
}

/**
 * typescript-eslint's `ancestorHasReturnType`: the function is returned from a function that has a
 * return type, or from one that initializes a typed variable or class property.
 */
export function ancestorHasReturnType(func: Func): boolean {
  const parent = parentOf(func);
  let first: Node;
  switch (parent.kind) {
    case ParentKind.Property: {
      const prop = parent.value;
      // Upstream continues from the property's value, which is the function itself.
      const expr = prop.value();
      const value = expr !== null ? expr.asFn() : null;
      if (value !== null && value.isArrow() && value.body().kind === FnBodyKind.Expr) first = { kind: NodeKind.Func, value };
      else return false;
      break;
    }
    case ParentKind.ReturnStatement: {
      const statement = parent.value;
      first = { kind: NodeKind.Stmt, value: statement };
      break;
    }
    case ParentKind.ArrowFunctionExpression: {
      const arrow = parent.value;
      if (arrow.isArrow() && arrow.body().kind === FnBodyKind.Expr) {
        first = { kind: NodeKind.Func, value: arrow };
        break;
      }
      return false;
    }
    default:
      return false;
  }
  const iterator = pinned(nodeAncestors(first));
  const vec = pinned(new Vec<Node>());
  for (const item of [first] as const) vec.push(item);
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) vec.push(ancestor);
  for (const ancestor of vec.all()) {
    switch (ancestor.kind) {
      case NodeKind.Func:
        if (ancestor.value.returnType() !== null) return true;
        break;
      case NodeKind.VarDecl: {
        const declaration = ancestor.value;
        return declaration.ty() !== null;
      }
      case NodeKind.Member: {
        const member = ancestor.value;
        if (isPropertyDefinition(member)) return member.ty() !== null;
        break;
      }
      case NodeKind.Stmt: {
        const statement = ancestor.value;
        if (isExpressionStatement(statement)) return false;
        break;
      }
    }
  }
  return false;
}
