"use on demand";
import { Buf, bytesOf64 } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { USIZE_MAX, caught } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { filled, pinned, vecOf } from "../../rust/vec.ts";
import { u64 } from "dough";
import { bunAotLogPartOutsideStages } from "../aot/interface/linked.ts";
import { appendWith_U8UnitFn } from "../bun-core/index.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import type { StringBuilder } from "../bun-core/string/string-builder.ts";
import { type Fd, type StringPointer, appendInParallel } from "../bun-core/util.ts";
import type { OutputFile } from "../bundler/output-file.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { computeOfParts } from "../exe-format/build-id.ts";
import type { ImageBytes } from "../exe-format/image.ts";
import type { MachoFile } from "../exe-format/macho.ts";
import { flush } from "../model/core/output.ts";
import { toExecutable } from "../model/standalone-graph.ts";
import type { Format, WindowsOptions } from "../options-types/bundle-enums.ts";
import type { CompileTarget } from "../options-types/compile-target.ts";
import type { WrittenProgram } from "../runtime/cli/run-compiled.ts";
import { type CompiledProgramInput, type EntryPointPathPointers, ImagePlace, appendRecord } from "./compiled-program.ts";
import { ErrorKind, ThrownStandaloneGraphErrorError } from "./error.ts";
import { type ImageRange, ImageSymbols, type PayloadParts } from "./executable-file.ts";
import { type CompileResult, CompileResultKind, type Flags, type RuntimeOptions, toBytes } from "./standalone-module-graph.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { getFileSize } from "../sys/index.ts";
import { apply } from "../trim/apply.ts";
import { ThrownTrimError, trimErrorWriteMessage } from "../trim/error.ts";
import type { TrimPlan, TrimSummary } from "../trim/model.ts";

export class GraphRequest implements Value {
  constructor(
    public target: Pinned<CompileTarget>,
    readonly outputFiles: Lasting<Pinned<OutputFile>[]>,
    readonly modulePrefix: Bytes,
    readonly outputFormat: Format,
    readonly execArgv: Bytes,
    readonly flags: Flags,
    readonly runtimeOptions: RuntimeOptions,
    public compiledProgram: Pinned<CompiledProgramInput> | null,
  ) {}

  moved(): GraphRequest {
    return new GraphRequest(
      this.target,
      this.outputFiles,
      this.modulePrefix,
      this.outputFormat,
      this.execArgv,
      this.flags,
      this.runtimeOptions,
      this.compiledProgram,
    );
  }
}

export class ExecutableRequest implements Value {
  constructor(
    readonly graph: Inline<Pinned<GraphRequest>>,
    readonly rootDir: Fd,
    public outfile: Bytes,
    readonly env: Pinned<Loader>,
    readonly windows: Pinned<WindowsOptions>,
    readonly executablePath: Bytes | null,
    public trim: Pinned<TrimPlan> | null,
  ) {}
}

export class ExecutableDetails implements Value {
  constructor(
    public trimSummary: Pinned<TrimSummary> | null,
    /** Bytes of the file, before Windows metadata is edited. */
    public size: u64,
    /** `buildId`, for an executable that holds a compiled program. */
    public buildId: Bytes | null,
  ) {}

  moved(): ExecutableDetails {
    return new ExecutableDetails(this.trimSummary, this.size, this.buildId === null ? null : kept(this.buildId));
  }

  become(this: Pinned<ExecutableDetails>, other: ExecutableDetails): void {
    this.trimSummary = other.trimSummary;
    this.size = other.size;
    this.buildId = other.buildId === null ? null : kept(other.buildId);
  }

  static default(): Pinned<ExecutableDetails> {
    return new ExecutableDetails(null, 0n, null);
  }
}

export class ExecutableOutcome implements Value {
  constructor(
    readonly result: CompileResult,
    /** `Some` if and only if `result` is `Success`. */
    readonly details: Pinned<ExecutableDetails> | null,
  ) {}
}

/** What `toExecutable` takes and gives beyond a bundled program. The default adds nothing. */
export class ExecutableAdditions implements Value {
  constructor(
    public compiledProgram: Pinned<CompiledProgramInput> | null,
    readonly trim: Pinned<TrimPlan> | null,
    /** Filled once the copy of the executable is written. Meaningful if the result is `Success`. */
    readonly details: Inline<Pinned<ExecutableDetails>>,
  ) {}

  forInjection(this: Pinned<ExecutableAdditions>, image: ImageRange | null): Pinned<InjectionAdditions> {
    const compiledProgram = this.compiledProgram;
    const symbols =
      compiledProgram !== null && compiledProgram.symbols.length !== 0 && image !== null
        ? new ImageSymbols(compiledProgram.symbols, u64(image.offset))
        : null;
    return new InjectionAdditions(
      /* hasCode */ this.compiledProgram !== null,
      symbols,
      /* hasSymbols */ false,
      /* buildId */ null,
      this.trim,
      /* trimSummary */ null,
    );
  }
}

export class GraphBytes implements Value {
  constructor(
    readonly bytes: Pinned<Buf>,
    readonly image: ImageRange | null,
  ) {}

  static default(): GraphBytes {
    return new GraphBytes(new Buf(), null);
  }
}

export class InjectionAdditions implements Value {
  constructor(
    public hasCode: boolean,
    readonly symbols: ImageSymbols | null,
    public hasSymbols: boolean,
    public buildId: Bytes | null,
    readonly trim: Pinned<TrimPlan> | null,
    public trimSummary: Pinned<TrimSummary> | null,
  ) {}

  /** `payload` is what the executable gets, with the image as the compiler made it. */
  nameExecutable(this: Pinned<InjectionAdditions>, payload: Pinned<PayloadParts>): void {
    "use inline";
    this.buildId = this.hasCode ? computeOfParts(payload.slices().all()) : null;
  }

  /** A line of the stage log, which a build without compiled code does not have. */
  logPart(this: Pinned<InjectionAdditions>, name: string): void {
    "use inline";
    if (this.hasCode) bunAotLogPartOutsideStages(name);
  }

  writeBuildId(this: Pinned<InjectionAdditions>, template: Bytes): void {
    "use inline";
    const id = this.buildId;
    this.buildId = id !== null ? kept(id) : null;
  }

  /** False: the error has been printed. */
  editTemplate(this: Pinned<InjectionAdditions>, template: ImageBytes): boolean {
    this.writeBuildId(template.derefMut());
    const plan = this.trim;
    if (plan === null) return true;
    const summary = caught(() => apply(template, plan), ThrownTrimError);
    if (!(summary instanceof ThrownTrimError)) {
      this.trimSummary = summary;
      return true;
    }
    const error = summary.error;
    const message = pinned(new Buf());
    trimErrorWriteMessage(error, message);
    const p = message.bytes();
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} ${asUtf8(p)}\n`);
    return false;
  }

  addMachoSymbols(this: Pinned<InjectionAdditions>, file: Pinned<MachoFile>): void {
    "use inline";
    const symbols = this.symbols;
    this.hasSymbols = symbols !== null && file.addSymbols(symbols.table, symbols.imageOffset) !== null;
  }

  trims(this: Pinned<InjectionAdditions>): boolean {
    return this.trim !== null;
  }

  needsExecutableFormat(this: Pinned<InjectionAdditions>): boolean {
    return this.hasCode || this.trim !== null;
  }

  intoDetails(this: Pinned<InjectionAdditions>, file: Fd): Pinned<ExecutableDetails> {
    if (this.symbols !== null && !this.hasSymbols) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} could not add symbols of compiled functions to this executable\n`,
      );
      flush();
    }
    const trimSummary = this.trimSummary;
    let size: u64;
    try {
      size = getFileSize(file);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      size = 0n;
    }
    return new ExecutableDetails(trimSummary, size, this.buildId === null ? null : kept(this.buildId));
  }
}

export function appendCompiledProgramRecord(
  builder: Pinned<StringBuilder>,
  program: Pinned<CompiledProgramInput>,
  image: StringPointer,
  paths: Lasting<EntryPointPathPointers[]>,
  moduleFiles: Lasting<Pinned<OutputFile>[]>,
): void {
  const fileIndices = pinned(vecOf<u32 | null>(filled<u32 | null>(program.entryPoints.length, null)));
  for (let index = 0; index < moduleFiles.length; index++) {
    const file = moduleFiles[index];
    const entryPointIndex = file.entryPointIndex;
    if (entryPointIndex === null) continue;
    if (entryPointIndex >= fileIndices.length) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.CorruptedCompiledProgram });
    const old = fileIndices.room[entryPointIndex];
    fileIndices.room[entryPointIndex] = index >>> 0;
    if (old !== null) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.CorruptedCompiledProgram });
  }
  appendRecord(builder, program, image, paths, fileIndices.all());
}

function graphBytesWithImage(request: Pinned<GraphRequest>, place: ImagePlace): GraphBytes {
  "use inline";
  return toBytes(
    request.target,
    request.modulePrefix,
    request.outputFiles,
    request.outputFormat,
    request.execArgv,
    request.flags,
    request.runtimeOptions,
    request.compiledProgram,
    place,
  );
}

/** The length of the graph and the graph, in slices that follow one another. The image is not copied: its slice is where the engine left it. */
function withGraphSlices(request: Pinned<GraphRequest>, take: (a: Lasting<Bytes[]>) => Pinned<Buf>): Buf {
  const graph = graphBytesWithImage(request, ImagePlace.OutsideGraph);
  if (graph.bytes.length === 0) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.CorruptedCompiledProgram });
  const length = bytesOf64(u64(graph.bytes.length));
  const program = request.compiledProgram;
  const range = graph.image;
  let buf: Pinned<Buf>;
  if (range !== null && program !== null) {
    const at = range.offset;
    const front = graph.bytes.room.subarray(0, at);
    const others = graph.bytes.room.subarray(at, graph.bytes.length);
    const rest = others.subarray(range.length);
    buf = take([length, front, program.image, rest]);
  } else {
    buf = take([length, graph.bytes.bytes()]);
  }
  return buf.moved();
}

/** The length of the graph and the graph, in slices that follow one another. The image is not copied: its slice is where the engine left it. */
export function withGraphSlices_WrittenProgramFn(
  request: Pinned<GraphRequest>,
  take: (a: Lasting<Bytes[]>) => WrittenProgram,
): WrittenProgram {
  const graph = graphBytesWithImage(request, ImagePlace.OutsideGraph);
  if (graph.bytes.length === 0) throw new ThrownStandaloneGraphErrorError({ kind: ErrorKind.CorruptedCompiledProgram });
  const length = bytesOf64(u64(graph.bytes.length));
  const program = request.compiledProgram;
  const range = graph.image;
  if (range !== null && program !== null) {
    const at = range.offset;
    const front = graph.bytes.room.subarray(0, at);
    const others = graph.bytes.room.subarray(at, graph.bytes.length);
    const rest = others.subarray(range.length);
    return take([length, front, program.image, rest]);
  }
  return take([length, graph.bytes.bytes()]);
}

export function toGraphBytes(request: Pinned<GraphRequest>): Buf {
  return withGraphSlices(request, slices => {
    let sum: usize = 0;
    for (const slice of slices) sum += slice.length;
    const bytes = pinned(new Buf(sum));
    for (const slice of slices) {
      appendWith_U8UnitFn(bytes, USIZE_MAX, spare => {
        appendInParallel(spare, slice);
      });
    }
    return bytes;
  });
}

export function writeExecutable(request: Pinned<ExecutableRequest>): ExecutableOutcome {
  const graph = request.graph;
  const additions = pinned(new ExecutableAdditions(graph.compiledProgram, request.trim, ExecutableDetails.default().moved()));
  const result = toExecutable(
    graph.target,
    graph.outputFiles,
    request.rootDir,
    graph.modulePrefix,
    request.outfile,
    request.env,
    graph.outputFormat,
    request.windows,
    graph.execArgv,
    request.executablePath,
    graph.flags,
    graph.runtimeOptions,
    additions,
  );
  const details = result.kind === CompileResultKind.Success ? additions.details : null;
  return new ExecutableOutcome(result, details);
}
