import { byExtension, OTHER } from "../../bun/http/mime.ts";
import * as fs from "../node-fs.ts";
import { Blob, Response } from "./bodies.ts";
import { Buffer } from "./bytes.ts";
import { $bytesFrom } from "./digests.ts";
import { $bytesIn, $describedAt, $describedOpen, $pathFrom, mkdirSync, openSync, Stats, unlinkSync, writeFileSync } from "./node-fs.ts";
import { dirname } from "./node-path.ts";
import { $offThread } from "./timers.ts";

type Bytes = Lasting<Uint8Array>;

class FileSink {
  private waiting: Buffer[] = [];

  constructor(
    private readonly fd: i32,
    private readonly isOwn: boolean,
  ) {}

  start(options?): void {}

  write<T>(chunk: T): number {
    const bytes = Buffer.$of($bytesFrom(chunk));
    if (this.waiting.push(bytes) === 1) setImmediate(() => void this.flush());
    return bytes.length;
  }

  flush(): number {
    const all = Buffer.concat(this.waiting.splice(0));
    if (all.length > 0) writeFileSync(this.fd, all);
    return all.length;
  }

  end(): number {
    const count = this.flush();
    if (this.isOwn) fs.closeSync(this.fd);
    return count;
  }

  ref(): void {}

  unref(): void {}
}

export class BunFile extends Blob {
  constructor(
    readonly $path: string | i32,
    private readonly given: string | undefined,
    private readonly from: int = 0,
    private readonly to: number = Infinity,
  ) {
    super();
  }

  get $from(): int {
    return this.from;
  }

  get $to(): number {
    return this.to;
  }

  private look(throws: boolean): Stats | undefined {
    const found = typeof this.$path === "string" ? $describedAt("stat", this.$path, throws) : $describedOpen(this.$path);
    return found === undefined ? undefined : new Stats(found);
  }

  private seen: number = NaN;

  /** Bun remembers what it has seen. */
  private lookOnce(): Stats | undefined {
    const found = this.look(false), size = found?.size ?? -1;
    check(this.seen !== this.seen || this.seen === size);
    this.seen = size;
    return found;
  }

  $isKnown(): boolean {
    return this.from > 0 || (this.seen >= 0 && this.look(false)?.isFile() === true);
  }

  $contents(): Bytes {
    if (this.seen === this.seen) this.lookOnce();
    if (typeof this.$path === "string") check(this.look(false)?.isDirectory() !== true);
    const all = $bytesIn(this.$path);
    return all.slice(this.from, this.to < all.length ? Math.trunc(this.to) : all.length);
  }

  $isFile(): boolean {
    return true;
  }

  get name(): string | undefined {
    return typeof this.$path === "string" ? this.$path : undefined;
  }

  get type(): string {
    return this.given ?? (typeof this.$path === "string" ? byExtension(this.$path) : null) ?? OTHER;
  }

  get size(): number {
    const found = this.lookOnce();
    if (found !== undefined && !found.isFile() && !found.isDirectory()) return Infinity;
    return Math.max(Math.min(found?.size ?? 0, this.to) - this.from, 0);
  }

  get lastModified(): number {
    return Math.trunc(this.look(false)?.mtimeMs ?? 2 ** 52 - 1);
  }

  slice(from: int = 0, to?: int, type: string = ""): Blob {
    const place = (at: int): int => this.from + (at < 0 ? Math.max(Math.trunc(this.size) + at, 0) : at);
    return new BunFile(this.$path, type, place(from), to === undefined ? this.to : Math.min(place(to), this.to));
  }

  exists(): Promise<boolean> {
    return $offThread(() => this.lookOnce()?.isDirectory() === false);
  }

  stat(): Promise<Stats> {
    return $offThread(() => this.look(true)!);
  }

  delete(): Promise<void> {
    return $offThread(() => unlinkSync(this.name!));
  }

  unlink(): Promise<void> {
    return this.delete();
  }

  write<D extends Copy>(data: D): Promise<number> {
    return write(this, data);
  }

  writer(options?): FileSink {
    return typeof this.$path === "string" ? new FileSink(openSync(this.$path, 0o101), true) : new FileSink(this.$path, false);
  }

  $cloned(): Blob {
    return new BunFile(this.$path, this.given, this.from, this.to);
  }

  $show(p): void {
    const where = typeof this.$path === "string" ? p.around('<green>"', this.$path, '"') : p.around("<r>fd<d>:<r> <yellow>", "" + this.$path, "");
    p.lines(p.around("<r>FileRef<r> (", where, "<r>)<r>"), 1, () => p.out.add(this.$about(p)[0]));
  }
}

export const stdin = new BunFile(0, undefined), stdout = new BunFile(1, undefined), stderr = new BunFile(2, undefined);

export function file<P>(path: P, options?): BunFile {
  check(typeof path === "number" ? path === (path | 0) && path >= 0 : typeof path === "string" || (typeof path === "object" && path !== null));
  return new BunFile(typeof path === "number" ? path | 0 : $pathFrom(path), options !== undefined && "type" in options ? options.type : undefined);
}

function put(path: string | i32, bytes: Buffer, makesPath: boolean): number {
  if (typeof path === "string" && makesPath && !fs.existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return bytes.length;
}

async function putBody(path: string | i32, from: Response, makesPath: boolean): Promise<number> {
  return put(path, Buffer.from(await from.bytes()), makesPath);
}

export function write<P, D extends Copy>(to: P, data: D, options?): Promise<number> {
  const path = $asMade(to, (it): string | i32 => (it instanceof BunFile ? it.$path : typeof it === "number" ? it | 0 : $pathFrom(it))), makesPath = options === undefined || !("createPath" in options) || options.createPath !== false;
  check(options === undefined || !("mode" in options));
  return $asMade(data, (it): Promise<number> => {
    if (it instanceof Response) return putBody(path, it, makesPath);
    if (it instanceof Blob) return $offThread(() => put(path, Buffer.$of(it.$contents()), makesPath));
    const bytes = Buffer.$of($bytesFrom(it)), isShort = (typeof it === "string" ? it.length : bytes.length) < 262144;
    if (!isShort || (to instanceof BunFile && to.$isKnown()) || (typeof path === "string" && !fs.existsSync(dirname(path)))) return $offThread(() => put(path, bytes, makesPath));
    const done = new Promise<number>();
    done.$settleBy(() => put(path, bytes, false));
    return done;
  });
}
