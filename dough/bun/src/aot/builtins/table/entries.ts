"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { i64, int } from "dough";
import type { BuiltinClass, BuiltinId, BuiltinName, RuntimeFunction, RuntimeModule } from "../../../codegen/aot-builtin-ids.ts";

export const enum BuiltinKind {
  Namespace,
  Constructor,
  Function,
  Prototype,
  Method,
  Accessor,
  DataProperty,
  Constant,
  NativeBinding,
}

export type BuiltinFlags = u16;

type ModuleFlags = u8;

export type Platforms = u8;

export const enum Origin {
  Engine,
  Host,
}

export const enum Scope {
  Realm,
  Module,
}

export function mutabilityCmp(self: Mutability, other: Mutability): int {
  return orderOf(self, other);
}

export const enum Mutability {
  ChangesOnItsOwn,
  ConstantUnlessWritten,
  AlwaysLocked,
}

export const enum PrototypeKind {
  Unknown,
  Null,
  Builtin,
}
export type Prototype =
  | { readonly kind: PrototypeKind.Unknown }
  | { readonly kind: PrototypeKind.Null }
  | { readonly kind: PrototypeKind.Builtin; readonly value: BuiltinId };

export class ModuleLoad implements Value {
  constructor(
    readonly module: RuntimeModule,
    readonly exportsRead: Lasting<string[]> | null,
  ) {}
}

export class StartupLoad implements Value {
  constructor(
    readonly module: RuntimeModule,
    readonly exportsRead: Lasting<string[]> | null,
  ) {}
}

export class CallsForTexts implements Value {
  constructor(
    readonly argument: u8,
    readonly texts: Lasting<BuiltinName[]>,
    readonly calls: Lasting<RuntimeFunction[]>,
  ) {}
}

export const enum WrittenOperandKind {
  Function,
  Integer,
  Any,
  AnyFurther,
  PrimitivesFurther,
}
export type WrittenOperand =
  | { readonly kind: WrittenOperandKind.Function }
  | { readonly kind: WrittenOperandKind.Integer; readonly least: i64; readonly most: i64; readonly mayBeLeftOut: boolean }
  | { readonly kind: WrittenOperandKind.Any }
  | { readonly kind: WrittenOperandKind.AnyFurther }
  | {
      readonly kind: WrittenOperandKind.PrimitivesFurther;
      readonly null_: boolean;
      readonly boolean_: boolean;
      readonly number: boolean;
      readonly string_: boolean;
    };

export class QuietCall implements Value {
  constructor(
    readonly operands: Lasting<WrittenOperand[]>,
    readonly answersPrimitive: boolean,
  ) {}
}

export class Dependencies implements Value {
  constructor(
    public loads: Lasting<ModuleLoad[]>,
    readonly calls: Lasting<RuntimeFunction[]>,
    readonly callsForTexts: Lasting<CallsForTexts[]>,
    readonly callsWhereCallRunsOtherCode: Lasting<RuntimeFunction[]>,
    readonly callsThatRunNoOtherCode: Lasting<QuietCall[]>,
    readonly implementedBy: Lasting<RuntimeFunction[]>,
    readonly guessed: Lasting<RuntimeFunction[]>,
  ) {}
}

export class TypeName implements Value {
  constructor(
    readonly path: Lasting<string[]>,
    readonly isView: boolean,
  ) {}
}

export class ClassData implements Value {
  constructor(
    readonly parent: BuiltinClass | null,
    readonly constructor_: BuiltinId | null,
    readonly prototype: BuiltinId | null,
    public hasInstanceTest: boolean,
    readonly typeNames: Lasting<TypeName[]>,
  ) {}
}

export class ModuleData implements Value {
  constructor(
    readonly namespace: BuiltinId,
    readonly specifier: string,
    readonly flags: ModuleFlags,
    readonly exportsHoldingModuleObject: Lasting<BuiltinName[]>,
    readonly exportsHeldByNamespace: Lasting<BuiltinName[]>,
  ) {}
}

export const enum RuntimeFunctionRole {
  EngineBuiltin,
  HostBuiltin,
  CompilerFunction,
  Model,
}

export class RuntimeFunctionData implements Value {
  constructor(
    readonly function_: RuntimeFunction,
    readonly role: RuntimeFunctionRole,
    readonly file: string,
    readonly exportName: string,
    readonly platforms: Platforms,
  ) {}
}

export const BUILTIN_FLAGS_EVALUATES_TEXT: BuiltinFlags = 1 << 10;
export const BUILTIN_FLAGS_IS_CLOSED_TO_OTHER_NAMES: BuiltinFlags = 1 << 15;
export const BUILTIN_FLAGS_IS_COMPILER_HELPER: BuiltinFlags = 1 << 12;
export const BUILTIN_FLAGS_IS_DEFAULT_EXPORT: BuiltinFlags = 1 << 13;
export const BUILTIN_FLAGS_IS_GLOBAL_OBJECT: BuiltinFlags = 1 << 1;
export const BUILTIN_FLAGS_IS_LAZILY_CREATED: BuiltinFlags = 1 << 7;
export const BUILTIN_FLAGS_IS_LOCKED_OBJECT: BuiltinFlags = 1 << 2;
export const BUILTIN_FLAGS_IS_OWN_PROPERTY_OF_INSTANCES: BuiltinFlags = 1 << 6;
export const BUILTIN_FLAGS_LISTS_ALL_MEMBERS: BuiltinFlags = 1 << 0;
export const BUILTIN_FLAGS_LOADS_MODULE_BY_NAME: BuiltinFlags = 1 << 9;
export const BUILTIN_FLAGS_REQUIRES_HOLDER_AS_THIS: BuiltinFlags = 1 << 3;
export const BUILTIN_FLAGS_RUNS_UNSEEN_CODE: BuiltinFlags = 1 << 11;
export const MODULE_FLAGS_HAS_OPEN_NAMESPACE: ModuleFlags = 1 << 1;
export const MODULE_FLAGS_HAS_SOURCE: ModuleFlags = 1 << 0;
export const MODULE_FLAGS_IS_ES_MODULE: ModuleFlags = 1 << 3;
export const MODULE_FLAGS_IS_PUBLIC: ModuleFlags = 1 << 4;
export const MODULE_FLAGS_LISTS_ALL_EXPORTS: ModuleFlags = 1 << 2;
export const PLATFORMS_ANDROID: Platforms = 1 << 4;
export const PLATFORMS_DARWIN: Platforms = 1 << 0;
export const PLATFORMS_FREEBSD: Platforms = 1 << 3;
export const PLATFORMS_LINUX: Platforms = 1 << 1;
export const PLATFORMS_WINDOWS: Platforms = 1 << 2;
