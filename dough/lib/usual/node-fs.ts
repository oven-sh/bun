import { Path, sys } from "dough";
import * as fs from "../node-fs.ts";
import { $wholeAsked } from "./asked.ts";
import { $bytesOf, $textIn, Buffer } from "./bytes.ts";
import { $AbortError, $CodedError, $CodedRangeError, $CodedTypeError, $mustBe } from "./coded.ts";
import { dirname, join } from "./node-path.ts";
import { ArrayBuffer } from "./typed.ts";
import { decodeURIComponent } from "./uri.ts";

function ownOf(it): $Record<unknown> {
  const all = new $Record<unknown>();
  it.$eachOwn((key, value) => all.$set(key, value));
  return all;
}

function withAskers(it): $Record<unknown> {
  const all = ownOf(it);
  for (const name of "BlockDevice CharacterDevice Directory FIFO File Socket SymbolicLink".split(" ")) all.$set("is" + name, $verbatim("[Function: is" + name + "]"));
  return all;
}

export function $deviceIn(word: i64): number {
  const major = Number(word & 0xffffffffn), minor = Number((word >> 32n) & 0xffffffffn);
  return Math.floor(major / 4096) * 2 ** 44 + (major % 4096) * 256 + Math.floor(minor / 256) * 2 ** 20 + (minor % 256);
}

function timeIn(d: BigInt64Array, at: int): number {
  return Number(d[at]) * 1e3 + Number(d[at + 1] & 0xffffffffn) / 1e6;
}

export class Stats {
  dev: number;
  ino: number;
  mode: i32;
  nlink: number;
  uid: number;
  gid: number;
  rdev: number;
  size: number;
  blksize: number;
  blocks: number;
  atimeMs: number;
  mtimeMs: number;
  ctimeMs: number;
  birthtimeMs: number;
  private $dates: Map<string, unknown> | null = null;

  constructor(d: BigInt64Array) {
    this.dev = $deviceIn(d[17]);
    this.ino = Number(wrapU64(d[4]));
    this.mode = int((d[3] >> 32n) & 0xffffn);
    this.nlink = Number(d[2] & 0xffffffffn);
    this.uid = Number((d[2] >> 32n) & 0xffffffffn);
    this.gid = Number(d[3] & 0xffffffffn);
    this.rdev = $deviceIn(d[16]);
    this.size = Number(d[5]);
    this.blksize = Number((d[0] >> 32n) & 0xffffffffn);
    this.blocks = Number(d[6]);
    this.atimeMs = timeIn(d, 8);
    this.mtimeMs = timeIn(d, 14);
    this.ctimeMs = timeIn(d, 12);
    this.birthtimeMs = timeIn(d, 10);
  }

  private $date(name: string, time: number) {
    const all = (this.$dates ??= new Map<string, unknown>());
    if (!all.has(name)) all.set(name, new Date(time));
    return all.get(name) as Date;
  }

  get atime() {
    return this.$date("atime", this.atimeMs);
  }

  get mtime() {
    return this.$date("mtime", this.mtimeMs);
  }

  get ctime() {
    return this.$date("ctime", this.ctimeMs);
  }

  get birthtime() {
    return this.$date("birthtime", this.birthtimeMs);
  }

  isBlockDevice(): boolean {
    return (this.mode & 0o170000) === 0o60000;
  }

  isCharacterDevice(): boolean {
    return (this.mode & 0o170000) === 0o20000;
  }

  isDirectory(): boolean {
    return (this.mode & 0o170000) === 0o40000;
  }

  isFIFO(): boolean {
    return (this.mode & 0o170000) === 0o10000;
  }

  isFile(): boolean {
    return (this.mode & 0o170000) === 0o100000;
  }

  isSocket(): boolean {
    return (this.mode & 0o170000) === 0o140000;
  }

  isSymbolicLink(): boolean {
    return (this.mode & 0o170000) === 0o120000;
  }

  $eachOwn(visit): void {
    const { dev, ino, mode, nlink, uid, gid, rdev, size, blksize, blocks, atimeMs, mtimeMs, ctimeMs, birthtimeMs } = this;
    const all = [dev, ino, mode, nlink, uid, gid, rdev, size, blksize, blocks, atimeMs, mtimeMs, ctimeMs, birthtimeMs];
    "dev ino mode nlink uid gid rdev size blksize blocks atimeMs mtimeMs ctimeMs birthtimeMs".split(" ").forEach((key, i) => void visit(key, all[i]));
    this.$eachDate(visit);
  }

  $eachDate(visit): void {
    if (this.$dates !== null) for (const [key, value] of [...this.$dates]) visit(key, value);
  }

  $forJson(): $Record<unknown> {
    return ownOf(this);
  }

  $show(p): void {
    this.$showAs(p, this, "Stats");
  }

  $showAs(p, it, title: string): void {
    const all = withAskers(it);
    all.$set("atime", this.atime);
    all.$set("mtime", this.mtime);
    all.$set("ctime", this.ctime);
    all.$set("birthtime", this.birthtime);
    p.shownAs(all, title);
  }
}

export class Dirent {
  constructor(
    private readonly $found: fs.Dirent,
    readonly name: string,
    readonly path: string,
    readonly parentPath: string,
  ) {}

  $eachOwn(visit): void {
    visit("name", this.name);
    visit("path", this.path);
    visit("parentPath", this.parentPath);
  }

  $forJson(): $Record<unknown> {
    return ownOf(this);
  }

  $show(p): void {
    p.shownAs(withAskers(this), "Dirent");
  }

  isFIFO(): boolean {
    return this.$found.isFIFO();
  }

  isCharacterDevice(): boolean {
    return this.$found.isCharacterDevice();
  }

  isDirectory(): boolean {
    return this.$found.isDirectory();
  }

  isBlockDevice(): boolean {
    return this.$found.isBlockDevice();
  }

  isFile(): boolean {
    return this.$found.isFile();
  }

  isSymbolicLink(): boolean {
    return this.$found.isSymbolicLink();
  }

  isSocket(): boolean {
    return this.$found.isSocket();
  }
}

function entriesOf(path: string, shown: string = path): Dirent[] {
  return fs.readdirSync(path, { withFileTypes: true }).map(each => new Dirent(each, each.name, shown, shown));
}

export type PathLike = string | Buffer | URL;

export abstract class constants {
  static readonly F_OK = 0;
  static readonly X_OK = 1;
  static readonly W_OK = 2;
  static readonly R_OK = 4;
  static readonly O_RDONLY = 0;
  static readonly O_WRONLY = 1;
  static readonly O_RDWR = 2;
  static readonly O_CREAT = 0o100;
  static readonly O_EXCL = 0o200;
  static readonly O_TRUNC = 0o1000;
  static readonly O_APPEND = 0o2000;
  static readonly O_SYNC = 0o4010000;
  static readonly COPYFILE_EXCL = 1;
  static readonly O_NOCTTY = 0o400;
  static readonly O_NONBLOCK = 0o4000;
  static readonly O_DSYNC = 0o10000;
  static readonly O_NOATIME = 0o1000000;
  static readonly S_IFMT = 0o170000;
  static readonly S_IFREG = 0o100000;
  static readonly S_IFDIR = 0o40000;
  static readonly S_IFCHR = 0o20000;
  static readonly S_IFBLK = 0o60000;
  static readonly S_IFIFO = 0o10000;
  static readonly S_IFLNK = 0o120000;
  static readonly S_IFSOCK = 0o140000;
  static readonly S_IRWXU = 0o700;
  static readonly S_IRUSR = 0o400;
  static readonly S_IWUSR = 0o200;
  static readonly S_IXUSR = 0o100;
  static readonly S_IRWXG = 0o70;
  static readonly S_IRGRP = 0o40;
  static readonly S_IWGRP = 0o20;
  static readonly S_IXGRP = 0o10;
  static readonly S_IRWXO = 7;
  static readonly S_IROTH = 4;
  static readonly S_IWOTH = 2;
  static readonly S_IXOTH = 1;
  static readonly COPYFILE_FICLONE = 2;
  static readonly COPYFILE_FICLONE_FORCE = 4;
}

function textOfPath(x): string | null {
  return $isDynamic(x) ? spelt(x) : $asMade(x, (it): string | null => spelt($kindOf(it) === $Kind.Typed ? Buffer.from(it).toString() : it));
}

function spelt(x): string | null {
  if ($mentions("URL") && x instanceof URL && x.protocol !== "file:") throw new $CodedTypeError("ERR_INVALID_URL_SCHEME", 'URL must be a non-empty "file:" path');
  const text = $mentions("URL") && x instanceof URL ? decodeURIComponent(x.pathname) : x instanceof Uint8Array ? Buffer.from(x).toString() : typeof x === "string" ? x : null;
  if (text?.includes("\0") === true) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'path' must be a string, Uint8Array, or URL without null bytes. Received " + JSON.stringify(text));
  return text;
}

function $textAsked(x: unknown, name: string): unknown {
  const text = textOfPath(x);
  if (text === null && name === "prefix") $mustBe(name, "of type string, Buffer, or URL", x);
  if (text === null) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", name + " must be a string or TypedArray");
  return text;
}

export { $textAsked as $textOfPathAsked };

export function $pathGiven(x, name: string): string {
  return $textAsked(textOfPath(x), name) as string;
}

function isAsItIs(path) {
  return !$isDynamic(path) && ($fits<string>(path) || $fits<number>(path));
}

function pathOrFile(x): string | i32 {
  const it = typeof x === "number" ? ($wholeAsked(x, "fd") as i32) : textOfPath(x);
  if (it === null) $asMade(x, each => check($classNameOf(each) !== "FileHandle"));
  if (it === null) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "path must be a string or a file descriptor");
  return it;
}

export function existsSync<P>(path: P): boolean {
  if (typeof path === "string") return !path.includes("\0") && path.length < 4096 && fs.existsSync(path);
  try {
    return fs.existsSync(textOfPath(path) ?? "");
  } catch {
    return false;
  }
}

export function chmodSync<M>($path: string, mode: M): void {
  fs.chmodSync($path, modeFrom(mode, 0));
}

export function closeSync($fd: i32): void {
  fs.closeSync($fd);
}

export function fsyncSync($fd: i32): void {
  fs.fsyncSync($fd);
}

export function $describedOpen(fd: i32): BigInt64Array {
  const described = new BigInt64Array(32);
  $succeeded(sys.describeNumber(fd, Path.of("")!, 0x1000, 0xfff, described), "fstat", "");
  return described;
}

function statsOf(described: BigInt64Array, options) {
  if (options == null || !("bigint" in options)) return new Stats(described);
  if ($mentions("%maybe big")) mustLack(options, "bigint");
  return $bigStats(described);
}

export function fstatSync($fd: i32, options?) {
  return statsOf($describedOpen($fd), options);
}

export function linkSync($oldPath: string, $newPath: string): void {
  fs.linkSync($oldPath, $newPath);
}

export function $pathNamed(x, name: string): string {
  return isAsItIs(x) ? x : (textOfPath(x) ?? $mustBe(name, "of type string or an instance of Buffer or URL", x));
}

export function renameSync(from, to): void {
  fs.renameSync($pathNamed(from, "oldPath"), $pathNamed(to, "newPath"));
}

export function readlinkSync($path: string, options?): string {
  mustBeText(options);
  return fs.readlinkSync($path);
}

export function $realPath($path: string, options, call: string): string {
  mustBeText(options);
  try {
    return fs.realpathSync($path);
  } catch (e) {
    throw $failure((e as SystemError).errno, call, $path);
  }
}

export function realpathSync($path: string, options?): string {
  return $realPath($path, options, "lstat");
}

export function unlinkSync($path: string): void {
  fs.unlinkSync($path);
}

function isSet(options, name): boolean {
  check(option(options, name) === undefined || typeof option(options, name) === "boolean");
  return option(options, name) === true;
}

function allOf(fd: i32): Uint8Array {
  let bytes = new Uint8Array(65536);
  for (let length = 0; ; ) {
    const n = fs.readSync(fd, bytes, length, bytes.length - length, null);
    if (n === 0) return bytes.slice(0, length);
    if ((length += n) < bytes.length) continue;
    const larger = new Uint8Array(length * 2);
    larger.set(bytes);
    bytes = larger;
  }
}

export function $pathFrom<P>(given: P, kinds: string = "of type string or an instance of Buffer or URL"): string {
  return textOfPath(given) ?? $mustBe("path", kinds, given);
}

export function $bytesIn<P>(given: P): Uint8Array {
  const path = isAsItIs(given) ? given : pathOrFile(given);
  return typeof path === "number" ? allOf(path) : path === "/dev/stdin" ? allOf(0) : fs.readFileSync(path);
}

export function $heed(options): void {
  if (option(options, "signal")?.aborted === true) throw new $AbortError(option(options, "signal")?.reason);
}

function bytesAsTold<P>(given: P, options): Uint8Array {
  const flag = option(options, "flag") ?? "r";
  if (flag === "r" || typeof given === "number") return $bytesIn(given);
  using file = fs.File.open(isAsItIs(given) ? given : $pathGiven(given, "path"), $flagsFrom(flag), 0o666);
  return allOf(file.fd);
}

function mustBeEncoding(name): void {
  check(name !== "" && name !== "buffer");
  if (typeof name === "string" && name !== "utf8" && name !== "utf-8" && !Buffer.isEncoding(name)) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "encoding '" + name + "' is an invalid encoding");
}

export function readFileSync<P>(path: P, options?) {
  check(option(options, "signal")?.aborted !== true);
  if (typeof options === "string") return mustBeEncoding(options), $textIn($bytesIn(path), options);
  mustBeEncoding(option(options, "encoding"));
  if ($isUntyped() && $isDynamic(options)) return option(options, "encoding") == null ? $vague(Buffer.$of(bytesAsTold(path, options))) : $vague($textIn(bytesAsTold(path, options), options.encoding));
  if (options != null && "encoding" in options && options.encoding !== null) return $textIn(bytesAsTold(path, options), options.encoding);
  return Buffer.$of(bytesAsTold(path, options));
}

function write<P, D>(given: P, flags: i32, data: D, mode: i32 = 0o666): void {
  const path = isAsItIs(given) ? given : pathOrFile(given);
  if ($isDynamic(data)) check(!(data instanceof ArrayBuffer));
  if ($isDynamic(data) && typeof data !== "string" && !ArrayBuffer.isView(data)) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", 'The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView');
  const put = (fd: i32): void => void $succeeded(typeof data === "string" ? $withUtf8(data, bytes => $writeToFile(fd, bytes)) : $writeToFile(fd, data), "write", "");
  if (typeof path === "number") return put(path);
  using file = fs.File.open(path, flags, mode);
  put(file.fd);
}

function writeAsTold<P, D>(path: P, data: D, options, flag: string): void {
  const encoding: string = (typeof options === "string" ? options : option(options, "encoding")) ?? "utf8", flags = $flagsFrom(option(options, "flag") ?? flag), mode = modeFrom(option(options, "mode"), 0o666);
  mustBeEncoding(encoding);
  isSet(options, "flush");
  if (typeof data === "string" && encoding !== "utf8" && encoding !== "utf-8") write(path, flags, $bytesOf(data, encoding), mode);
  else write(path, flags, data, mode);
}

export function writeFileSync<P, D>(path: P, data: D, options?): void {
  check(option(options, "signal")?.aborted !== true);
  writeAsTold(path, data, options, "w");
}

export function appendFileSync<P, D>(path: P, data: D, options?): void {
  writeAsTold(path, data, options, "a");
}

const FLAGS = " r 0 rs 1052672 sr 1052672 r+ 2 rs+ 1052674 sr+ 1052674 w 577 wx 705 xw 705 w+ 578 wx+ 706 xw+ 706 a 1089 ax 1217 xa 1217 as 1053761 sa 1053761 a+ 1090 ax+ 1218 xa+ 1218 as+ 1053762 sa+ 1053762 ";

export function $flagsFrom<F>(flags: F): i32 {
  if (typeof flags !== "string") return flags ?? 0;
  const at = FLAGS.indexOf(" " + flags + " ");
  if (at < 0 || flags.charCodeAt(0) < 97) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'flags' is invalid. Received '" + flags + "'");
  return parseInt(FLAGS.slice(at + flags.length + 2)) as i32;
}

function modeFrom<M>(mode: M, otherwise: i32): i32 {
  const bits: i32 = typeof mode === "string" ? (parseInt(mode, 8) as i32) : (mode ?? otherwise);
  check(bits >= 0);
  return bits;
}

export { modeFrom as $modeFrom, option as $option };

/** Null for where the file is at */
export function $placeIn(x): int | null {
  if (x == null) return null;
  const at = typeof x === "bigint" ? int(Number(x)) : ($wholeAsked(x, "position") as int);
  return at < 0 ? null : at;
}

export function openSync<F, M>($path: string, flags?: F, mode?: M): i32 {
  return fs.openSync($path, $flagsFrom(flags) | 0o2000000, modeFrom(mode, 0o666));
}

function option(options, name) {
  return options != null && typeof options !== "number" && typeof options !== "string" && name in options ? options[name] : undefined;
}

export function readSync($fd: i32, into: Uint8Array, offset?, length?: int | null, position?): int {
  const from: int = (typeof offset === "number" ? offset : option(offset, "offset")) ?? 0, count: int = length ?? option(offset, "length") ?? into.length - from;
  check(position == null || position >= -1);
  return count === 0 ? 0 : fs.readSync($fd, into, from, count, $placeIn(position) ?? $placeIn(option(offset, "position")));
}

export function writeSync<D>($fd: i32, data: D, offset?, length?, position?: int | null): int {
  if (typeof data === "string") {
    const put = (bytes: Uint8Array): int => fs.writeSync($fd, bytes, 0, bytes.length, typeof offset === "number" ? offset : null);
    check(length !== "hex" || (data.length & 1) === 0);
    return typeof length === "string" && length !== "utf8" && length !== "utf-8" ? put($bytesOf(data, length)) : $withUtf8(data, put);
  }
  const from: int = (typeof offset === "number" ? offset : option(offset, "offset")) ?? 0;
  return fs.writeSync($fd, data, from, length ?? option(offset, "length") ?? data.length - from, position ?? option(offset, "position") ?? null);
}

export function ftruncateSync($fd: i32, length: int = 0): void {
  fs.ftruncateSync($fd, Math.max(length, 0));
}

export function truncateSync(path, length: int = 0): void {
  if (typeof path === "number") return ftruncateSync($wholeAsked(path, "fd") as i32, length);
  $atPath("truncate", isAsItIs(path) ? path : $pathGiven(path, "path"), p => sys.resizeAt(p, Math.max(length, 0)));
}

function mustBeMode(mode: int): void {
  if (mode < 0 || mode > 7) throw new $CodedRangeError("ERR_OUT_OF_RANGE", "mode is out of range: >= 0 and <= 7");
}

export function copyFileSync($src: string, $dest: string, mode: int = 0): void {
  mustBeMode(mode);
  try {
    if (!fs.statSync($src, { throwIfNoEntry: true })!.isFile()) throw $failure(-95, "", "");
    write($dest, (mode & 1) !== 0 ? 0o1301 : 0o1101, fs.readFileSync($src));
    fs.chmodSync($dest, fs.statSync($src, { throwIfNoEntry: true })!.mode & 0o7777);
  } catch (e) {
    throw $failure((e as SystemError).errno, "copyfile", $src, $dest);
  }
}

function mustLack(options, name): void {
  if (options != null && typeof options !== "string" && name in options) $leaveClosed("This option is there for programs without types");
}

export function symlinkSync($target: string, $path: string, type?: string | null): void {
  check($target !== "" && (type == null || type === "dir" || type === "file" || type === "junction"));
  fs.symlinkSync($target, $path);
}

export class $Refused extends $CodedError {
  info: $Placed<{ code: string; message: string; path: string; syscall: string; errno: number }>;

  constructor(
    code: string,
    prefix: string,
    message: string,
    public path: string,
    public syscall: string,
    public errno: number,
    name: string,
  ) {
    super(code, prefix + ": " + syscall + " returned " + name + " (" + message + ") " + path);
    this.info = { code: name, message, path, syscall, errno };
    if ($hasMember(this, "$nameFirst")) this.$nameFirst("SystemError");
    else this.$nameIt("SystemError");
  }

  $eachOwn(visit): void {
    visit("info", this.info);
    visit("errno", this.errno);
    visit("syscall", this.syscall);
    visit("path", this.path);
  }
}

export function accessSync($path: string, mode: i32 = 0): null {
  mustBeMode(mode);
  fs.accessSync($path, mode);
  return null;
}

export function $describedAt(call: string, path: string, throws: boolean): BigInt64Array | undefined {
  const described = new BigInt64Array(32), result = $withPath(path, p => sys.describeMore(-100, p, call === "lstat" ? 0x100 : 0, 0xfff, described));
  if (!throws && result === -2) return undefined;
  $succeeded(result, call, path);
  return described;
}

function statsAt(call: string, path: string, options) {
  if (options == null || !("throwIfNoEntry" in options)) return statsOf($describedAt(call, path, true)!, options);
  const described = $describedAt(call, path, options.throwIfNoEntry !== false);
  return described === undefined ? undefined : statsOf(described, options);
}

export function statSync($path: string, options?) {
  return statsAt("stat", $path, options);
}

export function lstatSync($path: string, options?) {
  return statsAt("lstat", $path, options);
}

function mustBeText(options): void {
  const encoding = typeof options === "string" ? options : option(options, "encoding");
  check(encoding == null || encoding === "utf8" || encoding === "utf-8");
}

export function readdirSync($path: string, options?) {
  const all = isSet(options, "recursive") ? allBelow($path) : entriesOf($path);
  const names = (): string[] => all.map(each => (!isSet(options, "recursive") ? each.name : join(each.parentPath, each.name).slice(join($path, "x").length - 1)));
  mustBeText(options);
  if ($isUntyped() && $isDynamic(options)) return isSet(options, "withFileTypes") ? listOf(all) : listOf(names());
  if (options == null || typeof options === "string" || !("withFileTypes" in options)) return names();
  check(options.withFileTypes === true);
  return all;
}

export function $entriesFor(path: string, options): Dirent[] {
  mustBeText(options);
  try {
    return isSet(options, "recursive") ? allBelow(path, path) : entriesOf(path);
  } catch (e) {
    throw $failure((e as SystemError).errno, "opendir", path);
  }
}

function listOf<T extends Copy>(all: T[]): unknown {
  const made: Gc<unknown[]> = [...all];
  return made;
}

/** One level after the other */
function allBelow(path: string, shown: string = join(path, "x").slice(0, -2)): Dirent[] {
  const all = entriesOf(path, shown);
  for (let i = 0; i < all.length; i++) if (all[i].isDirectory()) all.push(...entriesOf(join(all[i].parentPath, all[i].name)));
  return all;
}

/** The first that it has made */
function makeAll(path: string, mode: i32): string | undefined {
  const result = $withPath(path, p => sys.makeDirectory(-100, p, mode >>> 0));
  if (result >= 0) return path;
  if (result === -17 && fs.statSync(path, { throwIfNoEntry: false })?.isDirectory() === true) return undefined;
  if (result !== -2 || dirname(path) === path) throw $failure(result, "mkdir", path);
  const first = makeAll(dirname(path), mode), last = makeAll(path, mode);
  return first ?? last;
}

export function mkdirSync($path: string, options?): string | undefined {
  const mode = modeFrom(typeof options === "number" || typeof options === "string" ? options : option(options, "mode"), 0o777);
  if (typeof options !== "number" && isSet(options, "recursive")) return makeAll($path, mode);
  fs.mkdirSync($path, mode);
  return undefined;
}

export function mkdtempSync($prefix: string, options?): string {
  mustBeText(options);
  check($prefix !== "");
  for (;;) {
    let path = $prefix;
    for (let i = 0; i < 6; i++) path += "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 62)];
    const result = $withPath(path, p => sys.makeDirectory(-100, p, 0o700));
    if (result !== -17) return $succeeded(result, "mkdtemp", path), path;
  }
}

function removeAll(path: string, isDirectory: boolean): void {
  if (!isDirectory) return fs.unlinkSync(path);
  for (const each of fs.readdirSync(path, { withFileTypes: true })) removeAll(join(path, each.name), each.isDirectory());
  fs.rmdirSync(path);
}

export function rmSync($path: string, options?): void {
  check((option(options, "maxRetries") ?? 0) >= 0 && (option(options, "retryDelay") ?? 0) >= 0);
  const found = fs.lstatSync($path, { throwIfNoEntry: false });
  if (found === undefined) check($withPath($path, p => sys.access(-100, p, 0)) !== -20);
  if (found === undefined && isSet(options, "force")) return;
  if (found === undefined) throw $failure(-2, "lstat", $path);
  if (found.isDirectory() && !isSet(options, "recursive")) throw new $Refused("ERR_FS_EISDIR", "Path is a directory", "is a directory", $path, "rm", 21, "EISDIR");
  removeAll($path, found.isDirectory());
}

export function rmdirSync($path: string, options?): void {
  if (isSet(options, "recursive")) rmSync($path, options);
  else fs.rmdirSync($path);
}

export * from "./fs-callbacks.ts";
export * from "./fs-more.ts";
export * as promises from "./node-fs-promises.ts";
