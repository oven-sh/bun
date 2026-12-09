import { $wholeAsked } from "./asked.ts";
import { $CodedError, $CodedTypeError, $isOutOfRange } from "./coded.ts";
import { Copying, verdictOn } from "./fs-copying.ts";
import { changeModeOf, changeOwner, changeOwnerOf, changeTimes, changeTimesOf, describeSystem, flush, Moment, momentAfter } from "./node-fs-raw.ts";
import { $entriesFor, $modeFrom, $pathGiven, $pathNamed, $placeIn, $textOfPathAsked as $textAsked, Dirent, mkdtempSync, readFileSync, readSync, rmSync, writeSync } from "./node-fs.ts";
import { resolve } from "./node-path.ts";
import { $asCallback, $offThread } from "./timers.ts";

function momentOf<T>(name: string, x: T): Moment {
  if (typeof x !== "string" && typeof x !== "number") return momentAfter(x.getTime(), 1000);
  const n = typeof x === "number" && x < 0 ? Date.now() / 1000 : Number(x);
  if (typeof x === "number" ? !Number.isFinite(x) : n !== n) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", name + " must be a number or a Date");
  return momentAfter(n, 1);
}

export function utimesSync<A, M>($path: string, read: A, written: M): void {
  changeTimes("utime", $path, momentOf("atime", read), momentOf("mtime", written));
}

export function lutimesSync<A, M>($path: string, read: A, written: M): void {
  changeTimes("lutime", $path, momentOf("atime", read), momentOf("mtime", written));
}

export function futimesSync<A, M>($fd: i32, read: A, written: M): void {
  changeTimesOf($fd, momentOf("atime", read), momentOf("mtime", written));
}

export function fdatasyncSync($fd: i32): void {
  flush($fd, false);
}

export function fchmodSync<M>($fd: i32, mode: M): void {
  changeModeOf($fd, $modeFrom(mode, 0));
}

function inTurn<L>(fd: i32, all: L, from: int | null, reads: boolean): int {
  let total = 0;
  for (const each of all) if (each == null) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "Expected ArrayBufferView[]");
  for (const given of all) {
    const each = given!, at = from === null ? null : from + total, count = reads ? readSync(fd, each, 0, each.byteLength, at) : writeSync(fd, each, 0, each.byteLength, at);
    total += count;
    if (count < each.byteLength) break;
  }
  return total;
}

export function readvSync<L>($fd: i32, all: L, position?): int {
  return inTurn($fd, all, $placeIn(position), true);
}

export function writevSync<L>($fd: i32, all: L, position?): int {
  return inTurn($fd, all, $placeIn(position), false);
}

export const F_OK = 0, R_OK = 4, W_OK = 2, X_OK = 1;

function owner(name: string, x: number): number {
  if (!Number.isInteger(x)) $isOutOfRange(name, "an integer", x);
  if (x < -1 || x > 4294967295) $isOutOfRange(name, ">= -1 && <= 4294967295", x);
  return x;
}

export function chownSync($path: string, user: number, group: number): void {
  changeOwner("chown", $path, owner("uid", user), owner("gid", group));
}

export function lchownSync($path: string, user: number, group: number): void {
  changeOwner("lchown", $path, owner("uid", user), owner("gid", group));
}

export function fchownSync($fd: i32, user: number, group: number): void {
  changeOwnerOf($fd, owner("uid", user), owner("gid", group));
}

export function statfsSync($path: string, options?): $Placed<{ type: number; bsize: number; frsize: number; blocks: number; bfree: number; bavail: number; files: number; ffree: number }> {
  if (options !== undefined) $leaveClosed("This option is there for programs without types");
  const [type, bsize, frsize, blocks, bfree, bavail, files, ffree] = describeSystem($path).map(it => it as number);
  return { type, bsize, frsize, blocks, bfree, bavail, files, ffree };
}

export function openAsBlob($path: string, options?) {
  return Promise.resolve(new Blob([readFileSync($path)], options));
}

export function cpSync(from, to, options?): void {
  const work = new Copying($pathNamed(from, "src"), $pathNamed(to, "dest"));
  for (let step = work.next(); step !== undefined; step = work.next()) if (verdictOn(step, options)) work.copy(step, options);
}

function tell(made, done): void {
  made.then(
    value => $asCallback(() => void done(null, value)),
    (e: unknown) => $asCallback(() => void $calledLoosely(done, [e as Error])),
  );
}

export class Dir {
  private at = 0;
  private isOpen = true;

  constructor(
    readonly path: string,
    private readonly all: Dirent[],
  ) {}

  private mustBeOpen(): void {
    if (!this.isOpen) throw new $CodedError("ERR_DIR_CLOSED", "Directory handle was closed");
  }

  readSync(): Dirent | null {
    this.mustBeOpen();
    return this.at < this.all.length ? this.all[this.at++] : null;
  }

  read(done?) {
    if (done !== undefined) return tell(this.read(), done);
    return $offThread((): Dirent | null => this.readSync());
  }

  closeSync(): void {
    this.mustBeOpen();
    this.isOpen = false;
  }

  close(done?) {
    if (done !== undefined) return tell(this.close(), done);
    return $offThread((): void => this.closeSync());
  }

  async *entries(): AsyncGenerator<Dirent> {
    try {
      for (let it = await this.read(); it !== null; it = await this.read()) yield it;
    } finally {
      await this.close();
    }
  }

  [Symbol.asyncIterator](): AsyncGenerator<Dirent> {
    return this.entries();
  }

  [Symbol.dispose](): void {
    this.isOpen = false;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (this.isOpen) await this.close();
  }
}

export function opendirSync($path: string, options?): Dir {
  return new Dir($path, $entriesFor($path, options));
}

class Passing {
  readonly remove: () => void;

  constructor(readonly path: string) {
    const all = resolve(path);
    this.remove = () => rmSync(all, { recursive: true, force: true });
  }

  private $hasMore(): void {}

  [Symbol.dispose](): void {
    this.remove();
  }
}

export function mkdtempDisposableSync(prefix, options?): Passing {
  return new Passing(mkdtempSync(prefix, options));
}
