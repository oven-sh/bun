"use on demand";
"use among threads";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { OfString2 } from "../../common/manuals.ts";
import { nextAnonId } from "../../model/react-compiler/hir/object-shape.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { Effect, type Type, TypeCase, cloneType } from "./index.ts";
import { type AliasingEffectConfig, AliasingEffectConfigKind, AliasingSignatureConfig, ValueKind, ValueReason } from "./type-config.ts";

export const BUILT_IN_PROPS_ID: string = "BuiltInProps";

export const BUILT_IN_ARRAY_ID: string = "BuiltInArray";

export const BUILT_IN_SET_ID: string = "BuiltInSet";

export const BUILT_IN_MAP_ID: string = "BuiltInMap";

export const BUILT_IN_WEAK_SET_ID: string = "BuiltInWeakSet";

export const BUILT_IN_WEAK_MAP_ID: string = "BuiltInWeakMap";

export const BUILT_IN_FUNCTION_ID: string = "BuiltInFunction";

export const BUILT_IN_JSX_ID: string = "BuiltInJsx";

export const BUILT_IN_OBJECT_ID: string = "BuiltInObject";

export const BUILT_IN_USE_STATE_ID: string = "BuiltInUseState";

export const BUILT_IN_SET_STATE_ID: string = "BuiltInSetState";

export const BUILT_IN_USE_ACTION_STATE_ID: string = "BuiltInUseActionState";

export const BUILT_IN_SET_ACTION_STATE_ID: string = "BuiltInSetActionState";

export const BUILT_IN_USE_REF_ID: string = "BuiltInUseRefId";

export const BUILT_IN_REF_VALUE_ID: string = "BuiltInRefValue";

export const BUILT_IN_MIXED_READONLY_ID: string = "BuiltInMixedReadonly";

export const BUILT_IN_USE_EFFECT_HOOK_ID: string = "BuiltInUseEffectHook";

export const BUILT_IN_USE_LAYOUT_EFFECT_HOOK_ID: string = "BuiltInUseLayoutEffectHook";

export const BUILT_IN_USE_INSERTION_EFFECT_HOOK_ID: string = "BuiltInUseInsertionEffectHook";

export const BUILT_IN_USE_OPERATOR_ID: string = "BuiltInUseOperator";

export const BUILT_IN_USE_REDUCER_ID: string = "BuiltInUseReducer";

export const BUILT_IN_DISPATCH_ID: string = "BuiltInDispatch";

export const BUILT_IN_USE_CONTEXT_HOOK_ID: string = "BuiltInUseContextHook";

export const BUILT_IN_USE_TRANSITION_ID: string = "BuiltInUseTransition";

export const BUILT_IN_USE_OPTIMISTIC_ID: string = "BuiltInUseOptimistic";

export const BUILT_IN_SET_OPTIMISTIC_ID: string = "BuiltInSetOptimistic";

export const BUILT_IN_START_TRANSITION_ID: string = "BuiltInStartTransition";

export const BUILT_IN_USE_EFFECT_EVENT_ID: string = "BuiltInUseEffectEvent";

export const BUILT_IN_EFFECT_EVENT_ID: string = "BuiltInEffectEventFunction";

export const REANIMATED_SHARED_VALUE_ID: string = "ReanimatedSharedValueId";

export const enum HookKind {
  UseContext,
  UseState,
  UseActionState,
  UseReducer,
  UseRef,
  UseEffect,
  UseLayoutEffect,
  UseInsertionEffect,
  UseMemo,
  UseCallback,
  UseTransition,
  UseImperativeHandle,
  UseEffectEvent,
  UseOptimistic,
  Custom,
}

/**
 * Call signature of a function, used for type and effect inference.
 * Ported from TS `FunctionSignature`.
 */
export class FunctionSignature implements Value {
  constructor(
    readonly positionalParams: Inline<Pinned<Vec<Effect>>>,
    readonly restParam: Effect | null,
    readonly returnValueKind: ValueKind,
    readonly returnValueReason: ValueReason | null,
    readonly calleeEffect: Effect,
    readonly hookKind: HookKind | null,
    readonly noAlias: boolean,
    readonly mutableOnlyIfOperandsAreMutable: boolean,
    readonly impure: boolean,
    readonly knownIncompatible: string | null,
    readonly canonicalName: string | null,
    /**
     * Aliasing signature in config form. Full parsing into AliasingSignature
     * with Place values is deferred until the aliasing effects system is ported.
     */
    readonly aliasing: AliasingSignatureConfig | null,
  ) {}

  clone(this: Pinned<FunctionSignature>): FunctionSignature {
    const aliasing = this.aliasing;
    return new FunctionSignature(
      this.positionalParams.clone(),
      this.restParam,
      this.returnValueKind,
      this.returnValueReason,
      this.calleeEffect,
      this.hookKind,
      this.noAlias,
      this.mutableOnlyIfOperandsAreMutable,
      this.impure,
      this.knownIncompatible,
      this.canonicalName,
      aliasing !== null ? aliasing.clone() : null,
    );
  }
}

/**
 * Shape of an object or function type.
 * Ported from TS `ObjectShape`.
 */
export class ObjectShape implements Value {
  constructor(
    readonly properties: Inline<Pinned<HashMap<string, Type, typeof OfString2>>>,
    public functionType: Pinned<FunctionSignature> | null,
  ) {}

  moved(): ObjectShape {
    return new ObjectShape(this.properties.moved(), this.functionType);
  }

  become(this: Pinned<ObjectShape>, other: ObjectShape): void {
    this.properties.become(other.properties);
    this.functionType = other.functionType;
  }

  swapWith(this: Pinned<ObjectShape>, other: Pinned<ObjectShape>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

/**
 * Registry mapping shape IDs to their ObjectShape definitions.
 *
 * Supports two modes:
 * - **Builder mode** (`base=None`): wraps a single HashMap, used during
 *   `buildBuiltinShapes` / `buildDefaultGlobals` to construct the static base.
 * - **Overlay mode** (`base=Some`): holds a `&'static HashMap` base plus a small
 *   extras HashMap. Lookups check extras first, then base. Inserts go into extras.
 */
export class ShapeRegistry implements Value {
  constructor(
    readonly base: Pinned<HashMap<string, Pinned<ObjectShape>, typeof OfString2, Records<ObjectShape>>> | null,
    readonly entries: Inline<Pinned<HashMap<string, Pinned<ObjectShape>, typeof OfString2, Records<ObjectShape>>>>,
    public nextAnon: u32,
  ) {}

  moved(): ShapeRegistry {
    return new ShapeRegistry(this.base, this.entries.moved(), this.nextAnon);
  }

  /** Create an empty builder-mode registry. */
  static new(): ShapeRegistry {
    return new ShapeRegistry(null, HashMap.default2_2(OfString2), 0);
  }

  /** Create an overlay-mode registry backed by a static base. */
  static withBase(base: Pinned<HashMap<string, Pinned<ObjectShape>, typeof OfString2, Records<ObjectShape>>>): ShapeRegistry {
    return new ShapeRegistry(base, HashMap.default2_2(OfString2), 0);
  }

  get(this: Pinned<ShapeRegistry>, key: string): Pinned<ObjectShape> | null {
    const finish = this.entries.lookUp(key);
    if (finish !== undefined) return finish;
    const base = this.base;
    if (base !== null) {
      return base.get(key);
    }
    return null;
  }

  insert(this: Pinned<ShapeRegistry>, key: string, value: Pinned<ObjectShape>): void {
    this.entries.insertRecords(key, value);
  }

  /**
   * Consume the registry and return the inner HashMap.
   * Only valid in builder mode (no base).
   */
  intoInner(this: Pinned<ShapeRegistry>): HashMap<string, Pinned<ObjectShape>, typeof OfString2, Records<ObjectShape>> {
    return this.entries.moved();
  }
}

/**
 * Add a non-hook function to a ShapeRegistry.
 * Returns a `Type.Function` representing the added function.
 */
export function addFunction(
  registry: Pinned<ShapeRegistry>,
  properties: Pinned<Vec<[string, Type]>>,
  sig: Pinned<FunctionSignatureBuilder>,
  id: string | null,
  isConstructor: boolean,
): Type {
  "use cold";
  const shapeId = id ?? nextAnonId(registry);
  const returnType = cloneType(sig.returnType);
  addShape(
    registry,
    shapeId,
    properties,
    new FunctionSignature(
      sig.positionalParams.moved(),
      sig.restParam,
      sig.returnValueKind,
      sig.returnValueReason,
      sig.calleeEffect,
      /* hookKind */ null,
      sig.noAlias,
      sig.mutableOnlyIfOperandsAreMutable,
      sig.impure,
      sig.knownIncompatible,
      sig.canonicalName,
      sig.aliasing,
    ),
  );
  return { kind: TypeCase.Function, shapeId, returnType: boxed<Type>(returnType), isConstructor };
}

/**
 * Add a hook to a ShapeRegistry.
 * Returns a `Type.Function` representing the added hook.
 */
export function addHook(registry: Pinned<ShapeRegistry>, sig: Pinned<HookSignatureBuilder>, id: string | null): Type {
  "use cold";
  const shapeId = id ?? nextAnonId(registry);
  const returnType = cloneType(sig.returnType);
  addShape(
    registry,
    shapeId,
    new Vec<[string, Type]>(),
    new FunctionSignature(
      sig.positionalParams.moved(),
      sig.restParam,
      sig.returnValueKind,
      sig.returnValueReason,
      sig.calleeEffect,
      sig.hookKind,
      sig.noAlias,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      sig.knownIncompatible,
      /* canonicalName */ null,
      sig.aliasing,
    ),
  );
  return { kind: TypeCase.Function, shapeId, returnType: boxed<Type>(returnType), isConstructor: false };
}

/**
 * Add an object to a ShapeRegistry.
 * Returns a `Type.Object` representing the added object.
 */
export function addObject(registry: Pinned<ShapeRegistry>, id: string | null, properties: Pinned<Vec<[string, Type]>>): Type {
  "use cold";
  const shapeId = id ?? nextAnonId(registry);
  addShape(registry, shapeId, properties, null);
  return { kind: TypeCase.Object, shapeId };
}

function addShape(
  registry: Pinned<ShapeRegistry>,
  id: string,
  properties: Pinned<Vec<[string, Type]>>,
  functionType: Pinned<FunctionSignature> | null,
): void {
  const all = properties.all();
  const map = pinned(HashMap.default2<string, Type, typeof OfString2>(OfString2));
  for (const [k, v] of all) map.insert(k, v);
  const shape = pinned(new ObjectShape(map.moved(), functionType));
  // Note: TS has an invariant that the id doesn't already exist. We use
  // insert which overwrites. In practice duplicates don't occur for built-in
  // shapes, and for user configs we want last-write-wins behavior.
  registry.insert(id, shape);
}

/** Builder for non-hook function signatures. */
export class FunctionSignatureBuilder implements Value {
  constructor(
    readonly positionalParams: Inline<Pinned<Vec<Effect>>>,
    readonly restParam: Effect | null,
    readonly returnType: Type,
    readonly returnValueKind: ValueKind,
    readonly returnValueReason: ValueReason | null,
    readonly calleeEffect: Effect,
    readonly noAlias: boolean,
    readonly mutableOnlyIfOperandsAreMutable: boolean,
    readonly impure: boolean,
    readonly knownIncompatible: string | null,
    readonly canonicalName: string | null,
    readonly aliasing: AliasingSignatureConfig | null,
  ) {}
}

/** Builder for hook signatures. */
export class HookSignatureBuilder implements Value {
  constructor(
    readonly positionalParams: Inline<Pinned<Vec<Effect>>>,
    readonly restParam: Effect | null,
    readonly returnType: Type,
    readonly returnValueKind: ValueKind,
    readonly returnValueReason: ValueReason | null,
    readonly calleeEffect: Effect,
    readonly hookKind: HookKind,
    readonly noAlias: boolean,
    readonly knownIncompatible: string | null,
    readonly aliasing: AliasingSignatureConfig | null,
  ) {}
}

/**
 * Default type for hooks when enableAssumeHooksFollowRulesOfReact is true.
 * Matches TS `DefaultNonmutatingHook`.
 */
export function defaultNonmutatingHook(registry: Pinned<ShapeRegistry>): Type {
  // Freeze the arguments
  // Returns a frozen value
  // May alias any arguments into the return
  return addHook(
    registry,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.Custom,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      new AliasingSignatureConfig(
        /* receiver */ "@receiver",
        /* params */ new Vec<string>(),
        /* rest */ "@rest",
        /* returns */ "@returns",
        /* temporaries */ new Vec<string>(),
        /* effects */ vecOf<AliasingEffectConfig>([
          { kind: AliasingEffectConfigKind.Freeze, value: "@rest", reason: ValueReason.HookCaptured },
          { kind: AliasingEffectConfigKind.Create, into: "@returns", value: ValueKind.Frozen, reason: ValueReason.HookReturn },
          { kind: AliasingEffectConfigKind.Alias, from: "@rest", into: "@returns" },
        ]),
      ),
    ),
    "DefaultNonmutatingHook",
  );
}

/**
 * Default type for hooks when enableAssumeHooksFollowRulesOfReact is false.
 * Matches TS `DefaultMutatingHook`.
 */
export function defaultMutatingHook(registry: Pinned<ShapeRegistry>): Type {
  "use inline";
  return addHook(
    registry,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.Custom,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    "DefaultMutatingHook",
  );
}

// From src/react_compiler/hir/object_shape.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
