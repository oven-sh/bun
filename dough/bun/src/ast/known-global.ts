"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { usizeOfFloat } from "../../rust/formatting.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { Call, CallKind, CallUnwrap, EArray, EObject, Missing, type New } from "./e.ts";
import { DataKind, Expr, PrimitiveType } from "./expr.ts";
import { LOC_EMPTY, type Loc, refInnerIndex } from "./index.ts";
import { storeRefAsPtr } from "./nodes.ts";
import { type AstSymbol, Kind } from "./symbol.ts";
import { astAllocTake } from "../bun-alloc/index.ts";
import { vecLenU32, vecSlice } from "../collections/vec-ext.ts";
import { ownIntoDataStore } from "../common/traits.ts";

const enum KnownGlobal {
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

function lookup(name: Bytes): KnownGlobal | null {
  return knownglobalsGet(name);
}

function knownGlobalCallFromNew(e: Pinned<New>, loc: Loc): Expr | null {
  "use inline";
  if (e.isInTailPosition) return null;
  const target = e.target;
  const args = pinned(astAllocTake(e.args));
  const { closeParensLoc: closeParenLoc, canBeUnwrappedIfUnused } = e;
  const call = pinned(
    new Call(
      target,
      args.moved(),
      /* optionalChain */ null,
      CallKind.AsPrinted,
      closeParenLoc,
      canBeUnwrappedIfUnused,
      /* wasJsxElement */ false,
    ),
  );
  return Expr.init(call, loc, ownIntoDataStore);
}

export function knownGlobalMinifyGlobalConstructor(
  e: Pinned<New>,
  symbols: Lasting<Pinned<AstSymbol>[]>,
  loc: Loc,
  minifyWhitespace: boolean,
): Expr | null {
  "use noinline";
  const data = e.target.data;
  if (data.kind !== DataKind.EIdentifier) return null;
  const id = data.value;
  const symbol = symbols[refInnerIndex(id)];
  if (symbol.kind !== Kind.Unbound) return null;
  const constructor_ = lookup(symbol.originalName);
  if (constructor_ === null) return null;
  switch (constructor_) {
    case KnownGlobal.Error:
    case KnownGlobal.TypeError:
    case KnownGlobal.SyntaxError:
    case KnownGlobal.RangeError:
    case KnownGlobal.ReferenceError:
    case KnownGlobal.EvalError:
    case KnownGlobal.URIError:
    case KnownGlobal.AggregateError:
      // Error constructors can be called without 'new' with identical behavior, except in tail position
      // Convert `new Error(...)` to `Error(...)` to save bytes
      return knownGlobalCallFromNew(e, loc);
    case KnownGlobal.Object: {
      const n = vecLenU32(e.args);
      // new Object() -> {}
      if (n === 0) return Expr.init(EObject.default2(), loc, ownIntoDataStore);
      if (n === 1) {
        const arg = vecSlice<Vec<Expr>, Expr>(e.args)[0];
        // new Object({a: 1}) -> {a: 1}
        // new Object([1, 2]) -> [1, 2]
        // new Object(null) -> {}
        // new Object(undefined) -> {}
        const data = arg.data;
        if (data.kind === DataKind.EObject || data.kind === DataKind.EArray) return arg;
        if (data.kind === DataKind.ENull || data.kind === DataKind.EUndefined) return Expr.init(EObject.default2(), loc, ownIntoDataStore);
      }
      // For other cases, just remove 'new'
      return knownGlobalCallFromNew(e, loc);
    }
    case KnownGlobal.Array: {
      const n = vecLenU32(e.args);
      // new Array() -> []
      if (n === 0) return Expr.init(EArray.default(), loc, ownIntoDataStore);
      if (n === 1) {
        // For single argument, only convert to literal if we're SURE it's not a number
        const arg = vecSlice<Vec<Expr>, Expr>(e.args)[0];
        // Check if it's an object or array literal first
        const data = arg.data;
        if (data.kind === DataKind.EObject || data.kind === DataKind.EArray) {
          // new Array({}) -> [{}], new Array([1]) -> [[1]]
          // These are definitely not numbers, safe to convert
          return Expr.init(
            new EArray(
              /* items */ astAllocTake(e.args).moved(),
              /* commaAfterSpread */ LOC_EMPTY,
              /* isSingleLine */ false,
              /* isParenthesized */ false,
              /* wasOriginallyMacro */ false,
              /* closeBracketLoc */ LOC_EMPTY,
            ),
            loc,
            ownIntoDataStore,
          );
        }
        // For other types, check via knownPrimitive
        const primitive = arg.knownPrimitive();
        // Only convert if we know for certain it's not a number
        // unknown could be a number at runtime, so we must preserve Array() call
        switch (primitive) {
          case PrimitiveType.Null:
          case PrimitiveType.Undefined:
          case PrimitiveType.Boolean:
          case PrimitiveType.String:
          case PrimitiveType.Bigint:
            // These are definitely not numbers, safe to convert
            return Expr.init(
              new EArray(
                /* items */ astAllocTake(e.args).moved(),
                /* commaAfterSpread */ LOC_EMPTY,
                /* isSingleLine */ false,
                /* isParenthesized */ false,
                /* wasOriginallyMacro */ false,
                /* closeBracketLoc */ LOC_EMPTY,
              ),
              loc,
              ownIntoDataStore,
            );
          case PrimitiveType.Number: {
            const data = arg.data;
            if (data.kind !== DataKind.ENumber) return knownGlobalCallFromNew(e, loc);
            const val = data.value;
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
              // only want this with whitespace minification
              const argLoc = arg.loc;
              const list = pinned(astAllocTake(e.args));
              list.length = 0;
              // Vec::resize aborts on OOM
              list.resize(usizeOfFloat(val), new Expr(argLoc, { kind: DataKind.EMissing, value: new Missing() }));
              return Expr.init(
                new EArray(
                  /* items */ list.moved(),
                  /* commaAfterSpread */ LOC_EMPTY,
                  /* isSingleLine */ false,
                  /* isParenthesized */ false,
                  /* wasOriginallyMacro */ false,
                  /* closeBracketLoc */ LOC_EMPTY,
                ),
                loc,
                ownIntoDataStore,
              );
            }
            // Could be a number, preserve Array() call
            return knownGlobalCallFromNew(e, loc);
          }
          default:
            return knownGlobalCallFromNew(e, loc);
        }
      } else {
        // > 1
        // new Array(1, 2, 3) -> [1, 2, 3]
        // But NOT new Array(3) which creates an array with 3 empty slots,
        // and `new Array(5, ...rest)` is `new Array(5)` when `rest` is empty.
        if (
          vecSlice<Vec<Expr>, Expr>(e.args).some(x => {
            return x.data.kind === DataKind.ESpread;
          })
        ) {
          return knownGlobalCallFromNew(e, loc);
        }
        return Expr.init(
          new EArray(
            /* items */ astAllocTake(e.args).moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBracketLoc */ LOC_EMPTY,
          ),
          loc,
          ownIntoDataStore,
        );
      }
      break;
    }
    case KnownGlobal.Function:
      // Just remove 'new' for Function
      return knownGlobalCallFromNew(e, loc);
    case KnownGlobal.RegExp:
      // Don't optimize RegExp - the semantics are too complex:
      // - new RegExp(re) creates a copy, but RegExp(re) returns the same instance
      // - This affects object identity and lastIndex behavior
      // - The difference only applies when flags are undefined
      // Keep the original new RegExp() call to preserve correct semantics
      return null;
    case KnownGlobal.WeakSet:
    case KnownGlobal.WeakMap: {
      const n = vecLenU32(e.args);
      if (n === 0) {
        // "new WeakSet()" is pure
        // "new Headers()" is pure
        // "new Map([[a, b], [c, d]])" is pure
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      if (n === 1) {
        // "new WeakSet(x)" is impure because the iterator for "x" could have side effects
        const data = vecSlice<Vec<Expr>, Expr>(e.args)[0].data;
        if (data.kind === DataKind.ENull || data.kind === DataKind.EUndefined) {
          // "new WeakSet(null)" is pure
          // "new WeakSet(void 0)" is pure
          e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        } else if (data.kind === DataKind.EArray) {
          const array = data.value;
          // "new WeakSet([x])" is impure because an exception is thrown if "x" is not an object
          if (vecLenU32(storeRefAsPtr<EArray>(array)!.items) === 0) e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused as CallUnwrap;
        }
      }
      return null;
    }
    case KnownGlobal.Date: {
      const n = vecLenU32(e.args);
      if (n === 0) {
        // "new WeakSet([])" is pure
        // "new Response()" is pure
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      if (n === 1) {
        // "new Response(x)" is impure
        switch (vecSlice<Vec<Expr>, Expr>(e.args)[0].knownPrimitive()) {
          case PrimitiveType.Null:
          case PrimitiveType.Undefined:
          case PrimitiveType.Boolean:
          case PrimitiveType.Number:
          case PrimitiveType.String:
            // "new Response('')" is pure
            // "new Response(0)" is pure
            // "new Response(null)" is pure
            // "new Response(true)" is pure
            // "new Response(false)" is pure
            // "new Response(undefined)" is pure
            e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
            break;
        }
      }
      return null;
    }
    case KnownGlobal.Set: {
      const n = vecLenU32(e.args);
      if (n === 0) {
        // "new Date()" is pure
        // "new TextEncoder()" is pure
        // "new TextDecoder()" is pure
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        // We _could_ validate the encoding argument
        // But let's not bother
        return null;
      }
      if (n === 1) {
        const data = vecSlice<Vec<Expr>, Expr>(e.args)[0].data;
        if (data.kind === DataKind.EArray || data.kind === DataKind.ENull || data.kind === DataKind.EUndefined)
          e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
      }
      return null;
    }
    case KnownGlobal.Headers: {
      const n = vecLenU32(e.args);
      if (n === 0) {
        // "new Map()" is pure
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      return null;
    }
    case KnownGlobal.Response: {
      const n = vecLenU32(e.args);
      if (n === 0) {
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      if (n === 1) {
        // "new Date(x)" is impure because the argument could be a string with side effects
        switch (vecSlice<Vec<Expr>, Expr>(e.args)[0].knownPrimitive()) {
          case PrimitiveType.Null:
          case PrimitiveType.Undefined:
          case PrimitiveType.Boolean:
          case PrimitiveType.Number:
          case PrimitiveType.String:
            // "new Date('')" is pure
            // "new Date(0)" is pure
            // "new Date(null)" is pure
            // "new Date(true)" is pure
            // "new Date(false)" is pure
            // "new Date(undefined)" is pure
            e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
            break;
        }
      }
      return null;
    }
    case KnownGlobal.TextDecoder:
    case KnownGlobal.TextEncoder: {
      const n = vecLenU32(e.args);
      if (n === 0) {
        // "new Set()" is pure
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      return null;
    }
    default: {
      const n = vecLenU32(e.args);
      if (n === 0) {
        e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        return null;
      }
      if (n === 1) {
        // "new Set(x)" is impure because the iterator for "x" could have side effects
        // "new Map(x)" is impure because the iterator for "x" could have side effects
        const data = vecSlice<Vec<Expr>, Expr>(e.args)[0].data;
        if (data.kind === DataKind.ENull || data.kind === DataKind.EUndefined) {
          // "new Set([a, b, c])" is pure
          // "new Set(null)" is pure
          // "new Set(void 0)" is pure
          // "new Map(null)" is pure
          // "new Map(void 0)" is pure
          e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
        } else if (data.kind === DataKind.EArray) {
          const array = data.value;
          let allItemsAreArrays: boolean = true;
          for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(array)!.items)) {
            if (item.data.kind !== DataKind.EArray) {
              allItemsAreArrays = false;
              break;
            }
          }
          if (allItemsAreArrays) e.canBeUnwrappedIfUnused = CallUnwrap.IfUnused as CallUnwrap;
        }
      }
      return null;
    }
  }
}

function knownglobalsGet(key: Bytes): KnownGlobal | null {
  switch (key.length) {
    case 3:
      if (isText(key, "Map")) return KnownGlobal.Map;
      if (isText(key, "Set")) return KnownGlobal.Set;
      return null;
    case 4:
      if (isText(key, "Date")) return KnownGlobal.Date;
      return null;
    case 5:
      if (isText(key, "Array")) return KnownGlobal.Array;
      if (isText(key, "Error")) return KnownGlobal.Error;
      return null;
    case 6:
      if (isText(key, "Object")) return KnownGlobal.Object;
      if (isText(key, "RegExp")) return KnownGlobal.RegExp;
      return null;
    case 7:
      if (isText(key, "Headers")) return KnownGlobal.Headers;
      if (isText(key, "WeakMap")) return KnownGlobal.WeakMap;
      if (isText(key, "WeakSet")) return KnownGlobal.WeakSet;
      return null;
    case 8:
      if (isText(key, "Function")) return KnownGlobal.Function;
      if (isText(key, "Response")) return KnownGlobal.Response;
      if (isText(key, "URIError")) return KnownGlobal.URIError;
      return null;
    case 9:
      if (isText(key, "EvalError")) return KnownGlobal.EvalError;
      if (isText(key, "TypeError")) return KnownGlobal.TypeError;
      return null;
    case 10:
      if (isText(key, "RangeError")) return KnownGlobal.RangeError;
      return null;
    case 11:
      if (isText(key, "SyntaxError")) return KnownGlobal.SyntaxError;
      if (isText(key, "TextDecoder")) return KnownGlobal.TextDecoder;
      if (isText(key, "TextEncoder")) return KnownGlobal.TextEncoder;
      return null;
    case 14:
      if (isText(key, "AggregateError")) return KnownGlobal.AggregateError;
      if (isText(key, "ReferenceError")) return KnownGlobal.ReferenceError;
      return null;
    default:
      return null;
  }
}
