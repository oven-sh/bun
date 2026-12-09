"use on demand";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { saturatingAddU64 } from "../../../../rust/integers.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { int, letters, u64 } from "dough";
import { engineResultImage } from "../../../aot/interface/engine.ts";
import { bunAotReportEntriesToMessages, bunAotWriteDeveloperOptions } from "../../../aot/interface/linked.ts";
import { ReportInput, ThrownSourceChanged, reportEntryLine } from "../../../aot/interface/report.ts";
import { statisticsGet } from "../../../aot/interface/statistics.ts";
import { Destination, printTintedTo } from "../../../bun-core/output.ts";
import { type Fd, zBoxAsZstr, zBoxFromBytes } from "../../../bun-core/util.ts";
import type { AotBuild } from "../../../bundler/aot/index.ts";
import { MetafileOutput, writeMetafile } from "../../../bundler/aot/metafile.ts";
import { ThrownBundlerErrorError, errorName } from "../../../bundler/error.ts";
import { generateMarkdown } from "../../../bundler/linker-context/metafile-builder.ts";
import type { OutputFile } from "../../../bundler/output-file.ts";
import { STAGE_ALL, Stage, StatisticId, stageTime } from "../../../codegen/aot-schema-interface.ts";
import { writeUuid } from "../../../crash-handler/build-id.ts";
import { bunAotCollectReportEntries, bunAotWriteObfuscationMap } from "../../../model/aot-interface/linked.ts";
import type { DynAny_3 } from "../../../model/core/any.ts";
import { flush } from "../../../model/core/output.ts";
import type { Duration } from "../../../model/core/time.ts";
import { type AotOptions, EXPLAIN_SET_RUNTIME_USE } from "../../../options-types/aot-options.ts";
import { basename } from "../../../paths/index.ts";
import { CompileOutcome } from "../compile-command.ts";
import { CompileFailureKind, ThrownCompileFailure } from "./failure.ts";
import { type Trimming, trimmingHasEdges } from "./trimming.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { File } from "../../../sys/file.ts";
import { CREAT, TRUNC, WRONLY } from "../../../sys/index.ts";
import type { UsedFeatures } from "../../../trim/model.ts";

/** The checker runs while the program is lowered, so the two share one time. */
const CHECK_STAGES: [Stage, Stage] = [Stage.BindModules, Stage.Lower];

const MODULE_STATISTICS: [StatisticId, StatisticId, StatisticId] = [
  StatisticId.SourceFilesChecked,
  StatisticId.SourceFilesInferred,
  StatisticId.SourceFilesData,
];

const UNREAD_EDGES_LINE: Bytes = bytesOf("trim: couldn't read the feature dependency table, so dependencies between features are ignored");

function reportInput(build: Pinned<AotBuild>, options: Pinned<AotOptions>, used: Pinned<UsedFeatures>, trimming: Trimming): ReportInput {
  return new ReportInput();
}

export function collectReports(
  build: Pinned<AotBuild>,
  options: Pinned<AotOptions>,
  used: Pinned<UsedFeatures>,
  trimming: Trimming,
  compilerCalledAt: Wide,
): Pinned<CompileOutcome> {
  const input = reportInput(build, options, used, trimming);
  const summary = pinned(new Buf());
  const developerOptions = pinned(new Buf());
  bunAotWriteDeveloperOptions(options, developerOptions);
  const entries = pinned(bunAotCollectReportEntries(input, options.explain));
  if (!trimmingHasEdges(trimming) && (options.explain & EXPLAIN_SET_RUNTIME_USE) !== 0)
    entries.push(reportEntryLine(EXPLAIN_SET_RUNTIME_USE, Buf.of(UNREAD_EDGES_LINE)));
  const reportMessages = pinned(bunAotReportEntriesToMessages(build.texts, entries.all()));
  return new CompileOutcome(
    new Vec<Pinned<OutputFile>>(),
    /* graphBytes */ null,
    /* unnamedFile */ null,
    /* metafile */ null,
    summary.moved(),
    developerOptions.moved(),
    reportMessages.moved(),
    /* trimLogLines */ new Vec<Pinned<Buf>>(),
    /* executable */ null,
    /* moduleCount */ countModules(build.statistics),
    /* lineCount */ statisticsGet(build.statistics, StatisticId.SourceLines),
    /* untypedFileCount */ statisticsGet(build.statistics, StatisticId.SourceFilesDemoted),
    /* unverifiedDependencyFileCount */ statisticsGet(build.statistics, StatisticId.DependencyFilesNotVerified),
    vecOf(build.namesAddedToBuiltins.all().map(x => [x[0], pinned(x[1].clone())])),
    compilerCalledAt,
    statisticsGet(build.statistics, stageTime(Stage.Load)),
    computeCheckTime(build.statistics),
  );
}

export function writeObfuscationMap(build: Pinned<AotBuild>, rootDir: Fd, outfile: Bytes, buildId: Bytes | null): void {
  const debugId = buildId !== null ? writeUuid(buildId) : null;
  let bytes: Pinned<Buf>;
  try {
    bytes = bunAotWriteObfuscationMap(build.engine, build.texts, basename(outfile), debugId);
  } catch (e) {
    if (!(e instanceof ThrownSourceChanged)) throw e;
    throw new ThrownCompileFailure({ kind: CompileFailureKind.SourceChanged, path: e.error.path });
  }
  const mapPath = pinned(concat(outfile, letters(".map")));
  writeFile(rootDir, mapPath.bytes(), bytes.bytes());
  const stub = pinned(sourceMapStub(basename(mapPath.bytes()), debugId));
  writeFile(rootDir, concat(mapPath.bytes(), letters(".js")).bytes(), stub.bytes());
}

/** Tools that upload source maps expect a JavaScript file beside each map. The executable has no JavaScript text, so this one only names the map. */
function sourceMapStub(mapFileName: Bytes, debugId: Bytes | null): Buf {
  "use inline";
  const stub = pinned(concat(letters("//# sourceMappingURL="), mapFileName, letters("\n")));
  if (debugId !== null) stub.add(concat(letters("//# debugId="), debugId, letters("\n")).bytes());
  return stub.moved();
}

/** `null`: the build asks for no metafile. */
export function collectMetafile(build: Pinned<AotBuild>, outfile: Bytes): Pinned<Buf> | null {
  const fileName = basename(outfile);
  const image2 = engineResultImage(build.engine);
  const output = new MetafileOutput(fileName, image2 !== null ? u64(image2.length) : 0n);
  const modules = build.modules;
  if (modules === null) return null;
  return writeMetafile(modules, output);
}

/** An empty path: the command line asks for no such file. */
export function writeMetafiles(outcome: Pinned<CompileOutcome>, jsonPath: Bytes, markdownPath: Bytes): void {
  const metafile = outcome.metafile;
  if (metafile === null) return;
  const json = metafile.bytes();
  if (jsonPath.length !== 0) writeFileInNewFolders(jsonPath, json);
  if (markdownPath.length === 0) return;
  const markdown = caught(() => generateMarkdown(json), ThrownBundlerErrorError);
  if (!(markdown instanceof ThrownBundlerErrorError)) {
    writeFileInNewFolders(markdownPath, markdown);
    return;
  }
  const error = markdown.error;
  const p = errorName(error);
  printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to generate markdown metafile: ${p}\n`);
  flush();
}

function writeFileInNewFolders(path: Bytes, bytes: Bytes): void {
  const flags = WRONLY | CREAT | TRUNC;
  try {
    const open = pinned(File.makeOpen(path, flags, 436));
    const f = (file: Pinned<File>): void => {
      try {
        file.writeAll(bytes);
        return;
      } finally {
        file.drop();
      }
    };
    f(open);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownCompileFailure({ kind: CompileFailureKind.FileNotWritten, path: pinned(Buf.of(path)), error: e.error });
  }
}

function writeFile(directory: Fd, path: Bytes, bytes: Bytes): void {
  try {
    File.writeFileFd(directory, zBoxAsZstr(zBoxFromBytes(path)), bytes);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownCompileFailure({ kind: CompileFailureKind.FileNotWritten, path: pinned(Buf.of(path)), error: e.error });
  }
}

export function countModules(statistics: DynAny_3): u32 {
  let sum: u64 = 0n;
  for (const item of [MODULE_STATISTICS[0], MODULE_STATISTICS[1], MODULE_STATISTICS[2]] as const) {
    sum = saturatingAddU64(sum, statisticsGet(statistics, item));
  }
  return sum <= 0xffffffffn ? int(sum) : 0xffffffff;
}

function computeCheckTime(statistics: DynAny_3): Duration {
  let sum: u64 = 0n;
  for (const item of STAGE_ALL) {
    if (!(item >= CHECK_STAGES[0] && item <= CHECK_STAGES[1])) continue;
    sum = saturatingAddU64(sum, statisticsGet(statistics, stageTime(item)));
  }
  return sum;
}
