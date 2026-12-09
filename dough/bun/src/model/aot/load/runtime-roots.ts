"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { Vec } from "../../../../rust/vec.ts";
import type { RuntimeModules } from "../../../aot/load/runtime-modules.ts";
import type { RuntimeFunction, RuntimeModule } from "../../../codegen/aot-builtin-ids.ts";

export function orderRootPaths(
  given: Pinned<RuntimeModules>,
  given2: Pinned<Vec<RuntimeModule>>,
  given3: Pinned<Vec<RuntimeFunction>>,
): Vec<Pinned<Buf>> {
  return new Vec<Pinned<Buf>>();
}
