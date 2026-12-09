"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Ref, failureOf, unreachable } from "../../rust/core.ts";
import { divEuclidI64, saturatingAddI64, saturatingMulI64, usizeOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, i64, int, u64, wrapI64, wrapU64 } from "dough";
import { type Failure, FailureKind, ThrownErrorFailure, failureFromTarErrorError, viaErrorProblem } from "./error.ts";
import {
  type FileRange,
  type Input,
  InputKind,
  type InputView,
  ViewKind,
  inputParts,
  inputReadPart,
  inputView,
  viewSize,
} from "./input.ts";
import { type Settings, write } from "./zip/write.ts";
import type { Fd } from "../bun-core/util.ts";
import { dropInputInput } from "../common/members.ts";
import { UNKNOWN_SYSTEM, plainHeader, trailerFor } from "../deflate/gzip.ts";
import type { AsRef } from "../model/core/convert.ts";
import { borrow } from "../model/sys/file.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import type { File as SysFileFile } from "../sys/file.ts";
import { statMtime } from "../sys/posix-stat.ts";
import { ThrownTarErrorError } from "../tar/error.ts";
import { File as TarWriterFile, WriterFn, namesForHost, writerData, writerHeader } from "../tar/writer.ts";
import { Compressor, PART_LEN, Sum } from "../zip/compress.ts";
import type { Level } from "../zlib/one-shot/index.ts";

function cloneOrigin(origin: Origin): Origin {
  switch (origin.kind) {
    case OriginKind.Memory:
      return { kind: OriginKind.Memory, value: origin.value };
    case OriginKind.File:
      return { kind: OriginKind.File, value: pinned(origin.value.clone()) };
  }
}

function getFdOfSink(sink: Sink): i32 {
  switch (sink.kind) {
    case SinkKind.File:
      return sink.fd;
    default:
      unreachable();
  }
}

export function getGzipOfRecipe(recipe: Recipe): u8 | null {
  switch (recipe.kind) {
    case RecipeKind.Tar:
      return recipe.gzip;
    default:
      unreachable();
  }
}

export function getValueOfRecipe(recipe: Recipe): Settings {
  switch (recipe.kind) {
    case RecipeKind.Zip:
      return recipe.value;
    default:
      unreachable();
  }
}

function getWrittenOfSink(sink: Sink): u64 {
  switch (sink.kind) {
    case SinkKind.File:
      return sink.written;
    default:
      unreachable();
  }
}

function withWrittenOfSink(sink: Sink, value: u64): Sink {
  switch (sink.kind) {
    case SinkKind.File:
      return { kind: SinkKind.File, fd: sink.fd, written: value };
    default:
      unreachable();
  }
}

export const enum OriginKind {
  Memory,
  File,
}
export type Origin =
  { readonly kind: OriginKind.Memory; readonly value: AsRef } | { readonly kind: OriginKind.File; readonly value: Pinned<FileRange> };

export class NewFile implements Value {
  constructor(
    /** That of a directory ends with `/`. */
    public name: Bytes,
    public origin: Origin,
    /** Otherwise those of the file that it is read from, if any. */
    readonly permissions: u32 | null,
    /** In milliseconds since 1970, unless it is read from a file. */
    readonly modified: i64,
  ) {}

  clone(this: Pinned<NewFile>): NewFile {
    return new NewFile(kept(this.name), cloneOrigin(this.origin), this.permissions, this.modified);
  }

  open(this: Pinned<NewFile>): Opened {
    "use noinline";
    const origin = this.origin;
    if (origin.kind !== OriginKind.File) {
      const bytes = origin.value;
      return new Opened({ kind: InputKind.Memory, value: bytes }, this.permissions ?? USUAL_PERMISSIONS, this.modified);
    }
    const range = origin.value;
    const rangeOpen = range.open();
    const input = rangeOpen[0];
    const stat = pinned(rangeOpen[1].copy());
    let inputLives = true;
    try {
      // There it only tells whether the file is read-only.
      const ofFile = 0x1ff & stat.stMode;
      const modified = statMtime(stat);
      inputLives = false;
      return new Opened(
        input,
        this.permissions ?? ofFile,
        saturatingAddI64(saturatingMulI64(modified.sec, 1000n), modified.nsec / 0xf4240n),
      );
    } finally {
      if (inputLives) dropInputInput(input);
    }
  }

  withPath(this: Pinned<NewFile>, error: Failure): Failure {
    "use cold";
    const origin = this.origin;
    if (error.kind === FailureKind.Shrank) return { kind: FailureKind.Shrank, value: kept(this.name) };
    if (origin.kind === OriginKind.File) return origin.value.nameIn(error);
    if (origin.kind !== OriginKind.Memory) unreachable();
    return error;
  }
}

class Opened implements Value {
  constructor(
    readonly input: Input,
    readonly permissions: u32,
    readonly modified: i64,
  ) {}

  dropSelf(): void {
    dropInputInput(this.input);
  }
}

export function isDirectory(name: Bytes): boolean {
  "use inline";
  return name.length > 0 && name[name.length - 1] === ch("/");
}

export const USUAL_PERMISSIONS: u32 = 420;

const enum SinkKind {
  Memory,
  File,
}
type Sink = { readonly kind: SinkKind.Memory } | { readonly kind: SinkKind.File; readonly fd: Fd; readonly written: u64 };

function writeAt(fd: Fd, offset: u64, bytes: Bytes): void {
  try {
    borrow(fd).pwriteAll(bytes, wrapI64(offset));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownErrorFailure({ kind: FailureKind.Write, value: e.error });
  }
}

export class Output implements Value {
  constructor(
    public sink: Sink,
    /** What is not in the file yet. */
    readonly buffer: Inline<Pinned<Buf>>,
  ) {}

  moved(): Output {
    return new Output(this.sink, this.buffer.moved());
  }

  len(this: Pinned<Output>): u64 {
    const x = u64(this.buffer.length);
    const sink = this.sink;
    const sinkX = sink.kind === SinkKind.Memory ? 0n : sink.written;
    return wrapU64(x + sinkX);
  }

  flush(this: Pinned<Output>): void {
    if (this.sink.kind === SinkKind.File) {
      writeAt(getFdOfSink(this.sink), getWrittenOfSink(this.sink), this.buffer.bytes());
      this.sink = withWrittenOfSink(this.sink, wrapU64(getWrittenOfSink(this.sink) + u64(this.buffer.length)));
      this.buffer.length = 0;
    }
  }

  append(this: Pinned<Output>, bytes: Bytes): void {
    "use noinline";
    if (this.buffer.length + bytes.length > BUFFER_LEN) this.flush();
    if (this.sink.kind === SinkKind.File && bytes.length > BUFFER_LEN) {
      writeAt(getFdOfSink(this.sink), getWrittenOfSink(this.sink), bytes);
      this.sink = withWrittenOfSink(this.sink, wrapU64(getWrittenOfSink(this.sink) + u64(bytes.length)));
    } else {
      this.buffer.reserve(bytes.length);
      this.buffer.add(bytes);
    }
  }

  view(this: Pinned<Output>): InputView {
    this.flush();
    const sink = this.sink;
    if (sink.kind === SinkKind.Memory) return { kind: ViewKind.Memory, value: this.buffer.bytes() };
    const { fd, written } = sink;
    return { kind: ViewKind.File, file: borrow(fd), start: 0n, size: written };
  }

  overwrite(this: Pinned<Output>, offset: u64, bytes: Bytes): void {
    "use inline";
    this.flush();
    const sink = this.sink;
    if (sink.kind === SinkKind.File) {
      writeAt(sink.fd, offset, bytes);
      return;
    }
    this.buffer.room.set(bytes, usizeOf(offset));
  }
}

const BUFFER_LEN: usize = 0x100 * 0x400;

class Gzip implements Value {
  constructor(
    readonly level: Level,
    readonly compressor: Inline<Pinned<Compressor>>,
    public sum: Sum,
    readonly part: Inline<Pinned<Buf>>,
    readonly compressed: Inline<Pinned<Buf>>,
  ) {}

  static start(level: Level, output: Pinned<Output>): Pinned<Gzip> {
    output.append(plainHeader(0, UNKNOWN_SYSTEM));
    return new Gzip(level, Compressor.default().moved(), Sum.default(), /* part */ new Buf(), /* compressed */ new Buf());
  }

  flush(this: Pinned<Gzip>, isLast: boolean, output: Pinned<Output>): void {
    this.compressed.length = 0;
    viaErrorProblem(() => this.compressor.part(this.part.bytes(), this.level, isLast, this.compressed));
    this.sum = this.sum.and(Sum.of(this.part.bytes()));
    this.part.length = 0;
    output.append(this.compressed.bytes());
  }

  write(this: Pinned<Gzip>, bytes: Bytes, output: Pinned<Output>): void {
    "use inline";
    this.part.reserve(bytes.length);
    this.part.add(bytes);
    if (this.part.length >= PART_LEN) this.flush(false, output);
  }

  finish(this: Pinned<Gzip>, output: Pinned<Output>): void {
    "use inline";
    this.flush(true, output);
    output.append(trailerFor(this.sum.crc32, int(this.sum.size & 0xffffffffn)));
  }
}

function writeTar(files: Lasting<Pinned<NewFile>[]>, gzip: Level | null, output: Pinned<Output>): Pinned<Output> {
  const gzip2 = gzip !== null ? Gzip.start(gzip, output) : null;
  let failure: Failure | null = null as Failure | null;
  const put = (bytes: Bytes): void => {
    const written =
      gzip2 !== null
        ? failureOf(() => gzip2.write(bytes, output), ThrownErrorFailure)
        : failureOf(() => output.append(bytes), ThrownErrorFailure);
    if (written instanceof ThrownErrorFailure) {
      const error = written.error;
      failure = error;
      return;
    }
  };
  let writer = WriterFn.new(put, namesForHost());
  const buffer = pinned(new Buf());
  const add = (file: Pinned<NewFile>): void => {
    const opened = file.open();
    try {
      const parts = inputParts(opened.input);
      for (let part: u64 = 0n; part < parts; part++) {
        const bytes = inputReadPart(opened.input, part, buffer);
        if (part === 0n) {
          const ref = new Ref<WriterFn>(writer);
          const result = writerHeader(
            ref,
            new TarWriterFile(
              /* path */ file.name,
              parts === 1n ? u64(bytes.length) : viewSize(inputView(opened.input)),
              opened.permissions,
              /* mtime */ divEuclidI64(opened.modified, 1000n),
            ),
          );
          writer = ref.value;
          let e: ThrownTarErrorError;
          if (result instanceof ThrownTarErrorError) {
            e = result;
            throw new ThrownErrorFailure(failureFromTarErrorError(e.error));
          }
        }
        const ref = new Ref<WriterFn>(writer);
        const result = writerData(ref, bytes);
        writer = ref.value;
        let e: ThrownTarErrorError;
        if (result instanceof ThrownTarErrorError) {
          e = result;
          throw new ThrownErrorFailure(failureFromTarErrorError(e.error));
        }
        const old = failure;
        failure = null;
        if (old !== null) throw new ThrownErrorFailure(old);
      }
      return;
    } finally {
      opened.dropSelf();
    }
  };
  for (const file of files) {
    try {
      add(file);
    } catch (e) {
      if (!(e instanceof ThrownErrorFailure)) throw e;
      throw new ThrownErrorFailure(file.withPath(e.error));
    }
  }
  const result = writer.finish(true);
  let e: ThrownTarErrorError;
  if (result instanceof ThrownTarErrorError) {
    e = result;
    throw new ThrownErrorFailure(failureFromTarErrorError(e.error));
  }
  let bytes: (a: Bytes) => void;
  bytes = result;
  const bytes2: (a: Bytes) => void = bytes;
  const old = failure;
  failure = null;
  if (old !== null) throw new ThrownErrorFailure(old);
  if (gzip2 !== null) gzip2.finish(output);
  return output;
}

export const enum RecipeKind {
  Tar,
  Zip,
}
export type Recipe =
  { readonly kind: RecipeKind.Tar; readonly gzip: Level | null } | { readonly kind: RecipeKind.Zip; readonly value: Settings };

function pack(files: Lasting<Pinned<NewFile>[]>, recipe: Recipe, sink: Sink): Pinned<Output> {
  const buffer = pinned(new Buf());
  const output = pinned(new Output(sink, buffer.moved()));
  const recipeOutput = recipe.kind === RecipeKind.Tar ? writeTar(files, recipe.gzip, output) : write(files, recipe.value, output);
  recipeOutput.flush();
  return recipeOutput;
}

export function toVec(files: Lasting<Pinned<NewFile>[]>, recipe: Recipe): Buf {
  return pack(files, recipe, { kind: SinkKind.Memory }).buffer.moved();
}

/** To a regular file that is empty, and open for reading too. Returns how long it is now. */
export function toFile(files: Lasting<Pinned<NewFile>[]>, recipe: Recipe, file: Pinned<SysFileFile>): u64 {
  "use inline";
  const fd = file.handle;
  const written: u64 = 0n;
  return pack(files, recipe, { kind: SinkKind.File, fd, written }).len();
}
