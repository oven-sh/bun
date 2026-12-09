"use on demand";
"use among threads";
import { orderOf } from "../../rust/core.ts";
import { int } from "dough";
import type { FoldError } from "./fold.ts";

export type CommonJsEvidence = u8;

export const enum ModuleFormat {
  Esm,
  CommonJs,
}

export const enum DeclaredModuleType {
  Unknown,
  CommonJs,
  Esm,
}

export function esmSyntaxCmp(self: EsmSyntax, other: EsmSyntax): int {
  return orderOf(self, other);
}

export const enum EsmSyntax {
  None,
  ImportOrImportMeta,
  ExportOrTopLevelAwait,
}

export class FormatByDeclaredType implements Value {
  constructor(
    readonly unknown_: ModuleFormat,
    readonly commonjs: ModuleFormat,
    readonly esm: ModuleFormat,
  ) {}

  static default(): FormatByDeclaredType {
    return new FormatByDeclaredType(ModuleFormat.Esm, ModuleFormat.Esm, ModuleFormat.Esm);
  }

  static decidedByText(format: ModuleFormat): FormatByDeclaredType {
    return new FormatByDeclaredType(format, format, format);
  }

  isDecidedByText(): boolean {
    "use inline";
    return this.unknown_ === this.commonjs && this.commonjs === this.esm;
  }

  get(declared: DeclaredModuleType): ModuleFormat {
    "use inline";
    switch (declared) {
      case DeclaredModuleType.Unknown:
        return this.unknown_;
      case DeclaredModuleType.CommonJs:
        return this.commonjs;
      default:
        return this.esm;
    }
  }
}

export function internalBitFlagsDefault(): u8 {
  return 0;
}

export class FormatDecision implements Value {
  unused: u8 = 0;

  constructor(
    readonly formats: FormatByDeclaredType,
    readonly error: FoldError | null,
  ) {}

  moved(): FormatDecision {
    return new FormatDecision(this.formats, this.error);
  }
}

export const COMMON_JS_EVIDENCE_EXPORTS: CommonJsEvidence = 2;
export const COMMON_JS_EVIDENCE_MODULE: CommonJsEvidence = 1;
export const COMMON_JS_EVIDENCE_WITH_STATEMENT: CommonJsEvidence = 4;
