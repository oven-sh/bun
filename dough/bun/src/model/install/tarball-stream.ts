"use on demand";
import { countWaiting, holdBody, letGoOfBody, makeRoomForBody } from "../../../rust/bodies.ts";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, startsWith } from "../../../rust/bytes.ts";
import { Hashing } from "../../../rust/calls.ts";
import { Ref } from "../../../rust/core.ts";
import { feedLater, whenFed } from "../../../rust/hashing.ts";
import { nextMultipleOf } from "../../../rust/integers.ts";
import { pinned } from "../../../rust/vec.ts";
import { inflateInPlace } from "../../../rust/zlib.ts";
import { int, u64, wrapU64 } from "dough";
import { InstallErrorErrorKind as ErrorKind, ThrownInstallErrorError } from "../../ahead.ts";
import { dropEntryWriter } from "../../common/members.ts";
import { READ_TAR_TABLE } from "../../common/tables.ts";
import type { InstallErrorError } from "../../install/error.ts";
import { HasherKind } from "../../install/integrity.ts";
import { type Extraction, TarballStream } from "../../install/tarball-stream.ts";
import { Iter } from "../alloc/collections/vec-deque/iter.ts";
import { inflating } from "../tar/gzip.ts";
import { byFirstThread } from "../threading.ts";
import { Batch, threadPoolSchedule } from "../threading/thread-pool.ts";
import { Decoder } from "../../tar/decoder.ts";
import { ThrownTarErrorError } from "../../tar/error.ts";
import { Dialect, Options } from "../../tar/reader.ts";

const STEP: usize = 1 << 20;

function hashing(it: TarballStream): Hashing | null {
  const hasher = it.hasher.hasher;
  switch (hasher.kind) {
    case HasherKind.None:
      return null;
    case HasherKind.Sha1:
      return hasher.value;
    case HasherKind.Sha256:
      return hasher.value;
    case HasherKind.Sha384:
      return hasher.value;
    case HasherKind.Sha512:
      return hasher.value;
  }
}

/** Tasks read `pending` up to `readPos`, so that is never written again. */
export function onChunk(this_: TarballStream | null, chunk: Bytes, isLast: boolean, err: InstallErrorError | null): void {
  const it = this_!;
  const incoming = it.incoming.getMut();
  incoming.bytesReceived += chunk.length;
  countWaiting(chunk.length);
  while (chunk.length !== 0) {
    if (incoming.pending.length === incoming.pending.room.length) {
      const contentLength = it.contentLength;
      const left = contentLength !== null ? Math.max(contentLength - incoming.bytesReceived, 0) + chunk.length : incoming.bytesReceived;
      const next = pinned(new Buf());
      makeRoomForBody(next, Math.min(Math.max(nextMultipleOf(left, 128), 0x4000), STEP));
      const old = pinned(incoming.pending.moved());
      incoming.pending.become(next);
      const full = old.bytes();
      if (it.readPos < full.length) incoming.ready.all.push(full.subarray(it.readPos));
      else letGoOfBody(full);
      it.readPos = 0;
    }
    const at = Math.min(chunk.length, incoming.pending.room.length - incoming.pending.length);
    const some = chunk.subarray(0, at);
    const rest = chunk.subarray(at);
    incoming.pending.add(some);
    chunk = rest;
  }
  incoming.closed ||= isLast;
  incoming.httpErr = err ?? incoming.httpErr;
  if (!incoming.draining) goOn(this_);
}

function goOn(this_: TarballStream | null): void {
  const it = this_!;
  const incoming = it.incoming.getMut();
  const readPos = incoming.pending.length;
  let iterator: Iter<Bytes> = new Iter<Bytes>(incoming.ready.all.all(), incoming.ready.head);
  let sum: usize = 0;
  for (;;) {
    iterator = iterator.withAt(iterator.at + 1);
    const at = iterator.at - 1;
    if (at >= iterator.all.length) break;
    sum += iterator.all[at].length;
  }
  const waiting = sum + readPos - it.readPos;
  incoming.draining = incoming.closed || waiting >= Math.max(TarballStream.drainThreshold(), 8);
  if (!incoming.draining) return;
  if (it.fail !== null || it.extraction.done) {
    const to = hashing(this_!);
    const pass = (part: Bytes): true | null => {
      if (to !== null && this_!.fail === null && part.length !== 0) {
        feedLater(to, part);
        return true;
      }
      return null;
    };
    for (let part = incoming.ready.popFront(); part !== null; part = incoming.ready.popFront()) {
      pass(part);
      letGoOfBody(part);
    }
    const old = it.readPos;
    it.readPos = readPos;
    pass(incoming.pending.room.subarray(old, incoming.pending.length));
    countWaiting(0 - waiting);
    if (!incoming.closed) {
      incoming.draining = false;
      return;
    }
    letGoOfBody(incoming.pending.taken().bytes());
    it.readPos = 0;
    const finish = (): void => {
      TarballStream.scheduleDrain(this_);
    };
    if (to !== null) {
      whenFed(to, finish);
      return;
    }
    finish();
    return;
  }
  const popFront = incoming.ready.popFront();
  let bytes: Bytes;
  if (popFront !== null) {
    bytes = popFront;
  } else {
    const end = incoming.closed ? readPos : int(u64(readPos) & wrapU64(~u64(7)) & 0x7fffffffffffn);
    const old = it.readPos;
    it.readPos = end;
    const part = incoming.pending.room.subarray(old, end);
    holdBody(part);
    bytes = part;
  }
  const fresh = bytes;
  const eof = incoming.closed && incoming.ready.all.length === incoming.ready.head && it.readPos === readPos;
  let part: Bytes;
  if (it.reading.length === 0) {
    part = fresh;
  } else {
    const buffer = pinned(concat(it.reading.bytes(), fresh));
    part = buffer.bytes();
  }
  const part2 = part;
  threadPoolSchedule(
    Batch.of(() => {
      const extraction = this_!.extraction;
      let at: usize = 0;
      const ref = new Ref<Pinned<Decoder> | null>(this_!.decoder);
      const ref2 = new Ref<usize>(at);
      const refAdvance = advance(ref, extraction, part2, ref2, eof);
      this_!.decoder = ref.value;
      at = ref2.value;
      let e: ThrownInstallErrorError;
      let result: InstallErrorError | null;
      if (refAdvance instanceof ThrownInstallErrorError) {
        e = refAdvance;
        result = e.error;
      } else {
        result = null;
      }
      const failure = result;
      if (failure !== null) {
        const old = extraction.out;
        if (old !== null) dropEntryWriter(old);
        extraction.out = null;
      }
      const rest = pinned(Buf.of(part2.subarray(at)));
      byFirstThread((): void => {
        countWaiting(0 - fresh.length);
        letGoOfBody(fresh);
        const it = this_!;
        const httpErr = it.incoming.getMut().httpErr;
        it.reading.become(rest);
        let error: InstallErrorError | null;
        if (failure !== null) {
          const error2 = httpErr !== null ? (failure.kind === ErrorKind.Fail ? httpErr : null) : null;
          error = error2 ?? failure;
        } else {
          error = null;
        }
        it.fail = error;
        goOn(this_);
      });
    }),
  );
  const to = hashing(this_!);
  if (to !== null) feedLater(to, fresh);
}

function advance(
  decoder: Ref<Pinned<Decoder> | null>,
  extraction: Pinned<Extraction>,
  reading: Bytes,
  at: Ref<usize>,
  eof: boolean,
): true | ThrownInstallErrorError {
  if (decoder.value === null) {
    const options = Options.forHost(extraction.npmMode ? Dialect.Npm : Dialect.General);
    const startsWith2 = Decoder.new(options, startsWith(reading, READ_TAR_TABLE));
    if (startsWith2 instanceof ThrownTarErrorError) return new ThrownInstallErrorError({ kind: ErrorKind.Alloc });
    decoder.value = startsWith2;
    const made = decoder.value;
    if (made.layers.length > 0) {
      const layer = made.layers.room[0];
      inflateInPlace(inflating(layer.gzip), layer.out);
    }
  }
  if (extraction.dest === null) {
    const result = extraction.openDestination();
    if (result instanceof ThrownInstallErrorError) return result;
  }
  return extraction.run(decoder.value!, reading, at, eof);
}
