"use dough";
// `Bun.Image`, from runtime/image/Image.rs
import { asciiLower } from "dough";
import { Filter } from "../../../bun/image/geometry.ts";
import { Problem } from "../../../bun/image/picture.ts";
import { Format, MOST_IN_FILE, problemWithSize, Wanted } from "../../../bun/image/pipeline.ts";
import type { Plan } from "../../../bun/image/pipeline.ts";
import { Digits, digitValue } from "../../../bun/simd/base64.ts";
import { errand, Op, perform, takeBytes } from "../../../bun/sys/errands.ts";
import type { Errand } from "../../../bun/sys/errands.ts";
import { Client, computeAtLength } from "../../../bun/sys/pool.ts";
import { encodeBase64 } from "../../builtins/base64.ts";
import * as E from "../../index.ts";
import { JSObject, JSPromise, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Attribute } from "../../web/dom-exception.ts";
import { BlobObject, bytesRead } from "./blob.ts";
import { readSoon, writeTo } from "./file-blobs.ts";
import {
  BlobMaker, copyOf, Native, newNodeBuffer, newUint8Array, option, promiseOf, refuse, rejected, resolved, systemError, then,
} from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";
import { bytesOf, errorWithCode, expose, newError } from "../system.ts";
import { refuseValue } from "../validators.ts";

const FORMATS = ["jpeg", "png", "webp", "heic", "avif", "bmp", "tiff", "gif"];
const FILTERS = ["box", "bilinear", "lanczos3", "mitchell", "nearest", "cubic", "lanczos2", "mks2013", "mks2021", "linear"];
const LISTED = "'box', 'bilinear', 'linear', 'lanczos3', 'mitchell', 'nearest', 'cubic', 'lanczos2', 'mks2013' or 'mks2021'";
const CODES = ["UNKNOWN_FORMAT", "DECODE_FAILED", "ENCODE_FAILED", "TOO_MANY_PIXELS", "FORMAT_UNSUPPORTED"];
const MESSAGES = [
  "unrecognised format (expected JPEG, PNG, WebP, GIF, BMP, TIFF, HEIC or AVIF)",
  "decode failed",
  "encode failed",
  "input exceeds maxPixels limit",
  "format not supported on this machine (HEIC/AVIF/TIFF require the OS codec; AVIF encode needs an AV1 encoder)",
  "out of memory",
];
const DETACHED = "Image: source ArrayBuffer was detached";
let backend = "bun";

function messageOf(problem: Problem): string {
  return "Image: " + MESSAGES[problem - 1];
}

function errorOf(problem: Problem): JSObject {
  const code = problem === Problem.OutOfMemory ? "ERR_OUT_OF_MEMORY" : "ERR_IMAGE_" + CODES[problem - 1];
  return errorWithCode(realm.errorProto, code, messageOf(problem));
}

function failureOf(e: Errand, describe: (problem: Problem) => JSObject): JSObject {
  if (e.result === -12) return describe(Problem.OutOfMemory);
  return e.result < 0 ? systemError(e.result, e.call, e.path) : describe(e.result as Problem);
}

function within(n: number, least: int, most: int): int {
  return n === n ? (Math.trunc(Math.min(Math.max(n, least), most)) as int) : least;
}

function oneOf(v: JS, name: string, names: string[], listed: string): int {
  if (!isString(v)) refuse(name + " must be a string");
  const at = names.indexOf(E.toStr(v));
  return at < 0 ? refuse(name + " must be one of " + listed) : at;
}

function isString(v: JS): boolean {
  return typeof v === "string" || v instanceof E.StringObject;
}

function flagIn(options: JSObject, name: Atom, otherwise: boolean): boolean {
  const v = option(options, name);
  return v === undefined ? otherwise : E.toBoolean(v);
}

function integerIn(options: JSObject, name: Atom, least: int, most: int, otherwise: int): int {
  const v = option(options, name);
  return typeof v === "number" ? within(v, least, most) : otherwise;
}

function factorIn(options: JSObject, name: Atom, otherwise: number): number {
  const v = option(options, name);
  return typeof v !== "number" ? otherwise : Number.isFinite(v) ? Math.fround(Math.min(Math.max(v, 0), 1e4)) : 1;
}

function fromDataUrl(url: string): Uint8Array {
  const comma = url.indexOf(",");
  if (comma < 0) refuse("Image(): malformed data: URL (no comma)");
  if (!url.slice(5, comma).includes(";base64")) refuse("Image(): only base64 data: URLs are supported");
  const bytes = new Uint8Array(E.byteCount(url.length));
  let length = 0, held = 0, count = 0;
  for (let i = comma + 1; i < url.length; i++) {
    const c = url.charCodeAt(i), digit = digitValue(c, Digits.Standard);
    if (c === 61 || c === 10 || c === 13) continue;
    if (digit > 63) refuse("Image(): invalid base64 in data: URL");
    held = ((held << 6) | digit) & 0xffff;
    if ((count += 6) >= 8) bytes[length++] = held >> ((count -= 8) & 7);
  }
  return bytes.slice(0, length);
}

function formatByName(path: string): Format {
  const extension = asciiLower(path.slice(path.lastIndexOf(".") + 1).slice(0, 5)) ?? "?";
  const at = FORMATS.indexOf(extension === "jpg" ? "jpeg" : extension === "heif" ? "heic" : extension);
  return path.includes(".") && at >= 0 && at < Format.Bmp ? (at as Format) : Format.Unknown;
}

function describe(plan: Plan): JSObject {
  const o = E.newObject();
  o.append("width", plan.width, P.All);
  o.append("height", plan.height, P.All);
  o.append("format", FORMATS[plan.format], P.All);
  return o;
}

function blobOf(bytes: Own<Uint8Array>, plan: Plan): BlobObject {
  const blob = BlobObject.of(bytes);
  blob.type = "image/" + FORMATS[plan.format];
  blob.hasSetType = true;
  return blob;
}

function base64(bytes: Uint8Array): string {
  if (bytes.length > (E.MAX_STRING_LENGTH / 4) * 3 - 64) E.throwRange("Out of memory");
  return encodeBase64(bytes, Digits.Standard, true);
}

type Delivery = (bytes: Own<Uint8Array>, plan: Plan) => JS;

class Development extends Client {
  readonly promise: JSPromise = E.newPromise();

  constructor(
    private readonly image: ImageObject,
    private readonly deliver: Delivery,
    private pinned: E.Block | null,
  ) {
    super();
    if (pinned !== null) pinned.pins++;
  }

  private unpin(): void {
    if (this.pinned !== null) this.pinned.pins--;
    this.pinned = null;
  }

  done(e: Own<Errand>): void {
    this.unpin();
    if (e.result !== 0) return this.promise.reject(failureOf(e, errorOf));
    const block = E.blockOf(takeBytes(e)), plan = e.plan!;
    this.image.note(plan);
    E.attempt(
      () => this.promise.resolve(this.deliver(block.take(), plan)),
      thrown => this.promise.reject(thrown),
    );
  }

  dropped(): void {
    this.unpin();
    super.dropped();
  }
}

let shape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(shape, (shape = it)), () => E.NO_SHAPE);
let constructor: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(constructor, (constructor = it)), () => null);

class ImageObject extends BlobMaker {
  readonly plan: Plan = {
    wanted: Wanted.File,
    mostPixels: 0x3fff * 0x3fff,
    orients: true,
    degrees: 0,
    flips: false,
    flops: false,
    width: 0,
    height: 0,
    filter: Filter.Lanczos3,
    fitsInside: false,
    neverEnlarges: false,
    modulates: false,
    brightness: 1,
    saturation: 1,
    format: Format.Unknown,
    quality: 80,
    isLossless: false,
    level: -1,
    usesPalette: false,
    colors: 256,
    dithers: false,
    isProgressive: false,
    mostBytes: -1,
  };
  width: int = -1;
  height: int = -1;

  constructor(
    shape: E.Shape,
    /** A path, bytes, or a file that has not been read */
    private source: string | E.Block | E.BufferView | E.BufferObject | BlobObject,
  ) {
    super(shape);
  }

  className(): string {
    return "Image";
  }

  configure(options: JS): ImageObject {
    if (!(options instanceof JSObject)) return this;
    const most = option(options, "maxPixels");
    if (typeof most === "number") this.plan.mostPixels = within(most, 0, 1e15);
    this.plan.orients = flagIn(options, "autoOrient", true);
    return this;
  }

  note(plan: Plan): void {
    this.width = plan.width;
    this.height = plan.height;
  }

  /** Null if there is nothing left of the source */
  private errand(plan: Own<Plan>): Errand | null {
    const source = this.source, path = source instanceof BlobObject ? (source.file?.path ?? "") : source;
    const e = typeof path === "string" ? errand(Op.DevelopFile, "open", path) : errand(Op.Develop, "", "");
    if (typeof path !== "string") e.bytes = copyOf(path instanceof E.Block ? path.bytes : bytesOf(path, "input"));
    e.plan = plan;
    return path instanceof JSObject && e.bytes.length === 0 ? null : e;
  }

  private read(blob: BlobObject): JSPromise {
    const part = blob.copy(), path = blob.file?.path ?? "";
    if (blob.file !== null) part.size = Math.min(part.size, MOST_IN_FILE + 1);
    return promiseOf(() => {
      const all = path === "" ? part.read() : readSoon(part, path);
      return all instanceof JSPromise ? all : newUint8Array(all);
    });
  }

  /** The other changes are looked at when the source has been read. */
  develop(deliver: Own<Delivery>, wanted: Wanted = Wanted.File, output: Plan = { ...this.plan }): JSPromise {
    const source = this.source;
    if (source instanceof BlobObject) {
      const kept = { ...output };
      return then(this.read(source), all => {
        const bytes = bytesRead(all);
        if (source.file !== null && bytes.length > MOST_IN_FILE) throw errorOf(Problem.TooManyPixels);
        if (this.source === source) this.source = E.blockOf(bytes);
        return this.develop((made, plan) => deliver(made, plan), wanted, kept);
      });
    }
    const { format, quality, isLossless, level, usesPalette, colors, dithers, isProgressive, mostBytes } = output;
    const e = this.errand({ ...this.plan, wanted, format, quality, isLossless, level, usesPalette, colors, dithers, isProgressive, mostBytes });
    if (e === null) return rejected(errorWithCode(realm.errorProto, "ERR_INVALID_STATE", DETACHED));
    const isWorthPinning = source instanceof E.BufferObject || (source instanceof E.BufferView && source.block.byteLength > 1000);
    const development = new Development(this, deliver, isWorthPinning && source instanceof JSObject ? source.block : null);
    computeAtLength(e, development);
    return development.promise;
  }

  metadata(): JSPromise {
    const source = this.source, plan = { ...this.plan, wanted: Wanted.Size };
    if (typeof source === "string" || source instanceof BlobObject) return this.develop((_, plan) => describe(plan), Wanted.Size);
    const problem = problemWithSize(source instanceof E.Block ? source.bytes : bytesOf(source, "input"), plan);
    if (problem !== null) return rejected(errorOf(problem));
    this.note(plan);
    return resolved(describe(plan));
  }

  /** At once, to be a body */
  toBlob(): BlobObject {
    if (this.source instanceof BlobObject && (this.source.file?.path ?? "") === "")
      throw newError("Image: fd/S3-backed Bun.file as a Response body — pass `await file.bytes()` or a path string");
    const e = this.errand({ ...this.plan });
    if (e === null) throw newError(DETACHED);
    perform(e);
    if (e.result !== 0) throw failureOf(e, problem => newError(messageOf(problem)));
    const bytes = takeBytes(e), plan = e.plan!;
    this.note(plan);
    return blobOf(bytes, plan);
  }
}

function sourceFrom(v: JS): string | E.Block | E.BufferView | E.BufferObject | BlobObject {
  if (isString(v)) {
    const text = E.toStr(v);
    if (text.startsWith("data:")) return E.blockOf(fromDataUrl(text));
    if (!text.includes("\0")) return text;
    refuseValue("The argument 'path' must be a string, Uint8Array, or URL without null bytes. Received " + JSON.stringify(text));
  }
  if (v instanceof E.BufferView || v instanceof E.BufferObject) {
    if (v.block.maxByteLength < 0 && !v.block.isShared) return v;
    refuse("Image(): resizable / shared ArrayBuffer is not supported; pass a fixed-length view (e.g. buf.slice())");
  }
  if (v instanceof BlobObject && v.view().length > 0) return E.blockOf(copyOf(v.view()));
  if (v instanceof BlobObject && v.store !== null) return v.copy();
  return refuse("Image() input must be a path string, data: URL, ArrayBuffer, TypedArray or Blob");
}

function resize(image: ImageObject, width: JS, height: JS, options: JS): ImageObject {
  if (typeof width !== "number") refuse("image.resize() expects a width in pixels as its first argument: resize(width, height?, options?)");
  const given = options instanceof JSObject ? options : E.newObject(), filter = option(given, "filter");
  const chosen = filter == null ? Filter.Lanczos3 : oneOf(filter, "filter", FILTERS, LISTED), fit = option(given, "fit");
  const fitsInside = fit != null && oneOf(fit, "fit", ["fill", "inside"], "'fill' or 'inside'") === 1;
  image.plan.neverEnlarges = flagIn(given, "withoutEnlargement", false);
  image.plan.fitsInside = fitsInside;
  image.plan.filter = chosen > Filter.Mks2021 ? Filter.Bilinear : (chosen as Filter);
  image.plan.width = within(width, 1, 0x3ffff) >>> 0;
  image.plan.height = typeof height === "number" ? within(height, 0, 0x3ffff) >>> 0 : 0;
  return image;
}

function rotate(image: ImageObject, degrees: JS): ImageObject {
  if (typeof degrees !== "number") refuse("rotate(degrees) expects 90, 180 or 270");
  const turned = ((within(degrees, -1e15, 1e15) % 360) + 360) % 360;
  if (turned % 90 !== 0) refuse("rotate: only multiples of 90 are supported");
  image.plan.degrees = turned & 511;
  return image;
}

function modulate(image: ImageObject, options: JS): ImageObject {
  const plan = image.plan, given = options instanceof JSObject ? options : E.newObject();
  const brightness = factorIn(given, "brightness", plan.brightness);
  plan.saturation = factorIn(given, "saturation", plan.saturation);
  plan.brightness = brightness;
  plan.modulates = true;
  return image;
}

function setFormat(image: ImageObject, format: Format, options: JS): ImageObject {
  const plan = image.plan, old = { ...plan }, given = options instanceof JSObject ? options : E.newObject();
  const quality = integerIn(given, "quality", 1, 100, old.quality), isLossless = flagIn(given, "lossless", old.isLossless);
  const level = integerIn(given, "compressionLevel", 0, 9, old.level), usesPalette = flagIn(given, "palette", old.usesPalette);
  const colors = integerIn(given, "colors", 2, 256, old.colors), dithers = flagIn(given, "dither", old.dithers);
  const isProgressive = flagIn(given, "progressive", old.isProgressive), most = format === Format.Jpeg ? option(given, "maxBytes") : undefined;
  if (most !== undefined && !(typeof most === "number" && most >= 0)) refuse("jpeg(): options.maxBytes must be a number >= 0");
  plan.mostBytes = typeof most === "number" ? within(most, 0, 1e15) : -1;
  plan.isProgressive = isProgressive;
  plan.format = format;
  plan.quality = quality & 255;
  plan.isLossless = isLossless;
  plan.level = Math.max(-1, Math.min(level, 9));
  plan.usesPalette = usesPalette;
  plan.colors = colors & 0xffff;
  plan.dithers = dithers;
  return image;
}

function dataUrl(bytes: Uint8Array, plan: Plan): string {
  return "data:image/" + FORMATS[plan.format] + ";base64," + base64(bytes);
}

function placeholder(image: ImageObject, as: JS): JSPromise {
  if (as != null && E.toStr(as) !== "dataurl") refuse('Image.placeholder(): only "dataurl" is supported');
  const output: Plan = { ...image.plan, format: Format.Png, level: -1, usesPalette: false };
  return image.develop((bytes, plan) => dataUrl(bytes, plan), Wanted.Placeholder, output);
}

function write(image: ImageObject, to: JS): JSPromise {
  if (to == null) refuse("Image.write(dest): expected a path, Bun.file, Bun.s3 or fd");
  const format = image.plan.format === Format.Unknown && isString(to) ? formatByName(E.toStr(to)) : image.plan.format;
  return image.develop((bytes, plan) => writeTo(to, newNodeBuffer(bytes), undefined), Wanted.File, { ...image.plan, format });
}

function defineClass(): JSObject {
  const c = new Native<ImageObject>("Image", v => (v instanceof ImageObject ? v : null));
  const encoder = (name: Atom, format: Format): void => c.method(name, 1, (image, args) => setFormat(image, format, args.at(0)));
  const toBuffer = (name: Atom): void => c.method(name, 0, image => image.develop((bytes, plan) => newNodeBuffer(bytes)));
  encoder("avif", Format.Avif);
  c.method("blob", 0, image => image.develop(blobOf));
  toBuffer("buffer");
  c.method("bytes", 0, image => image.develop((bytes, plan) => newUint8Array(bytes)));
  c.method("dataurl", 0, image => image.develop((bytes, plan) => dataUrl(bytes, plan)));
  c.method("flip", 0, image => ((image.plan.flips = true), image));
  c.method("flop", 0, image => ((image.plan.flops = true), image));
  encoder("heic", Format.Heic);
  c.getter("height", image => image.height);
  encoder("jpeg", Format.Jpeg);
  c.method("metadata", 0, image => image.metadata());
  c.method("modulate", 1, (image, args) => modulate(image, args.at(0)));
  c.method("placeholder", 0, (image, args) => placeholder(image, args.at(0)));
  encoder("png", Format.Png);
  c.method("resize", 2, (image, args) => resize(image, args.at(0), args.at(1), args.at(2)));
  c.method("rotate", 1, (image, args) => rotate(image, args.at(0)));
  c.method("toBase64", 0, image => image.develop((bytes, plan) => base64(bytes)));
  toBuffer("toBuffer");
  encoder("webp", Format.Webp);
  c.getter("width", image => image.width);
  c.method("write", 1, (image, args) => write(image, args.at(0)));
  const made = c.finish(0, (args, shape) => {
    if (args.at(0) == null) refuse("Image() expects a path, ArrayBuffer, TypedArray, Blob or data: URL");
    return new ImageObject(shape, sourceFrom(args.at(0))).configure(args.at(1));
  });
  const choose = (v: JS): void =>
    void (backend = oneOf(v, "Bun.Image.backend", ["system", "bun"], "'system' or 'bun'") === 0 ? "system" : "bun");
  const accessors = new Attribute(
    E.newNative("get backend", 0, () => backend),
    E.newNative("set backend", 1, (self, args) => void choose(args.at(0))),
  );
  const answer = (name: Atom, value: JS): void => made.append(name, E.newNative(name, 0, () => value), P.Enumerable | P.Writable);
  made.append("backend", accessors, P.Enumerable | P.Accessor);
  answer("clipboardChangeCount", -1);
  answer("fromClipboard", null);
  answer("hasClipboardImage", false);
  shape = E.rootShape(c.proto);
  return made;
}

export function defineImages(into: JSObject): void {
  expose(into, "imageClass", 0, () => (constructor ??= defineClass()));
  expose(into, "imageOf", 2, (self, args) => {
    constructor ??= defineClass();
    return new ImageObject(shape, sourceFrom(args.at(0))).configure(args.at(1));
  });
}
