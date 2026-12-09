"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { caught, unreachable } from "../../../../rust/core.ts";
import { formatted } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { usizeOf } from "../../../../rust/integers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, letters, subarray, u64, wrapU64 } from "dough";
import {
  ThrownOptionError,
  codeGenerationFromStrings,
  explainSet,
  optionErrorWriteMessage,
  prependCodeGenerationFlag,
} from "../../../ahead.ts";
import { formatLineCount, formatRate, formatUntypedFiles } from "../../../aot/report/build-rows.ts";
import { writeLines } from "../../../aot/report/message.ts";
import { type Data, Kind0, type Log } from "../../../ast/index.ts";
import { CodeGenerationFromStrings } from "../../../bun-core/code-generation.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { escapeControlChars, escapeControlCharsFmt_BStr, escapeControlCharsMultilineFmt } from "../../../bun-core/fmt.ts";
import { Destination as OutputDestination, errGeneric, printTintedTo, printTo } from "../../../bun-core/output.ts";
import { ThrownU32 } from "../../../common/records.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bStringDisplayFmt } from "../../../model/bstr/bstring.ts";
import { exit } from "../../../model/core.ts";
import { errorWriter, flush, writer } from "../../../model/core/output.ts";
import { nanoTimestamp } from "../../../model/core/util/time.ts";
import {
  AotOptions,
  DependencyTypeErrors,
  EXPLAIN_SET_RUNTIME_USE,
  type ExplainSet,
  ReplacedByTests,
} from "../../../options-types/aot-options.ts";
import type { ContextData } from "../../../options-types/context.ts";
import { TARGET_Bun } from "../../../options-types/schema.ts";
import { TrimRequest } from "../../../options-types/trim.ts";
import { isAbsolute } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import type { HeapBackend } from "../../../paths/path-backend.ts";
import { resolveDefines } from "../arguments.ts";
import { Destination as CliCheckCommandDestination, type Options, styleFor, usageError, workingDirectory } from "../check-command.ts";
import { type CompileOutcome, CompileProductKind, RequestOrigin } from "../compile-command.ts";
import { compileFromContext } from "../compile-command/command.ts";
import { type CompileFailure, CompileFailureKind, ThrownCompileFailure } from "../compile-command/failure.ts";
import { printLog, printReportMessages, timeSinceStart } from "../compile-command/printing.ts";
import type { OptionError } from "../compile-options.ts";
import { commandGet } from "../index.ts";
import { printFailureAndExit } from "../run-compiled.ts";
import { ThrownRuntimeErrorError, errorName } from "../../error.ts";
import { Layout, plural } from "../../../sema/driver/format.ts";
import type { CommandLine } from "../../../sema/driver/index.ts";
import { sharedSortUnstable4 } from "../../../sema/util.ts";
import type { Feature } from "../../../trim/removable-features/index.ts";

export function rejectFlagsRequiringAot(options: Pinned<Options>): void {
  const flags: [[boolean, string], [boolean, string], [boolean, string], [boolean, string]] = [
    [options.explain.length !== 0, "--explain"],
    [options.codeGenerationFlag !== null, "--disallow-code-generation-from-strings"],
    [options.defines.length !== 0, "--define"],
    [options.trim, "--trim"],
  ];
  let found: [boolean, string] | null = null;
  for (const item of [flags[0], flags[1], flags[2], flags[3]] as const) {
    const isGiven = item[0];
    if (isGiven) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const flag = found[1];
    usageError(`${flag} requires --aot`);
  }
}

export function checkArguments(commandLine: Pinned<CommandLine>): void {
  if (commandLine.build) usageError("--aot does not support --build");
  let left = commandLine.compilerOptions.all();
  let found: Bytes | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const name = left2[0].getName();
    if (!isText(name, "pretty")) {
      found = name;
      break;
    }
  }
  if (found !== null) {
    usageError(`--aot does not take compiler options (--${asUtf8(found)}). It checks with the tsconfig.json that bun compile would use`);
  }
  if (commandLine.paths.length === 0) usageError("--aot needs an entry point: bun check --aot src/index.ts");
}

export function exec(options: Pinned<Options>): never {
  const ctx = commandGet();
  const cwd = pinned(workingDirectory());
  setCompileContext(ctx, options, cwd.bytes());
  const result = caught(() => compileFromContext(ctx, { kind: CompileProductKind.ReportsOnly }), ThrownRuntimeErrorError);
  if (result instanceof ThrownRuntimeErrorError) {
    const error = result.error;
    printLog(ctx.logRef());
    errGeneric("{}", [errorName(error)]);
    exit(1);
  }
  if (!(result instanceof ThrownCompileFailure)) reportCompileCheck(ctx, options, cwd.bytes(), result);
  if (result instanceof ThrownCompileFailure && result.error.kind === CompileFailureKind.Build) {
    const filesChecked = result.error.filesChecked;
    reportCompileCheck(ctx, options, cwd.bytes(), new ThrownU32(filesChecked));
  }
  if (!(result instanceof ThrownCompileFailure)) unreachable();
  const failure: CompileFailure = result.error;
  printFailureAndExit(ctx, failure);
}

function optionUsageError(error: OptionError): never {
  "use inline";
  const message = pinned(new Buf());
  optionErrorWriteMessage(error, RequestOrigin.CompileCommand, message);
  usageError(asUtf8(message.bytes()));
}

function setCompileContext(ctx: ContextData, options: Pinned<Options>, cwd: Bytes): void {
  const explain2 = caught(() => explainSet(options.explain.all()), ThrownOptionError);
  if (explain2 instanceof ThrownOptionError) {
    const error: OptionError = explain2.error;
    optionUsageError(error);
  }
  const explain: ExplainSet = explain2;
  const level: Bytes | null = options.codeGenerationFlag;
  let execArgv: Bytes | null;
  if (level !== null) {
    const execArgv2 = caught((): Pinned<Buf> => prependCodeGenerationFlag(level, NOTHING), ThrownOptionError);
    if (!(execArgv2 instanceof ThrownOptionError)) {
      execArgv = execArgv2.bytes();
    } else {
      const error = execArgv2.error;
      optionUsageError(error);
    }
  } else {
    execArgv = null;
  }
  const define = caught(() => resolveDefines(options.defines.all()), ThrownRuntimeErrorError);
  if (define instanceof ThrownRuntimeErrorError) {
    const error = define.error;
    usageError(errorName(error));
  }
  const commandLine = options.commandLine;
  const all = commandLine.paths.all();
  ctx.args.absoluteWorkingDir = kept(cwd);
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(all.length);
  for (const item of all) vec.push(kept(item.bytes()));
  ctx.args.entryPoints.become(vec);
  const project = commandLine.project;
  ctx.args.tsconfigOverride = project !== null ? kept(project.bytes()) : null;
  ctx.args.target = TARGET_Bun;
  ctx.args.define = define;
  const bundlerOptions = ctx.bundlerOptions;
  bundlerOptions.compile = true;
  bundlerOptions.inlineEntrypointImportMetaMain = true;
  bundlerOptions.outfile = letters("program");
  if (options.trim) bundlerOptions.compileAutoloadBunfig = false;
  const x = options.threads <= 0xffffffff ? options.threads : 0xffffffff;
  const aot = pinned(
    new AotOptions(
      /* embedsFunctionSource */ true,
      explain,
      TrimRequest.default().moved(),
      /* takesFirstTexts */ false,
      /* emitsSymbols */ false,
      /* omitsBuiltinModules */ false,
      /* obfuscates */ false,
      /* keepsNames */ false,
      CodeGenerationFromStrings.Allowed,
      /* admitsInspector */ false,
      /* featuresOfEmbeddedOptions */ new Vec<Feature>(),
      /* warnsOfRejections */ false,
      /* loadsCodeFromDisk */ false,
      /* isolatesCodeFromDisk */ false,
      /* onlyTestsLoadCodeFromDisk */ false,
      /* orderFiles */ new Buf(),
      /* recordsOrder */ false,
      /* otherProducts */ new Vec<Pinned<Buf>>(),
      /* writesNoExecutable */ false,
      /* discardsFirstVisits */ false,
      /* checkOrder */ 1,
      /* typeErrorsWarn */ false,
      /* runsInPlace */ false,
      /* missingTsconfigOverride */ null,
      /* checksOnly */ false,
      /* looksForTypeErrors */ true,
      options.all ? DependencyTypeErrors.Listed : DependencyTypeErrors.Counted,
      /* runsTests */ false,
      /* hasGlobalsOfVitest */ false,
      /* countsExecutions */ false,
      /* beforeRead */ null,
      /* entryPointsRunAgain */ false,
      /* typescriptDropsAbsentExports */ false,
      /* runsInSeveralRealms */ false,
      ReplacedByTests.default().moved(),
      /* preload */ null,
      /* threadCount */ x !== 0 ? x : null,
      /* platform */ null,
      /* userDefinedNames */ new Vec<Bytes>(),
      /* optionWords */ new Vec<Bytes>(),
      /* hardeningNames */ new Vec<Bytes>(),
      /* hardeningWords */ new Vec<Bytes>(),
    ),
  );
  aot.codeGenerationFromStrings = codeGenerationFromStrings(execArgv ?? NOTHING);
  aot.trim.removesUnused = options.trim || (explain & EXPLAIN_SET_RUNTIME_USE) !== 0;
  bundlerOptions.compileExecArgv = execArgv;
  bundlerOptions.aot = aot;
}

function reportCompileCheck(ctx: ContextData, options: Pinned<Options>, cwd: Bytes, outcome: Pinned<CompileOutcome> | ThrownU32): never {
  const filesChecked = !(outcome instanceof ThrownU32) ? outcome.moduleCount : outcome.error;
  const outcome2 = outcome instanceof ThrownU32 ? null : outcome;
  const log = ctx.logRef();
  const out = pinned(new Buf());
  if (styleFor(cwd, options.pretty, CliCheckCommandDestination.stdout(), false).layout === Layout.Plain) {
    for (const message of log.msgs.all()) {
      writePlainMessage(out, message.kind, message.data, cwd, NOTHING);
      for (const note of message.notes) writePlainMessage(out, Kind0.Note, note, cwd, letters("  "));
    }
  } else {
    const stdout = writer();
    log.print(stdout);
  }
  if (outcome2 !== null) writeLines(outcome2.reportMessages, true, out);
  let result: true | ThrownErrorError;
  try {
    writer().writeAll(out.bytes());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
  if (log.errors > 0) {
    const p = errorsLine(log, filesChecked).bytes();
    printTo(OutputDestination.Stderr, `${asUtf8(p)}\n`);
  } else if (outcome2 !== null) {
    const cleanFiles = wrapU64(u64(outcome2.moduleCount) - outcome2.unverifiedDependencyFileCount);
    const files = pinned(plural(usizeOf(cleanFiles), letters("file"), letters("files")));
    const wholeCheck = timeSinceStart(nanoTimestamp());
    const counts = formatLineCount(outcome2.lineCount);
    const counts2 = formatRate(outcome2.lineCount, wholeCheck);
    const counts3 = formatUntypedFiles(outcome2.untypedFileCount);
    const counts4 = pinned(new Vec<string>());
    for (const item of [counts, counts2, counts3] as const) {
      if (item === null) continue;
      counts4.push(item);
    }
    const p = counts4.all().join(", ");
    printTintedTo(
      OutputDestination.Stderr,
      c => `${c.green}\xe2\x9c\x93${c.r} No type errors in ${formatted(f => bStringDisplayFmt(files, f))}, ${p}\n`,
    );
  } else {
    errGeneric("the build failed");
  }
  const hasFailed = outcome2 === null;
  if (outcome2 !== null) {
    const lines = pinned(new Buf());
    writeLines(outcome2.reportMessages, false, lines);
    printReportMessages(outcome2.reportMessages);
    lines.add(outcome2.summary.bytes());
    let result: true | ThrownErrorError;
    try {
      errorWriter().writeAll(lines.bytes());
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
  }
  flush();
  exit(bitOf(hasFailed));
}

/** The last line of plain `bun check`: sema/driver/format.rs. */
function errorsLine(log: Log, filesChecked: u32): Buf {
  const all = log.msgs.all();
  const files = pinned(new Vec<Bytes>());
  for (const item of all) {
    if (item.kind !== Kind0.Err) continue;
    const location = item.data.location;
    if (location === null) continue;
    files.push(location.file);
  }
  sharedSortUnstable4(files.all());
  files.dedup((x, y) => isSame(x, y));
  const line = pinned(Buf.ofText("Found "));
  line.add(plural(log.errors, letters("error"), letters("errors")).bytes());
  if (files.length !== 0) {
    line.addShort(0x206e6920n, 4);
    line.add(plural(files.length, letters("file"), letters("files")).bytes());
  }
  if (filesChecked > 0) {
    line.addText(", checked ");
    line.add(plural(filesChecked, letters("file"), letters("files")).bytes());
  }
  return line.moved();
}

function writePlainMessage(out: Pinned<Buf>, kind: Kind0, data: Data, cwd: Bytes, indent: Bytes): void {
  let label: Bytes;
  switch (kind) {
    case Kind0.Err:
      label = letters("error ");
      break;
    case Kind0.Warn:
      label = letters("warning ");
      break;
    case Kind0.Note:
      label = NOTHING;
      break;
    default:
      return;
  }
  out.add(indent);
  const location = data.location;
  if (location !== null && location.line > 0) {
    const file = location.file;
    const relative: Pinned<GenericPath<Pinned<HeapBackend>>> | null = isAbsolute(file) ? GenericPath.relative(cwd, file) : null;
    const file2 = escapeControlChars(relative !== null ? relative.asSlice() : file);
    out.addText(formatted(f => escapeControlCharsFmt_BStr(file2, f)));
    out.push(40);
    out.addText(String(location.line));
    out.push(44);
    out.addText(String(location.column));
    out.addShort(0x203a29n, 3);
  }
  out.add(label);
  out.addText(formatted(f => escapeControlCharsMultilineFmt(cowDeref_U8s(data.text), f)));
  out.push(10);
}
