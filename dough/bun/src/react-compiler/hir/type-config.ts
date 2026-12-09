"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import type { ArrayHashMap } from "../../collections/array-hash-map.ts";
import type { Effect } from "./index.ts";
import { arrayHashMapDuplicate } from "../index.ts";

function cloneAliasingEffectConfig(aliasingEffectConfig: AliasingEffectConfig): AliasingEffectConfig {
  switch (aliasingEffectConfig.kind) {
    case AliasingEffectConfigKind.Freeze:
      return { kind: AliasingEffectConfigKind.Freeze, value: aliasingEffectConfig.value, reason: aliasingEffectConfig.reason };
    case AliasingEffectConfigKind.Create:
      return {
        kind: AliasingEffectConfigKind.Create,
        into: aliasingEffectConfig.into,
        value: aliasingEffectConfig.value,
        reason: aliasingEffectConfig.reason,
      };
    case AliasingEffectConfigKind.CreateFrom:
      return { kind: AliasingEffectConfigKind.CreateFrom, from: aliasingEffectConfig.from, into: aliasingEffectConfig.into };
    case AliasingEffectConfigKind.Assign:
      return { kind: AliasingEffectConfigKind.Assign, from: aliasingEffectConfig.from, into: aliasingEffectConfig.into };
    case AliasingEffectConfigKind.Alias:
      return { kind: AliasingEffectConfigKind.Alias, from: aliasingEffectConfig.from, into: aliasingEffectConfig.into };
    case AliasingEffectConfigKind.Capture:
      return { kind: AliasingEffectConfigKind.Capture, from: aliasingEffectConfig.from, into: aliasingEffectConfig.into };
    case AliasingEffectConfigKind.ImmutableCapture:
      return { kind: AliasingEffectConfigKind.ImmutableCapture, from: aliasingEffectConfig.from, into: aliasingEffectConfig.into };
    case AliasingEffectConfigKind.Impure:
      return { kind: AliasingEffectConfigKind.Impure, place: aliasingEffectConfig.place };
    case AliasingEffectConfigKind.Mutate:
      return { kind: AliasingEffectConfigKind.Mutate, value: aliasingEffectConfig.value };
    case AliasingEffectConfigKind.MutateTransitiveConditionally:
      return { kind: AliasingEffectConfigKind.MutateTransitiveConditionally, value: aliasingEffectConfig.value };
    case AliasingEffectConfigKind.Apply:
      return {
        kind: AliasingEffectConfigKind.Apply,
        receiver: aliasingEffectConfig.receiver,
        function_: aliasingEffectConfig.function_,
        mutatesFunction: aliasingEffectConfig.mutatesFunction,
        args: pinned(aliasingEffectConfig.args.clone()),
        into: aliasingEffectConfig.into,
      };
  }
}

export function cloneTypeConfig(typeConfig: TypeConfig): TypeConfig {
  switch (typeConfig.kind) {
    case TypeConfigKind.Object:
      return { kind: TypeConfigKind.Object, value: typeConfig.value.clone() };
    case TypeConfigKind.Function:
      return { kind: TypeConfigKind.Function, value: pinned(typeConfig.value.clone()) };
    case TypeConfigKind.Hook:
      return { kind: TypeConfigKind.Hook, value: pinned(typeConfig.value.clone()) };
    case TypeConfigKind.TypeReference:
      return { kind: TypeConfigKind.TypeReference, value: typeConfig.value };
  }
}

/** Mirrors TS `ValueKind` enum for use in config. */
export const enum ValueKind {
  Mutable,
  Frozen,
  Primitive,
  MaybeFrozen,
  Global,
  Context,
}

/** Mirrors TS `ValueReason` enum for use in config. */
export const enum ValueReason {
  KnownReturnSignature,
  State,
  ReducerState,
  Context,
  Effect,
  HookCaptured,
  HookReturn,
  Global,
  JsxCaptured,
  StoreLocal,
  ReactiveFunctionArgument,
  Other,
}

export const enum AliasingEffectConfigKind {
  Freeze,
  Create,
  CreateFrom,
  Assign,
  Alias,
  Capture,
  ImmutableCapture,
  Impure,
  Mutate,
  MutateTransitiveConditionally,
  Apply,
}
export type AliasingEffectConfig =
  | { readonly kind: AliasingEffectConfigKind.Freeze; readonly value: string; readonly reason: ValueReason }
  | { readonly kind: AliasingEffectConfigKind.Create; readonly into: string; readonly value: ValueKind; readonly reason: ValueReason }
  | { readonly kind: AliasingEffectConfigKind.CreateFrom; readonly from: string; readonly into: string }
  | { readonly kind: AliasingEffectConfigKind.Assign; readonly from: string; readonly into: string }
  | { readonly kind: AliasingEffectConfigKind.Alias; readonly from: string; readonly into: string }
  | { readonly kind: AliasingEffectConfigKind.Capture; readonly from: string; readonly into: string }
  | { readonly kind: AliasingEffectConfigKind.ImmutableCapture; readonly from: string; readonly into: string }
  | { readonly kind: AliasingEffectConfigKind.Impure; readonly place: string }
  | { readonly kind: AliasingEffectConfigKind.Mutate; readonly value: string }
  | { readonly kind: AliasingEffectConfigKind.MutateTransitiveConditionally; readonly value: string }
  | {
      readonly kind: AliasingEffectConfigKind.Apply;
      readonly receiver: string;
      readonly function_: string;
      readonly mutatesFunction: boolean;
      readonly args: Pinned<Vec<ApplyArgConfig>>;
      readonly into: string;
    };

export const enum ApplyArgConfigKind {
  Place,
  Spread,
  Hole,
}
export type ApplyArgConfig =
  | { readonly kind: ApplyArgConfigKind.Place; readonly value: string }
  | { readonly kind: ApplyArgConfigKind.Spread; readonly place: string }
  | { readonly kind: ApplyArgConfigKind.Hole };

/** Aliasing signature config (compile-time descriptor; not deserialized at runtime). */
export class AliasingSignatureConfig implements Value {
  constructor(
    readonly receiver: string,
    readonly params: Pinned<Vec<string>>,
    readonly rest: string | null,
    readonly returns: string,
    readonly temporaries: Pinned<Vec<string>>,
    readonly effects: Pinned<Vec<AliasingEffectConfig>>,
  ) {}

  clone(): AliasingSignatureConfig {
    return new AliasingSignatureConfig(
      this.receiver,
      this.params.clone(),
      this.rest,
      this.returns,
      this.temporaries.clone(),
      vecOf(this.effects.all().map(x => cloneAliasingEffectConfig(x))),
    );
  }
}

export const enum TypeConfigKind {
  Object,
  Function,
  Hook,
  TypeReference,
}
export type TypeConfig =
  | { readonly kind: TypeConfigKind.Object; readonly value: ObjectTypeConfig }
  | { readonly kind: TypeConfigKind.Function; readonly value: Pinned<FunctionTypeConfig> }
  | { readonly kind: TypeConfigKind.Hook; readonly value: Pinned<HookTypeConfig> }
  | { readonly kind: TypeConfigKind.TypeReference; readonly value: TypeReferenceConfig };

export class ObjectTypeConfig implements Value {
  constructor(readonly properties: Pinned<ArrayHashMap<string, TypeConfig>> | null) {}

  clone(): ObjectTypeConfig {
    const properties = this.properties;
    return new ObjectTypeConfig(properties !== null ? arrayHashMapDuplicate(properties) : null);
  }
}

export class FunctionTypeConfig implements Value {
  constructor(
    readonly positionalParams: Inline<Pinned<Vec<Effect>>>,
    readonly restParam: Effect | null,
    readonly calleeEffect: Effect,
    readonly returnType: Gc<Ref<TypeConfig>>,
    readonly returnValueKind: ValueKind,
    readonly noAlias: boolean | null,
    readonly mutableOnlyIfOperandsAreMutable: boolean | null,
    readonly impure: boolean | null,
    readonly canonicalName: string | null,
    readonly aliasing: AliasingSignatureConfig | null,
    readonly knownIncompatible: string | null,
  ) {}

  clone(this: Pinned<FunctionTypeConfig>): FunctionTypeConfig {
    const aliasing = this.aliasing;
    return new FunctionTypeConfig(
      this.positionalParams.clone(),
      this.restParam,
      this.calleeEffect,
      boxed(cloneTypeConfig(this.returnType.value)),
      this.returnValueKind,
      this.noAlias,
      this.mutableOnlyIfOperandsAreMutable,
      this.impure,
      this.canonicalName,
      aliasing !== null ? aliasing.clone() : null,
      this.knownIncompatible,
    );
  }
}

export class HookTypeConfig implements Value {
  constructor(
    public positionalParams: Pinned<Vec<Effect>> | null,
    readonly restParam: Effect | null,
    readonly returnType: Gc<Ref<TypeConfig>>,
    readonly returnValueKind: ValueKind | null,
    readonly noAlias: boolean | null,
    readonly aliasing: AliasingSignatureConfig | null,
    readonly knownIncompatible: string | null,
  ) {}

  clone(this: Pinned<HookTypeConfig>): HookTypeConfig {
    const positionalParams = this.positionalParams;
    const aliasing = this.aliasing;
    return new HookTypeConfig(
      positionalParams !== null ? positionalParams.clone() : null,
      this.restParam,
      boxed(cloneTypeConfig(this.returnType.value)),
      this.returnValueKind,
      this.noAlias,
      aliasing !== null ? aliasing.clone() : null,
      this.knownIncompatible,
    );
  }
}

export const enum BuiltInTypeRef {
  Any,
  Ref,
  Array,
  Primitive,
  MixedReadonly,
}

export class TypeReferenceConfig implements Value {
  constructor(readonly name: BuiltInTypeRef) {}
}

// From src/react_compiler/hir/type_config.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
