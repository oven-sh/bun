"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { setVariables } from "../../../rust/testing.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { catchUp, load32 } from "dough";
import { IS_WORKER, virtualMachineGet } from "../../ahead.ts";
import { BUN_AOT_VERBOSE } from "../../bun-core/env-var.ts";
import { printErrorln } from "../../bun-core/output.ts";
import { type AdmittedCode, admittedCodeFromWire } from "../../codegen/aot-schema-interface.ts";
import { compiledProgram, imageSummary } from "../../jsc/compiled-program.ts";
import { flush } from "../core/output.ts";
import { IS_DONE as COMPILED_PROGRAM_USE_IMAGE_IS_DONE } from "./compiled-program/use-image.ts";
import { IS_DONE as COMPILED_PROGRAM_WILL_RUN_PRELOADS_IS_DONE } from "./compiled-program/will-run-preloads.ts";
import { holds } from "../resolver/compiled-program.ts";
import { variablesOf } from "../runtime/cli/run-command.ts";
import { sealInternals } from "../../resolve-builtins/hardcoded-module.ts";
import type { CompiledProgram } from "../../resolver/compiled-program.ts";
import type { StandaloneModuleGraph } from "../../standalone-graph/compiled-program.ts";

function optionsOf(program: Pinned<CompiledProgram>): u8 {
  return program.image[24];
}

export function admittedCodeOf(program: Pinned<CompiledProgram>): AdmittedCode | null {
  "use inline";
  return admittedCodeFromWire(optionsOf(program) & 3);
}

export function loadsCodeOutsideImage(program: Pinned<CompiledProgram>): boolean {
  "use inline";
  return (optionsOf(program) & 4) !== 0;
}

export function omitsFunctionSource(program: Pinned<CompiledProgram>): boolean {
  "use inline";
  return (optionsOf(program) & 8) !== 0;
}

export function isCompiledModule(path: Bytes): boolean {
  "use inline";
  const program = compiledProgram();
  return program !== null && holds(program, path);
}

export function refusesCodeAt(path: Bytes): boolean {
  const it = compiledProgram();
  return it !== null && !loadsCodeOutsideImage(it) && !holds(it, path);
}

export function useImage(graph: Pinned<StandaloneModuleGraph>): void {
  const program = graph.compiledProgram;
  if (program === null) return;
  makeOnce(COMPILED_PROGRAM_USE_IMAGE_IS_DONE, 0, () => {
    sealInternals();
    if (BUN_AOT_VERBOSE.get() === true) {
      const localkey = IS_WORKER();
      if (!localkey.value) {
        const code = load32(program.image, 20);
        const address = code === 0 ? 0 : 0x421000000000;
        printErrorln(imageSummary(program.image.length, code, address));
        flush();
      }
    }
    return true;
  });
  catchUp();
}

/** The host was there before the runner of tests had its variables. */
export function willRunPreloads(): void {
  const vm = virtualMachineGet();
  makeOnce(COMPILED_PROGRAM_WILL_RUN_PRELOADS_IS_DONE, 0, () => {
    setVariables(variablesOf(vm).all());
    return true;
  });
  catchUp();
}
