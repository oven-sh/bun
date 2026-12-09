"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { query } from "../../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import { TsNode } from "../node.ts";
import type { TsSymbol } from "../symbol.ts";
import { isTypeReference, isUnionOrIntersectionType } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { BaseTypeAnswers } from "./builtin-symbol-likes.ts";
import { isTypeFlagSet } from "./type-flag-utils.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { TYPE_FLAGS_ANY, TYPE_FLAGS_UNKNOWN } from "../../../sema/check/services/vocabulary.ts";

/** `getDeclaration(services, node)`: the first declaration of the symbol the node refers to. */
export function getDeclaration(node: Expr): TsNode | null {
  const symbolAtLocation = node.toTsNode().getSymbolAtLocation();
  if (symbolAtLocation === null) return null;
  const file = symbolAtLocation.file;
  const declarations = query(file, q => q.declarations(symbolAtLocation.id));
  const nodeSymbolAtLocation = node.toTsNode().getSymbolAtLocation();
  if (nodeSymbolAtLocation === null) return null;
  const nodeSymbolAtLocationFile = nodeSymbolAtLocation.file;
  const declarations2 = query(nodeSymbolAtLocationFile, q => q.declarations(nodeSymbolAtLocation.id));
  return 0 < declarations2.length ? TsNode.of(nodeSymbolAtLocationFile, declarations2[0]) : null;
}

/**
 * `isSymbolFromDefaultLibrary(program, symbol)`: true if one of its declarations is in one of TypeScript's
 * `lib.*.d.ts` files. Takes a symbol or an `Option` of one.
 */
export function isSymbolFromDefaultLibrary_OptionTsSymbol(symbol: TsSymbol | null): boolean {
  if (symbol === null) return false;
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  return declarations.some(x => TsNode.of(file, x).getSourceFile().isDefaultLibrary());
}

/**
 * `isSymbolFromDefaultLibrary(program, symbol)`: true if one of its declarations is in one of TypeScript's
 * `lib.*.d.ts` files. Takes a symbol or an `Option` of one.
 */
export function isSymbolFromDefaultLibrary(symbol: TsSymbol): boolean {
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  return declarations.some(x => TsNode.of(file, x).getSourceFile().isDefaultLibrary());
}

/**
 * `getConstrainedTypeAtLocation(services, node)`: the node's type, or its constraint if it's a type variable that has
 * one. A type variable without a constraint is returned as is, not as `unknown`.
 */
export function getConstrainedTypeAtLocation(node: Expr): Type {
  "use inline";
  const nodeType = node.toType();
  return nodeType.getBaseConstraintOfType() ?? nodeType;
}

/**
 * `getConstrainedTypeAtLocation(services, node)`: the node's type, or its constraint if it's a type variable that has
 * one. A type variable without a constraint is returned as is, not as `unknown`.
 */
export function getConstrainedTypeAtLocation_TsNode(node: TsNode): Type {
  const nodeType = toType(node);
  return nodeType.getBaseConstraintOfType() ?? nodeType;
}

/**
 * `containsAllTypesByName(type, allowAny, allowedNames, matchAnyInstead)`: true if the type is, extends, or consists
 * only of types with one of the names.
 *
 * - `allowAny`: `any` and `unknown` don't count as a match. A type the checker gave up on never does.
 * - `matchAnyInstead`: one matching constituent or base type is enough.
 */
export function containsAllTypesByName(
  ty: Type,
  allowAny: boolean,
  allowedNames: Pinned<Vec<Pinned<Buf>>>,
  matchAnyInstead: boolean,
): boolean {
  const known = pinned(BaseTypeAnswers.default());
  return contains(ty, allowAny, allowedNames, matchAnyInstead, known);
}

function contains(
  ty: Type,
  allowAny: boolean,
  allowedNames: Pinned<Vec<Pinned<Buf>>>,
  matchAnyInstead: boolean,
  known: Pinned<BaseTypeAnswers>,
): boolean {
  if (!hasRoomOnTheStack()) return false;
  if (isTypeFlagSet(ty, TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN)) return !allowAny && !ty.isUnresolved();
  if (isTypeReference(ty)) ty = ty.target() ?? ty;
  const tySymbol = ty.getSymbol();
  if (tySymbol !== null && vecIncludes_VecU8(allowedNames, tySymbol.getName())) return true;
  const isConstituents = isUnionOrIntersectionType(ty);
  const types = isConstituents ? ty.types() : ty.getBaseTypes();
  const ask = (known: Pinned<BaseTypeAnswers>): boolean => {
    if (matchAnyInstead) {
      const iterator = pinned(types.iter());
      let found: boolean = false;
      for (let t = iterator.next(); t !== null; t = iterator.next()) {
        if (contains(t, allowAny, allowedNames, matchAnyInstead, known)) {
          found = true;
          break;
        }
      }
      return found;
    }
    if (!(isConstituents || !types.isEmpty())) return false;
    const iterator = pinned(types.iter());
    let found: boolean = true;
    for (let t = iterator.next(); t !== null; t = iterator.next()) {
      if (!contains(t, allowAny, allowedNames, matchAnyInstead, known)) {
        found = false;
        break;
      }
    }
    return found;
  };
  if (!isConstituents && types.len() > 1) return known.getOrCompute(ty, ask);
  return ask(known);
}

/**
 * tsgolint's own `containsAllTypesByName`, which differs from typescript-eslint's. With `matchAnyInstead`, every
 * constituent of a union or intersection has to match and one base type is enough. Without it, one constituent is
 * enough and every base type has to match. `any` and `unknown` never match.
 */
export function containsAllTypesByNameAsTsgolint(ty: Type, allowedNames: Pinned<Vec<Pinned<Buf>>>, matchAnyInstead: boolean): boolean {
  const known = pinned(BaseTypeAnswers.default());
  return containsAsTsgolint(ty, allowedNames, matchAnyInstead, known);
}

function containsAsTsgolint(
  ty: Type,
  allowedNames: Pinned<Vec<Pinned<Buf>>>,
  matchAnyInstead: boolean,
  known: Pinned<BaseTypeAnswers>,
): boolean {
  if (!hasRoomOnTheStack() || isTypeFlagSet(ty, TYPE_FLAGS_ANY | TYPE_FLAGS_UNKNOWN)) return false;
  if (isTypeReference(ty)) ty = ty.target() ?? ty;
  const tySymbol = ty.getSymbol();
  if (tySymbol !== null && vecIncludes_VecU8(allowedNames, tySymbol.getName())) return true;
  if (isUnionOrIntersectionType(ty)) {
    if (matchAnyInstead) {
      const iterator = pinned(ty.types().iter());
      let found: boolean = true;
      for (let t = iterator.next(); t !== null; t = iterator.next()) {
        if (!containsAsTsgolint(t, allowedNames, matchAnyInstead, known)) {
          found = false;
          break;
        }
      }
      return found;
    }
    const iterator = pinned(ty.types().iter());
    let found: boolean = false;
    for (let t = iterator.next(); t !== null; t = iterator.next()) {
      if (containsAsTsgolint(t, allowedNames, matchAnyInstead, known)) {
        found = true;
        break;
      }
    }
    return found;
  }
  // Empty unless it's a class or an interface.
  const bases = ty.getBaseTypes();
  const ask = (known: Pinned<BaseTypeAnswers>): boolean => {
    if (matchAnyInstead) {
      const iterator = pinned(bases.iter());
      let found: boolean = false;
      for (let t = iterator.next(); t !== null; t = iterator.next()) {
        if (containsAsTsgolint(t, allowedNames, matchAnyInstead, known)) {
          found = true;
          break;
        }
      }
      return found;
    }
    if (!!bases.isEmpty()) return false;
    const iterator = pinned(bases.iter());
    let found: boolean = true;
    for (let t = iterator.next(); t !== null; t = iterator.next()) {
      if (!containsAsTsgolint(t, allowedNames, matchAnyInstead, known)) {
        found = false;
        break;
      }
    }
    return found;
  };
  if (bases.len() > 1) return known.getOrCompute(ty, ask);
  return ask(known);
}

/**
 * True if the stack has room for a helper to keep following constituents, base types, constraints, type arguments and
 * property types. Upstream overflows its stack. When there's no room, a helper returns the answer that makes a rule
 * report nothing.
 */
export function hasRoomOnTheStack(): boolean {
  return isSafeToRecurse(init());
}

/** `services.getTypeAtLocation(node)` */
function toType(self: TsNode): Type {
  return self.toTsNode().getTypeAtLocation();
}

export function strIncludes(self: string, name: Bytes): boolean {
  return isText(name, self);
}

export function fnsIncludes_Str(self: Lasting<string[]>, name: Bytes): boolean {
  return self.some(x => isText(name, x));
}

export function includes_VecU8(self: Lasting<Pinned<Buf>[]>, name: Bytes): boolean {
  "use inline";
  return self.some(x => isSame(x.bytes(), name));
}

export function fnsN2Includes_Str2(self: [string, string], name: Bytes): boolean {
  return fnsIncludes_Str([self[0], self[1]], name);
}

export function includes_Str3(self: [string, string, string], name: Bytes): boolean {
  return fnsIncludes_Str([self[0], self[1], self[2]], name);
}

function vecIncludes_VecU8(self: Pinned<Vec<Pinned<Buf>>>, name: Bytes): boolean {
  return includes_VecU8(self.all(), name);
}
