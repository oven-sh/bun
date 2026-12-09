"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiDigit, isSame, isText } from "../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters, rawEquals, subarray } from "dough";
import { query } from "../../ahead.ts";
import { fmtParseF64 } from "../../bun-core/fmt.ts";
import type { Expr } from "../ast/expr.ts";
import type { File } from "../runner.ts";
import { TsNode } from "./node.ts";
import type { Signature } from "./signature.ts";
import type { TsSymbol } from "./symbol.ts";
import { type Type, TypeList, TypeStructureKind } from "./ty.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { numberToString } from "../../sema/atom.ts";
import {
  CHECK_FLAGS_READONLY,
  type CompilerOptions,
  IndexKind,
  LiteralValueKind,
  MODIFIER_FLAGS_READONLY,
  NODE_FLAGS_CONST,
  OBJECT_FLAGS_REFERENCE,
  type ObjectFlags,
  SYMBOL_FLAGS_ACCESSOR,
  SYMBOL_FLAGS_GET_ACCESSOR,
  SYMBOL_FLAGS_TRANSIENT,
  SYMBOL_FLAGS_VALUE_MODULE,
  TYPE_FLAGS_BOOLEAN_LITERAL,
  TYPE_FLAGS_CONDITIONAL,
  TYPE_FLAGS_INTERSECTION,
  TYPE_FLAGS_LITERAL,
  TYPE_FLAGS_NULL,
  TYPE_FLAGS_OBJECT,
  TYPE_FLAGS_TYPE_PARAMETER,
  TYPE_FLAGS_UNDEFINED,
  TYPE_FLAGS_UNION,
  TYPE_FLAGS_UNION_OR_INTERSECTION,
  TYPE_FLAGS_UNKNOWN,
  TYPE_FLAGS_VOID,
  type TypeFlags,
} from "../../sema/check/services/vocabulary.ts";
import { MappedModifier } from "../../sema/hir.ts";
import { Kind, type Node, kindIsTypeNode } from "../../sema/node.ts";

/**
 * `isTypeFlagSet(type, flag)`, on the type's own flags, not those of a union's constituents. For those, use
 * `utils::isTypeFlagSet`.
 */
export function isTypeFlagSet(ty: Type, flag: TypeFlags): boolean {
  "use inline";
  return (ty.flags() & flag) !== 0;
}

/** `isObjectFlagSet(type, flag)` */
export function isObjectFlagSet(ty: Type, flag: ObjectFlags): boolean {
  "use inline";
  return (ty.objectFlags() & flag) !== 0;
}

/** An option that can be passed to `isCompilerOptionEnabled` and `isStrictCompilerOptionEnabled`. */
export const enum CompilerOption {
  AllowJs,
  AllowSyntheticDefaultImports,
  CheckJs,
  EmitDecoratorMetadata,
  EsModuleInterop,
  ExactOptionalPropertyTypes,
  ExperimentalDecorators,
  IsolatedDeclarations,
  IsolatedModules,
  NoFallthroughCasesInSwitch,
  NoImplicitAny,
  NoImplicitOverride,
  NoImplicitReturns,
  NoImplicitThis,
  NoPropertyAccessFromIndexSignature,
  NoUncheckedIndexedAccess,
  StrictBindCallApply,
  StrictFunctionTypes,
  StrictNullChecks,
  StrictPropertyInitialization,
  UseUnknownInCatchVariables,
  VerbatimModuleSyntax,
}

/** `isCompilerOptionEnabled(options, option)` */
export function isCompilerOptionEnabled(options: Pinned<CompilerOptions>, option: CompilerOption): boolean {
  switch (option) {
    case CompilerOption.AllowJs:
      return options.allowJs;
    case CompilerOption.AllowSyntheticDefaultImports:
      return options.allowSyntheticDefaultImports;
    case CompilerOption.CheckJs:
      return options.checkJs;
    case CompilerOption.EmitDecoratorMetadata:
      return options.emitDecoratorMetadata;
    case CompilerOption.EsModuleInterop:
      return options.esModuleInterop;
    case CompilerOption.ExactOptionalPropertyTypes:
      return options.exactOptionalPropertyTypes;
    case CompilerOption.ExperimentalDecorators:
      return options.experimentalDecorators;
    case CompilerOption.IsolatedDeclarations:
      return options.isolatedDeclarations;
    case CompilerOption.IsolatedModules:
      return options.isolatedModules;
    case CompilerOption.NoFallthroughCasesInSwitch:
      return options.noFallthroughCasesInSwitch;
    case CompilerOption.NoImplicitAny:
      return options.noImplicitAny;
    case CompilerOption.NoImplicitOverride:
      return options.noImplicitOverride;
    case CompilerOption.NoImplicitReturns:
      return options.noImplicitReturns;
    case CompilerOption.NoImplicitThis:
      return options.noImplicitThis;
    case CompilerOption.NoPropertyAccessFromIndexSignature:
      return options.noPropertyAccessFromIndexSignature;
    case CompilerOption.NoUncheckedIndexedAccess:
      return options.noUncheckedIndexedAccess && options.strictNullChecks;
    case CompilerOption.StrictBindCallApply:
      return options.strictBindCallApply;
    case CompilerOption.StrictFunctionTypes:
      return options.strictFunctionTypes;
    case CompilerOption.StrictNullChecks:
      return options.strictNullChecks;
    case CompilerOption.StrictPropertyInitialization:
      return options.strictPropertyInitialization && options.strictNullChecks;
    case CompilerOption.UseUnknownInCatchVariables:
      return options.useUnknownInCatchVariables;
    default:
      return options.verbatimModuleSyntax;
  }
}

/**
 * `isStrictCompilerOptionEnabled(options, option)`. `CompilerOptions` already has the options `strict` implies
 * resolved, so this is the same check.
 */
export function isStrictCompilerOptionEnabled(options: Pinned<CompilerOptions>, option: CompilerOption): boolean {
  return isCompilerOptionEnabled(options, option);
}

/** `isBooleanLiteralType(type)`: `true` or `false` */
export function isBooleanLiteralType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_BOOLEAN_LITERAL) !== 0;
}

/** `isConditionalType(type)`. Get its parts from `Type.structure`. */
export function isConditionalType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_CONDITIONAL) !== 0;
}

/** `isIntersectionType(type)` */
export function isIntersectionType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_INTERSECTION) !== 0;
}

/** `isIntrinsicNullType(type)` */
export function isIntrinsicNullType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_NULL) !== 0;
}

/** `isIntrinsicUndefinedType(type)` */
export function isIntrinsicUndefinedType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_UNDEFINED) !== 0;
}

/** `isIntrinsicUnknownType(type)` */
export function isIntrinsicUnknownType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_UNKNOWN) !== 0;
}

/** `isIntrinsicVoidType(type)` */
export function isIntrinsicVoidType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_VOID) !== 0;
}

/** `isLiteralType(type)`. Includes `true` and `false`, unlike `Type.isLiteral`. */
export function isLiteralType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_LITERAL) !== 0;
}

/** `isObjectType(type)` */
export function isObjectType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_OBJECT) !== 0;
}

/** `isTypeParameter(type)` */
export function isTypeParameter(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_TYPE_PARAMETER) !== 0;
}

/** `isUnionOrIntersectionType(type)` */
export function isUnionOrIntersectionType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_UNION_OR_INTERSECTION) !== 0;
}

/** `isUnionType(type)` */
export function isUnionType(ty: Type): boolean {
  "use inline";
  return (ty.flags() & TYPE_FLAGS_UNION) !== 0;
}

/** `isIntrinsicErrorType(type)` */
export function isIntrinsicErrorType(ty: Type): boolean {
  return ty.isError();
}

/** `isTypeReference(type)` */
export function isTypeReference(ty: Type): boolean {
  return isObjectType(ty) && isObjectFlagSet(ty, OBJECT_FLAGS_REFERENCE);
}

/** `isFalseLiteralType(type)` */
export function isFalseLiteralType(ty: Type): boolean {
  return isBooleanLiteralType(ty) && ty.intrinsicName() === "false";
}

/** `isTrueLiteralType(type)` */
export function isTrueLiteralType(ty: Type): boolean {
  return isBooleanLiteralType(ty) && ty.intrinsicName() === "true";
}

/**
 * `unionConstituents(type)`, `unionTypeParts(type)`: a union's constituents, or the type itself. `never` yields
 * `never`.
 */
export function unionConstituents(ty: Type): TypeList {
  "use inline";
  if (isUnionType(ty)) return ty.types();
  return TypeList.getOne(ty);
}

/** `intersectionConstituents(type)`, `intersectionTypeParts(type)` */
export function intersectionConstituents(ty: Type): TypeList {
  "use inline";
  if (isIntersectionType(ty)) return ty.types();
  return TypeList.getOne(ty);
}

/** `typeConstituents(type)`, `typeParts(type)` */
export function typeConstituents(ty: Type): TypeList {
  "use inline";
  if (isUnionOrIntersectionType(ty)) return ty.types();
  return TypeList.getOne(ty);
}

/**
 * `getCallSignaturesOfType(type)`. For a union, the signatures of all its constituents. For an intersection, those of
 * the only constituent that has any.
 */
export function getCallSignaturesOfType(ty: Type): Vec<Signature> {
  return collect(ty);
}

function collect(ty: Type): Vec<Signature> {
  if (!isSafeToRecurse(init())) return new Vec<Signature>();
  if (isUnionType(ty)) {
    const iterator = pinned(ty.types().iter());
    const all = pinned(new Vec<Signature>());
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      for (const item of collect(it).all()) all.push(item);
    }
    return all.moved();
  }
  if (isIntersectionType(ty)) {
    let signatures: Pinned<Vec<Signature>> | null = null;
    const iterator = pinned(ty.types().intoIter());
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      const found = pinned(collect(it));
      if (found.length !== 0) {
        if (signatures !== null) return new Vec<Signature>();
        signatures = found;
      }
    }
    return (signatures ?? pinned(new Vec<Signature>())).moved();
  }
  const iterator = pinned(ty.getCallSignatures().iter());
  const all = pinned(new Vec<Signature>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
  return all.moved();
}

/**
 * `getWellKnownSymbolPropertyOfType(type, wellKnownSymbolName, typeChecker)`: the property keyed by `Symbol[name]`, as
 * in `get_well_known_symbol_property_of_type(ty, "iterator")`.
 */
export function getWellKnownSymbolPropertyOfType(ty: Type, name: string): TsSymbol | null {
  const key = pinned(new Buf(3 + name.length));
  key.addShort(0x405f5fn, 3);
  key.addText(name);
  return ty.getProperty(key.bytes());
}

/** `isFalsyType(type)`: true if every value of the type is falsy. Doesn't handle unions. */
export function isFalsyType(ty: Type): boolean {
  if (isTypeFlagSet(ty, TYPE_FLAGS_UNDEFINED | TYPE_FLAGS_NULL | TYPE_FLAGS_VOID)) return true;
  if (ty.isLiteral()) {
    const literalValue = ty.value();
    if (literalValue !== null && literalValue.kind === LiteralValueKind.BigInt) {
      const base10 = literalValue.base10;
      return isText(base10, "0");
    }
    if (literalValue !== null && literalValue.kind === LiteralValueKind.String) return literalValue.value.length === 0;
    if (literalValue !== null && literalValue.kind === LiteralValueKind.Number) {
      const value = literalValue.value;
      return value === 0 || !rawEquals(value, value);
    }
    return false;
  }
  return isFalseLiteralType(ty);
}

/** `isThenableType(typeChecker, node, type)`: true if it has a `then` that can be called with a callback. */
export function isThenableType<U extends { locate(file: File): TsNode }>(node: U, ty: Type): boolean {
  const node2 = node.locate(ty.file);
  const iterator = pinned(unionConstituents(ty.getApparentType()).intoIter());
  for (let constituent = iterator.next(); constituent !== null; constituent = iterator.next()) {
    const then = constituent.getProperty(letters("then"));
    if (then === null) continue;
    const thenType = then.getTypeAtLocationTsNode(node2);
    const iterator2 = pinned(unionConstituents(thenType).intoIter());
    for (let subConstituent = iterator2.next(); subConstituent !== null; subConstituent = iterator2.next()) {
      const iterator = pinned(subConstituent.getCallSignatures().intoIter());
      for (let signature = iterator.next(); signature !== null; signature = iterator.next()) {
        const first = signature.parameters().first();
        if (first !== null && isCallback(first, node2)) return true;
      }
    }
  }
  return false;
}

/** `isThenableType(typeChecker, node, type)`: true if it has a `then` that can be called with a callback. */
export function isThenableType_TsNode(node: TsNode, ty: Type): boolean {
  const node2 = node.locate(ty.file);
  const iterator = pinned(unionConstituents(ty.getApparentType()).intoIter());
  for (let constituent = iterator.next(); constituent !== null; constituent = iterator.next()) {
    const then = constituent.getProperty(letters("then"));
    if (then === null) continue;
    const thenType = then.getTypeAtLocationTsNode(node2);
    const iterator2 = pinned(unionConstituents(thenType).intoIter());
    for (let subConstituent = iterator2.next(); subConstituent !== null; subConstituent = iterator2.next()) {
      const iterator = pinned(subConstituent.getCallSignatures().intoIter());
      for (let signature = iterator.next(); signature !== null; signature = iterator.next()) {
        const first = signature.parameters().first();
        if (first !== null && isCallback(first, node2)) return true;
      }
    }
  }
  return false;
}

/** `isThenableType(typeChecker, node)` */
export function isThenable(file: File, node: Expr): boolean {
  return isThenableType(node, node.locateForType(file).getTypeAtLocation());
}

function isCallback(param: TsSymbol, node: TsNode): boolean {
  let ty = param.getTypeAtLocationTsNode(node).getApparentType();
  if (param.valueDeclaration()?.hasDotDotDotToken() === true) {
    const element = ty.getNumberIndexType();
    if (element !== null) ty = element;
    else return false;
  }
  const iterator = pinned(unionConstituents(ty).iter());
  let found: boolean = false;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (!next.getCallSignatures().isEmpty()) {
      found = true;
      break;
    }
  }
  return found;
}

/** `isNumericPropertyName(name)`: `String(+name) === name` */
function isNumericPropertyName(name: Bytes): boolean {
  const number = fmtParseF64(name);
  if (number === null) {
    if (isText(name, "NaN") || isText(name, "Infinity") || isText(name, "-Infinity")) return true;
    return false;
  }
  const buffer = pinned(numberToString(number));
  return isSame(buffer.bytes(), name);
}

/** `isPropertyReadonlyInType(type, name, typeChecker)` */
export function isPropertyReadonlyInType(ty: Type, name: Bytes): boolean {
  if (!isSafeToRecurse(init())) return false;
  let seenProperty: boolean = false;
  let seenReadonlySignature: boolean = false;
  const iterator = pinned(unionConstituents(ty).intoIter());
  for (let subType = iterator.next(); subType !== null; subType = iterator.next()) {
    if (subType.getProperty(name) === null) {
      const number = isNumericPropertyName(name) ? subType.getIndexInfo(IndexKind.Number) : undefined;
      const indexInfo = number !== undefined ? number : null;
      const index = indexInfo ?? subType.getIndexInfo(IndexKind.String);
      if (index !== null && index.data.isReadonly) {
        if (seenProperty) return true;
        seenReadonlySignature = true;
      }
    } else {
      if (seenReadonlySignature || isReadonlyPropertyIntersection(subType, name)) return true;
      seenProperty = true;
    }
  }
  return false;
}

/** `/^(?:[1-9]\d*|0)$/` */
function isArrayIndex(name: Bytes): boolean {
  if (name.length === 1 && name[0] === ch("0")) return true;
  if (name.length >= 1 && name[0] >= ch("1") && name[0] <= ch("9")) {
    const rest = cut(name, 1);
    return rest.every(x => isAsciiDigit(x));
  }
  return false;
}

function isReadonlyPropertyFromMappedType(ty: Type, name: Bytes): boolean | null {
  const structure = ty.structure();
  if (structure.kind !== TypeStructureKind.Mapped) return null;
  const readonly = structure.readonly;
  // Upstream makes an exception for `/^__@[^@]+$/`, which hasn't matched any name since TypeScript 4
  // (`__@iterator@12`).
  if (readonly !== MappedModifier.None) return (readonly as MappedModifier) !== MappedModifier.Remove;
  const modifiersType = ty.getModifiersTypeFromMappedType();
  if (modifiersType === null) return null;
  return isPropertyReadonlyInType(modifiersType, name);
}

function isReadonlyPropertyIntersection(ty: Type, name: Bytes): boolean {
  const iterator = pinned(intersectionConstituents(ty).iter());
  let found: boolean = false;
  for (let constituent = iterator.next(); constituent !== null; constituent = iterator.next()) {
    let holds: boolean;
    block: {
      const prop = constituent.getProperty(name);
      if (prop === null) {
        holds = false;
        break block;
      }
      if (prop.hasFlags(SYMBOL_FLAGS_TRANSIENT)) {
        if (isArrayIndex(name)) {
          const target = constituent.tupleTarget();
          if (target !== null) {
            holds = target.readonly;
            break block;
          }
        }
        const isReadonly = isReadonlyPropertyFromMappedType(constituent, name);
        if (isReadonly !== null) {
          holds = isReadonly;
          break block;
        }
      }
      // Members of a namespace import.
      holds = prop.hasFlags(SYMBOL_FLAGS_VALUE_MODULE) || symbolHasReadonlyDeclaration(prop);
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** `symbolHasReadonlyDeclaration(symbol, typeChecker)` */
function symbolHasReadonlyDeclaration(symbol: TsSymbol): boolean {
  if ((symbol.flags() & SYMBOL_FLAGS_ACCESSOR) >>> 0 === SYMBOL_FLAGS_GET_ACCESSOR) return true;
  const file = symbol.file;
  const declarations = query(file, q => q.declarations(symbol.id));
  let found: boolean = false;
  for (const declaration of declarations) {
    const node = TsNode.of(file, declaration);
    let holds: boolean;
    if (node.hasModifier(MODIFIER_FLAGS_READONLY)) {
      holds = true;
    } else {
      switch (node.kind()) {
        case Kind.VariableDeclaration: {
          const parent = node.parent();
          holds = parent !== null && (parent.flags() & NODE_FLAGS_CONST) !== 0;
          break;
        }
        case Kind.CallExpression:
          holds = isReadonlyAssignmentDeclaration(node);
          break;
        case Kind.EnumMember:
          holds = true;
          break;
        case Kind.PropertyAssignment:
        case Kind.ShorthandPropertyAssignment:
          holds = isInConstContext(node);
          break;
        default:
          holds = false;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * `isBindableObjectDefinePropertyCall(node)`: the arguments of
 * `Object.defineProperty(entity.name, "name", descriptor)`.
 */
function argumentsOfDefinePropertyCall(node: TsNode): [TsNode, TsNode, TsNode] | null {
  const callee = node.expression();
  if (callee === null) return null;
  if (callee.kind() !== Kind.PropertyAccessExpression) return null;
  const name = callee.getName();
  if (name === null) return null;
  if (!isText(name.text(), "defineProperty")) return null;
  const expression = callee.expression();
  if (expression === null) return null;
  if (expression.kind() !== Kind.Identifier) return null;
  const calleeExpression = callee.expression();
  if (calleeExpression === null) return null;
  if (!isText(calleeExpression.text(), "Object")) return null;
  const children = query(node.file, q => q.nodeChildren(node.raw));
  let left = mappedList<Node, TsNode>(children, item => TsNode.new(node.file, node.raw.file, item)).all();
  let found: TsNode | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (item.eq(callee)) continue;
    found = item;
    break;
  }
  if (found === null) return null;
  let tsNode: TsNode | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (item.eq(callee)) continue;
    tsNode = item;
    break;
  }
  if (tsNode === null) return null;
  let tsNode3: TsNode | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (item.eq(callee)) continue;
    tsNode3 = item;
    break;
  }
  if (tsNode3 === null) return null;
  let tsNode5: TsNode | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (item.eq(callee)) continue;
    tsNode5 = item;
    break;
  }
  if (tsNode5 !== null) return null;
  const kind = tsNode.kind();
  const isName = kind === Kind.StringLiteral || kind === Kind.NumericLiteral || kind === Kind.NoSubstitutionTemplateLiteral;
  return isName && isEntityNameExpression(found) ? [found, tsNode, tsNode3] : null;
}

/** `isEntityNameExpression(node)` */
function isEntityNameExpression(node: TsNode): boolean {
  for (;;) {
    const kind = node.kind();
    if (kind === Kind.Identifier) return true;
    if (kind === Kind.PropertyAccessExpression) {
      const name = node.getName();
      if (name !== null && name.kind() === Kind.Identifier) {
        const object = node.expression();
        if (object !== null) node = object;
        else return false;
        continue;
      }
    }
    return false;
  }
}

function isReadonlyAssignmentDeclaration(node: TsNode): boolean {
  const tsNode = argumentsOfDefinePropertyCall(node);
  if (tsNode === null) return false;
  const descriptor = tsNode[2];
  const descriptorType = descriptor.getTypeAtLocation();
  if (descriptorType.getProperty(letters("value")) === null) return descriptorType.getProperty(letters("set")) === null;
  const writable = descriptorType.getProperty(letters("writable"));
  if (writable === null) return false;
  const valueDeclaration = writable.valueDeclaration();
  const assignment = valueDeclaration !== null && valueDeclaration.kind() === Kind.PropertyAssignment ? valueDeclaration : null;
  const initializer = assignment !== null ? assignment.initializer() : null;
  const writableType = initializer !== null ? initializer.getTypeAtLocation() : writable.getTypeAtLocationTsNode(descriptor);
  return isFalseLiteralType(writableType);
}

/** `isInConstContext(node, typeChecker)` */
function isInConstContext(node: TsNode): boolean {
  let current = node;
  for (;;) {
    const parent = current.parent();
    if (parent === null) return false;
    switch (parent.kind()) {
      case Kind.ArrayLiteralExpression:
      case Kind.ObjectLiteralExpression:
      case Kind.ParenthesizedExpression:
      case Kind.TemplateExpression:
        current = parent;
        break;
      case Kind.AsExpression:
      case Kind.TypeAssertionExpression: {
        // `isConstAssertionExpression`
        const children = query(parent.file, q => q.nodeChildren(parent.raw));
        const found = children.some(item => {
          const it = TsNode.new(parent.file, parent.raw.file, item);
          return it.kind() === Kind.TypeReference && isText(it.getSourceText(), "const");
        });
        return found;
      }
      case Kind.CallExpression: {
        const signature = parent.getResolvedSignature();
        if (signature === null) return false;
        const callee = parent.expression();
        const children = query(parent.file, q => q.nodeChildren(parent.raw));
        let index: usize | null = null;
        let count = 0;
        for (const item of children) {
          const child = TsNode.new(parent.file, parent.raw.file, item);
          if (!(!(callee !== null && callee.eq(child)) && !kindIsTypeNode(child.kind()))) continue;
          if (child.eq(current)) {
            index = count;
            break;
          }
          count++;
        }
        if (index === null) return false;
        const parameter = signature.parameters().get(index);
        if (parameter === null) return false;
        const property = parameter.getType().getProperties().get(index);
        if (property === null) return false;
        return (property.checkFlags() & CHECK_FLAGS_READONLY) !== 0;
      }
      case Kind.PrefixUnaryExpression: {
        if (current.kind() !== Kind.NumericLiteral) return false;
        const text = parent.getSourceText();
        if (!(text.length > 0 && (text[0] === 45 || text[0] === 43)) || (1 < text.length && (text[1] === 45 || text[1] === 43)))
          return false;
        current = parent;
        break;
      }
      case Kind.PropertyAssignment: {
        if (parent.initializer()?.eq(current) !== true) return false;
        const literal = parent.parent();
        if (literal !== null) current = literal;
        else return false;
        break;
      }
      case Kind.ShorthandPropertyAssignment: {
        const literal = parent.parent();
        if (literal !== null) current = literal;
        else return false;
        break;
      }
      default:
        return false;
    }
  }
}
