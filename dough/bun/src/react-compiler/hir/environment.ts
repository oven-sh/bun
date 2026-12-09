"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiAlphanumeric, isAsciiDigit, isAsciiUpper, isText, startsWithText, upper } from "../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import "../../ast/nodes.ts";
import { astAllocVec, astAllocVec2, astAllocVecWithCapacity_U8 } from "../../bun-alloc/index.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { OfBytes3, OfU32 } from "../../common/manuals.ts";
import { init, isSafeToRecurse, withAtMost } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter as SetIter } from "../../model/std/collections/hash/set.ts";
import {
  CompilerDiagnostic,
  CompilerError,
  CompilerErrorDetail,
  CompilerErrorOrDiagnosticKind,
  ErrorCategory,
  type SourceLocation,
  ThrownCompilerDiagnostic,
  ThrownCompilerError,
} from "../diagnostics/index.ts";
import { defaultModuleTypeProvider } from "./default-module-type-provider.ts";
import type { EnvironmentConfig, HookConfig } from "./environment-config.ts";
import { GlobalRegistry, baseShapes, getReanimatedModuleType, installTypeConfigWithErrors } from "./globals.ts";
import {
  type BlockId,
  type DeclarationId,
  Effect,
  type EvaluationOrder,
  type FunctionId,
  type HirFunction,
  Identifier,
  type IdentifierId,
  MutableRange,
  type NonLocalBinding,
  NonLocalKindTag,
  OfDeclarationId,
  type Place,
  ReactFunctionType,
  ReactiveScope,
  type ReactiveScopeDeclaration,
  type ReactiveScopeDependency,
  type ScopeId,
  type Type,
  TypeCase,
  type TypeId,
  cloneType,
  identifierNamePromoted,
  identifierNameValue,
} from "./index.ts";
import {
  BUILT_IN_MIXED_READONLY_ID,
  type FunctionSignature,
  HookKind,
  HookSignatureBuilder,
  ShapeRegistry,
  addHook,
  defaultMutatingHook as objectShapeDefaultMutatingHook,
  defaultNonmutatingHook as objectShapeDefaultNonmutatingHook,
} from "./object-shape.ts";
import { type TypeConfig, cloneTypeConfig } from "./type-config.ts";
import { arrayHashMapKeys, arrayHashMapValues } from "../index.ts";
import { nestedTooDeeply } from "../lowering/index.ts";
import { DEFAULT_THREAD_STACK_SIZE } from "../../threading/thread-pool.ts";

/**
 * A variable rename from lowering: the binding at `declarationStart` position
 * was renamed from `original` to `renamed`.
 */
export class BindingRename implements Value {}

/**
 * Output mode for the compiler, mirrored from the entrypoint's CompilerOutputMode.
 * Stored on Environment so pipeline passes can access it.
 */
export const enum OutputMode {
  Ssr,
  Client,
  Lint,
}

export class Environment implements Value {
  constructor(
    public nextBlockIdCounter: u32,
    public nextScopeIdCounter: u32,
    public nextMutableRangeIdCounter: u32,
    readonly identifiers: Inline<Pinned<Records<Identifier>>>,
    readonly types: Inline<Pinned<Vec<Type>>>,
    readonly scopes: Inline<Pinned<Records<ReactiveScope>>>,
    readonly functions: Inline<Pinned<Vec<Pinned<HirFunction>>>>,
    readonly errors: Inline<Pinned<CompilerError>>,
    /**
     * For what calls itself along the nesting of the source: `Environment.hasStack`.
     * It keeps to a thread's usual stack: a thread that has more has it for what cannot ask,
     * `Drop`, `Clone` and `==` of what was built.
     */
    readonly stack: StackCheck,
    public isOutOfStack: boolean,
    public fnType: ReactFunctionType,
    public outputMode: OutputMode,
    public code: Bytes | null,
    public filename: Bytes | null,
    public instrumentFnName: Bytes | null,
    public instrumentGatingName: Bytes | null,
    public hookGuardName: Bytes | null,
    readonly renames: Inline<Pinned<Vec<BindingRename>>>,
    readonly bindingNames: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes3>>>,
    /** The temporaries holding `X` of an `X.name` in the source. Not an alias of `X`, which is `this` in what it calls. */
    readonly importPropertyTargets: Inline<Pinned<HashSet<DeclarationId, typeof OfDeclarationId>>>,
    readonly hoistedIdentifiers: Inline<Pinned<HashSet<u32, typeof OfU32>>>,
    readonly validatePreserveExistingMemoizationGuarantees: boolean,
    readonly validateNoSetStateInRender: boolean,
    readonly enablePreserveExistingMemoizationGuarantees: boolean,
    readonly globals: Inline<Pinned<GlobalRegistry>>,
    readonly shapes: Inline<Pinned<ShapeRegistry>>,
    readonly moduleTypes: Inline<Pinned<HashMap<Bytes, Type | null, typeof OfBytes3>>>,
    readonly moduleTypeErrors: Inline<Pinned<HashMap<Bytes, Pinned<Vec<string>>, typeof OfBytes3>>>,
    readonly config: Inline<Pinned<EnvironmentConfig>>,
    public defaultNonmutatingHook: Type | null,
    public defaultMutatingHook: Type | null,
    readonly outlinedFunctions: Inline<Pinned<Vec<OutlinedFunctionEntry>>>,
    public uidKnownNames: Pinned<HashSet<Bytes, typeof OfBytes3>> | null,
  ) {}

  /**
   * Create a new Environment with the given configuration.
   *
   * Initializes the shape and global registries, registers custom hooks,
   * and sets up the module type cache.
   */
  static withConfig(config: Pinned<EnvironmentConfig>): Environment {
    const shapes = pinned(ShapeRegistry.withBase(baseShapes()));
    const globalRegistry = pinned(GlobalRegistry.withBase());
    // Register custom hooks from config
    const iterator = pinned(config.customHooks.iter<HookConfig, HookConfig>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [hookName, hook] = next;
      // Don't overwrite existing globals (matches TS invariant)
      if (globalRegistry.containsKey(hookName)) continue;
      const returnType: Type = hook.transitiveMixedData
        ? { kind: TypeCase.Object, shapeId: BUILT_IN_MIXED_READONLY_ID }
        : { kind: TypeCase.Poly };
      const hookType = addHook(
        shapes,
        new HookSignatureBuilder(
          /* positionalParams */ new Vec<Effect>(),
          /* restParam */ hook.effectKind,
          returnType,
          hook.valueKind,
          /* returnValueReason */ null,
          /* calleeEffect */ Effect.Read,
          HookKind.Custom,
          hook.noAlias,
          /* knownIncompatible */ null,
          /* aliasing */ null,
        ),
        null,
      );
      globalRegistry.insert_2(hookName, hookType);
    }
    // Register reanimated module type when enabled
    const moduleTypes = pinned(HashMap.default2<Bytes, Type | null, typeof OfBytes3>(OfBytes3));
    if (config.enableCustomTypeDefinitionForReanimated) {
      const reanimatedModuleType = getReanimatedModuleType(shapes);
      moduleTypes.insert_2(letters("react-native-reanimated"), reanimatedModuleType);
    }
    // The frames of these passes are no larger than rustc makes them, and some passes are cubic in the depth.
    const scopes = pinned(astAllocVec2<Pinned<ReactiveScope>>());
    const functions = pinned(astAllocVec<Pinned<HirFunction>>());
    const errors = pinned(CompilerError.new());
    const stack = withAtMost(init(), 0 + Math.trunc(DEFAULT_THREAD_STACK_SIZE / 2));
    const renames = pinned(astAllocVec<BindingRename>());
    const { validatePreserveExistingMemoizationGuarantees, validateNoSetStateInRender, enablePreserveExistingMemoizationGuarantees } =
      config;
    const outlinedFunctions = pinned(astAllocVec<OutlinedFunctionEntry>());
    return new Environment(
      /* nextBlockIdCounter */ 0,
      /* nextScopeIdCounter */ 0,
      /* nextMutableRangeIdCounter */ 0,
      /* identifiers */ new Records<Identifier>(),
      new Vec<Type>(),
      scopes.moved(),
      functions.moved(),
      errors.moved(),
      stack,
      /* isOutOfStack */ false,
      /* fnType */ ReactFunctionType.Other,
      OutputMode.Client,
      /* code */ null,
      /* filename */ null,
      /* instrumentFnName */ null,
      /* instrumentGatingName */ null,
      /* hookGuardName */ null,
      renames.moved(),
      /* bindingNames */ HashMap.default2(OfBytes3),
      /* importPropertyTargets */ HashSet.default2(OfDeclarationId),
      /* hoistedIdentifiers */ HashSet.default2(OfU32),
      validatePreserveExistingMemoizationGuarantees,
      validateNoSetStateInRender,
      enablePreserveExistingMemoizationGuarantees,
      /* globals */ globalRegistry.moved(),
      shapes.moved(),
      moduleTypes.moved(),
      /* moduleTypeErrors */ HashMap.default2(OfBytes3),
      config.moved(),
      /* defaultNonmutatingHook */ null,
      /* defaultMutatingHook */ null,
      outlinedFunctions.moved(),
      /* uidKnownNames */ null,
    );
  }

  /**
   * Whether the thread has the stack for one more level of the source. Once it had not, the
   * answer stays no: something was left out, and `lower` fails.
   */
  hasStack(this: Pinned<Environment>): boolean {
    "use inline";
    if (!isSafeToRecurse(this.stack)) this.isOutOfStack = true;
    return !this.isOutOfStack;
  }

  /** From such a pass. */
  ranOutOfStack(this: Pinned<Environment>): void {
    this.isOutOfStack = true;
  }

  /** Fails if a pass had not the stack to go on, and left something out. */
  stackHeld(this: Pinned<Environment>): void {
    "use inline";
    if (this.isOutOfStack) throw new ThrownCompilerError(CompilerError.from(nestedTooDeeply()));
  }

  nextBlockId(this: Pinned<Environment>): BlockId {
    "use inline";
    const id = this.nextBlockIdCounter;
    this.nextBlockIdCounter = (this.nextBlockIdCounter + 1) >>> 0;
    return id;
  }

  /**
   * Create a new MutableRange with a unique ID.
   * Use this when creating a logically new range (not copying an existing one).
   * To copy a range preserving its identity, use `.clone()` instead.
   */
  newMutableRange(this: Pinned<Environment>, start: EvaluationOrder, end: EvaluationOrder): MutableRange {
    "use inline";
    const id = this.nextMutableRangeIdCounter;
    this.nextMutableRangeIdCounter = (this.nextMutableRangeIdCounter + 1) >>> 0;
    return new MutableRange(id, start, end);
  }

  /**
   * Allocate a new Identifier in the arena with default values,
   * returns its IdentifierId.
   */
  nextIdentifierId(this: Pinned<Environment>): IdentifierId {
    const id = this.identifiers.length;
    const typeId = this.makeType();
    const mutableRange = pinned(this.newMutableRange(0, 0));
    this.identifiers.push(
      new Identifier(id, /* declarationId */ id, /* name */ null, mutableRange.moved(), /* scope */ null, typeId, /* loc */ null),
    );
    return id;
  }

  noteImportPropertyTarget(this: Pinned<Environment>, target: Pinned<Place>): void {
    "use inline";
    const id = this.identifiers.room[target.identifier].declarationId;
    this.importPropertyTargets.insert(id);
  }

  /** Name the temporary `#t<declaration id>` so it survives as a variable. */
  promoteTemporary(this: Pinned<Environment>, identifierId: IdentifierId): void {
    this.promoteTemporaryWithKind(identifierId, ch("t"));
  }

  /** `#T<declaration id>`: a JSX tag must start with a capital letter. */
  promoteTemporaryJsxTag(this: Pinned<Environment>, identifierId: IdentifierId): void {
    this.promoteTemporaryWithKind(identifierId, ch("T"));
  }

  promoteTemporaryWithKind(this: Pinned<Environment>, identifierId: IdentifierId, kind: u8): void {
    "use inline";
    const identifier = this.identifiers.room[identifierId];
    identifier.name = identifierNamePromoted(kind, identifier.declarationId);
  }

  /** Allocate a new ReactiveScope in the arena, returns its ScopeId. */
  nextScopeId(this: Pinned<Environment>): ScopeId {
    const id = this.nextScopeIdCounter;
    this.nextScopeIdCounter = (this.nextScopeIdCounter + 1) >>> 0;
    const range = pinned(this.newMutableRange(0, 0));
    this.scopes.push(
      new ReactiveScope(
        id,
        range.moved(),
        /* dependencies */ astAllocVec2<Pinned<ReactiveScopeDependency>>(),
        /* declarations */ astAllocVec<[IdentifierId, ReactiveScopeDeclaration]>(),
        /* reassignments */ astAllocVec<IdentifierId>(),
        /* earlyReturnValue */ null,
        /* merged */ astAllocVec<ScopeId>(),
      ),
    );
    return id;
  }

  /** Allocate a new Type in the arena, returns its TypeId. */
  nextTypeId(this: Pinned<Environment>): TypeId {
    "use inline";
    const id = this.types.length;
    this.types.push({ kind: TypeCase.TypeVar, id });
    return id;
  }

  /** Allocate a new Type (TypeVar) in the arena, returns its TypeId. */
  makeType(this: Pinned<Environment>): TypeId {
    "use inline";
    return this.nextTypeId();
  }

  addFunction(this: Pinned<Environment>, func: Pinned<HirFunction>): FunctionId {
    "use inline";
    const id = this.functions.length;
    this.functions.push(func);
    return id;
  }

  recordError(this: Pinned<Environment>, detail: CompilerErrorDetail): void {
    if (detail.category === ErrorCategory.Invariant) {
      const detailClone = detail.clone();
      this.errors.pushErrorDetail(detail);
      const err = pinned(CompilerError.new());
      err.pushErrorDetail(detailClone);
      throw new ThrownCompilerError(err);
    }
    this.errors.pushErrorDetail(detail);
  }

  recordDiagnostic(this: Pinned<Environment>, diagnostic: Pinned<CompilerDiagnostic>): void {
    "use inline";
    this.errors.pushDiagnostic(diagnostic);
  }

  hasErrors(this: Pinned<Environment>): boolean {
    return this.errors.hasAnyErrors();
  }

  /**
   * Check if any recorded errors have Invariant category.
   * In TS, Invariant errors throw immediately from recordError(),
   * which aborts the current operation.
   */
  hasInvariantErrors(this: Pinned<Environment>): boolean {
    return this.errors.hasInvariantErrors();
  }

  takeErrors(this: Pinned<Environment>): CompilerError {
    "use inline";
    const errors = pinned(this.errors.moved());
    this.errors.become(CompilerError.default());
    // Mark as not thrown — these are accumulated errors returned at the end
    // of the pipeline, not errors thrown by a pass.
    errors.isThrown = false;
    return errors.moved();
  }

  /**
   * Take only the Invariant errors, leaving non-Invariant errors in place.
   * In TS, Invariant errors throw as a separate CompilerError, so only
   * the Invariant error is surfaced.
   */
  takeInvariantErrors(this: Pinned<Environment>): CompilerError {
    const invariant = pinned(CompilerError.new());
    const remaining = pinned(CompilerError.new());
    const old = pinned(this.errors.moved());
    this.errors.become(CompilerError.default());
    for (const detail of old.details.all()) {
      const isInvariant =
        detail.kind === CompilerErrorOrDiagnosticKind.Diagnostic
          ? detail.value.category === ErrorCategory.Invariant
          : detail.value.category === ErrorCategory.Invariant;
      if (isInvariant) invariant.details.push(detail);
      else remaining.details.push(detail);
    }
    this.errors.become(remaining);
    return invariant.moved();
  }

  /** Check if a binding has been hoisted (via DeclareContext) already. */
  isHoistedIdentifier(this: Pinned<Environment>, bindingId: u32): boolean {
    return this.hoistedIdentifiers.has(bindingId);
  }

  /** Mark a binding as hoisted. */
  addHoistedIdentifier(this: Pinned<Environment>, bindingId: u32): void {
    this.hoistedIdentifiers.insert(bindingId);
  }

  /**
   * Resolve a non-local binding to its type. Ported from TS `getGlobalDeclaration`.
   *
   * The `loc` parameter is used for error diagnostics when validating module type
   * configurations. Pass `null` if no source location is available.
   */
  getGlobalDeclaration(this: Pinned<Environment>, binding: NonLocalBinding, loc: SourceLocation | null): Type | null {
    const kind = binding.kind;
    let name: Bytes;
    let module: Bytes;
    switch (kind.kind) {
      case NonLocalKindTag.BunOpaque:
        return null;
      case NonLocalKindTag.ModuleLocal:
        if (isHookName(kind.name)) return this.getCustomHookType();
        return null;
      case NonLocalKindTag.Global: {
        const name = kind.name;
        const ty = isUtf8(name) ? this.globals.get(latin1(name)) : null;
        if (ty !== null) return cloneType(ty);
        if (isHookName(name)) return this.getCustomHookType();
        return null;
      }
      case NonLocalKindTag.ImportSpecifier: {
        const { name, module, imported } = kind;
        if (this.isKnownReactModule(module)) {
          const ty = isUtf8(imported) ? this.globals.get(latin1(imported)) : null;
          if (ty !== null) return cloneType(ty);
          if (isHookName(imported) || isHookName(name)) return this.getCustomHookType();
          return null;
        }
        // Try module type provider. We resolve first, then do property
        // lookup on the cloned result to avoid double-borrow of self.
        const moduleType = this.resolveModuleType(module);
        // Check for module type validation errors (hook-name vs hook-type mismatches)
        const i = this.moduleTypeErrors.find(module);
        const errors = i !== null ? pinned(this.moduleTypeErrors.rows.remove_6(i)) : null;
        if (errors !== null) {
          const all = errors.all();
          const errorsAll = errors.all();
          if (0 < errorsAll.length) {
            const firstError = errorsAll[0];
            this.recordError(
              CompilerErrorDetail.new(ErrorCategory.Config, "Invalid type configuration for module")
                .withWithDescription(firstError)
                .withWithLoc(loc),
            );
          }
        }
        if (moduleType !== null) {
          const importedType = Environment.getPropertyTypeFromShapes(this.shapes, moduleType, imported);
          if (importedType !== null) return importedType;
        }
        if (isHookName(imported) || isHookName(name)) return this.getCustomHookType();
        return null;
      }
      case NonLocalKindTag.ImportDefault: {
        const { name: name2, module: module2 } = kind;
        name = name2;
        module = module2;
        break;
      }
      case NonLocalKindTag.ImportNamespace: {
        const { name: name2, module: module2 } = kind;
        name = name2;
        module = module2;
        break;
      }
    }
    const module2 = module;
    const isDefault = binding.kind.kind === NonLocalKindTag.ImportDefault;
    if (this.isKnownReactModule(module2)) {
      const ty = isUtf8(name) ? this.globals.get(latin1(name)) : null;
      if (ty !== null) return cloneType(ty);
      if (isHookName(name)) return this.getCustomHookType();
      return null;
    }
    const moduleType = this.resolveModuleType(module2);
    // Check for module type validation errors (hook-name vs hook-type mismatches)
    const i = this.moduleTypeErrors.find(module2);
    const errors = i !== null ? pinned(this.moduleTypeErrors.rows.remove_6(i)) : null;
    if (errors !== null) {
      const all = errors.all();
      const errorsAll = errors.all();
      if (0 < errorsAll.length) {
        const firstError = errorsAll[0];
        this.recordError(
          CompilerErrorDetail.new(ErrorCategory.Config, "Invalid type configuration for module")
            .withWithDescription(firstError)
            .withWithLoc(loc),
        );
      }
    }
    if (moduleType !== null) {
      const importedType = isDefault ? Environment.getPropertyTypeFromShapes(this.shapes, moduleType, letters("default")) : moduleType;
      if (importedType !== null) {
        // Validate hook-name vs hook-type consistency for module name
        const expectHook = isHookName(module2);
        let result: HookKind | null | undefined;
        try {
          result = this.getHookKindForType(importedType);
        } catch (e) {
          if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
          result = undefined;
        }
        const isHook = (result !== undefined ? result : null) !== null;
        if (expectHook !== isHook) {
          this.recordError(
            CompilerErrorDetail.new(ErrorCategory.Config, "Invalid type configuration for module")
              .withWithDescription(
                `Expected type for \`import ... from '${asUtf8(module2)}'\` ${expectHook ? "to be a hook" : "not to be a hook"} based on the module name`,
              )
              .withWithLoc(loc),
          );
        }
        return importedType;
      }
    }
    if (isHookName(name)) return this.getCustomHookType();
    return null;
  }

  /**
   * Static helper: resolve a property type using only the shapes registry.
   * Used internally to avoid double-borrow of `self`. Includes hook-name
   * fallback matching TS `getPropertyType`.
   */
  static getPropertyTypeFromShapes(shapes: Pinned<ShapeRegistry>, receiver: Type, property: Bytes): Type | null {
    const shapeId =
      receiver.kind === TypeCase.Object || receiver.kind === TypeCase.Function
        ? receiver.shapeId !== null
          ? receiver.shapeId
          : null
        : null;
    // Hook-name fallback: callers that need the custom hook type
    // check is_hook_name after this returns None, which produces
    // the same result as the TS getPropertyType hook-name fallback.
    if (shapeId !== null) {
      const shape = shapes.get(shapeId);
      if (shape === null) return null;
      if (isUtf8(property)) {
        const ty = shape.properties.get(latin1(property));
        if (ty !== null) return cloneType(ty);
      }
      const finish = shape.properties.lookUp("*");
      if (finish !== undefined) {
        const ty = finish;
        return cloneType(ty);
      }
    }
    return null;
  }

  /**
   * Get the function signature for a function type.
   * Ported from TS `getFunctionSignature`.
   */
  getFunctionSignature(this: Pinned<Environment>, ty: Type): Pinned<FunctionSignature> | null {
    if (ty.kind !== TypeCase.Function) return null;
    const tyShapeId = ty.shapeId;
    const shapeId = tyShapeId !== null ? tyShapeId : null;
    if (shapeId !== null) {
      const shape = this.shapes.get(shapeId);
      if (shape === null) throw new ThrownCompilerDiagnostic(shapeNotFound(shapeId));
      return shape.functionType;
    }
    return null;
  }

  /**
   * Get the hook kind for a type, if it represents a hook.
   * Ported from TS `getHookKindForType` in HIR.ts.
   */
  getHookKindForType(this: Pinned<Environment>, ty: Type): HookKind | null {
    "use inline";
    const functionSignature = this.getFunctionSignature(ty);
    return functionSignature !== null ? functionSignature.hookKind : null;
  }

  /**
   * Resolve the module type provider for a given module name.
   * Caches results. Checks pre-resolved provider results first, then falls
   * back to `defaultModuleTypeProvider` (hardcoded).
   */
  resolveModuleType(this: Pinned<Environment>, moduleName: Bytes): Type | null {
    const cached = this.moduleTypes.lookUp(moduleName);
    if (cached !== undefined) {
      return cached !== null ? cloneType(cached) : null;
    }
    // Check pre-resolved provider results first, then fall back to default
    const moduleStr = isUtf8(moduleName) ? latin1(moduleName) : null;
    const map = this.config.moduleTypeProvider;
    let typeConfig: TypeConfig | null;
    if (map !== null) {
      const all = arrayHashMapKeys(map);
      const typeConfigs = arrayHashMapValues(map);
      const count = Math.min(all.length, typeConfigs.length);
      let found: [string, TypeConfig] | null = null;
      for (let i = 0; i < count; i++) {
        const k = all[i];
        const typeConfig = typeConfigs[i];
        if (isText(moduleName, k)) {
          found = [k, typeConfig];
          break;
        }
      }
      typeConfig = found !== null ? cloneTypeConfig(found[1]) : null;
    } else {
      typeConfig = null;
    }
    const moduleConfig = typeConfig ?? (moduleStr !== null ? defaultModuleTypeProvider(moduleStr) : null);
    let moduleType: Type | null;
    if (moduleConfig !== null) {
      const typeErrors = pinned(new Vec<string>());
      const ty = installTypeConfigWithErrors(this.globals, this.shapes, moduleConfig, moduleStr ?? "", true, typeErrors);
      if (typeErrors.length !== 0) this.moduleTypeErrors.insert_4<Pinned<Vec<string>>>(moduleName, typeErrors);
      moduleType = ty;
    } else {
      moduleType = null;
    }
    this.moduleTypes.insert_2(moduleName, moduleType !== null ? cloneType(moduleType) : null);
    return moduleType;
  }

  isKnownReactModule(this: Pinned<Environment>, moduleName: Bytes): boolean {
    "use inline";
    return eqIgnoreAsciiCase(moduleName, letters("react")) || eqIgnoreAsciiCase(moduleName, letters("react-dom"));
  }

  getCustomHookType(this: Pinned<Environment>): Type {
    if (this.config.enableAssumeHooksFollowRulesOfReact) {
      if (this.defaultNonmutatingHook === null) this.defaultNonmutatingHook = objectShapeDefaultNonmutatingHook(this.shapes);
      const defaultNonmutatingHook2: Type | null = this.defaultNonmutatingHook;
      return (defaultNonmutatingHook2 !== null ? cloneType(defaultNonmutatingHook2) : null)!;
    }
    if (this.defaultMutatingHook === null) this.defaultMutatingHook = objectShapeDefaultMutatingHook(this.shapes);
    const defaultMutatingHook2: Type | null = this.defaultMutatingHook;
    return (defaultMutatingHook2 !== null ? cloneType(defaultMutatingHook2) : null)!;
  }

  /**
   * Public accessor for the custom hook type, used by InferTypes for
   * property resolution fallback when a property name looks like a hook.
   */
  getCustomHookTypeOpt(this: Pinned<Environment>): Type | null {
    return this.getCustomHookType();
  }

  /**
   * Generate a globally unique identifier name, analogous to TS
   * `generateGloballyUniqueIdentifierName` which delegates to Babel's
   * `scope.generateUidIdentifier`. Matches Babel's naming convention:
   * first name is `_<name>`, subsequent are `_<name>2`, `_<name>3`, etc.
   * Also applies Babel's `toIdentifier` sanitization on the input name.
   *
   * Like Babel's `generateUid`, checks for collisions against existing
   * bindings (source-level identifier names) and previously generated UIDs,
   * rather than using a blind counter.
   */
  generateGloballyUniqueIdentifierName(this: Pinned<Environment>, name: Bytes | null): Bytes {
    const base = name ?? letters("temp");
    // Apply Babel's toIdentifier sanitization in a single pass:
    // 1. Replace non-identifier chars with '-'
    // 2. Strip leading '-' and digits
    // 3. CamelCase: replace '-' sequences + optional following char with uppercase of that char
    const camel = pinned(astAllocVecWithCapacity_U8(base.length));
    let iter = base;
    for (;;) {
      if (iter.length === 0) break;
      const c = iter[0];
      const isIdent = isAsciiAlphanumeric(c) || c === ch("_") || c === ch("$");
      if (isAsciiDigit(c) || !isIdent) {
        if (iter.length > 0) iter = cut(iter, 1);
      } else {
        break;
      }
    }
    let upperNext: boolean = false;
    for (const c of iter) {
      if (isAsciiAlphanumeric(c) || c === ch("_") || c === ch("$")) {
        if (upperNext) {
          camel.push(upper(c));
          upperNext = false;
        } else {
          camel.push(c);
        }
      } else {
        upperNext = true;
      }
    }
    // Strip leading '_' and trailing digits (Babel's generateUid behavior)
    const camelRef = camel.length === 0 ? letters("temp") : camel.bytes();
    const start = positionFrom(0, camelRef.length, i => camelRef[i] !== ch("_")) ?? camelRef.length;
    const strippedLead = cut(camelRef, start);
    const lastPosition = lastPositionFrom(0, strippedLead.length, i => !isAsciiDigit(strippedLead[i]));
    const end = lastPosition !== null ? lastPosition + 1 : 0;
    const stripped = cut(strippedLead, 0, end);
    const uidBase = stripped.length === 0 ? letters("temp") : stripped;
    // Lazily build the set of known names from existing identifiers.
    // This approximates Babel's hasBinding/hasGlobal/hasReference checks.
    if (this.uidKnownNames === null) {
      const known = pinned(HashSet.default2<Bytes, typeof OfBytes3>(OfBytes3));
      for (const identifier of this.identifiers.all()) {
        const name = identifier.name;
        if (name !== null) known.insert(identifierNameValue(name));
      }
      this.uidKnownNames = known;
    }
    // Find a name that doesn't collide, matching Babel's generateUid loop.
    // Reuse a single buffer across iterations; HashSet::contains accepts &[u8].
    const known = this.uidKnownNames;
    const uid = pinned(astAllocVecWithCapacity_U8(uidBase.length + 4));
    let i: u32 = 1;
    for (;;) {
      uid.length = 0;
      uid.push(ch("_"));
      uid.add(uidBase);
      if (i > 1) {
        const numBuf = zeros(10);
        let n: u32 = i;
        let pos: usize = 10;
        while (n > 0) {
          pos--;
          numBuf[pos] = ch("0") + (n % 10);
          n = Math.trunc(n / 10);
        }
        uid.add(cut(numBuf, pos, 10));
      }
      i = (i + 1) >>> 0;
      if (!known.has(uid.bytes())) break;
    }
    const result = uid.bytes();
    known.insert(result);
    return result;
  }

  /**
   * Seed the UID known names set with external names (e.g. from ProgramContext).
   * This ensures UID generation avoids names generated by previous function compilations,
   * matching Babel's behavior where the program scope accumulates all generated UIDs.
   */
  seedUidKnownNames(this: Pinned<Environment>, names: Pinned<HashSet<Bytes, typeof OfBytes3>>): void {
    const existing = this.uidKnownNames;
    if (existing !== null) {
      const iterator: Pinned<SetIter<Bytes>> = new SetIter<Bytes>(names.all.all(), 0);
      for (let value = iterator.next(); value !== null; value = iterator.next()) existing.insert(value);
      return;
    }
    this.uidKnownNames = names.clone();
  }

  /** Return the UID known names accumulated during this compilation. */
  takeUidKnownNames(this: Pinned<Environment>): Pinned<HashSet<Bytes, typeof OfBytes3>> | null {
    "use inline";
    const old = this.uidKnownNames;
    this.uidKnownNames = null;
    return old;
  }

  /**
   * Record an outlined function (extracted during outlineFunctions or outlineJSX).
   * Corresponds to TS `env.outlineFunction(fn, type)`.
   */
  outlineFunction(this: Pinned<Environment>, func: Pinned<HirFunction>, fnType: ReactFunctionType | null): void {
    this.outlinedFunctions.push(new OutlinedFunctionEntry(func));
  }

  /** Get the outlined functions accumulated during compilation. */
  getOutlinedFunctions(this: Pinned<Environment>): Lasting<OutlinedFunctionEntry[]> {
    return this.outlinedFunctions.all();
  }

  /**
   * Whether memoization is enabled for this compilation.
   * Ported from TS `get enableMemoization()` in Environment.ts.
   * Returns true for client/lint modes, false for SSR.
   */
  enableMemoization(this: Pinned<Environment>): boolean {
    "use inline";
    const outputMode = this.outputMode;
    if (outputMode === OutputMode.Client || outputMode === OutputMode.Lint) return true;
    return false;
  }

  /**
   * Whether validations are enabled for this compilation.
   * Ported from TS `get enableValidations()` in Environment.ts.
   */
  enableValidations(this: Pinned<Environment>): boolean {
    return true;
  }

  /**
   * Check whether the function type for an identifier has a noAlias signature.
   * Looks up the identifier's type and checks its function signature.
   */
  hasNoAliasSignature(this: Pinned<Environment>, identifierId: IdentifierId): boolean {
    const ty = this.types.room[this.identifiers.room[identifierId].type_];
    let result: Pinned<FunctionSignature> | null | undefined;
    try {
      result = this.getFunctionSignature(ty);
    } catch (e) {
      if (!(e instanceof ThrownCompilerDiagnostic)) throw e;
      result = undefined;
    }
    const functionSignature = result !== undefined ? result : null;
    return functionSignature !== null && functionSignature.noAlias;
  }

  /**
   * Get the hook kind for an identifier, if its type represents a hook.
   * Looks up the identifier's type and delegates to `getHookKindForType`.
   */
  getHookKindForId(this: Pinned<Environment>, identifierId: IdentifierId): HookKind | null {
    "use inline";
    const ty = this.types.room[this.identifiers.room[identifierId].type_];
    return this.getHookKindForType(ty);
  }
}

/**
 * An outlined function entry, stored on Environment during compilation.
 * Corresponds to TS `{ fn: HIRFunction, type: ReactFunctionType | null }`.
 */
export class OutlinedFunctionEntry implements Value {
  constructor(readonly func: Pinned<HirFunction>) {}

  clone(): OutlinedFunctionEntry {
    return new OutlinedFunctionEntry(this.func.clone());
  }
}

function shapeNotFound(shapeId: string): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(ErrorCategory.Invariant, `[HIR] Forget internal error: cannot resolve shape ${shapeId}`, null);
}

/**
 * Check if a name matches the React hook naming convention: `use[A-Z0-9]`.
 * Ported from TS `isHookName` in Environment.ts.
 */
export function isHookName(name: Bytes): boolean {
  "use inline";
  if (name.length < 4) return false;
  if (!startsWithText(name, "use")) return false;
  const fourthChar = name[3];
  return isAsciiUpper(fourthChar) || isAsciiDigit(fourthChar);
}
