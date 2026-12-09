"use on demand";
import { type Bytes, NOTHING, isText, startsWithText } from "../../../rust/bytes.ts";
import { callInternal, isTrue } from "../../../rust/script.ts";
import { endHotRun, willTranspile } from "../../../rust/testing.ts";
import { latin1 } from "dough";
import { BUN_INSPECT, BUN_INSPECT_CONNECT_TO } from "../../bun-core/env-var.ts";
import { Debugger as Debugger_Debugger, ErasedAgentSlot, Mode, TestReporterAgent } from "../../jsc/debugger.ts";
import { IS_DISABLED } from "../../jsc/runtime-transpiler-cache.ts";
import { CancelHotRunTimers, type VirtualMachine } from "../../jsc/virtual-machine.ts";
import { type JSValue, jsValueAny, jsValueOf } from "../jsc/js-value.ts";
import { callCheckSlow } from "../jsc/top-exception-scope.ts";
import { IS_READ_ASIDE, IS_WORKER } from "../jsc/virtual-machine.ts";
import { ModuleType } from "../../options-types/bundle-enums.ts";
import { type Debugger as OptionsTypesContextDebugger, DebuggerKind } from "../../options-types/context.ts";
import type { Path } from "../../paths/index.ts";
import type { PackageJSON } from "../../resolver/package-json.ts";

export function bodyMixinGetBlob(value: JSValue): JSValue | null {
  const it = callCheckSlow<JSValue>(() => jsValueOf(callInternal("blobOfBody", [jsValueAny(value)])));
  return !it.isEmpty() ? it : null;
}

export function configureDebugger(vm: VirtualMachine, flag: OptionsTypesContextDebugger): void {
  const listens = flag.kind !== DebuggerKind.Unspecified || (BUN_INSPECT.get() ?? NOTHING).length !== 0;
  const localkey = IS_WORKER();
  if (localkey.value || (!listens && (BUN_INSPECT_CONNECT_TO.get() ?? NOTHING).length === 0)) return;
  vm.debugger_ = new Debugger_Debugger(
    /* setBreakpointOnFirstLine */ false,
    listens ? Mode.Listen : Mode.Connect,
    TestReporterAgent.default().moved(),
    /* extensionAgent */ ErasedAgentSlot.default().moved(),
    /* mustBlockUntilConnected */ false,
  );
  IS_DISABLED[0] = true;
  willTranspile();
  if (listens) {
    const it = vm.transpiler;
    it.options.minifyIdentifiers = false;
    it.options.minifySyntax = false;
    it.options.minifyWhitespace = false;
    it.options.debugger_ = true;
  }
}

/** With what `RuntimeTranspilerStore` makes of it */
export function moduleTypeOf(path: Pinned<Path>, packageJson: Pinned<PackageJSON> | null): ModuleType {
  const localkey = IS_READ_ASIDE();
  const isReadAside = localkey.value;
  localkey.value = false;
  const it = path.getName().ext;
  if (startsWithText(path.text, "data:")) return ModuleType.Unknown;
  if (isReadAside || isText(it, ".js") || isText(it, ".ts")) return packageJson !== null ? packageJson.moduleType : ModuleType.Unknown;
  if (isText(it, ".cjs") || isText(it, ".cts")) return ModuleType.Cjs;
  if (isText(it, ".mjs") || isText(it, ".mts")) return ModuleType.Esm;
  return ModuleType.Unknown;
}

export function endHotRunTimers(given: VirtualMachine, cancel: CancelHotRunTimers): void {
  "use inline";
  endHotRun(cancel === CancelHotRunTimers.Intervals, cancel === CancelHotRunTimers.All);
}

export function hasBlobUrl(id: Bytes): boolean {
  "use inline";
  return isTrue(callInternal("hasBlobURL", [latin1(id)]));
}
