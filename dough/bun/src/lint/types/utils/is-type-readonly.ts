"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { query } from "../../../ahead.ts";
import { objectArray, objectBoolOr } from "../../options.ts";
import { IdSet } from "../id-set.ts";
import { TsNode } from "../node.ts";
import { isConditionalType, isIntersectionType, isObjectType, isPropertyReadonlyInType, isUnionType } from "../tsutils.ts";
import { type Type, TypeStructureKind } from "../ty.ts";
import { hasRoomOnTheStack, includes_VecU8 } from "./index.ts";
import { getTypeOfPropertyOfType } from "./property-types.ts";
import {
  type TypeOrValueSpecifier,
  parseTypeOrValueSpecifiers,
  typeMatchesSomeSpecifier,
  typeOrValueSpecifierNames,
} from "./type-or-value-specifier.ts";
import { CHECK_FLAGS_MAPPED, IndexKind } from "../../../sema/check/services/vocabulary.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind } from "../../../sema/node.ts";

const enum Readonlyness {
  /** The function can't handle this type. */
  UnknownType,
  Mutable,
  Readonly,
}

/** `ReadonlynessOptions`. The default is `readonlynessOptionsDefaults`. */
export class ReadonlynessOptions implements Value {
  constructor(
    /** Types that always count as readonly. */
    readonly allow: Pinned<Vec<TypeOrValueSpecifier>>,
    readonly treatMethodsAsReadonly: boolean,
  ) {}

  /** Parses an object with the properties of `readonlynessOptionsSchema`. */
  static parse(options: Lasting<[Pinned<Buf>, Json][]>): ReadonlynessOptions {
    return new ReadonlynessOptions(
      parseTypeOrValueSpecifiers(objectArray(options, "allow")),
      objectBoolOr(options, "treatMethodsAsReadonly", false),
    );
  }
}

class Recurser implements Value {
  constructor(
    readonly options: ReadonlynessOptions,
    readonly seenTypes: Inline<Pinned<IdSet<Type>>>,
  ) {}

  /** `seenTypes.has(t) || isTypeReadonlyRecurser(..) === Readonlyness.Readonly` */
  isSeenOrReadonly(this: Pinned<Recurser>, t: Type): boolean {
    "use inline";
    return this.seenTypes.contains(t) || this.isTypeReadonlyRecurser(t) === Readonlyness.Readonly;
  }

  checkTypeArguments(this: Pinned<Recurser>, arrayType: Type): Readonlyness {
    // A type that's already been visited wasn't mutable, or we wouldn't have got here. Revisiting it once per path
    // that reaches it takes two to the power of the depth for a `[T, T]` of a `[U, U]` of ..
    const iterator = pinned(arrayType.getTypeArguments().iter());
    let found: boolean = false;
    for (let typeArg = iterator.next(); typeArg !== null; typeArg = iterator.next()) {
      if (!this.seenTypes.contains(typeArg) && this.isTypeReadonlyRecurser(typeArg) === Readonlyness.Mutable) {
        found = true;
        break;
      }
    }
    if (found) return Readonlyness.Mutable;
    return Readonlyness.Readonly;
  }

  isTypeReadonlyArrayOrTuple(this: Pinned<Recurser>, ty: Type): Readonlyness {
    if (ty.isArrayType()) {
      const tySymbol = ty.getSymbol();
      if (tySymbol !== null && isText(tySymbol.escapedName(), "Array")) return Readonlyness.Mutable;
      return this.checkTypeArguments(ty);
    }
    const target = ty.tupleTarget();
    if (target !== null) {
      if (!target.readonly) return Readonlyness.Mutable;
      return this.checkTypeArguments(ty);
    }
    return Readonlyness.UnknownType;
  }

  checkIndexSignature(this: Pinned<Recurser>, ty: Type, kind: IndexKind): Readonlyness {
    const indexInfo = ty.getIndexInfo(kind);
    if (indexInfo === null) return Readonlyness.UnknownType;
    if (!indexInfo.data.isReadonly) return Readonlyness.Mutable;
    if (indexInfo.ty().eq2(ty) || this.seenTypes.contains(indexInfo.ty())) return Readonlyness.Readonly;
    return this.isTypeReadonlyRecurser(indexInfo.ty());
  }

  isTypeReadonlyObject(this: Pinned<Recurser>, ty: Type): Readonlyness {
    const properties = ty.getProperties();
    // The properties have to be marked as readonly.
    const iterator = pinned(properties.intoIter());
    for (;;) {
      const property = iterator.next();
      if (property === null) break;
      if (this.options.treatMethodsAsReadonly) {
        const node = property.valueDeclaration();
        if (node !== null && declaresAMethod(node)) continue;
        const file = property.file;
        const declarations = query(file, q => q.declarations(property.id));
        const propertyFile = property.file;
        const declarations2 = query(propertyFile, q => q.declarations(property.id));
        if (0 < declarations2.length && declaresAMethod(TsNode.of(propertyFile, declarations2[declarations2.length - 1 - 0]))) continue;
      }
      if (isPropertyReadonlyInType(ty, property.escapedName())) continue;
      // tsgolint 7.0 treats a mapped type's property as readonly, because it has no value declaration.
      if (ty.file.language.isOxlint && (property.checkFlags() & CHECK_FLAGS_MAPPED) !== 0) continue;
      const valueDeclaration = property.valueDeclaration();
      const name = valueDeclaration !== null ? valueDeclaration.getName() : null;
      if (name !== null && name.kind() === Kind.PrivateIdentifier) continue;
      return Readonlyness.Mutable;
    }
    // Then their values have to be readonly too, which is the expensive part.
    const propertiesIterator = pinned(properties.intoIter());
    for (let property = propertiesIterator.next(); property !== null; property = propertiesIterator.next()) {
      const propertyType = getTypeOfPropertyOfType(ty, property);
      if (propertyType === null) continue;
      // A recursive type. A mutable one has already failed above.
      if (this.seenTypes.contains(propertyType)) continue;
      if (this.isTypeReadonlyRecurser(propertyType) === Readonlyness.Mutable) return Readonlyness.Mutable;
    }
    if (
      this.checkIndexSignature(ty, IndexKind.String) === Readonlyness.Mutable ||
      this.checkIndexSignature(ty, IndexKind.Number) === Readonlyness.Mutable
    )
      return Readonlyness.Mutable;
    return Readonlyness.Readonly;
  }

  /** `Mutable` or `Readonly`. */
  isTypeReadonlyRecurser(this: Pinned<Recurser>, ty: Type): Readonlyness {
    if (!hasRoomOnTheStack()) return Readonlyness.Readonly;
    this.seenTypes.insert(ty);
    const allow = this.options.allow;
    if (allow.length !== 0) {
      const aliasSymbol = ty.aliasSymbol();
      if (aliasSymbol !== null && allow.all().some(x => includes_VecU8(typeOrValueSpecifierNames(x), aliasSymbol.getName())))
        return Readonlyness.Readonly;
      if (typeMatchesSomeSpecifier(ty, allow.all())) return Readonlyness.Readonly;
    }
    if (isUnionType(ty)) {
      const iterator = pinned(ty.types().iter());
      let found: boolean = true;
      for (let t = iterator.next(); t !== null; t = iterator.next()) {
        if (!this.isSeenOrReadonly(t)) {
          found = false;
          break;
        }
      }
      return found ? Readonlyness.Readonly : Readonlyness.Mutable;
    }
    if (isIntersectionType(ty)) {
      // Readonly arrays and tuples have methods, which look mutable.
      const iterator = pinned(ty.types().iter());
      let found: boolean = false;
      for (let t = iterator.next(); t !== null; t = iterator.next()) {
        if (t.isArrayType() || t.isTupleType()) {
          found = true;
          break;
        }
      }
      if (found) {
        const iterator = pinned(ty.types().iter());
        let holds: boolean = true;
        for (let t = iterator.next(); t !== null; t = iterator.next()) {
          if (!this.isSeenOrReadonly(t)) {
            holds = false;
            break;
          }
        }
        return holds ? Readonlyness.Readonly : Readonlyness.Mutable;
      }
      return this.isTypeReadonlyObject(ty);
    }
    // tsgolint 7.0 doesn't look into a conditional type: it isn't an object, so it's readonly.
    if (isConditionalType(ty) && !ty.file.language.isOxlint) {
      const branches = branchesOfConditionalType(ty);
      if (branches !== null) {
        const all: Lasting<Type[]> = [branches[0], branches[1]];
        const result = all.every(x => this.isSeenOrReadonly(x));
        return result ? Readonlyness.Readonly : Readonlyness.Mutable;
      }
    }
    // Anything that's neither an object nor an intersection is a primitive.
    if (!isObjectType(ty)) return Readonlyness.Readonly;
    // A type that is only a function.
    if (!ty.getCallSignatures().isEmpty() && ty.getProperties().isEmpty()) return Readonlyness.Readonly;
    const isReadonlyArray = this.isTypeReadonlyArrayOrTuple(ty);
    if (isReadonlyArray === Readonlyness.UnknownType) return this.isTypeReadonlyObject(ty);
    return isReadonlyArray;
  }
}

/** `hasSymbol(node) && isSymbolFlagSet(node.symbol, ts.SymbolFlags.Method)` */
function declaresAMethod(node: TsNode): boolean {
  "use inline";
  const kind = node.kind();
  if (kind === Kind.MethodDeclaration || kind === Kind.MethodSignature) return true;
  return false;
}

/** `[type.root.node.trueType, type.root.node.falseType].map(checker.getTypeFromTypeNode)` */
function branchesOfConditionalType(ty: Type): [Type, Type] | null {
  "use inline";
  const structure = ty.structure();
  if (structure.kind === TypeStructureKind.Conditional) return [structure.rootTrueType, structure.rootFalseType];
  return null;
}

/** `isTypeReadonly(program, type, options)`: true if nothing reachable through a value of the type can be assigned to. */
export function isTypeReadonly(ty: Type, options: ReadonlynessOptions): boolean {
  const recurser = pinned(new Recurser(options, IdSet.new()));
  return recurser.isTypeReadonlyRecurser(ty) === Readonlyness.Readonly;
}
