"use on demand";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, isText, kept } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import type { ReportMessage } from "../../aot/report/message.ts";
import { Data, Kind0, LOC_EMPTY, type Log, MetadataKind, Msg, type Source } from "../../ast/index.ts";
import { isNonEmptyField, split } from "../../bun-core/string/immutable.ts";
import { MetafileFiles, writeMetafileFiles } from "../../bundler/aot/metafile.ts";
import { BuildResult } from "../../bundler/bundle-v2.ts";
import { type BundlerErrorError, ErrorKind, ThrownBundlerErrorError } from "../../bundler/error.ts";
import { SourceMapOption } from "../../bundler/options.ts";
import type { OutputFile } from "../../bundler/output-file.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import type { Loader } from "../../dotenv/env-loader.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { isRemoved } from "../../model/removable-features/state.ts";
import { compileToExecutable } from "../../model/runtime/cli/compile-command/build.ts";
import type { AotOptions } from "../../options-types/aot-options.ts";
import { WindowsOptions } from "../../options-types/bundle-enums.ts";
import { dirname as pathsDirname } from "../../paths/index.ts";
import { executablePath } from "./js-bundle-completion-task.ts";
import type { CompileOptions, Config } from "./jsbundler.ts";
import { planBundleTrimming as cliBuildCommandPlanBundleTrimming } from "../cli/build-command.ts";
import {
  type BundlerInputs,
  type CompileOutcome,
  CompileProductKind,
  CompileRequest,
  ExecutableSettings,
  RequestOrigin,
} from "../cli/compile-command.ts";
import { CompileFailureKind, ThrownCompileFailure, compileFailureWriteMessage } from "../cli/compile-command/failure.ts";
import {
  CompileErrorKind,
  CompileErrorReason,
  FLAGS_DISABLE_AUTOLOAD_BUNFIG,
  FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON,
  FLAGS_DISABLE_AUTOLOAD_TSCONFIG,
  FLAGS_DISABLE_DEFAULT_ENV_FILES,
  type Flags,
  ThrownCompileError,
  compileErrorFmt,
  compileErrorReasonMessage,
  compileErrorSlice,
} from "../../standalone-graph/standalone-module-graph.ts";
import { Dir, OpenDirOptions } from "../../sys/dir.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import type { TrimPlan } from "../../trim/model.ts";
import { Feature } from "../../trim/removable-features/index.ts";

class ExecutableDestination implements Value {
  constructor(
    readonly fullPath: Bytes,
    readonly rootDir: Pinned<Dir>,
    readonly outfile: Bytes,
    readonly flags: Flags,
    readonly windows: Pinned<WindowsOptions>,
  ) {}

  dropSelf(): void {
    this.rootDir.drop();
  }
}

export function addNotes(log: Log, lines: Pinned<Vec<Pinned<Buf>>>): void {
  for (const line of lines.all()) {
    log.addMsg(
      new Msg(
        Kind0.Note,
        new Data({ kind: CowKind.Owned, value: line }, null),
        { kind: MetadataKind.Build },
        /* notes */ [],
        /* redactSensitiveInformation */ false,
      ),
    );
  }
}

export function planBundleTrimming(
  compileOptions: Pinned<CompileOptions>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
  env: Pinned<Loader>,
  flags: Flags,
): Pinned<TrimPlan> | null {
  const templatePath = compileOptions.executablePath.list.bytes();
  try {
    return cliBuildCommandPlanBundleTrimming(
      compileOptions.compileTarget,
      outputFiles,
      env,
      templatePath.length !== 0 ? templatePath : null,
      compileOptions.execArgv.list.bytes(),
      flags,
      compileOptions.trim,
    );
  } catch (e) {
    if (!(e instanceof ThrownCompileFailure)) throw e;
    const failure = e.error;
    const message = pinned(new Buf());
    compileFailureWriteMessage(failure, RequestOrigin.BuildApi, compileOptions.compileTarget, message);
    throw new ThrownVecU8(message);
  }
}

function addCompileLogs(
  log: Log,
  reportMessages: Pinned<Vec<Pinned<ReportMessage>>>,
  trimLogLines: Pinned<Vec<Pinned<Buf>>>,
  developerOptions: Bytes,
): void {
  for (const reportMessage of reportMessages.all()) {
    const message = reportMessage.intoLogMessage();
    message.kind = Kind0.Verbose;
    log.addMsg(message);
  }
  addNotes(log, trimLogLines);
  const iterator = split(developerOptions, letters("\n"));
  const lines = pinned(new Vec<Pinned<Buf>>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!isNonEmptyField(next)) continue;
    lines.push(Buf.of(next));
  }
  addNotes(log, lines);
}

function executableDestination(config: Pinned<Config>, compileOptions: Pinned<CompileOptions>): ExecutableDestination {
  const fullPath = executablePath(config, compileOptions);
  const dirname = pathsDirname(fullPath) ?? letters(".");
  let rootDir = Dir.cwd();
  let rootDirLives = true;
  try {
    const outfile = kept(fullPath);
    if (!(dirname.length === 0 || isText(dirname, "."))) {
      let d: Pinned<Dir> | ThrownSysErrorError;
      try {
        d = rootDir.makeOpenPath(dirname, OpenDirOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        d = e;
      }
      if (d instanceof ThrownSysErrorError) {
        const err = d.error;
        throw new ThrownCompileError(compileErrorFmt(`Failed to open output directory ${asUtf8(dirname)}: ${asUtf8(err.getName())}`));
      }
      if (rootDirLives) rootDir.drop();
      rootDir = d;
      rootDirLives = true;
    }
    let flags: Flags = 0;
    if (!compileOptions.autoloadDotenv) flags = (flags | FLAGS_DISABLE_DEFAULT_ENV_FILES) >>> 0;
    if (!compileOptions.autoloadBunfig) flags = (flags | FLAGS_DISABLE_AUTOLOAD_BUNFIG) >>> 0;
    if (!compileOptions.autoloadTsconfig) flags = (flags | FLAGS_DISABLE_AUTOLOAD_TSCONFIG) >>> 0;
    if (!compileOptions.autoloadPackageJson) flags = (flags | FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON) >>> 0;
    const windows = pinned(new WindowsOptions(compileOptions.windowsHideConsole));
    rootDirLives = false;
    return new ExecutableDestination(fullPath, rootDir, outfile, flags, windows);
  } finally {
    if (rootDirLives) rootDir.drop();
  }
}

export class CompiledExecutable implements Value {
  constructor(
    readonly outcome: Pinned<CompileOutcome>,
    readonly fullPath: Bytes,
  ) {}
}

export function compile(
  config: Pinned<Config>,
  compileOptions: Pinned<CompileOptions>,
  aot: Pinned<AotOptions>,
  entryPoints: Lasting<Bytes[]>,
  bundler: Pinned<BundlerInputs>,
): CompiledExecutable {
  "use tool";
  const destination = executableDestination(config, compileOptions);
  try {
    const { log, env } = bundler.transpiler;
    // Without an output directory a metafile is handed to the caller and not written.
    const outdir = config.outdir.list.bytes();
    const inOutputDirectory = (path: Bytes): Pinned<Buf> => {
      if (path.length === 0 || outdir.length === 0) return new Buf();
      return concat(outdir, letters("/"), path);
    };
    const metafiles = inOutputDirectory(config.metafileJsonPath.list.bytes());
    const metafiles2 = inOutputDirectory(config.metafileMarkdownPath.list.bytes());
    const request = pinned(
      new CompileRequest(
        RequestOrigin.BuildApi,
        { kind: CompileProductKind.Executable, outfile: destination.outfile },
        /* options */ aot,
        entryPoints,
        bundler,
        new ExecutableSettings(
          compileOptions.compileTarget,
          compileOptions.executablePath.list.length === 0 ? null : compileOptions.executablePath.list.bytes(),
          destination.rootDir.fd,
          env,
          destination.windows,
          compileOptions.execArgv.list.bytes(),
          destination.flags,
          /* runtimeOptions */ compileOptions.jitPolicy,
          compileOptions.assets.all(),
          [metafiles.bytes(), metafiles2.bytes()],
          config.sourceMap !== SourceMapOption.None,
        ),
        log,
      ),
    );
    const compiled = isRemoved(Feature.AotCompiler)
      ? new ThrownCompileFailure({ kind: CompileFailureKind.NoCompiler })
      : caught((): Pinned<CompileOutcome> => compileToExecutable(request), ThrownCompileFailure);
    if (!(compiled instanceof ThrownCompileFailure)) {
      const outcome = compiled;
      return new CompiledExecutable(outcome, destination.fullPath);
    }
    const failure = compiled.error;
    const message = pinned(new Buf());
    const target = compileOptions.compileTarget;
    compileFailureWriteMessage(failure, RequestOrigin.BuildApi, target, message);
    throw new ThrownCompileError({ kind: CompileErrorKind.Message, value: message });
  } finally {
    destination.dropSelf();
  }
}

function failCompilation(log: Log, message: Bytes): BundlerErrorError {
  "use inline";
  if (message.length !== 0) log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, asUtf8(message));
  return { kind: ErrorKind.BuildFailed };
}

/** Separate from `compile`, in which the transpiler writes to `log` through its own pointer. */
export function finishCompilation(
  config: Pinned<Config>,
  compiled: CompiledExecutable | ThrownCompileError,
  log: Log,
): Pinned<BuildResult> {
  let result: CompiledExecutable;
  try {
    if (compiled instanceof ThrownCompileError) throw compiled;
    result = compiled;
  } catch (e) {
    if (!(e instanceof ThrownCompileError)) throw e;
    const error = e.error;
    throw new ThrownBundlerErrorError(failCompilation(log, compileErrorSlice(error)));
  }
  const outcome = result.outcome;
  const fullPath = result.fullPath;
  const { outputFiles, metafile, developerOptions } = outcome;
  addCompileLogs(log, outcome.reportMessages, outcome.trimLogLines, developerOptions.bytes());
  const all = outputFiles.all();
  const outputFiles2 = outputFiles.all();
  if (0 >= outputFiles2.length)
    throw new ThrownBundlerErrorError(failCompilation(log, compileErrorReasonMessage(CompileErrorReason.NoEntryPoint)));
  const entry = outputFiles2[0];
  entry.destPath = fullPath;
  entry.isExecutable = true;
  let metafileMarkdown: Bytes | null;
  if (metafile !== null) {
    const json = metafile.bytes();
    const files = new MetafileFiles(
      config.outdir.list.bytes(),
      config.metafileJsonPath.list.bytes(),
      config.metafileMarkdownPath.list.bytes(),
    );
    metafileMarkdown = writeMetafileFiles(json, files);
  } else {
    metafileMarkdown = null;
  }
  return new BuildResult(vecOf([entry]), metafile !== null ? metafile.bytes() : null, metafileMarkdown);
}
