"use on demand";
"use among threads";
import type { ProgramFile, ProjectId } from "../load/project.ts";
import type { ModuleGraph } from "../modules/plan.ts";
import type { RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import type { FnId } from "../../sema/hir.ts";

export const enum ProgramModuleKind {
  File,
  Inner,
  Facade,
  Check,
  Runtime,
  External,
}
export type ProgramModule =
  | { readonly kind: ProgramModuleKind.File; readonly value: ProgramFile }
  | { readonly kind: ProgramModuleKind.Inner; readonly file: ProgramFile; readonly callback: FnId }
  | { readonly kind: ProgramModuleKind.Facade; readonly value: ProgramFile }
  | { readonly kind: ProgramModuleKind.Check; readonly value: ProgramFile }
  | { readonly kind: ProgramModuleKind.Runtime; readonly value: RuntimeModule }
  | { readonly kind: ProgramModuleKind.External };

export function programModuleFile(self: ProgramModule): ProgramFile | null {
  "use inline";
  const order = orderInFile(self);
  return order !== null ? order[0] : null;
}

export class KeyContext implements Value {
  constructor(
    readonly project: ProjectId,
    readonly graph: ModuleGraph,
  ) {}
}

function orderInFile(module: ProgramModule): [ProgramFile, u8, u32] | null {
  switch (module.kind) {
    case ProgramModuleKind.File: {
      const file = module.value;
      return [file, 0, 0];
    }
    case ProgramModuleKind.Inner:
      return [module.file, 1, module.callback];
    case ProgramModuleKind.Facade: {
      const file = module.value;
      return [file, 2, 0];
    }
    case ProgramModuleKind.Check: {
      const file = module.value;
      return [file, 3, 0];
    }
    case ProgramModuleKind.Runtime:
    case ProgramModuleKind.External:
      return null;
  }
}
