"use on demand";
"use among threads";
import { SourceKindTag, type Sources } from "../load/sources.ts";
import { isEsModule } from "../../codegen/aot-builtin-table.ts";
import { ModuleKind, RequireResult, SyntheticExportRule } from "../../codegen/aot-schema.ts";
import { KNOWN_default } from "../../sema/atom.ts";
import type { BoundInInArena } from "../../sema/bind/index.ts";
import { ModuleFormat } from "../../sema/module-format.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { FileRole, filesAnalysis, filesIsPackageTypeModule, filesRole } from "../../sema/program/code-graph.ts";
import { ExternalKind } from "../../sema/resolve/code.ts";

export class Interop implements Value {
  constructor(
    readonly kind: ModuleKind,
    readonly exportRule: SyntheticExportRule,
    readonly requireResult: RequireResult,
    readonly loaderReturnsNamespace: boolean,
  ) {}

  withRequireResult(value: RequireResult): Interop {
    "use inline";
    return new Interop(this.kind, this.exportRule, /* requireResult */ value, this.loaderReturnsNamespace);
  }

  withLoaderReturnsNamespace(value: boolean): Interop {
    "use inline";
    return new Interop(this.kind, this.exportRule, this.requireResult, /* loaderReturnsNamespace */ value);
  }

  static new(kind: ModuleKind, exportRule: SyntheticExportRule, requireResult: RequireResult): Interop {
    return new Interop(kind, exportRule, requireResult, /* loaderReturnsNamespace */ false);
  }

  static ofExternal(kind: ExternalKind): Interop {
    "use inline";
    if (kind === ExternalKind.UncompiledCode) return INTEROP_UNCOMPILED_CODE;
    return INTEROP_HOST_VALUE;
  }

  hasExportTable(): boolean {
    "use inline";
    const kind = this.kind;
    if (kind === ModuleKind.SourceText || kind === ModuleKind.Data) return true;
    return false;
  }
}

export const INTEROP_RUNTIME: Interop = Interop.new(ModuleKind.Runtime, SyntheticExportRule.RuntimeModule, RequireResult.DefaultExport);

const INTEROP_RUNTIME_SOURCE: Interop = Interop.new(
  ModuleKind.RuntimeSource,
  SyntheticExportRule.RuntimeModule,
  RequireResult.DefaultExport,
);

const INTEROP_UNCOMPILED_CODE: Interop = Interop.new(ModuleKind.External, SyntheticExportRule.None, RequireResult.Namespace);
const INTEROP_HOST_VALUE: Interop = Interop.new(ModuleKind.External, SyntheticExportRule.RuntimeModule, RequireResult.DefaultExport);
export const INTEROP_ES_MODULE: Interop = Interop.new(ModuleKind.SourceText, SyntheticExportRule.None, RequireResult.Namespace);
export const INTEROP_INNER_MODULE: Interop = Interop.new(ModuleKind.CommonJs, SyntheticExportRule.None, RequireResult.ModuleExports);

export function fileInterop(files: Files, sources: Pinned<Sources>, file: FileId): Interop {
  if (filesRole(files, file) === FileRole.TypesOnly) return INTEROP_ES_MODULE;
  const kind = sources.kind(file);
  switch (kind.kind) {
    case SourceKindTag.RuntimeFunctions:
    case SourceKindTag.TypesOnly:
      return INTEROP_ES_MODULE;
    case SourceKindTag.RuntimeModule: {
      const module = kind.value;
      if (isEsModule(module)) return INTEROP_ES_MODULE;
      return INTEROP_RUNTIME_SOURCE;
    }
    case SourceKindTag.Data:
      return dataModuleInterop(files.bound(file));
    case SourceKindTag.Program:
      return programFileInterop(files, file);
  }
}

function dataModuleInterop(bound: Pinned<BoundInInArena>): Interop {
  const exports = bound.symbol(bound.fileSymbol).exports;
  const requireResult = bound.lookup(exports, KNOWN_default) !== null ? RequireResult.DefaultExport : RequireResult.Namespace;
  return Interop.new(ModuleKind.Data, SyntheticExportRule.None, requireResult);
}

function programFileInterop(files: Files, file: FileId): Interop {
  if (filesAnalysis(files, file).moduleFormat === ModuleFormat.Esm) return INTEROP_ES_MODULE;
  const exportRule = filesIsPackageTypeModule(files, file) ? SyntheticExportRule.CommonJsIgnoringAnnotation : SyntheticExportRule.CommonJs;
  return Interop.new(ModuleKind.CommonJs, exportRule, RequireResult.ModuleExports);
}
