"use on demand";
"use among threads";
import { listed } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, cut, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { latin1 } from "dough";
import { OfString2 } from "../../common/manuals.ts";
import { type Cow, CowKind, OfCowStr, cowDeref2 } from "../../model/alloc/borrow.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { LazyLock } from "../../model/std/sync/lazy-lock.ts";
import { isHookName } from "./environment.ts";
import { Effect, type Type, TypeCase, cloneType } from "./index.ts";
import {
  BUILT_IN_ARRAY_ID,
  BUILT_IN_DISPATCH_ID,
  BUILT_IN_EFFECT_EVENT_ID,
  BUILT_IN_FUNCTION_ID,
  BUILT_IN_JSX_ID,
  BUILT_IN_MAP_ID,
  BUILT_IN_MIXED_READONLY_ID,
  BUILT_IN_OBJECT_ID,
  BUILT_IN_PROPS_ID,
  BUILT_IN_REF_VALUE_ID,
  BUILT_IN_SET_ACTION_STATE_ID,
  BUILT_IN_SET_ID,
  BUILT_IN_SET_OPTIMISTIC_ID,
  BUILT_IN_SET_STATE_ID,
  BUILT_IN_START_TRANSITION_ID,
  BUILT_IN_USE_ACTION_STATE_ID,
  BUILT_IN_USE_CONTEXT_HOOK_ID,
  BUILT_IN_USE_EFFECT_EVENT_ID,
  BUILT_IN_USE_EFFECT_HOOK_ID,
  BUILT_IN_USE_INSERTION_EFFECT_HOOK_ID,
  BUILT_IN_USE_LAYOUT_EFFECT_HOOK_ID,
  BUILT_IN_USE_OPERATOR_ID,
  BUILT_IN_USE_OPTIMISTIC_ID,
  BUILT_IN_USE_REDUCER_ID,
  BUILT_IN_USE_REF_ID,
  BUILT_IN_USE_STATE_ID,
  BUILT_IN_USE_TRANSITION_ID,
  BUILT_IN_WEAK_MAP_ID,
  BUILT_IN_WEAK_SET_ID,
  FunctionSignatureBuilder,
  HookKind,
  HookSignatureBuilder,
  ObjectShape,
  REANIMATED_SHARED_VALUE_ID,
  ShapeRegistry,
  addFunction,
  addHook,
  addObject,
} from "./object-shape.ts";
import {
  type AliasingEffectConfig,
  AliasingEffectConfigKind,
  AliasingSignatureConfig,
  ApplyArgConfigKind,
  BuiltInTypeRef,
  type TypeConfig,
  TypeConfigKind,
  ValueKind,
  ValueReason,
} from "./type-config.ts";
import { arrayHashMapKeys, arrayHashMapValues } from "../index.ts";

const KEY_LENS_BASE_GLOBAL_INDEX_TABLE: Bytes = listed([
  10, 8, 14, 10, 6, 19, 7, 11, 9, 15, 18, 13, 13, 3, 14, 8, 6, 5, 9, 10, 14, 11, 8, 9, 8, 12, 12, 9, 10, 10, 10, 17, 11, 11, 11, 4, 4, 6, 5,
  4, 11, 4, 7, 7, 6, 6, 8, 10, 5, 8, 9, 18, 9, 18, 8, 3, 3, 3, 7, 7, 5, 4, 10, 6,
]);

/**
 * Registry mapping global names to their types.
 *
 * Supports two modes:
 * - **Builder mode** (`base=false`): wraps a single HashMap, used during
 *   `buildDefaultGlobals` to construct the static base.
 * - **Overlay mode** (`base=true`): lookups check the extras HashMap first,
 *   then fall back to the static `BASE_GLOBAL_INDEX` / `BASE.globals` table.
 *   Inserts go into extras.
 */
export class GlobalRegistry implements Value {
  constructor(
    readonly base: boolean,
    readonly entries: Inline<Pinned<HashMap<Cow<string, string>, Type, typeof OfCowStr>>>,
  ) {}

  moved(): GlobalRegistry {
    return new GlobalRegistry(this.base, this.entries.moved());
  }

  /** Create an empty builder-mode registry. */
  static new(): GlobalRegistry {
    return new GlobalRegistry(false, HashMap.default2(OfCowStr));
  }

  /** Create an overlay-mode registry backed by the static base. */
  static withBase(): GlobalRegistry {
    return new GlobalRegistry(true, HashMap.default2(OfCowStr));
  }

  get(this: Pinned<GlobalRegistry>, key: string): Type | null {
    const state = fxBuildHasherBuildHasher();
    state.write(bytesNear(key));
    state.writeU8(255);
    const x = this.entries.rows.places.find(state.finish(), i => cowDeref2<string>(this.entries.rows.keys.room[i]) === key);
    if (x !== null) {
      const v = this.entries.rows.values.room[x];
      return v;
    }
    if (this.base) return lookupBaseGlobal(key);
    return null;
  }

  insert(this: Pinned<GlobalRegistry>, key: string, value: Type): void {
    this.entries.insert({ kind: CowKind.Borrowed, value: key }, value);
  }

  insert_2(this: Pinned<GlobalRegistry>, key: string, value: Type): void {
    this.entries.insert({ kind: CowKind.Owned, value: key }, value);
  }

  containsKey(this: Pinned<GlobalRegistry>, key: string): boolean {
    const state = fxBuildHasherBuildHasher();
    state.write(bytesNear(key));
    state.writeU8(255);
    return (
      this.entries.rows.places.find(state.finish(), i => cowDeref2<string>(this.entries.rows.keys.room[i]) === key) !== null ||
      (this.base && baseglobalindexContainsKey(bytesNear(key)))
    );
  }

  /**
   * Consume the registry and return the inner HashMap.
   * Only valid in builder mode (no base).
   */
  intoInner(this: Pinned<GlobalRegistry>): HashMap<Cow<string, string>, Type, typeof OfCowStr> {
    return this.entries.moved();
  }
}

const KEY_BLOB_BASE_GLOBAL_INDEX: Bytes = bytesOf(
  "useContextuseStateuseActionStateuseReduceruseRefuseImperativeHandleuseMemouseCallbackuseEffectuseLayoutEffectuseInsertionEffectuseTransitionuseOptimisticuseuseEffectEventFunctionRegExpErrorTypeErrorRangeErrorReferenceErrorSyntaxErrorURIErrorEvalErrorDataViewFloat32ArrayFloat64ArrayInt8ArrayInt16ArrayInt32ArrayUint8ArrayUint8ClampedArrayUint16ArrayUint32ArrayArrayBufferJSONevalObjectArrayMathperformanceDateconsoleBooleanNumberStringparseIntparseFloatisNaNisFiniteencodeURIencodeURIComponentdecodeURIdecodeURIComponentInfinityNaNMapSetWeakMapWeakSetReact_jsxglobalThisglobal",
);

const KEY_LENS_BASE_GLOBAL_INDEX: Bytes = KEY_LENS_BASE_GLOBAL_INDEX_TABLE;

const VALUES_BASE_GLOBAL_INDEX: Lasting<usize[]> = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36,
  37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63,
];

function baseglobalindexContainsKey(key: Bytes): boolean {
  return baseglobalindexGet(key) !== null;
}

function baseglobalindexGet(key: Bytes): usize | null {
  switch (key.length) {
    case 3:
      if (isText(key, "use")) return 13;
      if (isText(key, "NaN")) return 55;
      if (isText(key, "Map")) return 56;
      if (isText(key, "Set")) return 57;
      break;
    case 4:
      if (isText(key, "JSON")) return 35;
      if (isText(key, "eval")) return 36;
      if (isText(key, "Math")) return 39;
      if (isText(key, "Date")) return 41;
      if (isText(key, "_jsx")) return 61;
      break;
    case 5:
      if (isText(key, "Error")) return 17;
      if (isText(key, "Array")) return 38;
      if (isText(key, "isNaN")) return 48;
      if (isText(key, "React")) return 60;
      break;
    case 6:
      if (isText(key, "useRef")) return 4;
      if (isText(key, "RegExp")) return 16;
      if (isText(key, "Object")) return 37;
      if (isText(key, "Number")) return 44;
      if (isText(key, "String")) return 45;
      if (isText(key, "global")) return 63;
      break;
    case 7:
      if (isText(key, "useMemo")) return 6;
      if (isText(key, "console")) return 42;
      if (isText(key, "Boolean")) return 43;
      if (isText(key, "WeakMap")) return 58;
      if (isText(key, "WeakSet")) return 59;
      break;
    case 8:
      if (isText(key, "useState")) return 1;
      if (isText(key, "Function")) return 15;
      if (isText(key, "URIError")) return 22;
      if (isText(key, "DataView")) return 24;
      if (isText(key, "parseInt")) return 46;
      if (isText(key, "isFinite")) return 49;
      if (isText(key, "Infinity")) return 54;
      break;
    case 9:
      if (isText(key, "useEffect")) return 8;
      if (isText(key, "TypeError")) return 18;
      if (isText(key, "EvalError")) return 23;
      if (isText(key, "Int8Array")) return 27;
      if (isText(key, "encodeURI")) return 50;
      if (isText(key, "decodeURI")) return 52;
      break;
    case 10:
      if (isText(key, "useContext")) return 0;
      if (isText(key, "useReducer")) return 3;
      if (isText(key, "RangeError")) return 19;
      if (isText(key, "Int16Array")) return 28;
      if (isText(key, "Int32Array")) return 29;
      if (isText(key, "Uint8Array")) return 30;
      if (isText(key, "parseFloat")) return 47;
      if (isText(key, "globalThis")) return 62;
      break;
    case 11:
      if (isText(key, "useCallback")) return 7;
      if (isText(key, "SyntaxError")) return 21;
      if (isText(key, "Uint16Array")) return 32;
      if (isText(key, "Uint32Array")) return 33;
      if (isText(key, "ArrayBuffer")) return 34;
      if (isText(key, "performance")) return 40;
      break;
    case 12:
      if (isText(key, "Float32Array")) return 25;
      if (isText(key, "Float64Array")) return 26;
      break;
    case 13:
      if (isText(key, "useTransition")) return 11;
      if (isText(key, "useOptimistic")) return 12;
      break;
    case 14:
      if (isText(key, "useActionState")) return 2;
      if (isText(key, "useEffectEvent")) return 14;
      if (isText(key, "ReferenceError")) return 20;
      break;
    case 15:
      if (isText(key, "useLayoutEffect")) return 9;
      break;
    case 17:
      if (isText(key, "Uint8ClampedArray")) return 31;
      break;
    case 18:
      if (isText(key, "useInsertionEffect")) return 10;
      if (isText(key, "encodeURIComponent")) return 51;
      if (isText(key, "decodeURIComponent")) return 53;
      break;
    case 19:
      if (isText(key, "useImperativeHandle")) return 5;
      break;
  }
  return null;
}

function baseglobalindexLen(): usize {
  return 64;
}

class BaseRegistries implements Value {
  constructor(
    readonly shapes: Pinned<HashMap<string, Pinned<ObjectShape>, typeof OfString2, Records<ObjectShape>>>,
    readonly globals: Lasting<Type[]>,
  ) {}
}

const BASE: Pinned<LazyLock<BaseRegistries, BaseRegistries | null, BaseRegistries>> = pinned(
  new LazyLock<BaseRegistries, BaseRegistries | null, BaseRegistries>(null, () => {
    const shapes = pinned(buildBuiltinShapes());
    const globalsMap = pinned(buildDefaultGlobals(shapes).intoInner());
    const globals = pinned(roomy<Type>(baseglobalindexLen()));
    let off: usize = 0;
    for (let i = 0; i < 64; i++) {
      const len = KEY_LENS_BASE_GLOBAL_INDEX[i];
      const key = cut(KEY_BLOB_BASE_GLOBAL_INDEX, off, off + len);
      off += len;
      const idx = VALUES_BASE_GLOBAL_INDEX[i];
      const key2 = latin1(key);
      const state = fxBuildHasherBuildHasher();
      state.write(bytesNear(key2));
      state.writeU8(255);
      const x = globalsMap.rows.places.find(state.finish(), i2 => cowDeref2<string>(globalsMap.rows.keys.room[i2]) === key2);
      const x2 = x !== null ? globalsMap.rows.remove_4<Type, Vec<Type>, Type>(x) : null;
      let x3: Type;
      if (x2 !== null) x3 = x2;
      else unreachable();
      globals.push(x3);
    }
    return new BaseRegistries(pinned(shapes.intoInner()), globals.all());
  }),
);

/** Get a reference to the static base shapes registry. */
export function baseShapes(): Pinned<HashMap<string, Pinned<ObjectShape>, typeof OfString2, Records<ObjectShape>>> {
  "use inline";
  return BASE.deref_2().shapes;
}

/** Look up a global by name in the static base table. */
function lookupBaseGlobal(name: string): Type | null {
  const x = baseglobalindexGet(bytesNear(name));
  return x !== null ? BASE.deref_2().globals[x] : null;
}

/**
 * Convert a user-provided TypeConfig into an internal Type, registering shapes
 * as needed. Ported from TS `installTypeConfig` in Globals.ts.
 * Hook-name vs hook-type consistency validation errors are collected into
 * `errors`.
 */
export function installTypeConfigWithErrors(
  globals: Pinned<GlobalRegistry>,
  shapes: Pinned<ShapeRegistry>,
  typeConfig: TypeConfig,
  moduleName: string,
  loc: true,
  errors: Pinned<Vec<string>>,
): Type {
  return installTypeConfigInner(globals, shapes, typeConfig, moduleName, true, errors);
}

function installTypeConfigInner(
  globals: Pinned<GlobalRegistry>,
  shapes: Pinned<ShapeRegistry>,
  typeConfig: TypeConfig,
  moduleName: string,
  loc: true,
  errors: Pinned<Vec<string>>,
): Type {
  switch (typeConfig.kind) {
    case TypeConfigKind.TypeReference:
      switch (typeConfig.value.name) {
        case BuiltInTypeRef.Array:
          return { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID };
        case BuiltInTypeRef.MixedReadonly:
          return { kind: TypeCase.Object, shapeId: BUILT_IN_MIXED_READONLY_ID };
        case BuiltInTypeRef.Primitive:
          return { kind: TypeCase.Primitive };
        case BuiltInTypeRef.Ref:
          return { kind: TypeCase.Object, shapeId: BUILT_IN_USE_REF_ID };
        default:
          return { kind: TypeCase.Poly };
      }
      break;
    case TypeConfigKind.Function: {
      const funcConfig = typeConfig.value;
      // Compute return type first to avoid double-borrow of shapes
      const returnType = installTypeConfigInner(globals, shapes, funcConfig.returnType.value, moduleName, true, errors);
      const aliasing = funcConfig.aliasing;
      return addFunction(
        shapes,
        new Vec<[string, Type]>(),
        new FunctionSignatureBuilder(
          funcConfig.positionalParams.clone(),
          funcConfig.restParam,
          returnType,
          funcConfig.returnValueKind,
          /* returnValueReason */ null,
          funcConfig.calleeEffect,
          funcConfig.noAlias ?? false,
          funcConfig.mutableOnlyIfOperandsAreMutable ?? false,
          funcConfig.impure ?? false,
          funcConfig.knownIncompatible,
          funcConfig.canonicalName,
          aliasing !== null ? aliasing.clone() : null,
        ),
        null,
        false,
      );
    }
    case TypeConfigKind.Hook: {
      const hookConfig = typeConfig.value;
      // Compute return type first to avoid double-borrow of shapes
      const returnType = installTypeConfigInner(globals, shapes, hookConfig.returnType.value, moduleName, true, errors);
      const positionalParams = hookConfig.positionalParams;
      const effects: Pinned<Vec<Effect>> | null = positionalParams !== null ? positionalParams.clone() : null;
      const aliasing = hookConfig.aliasing;
      return addHook(
        shapes,
        new HookSignatureBuilder(
          /* positionalParams */ (effects ?? pinned(new Vec<Effect>())).moved(),
          hookConfig.restParam ?? Effect.Freeze,
          returnType,
          hookConfig.returnValueKind ?? ValueKind.Frozen,
          /* returnValueReason */ null,
          /* calleeEffect */ Effect.Read,
          HookKind.Custom,
          hookConfig.noAlias ?? false,
          hookConfig.knownIncompatible,
          aliasing !== null ? aliasing.clone() : null,
        ),
        null,
      );
    }
    case TypeConfigKind.Object: {
      const objConfig = typeConfig.value;
      const props = objConfig.properties;
      let types: Pinned<Vec<[string, Type]>> | null;
      if (props !== null) {
        const all = arrayHashMapKeys(props);
        const typeConfigs = arrayHashMapValues(props);
        const count = Math.min(all.length, typeConfigs.length);
        const vec = pinned(new Vec<[string, Type]>());
        vec.reserve(count);
        for (let i = 0; i < count; i++) {
          const key = all[i];
          const ty = installTypeConfigInner(globals, shapes, typeConfigs[i], moduleName, true, errors);
          // Validate hook-name vs hook-type consistency (matching TS installTypeConfig)
          const expectHook = isHookName(bytesNear(key));
          let isHook: boolean;
          if (ty.kind === TypeCase.Function && ty.shapeId !== null) {
            const objectShape = shapes.get(ty.shapeId);
            const functionSignature = objectShape !== null ? objectShape.functionType : null;
            isHook = (functionSignature !== null ? functionSignature.hookKind : null) !== null;
          } else {
            isHook = false;
          }
          if (expectHook !== isHook) {
            errors.push(
              `Expected type for object property '${key}' from module '${moduleName}' ${expectHook ? "to be a hook" : "not to be a hook"} based on the property name`,
            );
          }
          vec.push([key, ty]);
        }
        types = vec;
      } else {
        types = null;
      }
      const properties = types ?? pinned(new Vec<[string, Type]>());
      return addObject(shapes, null, properties);
    }
  }
  unreachable();
}

/**
 * Build the built-in shapes registry. This corresponds to TS `BUILTIN_SHAPES`
 * defined at module level in ObjectShape.ts.
 */
function buildBuiltinShapes(): ShapeRegistry {
  "use cold";
  const shapes = pinned(ShapeRegistry.new());
  // BuiltInProps: { ref: UseRefType }
  addObject(shapes, BUILT_IN_PROPS_ID, vecOf([["ref", { kind: TypeCase.Object, shapeId: BUILT_IN_USE_REF_ID }]]));
  buildArrayShape(shapes);
  buildSetShape(shapes);
  buildMapShape(shapes);
  buildWeakSetShape(shapes);
  buildWeakMapShape(shapes);
  buildObjectShape(shapes);
  buildRefShapes(shapes);
  buildStateShapes(shapes);
  buildHookShapes(shapes);
  buildMiscShapes(shapes);
  return shapes.moved();
}

function simpleFunction(
  shapes: Pinned<ShapeRegistry>,
  positionalParams: Pinned<Vec<Effect>>,
  restParam: Effect | null,
  returnType: Type,
  returnValueKind: ValueKind,
): Type {
  "use cold";
  return addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      positionalParams.moved(),
      restParam,
      returnType,
      returnValueKind,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
}

/** Shorthand for a pure function returning Primitive. */
function purePrimitiveFn(shapes: Pinned<ShapeRegistry>): Type {
  "use cold";
  return simpleFunction(shapes, new Vec<Effect>(), Effect.Read, { kind: TypeCase.Primitive }, ValueKind.Primitive);
}

function buildArrayShape(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  const indexOf2 = purePrimitiveFn(shapes);
  const includes = purePrimitiveFn(shapes);
  const pop = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const at = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const concat = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Capture,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const join = purePrimitiveFn(shapes);
  const slice = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  // Map creates a new mutable array
  // The first arg to the callback is an item extracted from the receiver array
  // The undefined this for the callback
  // Calls the callback, returning the result into a temporary
  // Captures the result of the callback into the return array
  const map = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      new AliasingSignatureConfig(
        /* receiver */ "@receiver",
        /* params */ vecOf<string>(["@callback"]),
        /* rest */ null,
        /* returns */ "@returns",
        /* temporaries */ vecOf<string>(["@item", "@callbackReturn", "@thisArg"]),
        /* effects */ vecOf<AliasingEffectConfig>([
          { kind: AliasingEffectConfigKind.Create, into: "@returns", value: ValueKind.Mutable, reason: ValueReason.KnownReturnSignature },
          { kind: AliasingEffectConfigKind.CreateFrom, from: "@receiver", into: "@item" },
          { kind: AliasingEffectConfigKind.Create, into: "@thisArg", value: ValueKind.Primitive, reason: ValueReason.KnownReturnSignature },
          {
            kind: AliasingEffectConfigKind.Apply,
            receiver: "@thisArg",
            function_: "@callback",
            mutatesFunction: false,
            args: pinned(
              vecOf([
                { kind: ApplyArgConfigKind.Place, value: "@item" },
                { kind: ApplyArgConfigKind.Hole },
                { kind: ApplyArgConfigKind.Place, value: "@receiver" },
              ]),
            ),
            into: "@callbackReturn",
          },
          { kind: AliasingEffectConfigKind.Capture, from: "@callbackReturn", into: "@returns" },
        ]),
      ),
    ),
    null,
    false,
  );
  const filter = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const find = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const findIndex = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const every = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const some = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const flatMap = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const length: Type = { kind: TypeCase.Primitive };
  // Push directly mutates the array itself
  // The arguments are captured into the array
  // Returns the new length, a primitive
  const push = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Capture,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      new AliasingSignatureConfig(
        /* receiver */ "@receiver",
        /* params */ new Vec<string>(),
        /* rest */ "@rest",
        /* returns */ "@returns",
        /* temporaries */ new Vec<string>(),
        /* effects */ vecOf<AliasingEffectConfig>([
          { kind: AliasingEffectConfigKind.Mutate, value: "@receiver" },
          { kind: AliasingEffectConfigKind.Capture, from: "@rest", into: "@receiver" },
          { kind: AliasingEffectConfigKind.Create, into: "@returns", value: ValueKind.Primitive, reason: ValueReason.KnownReturnSignature },
        ]),
      ),
    ),
    null,
    false,
  );
  // TODO: rest of Array properties
  addObject(
    shapes,
    BUILT_IN_ARRAY_ID,
    vecOf([
      ["indexOf", indexOf2],
      ["includes", includes],
      ["pop", pop],
      ["at", at],
      ["concat", concat],
      ["length", length],
      ["push", push],
      ["slice", slice],
      ["map", map],
      ["flatMap", flatMap],
      ["filter", filter],
      ["every", every],
      ["some", some],
      ["find", find],
      ["findIndex", findIndex],
      ["join", join],
    ]),
  );
}

function buildSetShape(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  const has = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  // Set.add returns the receiver Set
  // Set.add mutates the set itself
  // Captures the rest params into the set
  const add = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Capture]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_SET_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      new AliasingSignatureConfig(
        /* receiver */ "@receiver",
        /* params */ new Vec<string>(),
        /* rest */ "@rest",
        /* returns */ "@returns",
        /* temporaries */ new Vec<string>(),
        /* effects */ vecOf<AliasingEffectConfig>([
          { kind: AliasingEffectConfigKind.Assign, from: "@receiver", into: "@returns" },
          { kind: AliasingEffectConfigKind.Mutate, value: "@receiver" },
          { kind: AliasingEffectConfigKind.Capture, from: "@rest", into: "@receiver" },
        ]),
      ),
    ),
    null,
    false,
  );
  const clear = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const delete_ = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const size: Type = { kind: TypeCase.Primitive };
  const difference = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Capture]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_SET_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const union = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Capture]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_SET_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const symmetricalDifference = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Capture]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_SET_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const isSubsetOf = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const isSupersetOf = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const forEach = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const values = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const keys = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const entries = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  addObject(
    shapes,
    BUILT_IN_SET_ID,
    vecOf([
      ["add", add],
      ["clear", clear],
      ["delete", delete_],
      ["has", has],
      ["size", size],
      ["difference", difference],
      ["union", union],
      ["symmetricalDifference", symmetricalDifference],
      ["isSubsetOf", isSubsetOf],
      ["isSupersetOf", isSupersetOf],
      ["forEach", forEach],
      ["values", values],
      ["keys", keys],
      ["entries", entries],
    ]),
  );
}

function buildMapShape(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  const has = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const get = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const clear = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const set = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Capture, Effect.Capture]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_MAP_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const delete_ = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const size: Type = { kind: TypeCase.Primitive };
  const forEach = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const values = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const keys = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const entries = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  addObject(
    shapes,
    BUILT_IN_MAP_ID,
    vecOf([
      ["has", has],
      ["get", get],
      ["set", set],
      ["clear", clear],
      ["delete", delete_],
      ["size", size],
      ["forEach", forEach],
      ["values", values],
      ["keys", keys],
      ["entries", entries],
    ]),
  );
}

function buildWeakSetShape(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  const has = purePrimitiveFn(shapes);
  const add = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Capture]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_WEAK_SET_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const delete_ = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  addObject(
    shapes,
    BUILT_IN_WEAK_SET_ID,
    vecOf([
      ["has", has],
      ["add", add],
      ["delete", delete_],
    ]),
  );
}

function buildWeakMapShape(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  const has = purePrimitiveFn(shapes);
  const get = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const set = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Capture, Effect.Capture]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_WEAK_MAP_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const delete_ = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Store,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  addObject(
    shapes,
    BUILT_IN_WEAK_MAP_ID,
    vecOf([
      ["has", has],
      ["get", get],
      ["set", set],
      ["delete", delete_],
    ]),
  );
}

function buildObjectShape(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  // BuiltInObject: has toString() returning Primitive (matches TS BuiltInObjectId shape)
  const toString = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  addObject(shapes, BUILT_IN_OBJECT_ID, vecOf([["toString", toString]]));
  // BuiltInFunction: empty shape
  addObject(shapes, BUILT_IN_FUNCTION_ID, new Vec<[string, Type]>());
  // BuiltInJsx: empty shape
  addObject(shapes, BUILT_IN_JSX_ID, new Vec<[string, Type]>());
  // BuiltInMixedReadonly: has explicit method types + wildcard returning MixedReadonly
  // (matches TS BuiltInMixedReadonlyId shape)
  const mixedToString = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedIndexOf = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedIncludes = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedAt = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_MIXED_READONLY_ID },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedMap = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedFlatMap = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedFilter = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedConcat = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Capture,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedSlice = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Capture,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedEvery = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedSome = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedFind = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_MIXED_READONLY_ID },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedFindIndex = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ true,
      /* mutableOnlyIfOperandsAreMutable */ true,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedJoin = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const mixedProps = pinned(HashMap.default2<string, Type, typeof OfString2>(OfString2));
  mixedProps.insert("toString", mixedToString);
  mixedProps.insert("indexOf", mixedIndexOf);
  mixedProps.insert("includes", mixedIncludes);
  mixedProps.insert("at", mixedAt);
  mixedProps.insert("map", mixedMap);
  mixedProps.insert("flatMap", mixedFlatMap);
  mixedProps.insert("filter", mixedFilter);
  mixedProps.insert("concat", mixedConcat);
  mixedProps.insert("slice", mixedSlice);
  mixedProps.insert("every", mixedEvery);
  mixedProps.insert("some", mixedSome);
  mixedProps.insert("find", mixedFind);
  mixedProps.insert("findIndex", mixedFindIndex);
  mixedProps.insert("join", mixedJoin);
  mixedProps.insert("*", { kind: TypeCase.Object, shapeId: BUILT_IN_MIXED_READONLY_ID });
  shapes.insert(BUILT_IN_MIXED_READONLY_ID, new ObjectShape(mixedProps.moved(), null));
}

function buildRefShapes(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  // BuiltInUseRefId: { current: Object { shapeId: BuiltInRefValue } }
  addObject(shapes, BUILT_IN_USE_REF_ID, vecOf([["current", { kind: TypeCase.Object, shapeId: BUILT_IN_REF_VALUE_ID }]]));
  // BuiltInRefValue: { *: Object { shapeId: BuiltInRefValue } } (self-referencing)
  addObject(shapes, BUILT_IN_REF_VALUE_ID, vecOf([["*", { kind: TypeCase.Object, shapeId: BUILT_IN_REF_VALUE_ID }]]));
}

function buildStateShapes(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  // BuiltInSetState: function that freezes its argument
  const setState = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_SET_STATE_ID,
    false,
  );
  // BuiltInUseState: object with [0] = Poly (state), [1] = setState function
  addObject(
    shapes,
    BUILT_IN_USE_STATE_ID,
    vecOf([
      ["0", { kind: TypeCase.Poly }],
      ["1", setState],
    ]),
  );
  // BuiltInSetActionState
  const setActionState = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_SET_ACTION_STATE_ID,
    false,
  );
  // BuiltInUseActionState: [0] = Poly, [1] = setActionState function
  addObject(
    shapes,
    BUILT_IN_USE_ACTION_STATE_ID,
    vecOf([
      ["0", { kind: TypeCase.Poly }],
      ["1", setActionState],
    ]),
  );
  // BuiltInDispatch
  const dispatch = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_DISPATCH_ID,
    false,
  );
  // BuiltInUseReducer: [0] = Poly, [1] = dispatch function
  addObject(
    shapes,
    BUILT_IN_USE_REDUCER_ID,
    vecOf([
      ["0", { kind: TypeCase.Poly }],
      ["1", dispatch],
    ]),
  );
  // BuiltInStartTransition
  // Note: TS uses restParam: null for startTransition
  const startTransition = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_START_TRANSITION_ID,
    false,
  );
  // BuiltInUseTransition: [0] = Primitive (isPending), [1] = startTransition function
  addObject(
    shapes,
    BUILT_IN_USE_TRANSITION_ID,
    vecOf([
      ["0", { kind: TypeCase.Primitive }],
      ["1", startTransition],
    ]),
  );
  // BuiltInSetOptimistic
  const setOptimistic = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_SET_OPTIMISTIC_ID,
    false,
  );
  // BuiltInUseOptimistic: [0] = Poly, [1] = setOptimistic function
  addObject(
    shapes,
    BUILT_IN_USE_OPTIMISTIC_ID,
    vecOf([
      ["0", { kind: TypeCase.Poly }],
      ["1", setOptimistic],
    ]),
  );
}

function buildHookShapes(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  // BuiltInEffectEvent function shape (the return value of useEffectEvent)
  addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.ConditionallyMutate,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.ConditionallyMutate,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_EFFECT_EVENT_ID,
    false,
  );
}

function buildMiscShapes(shapes: Pinned<ShapeRegistry>): void {
  "use cold";
  // ReanimatedSharedValue: empty properties (matching TS)
  addObject(shapes, REANIMATED_SHARED_VALUE_ID, new Vec<[string, Type]>());
}

/** Build the reanimated module type. Ported from TS `getReanimatedModuleType`. */
export function getReanimatedModuleType(shapes: Pinned<ShapeRegistry>): Type {
  const reanimatedType = pinned(new Vec<[string, Type]>());
  // hooks that freeze args and return frozen value
  const frozenHooks = "useAnimatedStyle";
  const frozenHooks2 = "useAnimatedProps";
  const frozenHooks3 = "useAnimatedScrollHandler";
  const frozenHooks4 = "useAnimatedReaction";
  const frozenHooks5 = "useWorkletCallback";
  for (const hook of ["useFrameCallback", frozenHooks, frozenHooks2, frozenHooks3, frozenHooks4, frozenHooks5] as const) {
    const hookType = addHook(
      shapes,
      new HookSignatureBuilder(
        /* positionalParams */ new Vec<Effect>(),
        /* restParam */ Effect.Freeze,
        /* returnType */ { kind: TypeCase.Poly },
        ValueKind.Frozen,
        /* returnValueReason */ null,
        /* calleeEffect */ Effect.Read,
        HookKind.Custom,
        /* noAlias */ true,
        /* knownIncompatible */ null,
        /* aliasing */ null,
      ),
      null,
    );
    reanimatedType.push([hook, hookType]);
  }
  // hooks that return a mutable value (modelled as shared value)
  const mutableHooks = "useDerivedValue";
  for (const hook of ["useSharedValue", mutableHooks] as const) {
    const hookType = addHook(
      shapes,
      new HookSignatureBuilder(
        /* positionalParams */ new Vec<Effect>(),
        /* restParam */ Effect.Freeze,
        /* returnType */ { kind: TypeCase.Object, shapeId: REANIMATED_SHARED_VALUE_ID },
        ValueKind.Mutable,
        /* returnValueReason */ null,
        /* calleeEffect */ Effect.Read,
        HookKind.Custom,
        /* noAlias */ true,
        /* knownIncompatible */ null,
        /* aliasing */ null,
      ),
      null,
    );
    reanimatedType.push([hook, hookType]);
  }
  // functions that return mutable value
  const funcs = "withSpring";
  const funcs2 = "createAnimatedPropAdapter";
  const funcs3 = "withDecay";
  const funcs4 = "withRepeat";
  const funcs5 = "runOnUI";
  const funcs6 = "executeOnUIRuntimeSync";
  for (const funcName of ["withTiming", funcs, funcs2, funcs3, funcs4, funcs5, funcs6] as const) {
    const funcType = addFunction(
      shapes,
      new Vec<[string, Type]>(),
      new FunctionSignatureBuilder(
        /* positionalParams */ new Vec<Effect>(),
        /* restParam */ Effect.Read,
        /* returnType */ { kind: TypeCase.Poly },
        ValueKind.Mutable,
        /* returnValueReason */ null,
        /* calleeEffect */ Effect.Read,
        /* noAlias */ true,
        /* mutableOnlyIfOperandsAreMutable */ false,
        /* impure */ false,
        /* knownIncompatible */ null,
        /* canonicalName */ null,
        /* aliasing */ null,
      ),
      null,
      false,
    );
    reanimatedType.push([funcName, funcType]);
  }
  return addObject(shapes, null, reanimatedType);
}

/**
 * Build the default globals registry. This corresponds to TS `DEFAULT_GLOBALS`.
 *
 * Requires a mutable reference to the shapes registry because some globals
 * (like Object.keys, Array.isArray) register new shapes.
 */
function buildDefaultGlobals(shapes: Pinned<ShapeRegistry>): GlobalRegistry {
  "use cold";
  const globals = pinned(GlobalRegistry.new());
  // React APIs — returns the list so we can reuse them for the React namespace
  const reactApis = pinned(buildReactApis(shapes, globals));
  // Untyped globals (treated as Poly) — must come before typed globals
  // so typed definitions take priority (matching TS ordering)
  for (const name of UNTYPED_GLOBALS) globals.insert(name, { kind: TypeCase.Poly });
  // Typed JS globals (overwrites Poly entries from UNTYPED_GLOBALS).
  // Returns the list of typed globals for use as globalThis/global properties.
  const typedGlobals = pinned(buildTypedGlobals(shapes, globals, reactApis));
  // globalThis and global — populated with all typed globals as properties
  // (matching TS: `addObject(DEFAULT_SHAPES, 'globalThis', TYPED_GLOBALS)`)
  globals.insert(
    "globalThis",
    addObject(shapes, "globalThis", vecOf<[string, Type]>(typedGlobals.all().map(x => [x[0], cloneType(x[1])]))),
  );
  globals.insert("global", addObject(shapes, "global", typedGlobals));
  return globals.moved();
}

const UNTYPED_GLOBALS: Lasting<string[]> = [
  "Object",
  "Function",
  "RegExp",
  "Date",
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
  "EvalError",
  "DataView",
  "Float32Array",
  "Float64Array",
  "Int8Array",
  "Int16Array",
  "Int32Array",
  "WeakMap",
  "Uint8Array",
  "Uint8ClampedArray",
  "Uint16Array",
  "Uint32Array",
  "ArrayBuffer",
  "JSON",
  "console",
  "eval",
];

/**
 * Build the React API types (REACT_APIS from TS). Returns the list of (name, type) pairs
 * so they can be reused as properties of the React namespace object (matching TS behavior
 * where the SAME type objects are used in both DEFAULT_GLOBALS and the React namespace).
 */
function buildReactApis(shapes: Pinned<ShapeRegistry>, globals: Pinned<GlobalRegistry>): Vec<[string, Type]> {
  "use cold";
  const reactApis = pinned(new Vec<[string, Type]>());
  // useContext
  const useContext = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      ValueReason.Context,
      /* calleeEffect */ Effect.Read,
      HookKind.UseContext,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_USE_CONTEXT_HOOK_ID,
  );
  reactApis.push(["useContext", useContext]);
  // useState
  const useState = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_USE_STATE_ID },
      ValueKind.Frozen,
      ValueReason.State,
      /* calleeEffect */ Effect.Read,
      HookKind.UseState,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    null,
  );
  reactApis.push(["useState", useState]);
  // useActionState
  const useActionState = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_USE_ACTION_STATE_ID },
      ValueKind.Frozen,
      ValueReason.State,
      /* calleeEffect */ Effect.Read,
      HookKind.UseActionState,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    null,
  );
  reactApis.push(["useActionState", useActionState]);
  // useReducer
  const useReducer = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_USE_REDUCER_ID },
      ValueKind.Frozen,
      ValueReason.ReducerState,
      /* calleeEffect */ Effect.Read,
      HookKind.UseReducer,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    null,
  );
  reactApis.push(["useReducer", useReducer]);
  // useRef
  const useRef = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Capture,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_USE_REF_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.UseRef,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    null,
  );
  reactApis.push(["useRef", useRef]);
  // useImperativeHandle
  const useImperativeHandle = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.UseImperativeHandle,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    null,
  );
  reactApis.push(["useImperativeHandle", useImperativeHandle]);
  // useMemo
  const useMemo = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.UseMemo,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    null,
  );
  reactApis.push(["useMemo", useMemo]);
  // useCallback
  const useCallback = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.UseCallback,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    null,
  );
  reactApis.push(["useCallback", useCallback]);
  // useEffect (with aliasing signature)
  const useEffect = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.UseEffect,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      new AliasingSignatureConfig(
        /* receiver */ "@receiver",
        /* params */ new Vec<string>(),
        /* rest */ "@rest",
        /* returns */ "@returns",
        /* temporaries */ vecOf<string>(["@effect"]),
        vecOf([
          { kind: AliasingEffectConfigKind.Freeze, value: "@rest", reason: ValueReason.Effect },
          { kind: AliasingEffectConfigKind.Create, into: "@effect", value: ValueKind.Frozen, reason: ValueReason.KnownReturnSignature },
          { kind: AliasingEffectConfigKind.Capture, from: "@rest", into: "@effect" },
          { kind: AliasingEffectConfigKind.Create, into: "@returns", value: ValueKind.Primitive, reason: ValueReason.KnownReturnSignature },
        ]),
      ),
    ),
    BUILT_IN_USE_EFFECT_HOOK_ID,
  );
  reactApis.push(["useEffect", useEffect]);
  // useLayoutEffect
  const useLayoutEffect = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.UseLayoutEffect,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_USE_LAYOUT_EFFECT_HOOK_ID,
  );
  reactApis.push(["useLayoutEffect", useLayoutEffect]);
  // useInsertionEffect
  const useInsertionEffect = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.UseInsertionEffect,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_USE_INSERTION_EFFECT_HOOK_ID,
  );
  reactApis.push(["useInsertionEffect", useInsertionEffect]);
  // useTransition
  const useTransition = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_USE_TRANSITION_ID },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.UseTransition,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    null,
  );
  reactApis.push(["useTransition", useTransition]);
  // useOptimistic
  const useOptimistic = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_USE_OPTIMISTIC_ID },
      ValueKind.Frozen,
      ValueReason.State,
      /* calleeEffect */ Effect.Read,
      HookKind.UseOptimistic,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    null,
  );
  reactApis.push(["useOptimistic", useOptimistic]);
  // use (not a hook, it's a function)
  const useFn = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_USE_OPERATOR_ID,
    false,
  );
  reactApis.push(["use", useFn]);
  // useEffectEvent
  const useEffectEvent = addHook(
    shapes,
    new HookSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      {
        kind: TypeCase.Function,
        shapeId: BUILT_IN_EFFECT_EVENT_ID,
        returnType: boxed<Type>({ kind: TypeCase.Poly }),
        isConstructor: false,
      },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      HookKind.UseEffectEvent,
      /* noAlias */ false,
      /* knownIncompatible */ null,
      /* aliasing */ null,
    ),
    BUILT_IN_USE_EFFECT_EVENT_ID,
  );
  reactApis.push(["useEffectEvent", useEffectEvent]);
  // Insert all React APIs as standalone globals
  const all = reactApis.all();
  for (const [name, ty] of all) globals.insert(name, cloneType(ty));
  return reactApis.moved();
}

/** Build typed globals and return them as a list for use as globalThis/global properties. */
function buildTypedGlobals(
  shapes: Pinned<ShapeRegistry>,
  globals: Pinned<GlobalRegistry>,
  reactApis: Pinned<Vec<[string, Type]>>,
): Vec<[string, Type]> {
  "use cold";
  const typedGlobals = pinned(new Vec<[string, Type]>());
  // Object
  // Only keys are captured, and keys are immutable
  const objKeys = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      new AliasingSignatureConfig(
        /* receiver */ "@receiver",
        /* params */ vecOf<string>(["@object"]),
        /* rest */ null,
        /* returns */ "@returns",
        /* temporaries */ new Vec<string>(),
        /* effects */ vecOf<AliasingEffectConfig>([
          { kind: AliasingEffectConfigKind.Create, into: "@returns", value: ValueKind.Mutable, reason: ValueReason.KnownReturnSignature },
          { kind: AliasingEffectConfigKind.ImmutableCapture, from: "@object", into: "@returns" },
        ]),
      ),
    ),
    null,
    false,
  );
  const objFromEntries = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.ConditionallyMutate]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_OBJECT_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  // Object values are captured into the return
  const objEntries = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Capture]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      new AliasingSignatureConfig(
        /* receiver */ "@receiver",
        /* params */ vecOf<string>(["@object"]),
        /* rest */ null,
        /* returns */ "@returns",
        /* temporaries */ new Vec<string>(),
        /* effects */ vecOf<AliasingEffectConfig>([
          { kind: AliasingEffectConfigKind.Create, into: "@returns", value: ValueKind.Mutable, reason: ValueReason.KnownReturnSignature },
          { kind: AliasingEffectConfigKind.Capture, from: "@object", into: "@returns" },
        ]),
      ),
    ),
    null,
    false,
  );
  // Object values are captured into the return
  const objValues = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Capture]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      new AliasingSignatureConfig(
        /* receiver */ "@receiver",
        /* params */ vecOf<string>(["@object"]),
        /* rest */ null,
        /* returns */ "@returns",
        /* temporaries */ new Vec<string>(),
        /* effects */ vecOf<AliasingEffectConfig>([
          { kind: AliasingEffectConfigKind.Create, into: "@returns", value: ValueKind.Mutable, reason: ValueReason.KnownReturnSignature },
          { kind: AliasingEffectConfigKind.Capture, from: "@object", into: "@returns" },
        ]),
      ),
    ),
    null,
    false,
  );
  const objectGlobal = addObject(
    shapes,
    "Object",
    vecOf([
      ["keys", objKeys],
      ["fromEntries", objFromEntries],
      ["entries", objEntries],
      ["values", objValues],
    ]),
  );
  typedGlobals.push(["Object", cloneType(objectGlobal)]);
  globals.insert("Object", objectGlobal);
  // Array
  const arrayIsArray = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.Read]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Primitive },
      ValueKind.Primitive,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const arrayFrom = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.ConditionallyMutateIterator, Effect.ConditionallyMutate, Effect.ConditionallyMutate]),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const arrayOf2 = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_ARRAY_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const arrayGlobal = addObject(
    shapes,
    "Array",
    vecOf([
      ["isArray", arrayIsArray],
      ["from", arrayFrom],
      ["of", arrayOf2],
    ]),
  );
  typedGlobals.push(["Array", cloneType(arrayGlobal)]);
  // Math
  globals.insert("Array", arrayGlobal);
  const mathFns = pinned(new Vec<[string, Type]>());
  mathFns.reserve(6);
  for (const item of ["max", "min", "trunc", "ceil", "floor", "pow"] as const) mathFns.push([item, purePrimitiveFn(shapes)]);
  mathFns.push(["PI", { kind: TypeCase.Primitive }]);
  // Math.random is impure
  const mathRandom = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ true,
      /* knownIncompatible */ null,
      /* canonicalName */ "Math.random",
      /* aliasing */ null,
    ),
    null,
    false,
  );
  mathFns.push(["random", mathRandom]);
  const mathGlobal = addObject(shapes, "Math", mathFns);
  typedGlobals.push(["Math", cloneType(mathGlobal)]);
  globals.insert("Math", mathGlobal);
  // performance
  const perfNow = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ true,
      /* knownIncompatible */ null,
      /* canonicalName */ "performance.now",
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const perfGlobal = addObject(shapes, "performance", vecOf<[string, Type]>([["now", perfNow]]));
  typedGlobals.push(["performance", cloneType(perfGlobal)]);
  globals.insert("performance", perfGlobal);
  // Date
  const dateNow = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Read,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ true,
      /* knownIncompatible */ null,
      /* canonicalName */ "Date.now",
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const dateGlobal = addObject(shapes, "Date", vecOf<[string, Type]>([["now", dateNow]]));
  typedGlobals.push(["Date", cloneType(dateGlobal)]);
  // console
  globals.insert("Date", dateGlobal);
  const consoleMethods = pinned(new Vec<[string, Type]>());
  consoleMethods.reserve(6);
  for (const item of ["error", "info", "log", "table", "trace", "warn"] as const) consoleMethods.push([item, purePrimitiveFn(shapes)]);
  const consoleGlobal = addObject(shapes, "console", consoleMethods);
  typedGlobals.push(["console", cloneType(consoleGlobal)]);
  globals.insert("console", consoleGlobal);
  // Simple global functions returning Primitive
  const all: Lasting<string[]> = [
    "Boolean",
    "Number",
    "String",
    "parseInt",
    "parseFloat",
    "isNaN",
    "isFinite",
    "encodeURI",
    "encodeURIComponent",
    "decodeURI",
    "decodeURIComponent",
  ];
  for (const name of all) {
    const f = purePrimitiveFn(shapes);
    typedGlobals.push([name, cloneType(f)]);
    globals.insert(name, f);
  }
  // Primitive globals
  typedGlobals.push(["Infinity", { kind: TypeCase.Primitive }]);
  globals.insert("Infinity", { kind: TypeCase.Primitive });
  typedGlobals.push(["NaN", { kind: TypeCase.Primitive }]);
  globals.insert("NaN", { kind: TypeCase.Primitive });
  // Map, Set, WeakMap, WeakSet constructors
  const mapCtor = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.ConditionallyMutateIterator]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_MAP_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    true,
  );
  typedGlobals.push(["Map", cloneType(mapCtor)]);
  globals.insert("Map", mapCtor);
  const setCtor = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.ConditionallyMutateIterator]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_SET_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    true,
  );
  typedGlobals.push(["Set", cloneType(setCtor)]);
  globals.insert("Set", setCtor);
  const weakMapCtor = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.ConditionallyMutateIterator]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_WEAK_MAP_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    true,
  );
  typedGlobals.push(["WeakMap", cloneType(weakMapCtor)]);
  globals.insert("WeakMap", weakMapCtor);
  const weakSetCtor = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ vecOf<Effect>([Effect.ConditionallyMutateIterator]),
      /* restParam */ null,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_WEAK_SET_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    true,
  );
  typedGlobals.push(["WeakSet", cloneType(weakSetCtor)]);
  globals.insert("WeakSet", weakSetCtor);
  // React global object — reuses the same REACT_APIS types (matching TS behavior
  // where the same type objects are used as both standalone globals and React.* properties)
  const reactCreateElement = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const reactCloneElement = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  const reactCreateRef = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Capture,
      /* returnType */ { kind: TypeCase.Object, shapeId: BUILT_IN_USE_REF_ID },
      ValueKind.Mutable,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  // Build React namespace properties from react_apis + React-specific functions
  reactApis.push(["createElement", reactCreateElement]);
  reactApis.push(["cloneElement", reactCloneElement]);
  reactApis.push(["createRef", reactCreateRef]);
  const reactGlobal = addObject(shapes, null, reactApis);
  typedGlobals.push(["React", cloneType(reactGlobal)]);
  globals.insert("React", reactGlobal);
  // _jsx (used by JSX transform)
  const jsxFn = addFunction(
    shapes,
    new Vec<[string, Type]>(),
    new FunctionSignatureBuilder(
      /* positionalParams */ new Vec<Effect>(),
      /* restParam */ Effect.Freeze,
      /* returnType */ { kind: TypeCase.Poly },
      ValueKind.Frozen,
      /* returnValueReason */ null,
      /* calleeEffect */ Effect.Read,
      /* noAlias */ false,
      /* mutableOnlyIfOperandsAreMutable */ false,
      /* impure */ false,
      /* knownIncompatible */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
    ),
    null,
    false,
  );
  typedGlobals.push(["_jsx", cloneType(jsxFn)]);
  globals.insert("_jsx", jsxFn);
  return typedGlobals.moved();
}

// From src/react_compiler/hir/globals.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
