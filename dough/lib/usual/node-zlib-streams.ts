import { Context, Mode } from "../../bun/lz/context.ts";
import { ZlibContext } from "../../bun/zlib/context.ts";
import { Buffer } from "./bytes.ts";
import { $isOutOfRange } from "./coded.ts";
import { $optionOfCoder, $ZlibError, $zlibContext } from "./coders.ts";
import { $Done, $setting, $tick, $watchEnd, Transform, TransformCallback } from "./streams.ts";
import { $offThread } from "./timers.ts";

function sizeIn(options): int {
  if ($isDynamic(options)) $leaveClosed("What is asked of this stream is not known");
  const size: number = $setting(options, "chunkSize") ?? 16384;
  if (size < 64) $isOutOfRange("options.chunkSize", ">= 64", size);
  return size === size ? int(Math.floor(size)) : 16384;
}

export abstract class $Coder extends Transform {
  bytesWritten = 0;
  private readonly context: Context;
  private readonly usual: int;
  private readonly last: int;
  private readonly full: int;
  private out: Buffer;
  private at = 0;
  private isBusy = false;
  private next: (() => void) | null = null;
  private readonly marks = new Map<Buffer, int>();

  constructor(context: Context, options, full: int, last: int) {
    const out = Buffer.alloc(sizeIn(options)), usual = $optionOfCoder(options, "flush", 0, context.mostFlush, 0) | 0, final = $optionOfCoder(options, "finishFlush", 0, context.mostFlush, last) | 0;
    $optionOfCoder(options, "maxOutputLength", 1, 4294967296, 1);
    super({
      highWaterMark: $setting(options, "highWaterMark"),
      readableHighWaterMark: $setting(options, "readableHighWaterMark"),
      writableHighWaterMark: $setting(options, "writableHighWaterMark"),
      readableObjectMode: $setting(options, "readableObjectMode"),
      decodeStrings: $setting(options, "decodeStrings"),
      defaultEncoding: $setting(options, "defaultEncoding"),
      allowHalfOpen: $setting(options, "allowHalfOpen"),
      autoDestroy: $setting(options, "autoDestroy"),
      emitClose: $setting(options, "emitClose"),
      signal: $setting(options, "signal"),
    });
    this.out = out;
    this.context = context;
    this.usual = usual;
    this.last = final;
    this.full = full;
  }

  private turn(chunk: Buffer, flush: int, done: TransformCallback): void {
    const { context } = this;
    this.isBusy = true;
    const work = (): void => {
      if (!context.work(chunk.$items, this.out.$items.subarray(this.at), flush | 0)) throw new $ZlibError(context.message, context.errno, context.code);
    };
    $offThread(work).then(() => this.after(chunk, flush, done), e => ((this.isBusy = false), void this.destroy(e)));
  }

  private after(chunk: Buffer, flush: int, done: TransformCallback): void {
    this.isBusy = false;
    if (this.destroyed) return this.context.free(), done();
    const { read, written } = this.context, isFull = this.at + written === this.out.length, rest = chunk.subarray(read);
    this.bytesWritten += read;
    const wantsMore = written === 0 || this.push(this.out.subarray(this.at, (this.at += written)));
    if (this.destroyed) return done();
    if (isFull) (this.out = Buffer.alloc(this.out.length)), (this.at = 0);
    if (!isFull) {
      if (rest.length > 0) this.push(null);
      return done();
    }
    if (wantsMore) this.turn(rest, flush, done);
    else this.next = () => this.turn(rest, flush, done);
  }

  _read(size: number): void {
    const { next } = this;
    this.next = null;
    next?.();
    super._read(size);
  }

  _transform(chunk: unknown, encoding: string, done: TransformCallback): void {
    const bytes = chunk as Buffer;
    this.turn(bytes, this.writableEnded && this.writableLength === bytes.length ? this.last : (this.marks.get(bytes) ?? this.usual), done);
  }

  _flush(done: TransformCallback): void {
    this._transform(Buffer.alloc(0), "", done);
  }

  _final(done: $Done): void {
    done();
  }

  _destroy(e: unknown, done: $Done): void {
    if (!this.isBusy) this.context.free();
    done(e);
  }

  private flushAs(kind: int, done): void {
    if (this.writableFinished) return void (done !== undefined && $tick(() => void done()));
    if (this.writableEnded) return void (done !== undefined && $watchEnd(this, undefined, undefined, () => void done()));
    const mark = Buffer.alloc(0);
    this.marks.set(mark, kind);
    this.write(mark, "", done);
  }

  flush(kind?, done?): void {
    if (typeof kind === "number") this.flushAs(kind, done);
    else this.flushAs(this.full, kind);
  }

  reset(): void {
    check(!this.isBusy && this.context.reset());
  }

  protected $change(level: number, strategy: number, done): void {
    this.flushAs(2, () => void (check((this.context as ZlibContext).change(level | 0, strategy | 0)), this.destroyed || done()));
  }

  close(done?): void {
    if (done !== undefined) $watchEnd(this, undefined, undefined, () => void done());
    this.destroy();
  }
}

abstract class Zlib extends $Coder {
  constructor(mode: Mode, options) {
    super($zlibContext(mode, options), options, 3, 4);
  }

  params(level: number, strategy: number, done): void {
    this.$change(level, strategy, done);
  }
}

export class Deflate extends Zlib {
  constructor(options?) {
    super(Mode.Deflate, options);
  }
}

export function createDeflate(options?): Deflate {
  return new Deflate(options);
}

export class Inflate extends Zlib {
  constructor(options?) {
    super(Mode.Inflate, options);
  }
}

export function createInflate(options?): Inflate {
  return new Inflate(options);
}

export class Gzip extends Zlib {
  constructor(options?) {
    super(Mode.Gzip, options);
  }
}

export function createGzip(options?): Gzip {
  return new Gzip(options);
}

export class Gunzip extends Zlib {
  constructor(options?) {
    super(Mode.Gunzip, options);
  }
}

export function createGunzip(options?): Gunzip {
  return new Gunzip(options);
}

export class DeflateRaw extends Zlib {
  constructor(options?) {
    super(Mode.DeflateRaw, options);
  }
}

export function createDeflateRaw(options?): DeflateRaw {
  return new DeflateRaw(options);
}

export class InflateRaw extends Zlib {
  constructor(options?) {
    super(Mode.InflateRaw, options);
  }
}

export function createInflateRaw(options?): InflateRaw {
  return new InflateRaw(options);
}

export class Unzip extends Zlib {
  constructor(options?) {
    super(Mode.Unzip, options);
  }
}

export function createUnzip(options?): Unzip {
  return new Unzip(options);
}
