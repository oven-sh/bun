// What the modules in plain/ cannot say themselves
import { $AbortError, $CodedError, $CodedRangeError, $CodedTypeError, $described, $isOutOfRange, $mustBe } from "./coded.ts";
import { $withBytes } from "./digests.ts";
import { $inspected } from "./inspecting.ts";
import { $asCallback, $asNextTask, $asTask, $offThread } from "./timers.ts";
import { $warn, $warnOf } from "./warnings.ts";

export function $$mustBe(name: string, wanted: string, x: unknown): never {
  $mustBe(name, wanted, x);
}

export function $$isOutOfRange(name: string, range: string, x: number): never {
  $isOutOfRange(name, range, x);
}

export function $$coded(kind: string, code: string, message: string): Error {
  return kind === "TypeError" ? new $CodedTypeError(code, message) : kind === "RangeError" ? new $CodedRangeError(code, message) : new $CodedError(code, message);
}

export function $$abortError(reason: unknown): Error {
  return new $AbortError(reason);
}

export function $$heardBy(target: unknown, type: string): unknown {
  const all: Gc<unknown[]> = (target as EventTarget).$heardBy(type);
  return all;
}

export function $$unhandled(context: unknown): unknown {
  const made: unknown = new $CodedError("ERR_UNHANDLED_ERROR", "Unhandled error. (" + $inspected(context) + ")");
  made.context = context;
  return made;
}

export function $$inspected(x: unknown): string {
  return $inspected(x);
}

export function $$warn(warning: Error): void {
  $warnOf(warning);
}

export function $$deprecated(message: string, code: string): void {
  $warn("DeprecationWarning", message, code);
}

export function $$described(x: unknown): string {
  return $described(x);
}

export function $$firstVariables(): unknown {
  return $variables();
}

export function $$lacking(): unknown {
  check(false);
  return undefined;
}

export function $$putOut(fd: number, chunk: unknown): void {
  if (typeof chunk === "string") $print(fd | 0, chunk);
  else $withBytes(chunk, "utf8", bytes => void $writeToFile(fd | 0, bytes));
}

export function $$isTerminal(fd: number): boolean {
  return $sizeOfTerminal(fd | 0) >= 0;
}

export function $$ofTerminal(fd: number, name: string): unknown {
  const size = $sizeOfTerminal(fd | 0);
  return name === "isTTY" ? true : name === "columns" ? size & 65535 : size >>> 16;
}

export function $$asNextTask(run: unknown): void {
  $asNextTask(() => void $call0(run, undefined));
}

export function $$asTask(run: unknown): void {
  $asTask(() => void $call0(run, undefined));
}

export function $$hasWorkers(): boolean {
  return $mentions("%$$failsBy");
}

export function $$hasTicks(): boolean {
  return $mentions("nextTick");
}

export function $$check(is: unknown): void {
  check(!!is);
}

export function $$inTwoBytes(x: unknown): unknown {
  return typeof x === "string" ? $inTwoBytes(x) : x;
}

export function $$asCallback(run: unknown): void {
  $asCallback(() => void $call0(run, undefined));
}

export function $$offThread(run: unknown): Promise<unknown> {
  return $offThread((): unknown => $call0(run, undefined));
}

const tables = new Map<string, unknown>(), scripts = new Map<string, unknown>();

export function $$noteScript(name: string, exports: unknown): unknown {
  scripts.set(name, exports);
  return exports;
}

export function $$script(name: string): unknown {
  check(scripts.has(name));
  return scripts.get(name);
}

export function $$lacks(holder: unknown, names: string): void {
  $holderOf(holder).$lackAll(names);
  $$unordered(holder);
}

export function $$unordered(holder: unknown): void {
  $holderOf(holder).$unlistItself();
}

export function $$unlisted(holder: unknown, lacked: string = ""): void {
  $holderOf(holder).$unlist();
  if (lacked !== "") $$lacks(holder, lacked);
}

/** It can be called. `makes` tells that it makes an object then. */
export function $$old(f: unknown, makes: boolean): void {
  const open = $openIn(f)!;
  open.isOld = true;
  open.makesWhenCalled = makes;
}

/** Nothing would come of these. */
export function $$unheeded(options: unknown, names: string): void {
  if (options instanceof $Record) for (const name of names.split(" ")) check(options.$get(name) === undefined);
}

/** It has just been made by `new`. */
export function $$isMade(self: unknown): boolean {
  return self instanceof $Record && self.$isBlank;
}

const HEEDED = " dns.lookup tls.connect tls.DEFAULT_CIPHERS tls.DEFAULT_ECDH_CURVE tls.DEFAULT_MAX_VERSION tls.DEFAULT_MIN_VERSION tls.CLIENT_RENEG_LIMIT tls.CLIENT_RENEG_WINDOW http.maxHeaderSize buffer.kMaxLength buffer.INSPECT_MAX_BYTES fs.open fs.read fs.write fs.writev fs.close fs.fsync ";

const LACKED = `child_process fork
fs lchmod lchmodSync _toUnixTimestamp Utf8Stream
fs/promises close fchmod fchown fdatasync fstat fsync ftruncate futimes lchmod read readv write writev
http _connectionListener setMaxIdleHTTPParsers setGlobalProxyFromEnv WebSocket CloseEvent MessageEvent
tls setDefaultCACertificates parseCertString
crypto fips pseudoRandomBytes prng rng
buffer SlowBuffer
zlib ZipEntry ZipFile ZipBuffer createZipArchive createZipArchiveSync zipFiles getMaxZipContentSize setMaxZipContentSize Z_NO_FLUSH Z_PARTIAL_FLUSH Z_SYNC_FLUSH Z_FULL_FLUSH Z_FINISH Z_BLOCK Z_OK Z_STREAM_END Z_NEED_DICT Z_ERRNO Z_STREAM_ERROR Z_DATA_ERROR Z_MEM_ERROR Z_BUF_ERROR Z_VERSION_ERROR Z_NO_COMPRESSION Z_BEST_SPEED Z_BEST_COMPRESSION Z_DEFAULT_COMPRESSION Z_FILTERED Z_HUFFMAN_ONLY Z_RLE Z_FIXED Z_DEFAULT_STRATEGY ZLIB_VERNUM DEFLATE INFLATE GZIP GUNZIP DEFLATERAW INFLATERAW UNZIP Z_MIN_WINDOWBITS Z_MAX_WINDOWBITS Z_DEFAULT_WINDOWBITS Z_MIN_CHUNK Z_MAX_CHUNK Z_DEFAULT_CHUNK Z_MIN_MEMLEVEL Z_MAX_MEMLEVEL Z_DEFAULT_MEMLEVEL Z_MIN_LEVEL Z_MAX_LEVEL Z_DEFAULT_LEVEL
path _makeLong
util/types isModuleNamespaceObject`;

function noteLacked(module: string, table: $Record<unknown>, more: string = ""): void {
  table.$lackAll(more + (LACKED.split("\n").find(line => line.startsWith(module + " "))?.slice(module.length + 1) ?? ""));
}

/** The program may have put something else there. */
export function $$exported(module: string, name: string, usual: unknown): unknown {
  return tables.has(module) ? (tables.get(module) as $Record<unknown>).$get(name) : usual;
}

const firsts = new Map<unknown, unknown>();

/** What is imported is settled before anything has run. */
export function $$atFirst(table: unknown): unknown {
  return firsts.get(table);
}

/** A module, where it is taken for a value */
export function $$tableOf(module: string, make: () => unknown, isWhole: boolean = false): unknown {
  if (tables.has(module)) return tables.get(module);
  const made: $Shared<$Record<unknown>> = new $Record<unknown>(8);
  (make() as $Record<unknown>).$furnishWhereLacked(made, "node:" + module + ".", true);
  if (!isWhole) noteLacked(module, made);
  for (const name of made.$names()) if (HEEDED.includes(" " + module + "." + name + " ")) made.$pin(name);
  for (const name of made.$names()) if (module === "zlib" ? name.toUpperCase() === name : module === "crypto" && " fips pseudoRandomBytes prng rng ".includes(" " + name + " ")) made.$keepOutOfSight(name);
  if ($mentions("%$$atFirst")) firsts.set(made, Object.getOwnPropertyDescriptors($vague(made)));
  if (!isWhole) made.$unlistItself();
  tables.set(module, made);
  return made;
}

/** What `import * as` gives */
export function $$spaceOf(module: string, make: () => unknown): unknown {
  if (tables.has(module + "*")) return tables.get(module + "*");
  const made = make() as $Record<unknown>;
  noteLacked(module, made, "default __esModule ");
  made.$unlistItself();
  tables.set(module + "*", Object.freeze(made));
  return made;
}
