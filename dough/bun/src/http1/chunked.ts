"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, startsWith } from "../../rust/bytes.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { minU64, toDigit, usizeOf } from "../../rust/integers.ts";
import { ch, int, u64, wrapU64 } from "dough";
import { CONTENT, QUOTED_TEXT, TOKEN } from "./byte-sets.ts";
import { Http1ErrorError, ThrownHttp1ErrorError } from "./error.ts";
import { byteSetContains, byteSetPrefixLen } from "../model/highway.ts";

const MAX_SIZE_DIGITS: usize = 16;
const MAX_SIZE_LINE_LEN: usize = 16 * 0x400;

const MAX_TRAILERS_LEN: u64 = 0x10000n; // 64n * 0x400n

const AFTER_ALL_DATA: Bytes = bytesOf("\r\n0\r\n\r\n");

function stateCmp(self: State, other: State): int {
  return orderOf(self, other);
}

/** What the next byte belongs to, in the order of the message. */
const enum State {
  Size,
  Extension,
  QuotedExtension,
  EscapedExtension,
  SizeLf,
  Data,
  DataCr,
  DataLf,
  TrailerStart,
  TrailerName,
  TrailerValue,
  TrailerLf,
  LastLf,
  Done,
}

const enum Stop {
  Invalid,
  Short,
}

/** Decodes a chunked body (RFC 9112 §7.1) read by read, dropping extensions and trailers. */
export class ChunkedDecoder implements Value {
  constructor(
    readonly state: State,
    /** Of the chunk size line so far. */
    readonly lineLen: usize,
    /** Of the chunk's data, or of `MAX_TRAILERS_LEN` after the last chunk. */
    readonly remaining: u64,
  ) {}

  withState(value: State): ChunkedDecoder {
    "use inline";
    return new ChunkedDecoder(value, this.lineLen, this.remaining);
  }

  withLineLen(value: usize): ChunkedDecoder {
    "use inline";
    return new ChunkedDecoder(this.state, value, this.remaining);
  }

  withRemaining(value: u64): ChunkedDecoder {
    "use inline";
    return new ChunkedDecoder(this.state, this.lineLen, value);
  }

  static default(): ChunkedDecoder {
    return new ChunkedDecoder(State.Size, 0, 0n);
  }

  /** Whether the last chunk has arrived. */
  hasWholeBody(): boolean {
    return stateCmp(this.state, State.TrailerStart) >= 0;
  }

  isInExtension(): boolean {
    "use inline";
    return stateCmp(State.Size, this.state) < 0 && stateCmp(this.state, State.SizeLf) < 0;
  }
}

/** Appends the data in `input` to `body`. Once the message has ended, returns what is left. */
export function chunkedDecoderDecode(self: Ref<ChunkedDecoder>, input: Bytes, body: Pinned<Buf>): Bytes | null {
  const capacity = body.length + input.length;
  while (!self.value.hasWholeBody()) {
    let step: Bytes | ThrownChunkedStop;
    if (self.value.isInExtension()) {
      try {
        step = chunkedDecoderSkipExtension(self, input);
      } catch (e) {
        if (!(e instanceof ThrownChunkedStop)) throw e;
        step = e;
      }
    } else {
      // A copy stays in registers.
      let copy_ = self.value;
      let step2: Bytes | ThrownChunkedStop;
      try {
        const ref = new Ref<ChunkedDecoder>(copy_);
        try {
          step2 = chunkedDecoderDecodeChunks(ref, input, body, capacity);
        } finally {
          copy_ = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownChunkedStop)) throw e;
        step2 = e;
      }
      self.value = copy_;
      step = step2;
    }
    if (!(step instanceof ThrownChunkedStop)) {
      input = step;
    } else {
      if (step instanceof ThrownChunkedStop && step.error === Stop.Short) return null;
      throw new ThrownHttp1ErrorError(Http1ErrorError.MalformedChunk);
    }
  }
  // A shortcut: few messages have trailers.
  const state = self.value.state;
  if (state === State.TrailerStart && input.length >= 2 && input[0] === 13 && input[1] === 10) {
    const rest = input.subarray(2);
    self.value = self.value.withState(State.Done);
    return rest;
  }
  return chunkedDecoderSkipTrailers(self, input);
}

/** Up to an extension or the trailer section. */
function chunkedDecoderDecodeChunks(self: Ref<ChunkedDecoder>, input: Bytes, body: Pinned<Buf>, capacity: usize): Bytes {
  "use inline";
  for (;;) {
    if (self.value.state === State.Size) {
      input = chunkedDecoderParseSize(self, input);
      if (self.value.isInExtension()) return input;
    }
    if (self.value.state === State.SizeLf) {
      input = expect(10, input);
      if (self.value.remaining === 0n) {
        self.value = self.value.withRemaining(MAX_TRAILERS_LEN);
        self.value = self.value.withState(State.TrailerStart);
        return input;
      }
      self.value = self.value.withState(State.Data);
    }
    if (self.value.state === State.Data) {
      self.value = self.value.withLineLen(0);
      const len = usizeOf(self.value.remaining);
      if (len > input.length) {
        append(body, input, capacity);
        self.value = self.value.withRemaining(wrapU64(self.value.remaining - u64(input.length)));
        throw new ThrownChunkedStop(Stop.Short);
      }
      const data = input.subarray(0, len);
      const rest = input.subarray(len);
      if (body.room.length === 0 && startsWith(AFTER_ALL_DATA, rest)) {
        // No more data in this read, so it needs no more room.
        body.become(Buf.of(data));
      } else {
        done3: {
          if (input.length >= 16) {
            const block = input.subarray(0, 16);
            if (len <= 16) {
              // A copy of a fixed size needs no call.
              const end = body.length + len;
              append(body, block, capacity);
              body.truncate(end);
              break done3;
            }
          }
          append(body, data, capacity);
        }
      }
      input = rest;
      self.value = self.value.withRemaining(0n);
      self.value = self.value.withState(State.DataCr);
    }
    if (self.value.state === State.DataCr) {
      input = expect(13, input);
      self.value = self.value.withState(State.DataLf);
    }
    input = expect(10, input);
    self.value = self.value.withState(State.Size);
  }
}

function chunkedDecoderParseSize(self: Ref<ChunkedDecoder>, input: Bytes): Bytes {
  "use inline";
  for (;;) {
    if (input.length === 0) throw new ThrownChunkedStop(Stop.Short);
    const rest = input.subarray(1);
    const byte = input[0];
    input = rest;
    const digit = toDigit(byte, 16);
    if (digit === null) {
      if (self.value.lineLen === 0) throw new ThrownChunkedStop(Stop.Invalid);
      let state: State;
      if (byte === 13) state = State.SizeLf;
      else if (byte === ch(";")) state = State.Extension;
      else throw new ThrownChunkedStop(Stop.Invalid);
      self.value = self.value.withState(state);
      return input;
    }
    if (self.value.lineLen === MAX_SIZE_DIGITS) throw new ThrownChunkedStop(Stop.Invalid);
    self.value = self.value.withLineLen(self.value.lineLen + 1);
    self.value = self.value.withRemaining(wrapU64(self.value.remaining << 4n) | u64(digit));
  }
}

function chunkedDecoderSkipExtension(self: Ref<ChunkedDecoder>, input: Bytes): Bytes {
  "use noinline";
  for (;;) {
    const plain = self.value.state === State.EscapedExtension ? 0 : byteSetPrefixLen(QUOTED_TEXT, input);
    self.value = self.value.withLineLen(self.value.lineLen + plain);
    if (self.value.lineLen > MAX_SIZE_LINE_LEN) throw new ThrownChunkedStop(Stop.Invalid);
    if (!(plain <= input.length && input.length - plain >= 1)) throw new ThrownChunkedStop(Stop.Short);
    const byte = input[plain];
    const rest = input.subarray(plain + 1);
    input = rest;
    const state = self.value.state;
    if (state === State.Extension && byte === 13) {
      self.value = self.value.withState(State.SizeLf);
      return input;
    }
    if (!byteSetContains(CONTENT, byte)) throw new ThrownChunkedStop(Stop.Invalid);
    self.value = self.value.withState(
      (state === State.Extension && byte === ch('"')) || state === State.EscapedExtension
        ? State.QuotedExtension
        : state === State.QuotedExtension && byte === ch("\\")
          ? State.EscapedExtension
          : State.Extension,
    );
    self.value = self.value.withLineLen(self.value.lineLen + 1);
  }
}

/** The body is whole by now, so a byte that cannot be part of the section ends the message. */
function chunkedDecoderSkipTrailers(self: Ref<ChunkedDecoder>, input: Bytes): Bytes | null {
  "use noinline";
  while (self.value.state !== State.Done) {
    if (input.length === 0) return null;
    const rest = input.subarray(1);
    const byte = input[0];
    const state = self.value.state as State;
    let lhs: State;
    let lhs2: Bytes;
    matched: {
      switch (state) {
        case State.TrailerStart:
          if (byte === 13) {
            lhs = State.LastLf;
            lhs2 = rest;
            break matched;
          }
          break;
        case State.TrailerName:
          if (byte === ch(":")) {
            lhs = State.TrailerValue;
            lhs2 = rest;
            break matched;
          }
          break;
        case State.TrailerValue:
          if (byte === 13) {
            lhs = State.TrailerLf;
            lhs2 = rest;
            break matched;
          }
          break;
        case State.TrailerLf:
          if (byte === 10) {
            lhs = State.TrailerStart;
            lhs2 = rest;
            break matched;
          }
          lhs = State.Done;
          lhs2 = input;
          break matched;
        case State.LastLf:
          if (byte === 10) {
            lhs = State.Done;
            lhs2 = rest;
            break matched;
          }
          lhs = State.Done;
          lhs2 = input;
          break matched;
      }
      let len: usize;
      let state2: State;
      if ((state as State) === State.TrailerValue) {
        len = byteSetPrefixLen(CONTENT, input);
        state2 = state;
      } else {
        len = byteSetPrefixLen(TOKEN, input);
        state2 = State.TrailerName;
      }
      const len2 = minU64(self.value.remaining, u64(len));
      self.value = self.value.withRemaining(wrapU64(self.value.remaining - len2));
      const state3 = len2 === 0n ? State.Done : state2;
      const from = int(len2);
      lhs = state3;
      lhs2 = from <= input.length ? input.subarray(from) : NOTHING;
    }
    self.value = self.value.withState(lhs);
    input = lhs2;
  }
  return input;
}

/** Grows `body` once per read. */
function append(body: Pinned<Buf>, data: Bytes, capacity: usize): void {
  "use inline";
  if (body.room.length - body.length < data.length) body.reserve(capacity - body.length);
  body.add(data);
}

function expect(expected: u8, input: Bytes): Bytes {
  if (input.length === 0) throw new ThrownChunkedStop(Stop.Short);
  if (input.length >= 1) {
    const byte = input[0];
    const rest = input.subarray(1);
    if (byte === expected) return rest;
  }
  throw new ThrownChunkedStop(Stop.Invalid);
}

class ThrownChunkedStop {
  constructor(readonly error: Stop) {}
}
