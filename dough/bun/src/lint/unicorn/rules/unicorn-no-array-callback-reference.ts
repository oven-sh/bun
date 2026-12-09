"use on demand";
"use among threads";
import { holdsFor } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, getMemberExpr, isImportFromModule, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: Lasting<string[]> = [
  "every",
  "filter",
  "find",
  "findLast",
  "findIndex",
  "findLastIndex",
  "flatMap",
  "forEach",
  "map",
  "some",
  "reduce",
  "reduceRight",
];

const METHODS_BITS: Lasting<u32[]> = bitsOfNames(METHODS);

/** Prevents passing a function reference directly to iterator methods. */
export class NoArrayCallbackReference implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-array-callback-reference", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return NO_ARRAY_CALLBACK_REFERENCE_ON;
  }

  static new(given: Lasting<Json[]>): NoArrayCallbackReference {
    return new NoArrayCallbackReference();
  }

  narrow(file: File): On {
    if (METHODS_BITS.some(x => mentionsBit(file, x))) return NO_ARRAY_CALLBACK_REFERENCE_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayCallbackReference>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const member = getInnerExpression(callExpr.callee());
    if (member.memberName()?.name.isAny(METHODS) !== true) return;
    const args = callExpr.args();
    // Most callbacks are functions.
    const it = args.first(Expr);
    const callbackExpr =
      it !== null
        ? args.getLen(Expr) <= 2 && holdsFor(it.tag(), tag => !(tag === ExprTag.Fn || tag === ExprTag.Spread))
          ? it
          : null
        : null;
    if (callbackExpr === null) return;
    const object = member.object();
    if (object === null) return;
    if (!isIgnoredObject(object) && shouldWrapCallback(callbackExpr)) cx.report(callbackExpr, NO_ARRAY_CALLBACK_REFERENCE).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_ARRAY_CALLBACK_REFERENCE: Message = Message.new("", "Avoid passing a function reference directly to iterator methods");

const NO_ARRAY_CALLBACK_REFERENCE_ON: Pinned<On> = On.new().methodCalls(METHODS);

/** oxlint doesn't recognize a parenthesized expression or a whole optional chain here. */
function shouldWrapCallback(expr: Expr): boolean {
  const pending = pinned(new Vec<Expr>(64));
  pending.push(expr);
  while (pending.length > 0) {
    const e = pending.pop();
    if (e.isParenthesized() || e.isChainRoot()) continue;
    // These can't be callbacks.
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        if (isAllowedBuiltin(name)) break;
        return true;
      }
      case ExprKindTag.Cond: {
        const { yes, no } = kind;
        pending.pushAll(no, yes);
        break;
      }
      case ExprKindTag.Call: {
        const callExpr = kind.value;
        const member = getMemberExpr(callExpr.callee());
        const name = member !== null ? staticPropertyName(member) : null;
        if (!(name !== null && name.is("bind"))) return true;
        break;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          const right = kind.right;
          pending.push(right);
          break;
        }
        if (kind.left.tag() === ExprTag.PrivateIdentifier) break;
        return true;
      case ExprKindTag.Index:
      case ExprKindTag.Dot:
      case ExprKindTag.Yield:
      case ExprKindTag.Assign:
      case ExprKindTag.Unary:
      case ExprKindTag.New:
        return true;
    }
  }
  return false;
}

function isAllowedBuiltin(name: Name): boolean {
  return name.isAny([
    "String",
    "Number",
    "Boolean",
    "Symbol",
    "BigInt",
    "RegExp",
    "Date",
    "Array",
    "Object",
    "Map",
    "Set",
    "WeakMap",
    "WeakSet",
    "Promise",
    "Error",
    "AggregateError",
    "EvalError",
    "RangeError",
    "ReferenceError",
    "SyntaxError",
    "TypeError",
    "URIError",
    "Int8Array",
    "Uint8Array",
    "Uint8ClampedArray",
    "Int16Array",
    "Uint16Array",
    "Int32Array",
    "Uint32Array",
    "Float32Array",
    "Float64Array",
    "BigInt64Array",
    "BigUint64Array",
    "DataView",
    "ArrayBuffer",
    "SharedArrayBuffer",
  ]);
}

function isIgnoredObject(expr: Expr): boolean {
  if (expr.isParenthesized()) return false;
  const kind = expr.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      const name = kind.value;
      // `types`: MobX State Tree and the like
      return (
        name.isAny(["Promise", "lodash", "underscore", "_", "React", "Vue", "Async", "async", "$", "jQuery", "Children", "types"]) ||
        isImportFromModule(expr, "effect")
      );
    }
    case ExprKindTag.Call: {
      const callExpr = kind.value;
      // `$(this)`, `jQuery(..)`
      const ident = callExpr.callee().asIdent();
      return ident !== null && ident.isAny(["$", "jQuery"]);
    }
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      // `types.map`, `oidc.Client.find`: likely methods of namespaces and classes, not of arrays
      return true;
    default:
      return false;
  }
}
