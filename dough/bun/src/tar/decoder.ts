"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { usizeOf } from "../../rust/integers.ts";
import { saturatingMulUsize } from "../../rust/rare.ts";
import { Records } from "../../rust/records.ts";
import { pinned } from "../../rust/vec.ts";
import { i64, subarray, wrapU64 } from "dough";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { LayerNew } from "../model/tar/decoder.ts";
import { decode } from "../model/tar/gzip.ts";
import { ErrorKind, type TarErrorError, ThrownTarErrorError } from "./error.ts";
import { type Decoder as TarGzipDecoder, Progress, startsLikeHeader } from "./gzip.ts";
import { vecWrite } from "./output.ts";
import { Dialect, type Entry, type Event, EventKind, type Options, type Poll, PollKind, Reader, pollEvent } from "./reader.ts";

const BLOCK: usize = 64 * 0x400;
const MAX_LAYERS: usize = 24;
const MIB: usize = 0x400 * 0x400;

/** Where a layer's next block goes. */
const enum Place {
  InsteadOfTheLast,
  BehindTheLast,
}

export class Layer implements Value {
  constructor(
    readonly gzip: Inline<Pinned<TarGzipDecoder>>,
    readonly out: Inline<Pinned<Buf>>,
    public pos: usize,
    public done: boolean,
  ) {}

  moved(): Layer {
    return new Layer(this.gzip.moved(), this.out.moved(), this.pos, this.done);
  }

  become(this: Pinned<Layer>, other: Layer): void {
    this.gzip.become(other.gzip);
    this.out.become(other.out);
    this.pos = other.pos;
    this.done = other.done;
  }

  unread(this: Pinned<Layer>): Bytes {
    "use inline";
    return this.pos <= this.out.length ? cut(this.out.room, this.pos, this.out.length) : NOTHING;
  }
}

/** Takes compressed or plain bytes as they come and gives tar events back. */
export class Decoder implements Value {
  constructor(
    /** The first one reads the caller's input, and each next one the output of the one before. */
    readonly layers: Inline<Pinned<Records<Layer>>>,
    readonly tar: Inline<Pinned<Reader>>,
    /** What the layers behind the first have put out, and may. */
    public innerOutput: usize,
    public innerOutputLimit: usize,
  ) {}

  moved(): Decoder {
    return new Decoder(this.layers.moved(), this.tar.moved(), this.innerOutput, this.innerOutputLimit);
  }

  /** Nothing is detected, so this works however little of the input is there yet. */
  static new(options: Options, gzip: boolean): Pinned<Decoder> | ThrownTarErrorError {
    const layers = pinned(new Records<Layer>());
    if (gzip) {
      const result = LayerNew(options.dialect);
      if (result instanceof ThrownTarErrorError) return result;
      layers.push(result);
    }
    return new Decoder(layers.moved(), /* tar */ Reader.new(options), /* innerOutput */ 0, /* innerOutputLimit */ USIZE_MAX);
  }

  entry(this: Pinned<Decoder>): Pinned<Entry> {
    return this.tar.entry;
  }

  /** See `Reader.skippedHeader`. */
  skippedHeader(this: Pinned<Decoder>): boolean {
    return this.tar.skippedHeader;
  }

  /** See `Reader.skipEntry`. */
  skipEntry(this: Pinned<Decoder>): void {
    "use inline";
    this.tar.skipEntry();
  }

  /** Gives layer `index` a full block, dropped whole if it fails. `false`: no output for want of input. */
  refill(this: Pinned<Decoder>, index: usize, input: Bytes, eof: boolean, place: Place): [usize, boolean] | ThrownTarErrorError {
    let usedTotal: usize = 0;
    if (index >= this.layers.length) return [0, true];
    const layer = this.layers.room[index];
    if (place === Place.InsteadOfTheLast) {
      layer.out.length = 0;
      layer.pos = 0;
    }
    const start = layer.out.length;
    for (;;) {
      const below = subarray(this.layers.room, 0, index);
      const rest = subarray(this.layers.room, index, this.layers.length);
      if (rest.length === 0) return [usedTotal, true];
      const layer = rest[0];
      let source: Bytes;
      let sourceEof: boolean;
      if (below.length > 0) {
        const lower = below[below.length - 1];
        source = lower.unread();
        sourceEof = lower.done;
      } else {
        source = usedTotal <= input.length ? cut(input, usedTotal) : NOTHING;
        sourceEof = eof;
      }
      const before = layer.out.length;
      let decoded = decode(layer.gzip, source, sourceEof, layer.out, saturatingAddUsize(start, BLOCK));
      if (index > 0) {
        const produced = Math.max(layer.out.length - before, 0);
        this.innerOutput = saturatingAddUsize(this.innerOutput, produced);
        if (this.innerOutput > this.innerOutputLimit) {
          decoded = new ThrownTarErrorError({ kind: ErrorKind.InnerLayersTooLarge, limit: this.innerOutputLimit });
        }
      }
      if (decoded instanceof ThrownTarErrorError) {
        const error = decoded.error;
        layer.out.truncate(start);
        return new ThrownTarErrorError(error);
      }
      const [used, progress] = decoded;
      const last = below.length - 1;
      if (below.length > 0) {
        const lower = below[last];
        lower.pos = saturatingAddUsize(lower.pos, used);
      } else {
        usedTotal = saturatingAddUsize(usedTotal, used);
      }
      switch (progress) {
        case Progress.Done:
          layer.done = true;
          return [usedTotal, true];
        case Progress.OutputFull:
          return [usedTotal, true];
        default:
          break;
      }
      const hasOutput = layer.out.length > start;
      if (index < 1) return [usedTotal, hasOutput];
      const lower = index - 1;
      const rest2 = usedTotal <= input.length ? cut(input, usedTotal) : NOTHING;
      const refillSource = this.refillSource(lower, rest2, eof, Place.InsteadOfTheLast);
      if (refillSource instanceof ThrownTarErrorError) return refillSource;
      usedTotal = saturatingAddUsize(usedTotal, refillSource);
    }
  }

  /** To its reader a layer that fails where libarchive's did has ended: an error inside a member, nothing between two. */
  refillSource(this: Pinned<Decoder>, index: usize, input: Bytes, eof: boolean, place: Place): usize | ThrownTarErrorError {
    const result = this.refill(index, input, eof, place);
    if (!(result instanceof ThrownTarErrorError)) {
      const used = result[0];
      return used;
    }
    if (
      result instanceof ThrownTarErrorError &&
      (result.error.kind === ErrorKind.Alloc ||
        result.error.kind === ErrorKind.InnerLayersTooLarge ||
        result.error.kind === ErrorKind.GzipHeaderMismatch)
    ) {
      const error: TarErrorError = result.error;
      return new ThrownTarErrorError(error);
    }
    if (index < this.layers.length) {
      const layer = this.layers.room[index];
      layer.done = true;
    }
    return 0;
  }

  /** If layer `index`, which is new, does not start with a header, none of its source counts as read. */
  readFirstHeader(this: Pinned<Decoder>, index: usize, input: Bytes): [usize, boolean] | ThrownTarErrorError {
    let usedTotal: usize = 0;
    let headerLen: usize = 0;
    for (;;) {
      const below = subarray(this.layers.room, 0, index);
      const rest = subarray(this.layers.room, index, this.layers.length);
      if (rest.length === 0) return [usedTotal, false];
      const layer = rest[0];
      let source: Bytes;
      let sourceEof: boolean;
      if (below.length > 0) {
        const lower = below[below.length - 1];
        source = lower.unread();
        sourceEof = lower.done;
      } else {
        source = input;
        sourceEof = true;
      }
      const source2 = headerLen <= source.length ? cut(source, headerLen) : NOTHING;
      const result = decode(layer.gzip, source2, sourceEof, layer.out, 0);
      if (result instanceof ThrownTarErrorError) return result;
      const [used, progress] = result;
      headerLen = saturatingAddUsize(headerLen, used);
      switch (progress) {
        case Progress.Done:
          return [usedTotal, false];
        case Progress.OutputFull: {
          const last = below.length - 1;
          if (below.length > 0) {
            const lower = below[last];
            lower.pos = saturatingAddUsize(lower.pos, headerLen);
          } else {
            usedTotal = headerLen;
          }
          return [usedTotal, true];
        }
        default:
          break;
      }
      if (index < 1) return [usedTotal, false];
      const lower = index - 1;
      const rest2 = usedTotal <= input.length ? cut(input, usedTotal) : NOTHING;
      const refillSource = this.refillSource(lower, rest2, true, Place.BehindTheLast);
      if (refillSource instanceof ThrownTarErrorError) return refillSource;
      usedTotal = saturatingAddUsize(usedTotal, refillSource);
    }
  }

  /** Like `Reader.next`, with `input` being what the outermost layer reads. */
  next(this: Pinned<Decoder>, input: Bytes, eof: boolean): [usize, Event] | ThrownTarErrorError {
    if (this.layers.length < 1) {
      const result = this.tar.next(input, eof);
      if (result instanceof ThrownTarErrorError) return result;
      return result;
    }
    const top = this.layers.length - 1;
    let usedTotal: usize = 0;
    let poll: Poll;
    outer: for (;;) {
      if (top >= this.layers.length) {
        poll = { kind: PollKind.EndOfArchive };
        break;
      }
      const layer = this.layers.room[top];
      const base = layer.pos;
      const result = this.tar.poll(layer.unread(), layer.done);
      if (result instanceof ThrownTarErrorError) return result;
      const [used, poll2] = result;
      layer.pos = saturatingAddUsize(layer.pos, used);
      matched: {
        switch (poll2.kind) {
          case PollKind.NeedInput:
            break matched;
          case PollKind.Data: {
            const { offset, start, len } = poll2;
            poll = { kind: PollKind.Data, offset, start: saturatingAddUsize(base, start), len };
            break outer;
          }
          case PollKind.EndOfArchive:
            if (layer.gzip.leftDataForNpm() && !this.tar.foundEndMarker()) {
              return new ThrownTarErrorError({ kind: ErrorKind.DataBehindGzip });
            }
            break;
        }
        poll = poll2;
        break;
      }
      const result2 = this.refill(top, usedTotal <= input.length ? cut(input, usedTotal) : NOTHING, eof, Place.InsteadOfTheLast);
      if (result2 instanceof ThrownTarErrorError) return result2;
      const [used2, ready] = result2;
      usedTotal = saturatingAddUsize(usedTotal, used2);
      if (!ready) {
        poll = { kind: PollKind.NeedInput };
        break;
      }
    }
    const decoded = top < this.layers.length ? this.layers.room[top].out.bytes() : OF_TEXT_TABLE;
    return [usedTotal, pollEvent(poll, this.tar.entry, decoded)];
  }
}

/** Reads an archive that is all in memory, and works out by itself how it is wrapped. */
export class MemoryDecoder implements Value {
  constructor(
    readonly data: Bytes,
    public pos: usize,
    readonly decoder: Inline<Pinned<Decoder>>,
    /** Zeros that `readData` has written for holes. */
    public holes: usize,
  ) {}

  moved(): MemoryDecoder {
    return new MemoryDecoder(this.data, this.pos, this.decoder.moved(), this.holes);
  }

  /** Fails for what is not an archive, and if the first block of a gzip layer does not decompress. */
  static new(data: Bytes, options: Options): Pinned<MemoryDecoder> | ThrownTarErrorError {
    const result = Decoder.new(options, false);
    if (result instanceof ThrownTarErrorError) return result;
    const this_ = pinned(new MemoryDecoder(data, /* pos */ 0, /* decoder */ result.moved(), /* holes */ 0));
    this_.decoder.innerOutputLimit = innerOutputLimit(data);
    const maxLayers = options.dialect === Dialect.General ? MAX_LAYERS : 1;
    for (;;) {
      const rest = this_.pos <= data.length ? cut(data, this_.pos) : NOTHING;
      const layers = this_.decoder.layers;
      if (!startsLikeHeader(layers.length > 0 ? layers.room[layers.length - 1].unread() : rest)) break;
      const result = LayerNew(options.dialect);
      if (result instanceof ThrownTarErrorError) return result;
      layers.push(result);
      const top = Math.max(layers.length - 1, 0);
      const firstHeader = this_.decoder.readFirstHeader(top, rest);
      if (firstHeader instanceof ThrownTarErrorError) return firstHeader;
      const [used, isGzip] = firstHeader;
      this_.pos = saturatingAddUsize(this_.pos, used);
      if (!isGzip) {
        this_.decoder.layers.length > 0 ? pinned(this_.decoder.layers.pop()) : null;
        break;
      }
      if (top >= maxLayers) return new ThrownTarErrorError({ kind: ErrorKind.TooManyLayers });
      const rest2 = this_.pos <= data.length ? cut(data, this_.pos) : NOTHING;
      const refill = this_.decoder.refill(top, rest2, true, Place.InsteadOfTheLast);
      if (refill instanceof ThrownTarErrorError) return refill;
      const refillUsed = refill[0];
      this_.pos = saturatingAddUsize(this_.pos, refillUsed);
    }
    const last = this_.decoder.layers.length - 1;
    if (this_.decoder.layers.length === 0) {
      const pos = this_.decoder.tar.detect(data);
      if (pos instanceof ThrownTarErrorError) return pos;
      this_.pos = pos;
    } else {
      const layer = this_.decoder.layers.room[last];
      const pos = this_.decoder.tar.detect(layer.unread());
      if (pos instanceof ThrownTarErrorError) return pos;
      layer.pos = pos;
    }
    return this_;
  }

  entry(this: Pinned<MemoryDecoder>): Pinned<Entry> {
    return this.decoder.entry();
  }

  skippedHeader(this: Pinned<MemoryDecoder>): boolean {
    return this.decoder.skippedHeader();
  }

  skipEntry(this: Pinned<MemoryDecoder>): void {
    "use inline";
    this.decoder.skipEntry();
  }

  /** Skips what is left of the current entry. `null` at the end of the archive. */
  nextEntry(this: Pinned<MemoryDecoder>): Pinned<Entry> | null | ThrownTarErrorError {
    this.skipEntry();
    outer: for (;;) {
      const result = this.next();
      if (result instanceof ThrownTarErrorError) return result;
      switch (result.kind) {
        case EventKind.Entry:
          break outer;
        case EventKind.EndOfArchive:
          return null;
        case EventKind.NeedInput:
        case EventKind.Data:
        case EventKind.EndOfEntry:
          break;
      }
    }
    return this.entry();
  }

  /** Appends at most `size` bytes of the current entry's contents. Holes read as zeros. */
  readData(this: Pinned<MemoryDecoder>, size: usize, out: Pinned<Buf>): true | ThrownTarErrorError {
    const start = out.length;
    const limit = holesLimit(this.data);
    const zerosUpTo = (out: Pinned<Buf>, holes: Ref<usize>, offset: i64): true | ThrownTarErrorError => {
      const have = Math.max(out.length - start, 0);
      if (!(offset >= 0n)) return new ThrownTarErrorError({ kind: ErrorKind.OutOfOrderSparse });
      const offset2 = usizeOf(wrapU64(offset));
      if (offset2 < have) return new ThrownTarErrorError({ kind: ErrorKind.OutOfOrderSparse });
      const zeros = Math.max(Math.min(offset2, size) - have, 0);
      holes.value = saturatingAddUsize(holes.value, zeros);
      if (holes.value > limit) return new ThrownTarErrorError({ kind: ErrorKind.HolesTooLarge, limit });
      out.reserve(zeros);
      out.resize(saturatingAddUsize(out.length, zeros), 0);
      return true;
    };
    outer: while (Math.max(out.length - start, 0) < size) {
      const ref = new Ref<usize>(this.pos);
      const result = next(this.decoder, this.data, ref);
      this.pos = ref.value;
      if (result instanceof ThrownTarErrorError) return result;
      switch (result.kind) {
        case EventKind.Data: {
          const offset = result.offset;
          const bytes = result.bytes;
          const ref = new Ref<usize>(this.holes);
          const zerosUp = zerosUpTo(out, ref, offset);
          this.holes = ref.value;
          if (zerosUp instanceof ThrownTarErrorError) return zerosUp;
          const to = Math.min(Math.max(size - Math.max(out.length - start, 0), 0), bytes.length);
          const bytes2 = to <= bytes.length ? cut(bytes, 0, to) : NOTHING;
          const outWrite = vecWrite(out, bytes2);
          if (outWrite instanceof ThrownTarErrorError) return outWrite;
          break;
        }
        case EventKind.EndOfEntry: {
          const end = result.size;
          const ref = new Ref<usize>(this.holes);
          const zerosUp = zerosUpTo(out, ref, end);
          this.holes = ref.value;
          if (zerosUp instanceof ThrownTarErrorError) return zerosUp;
          break outer;
        }
        case EventKind.NeedInput:
        case EventKind.Entry:
        case EventKind.EndOfArchive:
          break outer;
      }
    }
    return true;
  }

  /** Never returns `Event.NeedInput`. */
  next(this: Pinned<MemoryDecoder>): Event | ThrownTarErrorError {
    "use inline";
    const ref = new Ref<usize>(this.pos);
    const result = next(this.decoder, this.data, ref);
    this.pos = ref.value;
    if (result instanceof ThrownTarErrorError) return result;
    return result;
  }
}

/** A sparse map of a few bytes declares up to 2^60 zeros. Held to what gzip can make of the same input, about 1,000 times. */
function holesLimit(archive: Bytes): usize {
  "use inline";
  return Math.min(Math.max(saturatingMulUsize(archive.length, 0x400), 64 * MIB), 0x400 * MIB);
}

/** Every layer multiplies the size. Held to what one layer can make of the input: 258 bytes of 2 bits. */
function innerOutputLimit(archive: Bytes): usize {
  "use inline";
  return Math.max(saturatingMulUsize(archive.length, 0x408), 64 * MIB);
}

function next(decoder: Pinned<Decoder>, data: Bytes, pos: Ref<usize>): Event | ThrownTarErrorError {
  const result = decoder.next(pos.value <= data.length ? cut(data, pos.value) : NOTHING, true);
  if (result instanceof ThrownTarErrorError) return result;
  const [used, event] = result;
  pos.value = saturatingAddUsize(pos.value, used);
  return event;
}
