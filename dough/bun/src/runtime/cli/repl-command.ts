"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { failureOf } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { ThrownJsError } from "../../bun-core/global.ts";
import { Destination, flushGuard, printTintedTo } from "../../bun-core/output.ts";
import { encodedSliceFromBytes } from "../../bun-core/string/index.ts";
import { zStrFromSliceWithNul } from "../../bun-core/util.ts";
import { ThrownBundlerErrorError } from "../../bundler/error.ts";
import { loadConfigPath } from "../../bunfig/arguments.ts";
import { ThrownBunfigErrorError } from "../../bunfig/error.ts";
import { orderFromString_596 } from "../../dns/index.ts";
import { DOT_ENV_BEHAVIOR_LoadAllWithoutInlining } from "../../dotenv/env-loader.ts";
import { loadEnv } from "../../http/async-http.ts";
import { jsGlobalObjectTryTakeException } from "../../jsc/jsglobal-object.ts";
import { IS_MAIN_THREAD_VM, InitOptions, VirtualMachine } from "../../jsc/virtual-machine.ts";
import { exit } from "../../model/core.ts";
import { errorWriterBuffered, flush as coreOutputFlush } from "../../model/core/output.ts";
import { Bun__ExposeNodeModuleGlobals, Bun__REPL__setupGlobalRequire } from "../../model/jsc/cpp.ts";
import { JSGlobalObjectSetTimeZone } from "../../model/jsc/js-global-object.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import {
  virtualMachineGlobalExit,
  virtualMachineOnExit,
  virtualMachinePrintErrorLikeObjectToConsole,
} from "../../model/runtime/test-runner.ts";
import { Tag } from "../../options-types/command-tag.ts";
import { type ContextData, debuggerDefault } from "../../options-types/context.ts";
import { OfflineMode } from "../../options-types/offline-mode.ts";
import { FileSystem } from "../../resolver/index.ts";
import { Repl } from "./repl.ts";
import { ThrownRuntimeErrorError, errorFromBunfigErrorError, errorName, viaJscError } from "../error.ts";

export function replCommandExec(ctx: ContextData): void {
  "use tool";
  // Initialize the REPL
  const repl = Repl.init();
  // `defer repl.deinit()` → handled by Drop
  // Boot the JavaScript VM for the REPL
  replCommandBootReplVm(ctx, repl);
}

function replCommandBootReplVm(ctx: ContextData, repl: Pinned<Repl>): void {
  // Load bunfig if not already loaded
  if (!ctx.debug.loadedBunfig) {
    const result = loadConfigPath(Tag.RunCommand, true, Z, ctx);
    let e: ThrownBunfigErrorError;
    if (result instanceof ThrownBunfigErrorError) {
      e = result;
      throw new ThrownRuntimeErrorError(errorFromBunfigErrorError(e.error));
    }
  }
  // Validate DNS result order before VM init; wired onto the VM
  // post-init below, like run_command.rs.
  const order = orderFromString_596(ctx.runtimeOptions.dnsResultOrder);
  if (order === null) {
    const p = ctx.runtimeOptions.dnsResultOrder;
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.r}${c.red}error${c.r}${c.d}:${c.r} Invalid --dns-result-order: "${asUtf8(p)}". Must be "verbatim", "ipv4first" or "ipv6first"\n`,
    );
    exit(1);
  }
  const x = pinned(ctx.args.clone());
  const x2 = pinned(ctx.passthrough.taken());
  const old = ctx.runtimeOptions.debugger_;
  ctx.runtimeOptions.debugger_ = debuggerDefault();
  const options = pinned(
    new InitOptions(
      /* transformOptions */ x.moved(),
      /* debugger_ */ old,
      /* envLoader */ null,
      /* graph */ null,
      ctx.debug.globalCache,
      ctx.runtimeOptions.smol,
      /* evalMode */ true,
      /* isMainThread */ true,
      /* argv */ x2.all(),
      /* workerPtr */ null,
      /* contextId */ null,
      /* miniMode */ false,
    ),
  );
  const vm = viaJscError(() => VirtualMachine.init(ctx.log, options));
  const x3 = pinned(ctx.preloads.taken());
  vm.preload.become(x3);
  vm.dnsResultOrder = order;
  // Configure bundler options
  // `BundleOptions.install` is `Option<NonNull<_>>` so no
  // lifetime-extension cast is needed.
  const installPtr = ctx.install;
  const offline = ctx.debug.offlineModeSetting ?? OfflineMode.Online;
  let configured: true | ThrownBundlerErrorError;
  try {
    const b = vm.transpiler;
    b.options.install = installPtr;
    b.resolver.opts.install = installPtr;
    b.resolver.opts.installPreference = offline;
    b.options.installPreference = offline;
    b.resolver.envLoader = b.env;
    b.options.env.behavior = DOT_ENV_BEHAVIOR_LoadAllWithoutInlining;
    // REPL needs all code
    b.options.deadCodeElimination = false;
    b.configureDefines();
    configured = true;
  } catch (e) {
    if (!(e instanceof ThrownBundlerErrorError)) throw e;
    configured = e;
  }
  if (configured instanceof ThrownBundlerErrorError) {
    replCommandDumpBuildError(vm);
    exit(1);
  }
  loadEnv(vm.logMut()!, vm.transpiler.env!);
  vm.loadExtraEnv();
  const mine = IS_MAIN_THREAD_VM();
  mine.value = true;
  // Store VM reference in REPL (safe - no JS allocation)
  repl.vm = vm;
  repl.global = true;
  // Create the ReplRunner and execute within the API lock
  // NOTE: JS-allocating operations like ExposeNodeModuleGlobals must
  // be done under the API lock, not before
  const runner = pinned(new ReplRunner(repl, ctx.runtimeOptions.eval_.script, ctx.runtimeOptions.eval_.evalAndPrint));
  ReplRunner.start(runner);
}

function replCommandDumpBuildError(vm: VirtualMachine): void {
  coreOutputFlush();
  const writer = errorWriterBuffered();
  using flush = flushGuard();
  const log = vm.log;
  if (log !== null) log.print(writer);
}

/** Runs the REPL within the VM's API lock */
class ReplRunner implements Value {
  constructor(
    public repl: Pinned<Repl>,
    readonly evalScript: Bytes,
    readonly evalAndPrint: boolean,
  ) {}

  static start(this_: Pinned<ReplRunner>): never {
    const vm = virtualMachineGet();
    // Set up the REPL environment (now inside API lock)
    if (failureOf(() => this_.setupReplEnvironment(), ThrownJsError) instanceof ThrownJsError) {
      // setupGlobalRequire threw a JS exception — surface it and exit
      const exception = jsGlobalObjectTryTakeException();
      if (exception !== null) virtualMachinePrintErrorLikeObjectToConsole(vm, exception);
      vm.exitHandler.exitCode = 1;
      virtualMachineOnExit(vm);
      virtualMachineGlobalExit(vm);
    }
    if (this_.evalScript.length !== 0 || this_.evalAndPrint) {
      // Non-interactive: evaluate the -e/--eval or -p/--print script,
      // drain the event loop, and exit
      const hadError = this_.repl.evalScript(this_.evalScript, this_.evalAndPrint);
      coreOutputFlush();
      if (hadError) {
        // Only overwrite on error so `process.exitCode = N` in the
        // script is preserved on success.
        vm.exitHandler.exitCode = 1;
      } else {
        // Fire process.on("beforeExit") and re-drain as needed
        // (matches bun -e / Node.js semantics).
        vm.onBeforeExit();
      }
    } else {
      // Interactive: run the REPL loop
      const result = failureOf(() => this_.repl.runWithVm(virtualMachineGet()), ThrownRuntimeErrorError);
      if (result instanceof ThrownRuntimeErrorError) {
        const err = result.error;
        const p = errorName(err);
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}REPL error: ${p}${c.r}\n`);
      }
    }
    // Clean up
    virtualMachineOnExit(vm);
    virtualMachineGlobalExit(vm);
  }

  setupReplEnvironment(this: Pinned<ReplRunner>): void {
    const vm = virtualMachineGet();
    // Expose Node.js module globals (__dirname, __filename, require, etc.)
    // This must be done inside the API lock as it allocates JS objects
    Bun__ExposeNodeModuleGlobals();
    // Set up require(), module, __filename, __dirname relative to cwd
    const cwd = FileSystem.get().topLevelDirWithoutTrailingSlash();
    // C++ is `[[ZIG_EXPORT(check_slow)]]` → use the generated `cpp` wrapper,
    // which opens a `TopExceptionScope` before the call (post-hoc `hasException()`
    // would assert under `BUN_JSC_validateExceptionChecks=1`).
    Bun__REPL__setupGlobalRequire(cwd);
    // Set timezone if specified
    const tz = vm.transpiler.env!.get(letters("TZ"));
    if (tz !== null) {
      if (tz.length !== 0) JSGlobalObjectSetTimeZone(encodedSliceFromBytes(tz));
    }
  }
}

const Z: Bytes = zStrFromSliceWithNul(letters("bunfig.toml\u0000"));
