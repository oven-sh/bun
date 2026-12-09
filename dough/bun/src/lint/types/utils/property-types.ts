"use on demand";
"use among threads";
import { type Bytes, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { typesGetErrorType } from "../index.ts";
import { TsSymbol } from "../symbol.ts";
import type { Type } from "../ty.ts";
import {
  SYMBOL_FLAGS_ALIAS,
  SYMBOL_FLAGS_CLASS,
  SYMBOL_FLAGS_ENUM,
  SYMBOL_FLAGS_ENUM_MEMBER,
  SYMBOL_FLAGS_INTERFACE,
  SYMBOL_FLAGS_TYPE_ALIAS,
  SYMBOL_FLAGS_TYPE_PARAMETER,
  type SymbolFlags,
} from "../../../sema/check/services/vocabulary.ts";

/**
 * `getTypeOfPropertyOfName(checker, type, name, escapedName)`: the type of the property `name`.
 *
 * As upstream, for an `escapedName` that encodes a symbol or a private name (`__@iterator`, `__#1@#a`) it's the
 * property's `getDeclaredTypeOfSymbol`, which for a property is the error type.
 */
export function getTypeOfPropertyOfName(ty: Type, name: Bytes, escapedName: Bytes | null): Type | null {
  if (!(escapedName !== null && isSymbol(escapedName))) return ty.getTypeOfProperty(name);
  const self = ty.getProperties();
  const file = self.file;
  const all = self.ids;
  let escapedProperty: TsSymbol | null = null;
  for (const item of all) {
    const item2 = TsSymbol.new(file, item);
    if (isSame(item2.escapedName(), escapedName)) {
      escapedProperty = item2;
      break;
    }
  }
  if (escapedProperty === null) return null;
  return escapedProperty.hasFlags(DECLARES_A_TYPE) ? escapedProperty.getDeclaredType() : typesGetErrorType(ty.file);
}

const DECLARES_A_TYPE: SymbolFlags =
  SYMBOL_FLAGS_CLASS |
  SYMBOL_FLAGS_INTERFACE |
  SYMBOL_FLAGS_TYPE_ALIAS |
  SYMBOL_FLAGS_TYPE_PARAMETER |
  SYMBOL_FLAGS_ENUM |
  SYMBOL_FLAGS_ENUM_MEMBER |
  SYMBOL_FLAGS_ALIAS;

/** `getTypeOfPropertyOfType(checker, type, property)` */
export function getTypeOfPropertyOfType(ty: Type, property: TsSymbol): Type | null {
  return getTypeOfPropertyOfName(ty, property.getName(), property.escapedName());
}

function isSymbol(escapedName: Bytes): boolean {
  "use inline";
  return isKnownSymbol(escapedName) || isPrivateIdentifierSymbol(escapedName);
}

/** `__@foo@10` */
function isKnownSymbol(escapedName: Bytes): boolean {
  return startsWithText(escapedName, "__@");
}

/** `__#1@#foo` */
function isPrivateIdentifierSymbol(escapedName: Bytes): boolean {
  return startsWithText(escapedName, "__#");
}
