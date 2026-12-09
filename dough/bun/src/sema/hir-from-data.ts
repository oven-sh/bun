"use on demand";
"use among threads";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import type { Interner, SemaAtom } from "./atom.ts";
import type { ExprId } from "./hir.ts";
import { build } from "./hir-from-data/builder.ts";
import type { FileInInArena } from "./node.ts";

export function getValueOfHostValue(hostValue: HostValue): DataValue {
  switch (hostValue.kind) {
    case HostValueKind.Data:
      return hostValue.value;
    default:
      unreachable();
  }
}

export const enum DataValueKind {
  Undefined,
  Null,
  Boolean,
  Number,
  String,
  BigInt,
  Array,
  Object,
  Temporal,
}
export type DataValue =
  | { readonly kind: DataValueKind.Undefined }
  | { readonly kind: DataValueKind.Null }
  | { readonly kind: DataValueKind.Boolean; readonly value: boolean }
  | { readonly kind: DataValueKind.Number; readonly value: number }
  | { readonly kind: DataValueKind.String; readonly value: SemaAtom }
  | { readonly kind: DataValueKind.BigInt; readonly value: SemaAtom }
  | { readonly kind: DataValueKind.Array; readonly value: Lasting<DataValue[]> }
  | { readonly kind: DataValueKind.Object; readonly value: Lasting<[SemaAtom, DataValue][]> }
  | { readonly kind: DataValueKind.Temporal; readonly class_: SemaAtom; readonly text: SemaAtom };

export const enum DataModuleKind {
  Value,
  MarkedDefault,
  RuntimeRequire,
  NativeAddon,
  CompiledC,
  EmbeddedFile,
  FileInPlace,
  Database,
  Page,
}
export type DataModule =
  | { readonly kind: DataModuleKind.Value; readonly default_: DataValue; readonly exportsKeys: boolean }
  | { readonly kind: DataModuleKind.MarkedDefault; readonly value: DataValue }
  | {
      readonly kind: DataModuleKind.RuntimeRequire;
      readonly specifier: SemaAtom;
      readonly loaderType: SemaAtom | null;
      readonly member: SemaAtom | null;
    }
  | { readonly kind: DataModuleKind.NativeAddon; readonly path: SemaAtom }
  | { readonly kind: DataModuleKind.CompiledC; readonly path: SemaAtom; readonly functions: Lasting<SemaAtom[]> | null }
  | { readonly kind: DataModuleKind.EmbeddedFile; readonly path: SemaAtom }
  | { readonly kind: DataModuleKind.FileInPlace; readonly value: DataValue }
  | { readonly kind: DataModuleKind.Database; readonly path: SemaAtom; readonly place: DatabasePlace }
  | { readonly kind: DataModuleKind.Page };

export const FOLDER_OF_DATABASE: Bytes = bytesOf("bun-folder-of-database:");

export const enum DatabasePlace {
  Disk,
  Executable,
  WorkingDirectory,
}

export const enum HostValueKind {
  Data,
  Deferred,
}
export type HostValue = { readonly kind: HostValueKind.Data; readonly value: DataValue } | { readonly kind: HostValueKind.Deferred };

export class DataModuleTree implements Value {
  constructor(
    readonly file: Pinned<FileInInArena>,
    readonly hostValues: Lasting<[ExprId, HostValue][]>,
  ) {}
}

export function moduleFromData(module: DataModule, atoms: Pinned<Interner>): DataModuleTree {
  "use inline";
  return build(module, atoms);
}
