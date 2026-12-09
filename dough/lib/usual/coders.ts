import { Context, Mode } from "../../bun/lz/context.ts";
import { Setting, ZlibContext } from "../../bun/zlib/context.ts";
import { Buffer } from "./bytes.ts";
import { $CodedError, $CodedRangeError, $isOutOfRange, $mustBe } from "./coded.ts";
import { ArrayBuffer } from "./typed.ts";

type Bytes = Lasting<Uint8Array>;

export class $ZlibError extends Error {
  constructor(
    message: string,
    public errno: number,
    public code: string,
  ) {
    super(message);
  }

  $isNameless(): void {}

  $eachOwn(visit): void {
    visit("errno", this.errno);
    visit("code", this.code);
  }
}

export function $optionOfCoder(options, name, least: number, most: number, otherwise: number): number {
  const given: number = (options != null && name in options ? options[name] : undefined) ?? otherwise;
  if (given < least || given > most) $isOutOfRange("options." + name, ">= " + least + " and <= " + most, given);
  return given;
}

export function $setParameters(context: Context, options, most: number, name: string, failure: string): void {
  if (options == null || !("params" in options) || options.params === undefined) return;
  let isSet = true;
  $eachProperty(options.params, (key, value) => {
    const at = Number(key);
    if (!(at >= 0 && at <= most)) throw new $CodedRangeError("ERR_" + (name === "zstd" ? "ZSTD" : "BROTLI") + "_INVALID_PARAM", key + " is not a valid " + name + " parameter");
    if (typeof value !== "number" && typeof value !== "boolean") $mustBe("options.params[key]", "of type number", value);
    if ((Number(value) | 0) !== -1 && !context.set(at >>> 0, Number(value) | 0)) isSet = false;
  });
  if (!isSet) throw new $CodedError("ERR_ZLIB_INITIALIZATION_FAILED", failure);
}

export function $bytesToCode<T>(data: T): Bytes {
  return $asMade(data, (it): Bytes => {
    if (typeof it === "string") return new TextEncoder().encode(it);
    if (it instanceof ArrayBuffer) return it.$bytes.slice();
    if ($classNameOf(it) !== "Buffer" && $classNameOf(it) !== "Uint8Array") {
      if ($hasMember(it, "$all") && ($kindOf(it) === $Kind.Typed || $classNameOf(it) === "DataView")) return it.$all().slice();
      if ($kindOf(it) === $Kind.Typed) $refuse("This takes a string or bytes");
      $mustBe("buffer", "of type string, Buffer, TypedArray, DataView, or ArrayBuffer", it);
    }
    return "$items" in it ? it.$items.slice() : it.slice();
  }, "ArrayBuffer Typed DataView", (): Bytes => $mustBe("buffer", "of type string, Buffer, TypedArray, DataView, or ArrayBuffer", data));
}

function inTurns(context: Context, input: Uint8Array, flush: int, most: number): Buffer {
  const parts: Bytes[] = [], room = new Uint8Array(16384);
  let size = 0;
  for (let rest = input, isFull = true; isFull; rest = rest.subarray(context.read)) {
    if (!context.work(rest, room, flush)) throw new $ZlibError(context.message, context.errno, context.code);
    size += context.written;
    if (size > most) throw new $CodedRangeError("ERR_BUFFER_TOO_LARGE", "Cannot create a Buffer larger than " + most + " bytes");
    parts.push(room.slice(0, context.written));
    isFull = context.written === room.length;
  }
  return Buffer.concat(parts);
}

export function $dictionaryIn(options): Bytes {
  if (!$isDynamic(options) && options != null && "info" in options) $leaveClosed("This option is there for programs without types");
  check(options == null || !("info" in options) || !options.info);
  return options != null && "dictionary" in options && options.dictionary !== undefined ? $bytesToCode(options.dictionary) : new Uint8Array(0);
}

export function $zlibContext(mode: Mode, options): ZlibContext {
  const context = new ZlibContext(mode), bits = $optionOfCoder(options, "windowBits", !context.isEncoder ? 0 : mode === Mode.Gzip ? 9 : 8, 15, 15);
  context.init($dictionaryIn(options));
  context.set(Setting.WindowBits, (mode === Mode.DeflateRaw && bits === 8 ? 9 : bits) | 0);
  context.set(Setting.Level, $optionOfCoder(options, "level", -1, 9, -1) | 0);
  context.set(Setting.MemoryLevel, $optionOfCoder(options, "memLevel", 1, 9, 8) | 0);
  context.set(Setting.Strategy, $optionOfCoder(options, "strategy", 0, 4, 0) | 0);
  check(context.start());
  return context;
}

export function $codedAtOnce<T>(context: Context, data: T, options): Buffer {
  check(options == null || !("chunkSize" in options) || options.chunkSize === undefined || options.chunkSize >= 64);
  const flush = $optionOfCoder(options, "finishFlush", 0, context.mostFlush, context.lastFlush) | 0, most = $optionOfCoder(options, "maxOutputLength", 1, 4294967296, 4294967296), input = $bytesToCode(data);
  const all = flush === context.lastFlush && most === 4294967296 && context.canDoAll(input.length) ? context.all(input, 4294967296) : null, made = all === null ? inTurns(context, input, flush, most) : Buffer.$of(all);
  context.free();
  return made;
}

export function $tellCoded(work: Promise<Buffer>, done): void {
  work.then(
    made => $asCallback(() => void done(null, made)),
    (e: unknown) => (check(e instanceof $ZlibError), $asCallback(() => void $calledLoosely(done, [e as Error]))),
  );
}
