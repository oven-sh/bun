"use on demand";
import type { JSObject } from "../../../../bun/rust/script.ts";
import { Buf, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isText, kept } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { type Aim, Ptr, aimed, boxed } from "../../../rust/pointers.ts";
import { callInternal } from "../../../rust/script.ts";
import { absent } from "../../../rust/system.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { catchUp, letters, swap, u64 } from "dough";
import { LOC_EMPTY, Log, type Source } from "../../ast/index.ts";
import type { Loader as LoaderLoader } from "../../ast/loader.ts";
import { ReactCompilerMode, reactCompilerModeIsEnabled } from "../../ast/runtime.ts";
import { Target, targetIsServerSide } from "../../ast/target.ts";
import { OperatingSystem } from "../../bun-core/env.ts";
import { ThrownJsError, allocNn_BundleJs, handleOom, resultUnwrapOrOom, take } from "../../bun-core/global.ts";
import { errSys } from "../../bun-core/output.ts";
import { PluginSetup } from "../../bundler/aot/index.ts";
import { type BuildResult, BundleV2, CompletionHandle, Side } from "../../bundler/bundle-v2.ts";
import { ErrorKind, ThrownBundlerErrorError, errorFromSysErrorError, errorName as bundlerErrorErrorName } from "../../bundler/error.ts";
import { OutputKind } from "../../bundler/index.ts";
import {
  CompileMode,
  type CompileTargetBuiltins,
  CompileTargetBuiltinsKind,
  SourceMapOption,
  type TypeChecked,
  compileModeIsExecutable,
  loadersFromTransformOptions,
} from "../../bundler/options.ts";
import { type OutputFile, type OutputFileValue, ValueKind } from "../../bundler/output-file.ts";
import { Transpiler } from "../../bundler/transpiler.ts";
import type { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { TicketAsPostToJs } from "../../common/behind.ts";
import { dropBundleJs, dropBundleV2, dropNodePathPathOrFileDescriptor, dropStringOrBuffer } from "../../common/members.ts";
import { ThrownString, ThrownVecU8 } from "../../common/records.ts";
import { DotEnvBehavior, type Loader as DotenvEnvLoaderLoader } from "../../dotenv/env-loader.ts";
import { anyEventLoopDefault } from "../../event-loop/any-event-loop.ts";
import { type ContextId, concurrentTaskCreateBoxed } from "../../event-loop/concurrent-task.ts";
import { match } from "../../glob/matcher.ts";
import { type AllowUnresolved, AllowUnresolvedKind, allowUnresolvedFromStrings } from "../../js-parser/parser.ts";
import { createUtf8ForJs } from "../../jsc/bun-string-jsc.ts";
import { logToJsAggregateError, logToJsArray } from "../../jsc/index.ts";
import { jsPtrAsPtr, newJsPtr } from "../../jsc/job.ts";
import { type Strong, jsPromiseReject, jsPromiseResolve } from "../../jsc/jspromise.ts";
import { jsValueCreateEmptyArray, jsValueCreateEmptyObject, jsValuePut, jsValuePutIndex } from "../../jsc/jsvalue.ts";
import { PathOrFileDescriptorKind, pathLikeBorrowed } from "../../jsc/node-path.ts";
import type { AbortCause } from "../../jsc/script-execution-context.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { freezeFilters } from "../../model/bundler/bundle-v2/bv2-impl/api.ts";
import type { Display } from "../../model/core/fmt.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import { JSVALUE_FALSE, JSVALUE_TRUE, JSVALUE_UNDEFINED, JSVALUE_ZERO, type JSValue } from "../../model/jsc/js-value.ts";
import { AbortHandle } from "../../model/jsc/script-execution-context.ts";
import { virtualMachineAsGraphContext, virtualMachineContextOf, virtualMachineRootContext } from "../../model/jsc/virtual-machine.ts";
import { ticketPost } from "../../model/jsc/vm-handle.ts";
import { unitTaken } from "../../model/outside.ts";
import { cancelIfStarted } from "../../model/runtime/api/js-bundle-completion-task/bundle-thread.ts";
import { finishCompilation } from "../../model/runtime/api/js-bundle-completion-task/compile-ahead-of-time.ts";
import { toJs } from "../../model/runtime/api/output-file-jsc.ts";
import { sourcemapSetCached } from "../../model/runtime/generated-bindgen/js-bundler/js-BuildArtifact.ts";
import { writeFileWithPathBuffer } from "../../model/runtime/node/fs.ts";
import { toExecutable } from "../../model/standalone-graph.ts";
import { ForceNodeEnv, Format, WindowsOptions, targetToApi } from "../../options-types/bundle-enums.ts";
import {
  FACTORY,
  FRAGMENT,
  IMPORT_SOURCE,
  IMPORT_SOURCE_DEV,
  ImportSource,
  type MemberList,
  MemberListKind,
  Pragma,
  runtimeFrom,
} from "../../options-types/jsx.ts";
import { type LoaderMap, StringMap, TransformOptions } from "../../options-types/schema.ts";
import { basename as pathsBasename, dirname as pathsDirname, extension, isAbsolute } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { BackRef2 } from "../../ptr/index.ts";
import { FileSystem } from "../../resolver/index.ts";
import { resolveKeepingSep } from "../../resolver/resolver.ts";
import { type Seat, SeatAsTurn, enqueue, takeUnstarted } from "./bundle-thread.ts";
import { addNotes, compile as apiCompileAheadOfTimeCompile, planBundleTrimming } from "./compile-ahead-of-time.ts";
import { type CompileOptions, type Config, type OwnedPlugin, pluginRunOnEndCallbacks, pluginTombstone } from "./jsbundler.ts";
import { collectCompileAssets, collectTrimLogLines } from "../cli/build-command.ts";
import { checkForBunBuild } from "../cli/check-command.ts";
import { checkAndEmitDeclarations, takeDeclarationFiles, takeModuleTypes } from "../cli/check-command/declarations.ts";
import { warnAboutSkippedTypedFiles } from "../cli/check-command/typed-files.ts";
import { BundlerInputs } from "../cli/compile-command.ts";
import { ThrownOutsideRootDirectory, addDeclarationFiles } from "../cli/compile-command/library/declarations.ts";
import { TypedOutputs, addTypedFiles } from "../cli/compile-command/library/typed-files.ts";
import { dropBuildOwner } from "../members.ts";
import { WriteFile } from "../node/node-fs.ts";
import { stringOrBufferBorrowed } from "../node/types.ts";
import type { PendingRequestRefPtrHtmlBundleRoute } from "../server/pending-request.ts";
import { ThrownStandaloneGraphErrorError, errorName as standaloneGraphErrorErrorName } from "../../standalone-graph/error.ts";
import { ExecutableAdditions, ExecutableDetails } from "../../standalone-graph/executable-request.ts";
import {
  CompileErrorReason,
  type CompileResult,
  CompileResultKind,
  FLAGS_DISABLE_AUTOLOAD_BUNFIG,
  FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON,
  FLAGS_DISABLE_AUTOLOAD_TSCONFIG,
  FLAGS_DISABLE_DEFAULT_ENV_FILES,
  type Flags,
  ThrownCompileError,
  compileErrorSlice,
  compileResultFail,
  compileResultFailFmt,
  targetBasePublicPath,
  targetBuiltins,
} from "../../standalone-graph/standalone-module-graph.ts";
import { Dir, OpenDirOptions } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { POOL, create } from "../../threading/work-pool.ts";
import type { TrimPlan } from "../../trim/model.ts";
import { runRemovableBody, runRemovableBody2 } from "../../trim/removable-features/index.ts";

class ToCallerOfBundleJs extends Ptr<CallerOfTheBuild> {
  constructor(private readonly it: Pinned<BundleJs>) {
    super();
  }

  get(): CallerOfTheBuild {
    return this.it.caller;
  }

  set(x: CallerOfTheBuild): void {
    this.it.caller = x;
  }
}

function dropArgsWriteFile(writeFile: Pinned<WriteFile>): void {
  dropNodePathPathOrFileDescriptor(writeFile.file);
  dropStringOrBuffer(writeFile.data);
}

function getPluginsOfBuildOwner(buildOwner: BuildOwner): Pinned<OwnedPlugin> | null {
  switch (buildOwner.kind) {
    case BuildOwnerKind.Promise:
      return buildOwner.plugins;
    default:
      unreachable();
  }
}

function getStartedAtNsOfBuildOwner(buildOwner: BuildOwner): u64 {
  switch (buildOwner.kind) {
    case BuildOwnerKind.Route:
      return buildOwner.startedAtNs;
    default:
      unreachable();
  }
}

/** Goes to the bundle thread and comes back with the result. */
export class JSBundleCompletionTask implements Value {
  constructor(
    readonly config: Inline<Pinned<Config>>,
    /**
     * The context whose script called `Bun.build`. The build cannot be cancelled in a live VM
     * (see `armOwner` below), so one for a `Bun.ModuleGraph` that stopped meanwhile runs to
     * its end and its result is dropped.
     */
    readonly context: ContextId,
    /** This build's copy of the VM's env. */
    readonly env: Inline<Pinned<DotenvEnvLoaderLoader>>,
    public log: Log,
    public result: Pinned<BuildResult> | ThrownBundlerErrorError,
    readonly plugins: JSObject | null,
    public declarations: DeclarationOutputs | null,
    /** Owned. Not a `Box`: the JS thread uses it while this task is on the bundle thread. */
    readonly js: Pinned<BundleJs>,
  ) {}

  boxedTaskContext(this: Pinned<JSBundleCompletionTask>): ContextId {
    return this.context;
  }

  static get TAG(): 30 {
    return 30;
  }

  /** Takes a process-keepalive ref and hands the build to the bundle thread. `call` is what `park` returned. */
  static schedule(config: Pinned<Config>, context: ContextId, owner: BuildOwner, call: u64 | null): void {
    let ownerLives = true;
    try {
      const vm = bunVm();
      const plugins = owner.kind === BuildOwnerKind.Promise ? (owner.plugins !== null ? owner.plugins.value : null) : owner.plugins;
      const globalThis = BackRef2.new();
      ownerLives = false;
      const js = allocNn_BundleJs(
        new BundleJs(
          globalThis,
          owner,
          /* cancelled */ false,
          AbortHandle.forOwner(),
          new CallerOfTheBuild(AbortHandle.forOwner(), plugins),
        ),
      );
      // Cancelled when the realm's context stops. Teardown also waits for the ticket.
      AbortHandle.armOwner(js, virtualMachineRootContext(vm), BundleJs);
      const caller = virtualMachineAsGraphContext(vm, virtualMachineContextOf(vm, context));
      if (caller !== null) AbortHandle.armOwnerCallerOfTheBuild(new ToCallerOfBundleJs(js), caller);
      if (plugins !== null) freezeFilters(plugins);
      const js2 = newJsPtr(js);
      const plugins2 = plugins !== null ? newJsPtr<JSObject>(plugins) : null;
      // Copy on the JS thread because only the JS thread writes to the VM's loader.
      const task = pinned(
        new JSBundleCompletionTask(
          config.moved(),
          context,
          handleOom<Pinned<DotenvEnvLoaderLoader>>(vm.envLoader().cloneLoaded()).moved(),
          Log.init(),
          /* result */ new ThrownBundlerErrorError({ kind: ErrorKind.BuildFailed }),
          plugins2,
          /* declarations */ null,
          js2,
        ),
      );
      enqueue(task, vm, call);
      return;
    } finally {
      if (ownerLives) dropBuildOwner(owner);
    }
  }

  static failToStart(self: Pinned<JSBundleCompletionTask>, err: Display): void {
    self.log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Failed to start the bundler thread: ${displayed(err)}`);
    ticketPost(concurrentTaskCreateBoxed(self));
  }

  addDeclarations(this: Pinned<JSBundleCompletionTask>, declarations: DeclarationOutputs): void {
    runRemovableBody2(
      () => {
        const emitted = pinned(takeDeclarationFiles());
        const build = this.result;
        if (!!(build instanceof ThrownBundlerErrorError)) {
          pinned(takeModuleTypes());
          return;
        }
        const outputFiles = build.outputFiles;
        const config = this.config;
        const failure = failureOf(
          () => addDeclarationFiles(emitted, config.rootdir.list.bytes(), true, outputFiles),
          ThrownOutsideRootDirectory,
        );
        if (failure instanceof ThrownOutsideRootDirectory) {
          const error = failure.error;
          pinned(takeModuleTypes());
          const message = pinned(new Buf());
          error.writeMessage(message);
          this.log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, asUtf8(message.bytes()));
          this.result = new ThrownBundlerErrorError({ kind: ErrorKind.BuildFailed });
          return;
        }
        const option = declarations.typedFilesSkippedFor;
        if (option !== null) warnAboutSkippedTypedFiles(option, this.log);
        const workingDirectory = FileSystem.get().topLevelDir();
        const outdir = pinned(GenericPath.resolve([workingDirectory, config.dir.list.bytes(), config.outdir.list.bytes()]));
        if (declarations.writesTypedFiles) {
          const tsconfig = config.tsconfigOverride.list;
          const request = pinned(
            new TypedOutputs(
              workingDirectory,
              outdir.asSlice(),
              tsconfig.length !== 0 ? tsconfig.bytes() : null,
              config.conditions.keys(),
              declarations.loaders,
              declarations.dropsSourceMaps,
              /* writesPackageJson */ false,
            ),
          );
          pinned(addTypedFiles(request, this.log, outputFiles));
        } else {
          pinned(takeModuleTypes());
        }
        if (config.outdir.isEmpty()) return;
        const result = failureOf(() => writeDeclarations(outdir.asSlice(), outputFiles.all()), ThrownBundlerErrorError);
        if (result instanceof ThrownBundlerErrorError) {
          const error = result.error;
          this.log.addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `could not write declaration files to ${asUtf8(outdir.asSlice())}: ${bundlerErrorErrorName(error)}`,
          );
          this.result = new ThrownBundlerErrorError({ kind: ErrorKind.BuildFailed });
          return;
        }
      },
      () => {
        absent("bun_removable_features::state::abort_for_removed_feature");
      },
      132,
    );
  }

  /**
   * Returns true if the promises were handled and resolved from
   * BundlePlugin.ts; false means the caller should resolve immediately.
   */
  static runOnEndCallbacks(plugin: JSObject, promise: JSObject, buildResult: JSValue, rejection: JSValue | ThrownJsError): boolean {
    return !pluginRunOnEndCallbacks(plugin, promise, buildResult, rejection).eq2(JSVALUE_UNDEFINED);
  }

  toJsError(this: Pinned<JSBundleCompletionTask>, promise: JSObject, plugins: JSObject | null): void {
    const throwOnError = this.config.throwOnError;
    const buildResult = jsValueCreateEmptyObject(3);
    const result = caught(() => jsValueCreateEmptyArray(0), ThrownJsError);
    if (!(result instanceof ThrownJsError)) {
      jsValuePut<Bytes>(buildResult, letters("outputs"), result);
    } else {
      jsPromiseReject(promise, new ThrownJsError(result.error));
      return;
    }
    jsValuePut<Bytes>(buildResult, letters("success"), JSVALUE_FALSE);
    const v = caught(() => logToJsArray(this.log), ThrownJsError);
    if (!(v instanceof ThrownJsError)) {
      jsValuePut<Bytes>(buildResult, letters("logs"), v);
    } else {
      jsPromiseReject(promise, new ThrownJsError(v.error));
      return;
    }
    let didHandleCallbacks: boolean;
    if (plugins !== null) {
      let rejection: JSValue | ThrownJsError;
      if (throwOnError) {
        const aggregateError = caught(() => logToJsAggregateError(this.log, "Bundle failed"), ThrownJsError);
        rejection = aggregateError;
      } else {
        rejection = JSVALUE_UNDEFINED;
      }
      let b: boolean | ThrownJsError;
      try {
        b = JSBundleCompletionTask.runOnEndCallbacks(plugins, promise, buildResult, rejection);
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        b = e;
      }
      if (!(b instanceof ThrownJsError)) {
        didHandleCallbacks = b;
      } else {
        jsPromiseReject(promise, new ThrownJsError(b.error));
        return;
      }
    } else {
      didHandleCallbacks = false;
    }
    if (!didHandleCallbacks) {
      if (throwOnError) {
        const aggregateError = caught(() => logToJsAggregateError(this.log, "Bundle failed"), ThrownJsError);
        jsPromiseReject(promise, aggregateError);
        return;
      }
      jsPromiseResolve(promise, buildResult);
    }
  }

  /** Port of `JSBundleCompletionTask.doCompilation`. */
  static doCompilation(
    config: Pinned<Config>,
    env: Pinned<DotenvEnvLoaderLoader>,
    log: Log,
    outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
  ): CompileResult {
    const compileOptions = config.compile!;
    if (compileOptions.aot !== null) {
      // `compile_ahead_of_time` wrote the executable on the bundle thread.
      return { kind: CompileResultKind.Success };
    }
    let entryPointIndex: usize;
    block: {
      const all = outputFiles.all();
      for (let i = 0; i < all.length; i++) {
        const outputFile = all[i];
        if (outputFile.outputKind === OutputKind.EntryPoint && (outputFile.side ?? Side.Server) === Side.Server) {
          entryPointIndex = i;
          break block;
        }
      }
      return compileResultFail(CompileErrorReason.NoEntryPoint);
    }
    const fullOutfilePath = executablePath(config, compileOptions);
    const dirname = pathsDirname(fullOutfilePath) ?? letters(".");
    const basename = pathsBasename(fullOutfilePath);
    const entryKey = executableEntryPointName(fullOutfilePath);
    if (compileOptions.assets.length !== 0) {
      const result = failureOf(() => collectCompileAssets(compileOptions.assets.all(), entryKey, outputFiles), ThrownString);
      if (result instanceof ThrownString) {
        const msg = result.error;
        return compileResultFailFmt(msg);
      }
    }
    // On Windows, don't change root_dir, just pass the full relative path
    // On POSIX, change root_dir to the target directory and pass basename
    let rootDir = Dir.cwd();
    try {
      // On Windows, ensure directories exist but don't change root_dir
      if (!(dirname.length === 0 || isText(dirname, "."))) {
        // On POSIX, makeOpenPath and change root_dir
        let d: Pinned<Dir> | ThrownSysErrorError;
        try {
          d = rootDir.makeOpenPath(dirname, OpenDirOptions.default());
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          d = e;
        }
        if (d instanceof ThrownSysErrorError) {
          const err = d.error;
          return compileResultFailFmt(`Failed to open output directory ${asUtf8(dirname)}: ${asUtf8(err.getName())}`);
        }
        rootDir.drop();
        rootDir = d;
      }
      // Use the target-specific base path for compile mode, not the user-configured public_path
      const modulePrefix = targetBasePublicPath(compileOptions.compileTarget.os, letters("root/"));
      let flags: Flags = 0;
      if (!compileOptions.autoloadDotenv) flags = (flags | FLAGS_DISABLE_DEFAULT_ENV_FILES) >>> 0;
      if (!compileOptions.autoloadBunfig) flags = (flags | FLAGS_DISABLE_AUTOLOAD_BUNFIG) >>> 0;
      if (!compileOptions.autoloadTsconfig) flags = (flags | FLAGS_DISABLE_AUTOLOAD_TSCONFIG) >>> 0;
      if (!compileOptions.autoloadPackageJson) flags = (flags | FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON) >>> 0;
      let plan: Pinned<TrimPlan> | null | ThrownVecU8;
      try {
        plan = planBundleTrimming(compileOptions, outputFiles.all(), env, flags);
      } catch (e) {
        if (!(e instanceof ThrownVecU8)) throw e;
        plan = e;
      }
      if (plan instanceof ThrownVecU8) {
        const message = plan.error;
        return compileResultFailFmt(asUtf8(message.bytes()));
      }
      const additions = pinned(new ExecutableAdditions(null, plan, ExecutableDetails.default().moved()));
      let compileResult: CompileResult | ThrownStandaloneGraphErrorError;
      try {
        compileResult = toExecutable(
          compileOptions.compileTarget,
          outputFiles.all(),
          rootDir.fd,
          modulePrefix,
          basename,
          env,
          config.format,
          new WindowsOptions(compileOptions.windowsHideConsole),
          compileOptions.execArgv.list.bytes(),
          compileOptions.executablePath.list.length === 0 ? null : compileOptions.executablePath.list.bytes(),
          flags,
          compileOptions.jitPolicy,
          additions,
        );
      } catch (e) {
        if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
        compileResult = e;
      }
      if (compileResult instanceof ThrownStandaloneGraphErrorError) {
        const err = compileResult.error;
        return compileResultFailFmt(standaloneGraphErrorErrorName(err));
      }
      const r = compileResult;
      addNotes(log, collectTrimLogLines(additions.details, compileOptions.trim));
      if (r.kind === CompileResultKind.Success) {
        const entry = outputFiles.room[entryPointIndex];
        entry.destPath = kept(fullOutfilePath);
        entry.isExecutable = true;
      }
      // Write external sourcemap files next to the compiled executable and
      // keep them in the output array. Destroy all other non-entry-point files.
      // With --splitting, there can be multiple sourcemap files (one per chunk).
      let kept2: usize = 0;
      // Swap-compact in place via index iteration so each loop body holds
      // at most one `&mut` into `outputFiles`.
      const end = outputFiles.length;
      for (let i = 0; i < end; i++) {
        // Trailing (dropped) entries are freed by `truncate` below.
        let keepThis: boolean;
        if (i === entryPointIndex) {
          keepThis = true;
        } else {
          done2: {
            if (r.kind === CompileResultKind.Success && outputFiles.room[i].outputKind === OutputKind.Sourcemap) {
              const x = outputFiles.room[i].value;
              if (x.kind === ValueKind.Buffer) {
                const bytes = x.bytes;
                if (bytes.length !== 0) {
                  let derivedMapBasename: Bytes;
                  // Derive the .map filename from the sourcemap's own dest_path,
                  // placed in the same directory as the compiled executable.
                  let mapBasename: Bytes;
                  if (outputFiles.room[i].destPath.length !== 0) {
                    mapBasename = pathsBasename(outputFiles.room[i].destPath);
                  } else {
                    const v = pinned(new Buf(fullOutfilePath.length + 4));
                    v.add(fullOutfilePath);
                    v.addShort(0x70616d2en, 4);
                    derivedMapBasename = v.bytes();
                    mapBasename = pathsBasename(derivedMapBasename);
                  }
                  let sourcemapFullPath: Bytes;
                  if (dirname.length === 0 || isText(dirname, ".")) {
                    sourcemapFullPath = kept(mapBasename);
                  } else {
                    const path = pinned(GenericPath.fromU8(dirname));
                    path.push(mapBasename);
                    // Write the sourcemap file to disk next to the executable
                    sourcemapFullPath = kept(path.asSlice());
                  }
                  let kept2: Pinned<WriteFile> | null = null;
                  let writeResult: true | ThrownSysErrorError;
                  try {
                    try {
                      const room = pinned(GenericPath.new());
                      const args = pinned(
                        new WriteFile(
                          { kind: PathOrFileDescriptorKind.Path, value: pathLikeBorrowed(mapBasename) },
                          stringOrBufferBorrowed(bytes),
                          rootDir.fd,
                        ),
                      );
                      kept2 = args;
                      writeFileWithPathBuffer(room, args);
                      writeResult = true;
                    } catch (e) {
                      if (!(e instanceof ThrownSysErrorError)) throw e;
                      writeResult = e;
                    }
                  } finally {
                    if (kept2 !== null) dropArgsWriteFile(kept2);
                  }
                  if (writeResult instanceof ThrownSysErrorError) {
                    const err = writeResult.error;
                    errSys(err, "failed to write sourcemap file '{s}'", [asUtf8(mapBasename)]);
                    // current.deinit() — `OutputFile` drops below.
                    keepThis = false;
                  } else {
                    outputFiles.room[i].destPath = sourcemapFullPath;
                    keepThis = true;
                  }
                } else {
                  keepThis = false;
                }
                break done2;
              }
            }
            keepThis = false;
          }
        }
        if (keepThis) {
          swap(outputFiles.room, kept2, i);
          kept2++;
        }
      }
      outputFiles.truncate(kept2);
      return r;
    } finally {
      rootDir.drop();
    }
  }

  static onComplete(self: Pinned<JSBundleCompletionTask>): void {
    JSBundleCompletionTask.finish(self, Delivery.Deliver);
  }

  static finish(self: Pinned<JSBundleCompletionTask>, delivery: Delivery): void {
    using js = take(jsPtrAsPtr(self.js));
    js.abortHandle.leave();
    js.caller.handle.leave();
    const deliver = delivery === Delivery.Deliver && !js.cancelled;
    const owner = js.owner;
    switch (owner.kind) {
      case BuildOwnerKind.Route: {
        const route = owner.route;
        if (deliver) route.value.value.onComplete(self.result, self.log, getStartedAtNsOfBuildOwner(js.owner));
        else route.value.value.onBuildAbandoned();
        return;
      }
      case BuildOwnerKind.Promise: {
        const promise = owner.promise;
        if (deliver) {
          const swap = promise.swap();
          const pluginsOfBuildOwner = getPluginsOfBuildOwner(js.owner);
          self.settle(swap, pluginsOfBuildOwner !== null ? pluginsOfBuildOwner.value : null);
          return;
        }
        return;
      }
    }
    unreachable();
  }

  settle(this: Pinned<JSBundleCompletionTask>, promise: JSObject, plugins: JSObject | null): void {
    const build = this.result;
    if (!(build instanceof ThrownBundlerErrorError) && this.config.compile !== null) {
      const compileResult = JSBundleCompletionTask.doCompilation(this.config, this.env, this.log, build.outputFiles);
      // `defer compileResult.deinit()` — `CompileResult` is a Rust enum
      // with owned `Vec<u8>` payloads; drops at end of scope.
      if (compileResult.kind === CompileResultKind.Err) {
        const err = compileResult.value;
        // `bun.handleOom(log.addError(..., bun.handleOom(dupe(..))))`
        this.log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, asUtf8(compileErrorSlice(err)));
        // `this.result.value.deinit()` — owned fields drop with the overwrite.
        this.result = new ThrownBundlerErrorError({ kind: ErrorKind.CompilationFailed });
      }
    }
    const build2 = this.result;
    if (build2 instanceof ThrownBundlerErrorError) {
      this.toJsError(promise, plugins);
      return;
    }
    const outputFiles = build2.outputFiles;
    const result = caught(() => jsValueCreateEmptyArray(outputFiles.length), ThrownJsError);
    if (result instanceof ThrownJsError) {
      jsPromiseReject(promise, new ThrownJsError(result.error));
      return;
    }
    const v = result;
    const outputFilesJs = v;
    if (outputFilesJs.eq2(JSVALUE_ZERO)) unreachable();
    // `outputFile.toJs()` needs `&mut OutputFile` while the path
    // computation reads `this.config`. Snapshot the config slices
    // once outside the loop so the per-file `&mut` doesn't overlap
    // `&this.config`.
    const outdir = pinned(this.config.outdir.list.clone());
    const dir = pinned(this.config.dir.list.clone());
    const topLevelDir = FileSystem.get().topLevelDir();
    let toAssignOnSourcemap = JSVALUE_ZERO;
    const all = outputFiles.all();
    for (let i = 0; i < all.length; i++) {
      const outputFile = all[i];
      let path: Bytes;
      if (outdir.length !== 0) {
        const self = pinned(GenericPath.resolve([topLevelDir, dir.bytes(), outdir.bytes(), outputFile.destPath]));
        path = kept(self.asSlice());
      } else {
        path = kept(outputFile.destPath);
      }
      const out = toJs(outputFile, path);
      if (!toAssignOnSourcemap.eq2(JSVALUE_ZERO)) {
        sourcemapSetCached(toAssignOnSourcemap, out);
        toAssignOnSourcemap = JSVALUE_ZERO;
      }
      if (outputFile.sourceMapIndex !== 0xffffffff) toAssignOnSourcemap = out;
      let result: true | ThrownJsError;
      try {
        jsValuePutIndex(outputFilesJs, i >>> 0, out);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      if (result instanceof ThrownJsError) {
        jsPromiseReject(promise, new ThrownJsError(result.error));
        return;
      }
    }
    const buildOutput = jsValueCreateEmptyObject(4);
    jsValuePut<Bytes>(buildOutput, letters("outputs"), outputFilesJs);
    jsValuePut<Bytes>(buildOutput, letters("success"), JSVALUE_TRUE);
    const result2 = caught(() => logToJsArray(this.log), ThrownJsError);
    if (!(result2 instanceof ThrownJsError)) {
      jsValuePut<Bytes>(buildOutput, letters("logs"), result2);
    } else {
      jsPromiseReject(promise, new ThrownJsError(result2.error));
      return;
    }
    // metafile: { json: <lazy parsed>, markdown?: string }
    const metafile = build2.metafile;
    if (metafile !== null) {
      const result = caught(() => createUtf8ForJs(metafile), ThrownJsError);
      if (result instanceof ThrownJsError) {
        jsPromiseReject(promise, new ThrownJsError(result.error));
        return;
      }
      const metafileJsStr = result;
      const md = build2.metafileMarkdown;
      let metafileMdStr: JSValue;
      if (md !== null) {
        const result = caught(() => createUtf8ForJs(md), ThrownJsError);
        if (!(result instanceof ThrownJsError)) {
          metafileMdStr = result;
        } else {
          jsPromiseReject(promise, new ThrownJsError(result.error));
          return;
        }
      } else {
        metafileMdStr = JSVALUE_UNDEFINED;
      }
      unitTaken(callInternal("Bun__setupLazyMetafile", [buildOutput.given(), metafileJsStr.given(), metafileMdStr.given()]));
    }
    let didHandleCallbacks: boolean;
    if (plugins !== null) {
      const b = caught(() => JSBundleCompletionTask.runOnEndCallbacks(plugins, promise, buildOutput, JSVALUE_UNDEFINED), ThrownJsError);
      if (!(b instanceof ThrownJsError)) {
        didHandleCallbacks = b;
      } else {
        jsPromiseReject(promise, new ThrownJsError(b.error));
        return;
      }
    } else {
      didHandleCallbacks = false;
    }
    if (!didHandleCallbacks) jsPromiseResolve(promise, buildOutput);
  }

  /** The set-up after `Transpiler.init`. Returns `config`, which `transpiler` borrows from then on. */
  static configureBundler(config: Pinned<Config>, declarations: Ref<DeclarationOutputs | null>, transpiler: Transpiler): Pinned<Config> {
    transpiler.options.env.behavior = config.envBehavior;
    transpiler.options.env.prefix = kept(config.envPrefix.list.bytes());
    // `BundleOptions.bundlerFeatureFlags: Option<Box<StringSet>>` owns
    // its set, so clone rather than alias `config.features`.
    transpiler.options.bundlerFeatureFlags = config.features.clone();
    if (config.forceNodeEnv !== ForceNodeEnv.Unspecified) transpiler.options.forceNodeEnv = config.forceNodeEnv as ForceNodeEnv;
    const list = pinned(vecOf(config.entryPoints.keys().map(x => kept(x))));
    transpiler.options.entryPoints = list.all();
    // Convert API JSX config back to options.JSX.Pragma
    const jsxImport = config.jsx.importSource;
    const defaultFactory: MemberList = { kind: MemberListKind.Static, value: FACTORY };
    const defaultFragment: MemberList = { kind: MemberListKind.Static, value: FRAGMENT };
    const factory = Pragma.memberListToComponentsIfDifferent(defaultFactory, config.jsx.factory) ?? defaultFactory;
    const fragment = Pragma.memberListToComponentsIfDifferent(defaultFragment, config.jsx.fragment) ?? defaultFragment;
    const runtime = runtimeFrom(config.jsx.runtime);
    const development = config.jsx.development;
    const packageName: Cow<Bytes, Pinned<Buf>> = jsxImport.length !== 0
      ? { kind: CowKind.Owned, value: pinned(Buf.of(jsxImport)) }
      : { kind: CowKind.Borrowed, value: letters("react") };
    const classicImportSource: Cow<Bytes, Pinned<Buf>> = jsxImport.length !== 0
      ? { kind: CowKind.Owned, value: pinned(Buf.of(jsxImport)) }
      : { kind: CowKind.Borrowed, value: letters("react") };
    const sideEffects = config.jsx.sideEffects;
    let cow: Cow<Bytes, Pinned<Buf>>;
    if (jsxImport.length !== 0) {
      const v = pinned(new Buf(jsxImport.length + 16));
      addAsUtf8(v, jsxImport);
      v.addText("/jsx-dev-runtime");
      cow = { kind: CowKind.Owned, value: v };
    } else {
      cow = { kind: CowKind.Borrowed, value: IMPORT_SOURCE_DEV };
    }
    let production: Cow<Bytes, Pinned<Buf>>;
    if (jsxImport.length !== 0) {
      const v = pinned(new Buf(jsxImport.length + 12));
      addAsUtf8(v, jsxImport);
      v.addText("/jsx-runtime");
      production = { kind: CowKind.Owned, value: v };
    } else {
      production = { kind: CowKind.Borrowed, value: IMPORT_SOURCE };
    }
    transpiler.options.jsx.become(
      new Pragma(
        factory,
        fragment,
        runtime,
        new ImportSource(cow, production),
        classicImportSource,
        packageName,
        development,
        /* parse */ true,
        sideEffects,
      ),
    );
    transpiler.options.noMacros = config.noMacros;
    transpiler.options.loaders.become(loadersFromTransformOptions(config.loaders, config.target));
    transpiler.options.entryNaming = kept(config.names.entryPoint.data);
    transpiler.options.chunkNaming = kept(config.names.chunk.data);
    transpiler.options.assetNaming = kept(config.names.asset.data);
    transpiler.options.outputFormat = config.format;
    transpiler.options.bytecode = config.bytecode;
    transpiler.options.bytecodeDepth = config.bytecodeDepth;
    transpiler.options.optimizeBytecode = config.optimizeBytecode;
    const compile = config.compile;
    if (compile !== null) transpiler.options.bytecodeOrder.become(vecOf(compile.bytecodeOrder.all().map(x => kept(x))));
    transpiler.options.compileMode = config.compile !== null ? CompileMode.Executable : CompileMode.None;
    transpiler.options.inlineEntrypointImportMetaMain = config.compile !== null;
    // For compile mode, set the public_path to the target-specific base path
    // This ensures embedded resources like yoga.wasm are correctly found
    const compileOpts = config.compile;
    if (compileOpts !== null) {
      const basePublicPath = targetBasePublicPath(compileOpts.compileTarget.os, letters("root/"));
      transpiler.options.publicPath = kept(basePublicPath);
    } else {
      transpiler.options.publicPath = kept(config.publicPath.list.bytes());
    }
    transpiler.options.outputDir = kept(config.outdir.list.bytes());
    transpiler.options.rootDir = kept(config.rootdir.list.bytes());
    transpiler.options.minifySyntax = config.minify.syntax;
    transpiler.options.isLibrary = config.dts;
    transpiler.options.minifyWhitespace = config.minify.whitespace;
    transpiler.options.minifyIdentifiers = config.minify.identifiers;
    transpiler.options.keepNames = config.minify.keepNames;
    transpiler.options.inlining = config.minify.syntax;
    transpiler.options.sourceMap = config.sourceMap;
    transpiler.options.packages = config.packages;
    const a = config.allowUnresolved;
    const allowUnresolved: AllowUnresolved =
      a !== null
        ? allowUnresolvedFromStrings(vecOf(a.keys().map(x => kept(x))).all(), (p, s) => match(p, s).matches)
        : { kind: AllowUnresolvedKind.All };
    transpiler.options.allowUnresolved = allowUnresolved;
    transpiler.options.codeSplitting = config.codeSplitting;
    transpiler.options.splitRequire = config.splitRequire;
    transpiler.options.emitDceAnnotations = config.emitDceAnnotations ?? !config.minify.whitespace;
    transpiler.options.ignoreDceAnnotations = config.ignoreDceAnnotations;
    transpiler.options.deprecatedNamespaceObjectSetters = config.deprecatedNamespaceObjectSetters;
    transpiler.options.treeShakingOverride = config.treeShaking;
    transpiler.options.cssChunking = config.cssChunking;
    transpiler.options.minChunkSize = config.minChunkSize;
    transpiler.options.foldChunks = config.foldChunks;
    transpiler.options.modulePreload = config.modulePreload;
    transpiler.options.typeCheck = config.dts ? checkTypesAndEmitDeclarations : config.check_ ? checkTypes : null;
    if (config.dts) {
      const unsupported: [[boolean, string], [boolean, string], [boolean, string]] = [
        [config.minify.identifiers, "minify.identifiers"],
        [config.format !== Format.Esm, "a format other than esm"],
        [config.sourceMap === SourceMapOption.Inline, "an inline source map"],
      ];
      const hasTypescriptEntryPoint = config.entryPoints.keys().some(x => {
        const extension2 = extension(x);
        return !(isText(extension2, ".js") || isText(extension2, ".mjs") || isText(extension2, ".cjs") || isText(extension2, ".jsx"));
      });
      let found: [boolean, string] | null = null;
      for (const item of [unsupported[0], unsupported[1], unsupported[2]] as const) {
        if (item[0] && hasTypescriptEntryPoint) {
          found = item;
          break;
        }
      }
      const typedFilesSkippedFor = found !== null ? found[1] : null;
      const writesTypedFiles = hasTypescriptEntryPoint && typedFilesSkippedFor === null;
      const dropsSourceMaps = writesTypedFiles && config.sourceMap === SourceMapOption.None;
      if (dropsSourceMaps) transpiler.options.sourceMap = SourceMapOption.External as SourceMapOption;
      declarations.value = new DeclarationOutputs(
        resultUnwrapOrOom<Pinned<StringArrayHashMap<LoaderLoader>>>(transpiler.options.loaders.clone()),
        typedFilesSkippedFor,
        writesTypedFiles,
        dropsSourceMaps,
      );
    }
    let compileToStandaloneHtml: boolean;
    block: {
      if (config.compile === null || config.target !== Target.Browser) {
        compileToStandaloneHtml = false;
        break block;
      }
      // Only activate standalone HTML when all entrypoints are HTML files
      for (const ep of config.entryPoints.keys()) {
        if (!endsWithText(ep, ".html")) {
          compileToStandaloneHtml = false;
          break block;
        }
      }
      compileToStandaloneHtml = config.entryPoints.count() > 0;
    }
    // When compiling to standalone HTML, don't use the bun executable compile path
    if (compileToStandaloneHtml) {
      transpiler.options.compileMode = CompileMode.StandaloneHtml;
      config.compile = null as Pinned<CompileOptions> | null;
    }
    const configCompile = config.compile;
    if (configCompile !== null) {
      const executable = executablePath(config, configCompile);
      const all = executableEntryPointName(executable);
      transpiler.options.compileEntryPointName = kept(all);
    }
    // `BundleOptions.{banner,footer}` are `Cow<'static, [u8]>`; clone into
    // Owned so the static bound holds without tying `&mut self` to `'a`.
    transpiler.options.banner = { kind: CowKind.Owned, value: pinned(config.banner.list.clone()) } as Cow<Bytes, Pinned<Buf>>;
    transpiler.options.footer = { kind: CowKind.Owned, value: pinned(config.footer.list.clone()) } as Cow<Bytes, Pinned<Buf>>;
    transpiler.options.reactFastRefresh = config.reactFastRefresh;
    const reactCompilerMode = reactCompilerModeIsEnabled(config.reactCompiler)
      ? (config.reactCompilerOutputMode ?? (targetIsServerSide(config.target) ? ReactCompilerMode.Ssr : ReactCompilerMode.Client))
      : ReactCompilerMode.Disabled;
    transpiler.options.reactCompiler = reactCompilerMode;
    transpiler.options.reactCompilerParseTestPragmas = config.reactCompilerParseTestPragmas;
    transpiler.options.metafile = config.metafile;
    transpiler.options.metafileJsonPath = kept(config.metafileJsonPath.list.bytes());
    transpiler.options.metafileMarkdownPath = kept(config.metafileMarkdownPath.list.bytes());
    if (config.optimizeImports.count() > 0) transpiler.options.optimizeImports = config.optimizeImports;
    // Emitting DCE annotations is nonsensical in --compile.
    if (compileModeIsExecutable(transpiler.options.compileMode)) transpiler.options.emitDceAnnotations = false as boolean;
    transpiler.configureLinker();
    transpiler.configureDefines();
    const compile2 = config.compile;
    if (compile2 !== null) transpiler.options.targetOfC.become(compile2.compileTarget);
    // After configure_defines(): downloading the target reads proxy/TLS settings from the loaded env.
    const compile3 = config.compile;
    let compileTargetBuiltins: CompileTargetBuiltins;
    if (compile3 !== null && config.bytecode && (!compile3.compileTarget.isDefault() || compile3.executablePath.list.length !== 0)) {
      const section = caught(
        () =>
          targetBuiltins(
            compile3.compileTarget,
            transpiler.env!,
            compile3.executablePath.list.length !== 0 ? compile3.executablePath.list.bytes() : null,
          ),
        ThrownCompileError,
      );
      if (!(section instanceof ThrownCompileError) && section !== null) {
        compileTargetBuiltins = { kind: CompileTargetBuiltinsKind.Target, value: section };
      } else if (!(section instanceof ThrownCompileError) && section === null) {
        compileTargetBuiltins = { kind: CompileTargetBuiltinsKind.None };
      } else {
        if (!(section instanceof ThrownCompileError)) unreachable();
        const err = section.error;
        transpiler.log!.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, asUtf8(compileErrorSlice(err)));
        throw new ThrownBundlerErrorError({ kind: ErrorKind.BuildFailed });
      }
    } else {
      compileTargetBuiltins = { kind: CompileTargetBuiltinsKind.Host };
    }
    transpiler.options.compileTargetBuiltins = compileTargetBuiltins;
    if (!transpiler.options.production) transpiler.options.conditions.appendSlice([letters("development")]);
    // `transpiler.env` is the dotenv loader installed by
    // `Transpiler.init`; non-null and valid for `'a`.
    transpiler.resolver.envLoader = transpiler.env;
    // `Resolver.opts` is the resolver-crate subset
    // — re-project from the now-mutated `transpiler.options`.
    transpiler.syncResolverOpts();
    return config;
  }

  static transformOptions(config: Pinned<Config>): Pinned<TransformOptions> {
    const define: Pinned<StringMap> | null =
      config.define.count() > 0
        ? new StringMap(vecOf(config.define.keys().map(x => kept(x))), vecOf(config.define.values().map(x => kept(x))))
        : null;
    const keys = pinned(vecOf(config.entryPoints.keys().map(x => kept(x))));
    const target = targetToApi(config.target);
    const absoluteWorkingDir = config.dir.list.length !== 0 ? kept(config.dir.list.bytes()) : null;
    const keys2 = pinned(vecOf(config.external.keys().map(x => kept(x))));
    const loaders = config.loaders;
    const loaderMap: Pinned<LoaderMap> | null = loaders !== null ? loaders.clone() : null;
    const keys3 = pinned(vecOf(config.conditions.keys().map(x => kept(x))));
    const ignoreDceAnnotations = config.ignoreDceAnnotations;
    const keys4 = pinned(vecOf(config.drop.keys().map(x => kept(x))));
    const jsx = pinned(config.jsx.clone());
    let tsconfigOverride: Bytes | null;
    if (config.tsconfigOverride.list.length !== 0) {
      // Use the config value, which `configureBundler` reapplies anyway.
      // Relative to where the entry points are relative to, as for `--tsconfig-override`.
      const cwd = config.dir.list.length === 0 ? FileSystem.get().topLevelDir() : config.dir.list.bytes();
      const path = config.tsconfigOverride.list.bytes();
      const self = pinned(resolveKeepingSep([cwd, path]));
      tsconfigOverride = kept(self.asSlice());
    } else {
      tsconfigOverride = null;
    }
    return new TransformOptions(
      jsx,
      tsconfigOverride,
      /* origin */ null,
      absoluteWorkingDir,
      define,
      /* drop */ keys4.moved(),
      /* featureFlags */ new Vec<Bytes>(),
      /* preserveSymlinks */ null,
      /* entryPoints */ keys.moved(),
      /* outputDir */ null,
      /* external */ keys2.moved(),
      /* loaders */ loaderMap,
      /* mainFields */ new Vec<Bytes>(),
      target,
      /* envFiles */ new Vec<Bytes>(),
      /* disableDefaultEnvFiles */ false,
      /* extensionOrder */ new Vec<Bytes>(),
      /* port */ null,
      /* logLevel */ null,
      /* sourceMap */ null,
      /* conditions */ keys3.moved(),
      /* packages */ null,
      ignoreDceAnnotations,
      /* servePlugins */ null,
      /* serveMinifySyntax */ null,
      /* serveMinifyWhitespace */ null,
      /* serveMinifyIdentifiers */ null,
      /* serveEnvBehavior */ DotEnvBehavior._none,
      /* serveEnvPrefix */ null,
      /* serveSplitting */ false,
      /* servePublicPath */ null,
      /* serveHmr */ null,
      /* serveDefine */ null,
      /* serveSourcemap */ null,
      /* allowAddons */ null,
      /* allowFfiCc */ null,
      /* bunfigPath */ NOTHING,
    );
  }

  build(this: Pinned<JSBundleCompletionTask>, transpiler: Ref<Transpiler | null>, seat: Pinned<Seat>, generation: u16): BundleV2 {
    const log = this.log;
    const opts = JSBundleCompletionTask.transformOptions(this.config);
    const env: Pinned<DotenvEnvLoaderLoader> | null | undefined = this.env;
    transpiler.value = Transpiler.init(log, opts, env);
    const transpiler2 = transpiler.value;
    const ref = new Ref<DeclarationOutputs | null>(this.declarations);
    let given: Pinned<Config>;
    try {
      given = JSBundleCompletionTask.configureBundler(this.config, ref, transpiler2);
    } finally {
      this.declarations = ref.value;
    }
    const config = given;
    transpiler2.resolver.generation = generation;
    // Declared before `bv2` so it outlives the BACKREF in `BundleV2.loop`.
    const box = boxed(anyEventLoopDefault());
    makeOnce(POOL, 0, () => {
      create();
      return true;
    });
    catchUp();
    const workerPool: true | null = true;
    const plugins = this.plugins;
    const completion = new CompletionHandle(seat.cancelledAt, new TicketAsPostToJs(), new SeatAsTurn(seat));
    const fileMap = !config.files.map.inner.isEmpty() ? config.files : null;
    const entryPoints = mappedList<Bytes, Bytes>(config.entryPoints.keys(), item => item);
    const compile = config.compile;
    if (compile !== null) {
      const aot = compile.aot;
      if (aot !== null) {
        const bundler = pinned(
          new BundlerInputs(
            transpiler2,
            /* eventLoop */ box,
            workerPool,
            plugins !== null ? new PluginSetup(plugins, this.context, completion) : null,
            fileMap,
          ),
        );
        const compiled = caught(() => apiCompileAheadOfTimeCompile(config, compile, aot, entryPoints.all(), bundler), ThrownCompileError);
        pinned(finishCompilation(config, compiled, log));
        unreachable();
      }
    }
    const bv = BundleV2.init(transpiler2, null, box, workerPool);
    let bv2Lives = true;
    try {
      bv.plugins = plugins;
      bv.pluginContext = this.context;
      bv.completion = completion;
      bv.fileMap = fileMap;
      bv.runFromJsInNewThread(entryPoints.all());
      bv2Lives = false;
      return bv;
    } finally {
      if (bv2Lives) dropBundleV2(bv);
    }
  }

  static releaseUnrun(self: Pinned<JSBundleCompletionTask>): void {
    "use inline";
    failureOf(() => JSBundleCompletionTask.finish(self, Delivery.Abandon), ThrownJsError);
  }
}

/** What stays on the JS thread. */
export class BundleJs implements Value {
  readonly serial: Inline<Lasting<usize[]>, 1> = [0];

  constructor(
    readonly globalThis: BackRef2,
    public owner: BuildOwner,
    /** Set when the realm stops: `finish` does not deliver. */
    public cancelled: boolean,
    /** Armed from `schedule` until `finish`: the realm gives up on the result when it stops. */
    readonly abortHandle: Inline<Pinned<AbortHandle>>,
    public caller: CallerOfTheBuild,
  ) {}

  [Symbol.dispose](this: Pinned<BundleJs>): void {
    "use inline";
    dropBundleJs(this);
  }

  /** The bundle thread consumes the plugins' answers, fails the build and posts the completion. */
  cancelStarted(this: Pinned<BundleJs>): void {
    "use inline";
    this.caller.tombstonePlugins();
    this.cancelled = true;
    cancelIfStarted(this);
  }

  static onAbort(this_: Pinned<BundleJs> | null, cause: AbortCause): void {
    const queued = takeUnstarted(this_);
    if (queued !== null) {
      JSBundleCompletionTask.releaseUnrun(queued.task);
      return;
    }
    this_!.cancelStarted();
  }
}

export const enum BuildOwnerKind {
  Promise,
  Route,
}
export type BuildOwner =
  | { readonly kind: BuildOwnerKind.Promise; readonly promise: Pinned<Strong>; readonly plugins: Pinned<OwnedPlugin> | null }
  | {
      readonly kind: BuildOwnerKind.Route;
      readonly route: Pinned<PendingRequestRefPtrHtmlBundleRoute>;
      readonly plugins: JSObject | null;
      readonly startedAtNs: u64;
    };

const enum Delivery {
  Deliver,
  Abandon,
}

class DeclarationOutputs implements Value {
  constructor(
    readonly loaders: Pinned<StringArrayHashMap<LoaderLoader>>,
    readonly typedFilesSkippedFor: string | null,
    readonly writesTypedFiles: boolean,
    readonly dropsSourceMaps: boolean,
  ) {}
}

/**
 * The build's tie to the script that called `Bun.build`. When that script's context stops (its
 * `Bun.ModuleGraph` is disposed) the build itself goes on — a live VM cannot cancel one — but
 * what its plugins were asked and have not answered is answered now, as cancelled: their
 * callbacks ran in that context, so whatever they were waiting for went with it.
 */
export class CallerOfTheBuild implements Value {
  constructor(
    /** Armed in the context that called `Bun.build`, when that is a `Bun.ModuleGraph`'s. */
    readonly handle: Pinned<AbortHandle>,
    readonly plugins: JSObject | null,
  ) {}

  tombstonePlugins(): void {
    "use inline";
    const plugins = this.plugins;
    if (plugins !== null) pluginTombstone(plugins);
  }

  static onAbort(this_: Aim<CallerOfTheBuild> | null, cause: AbortCause): void {
    "use inline";
    aimed<CallerOfTheBuild>(this_!).tombstonePlugins();
  }
}

/** Absolute, because the PE metadata operations need an absolute path. */
export function executablePath(config: Pinned<Config>, compile: Pinned<CompileOptions>): Bytes {
  const topLevelDir = FileSystem.get().topLevelDir();
  const outdirSlice = config.outdir.list;
  const outfileSlice = compile.outfile.list;
  const x = outdirSlice.length === 0 && isAbsolute(outfileSlice.bytes());
  const joined = x
    ? pinned(GenericPath.fromU8(outfileSlice.bytes()))
    : pinned(resolveKeepingSep([topLevelDir, outdirSlice.bytes(), outfileSlice.bytes()]));
  if (compile.compileTarget.os === OperatingSystem.Windows && !endsWithText(joined.asSlice(), ".exe"))
    joined.extendFromSlice(letters(".exe"));
  return kept(joined.asSlice());
}

/** Without `.exe`, as in the CLI. */
function executableEntryPointName(executablePath: Bytes): Bytes {
  "use inline";
  const basename = pathsBasename(executablePath);
  return stripSuffix(basename, ".exe") ?? basename;
}

/** `BundleOptions.typeCheck`. `Config.fromJs` has thrown where the type checker is removed. */
function checkTypes(checked: Pinned<TypeChecked>, log: Log): boolean {
  "use inline";
  return runRemovableBody<132, 0, boolean>(
    () => checkForBunBuild(checked, log),
    () => {
      absent("bun_removable_features::state::abort_for_removed_feature");
    },
    0,
    132,
  );
}

function checkTypesAndEmitDeclarations(checked: Pinned<TypeChecked>, log: Log): boolean {
  "use inline";
  return runRemovableBody<132, 0, boolean>(
    () => checkAndEmitDeclarations(checked, log),
    () => {
      absent("bun_removable_features::state::abort_for_removed_feature");
    },
    0,
    132,
  );
}

function writeDeclarations(outdir: Bytes, outputFiles: Lasting<Pinned<OutputFile>[]>): void {
  let kept: Pinned<Dir> | null = null;
  let directory2: Pinned<Dir>;
  try {
    try {
      const made = Dir.cwd();
      kept = made;
      directory2 = made.makeOpenPath(outdir, OpenDirOptions.default());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownBundlerErrorError(errorFromSysErrorError(e.error));
    }
  } finally {
    if (kept !== null) kept.drop();
  }
  using directory: Pinned<Dir> = directory2;
  for (const file of outputFiles) {
    if (file.value.kind === ValueKind.Buffer) {
      file.writeToDisk(directory2.fd);
      file.value = { kind: ValueKind.Saved } as OutputFileValue;
    }
  }
}
