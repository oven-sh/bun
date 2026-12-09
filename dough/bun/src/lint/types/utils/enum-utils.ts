"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { IdSet } from "../id-set.ts";
import type { TsNode } from "../node.ts";
import type { TsSymbol } from "../symbol.ts";
import { unionConstituents } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { isNumberLike, isStringLike } from "./base-type-utils.ts";
import {
  type LiteralValue,
  SYMBOL_FLAGS_ENUM_MEMBER,
  TYPE_FLAGS_ENUM_LIKE,
  TYPE_FLAGS_ENUM_LITERAL,
  TYPE_FLAGS_NUMBER,
  TYPE_FLAGS_NUMBER_LITERAL,
  TYPE_FLAGS_STRING,
  type TypeFlags,
  equalsLiteralValue,
} from "../../../sema/check/services/vocabulary.ts";
import { Kind } from "../../../sema/node.ts";

/** Returns an enum member's enum (`Fruit` for `Fruit.Apple`), and any other type unchanged. */
function getBaseEnumType(ty: Type): Type {
  const tySymbol = ty.getSymbol();
  const member = tySymbol !== null && tySymbol.hasFlags(SYMBOL_FLAGS_ENUM_MEMBER) ? tySymbol : null;
  let declaration: TsNode | null;
  if (member !== null) {
    const f = (symbol: TsSymbol): TsNode | null => {
      const valueDeclaration = symbol.valueDeclaration();
      if (valueDeclaration === null) return null;
      return valueDeclaration.parent();
    };
    declaration = f(member);
  } else {
    declaration = null;
  }
  return declaration !== null ? declaration.getTypeAtLocation() : ty;
}

/** `getEnumLiterals(type)`: the constituents that are enum members, such as `Fruit.Apple` in `Fruit.Apple | 123`. */
export function getEnumLiterals(ty: Type): Vec<Type> {
  const iterator = pinned(unionConstituents(ty).iter());
  const all = pinned(new Vec<Type>(64));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!next.hasFlags(TYPE_FLAGS_ENUM_LITERAL)) continue;
    all.push(next);
  }
  return all.moved();
}

/**
 * `getEnumTypes(typeChecker, type)`: the enums of those members. `Fruit` and `Vegetable` for
 * `Fruit.Apple | Vegetable.Lettuce | 123`. As upstream, there's one entry per member.
 */
export function getEnumTypes(ty: Type): Vec<Type> {
  const iterator = pinned(unionConstituents(ty).iter());
  const all = pinned(new Vec<Type>(64));
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!next.hasFlags(TYPE_FLAGS_ENUM_LITERAL)) continue;
    all.push(getBaseEnumType(next));
  }
  return all.moved();
}

/**
 * `isMismatchedEnumComparisonTypes(typeChecker, leftType, rightType)`: true if an enum value is compared with a value
 * of the same primitive kind that isn't from that enum.
 */
export function isMismatchedEnumComparisonTypes(leftType: Type, rightType: Type): boolean {
  // Comparisons that have nothing to do with enums.
  const leftEnumTypes = pinned(getEnumTypes(leftType));
  const rightEnumTypes = pinned(IdSet.new<Type>());
  for (const rightEnumType of getEnumTypes(rightType).all()) rightEnumTypes.insert(rightEnumType);
  if (leftEnumTypes.length === 0 && rightEnumTypes.isEmpty()) return false;
  // Comparisons that share an enum: `Fruit.Apple === Fruit.Banana`.
  if (leftEnumTypes.all().some(x => rightEnumTypes.contains(x))) return false;
  // The same type on both sides: `fruit === 0` where `fruit` is `Fruit.Apple | 0`.
  const rightTypeParts = pinned(IdSet.new<Type>());
  const iterator = pinned(unionConstituents(rightType).iter());
  for (let rightTypePart = iterator.next(); rightTypePart !== null; rightTypePart = iterator.next()) rightTypeParts.insert(rightTypePart);
  const iterator2 = pinned(unionConstituents(leftType).iter());
  let found: boolean = false;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (rightTypeParts.contains(next)) {
      found = true;
      break;
    }
  }
  if (found) return false;
  return typeViolates(leftType, rightType) || typeViolates(rightType, leftType);
}

/** True if comparing the right type against any constituent of the left type is unsafe. */
function typeViolates(leftType: Type, rightType: Type): boolean {
  const flags = TYPE_FLAGS_NUMBER as u32;
  const iterator = pinned(unionConstituents(leftType).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (getEnumValueType(next) === flags) {
      found = true;
      break;
    }
  }
  if (found && isNumberLike(rightType)) return true;
  const flags2 = TYPE_FLAGS_STRING as u32;
  const iterator2 = pinned(unionConstituents(leftType).iter());
  let holds: boolean = false;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (getEnumValueType(next) === flags2) {
      holds = true;
      break;
    }
  }
  return holds && isStringLike(rightType);
}

/** `getEnumValueType(type)`: `NUMBER` or `STRING` for an enum or enum member, depending on its value. */
export function getEnumValueType(ty: Type): TypeFlags | null {
  const flags = ty.flags();
  const typeFlags =
    (flags & TYPE_FLAGS_ENUM_LIKE) !== 0 ? ((flags & TYPE_FLAGS_NUMBER_LITERAL) !== 0 ? TYPE_FLAGS_NUMBER : TYPE_FLAGS_STRING) : null;
  return typeFlags;
}

/**
 * `getEnumKeyForLiteral(enumLiterals, literal)`: how to write the member whose value is `literal`, such as
 * `Fruit.Apple`, `Fruit['a b']` or `Fruit[key]`.
 */
export function getEnumKeyForLiteral(enumLiterals: Lasting<Type[]>, literal: LiteralValue): Pinned<Buf> | null {
  for (const enumLiteral of enumLiterals) {
    const literalValue = enumLiteral.value();
    if (!(literalValue !== null && equalsLiteralValue(literalValue, literal))) continue;
    const enumLiteralSymbol = enumLiteral.getSymbol();
    if (enumLiteralSymbol === null) return null;
    const memberDeclaration = enumLiteralSymbol.valueDeclaration();
    if (memberDeclaration === null) return null;
    const memberNameIdentifier = memberDeclaration.getName();
    if (memberNameIdentifier === null) return null;
    const parent = memberDeclaration.parent();
    if (parent === null) return null;
    const name = parent.getName();
    if (name === null) return null;
    const key = pinned(Buf.of(name.text()));
    switch (memberNameIdentifier.kind()) {
      case Kind.Identifier:
        key.push(ch("."));
        key.add(memberNameIdentifier.text());
        break;
      case Kind.StringLiteral:
        key.addShort(0x275bn, 2);
        for (const byte of memberNameIdentifier.text()) {
          if (byte === ch("'")) key.push(ch("\\"));
          key.push(byte);
        }
        key.addShort(0x5d27n, 2);
        break;
      case Kind.ComputedPropertyName: {
        key.push(ch("["));
        const expression = memberNameIdentifier.expression();
        if (expression === null) return null;
        key.add(expression.getSourceText());
        key.push(ch("]"));
        break;
      }
      default:
        continue;
    }
    return key;
  }
  return null;
}
