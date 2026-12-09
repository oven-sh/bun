"use on demand";
import { kept } from "../../../../rust/bytes.ts";
import { caught, unreachable } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Relaxed } from "dough";
import { checkBuildConflicts, noteOptionsWithoutEffect } from "../../../ahead.ts";
import { ENABLE_LOGS } from "../../../bun-core/env.ts";
import { fdCwd } from "../../../bun-core/util.ts";
import { nanoTimestamp } from "../../../model/core/util/time.ts";
import { anyEventLoopInit } from "../../../model/event-loop/any-event-loop.ts";
import { compileToExecutable } from "../../../model/runtime/cli/compile-command/build.ts";
import type { Preload } from "../../../options-types/aot-options.ts";
import { Format } from "../../../options-types/bundle-enums.ts";
import { CompileTarget } from "../../../options-types/compile-target.ts";
import type { ContextData } from "../../../options-types/context.ts";
import { TARGET_Browser, TARGET_Bun } from "../../../options-types/schema.ts";
import { buildCommandExec, hasOnlyHtmlEntryPoints } from "../build-command.ts";
import { type CompileOutcome, type CompileProduct, CompileProductKind, RequestOrigin } from "../compile-command.ts";
import {
  type OutputLocation,
  configure,
  loadScriptAsCode,
  outputLocation as configurationOutputLocation,
  requestFromContext,
  useDefaultEntryPoint,
  useInstalledExecutable,
} from "./configuration.ts";
import { ThrownCompileFailure } from "./failure.ts";
import { exitWithFailure, printOutcome } from "./printing.ts";
import { writeMetafiles } from "./reports.ts";

function dropOutputLocation(outputLocation: OutputLocation): void {
  outputLocation.rootDir.drop();
}

export function compileCommandExec(ctx: ContextData): void {
  "use tool";
  run(ctx, RequestOrigin.BuildFlag);
}

export function compileCommandExecCommand(ctx: ContextData): void {
  "use cold";
  useInstalledExecutable(ctx);
  if (ctx.bundlerOptions.aot === null || ctx.args.target === TARGET_Browser) {
    useDefaultEntryPoint(ctx);
    if (ctx.bundlerOptions.aot === null || hasOnlyHtmlEntryPoints(ctx.args.entryPoints.all())) {
      ctx.bundlerOptions.aot = null;
      ctx.bundlerOptions.keepsEntryPoints = true;
      loadScriptAsCode(ctx);
      buildCommandExec(ctx, null);
      return;
    }
  }
  run(ctx, RequestOrigin.CompileCommand);
}

function run(ctx: ContextData, origin: RequestOrigin): void {
  ctx.args.target = TARGET_Bun;
  checkBuildConflicts(ctx, origin);
  noteOptionsWithoutEffect(ctx);
  ctx.bundlerOptions.outputFormat = Format.Esm;
  ctx.bundlerOptions.compileTarget.become(CompileTarget.default());
  useDefaultEntryPoint(ctx);
  const configuration = configure(ctx);
  const location = configurationOutputLocation(ctx.bundlerOptions.compileTarget, configuration.outfile, configuration.wasRenamedFromIndex);
  try {
    const metafilePath = kept(ctx.bundlerOptions.metafile);
    const metafileMarkdownPath = kept(ctx.bundlerOptions.metafileMd);
    const eventLoop = anyEventLoopInit();
    const request = requestFromContext(
      ctx,
      configuration,
      eventLoop,
      { kind: CompileProductKind.Executable, outfile: location.outfile.bytes() },
      location.rootDir.fd,
      origin,
    );
    let result: Pinned<CompileOutcome> | ThrownCompileFailure;
    try {
      const outcome = pinned(compileToExecutable(request));
      writeMetafiles(outcome, metafilePath, metafileMarkdownPath);
      result = outcome;
    } catch (e) {
      if (!(e instanceof ThrownCompileFailure)) throw e;
      result = e;
    }
    const finished = nanoTimestamp();
    const log = request.log!;
    if (!(result instanceof ThrownCompileFailure)) printOutcome(log, result, location.outfile.bytes(), finished);
    const failure = result.error;
    exitWithFailure(log, request.origin, request.executable.target, failure);
  } finally {
    dropOutputLocation(location);
  }
  unreachable();
}

function preloadOf(ctx: ContextData): Preload | null {
  "use inline";
  if (!ENABLE_LOGS) return null;
  const aot = ctx.bundlerOptions.aot;
  if (aot === null) return null;
  return aot.preload;
}

export function compileFromContext(ctx: ContextData, product: CompileProduct): Pinned<CompileOutcome> | ThrownCompileFailure {
  ctx.args.target = TARGET_Bun;
  // `onLoaded` writes the entry point's file, so nothing that reads an entry point may run before it.
  const preload = preloadOf(ctx);
  if (preload !== null && !Relaxed.exchange(preload.isLoaded, 0, true)) preload.onLoaded();
  const configuration = configure(ctx);
  const eventLoop = anyEventLoopInit();
  const request = requestFromContext(ctx, configuration, eventLoop, product, fdCwd(), RequestOrigin.BuildFlag);
  return caught((): Pinned<CompileOutcome> => compileToExecutable(request), ThrownCompileFailure);
}
