"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiLetter, isText, startsWithText } from "../../../rust/bytes.ts";
import { failureOf, holdsFor, unreachable } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, isSameSlice, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { astAllocVec, astAllocVecFromSlice_U8 } from "../../bun-alloc/index.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { OfMaybeTypes, OfU32AndInstructionId } from "../../common/manuals.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  type CompilerDiagnosticDetail,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
} from "../diagnostics/index.ts";
import { type Environment, isHookName } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  ArrayPatternElementKind,
  type BasicBlock,
  BinaryOperator,
  type FunctionId,
  type HirFunction,
  type Identifier,
  type IdentifierId,
  IdentifierNameKind,
  type Instruction,
  type InstructionId,
  InstructionKind,
  InstructionValueKind,
  JsxAttributeKind,
  type NonLocalBinding,
  ObjectPropertyKeyKind,
  ObjectPropertyOrSpreadKind,
  ParamPatternKind,
  PatternKind,
  type Place,
  type PropertyLiteral,
  PropertyLiteralKind,
  type PropertyNameKind,
  PropertyNameKindTag,
  ReactFunctionType,
  TerminalKind,
  type Type,
  TypeCase,
  type TypeId,
  clonePropertyNameKind,
  cloneType,
} from "../hir/index.ts";
import {
  BUILT_IN_ARRAY_ID,
  BUILT_IN_FUNCTION_ID,
  BUILT_IN_JSX_ID,
  BUILT_IN_MIXED_READONLY_ID,
  BUILT_IN_OBJECT_ID,
  BUILT_IN_PROPS_ID,
  BUILT_IN_REF_VALUE_ID,
  BUILT_IN_SET_STATE_ID,
  BUILT_IN_USE_REF_ID,
  type ShapeRegistry,
} from "../hir/object-shape.ts";
import { lvalues, operands } from "../hir/visitors.ts";
import { nestedTooDeeply } from "../lowering/index.ts";
import { placeholderFunction } from "../ssa/enter-ssa.ts";

const INDEX_STRINGS: Lasting<Bytes[]> = [
  letters("0"),
  letters("1"),
  letters("2"),
  letters("3"),
  letters("4"),
  letters("5"),
  letters("6"),
  letters("7"),
  letters("8"),
  letters("9"),
  letters("10"),
  letters("11"),
  letters("12"),
  letters("13"),
  letters("14"),
  letters("15"),
  letters("16"),
  letters("17"),
  letters("18"),
  letters("19"),
  letters("20"),
  letters("21"),
  letters("22"),
  letters("23"),
  letters("24"),
  letters("25"),
  letters("26"),
  letters("27"),
  letters("28"),
  letters("29"),
  letters("30"),
  letters("31"),
];

const INDEX_STRINGS_AT_HAND: Inline<Lasting<Bytes[]>, 32> = INDEX_STRINGS.slice();

export function inferTypes(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const { enableTreatRefLikeIdentifiersAsRefs, enableTreatSetIdentifiersAsStateSetters } = env.config;
  // Pre-compute custom hook type for property resolution fallback
  const customHookType = env.getCustomHookTypeOpt();
  const unifier = pinned(
    Unifier.new(enableTreatRefLikeIdentifiersAsRefs, customHookType, enableTreatSetIdentifiersAsStateSetters, env.stack),
  );
  const generated = failureOf(() => generate(func, env, unifier), ThrownCompilerDiagnostic);
  const why = unifier.gaveUp();
  if (why !== null) throw new ThrownCompilerDiagnostic(why);
  if (generated instanceof ThrownCompilerDiagnostic) throw generated;
  const apply = pinned(new Apply(env.identifiers.all(), env.types.all(), unifier, /* resolved */ IdBitSet.withIds(env.types.length)));
  apply.function(func, env.functions.all());
  const unifierWhy = unifier.gaveUp();
  if (unifierWhy !== null) throw new ThrownCompilerDiagnostic(unifierWhy);
}

/** Get the type for an identifier as a TypeVar referencing its type slot. */
function getType(id: IdentifierId, identifiers: Lasting<Identifier[]>): Type {
  "use inline";
  const typeId = identifiers[id].type_;
  return { kind: TypeCase.TypeVar, id: typeId };
}

/** Allocate a new TypeVar in the types arena (standalone, no &mut Environment needed). */
function makeType(types: Pinned<Vec<Type>>): Type {
  "use inline";
  const id = types.length;
  types.push({ kind: TypeCase.TypeVar, id });
  return { kind: TypeCase.TypeVar, id };
}

/** Pre-resolve LoadGlobal types for a single function's instructions. */
function preResolveGlobals(
  func: Pinned<HirFunction>,
  functionKey: u32,
  env: Pinned<Environment>,
  globalTypes: Pinned<HashMap<[u32, InstructionId], Type, typeof OfU32AndInstructionId>>,
): void {
  for (const part of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of part.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.LoadGlobal) {
        const globalType = resolveLoadGlobalType(env, x.binding, x.loc);
        if (globalType !== null) globalTypes.insert([functionKey, instrId], globalType);
      }
    }
  }
}

/**
 * Resolve the type for a LoadGlobal binding.
 *
 * `hir_builder::resolveIdentifier` classifies `Sk::Import` symbols whose
 * `namespaceAlias` is not yet populated as `Global { name }`, and true
 * module-scope declarations as `ModuleLocal { name }`. This lets
 * `Environment.getGlobalDeclaration` consult the React-API table only for
 * the former; a module-local `function useState() {…}` that shadows the
 * React import must resolve to the generic custom-hook type, not
 * `BuiltInUseState`.
 */
function resolveLoadGlobalType(env: Pinned<Environment>, binding: NonLocalBinding, loc: SourceLocation | null): Type | null {
  "use inline";
  let result: Type | null | undefined;
  try {
    result = env.getGlobalDeclaration(binding, loc);
  } catch (e) {
    if (!(e instanceof ThrownCompilerError)) throw e;
    result = undefined;
  }
  return result !== undefined ? result : null;
}

/** Recursively pre-resolve LoadGlobal types for an inner function and its children. */
function preResolveGlobalsRecursive(
  funcId: FunctionId,
  env: Pinned<Environment>,
  globalTypes: Pinned<HashMap<[u32, InstructionId], Type, typeof OfU32AndInstructionId>>,
): void {
  if (!env.hasStack()) return;
  // Collect LoadGlobal bindings and child function IDs in one pass to avoid
  // borrow conflicts (we need &env.functions to read, then &mut env for
  // get_global_declaration).
  const inner = env.functions.room[funcId];
  const loadGlobals = pinned(new Vec<[u32, NonLocalBinding, SourceLocation | null]>());
  const childFuncIds = pinned(new Vec<u32>());
  for (const block of inner.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of block.instructions.all()) {
      const instr = inner.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.LoadGlobal) {
        loadGlobals.push([instrId, x.binding, x.loc]);
      } else if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        const fid = x.loweredFunc.func;
        childFuncIds.push(fid);
      }
    }
  }
  // Now resolve globals (no longer borrowing env.functions)
  const nonLocalBindings = loadGlobals.all();
  for (const [instrId, binding, loc] of nonLocalBindings) {
    const globalType = resolveLoadGlobalType(env, binding, loc);
    if (globalType !== null) globalTypes.insert([funcId, instrId], globalType);
  }
  // Recurse into child functions
  for (const childId of childFuncIds.all()) preResolveGlobalsRecursive(childId, env, globalTypes);
}

function isPrimitiveBinaryOp(op: BinaryOperator): boolean {
  switch (op) {
    case BinaryOperator.Add:
    case BinaryOperator.Subtract:
    case BinaryOperator.Divide:
    case BinaryOperator.Modulo:
    case BinaryOperator.Multiply:
    case BinaryOperator.Exponent:
    case BinaryOperator.BitwiseAnd:
    case BinaryOperator.BitwiseOr:
    case BinaryOperator.ShiftRight:
    case BinaryOperator.ShiftLeft:
    case BinaryOperator.BitwiseXor:
    case BinaryOperator.GreaterThan:
    case BinaryOperator.LessThan:
    case BinaryOperator.GreaterEqual:
    case BinaryOperator.LessEqual:
      return true;
    default:
      return false;
  }
}

/** `PropertyNameKind`, borrowed, without the type of a computed name. */
const enum PropertyNameTag {
  Literal,
  Computed,
}
type PropertyName =
  { readonly kind: PropertyNameTag.Literal; readonly value: PropertyLiteral } | { readonly kind: PropertyNameTag.Computed };

function propertyNameFrom(name: PropertyNameKind): PropertyName {
  "use inline";
  if (name.kind === PropertyNameKindTag.Literal) return { kind: PropertyNameTag.Literal, value: name.value };
  return { kind: PropertyNameTag.Computed };
}

/**
 * Resolve a property type from the shapes registry.
 * If `customHookType` is provided and the property name looks like a hook,
 * it will be used as a fallback when no matching property is found (matching
 * TS `getPropertyType` behavior).
 */
function resolvePropertyType(
  shapes: Pinned<ShapeRegistry>,
  resolvedObject: Type,
  propertyName: PropertyName,
  customHookType: Type | null,
): Type | null {
  if (!(resolvedObject.kind === TypeCase.Object || resolvedObject.kind === TypeCase.Function)) {
    // No shape, but if property name is hook-like, return hook type
    if (customHookType !== null) {
      if (propertyName.kind === PropertyNameTag.Literal && propertyName.value.kind === PropertyLiteralKind.String) {
        if (isHookName(propertyName.value.value)) return cloneType(customHookType);
      }
    }
    return null;
  }
  const shapeId = resolvedObject.shapeId;
  if (shapeId === null) {
    // Object/Function with no shapeId: TS getPropertyType falls through
    // to hook-name check, TS getFallthroughPropertyType returns null
    if (propertyName.kind === PropertyNameTag.Literal && propertyName.value.kind === PropertyLiteralKind.String) {
      if (isHookName(propertyName.value.value)) return customHookType !== null ? cloneType(customHookType) : null;
    }
    return null;
  }
  const shape = shapes.get(shapeId);
  if (shape === null) return null;
  if (propertyName.kind === PropertyNameTag.Literal) {
    const value = propertyName.value;
    if (value.kind === PropertyLiteralKind.String) {
      const s = value.value;
      // Shape registry keys are `&'static str` (all ASCII); a property
      // name that is not valid UTF-8 cannot match any registry key, so
      // fall through to the `"*"` / hook-name fallback in that case.
      // Hook-name fallback: if property is not found in shape but looks
      // like a hook name, return the custom hook type
      const type2: Type | null = isUtf8(s) ? shape.properties.get(latin1(s)) : null;
      const type3: Type | null = type2 !== null ? type2 : shape.properties.get("*");
      return type3 !== null ? cloneType(type3) : isHookName(s) ? (customHookType !== null ? cloneType(customHookType) : null) : null;
    }
    const finish = shape.properties.lookUp("*");
    return finish !== undefined ? cloneType(finish) : null;
  }
  const finish = shape.properties.lookUp("*");
  return finish !== undefined ? cloneType(finish) : null;
}

/**
 * Check if a property access looks like a ref pattern (e.g. `ref.current`, `fooRef.current`).
 * Matches TS `isRefLikeName` in InferTypes.ts.
 */
function isRefLikeName(objectName: Bytes, propertyName: PropertyName): boolean {
  "use inline";
  const isCurrent =
    propertyName.kind === PropertyNameTag.Literal &&
    propertyName.value.kind === PropertyLiteralKind.String &&
    isText(propertyName.value.value, "current");
  return isCurrent && isRefLikeObjectName(objectName);
}

function isRefLikeObjectName(objectName: Bytes): boolean {
  // Match TS regex: /^(?:[a-zA-Z$_][a-zA-Z$_0-9]*)Ref$|^ref$/
  // "Ref" alone does NOT match — requires at least one character before "Ref"
  // (e.g., "fooRef", "aRef" match, but bare "Ref" does not).
  if (isText(objectName, "ref")) return true;
  return (
    objectName.length > 3 &&
    endsWithText(objectName, "Ref") &&
    objectName.length > 0 &&
    holdsFor(objectName[0], c => isAsciiLetter(c) || c === ch("$") || c === ch("_"))
  );
}

/**
 * Type equality matching TS `typeEquals`.
 *
 * Note: Function equality only compares return types (matching TS `funcTypeEquals`
 * which ignores `shapeId` and `isConstructor`). Phi equality always returns false
 * because the TS `phiTypeEquals` has a bug where `return false` is outside the
 * `if` block, so it unconditionally returns false.
 */
function typeEquals(a: Type, b: Type): boolean {
  for (;;) {
    switch (a.kind) {
      case TypeCase.TypeVar:
        if (b.kind === TypeCase.TypeVar) {
          const idA = a.id;
          const idB = b.id;
          return idA === idB;
        }
        break;
      case TypeCase.Primitive:
        if (b.kind === TypeCase.Primitive) return true;
        break;
      case TypeCase.Poly:
        if (b.kind === TypeCase.Poly) return true;
        break;
      case TypeCase.ObjectMethod:
        if (b.kind === TypeCase.ObjectMethod) return true;
        break;
      case TypeCase.Object:
        if (b.kind === TypeCase.Object) return a.shapeId === b.shapeId;
        break;
      case TypeCase.Function:
        if (b.kind === TypeCase.Function) {
          const ra = a.returnType;
          const rb = b.returnType;
          a = ra.value;
          b = rb.value;
          continue;
        }
        break;
    }
    return false;
  }
}

/** Only a name that is told from others: `getName` is asked for nothing else. */
function setName(names: Pinned<IdMap<IdentifierId, Bytes>>, id: IdentifierId, source: Pinned<Identifier>, unifier: Pinned<Unifier>): void {
  const name = source.name;
  if (name !== null && name.kind === IdentifierNameKind.Named) {
    const name2 = name.value;
    if (
      (unifier.enableTreatRefLikeIdentifiersAsRefs && isRefLikeObjectName(name2)) ||
      (unifier.enableTreatSetIdentifiersAsStateSetters && startsWithText(name2, "set"))
    ) {
      names.insert(id, name2);
    }
  }
}

function getName(names: Pinned<IdMap<IdentifierId, Bytes>>, id: IdentifierId): Bytes {
  return names.get(id) ?? NOTHING;
}

/**
 * Array-destructure index → property key. Static table covers every index a
 * shape registry can name (only `"0"`/`"1"` exist today); larger indices are
 * arena-allocated so the lookup string is preserved exactly.
 */
function indexPropertyLiteral(i: usize): PropertyLiteral {
  if (i < 32) {
    const s = INDEX_STRINGS_AT_HAND[i];
    return { kind: PropertyLiteralKind.String, value: s };
  }
  const buf = zeros(20);
  let n: usize = i;
  let pos: usize = 20;
  while (n > 0) {
    pos--;
    buf[pos] = ch("0") + (n % 10);
    n = Math.trunc(n / 10);
  }
  const buffer = pinned(astAllocVecFromSlice_U8(cut(buf, pos, 20)));
  return { kind: PropertyLiteralKind.String, value: buffer.bytes() };
}

/**
 * Generate type equations from a top-level function.
 *
 * Takes `&mut Environment` for convenience. Inner functions use
 * `generateForFunctionId` with split borrows instead, because the
 * take/replace pattern on `env.functions` requires separate `&mut` access
 * to different fields.
 */
function generate(func: Pinned<HirFunction>, env: Pinned<Environment>, unifier: Pinned<Unifier>): void {
  // Component params
  if (func.fnType === ReactFunctionType.Component) {
    if (func.params.length > 0) {
      const first = func.params.room[0];
      if (first.kind === ParamPatternKind.Place) {
        const place = first.value;
        const ty = getType(place.identifier, env.identifiers.all());
        unifier.unify(ty, { kind: TypeCase.Object, shapeId: BUILT_IN_PROPS_ID }, env.shapes);
      }
    }
    if (1 < func.params.length) {
      const second = func.params.room[1];
      if (second.kind === ParamPatternKind.Place) {
        const place = second.value;
        const ty = getType(place.identifier, env.identifiers.all());
        unifier.unify(ty, { kind: TypeCase.Object, shapeId: BUILT_IN_USE_REF_ID }, env.shapes);
      }
    }
  }
  // Pre-resolve LoadGlobal types for all functions (outer + inner). We do
  // this before the instruction loop because get_global_declaration needs
  // &mut env, but generate_instruction_types takes split borrows on env fields.
  // The key is (function_key, InstructionId) where function_key is u32::MAX
  // for the outer function and FunctionId.0 for inner functions.
  const globalTypes = pinned(HashMap.default2<[u32, InstructionId], Type, typeof OfU32AndInstructionId>(OfU32AndInstructionId));
  preResolveGlobals(func, 0xffffffff, env, globalTypes);
  // Also pre-resolve inner functions recursively
  for (const part of func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    for (const instrId of part.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
        const funcId = x.loweredFunc.func;
        preResolveGlobalsRecursive(funcId, env, globalTypes);
      }
    }
  }
  const names = pinned(IdMap.new<Bytes>());
  const returnTypes = pinned(astAllocVec<Type>());
  const keys = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(keys.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    // Phis
    for (const phi of block.phis.all()) {
      const left = getType(phi.place.identifier, env.identifiers.all());
      const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
      const vec2 = pinned(new Vec<Type>());
      vec2.reserve(entriesValues.length);
      for (const entriesValue of entriesValues) vec2.push(getType(entriesValue.identifier, env.identifiers.all()));
      const operands = vec2.all();
      unifier.unify(left, { kind: TypeCase.Phi, operands }, env.shapes);
    }
    // Instructions — use split borrows: &env.identifiers, &env.shapes
    // are immutable, while &mut env.types and &mut env.functions are mutable.
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      generateInstructionTypes(
        instr,
        instrId,
        0xffffffff,
        env.identifiers.all(),
        env.types,
        env.functions,
        names,
        globalTypes,
        env.shapes,
        unifier,
      );
    }
    // Return terminals
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Return) returnTypes.push(getType(terminal.value.identifier, env.identifiers.all()));
  }
  // Unify return types
  const returnsType = getType(func.returns.identifier, env.identifiers.all());
  if (returnTypes.length > 1) {
    unifier.unify(returnsType, { kind: TypeCase.Phi, operands: vecOf(returnTypes.all().map(x => cloneType(x))).all() }, env.shapes);
  } else if (returnTypes.length === 1) {
    returnTypes.all();
    const returnTypesTypes = returnTypes.all();
    if (0 >= returnTypesTypes.length) unreachable();
    unifier.unify(returnsType, returnTypesTypes[0], env.shapes);
  }
}

/** Recursively generate equations for an inner function (accessed via FunctionId). */
function generateForFunctionId(
  funcId: FunctionId,
  identifiers: Lasting<Identifier[]>,
  types: Pinned<Vec<Type>>,
  functions: Pinned<Vec<Pinned<HirFunction>>>,
  globalTypes: Pinned<HashMap<[u32, InstructionId], Type, typeof OfU32AndInstructionId>>,
  shapes: Pinned<ShapeRegistry>,
  unifier: Pinned<Unifier>,
): void {
  const why = unifier.gaveUp();
  if (why !== null) throw new ThrownCompilerDiagnostic(why);
  // Take the function out temporarily to avoid borrow conflicts
  const inner = functions.room[funcId];
  functions.room[funcId] = placeholderFunction();
  // Process params for component inner functions
  if (inner.fnType === ReactFunctionType.Component) {
    if (inner.params.length > 0) {
      const first = inner.params.room[0];
      if (first.kind === ParamPatternKind.Place) {
        const place = first.value;
        const ty = getType(place.identifier, identifiers);
        unifier.unify(ty, { kind: TypeCase.Object, shapeId: BUILT_IN_PROPS_ID }, shapes);
      }
    }
    if (1 < inner.params.length) {
      const second = inner.params.room[1];
      if (second.kind === ParamPatternKind.Place) {
        const place = second.value;
        const ty = getType(place.identifier, identifiers);
        unifier.unify(ty, { kind: TypeCase.Object, shapeId: BUILT_IN_USE_REF_ID }, shapes);
      }
    }
  }
  // TS creates a fresh `names` Map per recursive `generate` call, so inner
  // functions don't inherit or pollute the outer function's name mappings.
  const innerNames = pinned(IdMap.new<Bytes>());
  const innerReturnTypes = pinned(astAllocVec<Type>());
  const all = inner.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = inner.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const block = entriesValues[i];
    for (const phi of block.phis.all()) {
      const left = getType(phi.place.identifier, identifiers);
      const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
      const vec2 = pinned(new Vec<Type>());
      vec2.reserve(entriesValues.length);
      for (const entriesValue of entriesValues) vec2.push(getType(entriesValue.identifier, identifiers));
      const operands = vec2.all();
      unifier.unify(left, { kind: TypeCase.Phi, operands }, shapes);
    }
    for (const instrId of block.instructions.all()) {
      const instr = inner.instructions.room[instrId];
      generateInstructionTypes(instr, instrId, funcId, identifiers, types, functions, innerNames, globalTypes, shapes, unifier);
    }
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Return) innerReturnTypes.push(getType(terminal.value.identifier, identifiers));
  }
  const returnsType = getType(inner.returns.identifier, identifiers);
  if (innerReturnTypes.length > 1) {
    unifier.unify(returnsType, { kind: TypeCase.Phi, operands: vecOf(innerReturnTypes.all().map(x => cloneType(x))).all() }, shapes);
  } else if (innerReturnTypes.length === 1) {
    innerReturnTypes.all();
    const innerReturnTypesTypes = innerReturnTypes.all();
    if (0 >= innerReturnTypesTypes.length) unreachable();
    unifier.unify(returnsType, innerReturnTypesTypes[0], shapes);
  }
  // Put the function back
  functions.room[funcId] = inner;
}

function generateInstructionTypes(
  instr: Pinned<Instruction>,
  instrId: InstructionId,
  functionKey: u32,
  identifiers: Lasting<Identifier[]>,
  types: Pinned<Vec<Type>>,
  functions: Pinned<Vec<Pinned<HirFunction>>>,
  names: Pinned<IdMap<IdentifierId, Bytes>>,
  globalTypes: Pinned<HashMap<[u32, InstructionId], Type, typeof OfU32AndInstructionId>>,
  shapes: Pinned<ShapeRegistry>,
  unifier: Pinned<Unifier>,
): void {
  const left = getType(instr.lvalue.identifier, identifiers);
  // No type equations for these
  // No type equations for StartMemoize itself
  const x = instr.value;
  let value: Pinned<Place>;
  let lvalue: Pinned<Place>;
  switch (x.kind) {
    case InstructionValueKind.TemplateLiteral:
    case InstructionValueKind.JSXText:
    case InstructionValueKind.Primitive:
      unifier.unify(left, { kind: TypeCase.Primitive }, shapes);
      return;
    case InstructionValueKind.UnaryExpression:
      unifier.unify(left, { kind: TypeCase.Primitive }, shapes);
      return;
    case InstructionValueKind.LoadLocal: {
      const place = x.place;
      setName(names, instr.lvalue.identifier, identifiers[place.identifier], unifier);
      const placeType = getType(place.identifier, identifiers);
      unifier.unify(left, placeType, shapes);
      return;
    }
    case InstructionValueKind.DeclareContext:
    case InstructionValueKind.LoadContext:
      return;
    case InstructionValueKind.StoreContext: {
      const { lvalue, value } = x;
      // Intentionally skip type inference for most context variables
      if (lvalue.kind === InstructionKind.Const) {
        const lvalueType = getType(lvalue.place.identifier, identifiers);
        const valueType = getType(value.identifier, identifiers);
        unifier.unify(lvalueType, valueType, shapes);
      }
      return;
    }
    case InstructionValueKind.StoreLocal: {
      const lvalue = x.lvalue;
      const valueType = getType(x.value.identifier, identifiers);
      unifier.unify(left, cloneType(valueType), shapes);
      const lvalueType = getType(lvalue.place.identifier, identifiers);
      unifier.unify(lvalueType, valueType, shapes);
      return;
    }
    case InstructionValueKind.StoreGlobal: {
      const valueType = getType(x.value.identifier, identifiers);
      unifier.unify(left, valueType, shapes);
      return;
    }
    case InstructionValueKind.BinaryExpression: {
      const { operator, left: binLeft, right: binRight } = x;
      if (isPrimitiveBinaryOp(operator)) {
        const leftOperandType = getType(binLeft.identifier, identifiers);
        unifier.unify(leftOperandType, { kind: TypeCase.Primitive }, shapes);
        const rightOperandType = getType(binRight.identifier, identifiers);
        unifier.unify(rightOperandType, { kind: TypeCase.Primitive }, shapes);
      }
      unifier.unify(left, { kind: TypeCase.Primitive }, shapes);
      return;
    }
    case InstructionValueKind.PostfixUpdate: {
      const { value: value2, lvalue: lvalue2 } = x;
      value = value2;
      lvalue = lvalue2;
      break;
    }
    case InstructionValueKind.PrefixUpdate: {
      const { value: value2, lvalue: lvalue2 } = x;
      value = value2;
      lvalue = lvalue2;
      break;
    }
    case InstructionValueKind.LoadGlobal: {
      // Type was pre-resolved in generate() via env.get_global_declaration()
      const globalType = globalTypes.lookUp([functionKey, instrId]);
      if (globalType !== undefined) {
        unifier.unify(left, cloneType(globalType), shapes);
      }
      return;
    }
    case InstructionValueKind.CallExpression: {
      const callee = x.callee;
      const returnType = makeType(types);
      let shapeId: string | null = null;
      if (unifier.enableTreatSetIdentifiersAsStateSetters) {
        const name = getName(names, callee.identifier);
        if (startsWithText(name, "set")) shapeId = BUILT_IN_SET_STATE_ID;
      }
      const calleeType = getType(callee.identifier, identifiers);
      unifier.unify(
        calleeType,
        { kind: TypeCase.Function, shapeId, returnType: boxed<Type>(cloneType(returnType)), isConstructor: false },
        shapes,
      );
      unifier.unify(left, returnType, shapes);
      return;
    }
    case InstructionValueKind.TaggedTemplateExpression: {
      const tag = x.tag;
      const returnType = makeType(types);
      const tagType = getType(tag.identifier, identifiers);
      unifier.unify(
        tagType,
        { kind: TypeCase.Function, shapeId: null, returnType: boxed<Type>(cloneType(returnType)), isConstructor: false },
        shapes,
      );
      unifier.unify(left, returnType, shapes);
      return;
    }
    case InstructionValueKind.ObjectExpression:
      for (const prop of x.properties.all()) {
        if (prop.kind === ObjectPropertyOrSpreadKind.Property) {
          const objProp = prop.value;
          const key = objProp.key;
          if (key.kind === ObjectPropertyKeyKind.Computed) {
            const nameType = getType(key.name.identifier, identifiers);
            unifier.unify(nameType, { kind: TypeCase.Primitive }, shapes);
          }
        }
      }
      unifier.unify(left, { kind: TypeCase.Object, shapeId: BUILT_IN_OBJECT_ID }, shapes);
      return;
    case InstructionValueKind.ArrayExpression:
      unifier.unify(left, { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID }, shapes);
      return;
    case InstructionValueKind.PropertyLoad: {
      const { object, property } = x;
      const objectType = getType(object.identifier, identifiers);
      const objectName = getName(names, object.identifier);
      unifier.unifyProperty(left, objectType, objectName, { kind: PropertyNameTag.Literal, value: property }, shapes);
      return;
    }
    case InstructionValueKind.ComputedLoad: {
      const object = x.object;
      const objectType = getType(object.identifier, identifiers);
      const objectName = getName(names, object.identifier);
      unifier.unifyProperty(left, objectType, objectName, { kind: PropertyNameTag.Computed }, shapes);
      return;
    }
    case InstructionValueKind.MethodCall: {
      const property = x.property;
      const returnType = makeType(types);
      const propType = getType(property.identifier, identifiers);
      unifier.unify(
        propType,
        { kind: TypeCase.Function, shapeId: null, returnType: boxed<Type>(cloneType(returnType)), isConstructor: false },
        shapes,
      );
      unifier.unify(left, returnType, shapes);
      return;
    }
    case InstructionValueKind.Destructure: {
      const { lvalue, value } = x;
      const pattern = lvalue.pattern;
      if (pattern.kind === PatternKind.Array) {
        const arrayPattern = pattern.value;
        const all = arrayPattern.items.all();
        for (let i = 0; i < all.length; i++) {
          const item = all[i];
          switch (item.kind) {
            case ArrayPatternElementKind.Place: {
              const place = item.value;
              const itemType = getType(place.identifier, identifiers);
              const valueType = getType(value.identifier, identifiers);
              const objectName = getName(names, value.identifier);
              unifier.unifyProperty(
                itemType,
                valueType,
                objectName,
                { kind: PropertyNameTag.Literal, value: indexPropertyLiteral(i) },
                shapes,
              );
              break;
            }
            case ArrayPatternElementKind.Spread: {
              const spread = item.value;
              const spreadType = getType(spread.place.identifier, identifiers);
              unifier.unify(spreadType, { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID }, shapes);
              break;
            }
            case ArrayPatternElementKind.Hole:
              continue;
          }
        }
      } else {
        const objectPattern = pattern.value;
        for (const prop of objectPattern.properties.all()) {
          if (prop.kind === ObjectPropertyOrSpreadKind.Property) {
            const objProp = prop.value;
            const key = objProp.key;
            if (key.kind === ObjectPropertyKeyKind.Identifier || key.kind === ObjectPropertyKeyKind.String) {
              const name = key.name;
              const propPlaceType = getType(objProp.place.identifier, identifiers);
              const valueType = getType(value.identifier, identifiers);
              const objectName = getName(names, value.identifier);
              unifier.unifyProperty(
                propPlaceType,
                valueType,
                objectName,
                { kind: PropertyNameTag.Literal, value: { kind: PropertyLiteralKind.String, value: name } },
                shapes,
              );
            }
          }
        }
      }
      return;
    }
    case InstructionValueKind.TypeCastExpression: {
      const valueType = getType(x.value.identifier, identifiers);
      unifier.unify(left, valueType, shapes);
      return;
    }
    case InstructionValueKind.PropertyDelete:
    case InstructionValueKind.ComputedDelete:
      unifier.unify(left, { kind: TypeCase.Primitive }, shapes);
      return;
    case InstructionValueKind.FunctionExpression: {
      const funcId = x.loweredFunc.func;
      // Recurse into inner function first
      generateForFunctionId(funcId, identifiers, types, functions, globalTypes, shapes, unifier);
      // Get the inner function's return type
      const innerFunc = functions.room[funcId];
      const innerReturnType = getType(innerFunc.returns.identifier, identifiers);
      unifier.unify(
        left,
        { kind: TypeCase.Function, shapeId: BUILT_IN_FUNCTION_ID, returnType: boxed<Type>(innerReturnType), isConstructor: false },
        shapes,
      );
      return;
    }
    case InstructionValueKind.NextPropertyOf:
      unifier.unify(left, { kind: TypeCase.Primitive }, shapes);
      return;
    case InstructionValueKind.ObjectMethod: {
      const funcId = x.loweredFunc.func;
      generateForFunctionId(funcId, identifiers, types, functions, globalTypes, shapes, unifier);
      unifier.unify(left, { kind: TypeCase.ObjectMethod }, shapes);
      return;
    }
    case InstructionValueKind.JsxExpression: {
      const props = x.props;
      if (unifier.enableTreatRefLikeIdentifiersAsRefs) {
        for (const prop of props.all()) {
          if (prop.kind === JsxAttributeKind.Attribute) {
            const { name, place } = prop;
            if (isText(name, "ref")) {
              const refType = getType(place.identifier, identifiers);
              unifier.unify(refType, { kind: TypeCase.Object, shapeId: BUILT_IN_USE_REF_ID }, shapes);
            }
          }
        }
      }
      unifier.unify(left, { kind: TypeCase.Object, shapeId: BUILT_IN_JSX_ID }, shapes);
      return;
    }
    case InstructionValueKind.JsxFragment:
      unifier.unify(left, { kind: TypeCase.Object, shapeId: BUILT_IN_JSX_ID }, shapes);
      return;
    case InstructionValueKind.NewExpression: {
      const callee = x.callee;
      const returnType = makeType(types);
      const calleeType = getType(callee.identifier, identifiers);
      unifier.unify(
        calleeType,
        { kind: TypeCase.Function, shapeId: null, returnType: boxed<Type>(cloneType(returnType)), isConstructor: true },
        shapes,
      );
      unifier.unify(left, returnType, shapes);
      return;
    }
    case InstructionValueKind.PropertyStore: {
      const { object, property } = x;
      const dummy = makeType(types);
      const objectType = getType(object.identifier, identifiers);
      const objectName = getName(names, object.identifier);
      unifier.unifyProperty(dummy, objectType, objectName, { kind: PropertyNameTag.Literal, value: property }, shapes);
      return;
    }
    case InstructionValueKind.DeclareLocal:
    case InstructionValueKind.RegExpLiteral:
    case InstructionValueKind.MetaProperty:
    case InstructionValueKind.ComputedStore:
    case InstructionValueKind.Await:
    case InstructionValueKind.GetIterator:
    case InstructionValueKind.IteratorNext:
    case InstructionValueKind.UnsupportedNode:
    case InstructionValueKind.Debugger:
    case InstructionValueKind.FinishMemoize:
    case InstructionValueKind.StartMemoize:
      return;
  }
  const valueType = getType(value.identifier, identifiers);
  unifier.unify(valueType, { kind: TypeCase.Primitive }, shapes);
  const lvalueType = getType(lvalue.identifier, identifiers);
  unifier.unify(lvalueType, { kind: TypeCase.Primitive }, shapes);
  unifier.unify(left, { kind: TypeCase.Primitive }, shapes);
}

class Apply implements Value {
  constructor(
    readonly identifiers: Lasting<Identifier[]>,
    readonly types: Lasting<Type[]>,
    readonly unifier: Pinned<Unifier>,
    /** `Unifier.get` of what it has returned is the same again. */
    readonly resolved: Inline<Pinned<IdBitSet<TypeId>>>,
  ) {}

  function(this: Pinned<Apply>, func: Pinned<HirFunction>, functions: Lasting<Pinned<HirFunction>[]>): void {
    if (!this.unifier.hasStack()) return;
    const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const count = Math.min(all.length, entriesValues.length);
    for (let i = 0; i < count; i++) {
      const block = entriesValues[i];
      // Phi places
      for (const phi of block.phis.all()) this.resolveIdentifier(phi.place.identifier);
      for (const instrId of block.instructions.all()) {
        const instr = func.instructions.room[instrId];
        // Instruction lvalue, and LValues from instruction values
        // (StoreLocal, StoreContext, DeclareLocal, DeclareContext, Destructure)
        const iterator = pinned(lvalues(instr));
        for (let place = iterator.next(); place !== null; place = iterator.next()) this.resolveIdentifier(place.identifier);
        // Operands, with the captured context variable places
        const iterator2 = pinned(operands(instr.value, functions));
        for (let place = iterator2.next(); place !== null; place = iterator2.next()) this.resolveIdentifier(place.identifier);
        // Recurse into inner functions
        const x = instr.value;
        if (x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod) {
          const funcId = x.loweredFunc.func;
          this.function(functions[funcId], functions);
        }
      }
    }
    // Resolve return type
    this.resolveIdentifier(func.returns.identifier);
  }

  resolveIdentifier(this: Pinned<Apply>, id: IdentifierId): void {
    const typeId = this.identifiers[id].type_;
    if (this.resolved.insert(typeId)) {
      const resolved = this.unifier.getIfChanged(this.types[typeId]);
      if (resolved !== null) this.types[typeId] = resolved;
    }
  }
}

class Unifier implements Value {
  constructor(
    readonly substitutions: Inline<Pinned<IdMap<TypeId, Type>>>,
    /** What `get` made of a phi since `substitutions` was last written. `null`: nothing in it had changed. */
    readonly resolved: Inline<Pinned<HashMap<Lasting<Type[]> | null, [Lasting<Type[]>, Lasting<Type[]> | null], typeof OfMaybeTypes>>>,
    readonly enableTreatRefLikeIdentifiersAsRefs: boolean,
    readonly enableTreatSetIdentifiersAsStateSetters: boolean,
    readonly customHookType: Type | null,
    readonly stack: StackCheck,
    public isOutOfStack: boolean,
  ) {}

  static new(
    enableTreatRefLikeIdentifiersAsRefs: boolean,
    customHookType: Type | null,
    enableTreatSetIdentifiersAsStateSetters: boolean,
    stack: StackCheck,
  ): Unifier {
    "use inline";
    return new Unifier(
      /* substitutions */ IdMap.new(),
      /* resolved */ HashMap.default2(OfMaybeTypes),
      enableTreatRefLikeIdentifiersAsRefs,
      enableTreatSetIdentifiersAsStateSetters,
      customHookType,
      stack,
      /* isOutOfStack */ false,
    );
  }

  /** As `Environment.hasStack`, whose fields `inferTypes` lends out one by one. */
  hasStack(this: Pinned<Unifier>): boolean {
    "use inline";
    if (!isSafeToRecurse(this.stack)) this.isOutOfStack = true;
    return !this.isOutOfStack;
  }

  substitute(this: Pinned<Unifier>, id: TypeId, ty: Type): void {
    this.substitutions.insert(id, ty);
    const resolved = this.resolved;
    if (resolved.rows.keys.length !== 0) resolved.clear();
  }

  /** Something was left out, and `inferTypes` fails. */
  gaveUp(this: Pinned<Unifier>): Pinned<CompilerDiagnostic> | null {
    "use inline";
    return !this.hasStack() ? nestedTooDeeply() : null;
  }

  unify(this: Pinned<Unifier>, tA: Type, tB: Type, shapes: Pinned<ShapeRegistry>): void {
    this.unifyImpl(tA, tB, shapes);
  }

  /** `unify` with a `Type.Property`. */
  unifyProperty(
    this: Pinned<Unifier>,
    tA: Type,
    objectType: Type,
    objectName: Bytes,
    propertyName: PropertyName,
    shapes: Pinned<ShapeRegistry>,
  ): void {
    // Check enableTreatRefLikeIdentifiersAsRefs
    if (this.enableTreatRefLikeIdentifiersAsRefs && isRefLikeName(objectName, propertyName)) {
      this.unifyImpl(cloneType(objectType), { kind: TypeCase.Object, shapeId: BUILT_IN_USE_REF_ID }, shapes);
      this.unifyImpl(tA, { kind: TypeCase.Object, shapeId: BUILT_IN_REF_VALUE_ID }, shapes);
      return;
    }
    // Resolve property type via the shapes registry
    const propertyType = resolvePropertyType(shapes, this.getOutermost(objectType), propertyName, this.customHookType);
    if (propertyType !== null) this.unifyImpl(tA, propertyType, shapes);
  }

  unifyImpl(this: Pinned<Unifier>, tA: Type, tB: Type, shapes: Pinned<ShapeRegistry>): void {
    // Handle Property in the RHS position
    if (tB.kind === TypeCase.Property) {
      const { objectType, objectName, propertyName } = tB;
      this.unifyProperty(tA, objectType.value, objectName, propertyNameFrom(propertyName), shapes);
      return;
    }
    if (tA.kind === TypeCase.TypeVar) {
      const id = tA.id;
      if (tB.kind === TypeCase.TypeVar && tB.id === id) return;
      const why = this.gaveUp();
      if (why !== null) throw new ThrownCompilerDiagnostic(why);
      this.bindVariableTo(id, tB, shapes);
      return;
    }
    if (typeEquals(tA, tB)) return;
    const why = this.gaveUp();
    if (why !== null) throw new ThrownCompilerDiagnostic(why);
    if (tB.kind === TypeCase.TypeVar) {
      this.bindVariableTo(tB.id, tA, shapes);
      return;
    }
    if (tA.kind === TypeCase.Function && tB.kind === TypeCase.Function) {
      const { returnType: retA, isConstructor: conA } = tA;
      const { returnType: retB, isConstructor: conB } = tB;
      if (conA === conB) this.unifyImpl(retA.value, retB.value, shapes);
    }
  }

  /** `ty` is not the variable. */
  bindVariableTo(this: Pinned<Unifier>, vId: TypeId, ty: Type, shapes: Pinned<ShapeRegistry>): void {
    if (ty.kind === TypeCase.Poly) return;
    const existing = this.substitutions.get(vId);
    if (existing !== null) {
      const type2 = ty as Type;
      if (
        existing.kind === TypeCase.TypeVar ||
        type2.kind === TypeCase.TypeVar ||
        type2.kind === TypeCase.Property ||
        (existing.kind === TypeCase.Function && type2.kind === TypeCase.Function)
      ) {
        const existing2 = cloneType(existing);
        this.unifyImpl(existing2, ty, shapes);
        // Ignore PolyType
        // `unifyImpl` has nothing to do with the others.
        return;
      }
      return;
    }
    const v: Type = { kind: TypeCase.TypeVar, id: vId };
    // What `unifyImpl` of the variable and `existing` comes to.
    for (;;) {
      if (ty.kind !== TypeCase.TypeVar) break;
      const tyId = ty.id;
      const existing = this.substitutions.get(tyId);
      if (existing === null) break;
      switch (existing.kind) {
        case TypeCase.TypeVar:
          if (existing.id === vId) return;
          break;
        case TypeCase.Poly:
          return;
        case TypeCase.Property: {
          const existing2 = cloneType(existing);
          this.unifyImpl(v, existing2, shapes);
          return;
        }
      }
      ty = cloneType(existing);
    }
    if (ty.kind === TypeCase.TypeVar) {
      // It is not bound and it is another: the variable does not occur in it.
      this.substitute(vId, ty);
      return;
    }
    const type2 = ty as Type;
    if (type2.kind === TypeCase.Phi) {
      const operands = type2.operands;
      if (operands.length === 0)
        throw new ThrownCompilerDiagnostic(
          new CompilerDiagnostic(
            ErrorCategory.Invariant,
            /* reason */ "there should be at least one operand",
            /* description */ null,
            /* details */ new Vec<CompilerDiagnosticDetail>(),
            /* suggestions */ null,
          ),
        );
      let candidateType: Type | null = null;
      for (const operand of operands) {
        const resolved = this.get(operand);
        const candidate = candidateType;
        if (candidate === null) {
          candidateType = resolved;
        } else if (!typeEquals(resolved, candidate)) {
          // else same type, continue
          const unionType = tryUnionTypes(resolved, candidate);
          if (unionType !== null) {
            candidateType = unionType as Type | null;
          } else {
            candidateType = null;
            break;
          }
        }
      }
      if (candidateType !== null) {
        this.unifyImpl(v, candidateType, shapes);
        return;
      }
    }
    if (this.occursCheck(v, ty)) {
      const type2: Type = ty;
      const room = pinned(HashMap.default2<Lasting<Type[]> | null, [Lasting<Type[]>, Lasting<Type[]>], typeof OfMaybeTypes>(OfMaybeTypes));
      const resolvedType: Type | null = this.tryResolveType(v, type2, room);
      if (resolvedType !== null) {
        this.substitute(vId, resolvedType);
        return;
      }
      throw new ThrownCompilerDiagnostic(
        new CompilerDiagnostic(
          ErrorCategory.Invariant,
          /* reason */ "cycle detected",
          /* description */ null,
          /* details */ new Vec<CompilerDiagnosticDetail>(),
          /* suggestions */ null,
        ),
      );
    }
    this.substitute(vId, ty);
  }

  /** `done`: what this made of each phi. What phis share comes from `get`, so that no type variable in it is bound. */
  tryResolveType(
    this: Pinned<Unifier>,
    v: Type,
    ty: Type,
    done: Pinned<HashMap<Lasting<Type[]> | null, [Lasting<Type[]>, Lasting<Type[]>], typeof OfMaybeTypes>>,
  ): Type | null {
    if (!this.hasStack()) return null;
    switch (ty.kind) {
      case TypeCase.Phi: {
        const operands = ty.operands;
        const doneIsSameSlice = done.lookUp(operands);
        if (doneIsSameSlice !== undefined) {
          const known = doneIsSameSlice[1];
          return { kind: TypeCase.Phi, operands: known };
        }
        const newOperands = pinned(roomy<Type>(operands.length));
        for (const operand of operands) {
          if (operand.kind === TypeCase.TypeVar) {
            const id = operand.id;
            if (v.kind === TypeCase.TypeVar) {
              const vId = v.id;
              // skip self-reference
              if (id === vId) continue;
            }
          }
          const resolved = this.tryResolveType(v, operand, done);
          if (resolved === null) return null;
          newOperands.push(resolved);
        }
        let isAsItWas = newOperands.length === operands.length;
        if (isAsItWas) {
          const all = newOperands.all();
          const count = Math.min(all.length, operands.length);
          isAsItWas = allFrom(0, count, i => isTheSame(all[i], operands[i]));
        }
        const newOperands2 = isAsItWas ? operands : newOperands.all();
        done.insert(operands, [operands, newOperands2]);
        return { kind: TypeCase.Phi, operands: newOperands2 };
      }
      case TypeCase.TypeVar: {
        const id = ty.id;
        const substitution = this.get(ty);
        if (!typeEquals(substitution, ty)) {
          const resolved = this.tryResolveType(v, substitution, done);
          if (resolved === null) return null;
          this.substitute(id, cloneType(resolved));
          return resolved;
        }
        return cloneType(ty);
      }
      case TypeCase.Property: {
        const { objectType, objectName, propertyName } = ty;
        const resolvedObj = this.get(objectType.value);
        const objectType2 = this.tryResolveType(v, resolvedObj, done);
        if (objectType2 === null) return null;
        return {
          kind: TypeCase.Property,
          objectType: boxed<Type>(objectType2),
          objectName,
          propertyName: clonePropertyNameKind(propertyName),
        };
      }
      case TypeCase.Function: {
        const { shapeId, returnType, isConstructor } = ty;
        const resolvedRet = this.get(returnType.value);
        const returnType2 = this.tryResolveType(v, resolvedRet, done);
        if (returnType2 === null) return null;
        return { kind: TypeCase.Function, shapeId, returnType: boxed<Type>(returnType2), isConstructor };
      }
      case TypeCase.ObjectMethod:
      case TypeCase.Object:
      case TypeCase.Primitive:
      case TypeCase.Poly:
        return cloneType(ty);
    }
  }

  /** Whether the type variable `v` occurs in another type. */
  occursCheck(this: Pinned<Unifier>, v: Type, ty: Type): boolean {
    if (ty.kind === TypeCase.Phi) {
      const operands = ty.operands;
      const seen = pinned(HashSet.default2<Lasting<Type[]> | null, typeof OfMaybeTypes>(OfMaybeTypes));
      const mayGoOn = this.hasStack();
      return mayGoOn && operands.some(x => this.occursIn(v, x, seen));
    }
    if (ty.kind === TypeCase.Function || ty.kind === TypeCase.TypeVar) {
      const seen = pinned(HashSet.default2<Lasting<Type[]> | null, typeof OfMaybeTypes>(OfMaybeTypes));
      return this.occursIn(v, ty, seen);
    }
    return false;
  }

  /** `seen`: the phis in which it does not occur, by the address of their operands. */
  occursIn(this: Pinned<Unifier>, v: Type, ty: Type, seen: Pinned<HashSet<Lasting<Type[]> | null, typeof OfMaybeTypes>>): boolean {
    if (typeEquals(v, ty)) return true;
    if (ty.kind === TypeCase.TypeVar) {
      const id = ty.id;
      const sub = this.substitutions.get(id);
      if (sub !== null) return this.hasStack() && this.occursIn(v, sub, seen);
    }
    if (ty.kind === TypeCase.Phi) {
      const operands = ty.operands;
      const mayGoOn = seen.insert(operands) && this.hasStack();
      return mayGoOn && operands.some(x => this.occursIn(v, x, seen));
    }
    if (ty.kind === TypeCase.Function) {
      const returnType = ty.returnType;
      return this.hasStack() && this.occursIn(v, returnType.value, seen);
    }
    return false;
  }

  /** `get`, but for what is inside the type. */
  getOutermost(this: Pinned<Unifier>, ty: Type): Type {
    "use inline";
    for (;;) {
      if (ty.kind !== TypeCase.TypeVar) break;
      const id = ty.id;
      const sub = this.substitutions.get(id);
      if (sub === null) break;
      ty = sub;
    }
    return ty;
  }

  get(this: Pinned<Unifier>, ty: Type): Type {
    const ty2 = this.getOutermost(ty);
    if (ty2.kind === TypeCase.Phi) {
      const operands = ty2.operands;
      const operandsIfChanged = this.getOperandsIfChanged(operands);
      return { kind: TypeCase.Phi, operands: operandsIfChanged !== null ? operandsIfChanged : operands };
    }
    if (ty2.kind === TypeCase.Function) {
      const { isConstructor, shapeId, returnType } = ty2;
      if (this.hasStack()) {
        const returnType2 = boxed(this.get(returnType.value));
        return { kind: TypeCase.Function, shapeId, returnType: returnType2, isConstructor };
      }
    }
    return cloneType(ty2);
  }

  /** `get`, or `null` where no type variable in it is bound. */
  getIfChanged(this: Pinned<Unifier>, ty: Type): Type | null {
    switch (ty.kind) {
      case TypeCase.TypeVar: {
        const id = ty.id;
        const type2 = this.substitutions.get(id);
        return type2 !== null ? this.get(type2) : null;
      }
      case TypeCase.Phi: {
        const operands = ty.operands;
        const operandsIfChanged = this.getOperandsIfChanged(operands);
        return operandsIfChanged !== null ? { kind: TypeCase.Phi, operands: operandsIfChanged } : null;
      }
      case TypeCase.Function: {
        const { isConstructor, shapeId, returnType } = ty;
        if (this.hasStack()) {
          const ifChanged = this.getIfChanged(returnType.value);
          return ifChanged !== null ? { kind: TypeCase.Function, shapeId, returnType: boxed<Type>(ifChanged), isConstructor } : null;
        }
        break;
      }
    }
    return null;
  }

  getOperandsIfChanged(this: Pinned<Unifier>, operands: Lasting<Type[]>): Lasting<Type[]> | null {
    const isSameSlice2 = this.resolved.lookUp(operands);
    if (isSameSlice2 !== undefined) {
      const known = isSameSlice2[1];
      return known;
    }
    if (!this.hasStack()) return null;
    let changed: Pinned<Vec<Type>> | null = null;
    let hasLeavesOnly: boolean = true;
    for (let index = 0; index < operands.length; index++) {
      const operand = operands[index];
      const ty = this.getIfChanged(operand);
      const type2 = ty ?? operand;
      const isLeaf = !(type2.kind === TypeCase.Phi || type2.kind === TypeCase.Function);
      hasLeavesOnly &&= isLeaf;
      if (ty !== null && changed === null) {
        const asTheyWere = pinned(roomy<Type>(operands.length));
        for (let i = 0; i < index; i++) asTheyWere.push(cloneType(operands[i]));
        changed = asTheyWere;
      }
      if (changed !== null) changed.push(ty ?? cloneType(operand));
    }
    const changed2 = changed !== null ? changed.all() : null;
    if (hasLeavesOnly) return changed2;
    const resolved = this.resolved;
    if (changed2 !== null) resolved.insert(changed2, [changed2, null]);
    resolved.insert(operands, [operands, changed2]);
    // To go through it again costs no more than to look it up.
    return changed2;
  }
}

/** The one is a copy of the other that shares what can be shared. */
function isTheSame(a: Type, b: Type): boolean {
  if (a.kind === TypeCase.Phi && b.kind === TypeCase.Phi) {
    const a2 = a.operands;
    const b2 = b.operands;
    return isSameSlice(a2, b2);
  }
  if (a.kind === TypeCase.Function || a.kind === TypeCase.Property) return false;
  return typeEquals(a, b);
}

function tryUnionTypes(ty: Type, ty2: Type): Type | null {
  let readonlyType: Type;
  let otherType: Type;
  if (ty.kind === TypeCase.Object && ty.shapeId === BUILT_IN_MIXED_READONLY_ID) {
    readonlyType = ty;
    otherType = ty2;
  } else {
    if (ty2.kind === TypeCase.Object && ty2.shapeId === BUILT_IN_MIXED_READONLY_ID) {
      readonlyType = ty2;
      otherType = ty;
    } else {
      return null;
    }
  }
  // Union(Primitive | MixedReadonly) = MixedReadonly
  // Union(Array | MixedReadonly) = Array
  if (otherType.kind === TypeCase.Primitive) return cloneType(readonlyType);
  const type2 = otherType as Type;
  if (type2.kind === TypeCase.Object && type2.shapeId === BUILT_IN_ARRAY_ID) return cloneType(otherType);
  return null;
}

// From src/react_compiler/typeinference/infer_types.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
