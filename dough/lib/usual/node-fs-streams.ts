import * as fs from "../node-fs.ts";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError, $isOutOfRange } from "./coded.ts";
import { FileHandle } from "./node-fs-promises.ts";
import { $pathFrom, openSync } from "./node-fs.ts";
import { $Done, $listener, $Listener, $setting, $tick, $watchEnd, addAbortSignal, Readable, Stream, Writable } from "./streams.ts";
import { $offThread } from "./timers.ts";

/** What both kinds have */
class File {
  readonly path: string | undefined;
  private isBusy = false;
  private waiting: (() => void) | null = null;

  constructor(
    path: string | undefined,
    public fd: i32 | null,
    private readonly flags: string,
    private readonly mode: number,
    private readonly handle: FileHandle | null,
  ) {
    this.path = fd === null ? path : undefined;
  }

  open(stream: Stream, done: $Done): void {
    if (this.fd !== null) return done();
    $offThread(() => openSync(this.path!, this.flags, this.mode)).then(fd => {
      this.fd = fd;
      done();
      stream.emit("open", fd);
      stream.emit("ready");
    }, done);
  }

  shut(e: unknown, done: $Done): void {
    const { fd } = this;
    if (this.isBusy) return void (this.waiting = () => this.shut(e, done));
    if (fd === null) return done(e);
    this.fd = null;
    (this.handle?.close() ?? $offThread(() => fs.closeSync(fd))).then(() => done(e), done);
  }

  work(run: Own<() => int>, done: Own<(e: unknown, count: int) => void>): void {
    const after = (e: unknown, count: int): void => {
      const { waiting } = this;
      this.isBusy = false;
      this.waiting = null;
      waiting?.();
      done(e, count);
    };
    this.isBusy = true;
    $offThread(run).then(count => after(null, count), e => after(e, 0));
  }
}

function fileFor(path, options, flags: string, handle?): File {
  if ($isDynamic(options) || (options != null && typeof options !== "string" && "fs" in options)) $leaveClosed("What is asked of this stream is not known");
  const fd = handle ?? $setting(options, "fd") ?? null;
  if ($fits<FileHandle>(fd)) return new File(undefined, fd.fd, flags, 0, fd);
  return new File(fd === null ? $pathFrom(path, "of type string or URL") : undefined, fd, $setting(options, "flags") || flags, $setting(options, "mode") || 0o666, null);
}

function settingsOf(options) {
  const encoding = typeof options === "string" ? options : $setting(options, "encoding");
  if (encoding && encoding !== "buffer" && !Buffer.isEncoding(encoding)) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'encoding' is invalid encoding. Received '" + encoding + "'");
  return { encoding, highWaterMark: $setting(options, "highWaterMark"), autoDestroy: $setting(options, "autoClose") ?? true, emitClose: $setting(options, "emitClose") };
}

function placeAt(given: number | undefined, name: string): int | null {
  if (given === undefined) return null;
  if (!Number.isInteger(given)) $isOutOfRange(name, "an integer", given);
  if (given < 0 || given > Number.MAX_SAFE_INTEGER) $isOutOfRange(name, ">= 0 && <= " + Number.MAX_SAFE_INTEGER, given);
  return int(given);
}

function heed(options, stream: Stream): void {
  const signal = $setting(options, "signal");
  if (signal !== undefined) addAbortSignal(signal, stream);
}

export class ReadStream extends Readable {
  bytesRead = 0;
  private readonly file: File;
  private readonly last: number;
  private at: int | null;

  constructor(path, options?, $handle?) {
    const file = fileFor(path, options, "r", $handle), settings = settingsOf(options), from = placeAt($setting(options, "start"), "start"), end: number | undefined = $setting(options, "end");
    const last = end === Infinity ? end : (placeAt(end, "end") ?? Infinity);
    if (from !== null && from > last) $isOutOfRange("start", '<= "end" (here: ' + last + ")", from);
    super(settings);
    this.file = file;
    this.at = from;
    this.last = last;
    heed(options, this);
  }

  get path(): string | undefined {
    return this.file.path;
  }

  get fd(): i32 | null {
    return this.file.fd;
  }

  get pending(): boolean {
    return this.file.fd === null;
  }

  _construct(done: $Done): void {
    this.file.open(this, done);
  }

  _destroy(e: unknown, done: $Done): void {
    this.file.shut(e, done);
  }

  _read(size: number): void {
    const most = Math.trunc(Math.min(this.last - (this.at ?? this.bytesRead) + 1, size));
    if (most <= 0) return void this.push(null);
    const into = Buffer.alloc(most);
    this.file.work(
      () => fs.readSync(this.file.fd!, into.$items, 0, most, this.at),
      (e, count) => {
        if (this.destroyed) return;
        if (e) return void this.destroy(e);
        if (count === 0) return void this.push(null);
        if (this.at !== null) this.at += count;
        this.bytesRead += count;
        this.push(count === most ? into : into.subarray(0, count));
      },
    );
  }

  close(done?): void {
    if (done !== undefined) $watchEnd(this, undefined, undefined, e => void $calledWith(done, e, (i: int) => undefined, 1));
    this.destroy();
  }
}

export class WriteStream extends Writable {
  bytesWritten = 0;
  private readonly file: File;
  private at: int | null;

  constructor(path, options?, $handle?) {
    const file = fileFor(path, options, "w", $handle), settings = settingsOf(options), from = placeAt($setting(options, "start"), "start");
    super(settings);
    this.file = file;
    this.at = from;
    if (settings.encoding) this.setDefaultEncoding(settings.encoding);
    heed(options, this);
  }

  get path(): string | undefined {
    return this.file.path;
  }

  get fd(): i32 | null {
    return this.file.fd;
  }

  get pending(): boolean {
    return this.file.fd === null;
  }

  _construct(done: $Done): void {
    this.file.open(this, done);
  }

  _destroy(e: unknown, done: $Done): void {
    this.file.shut(e, done);
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    const bytes = chunk as Buffer, from = this.at;
    if (from !== null) this.at = from + bytes.length;
    const all = (): int => {
      for (let at = 0; at < bytes.length; ) at += fs.writeSync(this.file.fd!, bytes.$items, at, bytes.length - at, from === null ? null : from + at);
      return bytes.length;
    };
    this.file.work(all, (e, count) => ((this.bytesWritten += count), done(e)));
  }

  _writev(chunks, done: $Done): void {
    this._write(Buffer.concat(chunks.map(it => it.chunk as Buffer)), "buffer", done);
  }

  close(done?): void {
    const destroy = $listener(() => void this.destroy());
    if (done !== undefined && this.closed) return $tick(() => void done());
    if (done !== undefined) this.on("close", done);
    if (!this.$destroysItself) this.on("finish", destroy);
    this.end();
  }
}

export function createReadStream(path, options?): ReadStream {
  return new ReadStream(path, options);
}

export function createWriteStream(path, options?): WriteStream {
  return new WriteStream(path, options);
}
