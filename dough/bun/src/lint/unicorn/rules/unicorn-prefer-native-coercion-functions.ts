"use on demand";
"use among threads";
import { Vec } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { FnBodyKind, type Func, Param } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { asMemberExpression, getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { getFirstParameterName } from "../unicorn.ts";
import { Chain } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const NATIVE_COERCION_FUNCTION_NAMES: [string, string, string, string, string] = ["BigInt", "Boolean", "Number", "String", "Symbol"];

const START_TABLE_8: Lasting<string[]> = [
  NATIVE_COERCION_FUNCTION_NAMES[0],
  NATIVE_COERCION_FUNCTION_NAMES[1],
  NATIVE_COERCION_FUNCTION_NAMES[2],
  NATIVE_COERCION_FUNCTION_NAMES[3],
  NATIVE_COERCION_FUNCTION_NAMES[4],
];

/** Prefers built-in functions over custom ones with the same functionality. */
export class PreferNativeCoercionFunctions implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-native-coercion-functions", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(given: Lasting<Json[]>): PreferNativeCoercionFunctions {
    return new PreferNativeCoercionFunctions();
  }

  start(file: File): true | null {
    let found: boolean = false;
    outer: {
      for (const item of [
        NATIVE_COERCION_FUNCTION_NAMES[0],
        NATIVE_COERCION_FUNCTION_NAMES[1],
        NATIVE_COERCION_FUNCTION_NAMES[2],
        NATIVE_COERCION_FUNCTION_NAMES[3],
        NATIVE_COERCION_FUNCTION_NAMES[4],
      ] as const) {
        if (findName(file, item) !== null) {
          found = true;
          break outer;
        }
      }
      for (const item of ARRAY_METHODS_WITH_BOOLEAN_CALLBACK) {
        if (findName(file, item) !== null) {
          found = true;
          break outer;
        }
      }
    }
    return found ? true : null;
  }

  onFunc(func: Func, cx: Pinned<Cx<PreferNativeCoercionFunctions>>): void {
    let hasBody = !func.hasBody();
    if (!hasBody) {
      const params = func.params().first(Param);
      hasBody = params === null || params.isRest();
    }
    if (hasBody || func.isAsync() || func.isGenerator()) return;
    const it = func.returnType();
    if (it !== null && it.tag() === TypeTag.Predicate && !it.isParenthesized()) return;
    const owner = func.owner();
    if (!func.isArrow()) {
      const bodyStatements = func.bodyStatements();
      const stmt = bodyStatements !== null ? bodyStatements.last(Stmt) : null;
      if (stmt === null || stmt.tag() !== StmtTag.Return) return;
      const isInObjectProperty =
        owner.kind === NodeKind.Expr && !owner.value.isParenthesized() && owner.value.parent().kind === NodeKind.Prop;
      // Skip a function that's directly in an object property, as a method or a value.
      if (!isInObjectProperty) {
        const calledFn = checkFunction(func);
        if (calledFn !== null) cx.report(func.estreeSpan(), FUNCTION).data("called_fn", calledFn).drop();
      }
      return;
    }
    const body = func.body();
    let calledFn: Name | null;
    let returnedIdent: Name | null;
    if (body.kind === FnBodyKind.Expr) {
      const body2 = body.value;
      const firstArgName = getFirstParameterName(func);
      calledFn = firstArgName !== null ? isMatchingNativeCoercionFunctionCall(body2, firstArgName) : null;
      returnedIdent = getInnerExpression(body2).asIdent();
    } else {
      const name = checkFunction(func);
      func.bodyStatements();
      const bodyStatements = func.bodyStatements();
      const lists: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
      let found: Stmt | null = null;
      outer: for (const part of lists) {
        for (const stmt of part.each(Stmt)) {
          if (stmt.directive() !== null) continue;
          found = stmt;
          break outer;
        }
      }
      calledFn = name;
      returnedIdent = found !== null ? getReturnedIdent(found) : null;
    }
    if (calledFn !== null) cx.report(func.estreeSpan(), FUNCTION).data("called_fn", calledFn).drop();
    if (returnedIdent !== null) {
      const firstParameterName = getFirstParameterName(func);
      if (
        (returnedIdent === null || firstParameterName === null
          ? returnedIdent === null && firstParameterName === null
          : returnedIdent.eq2(firstParameterName)) &&
        owner.kind === NodeKind.Expr &&
        isArrayCallback(owner.value)
      ) {
        cx.report(func.estreeSpan(), ARRAY_CALLBACK).drop();
      }
    }
  }
}

const FUNCTION: Message = Message.new("", "The function is equivalent to `{{called_fn}}`. Call `{{called_fn}}` directly.");

const ARRAY_CALLBACK: Message = Message.new(
  "",
  "The arrow function in the callback of the array is equivalent to `Boolean`. Replace the callback with `Boolean`.",
);

const ARRAY_METHODS_WITH_BOOLEAN_CALLBACK: Lasting<string[]> = [
  "every",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "some",
];

/** The `String` in `String(firstArgName)`. */
function isMatchingNativeCoercionFunctionCall(e: Expr, firstArgName: Name): Name | null {
  const call = e.asCall();
  if (!(call !== null && call.chain() === Chain.No && !e.isParenthesized())) return null;
  const callee = call.callee();
  const argument = call.args().first(Expr);
  if (argument === null) return null;
  const fnName = callee.asIdent();
  if (!(fnName !== null && fnName.isAny(START_TABLE_8))) return null;
  const isMatching = argument.asIdent()?.eq2(firstArgName) === true && !argument.isParenthesized() && !callee.isParenthesized();
  return isMatching ? fnName : null;
}

/** The same for a body that is `{ return String(first_parameter) }`. */
function checkFunction(func: Func): Name | null {
  const firstParameterName = getFirstParameterName(func);
  if (firstParameterName === null) return null;
  const bodyStatements = func.bodyStatements();
  const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
  const vec: Pinned<Vec<Stmt>> = new Vec<Stmt>();
  for (const part of all) {
    for (const stmt of part.each(Stmt)) {
      if (stmt.directive() !== null) continue;
      vec.push(stmt);
    }
  }
  let statements: Lasting<Stmt[]> = vec.all();
  const left = statements;
  if (left.length > 0) statements = subarray(left, 1);
  if (left.length === 0) return null;
  const kind = left[0].kind();
  const left2 = statements;
  if (left2.length > 0) statements = subarray(left2, 1);
  if (kind.kind === StmtKindTag.Return && kind.value !== null && left2.length === 0) {
    const argument = kind.value;
    return isMatchingNativeCoercionFunctionCall(argument, firstParameterName);
  }
  return null;
}

/** The `a` in `return a`, inside any number of blocks that contain nothing else. */
function getReturnedIdent(stmt: Stmt): Name | null {
  for (;;) {
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.Block && kind.value.getLen(Stmt) === 1) {
      const body = kind.value;
      const bodyStmt = body.first(Stmt);
      if (bodyStmt === null) return null;
      stmt = bodyStmt;
    } else {
      if (kind.kind === StmtKindTag.Return) {
        const argument = kind.value;
        if (argument === null) return null;
        return getInnerExpression(argument).asIdent();
      }
      return null;
    }
  }
}

/** `array.some(arrow)` */
function isArrayCallback(arrow: Expr): boolean {
  const arrowParent = arrow.parent();
  if (arrowParent.kind !== NodeKind.Expr) return false;
  const parent = arrowParent.value;
  if (!!arrow.isParenthesized()) return false;
  const call = parent.asCall();
  if (call !== null) {
    const args = call.args().first(Expr);
    if (!(args !== null && args.eq2(arrow) && !call.isOptional())) return false;
    const memberExpression = asMemberExpression(call.callee());
    const member = memberExpression !== null && !memberExpression.isOptional() ? memberExpression : null;
    const name = member !== null ? staticPropertyName(member) : null;
    return name !== null && name.isAny(ARRAY_METHODS_WITH_BOOLEAN_CALLBACK);
  }
  return false;
}
