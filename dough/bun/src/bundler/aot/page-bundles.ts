"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, kept } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, madeTimes, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { int } from "dough";
import { indexInit } from "../../ast/base.ts";
import { LOC_EMPTY, Log, Source } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { Target } from "../../ast/target.ts";
import type { EmbeddedFiles } from "./assets.ts";
import { type BuildContext, withAstScope } from "./services.ts";
import { BundleV2, Side, generateUniqueKey } from "../bundle-v2.ts";
import type { Chunk } from "../chunk.ts";
import { type BundlerErrorError, ErrorKind, ThrownBundlerErrorError, errorName, viaLinkError } from "../error.ts";
import { multiArrayListItemsSource } from "../graph.ts";
import { OutputKind, writeWithAssets } from "../index.ts";
import { LinkerContext } from "../linker-context.ts";
import { generateChunksInParallel } from "../linker-context/generate-chunks-in-parallel.ts";
import type { LinkerGraph } from "../linker-graph.ts";
import { dropLinkerContext } from "../members.ts";
import { CompileMode, type TypeChecked } from "../options.ts";
import type { OutputFile } from "../output-file.ts";
import { TsconfigOptions } from "../parse-task.ts";
import { Transpiler } from "../transpiler.ts";
import { dropBundleV2 } from "../../common/members.ts";
import { ThrownFailed } from "../../common/records.ts";
import { anyEventLoopDefault } from "../../event-loop/any-event-loop.ts";
import { ThrownJsPrinterErrorError } from "../../js-printer/error.ts";
import { writeJsonString } from "../../js-printer/index.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { appendTo } from "../../model/ast.ts";
import type { AnyEventLoop } from "../../model/event-loop/any-event-loop.ts";
import { ModuleType } from "../../options-types/bundle-enums.ts";
import { Path, basename } from "../../paths/index.ts";
import { compareSourcePaths } from "../../resolver/compiled-program.ts";
import { sharedSortUnstableBy } from "../../sema/util.ts";

const ENTRY_NAMESPACE: Bytes = bytesOf("bun-aot-page");
const ENTRY_FILE_NAME: Bytes = bytesOf("page-entry.js");
const NO_OUTPUT_FILE: u32 = 0xffffffff;

class PageOutputs implements Value {
  constructor(
    readonly manifests: Pinned<Vec<Pinned<Buf>>>,
    readonly outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
  ) {}
}

/** `SourceProvider.bundlePages` */
export function bundlePages(context: Pinned<BuildContext>, embedded: EmbeddedFiles, pages: Lasting<Bytes[]>, log: Log): Vec<Pinned<Buf>> {
  if (pages.length === 0) return new Vec<Pinned<Buf>>();
  const pageOutputs = createPageOutputs(context, pages, log);
  const manifests = pageOutputs.manifests;
  embedded.embedPageOutputs(collectClientFiles(pageOutputs.outputFiles));
  return manifests.moved();
}

function createPageOutputs(context: Pinned<BuildContext>, pages: Lasting<Bytes[]>, log: Log): PageOutputs {
  return withAstScope<PageOutputs>(() => {
    const pageLog = Log.init();
    const transpiler = createPageTranspiler(context, pageLog);
    const anyLoop: Gc<Ref<AnyEventLoop>> = new Ref<AnyEventLoop>(anyEventLoopDefault());
    const carrier = context.getBundle();
    const bundle = BundleV2.init(transpiler, null, anyLoop, true);
    let bundleLives = true;
    try {
      bundle.plugins = carrier.plugins;
      bundle.pluginContext = carrier.pluginContext;
      bundle.completion = carrier.completion;
      bundle.fileMap = carrier.fileMap;
      const result = caught(() => run(bundle, pages), ThrownBundlerErrorError);
      bundleLives = false;
      dropBundleV2(bundle);
      const hasPageErrors = pageLog.errors > 0;
      appendTo(pageLog, log);
      try {
        if (result instanceof ThrownBundlerErrorError) throw result;
        return result;
      } catch (e) {
        if (!(e instanceof ThrownBundlerErrorError)) throw e;
        const error = e.error;
        if (!hasPageErrors) {
          log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `${errorName(error)} while bundling HTML imports`);
        }
        throw new ThrownFailed(true);
      }
    } finally {
      if (bundleLives) dropBundleV2(bundle);
    }
  });
}

function createPageTranspiler(context: Pinned<BuildContext>, log: Log | null): Transpiler {
  const transpiler = Transpiler.forWorker(context.getBundle().transpiler, log);
  const options = transpiler.options;
  options.typeCheck = null as ((a: Pinned<TypeChecked>, b: Log) => boolean) | null;
  options.metafile = false;
  options.metafileJsonPath = NOTHING;
  options.metafileMarkdownPath = NOTHING;
  options.bytecode = false;
  options.outputDir = NOTHING;
  options.entryPoints = [];
  options.compileMode = CompileMode.Executable;
  options.publicPath = kept(context.modulePrefix);
  options.banner = { kind: CowKind.Borrowed, value: NOTHING } as Cow<Bytes, Pinned<Buf>>;
  options.footer = { kind: CowKind.Borrowed, value: NOTHING } as Cow<Bytes, Pinned<Buf>>;
  transpiler.syncResolverOpts();
  return transpiler;
}

function createEntrySource(pages: Lasting<Bytes[]>): Source {
  const text = pinned(new Buf());
  for (let index = 0; index < pages.length; index++) {
    const page = pages[index];
    text.addText(`import page${index} from `);
    if (writeJsonString(page, text) instanceof ThrownJsPrinterErrorError) unreachable();
    text.addText(' with { type: "html" };\n');
  }
  const end = pages.length;
  const names = pinned(new Vec<string>());
  names.reserve(end);
  for (let i = 0; i < end; i++) {
    names.push(`page${i}`);
  }
  text.addText(`export default [${names.all().join(", ")}];\n`);
  const firstPage = pages.length > 0 ? pages[0] : NOTHING;
  const directoryLength = firstPage.length - basename(firstPage).length;
  const entryPath = pinned(Buf.of(firstPage.subarray(0, directoryLength)));
  entryPath.add(ENTRY_FILE_NAME);
  const source = pinned(Source.initPathString(allocSliceCopy2(entryPath.bytes()), allocSliceCopy2(text.bytes())));
  source.path.become(Path.initWithNamespace(source.path.text, ENTRY_NAMESPACE));
  return source.moved();
}

function run(bundle: BundleV2, pages: Lasting<Bytes[]>): PageOutputs {
  bundle.uniqueKey = generateUniqueKey();
  bundle.enqueueEntryPointsNormal([]);
  const source = pinned(createEntrySource(pages));
  const index = bundle.enqueueParseTask2(source, Loader.Js, Target.Bun, ModuleType.Esm, TsconfigOptions.default());
  bundle.graph.entryPoints.push(indexInit<u32>(index));
  bundle.waitForParse();
  if (bundle.transpiler.log!.errors > 0) throw new ThrownBundlerErrorError({ kind: ErrorKind.BuildFailed });
  bundle.failIfNoEntryPoints();
  bundle.scanForSecondaryPaths();
  bundle.disambiguatePrettyPaths();
  bundle.processServerComponentManifestFiles();
  const linkerGraph = pinned(bundle.createLinkerGraph());
  const reachableFiles = bundle.findReachableFiles();
  linkerGraph.additionalOutputFiles.become(bundle.processFilesToCopy(reachableFiles));
  bundle.addServerComponentBoundariesAsExtraEntryPoints();
  const linker = LinkerContext.load(bundle, linkerGraph, reachableFiles);
  try {
    const chunks = viaLinkError(() => linker.link(bundle.transpiler.log!));
    if (bundle.transpiler.log!.errors > 0) throw new ThrownBundlerErrorError({ kind: ErrorKind.BuildFailed });
    const outputFiles = pinned(generateChunksInParallel(linker, bundle.transpiler.log!, chunks, false));
    const manifests = pinned(writePageManifests(bundle, linker.graph, chunks, outputFiles.all(), pages));
    return new PageOutputs(manifests, outputFiles);
  } finally {
    dropLinkerContext(linker);
  }
}

function writePageManifests(
  bundle: BundleV2,
  linkerGraph: Pinned<LinkerGraph>,
  chunks: Lasting<Pinned<Chunk>[]>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
  pages: Lasting<Bytes[]>,
): Vec<Pinned<Buf>> {
  const serverSourceIndices = bundle.graph.htmlImports;
  if (serverSourceIndices.length !== pages.length)
    throw new ThrownBundlerErrorError(reportPageCount(bundle, serverSourceIndices.length, pages.length));
  const count = pages.length;
  const positionsByPath = pinned(new Vec<[Bytes, usize]>());
  positionsByPath.reserve(count);
  for (let i = 0; i < count; i++) positionsByPath.push([pages[i], i]);
  sharedSortUnstableBy<[Bytes, usize]>(positionsByPath.all(), (a, b) => compareSourcePaths(a[0], b[0]));
  const sources = multiArrayListItemsSource(bundle.graph.inputFiles);
  const manifests = pinned(vecOf(madeTimes(pages.length, (): Pinned<Buf> | null => null)));
  const all = serverSourceIndices.all();
  for (let index = 0; index < all.length; index++) {
    const sourceIndex = all[index];
    const path = sources[sourceIndex].path.text;
    const found = searchBy(positionsByPath.all(), ([page]: [Bytes, usize]): int => {
      return compareSourcePaths(page, path);
    });
    if (!!(found instanceof ThrownUsize)) continue;
    // `generateChunksInParallel` moved the copied files out of the graph and into `outputFiles`.
    const manifest = pinned(new Buf());
    writeWithAssets(index >>> 0, bundle, linkerGraph, chunks, outputFiles, manifest);
    manifests.room[positionsByPath.room[found][1]] = manifest;
  }
  const bufs = manifests.all();
  let bundledCount = 0;
  for (const buf of bufs) {
    if (buf === null) continue;
    bundledCount++;
  }
  if (bundledCount !== pages.length) throw new ThrownBundlerErrorError(reportPageCount(bundle, bundledCount, pages.length));
  const manifestsBufs = manifests.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const manifestsBuf of manifestsBufs) {
    if (manifestsBuf === null) continue;
    vec.push(manifestsBuf);
  }
  return vec.moved();
}

function reportPageCount(bundle: BundleV2, bundledCount: usize, requestedCount: usize): BundlerErrorError {
  "use inline";
  bundle.transpiler.log!.addErrorFmt<Pinned<Source> | null>(
    null,
    LOC_EMPTY,
    `${bundledCount} pages were bundled, ${requestedCount} were asked for`,
  );
  return { kind: ErrorKind.BuildFailed };
}

function isClientOutput(file: Pinned<OutputFile>): boolean {
  "use inline";
  const outputKind = file.outputKind;
  if (outputKind === OutputKind.Chunk || outputKind === OutputKind.EntryPoint || outputKind === OutputKind.Asset)
    return file.side !== Side.Server;
  return false;
}

function collectClientFiles(outputs: Pinned<Vec<Pinned<OutputFile>>>): Vec<Pinned<OutputFile>> {
  const all = outputs.all();
  const clientFiles = pinned(new Vec<boolean>());
  clientFiles.reserve(all.length);
  for (const item of all) clientFiles.push(isClientOutput(item));
  const isKept = pinned(clientFiles.clone());
  const outputFiles = outputs.all();
  const clientFilesAll = clientFiles.all();
  const count = Math.min(outputFiles.length, clientFilesAll.length);
  for (let i = 0; i < count; i++) {
    const file = outputFiles[i];
    const isClient = clientFilesAll[i];
    if (isClient && file.sourceMapIndex !== NO_OUTPUT_FILE) isKept.room[file.sourceMapIndex] = true;
  }
  let nextPosition: u32 = 0;
  const isKeptAll = isKept.all();
  const newPositions = pinned(new Vec<u32 | null>());
  newPositions.reserve(isKeptAll.length);
  for (const item of isKeptAll) {
    let x: u32 | null;
    if (item) {
      const position = nextPosition;
      nextPosition = (nextPosition + 1) >>> 0;
      x = position;
    } else {
      x = null;
    }
    newPositions.push(x);
  }
  const outputsOutputFiles = outputs.all();
  const all2 = isKept.all();
  const count2 = Math.min(outputsOutputFiles.length, all2.length);
  const vec = pinned(new Vec<Pinned<OutputFile>>());
  for (let i = 0; i < count2; i++) {
    const file = outputsOutputFiles[i];
    const kept = all2[i];
    if (!kept) continue;
    if (file.sourceMapIndex !== NO_OUTPUT_FILE) file.sourceMapIndex = newPositions.room[file.sourceMapIndex] ?? NO_OUTPUT_FILE;
    file.bytecodeIndex = NO_OUTPUT_FILE;
    file.moduleInfoIndex = NO_OUTPUT_FILE;
    vec.push(file);
  }
  return vec.moved();
}
