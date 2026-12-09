"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { i64OfFloat, saturatingAddU64, usizeOf } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Shrinking } from "../../../rust/zlib.ts";
import { Relaxed, ch, u64, wrapU64 } from "dough";
import {
  type Failure,
  FailureKind,
  type FromFrom,
  ThrownErrorFailure,
  errorFailureFrom,
  failureFromErrorProblem,
  viaErrorProblem,
  viaZipError,
} from "../../archive/error.ts";
import {
  FileRange,
  type InputView,
  LocationKind,
  ViewKind,
  inputView as archiveInputInputView,
  viewInMemory,
  viewSize,
} from "../../archive/input.ts";
import { ThrownJsError } from "../../bun-core/global.ts";
import type { CoreString } from "../../bun-core/string/index.ts";
import { type Fd, fdFromCrt } from "../../bun-core/util.ts";
import { compressedSetCached } from "../../codegen/generated-bindgen-bun-runtime.ts";
import { dropBindgenPinnedBytes, dropInputInput, dropNodeZipBindingTask, dropNodeZipBindingWork } from "../../common/members.ts";
import { ThrownBindgenError } from "../../common/records.ts";
import {
  type BindgenPinned,
  type ErrorState,
  PinnedKind,
  errorFromValue,
  intoJs,
  intoJsWrapper,
  jsHeapCreateBuffer,
  jsHeapCreateBufferFromBox,
  jsHeapCreateUtf8String,
  jsScopeJsThread,
  jsWrapperToJs,
  via_bindgenErrorFromJsError_ThrownJsError,
} from "../../jsc/bindgen.ts";
import type { JsThread } from "../../jsc/job.ts";
import { Strong } from "../../jsc/jspromise.ts";
import { type Cow, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { cloneUtf8 } from "../../model/core/string.ts";
import { crc32 as highwayChecksumsCrc32 } from "../../model/highway/checksums.ts";
import {
  Bun__Bindgen__ZipEncoder__create,
  Bun__Bindgen__ZipIndex__create,
  Bun__Bindgen__ZipMember__create,
  Bun__Bindgen__ZipReader__create,
  Bun__Bindgen__ZipWriter__create,
} from "../../model/jsc/bindgen/made.ts";
import { type JobNodeZipBindingTask, type Running, jobSchedule_NodeZipBindingTask } from "../../model/jsc/job.ts";
import { JSValue } from "../../model/jsc/js-value.ts";
import { borrow } from "../../model/sys/file.ts";
import { newJsCell, newJsCell2 } from "../../ptr/index.ts";
import { dosTimeToMs, errorToJs, msToDosTime } from "../api/archive.ts";
import { dropNodeZipBindingInput } from "./members.ts";
import { GuardedBy2 } from "../../threading/guarded.ts";
import { Archive, type Entry } from "../../zip/archive.ts";
import {
  type Compression,
  CompressionKind,
  Compressor,
  PART_LEN,
  Sum,
  newZstdStream,
  zstdStreamFinish,
  zstdStreamWrite,
} from "../../zip/compress.ts";
import { Checksum, Contents, Progress, Reader } from "../../zip/contents.ts";
import { type Problem, ProblemKind, ThrownErrorProblem, ThrownZipErrorError } from "../../zip/error.ts";
import { METHOD_DEFLATE, METHOD_ZSTD, STORE } from "../../zip/format.ts";
import { EntryKind, Header } from "../../zip/header.ts";
import { readInto } from "../../zip/source.ts";
import { decode } from "../../zip/text.ts";
import { ModifiedKind } from "../../zip/time.ts";
import { DIRECTORY_LOOKBEHIND, Directory, Member, NewEntry, Sizes, sizesOfCopy, sizesOfExisting } from "../../zip/writer.ts";
import { LEVEL_DEFAULT } from "../../zlib/one-shot/index.ts";
import { DEFAULT_LEVEL } from "../../zstd/encoder/parameters.ts";
import type { T } from "../../ast/lexer-tables.ts";
import { copyEncryption } from "../../ahead.ts";

function getFirstOfWork(work: Work): Reading {
  switch (work.kind) {
    case WorkKind.Read:
      return work.first;
    default:
      unreachable();
  }
}

function getSecondOfWork(work: Work): Input {
  switch (work.kind) {
    case WorkKind.Content:
    case WorkKind.Read:
      return work.second;
    default:
      unreachable();
  }
}

function getSecondOfWork_2(work: Work): BindgenPinned {
  switch (work.kind) {
    case WorkKind.Compress:
      return work.second;
    default:
      unreachable();
  }
}

function getThirdOfWork(work: Work): Checksum {
  switch (work.kind) {
    case WorkKind.Content:
      return work.third;
    default:
      unreachable();
  }
}

function getThirdOfWork_2(work: Work): u16 {
  switch (work.kind) {
    case WorkKind.Compress:
      return work.third;
    default:
      unreachable();
  }
}

function getValueOfWork(work: Work): i32 {
  switch (work.kind) {
    case WorkKind.Open:
      return work.value;
    default:
      unreachable();
  }
}

function thrown_ErrorFailure(error: Failure): ErrorState {
  "use cold";
  const error2 = errorToJs(error);
  return errorFromValue(error2);
}

function thrown<U extends FromFrom>(error: U): ErrorState {
  "use cold";
  const error2 = errorToJs(errorFailureFrom(error));
  return errorFromValue(error2);
}

function checksum(verify: boolean): Checksum {
  "use inline";
  if (verify) return Checksum.Verify;
  return Checksum.Ignore;
}

function compression(method: u16): Compression {
  "use inline";
  if (method === METHOD_DEFLATE) return { kind: CompressionKind.Deflate, value: LEVEL_DEFAULT };
  if (method === METHOD_ZSTD) return { kind: CompressionKind.Zstd, value: DEFAULT_LEVEL };
  return { kind: CompressionKind.Store };
}

export const enum InputKind {
  /** The archive. */
  File,
  /** The compressed bytes of the member, and nothing else. */
  Bytes,
}
export type Input =
  { readonly kind: InputKind.File; readonly value: Fd } | { readonly kind: InputKind.Bytes; readonly value: BindgenPinned };

function inputView(self: Input): InputView {
  if (self.kind === InputKind.File) return viewOfFile(self.value);
  const bytes = self.value;
  const bytes2 = bytes.kind === PinnedKind.String ? bytes.value.slice() : bytes.value.buffer.slice();
  return { kind: ViewKind.Memory, value: bytes2 };
}

function viewOfFile(fd: Fd): InputView {
  "use inline";
  return { kind: ViewKind.File, file: borrow(fd), start: 0n, size: 0xffffffffffffffffn };
}

export class ZipIndex {
  constructor(readonly value: Archive) {}

  static read(source: InputView): ZipIndex {
    const archive = Archive.open(source);
    if (archive.namesOtherDisks) throw new ThrownErrorFailure(failureFromErrorProblem({ kind: ProblemKind.MultiDisk }));
    archive.locate(source, given => true);
    return new ZipIndex(archive);
  }

  static open(fd: Fd): ZipIndex {
    const file = pinned(new FileRange({ kind: LocationKind.Fd, value: fd }, 0n, 0xffffffffffffffffn));
    const input = file.open()[0];
    try {
      // What `node:fs` truncates to.
      if (viewSize(archiveInputInputView(input)) >= 0x10000000000000n) {
        throw new ThrownErrorFailure(failureFromErrorProblem({ kind: ProblemKind.UnsafeInteger }));
      }
      try {
        return ZipIndex.read(archiveInputInputView(input));
      } catch (e) {
        if (!(e instanceof ThrownErrorFailure)) throw e;
        throw new ThrownErrorFailure(file.nameIn(e.error));
      }
    } finally {
      dropInputInput(input);
    }
  }

  names(): Vec<CoreString> {
    const name = (entry: Pinned<Entry>): CoreString => {
      const cow = caught(() => entry.header.getName(), ThrownErrorProblem);
      if (!(cow instanceof ThrownErrorProblem)) return cloneUtf8(cowDeref_U8s(cow));
      const problem = cow.error;
      throw new ThrownBindgenError(thrown(problem));
    };
    const names = pinned(new Vec<CoreString>());
    names.reserve(this.value.entryCount());
    for (const entry of this.value.places.all()) {
      const entry2 = this.value.entryAt(entry);
      if (entry2 === null) continue;
      names.push(name(entry2));
    }
    return names.moved();
  }

  comment(): JSValue {
    let comment2: Cow<Bytes, Pinned<Buf>>;
    try {
      comment2 = decode(this.value.getComment());
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownBindgenError(thrown(e.error));
    }
    return jsHeapCreateUtf8String(cowDeref_U8s(comment2));
  }

  rawComment(): JSValue {
    return jsHeapCreateBuffer(this.value.getComment());
  }

  getAppendOffset(): u64 | null {
    return this.value.appendOffset();
  }

  check(): void {
    try {
      for (const place of this.value.places.all()) {
        const entry = this.value.entryAt(place);
        if (entry === null) continue;
        try {
          entry.contents();
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          throw new ThrownZipErrorError(entry.error(e.error));
        }
      }
    } catch (e) {
      if (!(e instanceof ThrownZipErrorError)) throw e;
      throw new ThrownBindgenError(thrown(e.error));
    }
  }

  member(index: usize): unknown | null {
    const entry = this.value.entry(index);
    if (entry === null) return null;
    const listed = pinned(
      new Contents(
        entry.header.record.method,
        entry.header.record.flags,
        entry.header.record.crc32,
        entry.place.size,
        /* sizeStep */ 0n,
        entry.place.compressedSize,
        /* offset */ 0n,
        /* encryption */ null,
      ),
    );
    const headers: Headers = { kind: HeadersKind.Read, first: this.value, second: index };
    const x = pinned(listed.copy());
    let result: Pinned<Contents>;
    try {
      result = entry.contents();
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      result = x;
    }
    let refused: Problem | null;
    try {
      entry.contents();
      refused = null;
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      refused = e.error;
    }
    const member = new ZipMember(
      headers,
      /* contents */ result.moved(),
      refused,
      entry.localFlags() ?? listed.flags,
      entry.place.localOffset,
      sizesOfExisting(listed.flags),
      /* sizeLimit */ 0n,
    );
    return intoJs(member, ZipMember);
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ZipIndex__create(global, structure);
  }
}

export function readIndex(bytes: Bytes): unknown {
  const index = viaErrorFailure(() => ZipIndex.read({ kind: ViewKind.Memory, value: bytes }));
  return intoJs(index, ZipIndex);
}

export function openIndex(fd: i32): JSValue {
  return schedule({ kind: WorkKind.Open, value: fdFromCrt(fd) });
}

export function openIndexSync(fd: i32): unknown {
  const index = viaErrorFailure(() => ZipIndex.open(fdFromCrt(fd)));
  return intoJs(index, ZipIndex);
}

const enum HeadersKind {
  Read,
  /** Of `NewEntry.writeHeader` */
  New,
}
type Headers =
  | { readonly kind: HeadersKind.Read; readonly first: Archive; readonly second: usize }
  | { readonly kind: HeadersKind.New; readonly value: Bytes };

export class ZipMember {
  constructor(
    readonly headers: Headers,
    readonly contents: Inline<Pinned<Contents>>,
    readonly refused: Problem | null,
    /** Those of the local header. */
    public flags: u16,
    public localOffset: u64,
    readonly sizes: Sizes,
    readonly sizeLimit: u64,
  ) {}

  clone(): ZipMember {
    return new ZipMember(this.headers, this.contents.copy(), this.refused, this.flags, this.localOffset, this.sizes, this.sizeLimit);
  }

  member(): Pinned<Member> {
    const headers = this.headers;
    let header: Pinned<Header>;
    let localExtra: Bytes;
    if (headers.kind === HeadersKind.Read) {
      const { first: archive, second: index } = headers;
      const entry = archive.entry(index)!;
      header = entry.header;
      localExtra = entry.localExtra;
    } else {
      const bytes = headers.value;
      const header2 = caught(() => Header.take(new Ref<Bytes>(bytes)), ThrownErrorProblem);
      if (!!(header2 instanceof ThrownErrorProblem)) unreachable();
      header = header2;
      localExtra = header2.extra;
    }
    return new Member(
      header,
      localExtra,
      this.contents.method,
      this.contents.crc32,
      this.contents.size,
      this.contents.compressedSize,
      this.sizes,
      this.sizeLimit,
    );
  }

  nameIn(error: Failure): Failure {
    "use cold";
    let name: Cow<Bytes, Pinned<Buf>> | ThrownErrorProblem;
    try {
      name = this.member().header.getName();
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      name = e;
    }
    if (error.kind === FailureKind.Zip && !(name instanceof ThrownErrorProblem)) {
      const error2 = error.value;
      return { kind: FailureKind.Zip, value: error2.of(cowDeref_U8s(name)) };
    }
    return error;
  }

  withContents(isInFile: boolean): Pinned<Contents> {
    "use noinline";
    const problem = this.refused;
    if (problem !== null) throw new ThrownErrorFailure(this.nameIn(failureFromErrorProblem(problem)));
    if (problem === null && isInFile) return this.contents.copy();
    return new Contents(
      this.contents.method,
      this.contents.flags,
      this.contents.crc32,
      this.contents.size,
      this.contents.sizeStep,
      this.contents.compressedSize,
      /* offset */ 0n,
      this.contents.encryption === null ? null : copyEncryption(this.contents.encryption),
    );
  }

  withSizes(sizes: Sizes, sizeLimit: u64): ZipMember {
    "use noinline";
    const base = this.clone();
    const changed = new ZipMember(base.headers, base.contents.copy(), base.refused, base.flags, base.localOffset, sizes, sizeLimit);
    changed.flags = changed.member().flags();
    return changed;
  }

  withSum(method: u16, sum: Sum, compressedSize: u64): ZipMember {
    "use noinline";
    const contents = pinned(
      new Contents(
        method,
        this.contents.flags,
        sum.crc32,
        sum.size,
        this.contents.sizeStep,
        compressedSize,
        this.contents.offset,
        this.contents.encryption === null ? null : copyEncryption(this.contents.encryption),
      ),
    );
    const base = this.clone();
    return new ZipMember(base.headers, contents.copy(), base.refused, base.flags, base.localOffset, base.sizes, base.sizeLimit);
  }

  asCopy(): ZipMember {
    const headers = this.headers;
    const entry = headers.kind === HeadersKind.Read ? headers.first.entry(headers.second) : null;
    if (entry !== null && entry.hasGuessedSize()) {
      throw new ThrownErrorFailure(this.nameIn(failureFromErrorProblem({ kind: ProblemKind.CutSize })));
    }
    const contents = entry !== null && entry.hidesContents() ? this.withContents(true) : this.withContents(true).forCopy();
    const copy_ = this.withSizes(sizesOfCopy(contents.flags), 0n);
    return new ZipMember(copy_.headers, contents.copy(), copy_.refused, copy_.flags, copy_.localOffset, copy_.sizes, copy_.sizeLimit);
  }

  readAll(source: InputView, checksum: Checksum): Buf {
    const contents = this.withContents(viewInMemory(source) === null);
    const out = pinned(new Buf());
    try {
      Reader.default().readAll(source, contents, checksum, out);
    } catch (e) {
      if (!(e instanceof ThrownErrorFailure)) throw e;
      throw new ThrownErrorFailure(this.nameIn(e.error));
    }
    this.orLinkTarget(out);
    return out.moved();
  }

  /** PKZIP and minizip-ng have it in a header. */
  linkTarget(): Bytes {
    "use noinline";
    const headers = this.headers;
    if (headers.kind === HeadersKind.Read) {
      const { first: archive, second: index } = headers;
      if (this.contents.size === 0n && this.getIsSymlink()) {
        const entry = archive.entry(index);
        const bytes = entry !== null ? entry.linkTarget() : null;
        return bytes ?? NOTHING;
      }
    }
    return NOTHING;
  }

  orLinkTarget(out: Pinned<Buf>): void {
    const target = this.linkTarget();
    viaZipError(() => readInto(target, 0n, target.length, out));
  }

  compressed(data: Bytes, wanted: u16): Compressed {
    const out = pinned(new Buf());
    let method: u16;
    try {
      method = Compressor.default().whole(data, compression(wanted), out);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownErrorFailure(this.nameIn(failureFromErrorProblem(e.error)));
    }
    if (method !== wanted) {
      // Only who has asked for `store` knows to leave `data` alone.
      viaZipError(() => readInto(data, 0n, data.length, out));
    }
    const bytes = wanted !== STORE ? out : null;
    const compressedSize = u64((bytes !== null ? bytes.bytes() : data).length);
    return new Compressed(this.withSum(method, Sum.of(data), compressedSize), bytes);
  }

  written(write: (a: Pinned<Member>, b: Pinned<Buf>) => void): Buf {
    "use inline";
    const out = pinned(new Buf());
    try {
      write(this.member(), out);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownBindgenError(thrown_ErrorFailure(this.nameIn(failureFromErrorProblem(e.error))));
    }
    return out.moved();
  }

  getSize(): number {
    "use inline";
    return Number(wrapU64(this.contents.size + u64(this.linkTarget().length)));
  }

  getMode(): u32 {
    return this.member().header.unixMode() & 0xfff;
  }

  getIsSymlink(): boolean {
    return this.member().header.isSymlink(this.contents.size);
  }

  nameBuffer(): JSValue {
    return jsHeapCreateBuffer(this.member().header.name);
  }

  comment(): JSValue {
    let comment2: Cow<Bytes, Pinned<Buf>>;
    try {
      comment2 = this.member().header.getComment();
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownBindgenError(thrown(e.error));
    }
    return jsHeapCreateUtf8String(cowDeref_U8s(comment2));
  }

  modified(): number {
    const member = this.member();
    const memberModified = member.header.modified(member.localExtra);
    if (memberModified.kind === ModifiedKind.Utc) {
      const milliseconds = memberModified.value;
      return Number(milliseconds);
    }
    const time = memberModified.value;
    const via$bindgenErrorFromJsError$ThrownJsError2: number = via_bindgenErrorFromJsError_ThrownJsError(() => dosTimeToMs(time));
    return via$bindgenErrorFromJsError$ThrownJsError2;
  }

  content(input: Input, verify: boolean): JSValue {
    let inputLives = true;
    try {
      const x = this.clone();
      inputLives = false;
      return schedule({ kind: WorkKind.Content, first: x, second: input, third: checksum(verify) });
    } finally {
      if (inputLives) dropNodeZipBindingInput(input);
    }
  }

  contentOfFile(fd: i32, verify: boolean): JSValue {
    "use inline";
    return this.content({ kind: InputKind.File, value: fdFromCrt(fd) }, verify);
  }

  contentOfBytes(bytes: BindgenPinned, verify: boolean): JSValue {
    "use inline";
    return this.content({ kind: InputKind.Bytes, value: bytes }, verify);
  }

  contentSync(source: InputView, verify: boolean): JSValue {
    const content: Pinned<Buf> = viaErrorFailure(() => this.readAll(source, checksum(verify)));
    return jsHeapCreateBufferFromBox(content.bytes());
  }

  contentOfFileSync(fd: i32, verify: boolean): JSValue {
    "use inline";
    return this.contentSync(viewOfFile(fdFromCrt(fd)), verify);
  }

  contentOfBytesSync(bytes: Bytes, verify: boolean): JSValue {
    return this.contentSync({ kind: ViewKind.Memory, value: bytes }, verify);
  }

  reader(isInFile: boolean, verify: boolean): unknown {
    const contents = viaErrorFailure(() => this.withContents(isInFile));
    const reader = Reader.default();
    try {
      reader.start(contents, checksum(verify));
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownBindgenError(thrown_ErrorFailure(this.nameIn(failureFromErrorProblem(e.error))));
    }
    const reading = new Reading(this.clone(), GuardedBy2.init<Pinned<Reader> | null>(reader).moved());
    return intoJs(new ZipReader(reading), ZipReader);
  }

  compress(data: BindgenPinned, method: u16): JSValue {
    "use inline";
    let dataLives = true;
    try {
      const x = this.clone();
      dataLives = false;
      return schedule({ kind: WorkKind.Compress, first: x, second: data, third: method });
    } finally {
      if (dataLives) dropBindgenPinnedBytes(data);
    }
  }

  compressSync(data: Bytes, method: u16): JSValue {
    const compressed = viaErrorFailure(() => this.compressed(data, method));
    return via_bindgenErrorFromJsError_ThrownJsError(() => compressed.intoJs());
  }

  streamed(method: u16, expectedSize: u64): unknown {
    // What does not shrink grows by less than that. With more to spare, Java fails on files that fit.
    const sizeLimit = saturatingAddU64(expectedSize, expectedSize / 0x1000n);
    return intoJs(this.withSum(method, Sum.default(), 0n).withSizes(Sizes.InDescriptor, sizeLimit), ZipMember);
  }

  localHeader(): JSValue {
    return jsHeapCreateBuffer(
      this.written((it, out) => {
        it.writeLocalHeader(out);
      }).bytes(),
    );
  }

  descriptor(): JSValue {
    return jsHeapCreateBuffer(
      this.written((it, out) => {
        it.writeDescriptor(out);
      }).bytes(),
    );
  }

  copy(): unknown {
    const copy_ = viaErrorFailure(() => this.asCopy());
    return intoJs(copy_, ZipMember);
  }

  placedAt(localOffset: u64, dataOffset: u64): unknown {
    const placed = this.clone();
    placed.localOffset = localOffset;
    placed.contents.offset = dataOffset;
    return intoJs(placed, ZipMember);
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ZipMember__create(global, structure);
  }
}

export function createMember(name: Bytes, comment: Bytes, isSymlink: boolean, mode: u32, modified: number): unknown {
  const milliseconds = i64OfFloat(modified);
  const timeZone = 0;
  const header = pinned(new Buf());
  // https://github.com/nodejs/node/blob/v26.13.0/doc/api/zlib.md#static-method-zlibzipentrycreatefilename-data-options
  try {
    new NewEntry(
      name,
      comment,
      isSymlink
        ? EntryKind.Symlink
        : !isSymlink && name.length > 0 && name[name.length - 1] === ch("/")
          ? EntryKind.Directory
          : EntryKind.File,
      /* permissions */ mode,
      /* modified */ msToDosTime(milliseconds, timeZone),
      /* modifiedPrecisely */ milliseconds % 2000n !== 0n ? milliseconds : null,
    ).writeHeader(header);
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownBindgenError(thrown(e.error));
  }
  const member = new ZipMember(
    { kind: HeadersKind.New, value: header.bytes() },
    new Contents(
      /* method */ STORE,
      /* flags */ 0,
      /* crc32 */ 0,
      /* size */ 0n,
      /* sizeStep */ 0n,
      /* compressedSize */ 0n,
      /* offset */ 0n,
      /* encryption */ null,
    ),
    /* refused */ null,
    /* flags */ 0,
    /* localOffset */ 0n,
    Sizes.InHeader,
    /* sizeLimit */ 0n,
  );
  return intoJs(member.withSizes(Sizes.InHeader, 0n), ZipMember);
}

class Compressed implements Value {
  constructor(
    readonly member: ZipMember,
    /** `null` for what was to be stored. */
    readonly bytes: Pinned<Buf> | null,
  ) {}

  intoJs(): JSValue {
    const member = jsWrapperToJs(intoJsWrapper(this.member, ZipMember));
    const bytes = this.bytes;
    if (bytes !== null) {
      const bytes2 = JSValue.createBuffer(bytes);
      compressedSetCached(member, bytes2);
    }
    return member;
  }
}

class Reading {
  constructor(
    readonly member: ZipMember,
    /** `null` when it is over. */
    readonly reader: Inline<Pinned<GuardedBy2<Pinned<Reader> | null>>>,
  ) {}

  read(source: InputView): Buf {
    "use noinline";
    const state = this.reader.lock();
    const out = pinned(new Buf());
    using state2: Pinned<GuardedBy2<Pinned<Reader> | null>> = state;
    const reader = state.unsynchronizedValue;
    state.unsynchronizedValue = null as Pinned<Reader> | null;
    if (reader !== null) {
      let progress: Progress;
      try {
        progress = reader.read(source, out, PART_LEN);
      } catch (e) {
        if (!(e instanceof ThrownErrorFailure)) throw e;
        throw new ThrownErrorFailure(this.member.nameIn(e.error));
      }
      if (progress === Progress.Done) this.member.orLinkTarget(out);
      state.unsynchronizedValue = progress === Progress.More ? reader : null;
    }
    return out.moved();
  }
}

export class ZipReader {
  constructor(readonly value: Reading) {}

  getIsDone(): boolean {
    using made = this.value.reader.lock();
    return made.unsynchronizedValue === null;
  }

  readFile(fd: i32): JSValue {
    const input: Input = { kind: InputKind.File, value: fdFromCrt(fd) };
    return schedule({ kind: WorkKind.Read, first: this.value, second: input });
  }

  readBytes(bytes: BindgenPinned): JSValue {
    "use inline";
    return schedule({ kind: WorkKind.Read, first: this.value, second: { kind: InputKind.Bytes, value: bytes } });
  }

  close(): void {
    using made = this.value.reader.lock();
    made.unsynchronizedValue = null;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ZipReader__create(global, structure);
  }
}

export class ZipEncoder {
  constructor(
    readonly member: ZipMember,
    public sum: Sum,
    readonly part: Inline<Pinned<Buf>>,
    /** With it, a part has to wait for the one before. */
    public zstd: Pinned<GuardedBy2<Shrinking>> | null,
  ) {}

  push(chunk: Bytes, from: usize): usize {
    const taken = from <= chunk.length ? chunk.subarray(from) : NOTHING;
    const taken2 = taken.subarray(0, Math.min(taken.length, PART_LEN - this.part.length));
    if (this.member.contents.method !== STORE) {
      const part = this.part;
      part.reserve(taken2.length);
      part.add(taken2);
    }
    const sum = this.sum;
    const crc32 = sum.crc32;
    const size = sum.size;
    this.sum = new Sum(highwayChecksumsCrc32(crc32, taken2), wrapU64(size + u64(taken2.length)));
    return taken2.length;
  }

  getIsFull(): boolean {
    return this.part.length === PART_LEN;
  }

  flush(isLast: boolean): JSValue {
    const value = pinned(new Buf());
    const slot = this.part;
    const old = pinned(slot.moved());
    slot.become(value);
    return schedule({ kind: WorkKind.Part, value: new Part(old.moved(), isLast, this.zstd) });
  }

  finish(compressedSize: u64): unknown {
    const method = this.member.contents.method;
    return intoJs(this.member.withSum(method, this.sum, compressedSize), ZipMember);
  }

  close(): void {
    "use inline";
    const value = pinned(new Buf());
    this.part.become(value);
    this.zstd = null;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ZipEncoder__create(global, structure);
  }
}

export function createEncoder(member: ZipMember): unknown {
  "use noinline";
  const compression2 = compression(member.contents.method);
  const zstd = compression2.kind === CompressionKind.Zstd ? GuardedBy2.init<Shrinking>(newZstdStream(compression2.value, null)) : null;
  const encoder = new ZipEncoder(
    member.clone(),
    Sum.default(),
    /* part */ newJsCell2<Pinned<Buf>>(new Buf()),
    newJsCell<Pinned<GuardedBy2<Shrinking>> | null>(zstd),
  );
  return intoJs(encoder, ZipEncoder);
}

class Part implements Value {
  constructor(
    readonly input: Inline<Pinned<Buf>>,
    readonly isLast: boolean,
    public zstd: Pinned<GuardedBy2<Shrinking>> | null,
  ) {}

  compress(this: Pinned<Part>): Buf {
    "use noinline";
    const input = pinned(this.input.taken());
    const out = pinned(new Buf());
    const stream = this.zstd;
    this.zstd = null;
    if (stream !== null) {
      using stream2 = stream.lock();
      const ref = new Ref<Shrinking>(stream2.unsynchronizedValue);
      try {
        zstdStreamWrite(ref, input.bytes(), out);
      } finally {
        stream2.unsynchronizedValue = ref.value;
      }
      if (this.isLast) {
        const ref = new Ref<Shrinking>(stream2.unsynchronizedValue);
        try {
          zstdStreamFinish(ref, out);
        } finally {
          stream2.unsynchronizedValue = ref.value;
        }
      }
    } else {
      Compressor.default().part(input.bytes(), LEVEL_DEFAULT, this.isLast, out);
    }
    return out.moved();
  }
}

export class ZipWriter {
  readonly sizeAt: Inline<Lasting<usize[]>, 1>;

  get size(): usize {
    return this.sizeAt[0];
  }

  set size(x: usize) {
    this.sizeAt[0] = x;
  }

  constructor(
    readonly directory: Inline<Pinned<Directory>>,
    readonly pending: Inline<Pinned<Buf>>,
    /** Ends with what is in front of the directory. */
    readonly passed: Inline<Pinned<Buf>>,
    size: usize,
  ) {
    this.sizeAt = [size];
  }

  add(member: ZipMember, localOffset: u64): void {
    "use inline";
    try {
      this.directory.add(member.member(), localOffset);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownBindgenError(thrown_ErrorFailure(member.nameIn(failureFromErrorProblem(e.error))));
    }
  }

  keep(member: ZipMember): void {
    try {
      this.directory.keep(member.member(), member.localOffset);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownBindgenError(thrown_ErrorFailure(member.nameIn(failureFromErrorProblem(e.error))));
    }
  }

  addCopy(member: ZipMember, bytes: Bytes, localOffset: u64): usize {
    const copy_ = viaErrorFailure(() => member.asCopy());
    const toWrite = copy_.member();
    const append = (out: Pinned<Buf>): void => {
      viaErrorProblem(() => toWrite.writeLocalHeader(out));
      viaZipError(() => readInto(bytes, 0n, usizeOf(toWrite.compressedSize), out));
      viaErrorProblem(() => toWrite.writeDescriptor(out));
    };
    const start = this.pending.length;
    try {
      const out = this.pending;
      try {
        append(out);
      } catch (e) {
        if (!(e instanceof ThrownErrorFailure)) throw e;
        out.truncate(start);
        throw new ThrownErrorFailure(e.error);
      }
    } catch (e) {
      if (!(e instanceof ThrownErrorFailure)) throw e;
      throw new ThrownBindgenError(thrown_ErrorFailure(member.nameIn(e.error)));
    }
    this.add(copy_, localOffset);
    return this.pending.length - start;
  }

  pass(thisValue: unknown, bytes: Bytes): void {
    const last = bytes.subarray(Math.max(bytes.length - KEPT, 0));
    const passed = this.passed;
    if (passed.length + last.length > 2 * KEPT) passed.cut(0, passed.length + last.length - KEPT);
    passed.reserve(last.length);
    passed.add(last);
    const size = this.directory.memoryCost() + (this.pending.room.length + this.passed.room.length);
    const before = Relaxed.exchange(this.sizeAt, 0, size);
  }

  take(thisValue: unknown): JSValue {
    "use inline";
    this.pass(thisValue, this.pending.bytes());
    const taken = jsHeapCreateBuffer(this.pending.bytes());
    this.pending.length = 0;
    return taken;
  }

  finish(offset: u64, comment: Bytes): JSValue {
    const value = Directory.default();
    const slot = this.directory;
    const directory = value;
    slot.swapWith(directory);
    let result: Bytes | ThrownErrorProblem;
    try {
      const value = pinned(new Buf());
      const slot = this.passed;
      const old = pinned(slot.moved());
      slot.become(value);
      result = directory.finish(offset, old.bytes(), comment);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      result = e;
    }
    let finished: JSValue | ThrownBindgenError;
    if (!(result instanceof ThrownErrorProblem)) {
      const bytes = result;
      const result2 = caught(() => jsHeapCreateBuffer(bytes), ThrownBindgenError);
      finished = result2;
    } else {
      const problem = result.error;
      finished = new ThrownBindgenError(thrown(problem));
    }
    this.directory.swapWith(directory);
    if (finished instanceof ThrownBindgenError) throw finished;
    return finished;
  }

  close(): void {
    const value = Directory.default();
    this.directory.swapWith(value);
    const buf = pinned(new Buf());
    this.pending.become(buf);
    const value2 = pinned(new Buf());
    this.passed.become(value2);
    this.sizeAt[0] = 0;
  }

  static createCell(global: true | null, structure: unknown): unknown {
    return Bun__Bindgen__ZipWriter__create(global, structure);
  }
}

const KEPT: usize = DIRECTORY_LOOKBEHIND;

export function createWriter(): unknown {
  const writer = new ZipWriter(
    newJsCell<Pinned<Directory>>(Directory.default()).moved(),
    /* pending */ newJsCell2<Pinned<Buf>>(new Buf()),
    /* passed */ newJsCell2<Pinned<Buf>>(new Buf()),
    /* size */ 0,
  );
  return intoJs(writer, ZipWriter);
}

export const enum WorkKind {
  Open,
  Content,
  Read,
  Compress,
  Part,
}
export type Work =
  | { readonly kind: WorkKind.Open; readonly value: Fd }
  | { readonly kind: WorkKind.Content; readonly first: ZipMember; readonly second: Input; readonly third: Checksum }
  | { readonly kind: WorkKind.Read; readonly first: Reading; readonly second: Input }
  | { readonly kind: WorkKind.Compress; readonly first: ZipMember; readonly second: BindgenPinned; readonly third: u16 }
  | { readonly kind: WorkKind.Part; readonly value: Pinned<Part> };

const enum OutcomeKind {
  Index,
  Bytes,
  Compressed,
}
type Outcome =
  | { readonly kind: OutcomeKind.Index; readonly value: ZipIndex }
  | { readonly kind: OutcomeKind.Bytes; readonly value: Pinned<Buf> }
  | { readonly kind: OutcomeKind.Compressed; readonly value: Compressed };

export class Task implements Value {
  constructor(
    public work: Work,
    public outcome: Outcome | ThrownErrorFailure,
  ) {}

  moved(): Task {
    return new Task(this.work, this.outcome);
  }

  static run(
    task: Pinned<Task>,
    done: Running<Pinned<Task>, Pinned<JobNodeZipBindingTask>>,
  ): Running<Pinned<Task>, Pinned<JobNodeZipBindingTask>> | null {
    "use noinline";
    const work = task.work;
    let outcome: Outcome | ThrownErrorFailure;
    switch (work.kind) {
      case WorkKind.Open:
        try {
          outcome = { kind: OutcomeKind.Index, value: ZipIndex.open(getValueOfWork(task.work)) };
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          outcome = e;
        }
        break;
      case WorkKind.Content: {
        const member = work.first;
        try {
          outcome = {
            kind: OutcomeKind.Bytes,
            value: member.readAll(inputView(getSecondOfWork(task.work)), getThirdOfWork(task.work)),
          };
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          outcome = e;
        }
        break;
      }
      case WorkKind.Read:
        try {
          outcome = { kind: OutcomeKind.Bytes, value: pinned(getFirstOfWork(task.work).read(inputView(getSecondOfWork(task.work)))) };
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          outcome = e;
        }
        break;
      case WorkKind.Compress: {
        const member = work.first;
        try {
          const secondOfNodeZipBindingWork = getSecondOfWork_2(task.work);
          const bytes =
            secondOfNodeZipBindingWork.kind === PinnedKind.String
              ? secondOfNodeZipBindingWork.value.slice()
              : secondOfNodeZipBindingWork.value.buffer.slice();
          outcome = { kind: OutcomeKind.Compressed, value: member.compressed(bytes, getThirdOfWork_2(task.work)) };
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          outcome = e;
        }
        break;
      }
      case WorkKind.Part: {
        const part = work.value;
        try {
          try {
            outcome = { kind: OutcomeKind.Bytes, value: part.compress() };
          } catch (e) {
            if (!(e instanceof ThrownErrorProblem)) throw e;
            throw new ThrownErrorFailure(failureFromErrorProblem(e.error));
          }
        } catch (e) {
          if (!(e instanceof ThrownErrorFailure)) throw e;
          outcome = e;
        }
        break;
      }
    }
    task.outcome = outcome;
    return done;
  }

  static jobContextThen(task: Pinned<Task>, promise: Pinned<Strong>, cx: JsThread): void {
    "use noinline";
    try {
      const error = task.outcome;
      let value: JSValue | ThrownJsError;
      if (!(error instanceof ThrownErrorFailure) && error.kind === OutcomeKind.Index) {
        const index = error.value;
        value = jsWrapperToJs(intoJsWrapper(index, ZipIndex));
      } else if (!(error instanceof ThrownErrorFailure) && error.kind === OutcomeKind.Bytes) {
        const bytes = error.value;
        value = caught((): JSValue => JSValue.createBuffer(bytes), ThrownJsError);
      } else if (!(error instanceof ThrownErrorFailure) && error.kind === OutcomeKind.Compressed) {
        const compressed = error.value;
        value = caught((): JSValue => compressed.intoJs(), ThrownJsError);
      } else {
        if (!(error instanceof ThrownErrorFailure)) unreachable();
        const error2 = error.error;
        promise.rejectWithAsyncStack(errorToJs(error2));
        return;
      }
      promise.settle(value);
      return;
    } finally {
      dropNodeZipBindingTask(task);
    }
  }
}

function schedule(work: Work): JSValue {
  "use noinline";
  let workLives = true;
  try {
    const promise = Strong.init();
    const value = promise.value();
    workLives = false;
    const task = pinned(new Task(work, { kind: OutcomeKind.Bytes, value: new Buf() }));
    let taskLives = true;
    try {
      const thread = jsScopeJsThread();
      taskLives = false;
      jobSchedule_NodeZipBindingTask(thread, task, promise);
      return value;
    } finally {
      if (taskLives) dropNodeZipBindingTask(task);
    }
  } finally {
    if (workLives) dropNodeZipBindingWork(work);
  }
}

function viaErrorFailure<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownErrorFailure)) throw e;
    throw new ThrownBindgenError(thrown_ErrorFailure(e.error));
  }
}
