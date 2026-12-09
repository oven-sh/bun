"use on demand";
"use among threads";
import { type Bytes, isAsciiUpper, isText } from "../../../../rust/bytes.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isGlobalReference, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { TIMER_NAME_TABLE } from "./tables.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce the use of `new` for most builtins. */
export class NewForBuiltins implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "new-for-builtins", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.New]).callsNamed(ENFORCED);
  }

  static new(given: Lasting<Json[]>): NewForBuiltins {
    return new NewForBuiltins();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NewForBuiltins>>): void {
    const tag = e.tag();
    if (tag === ExprTag.New) {
      const callee = e.callee();
      const fnName = callee !== null ? globalBuiltin(callee, isDisallowed) : null;
      if (fnName !== null) {
        cx.report(e, DISALLOW).data("fn_name", fnName).drop();
        return;
      }
      return;
    }
    if (tag === ExprTag.Call) this.withCall(e, cx);
  }

  withCall(e: Expr, cx: Pinned<Cx<NewForBuiltins>>): void {
    const callee = e.callee();
    const fnName = callee !== null ? globalBuiltin(callee, isEnforced) : null;
    if (fnName === null) return;
    if (e.isOptional()) return;
    // `Object(a) === a`
    let holds: boolean = fnName.is("Object") && !e.isParenthesized();
    if (holds) {
      const parent = e.parent();
      done2: {
        if (parent.kind === NodeKind.Expr) {
          const parent2 = parent.value;
          const binaryOp = parent2.binaryOp();
          if (binaryOp !== null && (binaryOp === BinOp.EqEqEq || binaryOp === BinOp.NotEqEq)) {
            holds = true;
            break done2;
          }
        }
        holds = false;
      }
    }
    if (holds) return;
    if (fnName.is("Date")) {
      cx.report(e, ERROR_DATE).drop();
      return;
    }
    cx.report(e, ENFORCE).data("fn_name", fnName).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const ENFORCE: Message = Message.new("", "Use `new {{fn_name}}()` instead of `{{fn_name}}()`");
const DISALLOW: Message = Message.new("", "Use `{{fn_name}}()` instead of `new {{fn_name}}()`");
const ERROR_DATE: Message = Message.new("", "Use `String(new Date())` instead of `Date()`");

const ENFORCED: Lasting<string[]> = [
  "Array",
  "ArrayBuffer",
  "BigInt64Array",
  "BigUint64Array",
  "DataView",
  "Date",
  "Error",
  "FinalizationRegistry",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "Function",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "Map",
  "Object",
  "Promise",
  "Proxy",
  "RegExp",
  "Set",
  "SharedArrayBuffer",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "WeakMap",
  "WeakRef",
  "WeakSet",
];

function isEnforced(name: Bytes): boolean {
  return ENFORCED.some(x => isText(name, x));
}

function isDisallowed(name: Bytes): boolean {
  "use inline";
  if (isText(name, "BigInt") || isText(name, "Boolean") || isText(name, "Number") || isText(name, "Symbol") || isText(name, "String"))
    return true;
  return false;
}

/** The `Map` in `Map` or `globalThis.Map`, if `isBuiltin` accepts it and the file doesn't declare it. */
function globalBuiltin(callee: Expr, isBuiltin: (a: Bytes) => boolean): Name | null {
  const name = callee.asIdent();
  if (name !== null) {
    const name2 = name.bytes();
    return name2.length > 0 && isAsciiUpper(name2[0]) && isBuiltin(name2) && isGlobalReference(callee) ? name : null;
  }
  const calleeObject = callee.object();
  if (calleeObject === null) return null;
  const ident = calleeObject.asIdent();
  if (ident === null) return null;
  if (!ident.isAny(TIMER_NAME_TABLE)) return null;
  const propertyName = staticPropertyName(callee);
  if (propertyName === null) return null;
  const propertyNameName = propertyName.bytes();
  const name2 = propertyNameName.length > 0 && isAsciiUpper(propertyNameName[0]) && isBuiltin(propertyNameName) ? propertyName : null;
  if (name2 === null) return null;
  // An expression with a `?.` can't become a `new` expression.
  return !callee.isChainRoot() && !callee.isOptional() ? name2 : null;
}
