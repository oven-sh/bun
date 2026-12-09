"use on demand";
"use among threads";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, vecOf } from "../../../rust/vec.ts";
import { Effect } from "./index.ts";
import {
  type AliasingEffectConfig,
  AliasingEffectConfigKind,
  AliasingSignatureConfig,
  BuiltInTypeRef,
  FunctionTypeConfig,
  HookTypeConfig,
  ObjectTypeConfig,
  type TypeConfig,
  TypeConfigKind,
  TypeReferenceConfig,
  ValueKind,
  ValueReason,
} from "./type-config.ts";
import {
  indexMapExtend,
  indexMapExtend_StrTypeConfigStrAndTypeConfigs10,
  indexMapExtend_StrTypeConfigStrAndTypeConfigs2,
  indexMapExtend_StrTypeConfigStrAndTypeConfigs3,
  indexMapFrom,
} from "../index.ts";

function primitiveFn(positionalParams: Pinned<Vec<Effect>>, restParam: Effect): TypeConfig {
  return {
    kind: TypeConfigKind.Function,
    value: new FunctionTypeConfig(
      positionalParams.moved(),
      restParam,
      /* calleeEffect */ Effect.Read,
      /* returnType */ boxed<TypeConfig>({
        kind: TypeConfigKind.TypeReference,
        value: new TypeReferenceConfig(BuiltInTypeRef.Primitive),
      }),
      ValueKind.Primitive,
      /* noAlias */ null,
      /* mutableOnlyIfOperandsAreMutable */ null,
      /* impure */ null,
      /* canonicalName */ null,
      /* aliasing */ null,
      /* knownIncompatible */ null,
    ),
  };
}

/**
 * Returns type configuration for known third-party modules that are
 * incompatible with memoization. Ported from TS `defaultModuleTypeProvider`.
 *
 * Also includes the test-fixture modules `shared-runtime`, `ReactCompilerTest`,
 * and `useDefaultExportNotTypedAsHook`, ported from upstream's
 * `compiler/packages/snap/src/sprout/shared-runtime-type-provider.ts`.
 */
export function defaultModuleTypeProvider(moduleName: string): TypeConfig | null {
  if (moduleName === "shared-runtime") {
    return {
      kind: TypeConfigKind.Object,
      value: new ObjectTypeConfig(
        indexMapFrom<Lasting<[string, TypeConfig][]>>(
          [
            ["default", primitiveFn(new Vec<Effect>(), Effect.Read)],
            ["graphql", primitiveFn(new Vec<Effect>(), Effect.Read)],
            ["typedArrayPush", primitiveFn(vecOf<Effect>([Effect.Store, Effect.Capture]), Effect.Capture)],
            ["typedLog", primitiveFn(new Vec<Effect>(), Effect.Read)],
            [
              "typedCapture",
              {
                kind: TypeConfigKind.Function,
                value: new FunctionTypeConfig(
                  /* positionalParams */ vecOf<Effect>([Effect.Read]),
                  /* restParam */ null,
                  /* calleeEffect */ Effect.Read,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Array),
                  }),
                  ValueKind.Mutable,
                  /* noAlias */ null,
                  /* mutableOnlyIfOperandsAreMutable */ null,
                  /* impure */ null,
                  /* canonicalName */ null,
                  new AliasingSignatureConfig(
                    /* receiver */ "@receiver",
                    /* params */ vecOf<string>(["@value"]),
                    /* rest */ null,
                    /* returns */ "@return",
                    /* temporaries */ new Vec<string>(),
                    /* effects */ vecOf<AliasingEffectConfig>([
                      {
                        kind: AliasingEffectConfigKind.Create,
                        into: "@return",
                        value: ValueKind.Mutable,
                        reason: ValueReason.KnownReturnSignature,
                      },
                      { kind: AliasingEffectConfigKind.Capture, from: "@value", into: "@return" },
                    ]),
                  ),
                  /* knownIncompatible */ null,
                ),
              },
            ],
            [
              "typedCreateFrom",
              {
                kind: TypeConfigKind.Function,
                value: new FunctionTypeConfig(
                  /* positionalParams */ vecOf<Effect>([Effect.Read]),
                  /* restParam */ null,
                  /* calleeEffect */ Effect.Read,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                  }),
                  ValueKind.Mutable,
                  /* noAlias */ null,
                  /* mutableOnlyIfOperandsAreMutable */ null,
                  /* impure */ null,
                  /* canonicalName */ null,
                  new AliasingSignatureConfig(
                    /* receiver */ "@receiver",
                    /* params */ vecOf<string>(["@value"]),
                    /* rest */ null,
                    /* returns */ "@return",
                    /* temporaries */ new Vec<string>(),
                    /* effects */ vecOf<AliasingEffectConfig>([
                      { kind: AliasingEffectConfigKind.CreateFrom, from: "@value", into: "@return" },
                    ]),
                  ),
                  /* knownIncompatible */ null,
                ),
              },
            ],
            [
              "typedMutate",
              {
                kind: TypeConfigKind.Function,
                value: new FunctionTypeConfig(
                  /* positionalParams */ vecOf<Effect>([Effect.Read, Effect.Capture]),
                  /* restParam */ null,
                  /* calleeEffect */ Effect.Store,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Primitive),
                  }),
                  ValueKind.Primitive,
                  /* noAlias */ null,
                  /* mutableOnlyIfOperandsAreMutable */ null,
                  /* impure */ null,
                  /* canonicalName */ null,
                  new AliasingSignatureConfig(
                    /* receiver */ "@receiver",
                    /* params */ vecOf<string>(["@object", "@value"]),
                    /* rest */ null,
                    /* returns */ "@return",
                    /* temporaries */ new Vec<string>(),
                    /* effects */ vecOf<AliasingEffectConfig>([
                      {
                        kind: AliasingEffectConfigKind.Create,
                        into: "@return",
                        value: ValueKind.Primitive,
                        reason: ValueReason.KnownReturnSignature,
                      },
                      { kind: AliasingEffectConfigKind.Mutate, value: "@object" },
                      { kind: AliasingEffectConfigKind.Capture, from: "@value", into: "@object" },
                    ]),
                  ),
                  /* knownIncompatible */ null,
                ),
              },
            ],
            [
              "useFreeze",
              {
                kind: TypeConfigKind.Hook,
                value: new HookTypeConfig(
                  /* positionalParams */ null,
                  /* restParam */ null,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                  }),
                  /* returnValueKind */ null,
                  /* noAlias */ null,
                  /* aliasing */ null,
                  /* knownIncompatible */ null,
                ),
              },
            ],
            [
              "useFragment",
              {
                kind: TypeConfigKind.Hook,
                value: new HookTypeConfig(
                  /* positionalParams */ null,
                  /* restParam */ null,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.MixedReadonly),
                  }),
                  /* returnValueKind */ null,
                  /* noAlias */ true,
                  /* aliasing */ null,
                  /* knownIncompatible */ null,
                ),
              },
            ],
            [
              "useNoAlias",
              {
                kind: TypeConfigKind.Hook,
                value: new HookTypeConfig(
                  /* positionalParams */ null,
                  /* restParam */ null,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                  }),
                  ValueKind.Mutable,
                  /* noAlias */ true,
                  /* aliasing */ null,
                  /* knownIncompatible */ null,
                ),
              },
            ],
          ],
          indexMapExtend_StrTypeConfigStrAndTypeConfigs10,
        ),
      ),
    };
  }
  if (moduleName === "ReactCompilerTest") {
    return {
      kind: TypeConfigKind.Object,
      value: new ObjectTypeConfig(
        indexMapFrom<[[string, TypeConfig], [string, TypeConfig]]>(
          [
            ["useHookNotTypedAsHook", { kind: TypeConfigKind.TypeReference, value: new TypeReferenceConfig(BuiltInTypeRef.Any) }],
            [
              "notAhookTypedAsHook",
              {
                kind: TypeConfigKind.Hook,
                value: new HookTypeConfig(
                  /* positionalParams */ null,
                  /* restParam */ null,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                  }),
                  /* returnValueKind */ null,
                  /* noAlias */ null,
                  /* aliasing */ null,
                  /* knownIncompatible */ null,
                ),
              },
            ],
          ],
          indexMapExtend_StrTypeConfigStrAndTypeConfigs2,
        ),
      ),
    };
  }
  if (moduleName === "ReactCompilerKnownIncompatibleTest") {
    return {
      kind: TypeConfigKind.Object,
      value: new ObjectTypeConfig(
        indexMapFrom<[[string, TypeConfig], [string, TypeConfig], [string, TypeConfig]]>(
          [
            [
              "useKnownIncompatible",
              {
                kind: TypeConfigKind.Hook,
                value: new HookTypeConfig(
                  /* positionalParams */ new Vec<Effect>(),
                  /* restParam */ Effect.Read,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                  }),
                  /* returnValueKind */ null,
                  /* noAlias */ null,
                  /* aliasing */ null,
                  /* knownIncompatible */ "useKnownIncompatible is known to be incompatible",
                ),
              },
            ],
            [
              "useKnownIncompatibleIndirect",
              {
                kind: TypeConfigKind.Hook,
                value: new HookTypeConfig(
                  /* positionalParams */ new Vec<Effect>(),
                  /* restParam */ Effect.Read,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.Object,
                    value: new ObjectTypeConfig(
                      indexMapFrom<[[string, TypeConfig]]>(
                        [
                          [
                            "incompatible",
                            {
                              kind: TypeConfigKind.Function,
                              value: new FunctionTypeConfig(
                                /* positionalParams */ new Vec<Effect>(),
                                /* restParam */ Effect.Read,
                                /* calleeEffect */ Effect.Read,
                                /* returnType */ boxed<TypeConfig>({
                                  kind: TypeConfigKind.TypeReference,
                                  value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                                }),
                                ValueKind.Mutable,
                                /* noAlias */ null,
                                /* mutableOnlyIfOperandsAreMutable */ null,
                                /* impure */ null,
                                /* canonicalName */ null,
                                /* aliasing */ null,
                                /* knownIncompatible */ "useKnownIncompatibleIndirect returns an incompatible() function that is known incompatible",
                              ),
                            },
                          ],
                        ],
                        indexMapExtend,
                      ),
                    ),
                  }),
                  /* returnValueKind */ null,
                  /* noAlias */ null,
                  /* aliasing */ null,
                  /* knownIncompatible */ null,
                ),
              },
            ],
            [
              "knownIncompatible",
              {
                kind: TypeConfigKind.Function,
                value: new FunctionTypeConfig(
                  /* positionalParams */ new Vec<Effect>(),
                  /* restParam */ Effect.Read,
                  /* calleeEffect */ Effect.Read,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                  }),
                  ValueKind.Mutable,
                  /* noAlias */ null,
                  /* mutableOnlyIfOperandsAreMutable */ null,
                  /* impure */ null,
                  /* canonicalName */ null,
                  /* aliasing */ null,
                  /* knownIncompatible */ "useKnownIncompatible is known to be incompatible",
                ),
              },
            ],
          ],
          indexMapExtend_StrTypeConfigStrAndTypeConfigs3,
        ),
      ),
    };
  }
  if (moduleName === "useDefaultExportNotTypedAsHook") {
    return {
      kind: TypeConfigKind.Object,
      value: new ObjectTypeConfig(
        indexMapFrom<[[string, TypeConfig]]>(
          [["default", { kind: TypeConfigKind.TypeReference, value: new TypeReferenceConfig(BuiltInTypeRef.Any) }]],
          indexMapExtend,
        ),
      ),
    };
  }
  if (moduleName === "react-hook-form") {
    const returnType = boxed<TypeConfig>({
      kind: TypeConfigKind.Object,
      value: new ObjectTypeConfig(
        indexMapFrom<[[string, TypeConfig]]>(
          [
            [
              "watch",
              {
                kind: TypeConfigKind.Function,
                value: new FunctionTypeConfig(
                  /* positionalParams */ new Vec<Effect>(),
                  /* restParam */ Effect.Read,
                  /* calleeEffect */ Effect.Read,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                  }),
                  ValueKind.Mutable,
                  /* noAlias */ null,
                  /* mutableOnlyIfOperandsAreMutable */ null,
                  /* impure */ null,
                  /* canonicalName */ null,
                  /* aliasing */ null,
                  /* knownIncompatible */ "React Hook Form's `useForm()` API returns a `watch()` function which cannot be memoized safely.",
                ),
              },
            ],
          ],
          indexMapExtend,
        ),
      ),
    });
    return {
      kind: TypeConfigKind.Object,
      value: new ObjectTypeConfig(
        indexMapFrom<[[string, TypeConfig]]>(
          [
            [
              "useForm",
              {
                kind: TypeConfigKind.Hook,
                value: new HookTypeConfig(
                  /* positionalParams */ null,
                  /* restParam */ null,
                  returnType,
                  /* returnValueKind */ null,
                  /* noAlias */ null,
                  /* aliasing */ null,
                  /* knownIncompatible */ null,
                ),
              },
            ],
          ],
          indexMapExtend,
        ),
      ),
    };
  }
  if (moduleName === "@tanstack/react-table") {
    return {
      kind: TypeConfigKind.Object,
      value: new ObjectTypeConfig(
        indexMapFrom<[[string, TypeConfig]]>(
          [
            [
              "useReactTable",
              {
                kind: TypeConfigKind.Hook,
                value: new HookTypeConfig(
                  /* positionalParams */ new Vec<Effect>(),
                  /* restParam */ Effect.Read,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                  }),
                  /* returnValueKind */ null,
                  /* noAlias */ null,
                  /* aliasing */ null,
                  /* knownIncompatible */ "TanStack Table's `useReactTable()` API returns functions that cannot be memoized safely",
                ),
              },
            ],
          ],
          indexMapExtend,
        ),
      ),
    };
  }
  if (moduleName === "@tanstack/react-virtual") {
    return {
      kind: TypeConfigKind.Object,
      value: new ObjectTypeConfig(
        indexMapFrom<[[string, TypeConfig]]>(
          [
            [
              "useVirtualizer",
              {
                kind: TypeConfigKind.Hook,
                value: new HookTypeConfig(
                  /* positionalParams */ new Vec<Effect>(),
                  /* restParam */ Effect.Read,
                  /* returnType */ boxed<TypeConfig>({
                    kind: TypeConfigKind.TypeReference,
                    value: new TypeReferenceConfig(BuiltInTypeRef.Any),
                  }),
                  /* returnValueKind */ null,
                  /* noAlias */ null,
                  /* aliasing */ null,
                  /* knownIncompatible */ "TanStack Virtual's `useVirtualizer()` API returns functions that cannot be memoized safely",
                ),
              },
            ],
          ],
          indexMapExtend,
        ),
      ),
    };
  }
  return null;
}

// From src/react_compiler/hir/default_module_type_provider.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
