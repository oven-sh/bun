"use on demand";
import { Buf, oneByte } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { minU64, usizeOf } from "../../../rust/integers.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { Shrinking } from "../../../rust/zlib.ts";
import { bitOf, i64, u64, wrapU64 } from "dough";
import { compress as zipWriteCompress } from "../../ahead.ts";
import { type Shift, Work } from "../crew.ts";
import { type Failure, ThrownErrorFailure, failureFromErrorProblem, failureFromZipErrorError, viaErrorProblem } from "../error.ts";
import { openMemory } from "../index.ts";
import { type Input, InputKind, ViewKind, inputParts, inputReadPart, inputView, viewReadUpTo, viewSize } from "../input.ts";
import { type NewFile, type Output, isDirectory } from "../pack.ts";
import { immutableIndexOfNotChar } from "../../bun-core/string/immutable.ts";
import { dropInputInput } from "../../common/members.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { invite, isOver, workTogetherToPack } from "../../model/archive/crew.ts";
import type { AsRef } from "../../model/core/convert.ts";
import { ThrownTarErrorError } from "../../tar/error.ts";
import { Dialect } from "../../tar/reader.ts";
import { GuardedBy } from "../../threading/guarded.ts";
import { Archive } from "../../zip/archive.ts";
import {
  type Compression,
  CompressionKind,
  Compressor,
  PART_LEN,
  Sum,
  newZstdStream,
  sizeLimit,
  zstdStreamFinish,
  zstdStreamWrite,
} from "../../zip/compress.ts";
import { ThrownErrorProblem, ThrownZipErrorError, problemOf } from "../../zip/error.ts";
import { METHOD_DEFLATE, METHOD_ZSTD, STORE } from "../../zip/format.ts";
import { EntryKind, Header } from "../../zip/header.ts";
import type { DosTime } from "../../zip/time.ts";
import { DIRECTORY_LOOKBEHIND, Directory, Member, NewEntry, Sizes } from "../../zip/writer.ts";

export class PackingAsWork_2 extends Work {
  constructor(readonly it: Pinned<Packing>) {
    super();
  }

  run(a: Shift): void {
    this.it.run(a);
  }
}

export class Settings implements Value {
  constructor(
    readonly compression: Compression,
    readonly timeZone: u32,
    /** Of milliseconds since 1970, in `timeZone`. */
    readonly dosTime: (a: i64, b: u32) => DosTime,
  ) {}

  withCompression(value: Compression): Settings {
    "use inline";
    return new Settings(value, this.timeZone, this.dosTime);
  }
}

class Progress implements Value {
  constructor(
    readonly output: Inline<Pinned<Output>>,
    readonly directory: Inline<Pinned<Directory>>,
    /** The entry whose last part is still to come. */
    public unfinished: Pinned<Unfinished> | null,
  ) {}

  write(this: Pinned<Progress>, piece: Pinned<Piece>): void {
    const { entry, part, done } = piece;
    const header = viaErrorProblem(() => Header.take(new Ref<Bytes>(entry.header.bytes())));
    const member = (sum: Sum, compressedSize: u64): Pinned<Member> =>
      new Member(
        header,
        header.extra,
        done.method,
        sum.crc32,
        sum.size,
        compressedSize,
        Sizes.InHeader,
        entry.parts === 1n ? 0n : sizeLimit(entry.size),
      );
    const unused = pinned(new Buf());
    const len = u64(PART_LEN);
    const x = done.bytes;
    const bytes =
      x.kind === BytesKind.Own
        ? x.value.bytes()
        : viewReadUpTo({ kind: ViewKind.Memory, value: x.value.asRef() }, wrapU64(part * len), len, unused);
    const localHeader = pinned(new Buf());
    const soFar = this.unfinished;
    this.unfinished = null as Pinned<Unfinished> | null;
    let soFar2: Pinned<Unfinished>;
    if (soFar !== null) {
      soFar2 = soFar;
    } else {
      const offset = this.output.len();
      try {
        member(done.sum, u64(bytes.length)).writeLocalHeader(localHeader);
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownErrorFailure(failureFromErrorProblem(e.error));
      }
      this.output.append(localHeader.bytes());
      soFar2 = new Unfinished(offset, Sum.default(), 0n);
    }
    this.output.append(bytes);
    soFar2.sum = soFar2.sum.and(done.sum);
    soFar2.compressedSize = wrapU64(soFar2.compressedSize + u64(bytes.length));
    if (wrapU64(part + 1n) < entry.parts) {
      this.unfinished = soFar2;
      return;
    }
    const member2 = member(soFar2.sum, soFar2.compressedSize);
    if (entry.parts > 1n) {
      localHeader.length = 0;
      viaErrorProblem(() => member2.writeLocalHeader(localHeader));
      this.output.overwrite(soFar2.offset, localHeader.bytes());
    }
    try {
      this.directory.add(member2, soFar2.offset);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownErrorFailure(failureFromErrorProblem(e.error));
    }
  }
}

class Unfinished implements Value {
  constructor(
    public offset: u64,
    public sum: Sum,
    public compressedSize: u64,
  ) {}
}

/** What is still needed once the file has been read. Thousands of them can be waiting. */
class Outline implements Value {
  constructor(
    readonly header: Inline<Pinned<Buf>>,
    readonly size: u64,
    readonly parts: u64,
  ) {}
}

export class OpenEntry implements Value {
  constructor(
    public outline: Pinned<Outline>,
    readonly input: Input,
    readonly compression: Compression,
  ) {}
}

const enum BytesKind {
  Own,
  /** What is stored, and in memory anyway. */
  PartOf,
}
type ZipWriteBytes =
  { readonly kind: BytesKind.Own; readonly value: Pinned<Buf> } | { readonly kind: BytesKind.PartOf; readonly value: AsRef };

export class Compressed implements Value {
  constructor(
    readonly method: u16,
    readonly sum: Sum,
    readonly bytes: ZipWriteBytes,
  ) {}
}

export class Piece implements Value {
  constructor(
    public entry: Pinned<Outline>,
    readonly part: u64,
    readonly done: Compressed,
  ) {}

  /** The memory that it takes up until it is written. */
  weight(this: Pinned<Piece>): usize {
    const x = 136 + this.entry.header.room.length;
    const x2 = this.done.bytes;
    const x3 = x2.kind === BytesKind.Own ? x2.value.room.length : 0;
    return x + x3;
  }

  isLast(this: Pinned<Piece>): boolean {
    return wrapU64(this.part + 1n) === this.entry.parts;
  }
}

/** An entry with parts that nobody has begun. */
class Split implements Value {
  constructor(
    public index: usize,
    readonly entry: Pinned<OpenEntry>,
    public nextPart: u64,
    /** With it, the parts are compressed one after the other. `null` while one is. */
    public zstd: Gc<Ref<Shrinking>> | null,
  ) {}
}

const enum JobKind {
  Open,
  Part,
}
type Job =
  | { readonly kind: JobKind.Open; readonly value: usize }
  | {
      readonly kind: JobKind.Part;
      readonly first: [usize, u64];
      readonly second: Pinned<OpenEntry>;
      readonly third: Gc<Ref<Shrinking>> | null;
    };

class State implements Value {
  constructor(
    public nextEntry: usize,
    /** No more than there are threads, as no entry is opened while one of them is free. */
    readonly splits: Inline<Pinned<Vec<Pinned<Split>>>>,
    /** For each entry from that of `nextToWrite` on, in order. */
    readonly waiting: Inline<Pinned<VecDeque<Pinned<VecDeque<Pinned<Piece>>>>>>,
    public waitingWeight: usize,
    /** A thread has left because too much is waiting. */
    public hasTurnedAway: boolean,
    public nextToWrite: [usize, u64],
    /** `null` while a thread writes. */
    public progress: Pinned<Progress> | null,
    public failure: [usize, Failure] | null,
  ) {}

  moved(): State {
    return new State(
      this.nextEntry,
      this.splits.moved(),
      this.waiting.moved(),
      this.waitingWeight,
      this.hasTurnedAway,
      this.nextToWrite,
      this.progress,
      this.failure,
    );
  }

  become(this: Pinned<State>, other: State): void {
    this.nextEntry = other.nextEntry;
    this.splits.become(other.splits);
    this.waiting.become(other.waiting);
    this.waitingWeight = other.waitingWeight;
    this.hasTurnedAway = other.hasTurnedAway;
    this.nextToWrite = other.nextToWrite;
    this.progress = other.progress;
    this.failure = other.failure;
  }

  static default(): Pinned<State> {
    "use inline";
    return new State(
      /* nextEntry */ 0,
      /* splits */ new Vec<Pinned<Split>>(),
      /* waiting */ VecDeque.default(),
      /* waitingWeight */ 0,
      /* hasTurnedAway */ false,
      /* nextToWrite */ [0, 0n],
      /* progress */ null,
      /* failure */ null,
    );
  }

  nextJob(this: Pinned<State>, entries: usize): Job | null {
    // Those in front of a failure go on, so it is the same one every time.
    const failure = this.failure;
    const end = failure !== null ? failure[0] : entries;
    const isFree = (split: Pinned<Split>): boolean => {
      return split.zstd !== null || split.entry.compression.kind !== CompressionKind.Zstd;
    };
    const all = this.splits.all();
    let best: [usize, Pinned<Split>] | null = null;
    let top: usize | null = null;
    for (let item = 0; item < all.length; item++) {
      const split = all[item];
      if (!(split.index < end && isFree(split))) continue;
      const key = split.index;
      if (top === null || orderOf(key, top) < 0) {
        best = [item, split];
        top = key;
      }
    }
    let place: [usize, u64];
    if (best !== null) {
      const split = best[1];
      place = [split.index, split.nextPart];
    } else if (best === null && this.nextEntry < end) {
      place = [this.nextEntry, 0n];
    } else {
      return null;
    }
    if (this.waitingWeight >= MAX_WAITING_WEIGHT && !(place[0] === this.nextToWrite[0] && place[1] === this.nextToWrite[1])) {
      this.hasTurnedAway = true;
      return null;
    }
    if (best === null) {
      this.nextEntry++;
      return { kind: JobKind.Open, value: place[0] };
    }
    const [at, split] = best;
    const entry = split.entry;
    const old = split.zstd;
    split.zstd = null;
    const job: Job = { kind: JobKind.Part, first: place, second: entry, third: old };
    split.nextPart = wrapU64(split.nextPart + 1n);
    if (split.nextPart === split.entry.outline.parts) this.splits.swapRemove(at);
    return job;
  }

  hold(this: Pinned<State>, index: usize, piece: Pinned<Piece>): void {
    "use noinline";
    const at = index - this.nextToWrite[0];
    while (this.waiting.all.length - this.waiting.head <= at) this.waiting.all.push(VecDeque.default());
    const parts = this.waiting.all.room[this.waiting.head + at];
    // Most entries have one.
    this.waitingWeight += piece.weight();
    parts.all.push(piece);
    const end = parts.all.length - parts.head;
    for (let at = end - 1; at >= 1; at--) {
      if (parts.all.room[parts.head + (at - 1)].part < parts.all.room[parts.head + at].part) break;
      parts.swap(at - 1, at);
    }
  }

  takeNextToWrite(this: Pinned<State>): [Pinned<Progress>, Pinned<Piece>] | null {
    const at = this.waiting.head;
    if (at >= this.waiting.all.length) return null;
    const parts = this.waiting.all.room[at];
    const piece = parts.popFrontIfPiece(it => it.part === this.nextToWrite[1]);
    if (piece === null) return null;
    const old = this.progress;
    this.progress = null;
    return [old!, piece];
  }

  fail(this: Pinned<State>, index: usize, error: Failure): void {
    "use cold";
    const failure = this.failure;
    if (failure === null || index < failure[0]) this.failure = [index, error];
  }
}

const MAX_WAITING_WEIGHT: usize = 64 * PART_LEN;

export class Packing implements Value {
  constructor(
    readonly files: Lasting<Pinned<NewFile>[]>,
    readonly settings: Settings,
    readonly state: Inline<Pinned<GuardedBy<Pinned<State>, State>>>,
  ) {}

  moved(): Packing {
    return new Packing(this.files, this.settings, this.state.moved());
  }

  open(this: Pinned<Packing>, index: usize): Pinned<OpenEntry> {
    const file = this.files[index];
    const opened = file.open();
    let openedPartLives = true;
    try {
      // EPUB and OpenDocument want it at a fixed offset.
      const isSignature = index === 0 && isText(file.name, "mimetype");
      const header = pinned(new Buf());
      try {
        try {
          const directory = isDirectory(file.name);
          new NewEntry(
            file.name,
            /* comment */ NOTHING,
            directory ? EntryKind.Directory : EntryKind.File,
            opened.permissions,
            this.settings.dosTime(opened.modified, this.settings.timeZone),
            !isSignature ? opened.modified : null,
          ).writeHeader(header);
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          throw new ThrownZipErrorError(problemOf(e.error, file.name));
        }
      } catch (e) {
        if (!(e instanceof ThrownZipErrorError)) throw e;
        throw new ThrownErrorFailure(failureFromZipErrorError(e.error));
      }
      const outline = pinned(new Outline(header.moved(), viewSize(inputView(opened.input)), inputParts(opened.input)));
      openedPartLives = false;
      return new OpenEntry(outline, opened.input, isSignature ? { kind: CompressionKind.Store } : this.settings.compression);
    } finally {
      if (openedPartLives) dropInputInput(opened.input);
    }
  }

  runJob(this: Pinned<Packing>, job: Job, scratch: Pinned<Scratch>, shift: Shift): Pinned<Piece> {
    let index: usize;
    let part: u64;
    let entry: Pinned<OpenEntry>;
    let zstd: Gc<Ref<Shrinking>> | null;
    if (job.kind === JobKind.Part) {
      const jobIndex = job.first[0];
      const jobPart = job.first[1];
      const { second: entry2, third: zstd2 } = job;
      index = jobIndex;
      part = jobPart;
      entry = entry2;
      zstd = zstd2;
    } else {
      const jobIndex = job.value;
      const entry2 = this.open(jobIndex);
      let zstd2: Gc<Ref<Shrinking>> | null = null;
      const { size, parts } = entry2.outline;
      if (parts > 1n) {
        const split = pinned(new Split(jobIndex, entry2, /* nextPart */ 1n, /* zstd */ null));
        {
          using made = this.state.lock();
          made.unsynchronizedValue.splits.push(split);
        }
        const compression = entry2.compression;
        if (compression.kind === CompressionKind.Zstd) {
          const level = compression.value;
          zstd2 = boxed(newZstdStream(level, size));
          invite(shift, bitOf(jobIndex + 1 < this.files.length));
        } else {
          invite(shift, usizeOf(parts) - 1);
        }
      }
      index = jobIndex;
      part = 0n;
      entry = entry2;
      zstd = zstd2;
    }
    const done = zipWriteCompress(entry, part, zstd, scratch);
    let kept: Pinned<GuardedBy<Pinned<State>, State>> | null = null;
    try {
      if (zstd !== null) {
        const made = this.state.lock();
        kept = made;
        const all = made.unsynchronizedValue.splits.all();
        let split: Pinned<Split> | null = null;
        for (const item of all) {
          if (item.index === index) {
            split = item;
            break;
          }
        }
        if (split !== null) split.zstd = zstd;
      }
    } finally {
      if (kept !== null) kept.drop();
    }
    const entry2 = entry.outline;
    return new Piece(entry2, part, done);
  }

  /** Whoever finds the output unattended writes what is next in line. Returns what to do next. */
  deliver(this: Pinned<Packing>, index: usize, piece: Pinned<Piece> | ThrownErrorFailure, shift: Shift): Job | null {
    let state = this.state.lock();
    let stateLives = true;
    try {
      let held: true | ThrownErrorFailure;
      try {
        if (piece instanceof ThrownErrorFailure) throw piece;
        if (state.unsynchronizedValue.failure === null) state.unsynchronizedValue.hold(index, piece);
        held = true;
      } catch (e) {
        if (!(e instanceof ThrownErrorFailure)) throw e;
        held = e;
      }
      if (held instanceof ThrownErrorFailure) {
        const error = held.error;
        state.unsynchronizedValue.fail(index, this.files[index].withPath(error));
      }
      while (state.unsynchronizedValue.failure === null) {
        const nextToWrite = state.unsynchronizedValue.takeNextToWrite();
        if (nextToWrite === null) break;
        const [progress, piece] = nextToWrite;
        state.unsynchronizedValue.waitingWeight -= piece.weight();
        let hasRoomAgain: boolean = state.unsynchronizedValue.waitingWeight < 0 + Math.trunc(MAX_WAITING_WEIGHT / 2);
        if (hasRoomAgain) {
          const old = state.unsynchronizedValue.hasTurnedAway;
          state.unsynchronizedValue.hasTurnedAway = false;
          hasRoomAgain = old;
        }
        stateLives = false;
        state.drop();
        if (hasRoomAgain) invite(shift, USIZE_MAX);
        const written = failureOf(() => progress.write(piece), ThrownErrorFailure);
        const isLast = piece.isLast();
        const next = this.state.lock();
        if (stateLives) state.drop();
        state = next;
        stateLives = true;
        state.unsynchronizedValue.progress = progress;
        state.unsynchronizedValue.nextToWrite = [
          state.unsynchronizedValue.nextToWrite[0],
          wrapU64(state.unsynchronizedValue.nextToWrite[1] + 1n),
        ];
        if (isLast) {
          state.unsynchronizedValue.nextToWrite = [state.unsynchronizedValue.nextToWrite[0] + 1, 0n];
          state.unsynchronizedValue.waiting.popFrontVec();
        }
        if (written instanceof ThrownErrorFailure) {
          const error = written.error;
          // Nothing is worth reading any more.
          state.unsynchronizedValue.failure = [0, error];
        }
      }
      if (state.unsynchronizedValue.failure !== null) {
        state.unsynchronizedValue.waiting.all.length = 0;
        state.unsynchronizedValue.waiting.head = 0;
        state.unsynchronizedValue.waitingWeight = 0;
      }
      if (isOver(shift)) return null;
      return state.unsynchronizedValue.nextJob(this.files.length);
    } finally {
      if (stateLives) state.drop();
    }
  }

  run(this: Pinned<Packing>, shift: Shift): void {
    const scratch = Scratch.default();
    const made = this.state.lock();
    let job: Job | null;
    try {
      job = made.unsynchronizedValue.nextJob(this.files.length);
    } finally {
      made.drop();
    }
    let next = job;
    for (;;) {
      const job = next;
      if (job === null) break;
      const job2 = job;
      const index = job2.kind === JobKind.Open ? job2.value : job2.kind === JobKind.Part ? job2.first[0] : unreachable();
      next = this.deliver(
        index,
        caught((): Pinned<Piece> => this.runJob(job, scratch, shift), ThrownErrorFailure),
        shift,
      );
    }
  }
}

export class Scratch implements Value {
  constructor(
    readonly compressor: Inline<Pinned<Compressor>>,
    readonly input: Inline<Pinned<Buf>>,
  ) {}

  static default(): Pinned<Scratch> {
    "use inline";
    return new Scratch(Compressor.default().moved(), new Buf());
  }
}

export function compress(entry: Pinned<OpenEntry>, part: u64, zstd: Gc<Ref<Shrinking>> | null, scratch: Pinned<Scratch>): Compressed {
  const input = inputReadPart(entry.input, part, scratch.input);
  const parts = entry.outline.parts;
  const sum = Sum.of(input);
  const isLast = wrapU64(part + 1n) === parts;
  const bytes = pinned(new Buf());
  const compression = entry.compression;
  let method: u16;
  if (compression.kind === CompressionKind.Deflate && parts > 1n) {
    const level = compression.value;
    viaErrorProblem(() => scratch.compressor.part(input, level, isLast, bytes));
    method = METHOD_DEFLATE;
  } else if (zstd !== null) {
    viaErrorProblem(() => zstdStreamWrite(zstd, input, bytes));
    if (isLast) viaErrorProblem(() => zstdStreamFinish(zstd, bytes));
    method = METHOD_ZSTD;
  } else {
    if (zstd !== null) unreachable();
    const via$errorFailureFromErrorProblem$ThrownErrorProblem2: u16 = viaErrorProblem(() =>
      scratch.compressor.whole(input, compression, bytes),
    );
    method = via$errorFailureFromErrorProblem$ThrownErrorProblem2;
  }
  const entryInput = entry.input;
  let bytes2: ZipWriteBytes;
  if (method === STORE && entryInput.kind === InputKind.Memory) bytes2 = { kind: BytesKind.PartOf, value: entryInput.value };
  else if (method === STORE && entryInput.kind === InputKind.File) bytes2 = { kind: BytesKind.Own, value: pinned(scratch.input.taken()) };
  else bytes2 = { kind: BytesKind.Own, value: bytes };
  return new Compressed(method, sum, bytes2);
}

export function write(files: Lasting<Pinned<NewFile>[]>, settings: Settings, output: Pinned<Output>): Pinned<Output> {
  const count = files.length;
  const packing = pinned(
    new Packing(
      files,
      settings,
      GuardedBy.init<Pinned<State>, State>(
        new State(
          /* nextEntry */ 0,
          /* splits */ new Vec<Pinned<Split>>(),
          /* waiting */ VecDeque.default(),
          /* waitingWeight */ 0,
          /* hasTurnedAway */ false,
          /* nextToWrite */ [0, 0n],
          new Progress(output.moved(), Directory.default().moved(), null),
          /* failure */ null,
        ),
      ).moved(),
    ),
  );
  const packing2 = pinned(workTogetherToPack(packing, Math.trunc(count / FILES_PER_HELPER)));
  const result = packing2.state.getMut();
  const state = pinned(result.moved());
  result.become(State.default());
  const failure = state.failure;
  if (failure !== null) {
    const error = failure[1];
    throw new ThrownErrorFailure(error);
  }
  if (!(state.nextToWrite[0] === count && state.nextToWrite[1] === 0n)) unreachable();
  const progress = state.progress!;
  const progressOutput = pinned(progress.output.moved());
  const directory = pinned(progress.directory.moved());
  const len = progressOutput.len();
  const buffer = pinned(new Buf());
  const lookbehind = minU64(len, u64(DIRECTORY_LOOKBEHIND));
  const inFront = viewReadUpTo(progressOutput.view(), wrapU64(len - lookbehind), lookbehind, buffer);
  const rest = viaErrorProblem(() => directory.finish(len, inFront, NOTHING));
  const padding = immutableIndexOfNotChar(rest, 0) ?? 0;
  progressOutput.append(rest);
  // Names and contents can add up to the header of a tarball, whose checksum does not outlast another bit.
  const firstBlock = viewReadUpTo(progressOutput.view(), 0n, 0x200n, buffer);
  if (!(openMemory(firstBlock, Dialect.General) instanceof ThrownTarErrorError)) {
    const flags = oneByte(firstBlock[6] ^ HINT);
    progressOutput.overwrite(6n, flags);
    progressOutput.overwrite(wrapU64(wrapU64(len + u64(padding)) + 8n), flags);
    Archive.checkEnd(progressOutput.view());
  }
  return progressOutput;
}

const FILES_PER_HELPER: usize = 8;

/** All that it tells is how hard DEFLATE has tried. */
const HINT: u8 = 2;
