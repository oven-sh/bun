"use on demand";
import type { Any, JSObject } from "../../../../bun/rust/script.ts";
import { kept } from "../../../rust/bytes.ts";
import { Ref, unfailing } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { callInternal, isTrue, numberOf, ownerNow } from "../../../rust/script.ts";
import { Secrets, keepHouse, ringAfter } from "../../../rust/sockets.ts";
import { mostAllocated } from "../../../rust/testing.ts";
import { pinned } from "../../../rust/vec.ts";
import { wrapI64 } from "dough";
import { ThrownBundlerErrorError, __BUN_RUNTIME_HOOKS, getcwdOrExeDir } from "../../ahead.ts";
import { Log } from "../../ast/index.ts";
import { Target } from "../../ast/target.ts";
import { Timespec, TimespecMockMode } from "../../bun-core/util.ts";
import { DOT_ENV_BEHAVIOR_LoadAllWithoutInlining, type Loader } from "../../dotenv/env-loader.ts";
import type { ContextId } from "../../event-loop/concurrent-task.ts";
import { type EventLoopTimer, State, tagIsHousekeeping } from "../../event-loop/event-loop-timer.ts";
import { anyPromiseStatus } from "../../jsc/any-promise.ts";
import type { Debugger } from "../../jsc/debugger.ts";
import { ThrownJscErrorError } from "../../jsc/error.ts";
import { Status } from "../../jsc/jspromise.ts";
import { jsValueToError } from "../../jsc/jsvalue.ts";
import { InitOptions, type RuntimeHooks, VM, VirtualMachine, isBunTest } from "../../jsc/virtual-machine.ts";
import { runTimer } from "../entry.ts";
import { ARMED, bunRemoveTimer } from "../event-loop.ts";
import { AWAITED } from "../js-parser-jsc.ts";
import { type JSValue, jsValueAny } from "./js-value.ts";
import type { ScriptExecutionContext } from "./script-execution-context.ts";
import { virtualMachineFailsTest } from "../runtime/test-runner.ts";
import { LocalKey, LocalKey2 } from "../std/thread/local.ts";
import { threadPoolRunUntil } from "../threading/thread-pool.ts";
import { Loop } from "../uws-sys/loop-.ts";
import { createSslContext } from "../uws-sys/socket-context.ts";
import { debuggerDefault, tryGet } from "../../options-types/context.ts";
import { GlobalCache } from "../../options-types/global-cache.ts";
import { TransformOptions } from "../../options-types/schema.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { StandaloneModuleGraph } from "../../standalone-graph/compiled-program.ts";
import {
  StandaloneModuleGraphStandaloneModuleGraphAsStandaloneModuleGraph,
  applyStandaloneRuntimeFlags,
} from "../../standalone-graph/standalone-module-graph.ts";
import type { CreateBunSocketErrorT } from "../../uws-sys/index.ts";
import type { BunSocketContextOptions } from "../../uws-sys/socket-context.ts";

let INHERITED_HERE: PerThread<Pinned<LocalKey2<Pinned<TransformOptions>>> | null> = null;
export function INHERITED(): Pinned<LocalKey2<Pinned<TransformOptions>>> {
  return (INHERITED_HERE ??= pinned(new LocalKey2<Pinned<TransformOptions>>(atFirst())));
}

let runsPluginsOfTool: PerThread<boolean> = false;

/** The options of the command line do not hold for them, but for their macros. */
export function runPluginsOfTool(): void {
  runsPluginsOfTool = true;
}

export function optionsForMacros(): Pinned<TransformOptions> {
  return runsPluginsOfTool ? tryGet()!.args : virtualMachineGet().transpiler.options.transformOptions;
}

const IS_LOADED_AT_FIRST: boolean = false;

let IS_LOADED_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
export function IS_LOADED(): Pinned<LocalKey<boolean>> {
  return (IS_LOADED_HERE ??= pinned(new LocalKey<boolean>(IS_LOADED_AT_FIRST)));
}

const IS_PROMPTING_AT_FIRST: boolean = false;

let IS_PROMPTING_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
export function IS_PROMPTING(): Pinned<LocalKey<boolean>> {
  return (IS_PROMPTING_HERE ??= pinned(new LocalKey<boolean>(IS_PROMPTING_AT_FIRST)));
}

const IS_READ_ASIDE_AT_FIRST: boolean = false;

let IS_READ_ASIDE_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
export function IS_READ_ASIDE(): Pinned<LocalKey<boolean>> {
  return (IS_READ_ASIDE_HERE ??= pinned(new LocalKey<boolean>(IS_READ_ASIDE_AT_FIRST)));
}

const IS_WORKER_AT_FIRST: boolean = false;

let IS_WORKER_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
export function IS_WORKER(): Pinned<LocalKey<boolean>> {
  return (IS_WORKER_HERE ??= pinned(new LocalKey<boolean>(IS_WORKER_AT_FIRST)));
}

const OF_MACROS_AT_FIRST: Pinned<Loader> | null = null;

let OF_MACROS_HERE: PerThread<Pinned<LocalKey<Pinned<Loader> | null>> | null> = null;
export function OF_MACROS(): Pinned<LocalKey<Pinned<Loader> | null>> {
  return (OF_MACROS_HERE ??= pinned(new LocalKey<Pinned<Loader> | null>(OF_MACROS_AT_FIRST)));
}

const RUNS_MACROS_AT_FIRST: boolean = false;

let RUNS_MACROS_HERE: PerThread<Pinned<LocalKey<boolean>> | null> = null;
export function RUNS_MACROS(): Pinned<LocalKey<boolean>> {
  return (RUNS_MACROS_HERE ??= pinned(new LocalKey<boolean>(RUNS_MACROS_AT_FIRST)));
}

function atFirst(): TransformOptions {
  return TransformOptions.default().moved();
}

export function syntheticAllocationLimit(): usize {
  return mostAllocated();
}

export function runtimeHooks(): Pinned<RuntimeHooks> | null {
  return __BUN_RUNTIME_HOOKS;
}

export function Zig__GlobalObject__create(given: i32, given2: boolean, given3: boolean, given4: unknown): true | null {
  return null;
}

export function BakeCreateProdGlobal(): true | null {
  return null;
}

export function virtualMachineDebugger(): Pinned<Debugger> | null {
  "use inline";
  const mine = VM();
  const virtualMachine = mine.value;
  return virtualMachine !== undefined ? virtualMachine!.debugger_ : null;
}

function made(): VirtualMachine {
  const graph = StandaloneModuleGraph.getRef();
  const localkey = INHERITED();
  const transformOptions = pinned(localkey.value.moved());
  localkey.value.become(TransformOptions.default());
  const cwd = pinned(pathBufferPoolGet());
  let cwdLives = true;
  try {
    if (transformOptions.absoluteWorkingDir === null) transformOptions.absoluteWorkingDir = kept(getcwdOrExeDir(cwd.buf));
    const localkey = OF_MACROS();
    const old = localkey.value;
    localkey.value = null;
    const options = pinned(
      new InitOptions(
        transformOptions.moved(),
        debuggerDefault(),
        /* envLoader */ old,
        graph,
        GlobalCache.disable,
        /* smol */ false,
        /* evalMode */ false,
        /* isMainThread */ false,
        /* argv */ [],
        /* workerPtr */ null,
        /* contextId */ null,
        /* miniMode */ false,
      ),
    );
    const vm = unfailing(() => VirtualMachine.init(Log.init(), options), ThrownJscErrorError);
    let result: true | ThrownBundlerErrorError;
    try {
      const it = vm.transpiler;
      if (RUNS_MACROS().value) it.options.target = Target.BunMacro;
      it.resolver.standaloneModuleGraph =
        graph !== null ? new StandaloneModuleGraphStandaloneModuleGraphAsStandaloneModuleGraph(graph) : null;
      it.configureLinkerWithAutoJsx(graph === null);
      it.resolver.envLoader = it.env;
      it.options.env.behavior = DOT_ENV_BEHAVIOR_LoadAllWithoutInlining;
      if (graph !== null) applyStandaloneRuntimeFlags(it, graph);
      it.configureDefines();
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownBundlerErrorError)) throw e;
      result = e;
    }
    vm.loadExtraEnv();
    return vm;
  } finally {
    if (cwdLives) cwd.drop();
  }
}

export function virtualMachineGet(): VirtualMachine {
  "use inline";
  const mine = VM();
  const virtualMachine = mine.value;
  return virtualMachine !== undefined ? virtualMachine! : made();
}

export function virtualMachineRunWithApiLock_FnNever(self: VirtualMachine, f: () => never): never {
  "use inline";
  f();
}

export function virtualMachineRunWithApiLock_FnU32(self: VirtualMachine, f: () => u32): u32 {
  return f();
}

export function virtualMachineRunWithApiLock(self: VirtualMachine, f: () => void): void {
  f();
}

export function virtualMachineGetOrNull(): VirtualMachine | null {
  "use inline";
  const localkey = IS_LOADED();
  return localkey.value ? virtualMachineGet() : null;
}

export function virtualMachineRunsMacros(self: VirtualMachine): boolean {
  "use inline";
  const localkey = RUNS_MACROS();
  if (localkey.value) return true;
  const localkey2 = AWAITED();
  return localkey2.value > 0 && isTrue(callInternal("runsMacro", []));
}

export function virtualMachineWaitForPromise(self: VirtualMachine, promise: JSObject): void {
  threadPoolRunUntil(() => anyPromiseStatus(promise) !== Status.Pending);
}

export function virtualMachineUncaughtException(self: VirtualMachine, err: JSValue, isRejection: boolean): boolean {
  if (isBunTest[0]) {
    virtualMachineFailsTest(self, err, "Bun__handleUncaughtException", isRejection);
    return true;
  }
  if (virtualMachineOutlivesErrors(self)) {
    const isHandled = virtualMachineFailsRun(self, err, "Bun__handleUncaughtException", isRejection);
    if (!isHandled) self.exitHandler.exitCode = 1;
    return isHandled;
  }
  callInternal("report", [jsValueAny(err)]);
  return false;
}

export function virtualMachineUnhandledRejection(self: VirtualMachine, reason: JSValue, promise: JSValue): void {
  if (isBunTest[0]) {
    virtualMachineFailsTest(self, reason, "Bun__handleUnhandledRejection", jsValueAny(promise));
    return;
  }
  if (virtualMachineOutlivesErrors(self)) {
    virtualMachineFailsRun(self, reason, "handleRejectionByMode", jsValueAny(promise));
    return;
  }
  callInternal("JSC__JSPromise__setHandled", [jsValueAny(promise)]);
  callInternal("report", [jsValueAny(reason)]);
}

export function virtualMachineOutlivesErrors(self: VirtualMachine): boolean {
  "use inline";
  if (self.isWatcherEnabled()) return true;
  const localkey = IS_PROMPTING();
  return localkey.value;
}

function virtualMachineFailsRun(self: VirtualMachine, error: JSValue, handler: string, more: Any): boolean {
  const isHandled = numberOf(callInternal(handler, [jsValueAny(jsValueToError(error) ?? error), more])) > 0;
  if (!isHandled) {
    self.unhandledErrorCounter += 1;
    self.onUnhandledRejection(self, error);
  }
  return isHandled;
}

export function virtualMachineRootContext(self: VirtualMachine): ScriptExecutionContext {
  return 0;
}

export function virtualMachineContextOfCaller(self: VirtualMachine): ScriptExecutionContext {
  return boxed<u32>(ownerNow()).value;
}

export function virtualMachineContextOf(self: VirtualMachine, id: ContextId): ScriptExecutionContext {
  return boxed<u32>(id).value;
}

export function virtualMachineAsGraphContext(self: VirtualMachine, it: ScriptExecutionContext): ScriptExecutionContext | null {
  return it !== 0 ? it : null;
}

export function virtualMachineSslCtxCacheGetOrCreate(
  self: VirtualMachine,
  options: Pinned<BunSocketContextOptions>,
  err: Ref<CreateBunSocketErrorT>,
): Secrets | null {
  return createSslContext(options, err);
}

export function virtualMachineUwsLoop(self: VirtualMachine): Pinned<Loop> {
  return Loop.get();
}

export function virtualMachineTimerInsert(self: VirtualMachine, timer: Pinned<EventLoopTimer> | null): void {
  const timer2 = timer!;
  bunRemoveTimer(timer2);
  timer2.state = State.ACTIVE;
  const bell = ringAfter(Number(wrapI64(timer2.next.ms() - Timespec.now(TimespecMockMode.ForceRealTime).ms())), () => {
    bunRemoveTimer(timer2);
    timer2.state = State.FIRED;
    runTimer(timer2);
  });
  if (tagIsHousekeeping(timer2.tag)) keepHouse(bell);
  const localkey = ARMED();
  localkey.value.push([timer2, bell]);
}
