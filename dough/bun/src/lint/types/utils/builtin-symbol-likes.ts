"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { IdMap } from "../id-set.ts";
import type { Type } from "../ty.ts";
import { hasRoomOnTheStack, isSymbolFromDefaultLibrary, strIncludes } from "./index.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import {
  SYMBOL_FLAGS_CLASS,
  SYMBOL_FLAGS_INTERFACE,
  TYPE_FLAGS_INTERSECTION,
  TYPE_FLAGS_TYPE_PARAMETER,
  TYPE_FLAGS_UNION,
} from "../../../sema/check/services/vocabulary.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** `isPromiseLike(program, type)`: `Promise`, or a class that extends it. */
export function isPromiseLike(ty: Type): boolean {
  return isBuiltinSymbolLike(ty, "Promise", strIncludes);
}

/** `isPromiseConstructorLike(program, type)`: the type of the value `Promise`. */
export function isPromiseConstructorLike(ty: Type): boolean {
  return isBuiltinSymbolLike(ty, "PromiseConstructor", strIncludes);
}

/** tsgolint's `t == checker.globalRegExpType`: the declared type of the default library's `RegExp`. */
export function isGlobalRegExpType(ty: Type): boolean {
  const tySymbol = ty.getSymbol();
  return (
    tySymbol !== null && isText(tySymbol.getName(), "RegExp") && isSymbolFromDefaultLibrary(tySymbol) && tySymbol.getDeclaredType().eq2(ty)
  );
}

/** `isErrorLike(program, type)`: `Error`, or a class that extends it. */
export function isErrorLike(ty: Type): boolean {
  return isBuiltinSymbolLike(ty, "Error", strIncludes);
}

/** `isReadonlyErrorLike(program, type)`: `Readonly<Error>`, `Readonly<Readonly<Error>>` */
export function isReadonlyErrorLike(ty: Type): boolean {
  return (
    hasRoomOnTheStack() &&
    isReadonlyTypeLike(ty, subtype => {
      const typeArgument = subtype.aliasTypeArguments().first();
      return typeArgument !== null && (isErrorLike(typeArgument) || isReadonlyErrorLike(typeArgument));
    })
  );
}

/**
 * `isReadonlyTypeLike(program, type, predicate)`: true if it's written as `Readonly<..>` and `predicate` accepts it.
 * Upstream's call without a predicate is always false.
 */
function isReadonlyTypeLike(ty: Type, predicate: (a: Type) => boolean): boolean {
  return isBuiltinTypeAliasLike(ty, subtype => {
    const aliasSymbol = subtype.aliasSymbol();
    return aliasSymbol !== null && isText(aliasSymbol.getName(), "Readonly") && predicate(subtype);
  });
}

/**
 * `isBuiltinTypeAliasLike(program, type, predicate)`: true if it's written as a generic type alias from the default
 * library and `predicate` accepts it. The type passed to `predicate` has an [`aliasSymbol`](Type::alias_symbol) and
 * [`aliasTypeArguments`](Type::alias_type_arguments).
 */
function isBuiltinTypeAliasLike(ty: Type, predicate: (a: Type) => boolean): boolean {
  return isBuiltinSymbolLikeRecurser(ty, subtype => {
    const aliasSymbol = subtype.aliasSymbol();
    if (aliasSymbol === null) return false;
    if (subtype.aliasTypeArguments().isEmpty()) return false;
    return (isSymbolFromDefaultLibrary(aliasSymbol) && predicate(subtype)) || null;
  });
}

/**
 * `isBuiltinSymbolLike(program, type, symbolName)`: true if it's the default library's class or interface with that
 * name (or one of those names), or extends it.
 */
export function isBuiltinSymbolLike<U>(ty: Type, symbolName: U, includes: (self: U, name: Bytes) => boolean): boolean {
  return isBuiltinSymbolLikeRecurser(ty, subType => {
    const symbol = subType.getSymbol();
    if (symbol === null) return false;
    return (includes(symbolName, symbol.getName()) && isSymbolFromDefaultLibrary(symbol)) || null;
  });
}

/**
 * `isBuiltinSymbolLikeRecurser(program, type, predicate)`: true if `predicate` accepts some constituent of an
 * intersection, every constituent of a union, or a type parameter's constraint. Where it returns `null` (upstream's
 * `null`), the base types are checked.
 */
export function isBuiltinSymbolLikeRecurser(ty: Type, predicate: (a: Type) => boolean | null): boolean {
  return recurse(ty, predicate, pinned(BaseTypeAnswers.default()));
}

/**
 * Memoizes one yes/no question for types with several base types, where a type's answer is derived from its base
 * types' answers. When interfaces extend each other in diamond shapes, the number of paths to a base type is two to
 * the power of the number of diamonds.
 */
export class BaseTypeAnswers implements Value {
  constructor(
    readonly known: Inline<Pinned<IdMap<Type, boolean>>>,
    /** The types currently being computed, outermost first. */
    readonly open: Inline<Pinned<Vec<Type>>>,
    /** The lowest index in `open` that was reached again since the innermost open type was started. */
    public firstReopened: usize | null,
  ) {}

  static default(): BaseTypeAnswers {
    "use inline";
    return new BaseTypeAnswers(
      IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
      new Vec<Type>(64),
      null,
    );
  }

  /** Returns the answer for `ty`, calling `ask` if it isn't cached. */
  getOrCompute(this: Pinned<BaseTypeAnswers>, ty: Type, ask: (a: Pinned<BaseTypeAnswers>) => boolean): boolean {
    const answer = this.known.getBoolean(ty);
    if (answer !== null) return answer;
    // It extends itself. The frame that started it still has its other base types to check.
    const all = this.open.all();
    const reopened = positionFrom(0, all.length, i => all[i].eq2(ty));
    if (reopened !== null) {
      const firstReopened = this.firstReopened;
      this.firstReopened = firstReopened !== null ? Math.min(firstReopened, reopened) : reopened;
      return false;
    }
    const reopenedBefore = this.firstReopened;
    this.firstReopened = null as usize | null;
    const index = this.open.length;
    this.open.push(ty);
    const answer2 = ask(this);
    if (this.open.length > 0) this.open.pop();
    const firstReopened = this.firstReopened;
    const reopenedOuter = firstReopened !== null && firstReopened < index ? firstReopened : null;
    // A "no" that was computed while an outer type was still open may be wrong in another context, so don't cache
    // it.
    if (answer2 || reopenedOuter === null) this.known.insert(ty, answer2);
    this.firstReopened =
      reopenedBefore !== null && reopenedOuter !== null ? Math.min(reopenedBefore, reopenedOuter) : (reopenedBefore ?? reopenedOuter);
    return answer2;
  }
}

function recurse(ty: Type, predicate: (a: Type) => boolean | null, known: Pinned<BaseTypeAnswers>): boolean {
  if (!hasRoomOnTheStack()) return false;
  const flags = ty.flags();
  if ((flags & TYPE_FLAGS_INTERSECTION) !== 0) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let baseType = iterator.next(); baseType !== null; baseType = iterator.next()) {
      if (recurse(baseType, predicate, known)) {
        found = true;
        break;
      }
    }
    return found;
  }
  if ((flags & TYPE_FLAGS_UNION) !== 0) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = true;
    for (let baseType = iterator.next(); baseType !== null; baseType = iterator.next()) {
      if (!recurse(baseType, predicate, known)) {
        found = false;
        break;
      }
    }
    return found;
  }
  if ((flags & TYPE_FLAGS_TYPE_PARAMETER) !== 0) {
    // `type.getConstraint()`
    const constraint = ty.getBaseConstraintOfType();
    return constraint !== null && recurse(constraint, predicate, known);
  }
  const predicateResult = predicate(ty);
  if (predicateResult !== null) return predicateResult;
  const symbol = ty.getSymbol();
  if (symbol === null) return false;
  if (!symbol.hasFlags(SYMBOL_FLAGS_CLASS | SYMBOL_FLAGS_INTERFACE)) return false;
  const baseTypes = symbol.getDeclaredType().getBaseTypes();
  const ask = (known: Pinned<BaseTypeAnswers>): boolean => {
    const iterator = pinned(baseTypes.iter());
    let found: boolean = false;
    for (let baseType = iterator.next(); baseType !== null; baseType = iterator.next()) {
      if (recurse(baseType, predicate, known)) {
        found = true;
        break;
      }
    }
    return found;
  };
  if (baseTypes.len() > 1) return known.getOrCompute(ty, ask);
  return ask(known);
}
