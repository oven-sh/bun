"use on demand";
import { flushGuard } from "./bun-core/output.ts";
import type { VirtualMachine } from "./jsc/virtual-machine.ts";
import { exit } from "./model/core.ts";
import { errorWriterBuffered, flush as coreOutputFlush } from "./model/core/output.ts";

function dumpBuildError(vm: VirtualMachine): void {
  "use cold";
  coreOutputFlush();
  const writer = errorWriterBuffered();
  // `defer Output.flush()` — RAII guard flushes buffered stderr on every exit path.
  using flush = flushGuard();
  const p = vm.log;
  if (p !== null) p.print(writer);
}

export function failWithBuildError(vm: VirtualMachine): never {
  "use cold";
  dumpBuildError(vm);
  exit(1);
}
