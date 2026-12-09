"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { isSame } from "../../rust/bytes.ts";
import { Vec } from "../../rust/vec.ts";
import { u64 } from "dough";

export function equalsImportTarget(importTarget: ImportTarget, importTarget2: ImportTarget): boolean {
  switch (importTarget.kind) {
    case ImportTargetKind.Input:
      return importTarget2.kind === ImportTargetKind.Input && importTarget.value === importTarget2.value;
    case ImportTargetKind.External:
      return importTarget2.kind === ImportTargetKind.External && isSame(importTarget.value.bytes(), importTarget2.value.bytes());
  }
}

export class ModuleList implements Value {
  constructor(
    readonly inputs: Pinned<Vec<ModuleInput>>,
    readonly entryPoint: u32 | null,
    readonly exports: Pinned<Vec<Pinned<Buf>>>,
    /** The strings whose characters are in the machine code alone, as WTF-8. */
    readonly inlinedStrings: Pinned<Vec<Pinned<Buf>>>,
  ) {}
}

export class ModuleInput implements Value {
  constructor(
    readonly path: Pinned<Buf>,
    readonly byteCount: u64,
    readonly format: ModuleFormat | null,
    readonly imports: Pinned<Vec<ModuleImport>>,
    readonly codeByteCount: u64,
  ) {}
}

export const enum ModuleFormat {
  Esm,
  Cjs,
  Json,
  Css,
}

export class ModuleImport implements Value {
  constructor(
    readonly target: ImportTarget,
    readonly kind: ModuleImportKind,
    readonly original: Pinned<Buf>,
    readonly dataType: DataType | null,
  ) {}
}

export const enum ImportTargetKind {
  Input,
  External,
}
export type ImportTarget =
  | { readonly kind: ImportTargetKind.Input; readonly value: u32 }
  | { readonly kind: ImportTargetKind.External; readonly value: Pinned<Buf> };

export const enum ModuleImportKind {
  ImportStatement,
  RequireCall,
  DynamicImport,
  RequireResolve,
  HtmlManifest,
}

export const enum DataType {
  Json,
  Toml,
  Text,
}
