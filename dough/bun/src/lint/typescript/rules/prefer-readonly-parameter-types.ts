"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Func, Param } from "../../ast/decl.ts";
import type { Iter } from "../../ast/index.ts";
import type { TypeNode } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind as LintRuleKind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { IdMap, IdSet } from "../../types/id-set.ts";
import { TsNode } from "../../types/node.ts";
import { IndexInfo } from "../../types/signature.ts";
import type { TsSymbol } from "../../types/symbol.ts";
import { isIntersectionType, isObjectType, isUnionType } from "../../types/tsutils.ts";
import type { Type } from "../../types/ty.ts";
import { isTypeBrandedLiteralLike as isTypeBrandedLiteralLikeIsTypeBrandedLiteralLike } from "../../types/utils/is-type-branded-literal-like.ts";
import { ReadonlynessOptions, isTypeReadonly } from "../../types/utils/is-type-readonly.ts";
import { typeMatchesSomeSpecifier } from "../../types/utils/type-or-value-specifier.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { query } from "../../../model/lint/ast.ts";
import {
  CHECK_FLAGS_MAPPED,
  CHECK_FLAGS_READONLY,
  CHECK_FLAGS_SYNTHETIC_METHOD,
  MODIFIER_FLAGS_READONLY,
  NODE_FLAGS_CONST,
  NODE_FLAGS_USING,
  SYMBOL_FLAGS_ACCESSOR,
  SYMBOL_FLAGS_ENUM_MEMBER,
  SYMBOL_FLAGS_GET_ACCESSOR,
  SYMBOL_FLAGS_METHOD,
  SYMBOL_FLAGS_VARIABLE,
  TYPE_FLAGS_BIG_INT,
  TYPE_FLAGS_LITERAL,
  TYPE_FLAGS_NUMBER,
  TYPE_FLAGS_STRING,
  TYPE_FLAGS_TEMPLATE_LITERAL,
} from "../../../sema/check/services/vocabulary.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { Kind as SemaNodeKind } from "../../../sema/node.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Require function parameters to be typed as `readonly` to prevent accidental mutation of inputs. */
export class PreferReadonlyParameterTypes implements Value {
  constructor(
    readonly readonlyness: ReadonlynessOptions,
    readonly checkParameterProperties: boolean,
    readonly ignoreInferredTypes: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-readonly-parameter-types", LintRuleKind.Suggestion).getRequiresTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  static new(options: Lasting<Json[]>): PreferReadonlyParameterTypes {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new PreferReadonlyParameterTypes(
      ReadonlynessOptions.parse(options2),
      objectBoolOr(options2, "checkParameterProperties", true),
      objectBoolOr(options2, "ignoreInferredTypes", false),
    );
  }

  start(given: File): Pinned<IdMap<Type, boolean>> | null {
    return IdMap.default<Type, boolean>(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32));
  }

  onFunc(func: Func, cx: Pinned<Cx<PreferReadonlyParameterTypes, Pinned<IdMap<Type, boolean>>>>): void {
    const kind = func.kind();
    if (kind === FnKind.ConstructorType || kind === FnKind.IndexSignature || kind === FnKind.StaticBlock) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // tsgolint skips accessors.
    if (isOxlint) {
      const kind = func.kind();
      if (kind === FnKind.Getter || kind === FnKind.Setter) return;
    }
    // tsgolint's `isParameterProperty`: only a constructor's parameter can be one.
    const hasParameterProperties = !isOxlint || func.kind() === FnKind.Constructor;
    const thisParam = func.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = func.params().intoIter();
    for (const param of all) {
      const isParameterProperty = hasParameterProperties && param.isParameterProperty();
      if (!this.checkParameterProperties && isParameterProperty) continue;
      if (this.ignoreInferredTypes && typeAnnotation(param, isOxlint) === null) continue;
      const ty = getParameterType(param, isOxlint);
      const to = cx.state.ids.getOrInsertWithVec(ty.id, () => {
        const isReadonly = isOxlint
          ? new Recurser(this.readonlyness, IdSet.new()).isTypeReadonlyRecurser(ty)
          : isTypeReadonly(ty, this.readonlyness);
        return !isReadonly && !(isOxlint ? isTypeBrandedLiteralLike(ty) : isTypeBrandedLiteralLikeIsTypeBrandedLiteralLike(ty));
      });
      const isMutable = aimed<boolean>(to);
      if (isMutable) {
        const reportSpan = isOxlint && !isParameterProperty ? param.span() : param.spanWithoutModifiers();
        cx.report(reportSpan, SHOULD_BE_READONLY).drop();
      }
    }
    for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
      const isParameterProperty = hasParameterProperties && param.isParameterProperty();
      if (!this.checkParameterProperties && isParameterProperty) continue;
      if (this.ignoreInferredTypes && typeAnnotation(param, isOxlint) === null) continue;
      const ty = getParameterType(param, isOxlint);
      const to = cx.state.ids.getOrInsertWithVec(ty.id, () => {
        const isReadonly = isOxlint
          ? new Recurser(this.readonlyness, IdSet.new()).isTypeReadonlyRecurser(ty)
          : isTypeReadonly(ty, this.readonlyness);
        return !isReadonly && !(isOxlint ? isTypeBrandedLiteralLike(ty) : isTypeBrandedLiteralLikeIsTypeBrandedLiteralLike(ty));
      });
      const isMutable = aimed<boolean>(to);
      if (isMutable) {
        // oxlint's span includes the decorators unless it's a parameter property.
        const reportSpan = isOxlint && !isParameterProperty ? param.span() : param.spanWithoutModifiers();
        cx.report(reportSpan, SHOULD_BE_READONLY).drop();
      }
    }
  }
}

const SHOULD_BE_READONLY: Message = Message.new("shouldBeReadonly", "Parameter should be a read only type.");

/**
 * `actualParam.typeAnnotation`. An `AssignmentPattern` has none because the annotation is part of its `left`.
 * tsgolint's `parameter.Type()` also returns the annotation of a parameter with a default.
 */
function typeAnnotation(param: Param, isOxlint: boolean): TypeNode | null {
  "use inline";
  const ty = param.ty();
  return ty !== null && (isOxlint || param.default() === null) ? ty : null;
}

function getParameterType(param: Param, isOxlint: boolean): Type {
  // Get the type from the annotation, which preserves the `aliasSymbol`.
  const annotation = typeAnnotation(param, isOxlint);
  if (annotation !== null) return annotation.tsNode().getTypeFromTypeNode();
  if (param.default() !== null || param.isRest()) return param.typeAtLocation();
  return param.pat().ty();
}

/** tsgolint's `propertyHasPrivateIdentifierName` */
function propertyHasPrivateIdentifierName(property: TsSymbol): boolean {
  const declaration = property.valueDeclaration();
  if (declaration !== null) {
    const name = declaration.getName();
    return name !== null && name.kind() === SemaNodeKind.PrivateIdentifier;
  }
  const file = property.file;
  const declarations = query(file, q => q.declarations(property.id));
  return declarations.some(x => {
    const declaration = TsNode.of(file, x);
    const name = declaration.getName();
    return name !== null && name.kind() === SemaNodeKind.PrivateIdentifier;
  });
}

/**
 * tsgolint's `propertyIsReadonly`, with `checker.isReadonlySymbol`. It checks the symbol, where typescript-eslint
 * checks every declaration.
 */
function propertyIsReadonly(property: TsSymbol): boolean {
  const checkFlags = property.checkFlags();
  if (
    (checkFlags & (CHECK_FLAGS_READONLY | CHECK_FLAGS_SYNTHETIC_METHOD)) !== 0 ||
    property.hasFlags(SYMBOL_FLAGS_ENUM_MEMBER) ||
    (property.flags() & SYMBOL_FLAGS_ACCESSOR) >>> 0 === SYMBOL_FLAGS_GET_ACCESSOR
  )
    return true;
  const declaration = property.valueDeclaration();
  if (declaration === null) return (checkFlags & CHECK_FLAGS_MAPPED) !== 0;
  return (
    declaration.hasModifier(MODIFIER_FLAGS_READONLY) ||
    (property.hasFlags(SYMBOL_FLAGS_METHOD) && (checkFlags & CHECK_FLAGS_MAPPED) !== 0) ||
    (property.hasFlags(SYMBOL_FLAGS_VARIABLE) && (declaration.flags() & (NODE_FLAGS_CONST | NODE_FLAGS_USING)) !== 0)
  );
}

/** tsgolint's `isTypeReadonlyRecurser` and the functions it calls, which are part of its rule. */
class Recurser implements Value {
  constructor(
    readonly options: ReadonlynessOptions,
    readonly seenTypes: Inline<Pinned<IdSet<Type>>>,
  ) {}

  isSeenOrReadonly(this: Pinned<Recurser>, ty: Type): boolean {
    "use inline";
    return this.seenTypes.contains(ty) || this.isTypeReadonlyRecurser(ty);
  }

  /** `null` if the type is neither an array nor a tuple. */
  isTypeReadonlyArrayOrTuple(this: Pinned<Recurser>, ty: Type): boolean | null {
    if (ty.isArrayType()) {
      const tySymbol = ty.getSymbol();
      if (tySymbol !== null && isText(tySymbol.escapedName(), "Array")) return false;
    } else {
      const tupleTarget = ty.tupleTarget();
      if (tupleTarget === null) return null;
      if (!tupleTarget.readonly) return false;
    }
    // tsgolint descends into a type argument it has already seen, so it never terminates on
    // `type A = readonly A[]`.
    const iterator = pinned(ty.getTypeArguments().iter());
    let found: boolean = true;
    for (let typeArg = iterator.next(); typeArg !== null; typeArg = iterator.next()) {
      if (!this.isSeenOrReadonly(typeArg)) {
        found = false;
        break;
      }
    }
    return found;
  }

  isTypeReadonlyObject(this: Pinned<Recurser>, ty: Type): boolean {
    const properties = ty.getProperties();
    const iterator = pinned(properties.intoIter());
    for (let property = iterator.next(); property !== null; property = iterator.next()) {
      const isSkipped = this.options.treatMethodsAsReadonly && property.hasFlags(SYMBOL_FLAGS_METHOD);
      if (!isSkipped && !propertyIsReadonly(property) && !propertyHasPrivateIdentifierName(property)) return false;
    }
    const propertiesIterator = pinned(properties.intoIter());
    for (let property = propertiesIterator.next(); property !== null; property = propertiesIterator.next()) {
      if (property.hasFlags(SYMBOL_FLAGS_METHOD) || propertyHasPrivateIdentifierName(property)) continue;
      const propertyType = ty.getTypeOfProperty(property.getName()) ?? property.getType();
      if (!this.isSeenOrReadonly(propertyType)) return false;
    }
    const file = ty.file;
    const infos = query(file, q => q.indexInfosOfType(ty.id));
    for (const info of infos) {
      const info2 = IndexInfo.new(file, info);
      if (!info2.data.isReadonly || (!info2.ty().eq2(ty) && !this.isSeenOrReadonly(info2.ty()))) return false;
    }
    return true;
  }

  isTypeReadonlyRecurser(this: Pinned<Recurser>, ty: Type): boolean {
    if (!isSafeToRecurse(init())) return true;
    this.seenTypes.insert(ty);
    if (typeMatchesSomeSpecifier(ty, this.options.allow.all())) return true;
    if (isUnionType(ty)) {
      const iterator = pinned(ty.types().iter());
      let found: boolean = true;
      for (let t = iterator.next(); t !== null; t = iterator.next()) {
        if (!this.isSeenOrReadonly(t)) {
          found = false;
          break;
        }
      }
      return found;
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
        return holds;
      }
      return this.isTypeReadonlyObject(ty);
    }
    if (!isObjectType(ty)) return true;
    // A type that's only a function.
    if (!ty.getCallSignatures().isEmpty() && ty.getProperties().isEmpty()) return true;
    const isReadonly = this.isTypeReadonlyArrayOrTuple(ty);
    if (isReadonly !== null) return isReadonly;
    return this.isTypeReadonlyObject(ty);
  }
}

/**
 * tsgolint's `isLiteralOrTaggablePrimitiveLike`. Its `TypeFlagsLiteral` includes `true` and `false`, but
 * `type.isLiteral()` doesn't.
 */
function isLiteralOrTaggablePrimitiveLike(ty: Type): boolean {
  return (
    ty.hasFlags(TYPE_FLAGS_LITERAL) || ty.hasFlags(TYPE_FLAGS_BIG_INT | TYPE_FLAGS_NUMBER | TYPE_FLAGS_STRING | TYPE_FLAGS_TEMPLATE_LITERAL)
  );
}

/** tsgolint's `isTypeBrandedLiteral` */
function isTypeBrandedLiteral(ty: Type): boolean {
  if (!isIntersectionType(ty)) return false;
  let hadObjectLike: boolean = false;
  let hadPrimitiveLike: boolean = false;
  const iterator = pinned(ty.types().intoIter());
  for (let constituent = iterator.next(); constituent !== null; constituent = iterator.next()) {
    if (isObjectType(constituent) && constituent.getCallSignatures().isEmpty() && constituent.getConstructSignatures().isEmpty()) {
      hadObjectLike = true;
    } else if (isLiteralOrTaggablePrimitiveLike(constituent)) {
      hadPrimitiveLike = true;
    } else {
      return false;
    }
  }
  return hadObjectLike && hadPrimitiveLike;
}

/** tsgolint's `isTypeBrandedLiteralLike` */
function isTypeBrandedLiteralLike(ty: Type): boolean {
  if (isUnionType(ty)) {
    const iterator = pinned(ty.types().iter());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!isTypeBrandedLiteral(next)) {
        found = false;
        break;
      }
    }
    return found;
  }
  return isTypeBrandedLiteral(ty);
}
