"use on demand";
"use among threads";
import { at3 } from "../../rust/lists.ts";
import type { FxHasher } from "../model/rustc-hash.ts";

export function importPhaseEq(self: ImportPhase, other: ImportPhase): boolean {
  return self === other;
}

export const enum ModuleKind {
  SourceText,
  CommonJs,
  Data,
  RuntimeSource,
  Runtime,
  External,
}

export const enum SyntheticExportRule {
  None,
  CommonJs,
  CommonJsIgnoringAnnotation,
  RuntimeModule,
}

export const enum RequireResult {
  Namespace,
  ModuleExports,
  DefaultExport,
  NamespaceIfImported,
}

export function importPhaseHash_3179(self: ImportPhase, state: Pinned<FxHasher>): void {
  state.writeU32(self);
}

export const enum ImportPhase {
  Evaluation,
  Defer,
}

export const enum ModuleRequestKind {
  Import,
  Require,
}

export const enum FunctionVisibility {
  Public,
  Private,
  PrivateRecursive,
}

const FUNCTION_VISIBILITY_ALL: [FunctionVisibility, FunctionVisibility, FunctionVisibility] = [
  FunctionVisibility.Public,
  FunctionVisibility.Private,
  FunctionVisibility.PrivateRecursive,
];

const FUNCTION_VISIBILITY_NAMES: [string, string, string] = ["Public", "Private", "PrivateRecursive"];

function functionVisibilityName(self: FunctionVisibility): string {
  return at3(FUNCTION_VISIBILITY_NAMES, self);
}

export function functionVisibilityFromName(name: string): FunctionVisibility | null {
  let found: FunctionVisibility | null = null;
  for (const item of [FUNCTION_VISIBILITY_ALL[0], FUNCTION_VISIBILITY_ALL[1], FUNCTION_VISIBILITY_ALL[2]] as const) {
    if (functionVisibilityName(item) === name) {
      found = item;
      break;
    }
  }
  return found;
}
