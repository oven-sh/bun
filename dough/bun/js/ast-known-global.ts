import { fixedOf } from "dough";
import { resize } from "../rust/rows.ts";
import { innerIndex } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { saturatedUSIZE } from "./base/text.ts";
import { Sym, SymbolKind } from "./ast-symbol.ts";
import type { Loc } from "./ast.ts";
import { CallKind, CallUnwrap, EArray, ECall, ENew, EObject } from "./ast-e.ts";
import { Expr, ExprTag, PrimitiveType } from "./ast-expr.ts";
import { NoOptionalChain } from "./ast-nodes.ts";
import { NO_EXPRS, lookUpKnownGlobals } from "./tables.ts";

export const enum KnownGlobal {
  WeakSet,
  WeakMap,
  Date,
  Set,
  Map,
  Headers,
  Response,
  TextEncoder,
  TextDecoder,
  Error,
  TypeError,
  SyntaxError,
  RangeError,
  ReferenceError,
  EvalError,
  URIError,
  AggregateError,
  Array,
  Object,
  Function,
  RegExp,
}

export function lookup(name: Uint8Array): KnownGlobal | null {
  "use inline";
  return lookUpKnownGlobals(name);
}

function knownGlobalCallFromNew(e: ENew, loc: Loc): Expr | null {
  "use inline";
  if (e.isInTailPosition) return null;
  const { target, args: old } = e;
  e.args = NO_EXPRS;
  const call = new ECall(target, old, NoOptionalChain.None, CallKind.AsPrinted, e.closeParensLoc, e.canBeUnwrappedIfUnused, false);
  return new Expr(loc, { kind: ExprTag.ECall, value: call });
}

export function knownGlobalMinifyGlobalConstructor(e: ENew, symbols: Sym[], loc: Loc, minifyWhitespace: boolean): Expr | null {
  "use noinline";
  let id: SymbolRef;
  const data = e.target.data;
  if (data.kind === ExprTag.EIdentifier) {
    const ident = data.value;
    id = ident;
  } else {
    return null;
  }
  const symbol = symbols[innerIndex(id)];
  if (symbol.kind !== SymbolKind.Unbound) return null;
  const originalName = symbol.originalName;
  const constructor = lookup(originalName);
  if (constructor === null) return null;
  switch (constructor) {
    case KnownGlobal.Error:
    case KnownGlobal.TypeError:
    case KnownGlobal.SyntaxError:
    case KnownGlobal.RangeError:
    case KnownGlobal.ReferenceError:
    case KnownGlobal.EvalError:
    case KnownGlobal.URIError:
    case KnownGlobal.AggregateError:
      return knownGlobalCallFromNew(e, loc);
    case KnownGlobal.Object: {
      const n = e.args.length;
      if (n === 0) {
        // new Object() -> {}
        return new Expr(loc, { kind: ExprTag.EObject, value: EObject.initial() });
      }
      if (n === 1) {
        const arg = e.args[0];
        const data2 = arg.data;
        if (data2.kind === ExprTag.EObject || data2.kind === ExprTag.EArray) return arg;
        if (data2.kind === ExprTag.ENull || data2.kind === ExprTag.EUndefined)
          return new Expr(loc, { kind: ExprTag.EObject, value: EObject.initial() });
      }
      return knownGlobalCallFromNew(e, loc);
    }
    case KnownGlobal.Array: {
      const n = e.args.length;
      if (n === 0) return new Expr(loc, { kind: ExprTag.EArray, value: EArray.initial() });
      if (n === 1) {
        const arg = e.args[0];
        const data2 = arg.data;
        if (data2.kind === ExprTag.EObject || data2.kind === ExprTag.EArray) {
          const old = e.args;
          e.args = NO_EXPRS;
          return new Expr(loc, { kind: ExprTag.EArray, value: new EArray(old, -1, false, false, false, -1) });
        }
        const primitive: PrimitiveType = arg.knownPrimitive();
        if (
          primitive === PrimitiveType.Null ||
          primitive === PrimitiveType.Undefined ||
          primitive === PrimitiveType.Boolean ||
          primitive === PrimitiveType.String ||
          primitive === PrimitiveType.Bigint
        ) {
          const old = e.args;
          e.args = NO_EXPRS;
          return new Expr(loc, { kind: ExprTag.EArray, value: new EArray(old, -1, false, false, false, -1) });
        }
        if (primitive === PrimitiveType.Number) {
          let val: number;
          const data3 = arg.data;
          if (data3.kind === ExprTag.ENumber) {
            const num = data3.value;
            val = num;
          } else {
            return knownGlobalCallFromNew(e, loc);
          }
          if (
            minifyWhitespace &&
            (val === 0 ||
              val === 1 ||
              val === 2 ||
              val === 3 ||
              val === 4 ||
              val === 5 ||
              val === 6 ||
              val === 7 ||
              val === 8 ||
              val === 9 ||
              val === 10)
          ) {
            const argLoc = arg.loc;
            const old = e.args;
            e.args = NO_EXPRS;
            let list: Expr[] = old.slice();
            list.length = 0;
            resize(list, saturatedUSIZE(val), () => new Expr(argLoc, { kind: ExprTag.EMissing }));
            return new Expr(loc, { kind: ExprTag.EArray, value: new EArray(fixedOf(list), -1, false, false, false, -1) });
          }
          return knownGlobalCallFromNew(e, loc);
        }
        return knownGlobalCallFromNew(e, loc);
      }
      if (
        e.args.some(arg => {
          const data2 = arg.data;
          if (data2.kind === ExprTag.ESpread) return true;
          return false;
        })
      )
        return knownGlobalCallFromNew(e, loc);
      const old = e.args;
      e.args = NO_EXPRS;
      return new Expr(loc, { kind: ExprTag.EArray, value: new EArray(old, -1, false, false, false, -1) });
    }
    case KnownGlobal.Function:
      return knownGlobalCallFromNew(e, loc);
    case KnownGlobal.RegExp:
      return null;
    case KnownGlobal.WeakSet:
    case KnownGlobal.WeakMap: {
      const n = e.args.length;
      if (n === 0) {
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      if (n === 1) {
        const data2 = e.args[0].data;
        if (data2.kind === ExprTag.ENull || data2.kind === ExprTag.EUndefined) {
          e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        } else if (data2.kind === ExprTag.EArray) {
          const array = data2.value;
          if (array.items.length === 0) e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        }
      }
      return null;
    }
    case KnownGlobal.Date: {
      const n = e.args.length;
      if (n === 0) {
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      if (n === 1) {
        const knownPrimitive = e.args[0].knownPrimitive();
        if (
          knownPrimitive === PrimitiveType.Null ||
          knownPrimitive === PrimitiveType.Undefined ||
          knownPrimitive === PrimitiveType.Boolean ||
          knownPrimitive === PrimitiveType.Number ||
          knownPrimitive === PrimitiveType.String
        )
          e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
      }
      return null;
    }
    case KnownGlobal.Set: {
      const n = e.args.length;
      if (n === 0) {
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      if (n === 1) {
        const data2 = e.args[0].data;
        if (data2.kind === ExprTag.EArray || data2.kind === ExprTag.ENull || data2.kind === ExprTag.EUndefined)
          e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
      }
      return null;
    }
    case KnownGlobal.Headers: {
      const n = e.args.length;
      if (n === 0) {
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      return null;
    }
    case KnownGlobal.Response: {
      const n = e.args.length;
      if (n === 0) {
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      if (n === 1) {
        const knownPrimitive = e.args[0].knownPrimitive();
        if (
          knownPrimitive === PrimitiveType.Null ||
          knownPrimitive === PrimitiveType.Undefined ||
          knownPrimitive === PrimitiveType.Boolean ||
          knownPrimitive === PrimitiveType.Number ||
          knownPrimitive === PrimitiveType.String
        )
          e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
      }
      return null;
    }
    case KnownGlobal.TextDecoder:
    case KnownGlobal.TextEncoder: {
      const n = e.args.length;
      if (n === 0) {
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      return null;
    }
    case KnownGlobal.Map: {
      const n = e.args.length;
      if (n === 0) {
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      if (n === 1) {
        const data2 = e.args[0].data;
        if (data2.kind === ExprTag.ENull || data2.kind === ExprTag.EUndefined) {
          e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        } else if (data2.kind === ExprTag.EArray) {
          const array = data2.value;
          let allItemsAreArrays: boolean = true;
          for (const item of array.items) {
            const data3 = item.data;
            if (data3.kind !== ExprTag.EArray) {
              allItemsAreArrays = false;
              break;
            }
          }
          if (allItemsAreArrays) e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        }
      }
      return null;
    }
  }
}
