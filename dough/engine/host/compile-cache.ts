"use dough";
// NodeCompileCache.rs. What is kept of a file is what the first look at its functions has found out (compiler/outline.ts).
import { asciiLower, contact, errorOf, getenv, isArm64, latin1, load32, load64, store32, sys, u64, utf8Length } from "dough";
import * as calls from "../../bun/sys/calls.ts";
import { give, outline, probe } from "../../compiler/outline.ts";
import { KNOWN_NAMES, Syntax, Text } from "../../compiler/text.ts";
import { Digest, digestOf } from "../../bun/crypto/hash.ts";
import { wyhash } from "../../bun/hash/wyhash.ts";
import { relative, resolve } from "../../bun/path/strings.ts";
import { hexText } from "../../bun/simd/hex.ts";
import { isSame } from "../../bun/simd/scan.ts";
import { atPath, makeAll, open, readAll, realPath, writeAll, writeAllTo } from "../../bun/sys/disk.ts";
import * as E from "../index.ts";
import { JSObject, P } from "../index.ts";
import type { JS } from "../index.ts";
import { carried } from "./carried.ts";
import { expose } from "./system.ts";

const enum Status {
  Failed,
  Enabled,
  AlreadyEnabled,
  Disabled,
}

const MAGIC = 0xb0bcace2;
const HEADER = 76;
const HERE = -100;
let directory = "";
let isPortable = false;
let hasLooked = false;
let logs: boolean | null = null;

function utf8(text: string): Uint8Array {
  E.byteCount(utf8Length(text));
  return new TextEncoder().encode(text);
}

function log(text: string): void {
  logs ??= (getenv("NODE_DEBUG_NATIVE") ?? "").split(",").some(item => ["compile_cache", "*"].includes(asciiLower(item.trim()) ?? ""));
  if (logs) writeAllTo(2, utf8(text));
}

const say = (text: string): void => log("[compile cache] " + text);
const nameOf = (errno: int): string => errorOf(errno, "", "").code;
const sha256 = (bytes: Uint8Array): Uint8Array => digestOf(Digest.Sha256, bytes);
const startOfBlob = (size: int): int => (HEADER + size + 127) & -128;

let parser = "";

function settingsOf(text: Text): string {
  const { isClassic, isDevelopment, factory, fragment, importSource } = text.jsx;
  return [(parser ||= probe()), text.syntax, isClassic, isDevelopment, factory, fragment, importSource].join() + "\n";
}

/** All that it refers to is there. */
function isSound(all: string, from: int, size: int): boolean {
  let at = from;
  const next = (most: number): number => {
    for (let n = 0; at < all.length && n <= most; ) {
      const c = all.charCodeAt(at++);
      n = n * 32 + ((c - 48) & 31);
      if (c < 80) return n <= most ? n : NaN;
    }
    return NaN;
  };
  const names = next(size);
  for (let i = 0; i < names; i++) if (!(next(size) + next(size) <= size)) return false;
  const kinds = next(size);
  for (let i = 0; i < kinds * 3; i++) if (Number.isNaN(next(4294967295))) return false;
  let start = 0;
  for (let count = next(size); count > 0; count--) {
    start += next(size);
    const length = next(size);
    if (!(length > 0 && start + length <= size && next(size) < kinds && next(size) >= 0)) return false;
    for (let free = next(size + KNOWN_NAMES); free > 0; free--) if (!(next(size + KNOWN_NAMES) < names + KNOWN_NAMES)) return false;
  }
  return at === all.length && names + kinds >= 0;
}

function take(blob: string, settings: string, text: Text): boolean {
  if (!blob.startsWith(settings)) return false;
  if (blob.length === settings.length || text.isChecked) return true;
  if (!isSound(blob, settings.length + 1, text.length)) return false;
  give(blob, settings.length + 1, text);
  text.isChecked = text.free.every(id => id < text.names.texts.length);
  if (text.isChecked) text.jsx.used = (blob.charCodeAt(settings.length) - 48) & 255;
  else text.summaryAt.clear();
  return text.isChecked;
}

const settingsOfBundle = (text: Text): string => E.digest(text.whole) + " " + settingsOf(text);

/** What `bun build --bytecode` writes for a text that has been parsed */
export function codeOfBundle(text: Text, depth: number): Uint8Array | null {
  const all = outline(text), some = all === null || depth < 4294967295 ? outline(text, depth) : all;
  return some === null ? null : utf8((some === all ? "=" : "<") + settingsOfBundle(text) + "0" + some);
}

function codeBeside(path: string): string {
  const opened = open(path + ".jsc", 0, 0);
  if (typeof opened === "number") return "";
  using fd = opened;
  const look = (all: Uint8Array): string => {
    const end = all.length - 24;
    const isWhole = end > 0 && load64(all, end) === u64(end) && load64(all, end + 8) === wyhash(0n, all.subarray(0, end));
    return isWhole && latin1(all.subarray(end + 16)) === "\0bun.jsc" ? latin1(all.subarray(0, end)) : "";
  };
  const found = readAll<string>(fd, 2147483647, look, look);
  return typeof found === "number" ? "" : found;
}

let tells: boolean | null = null;

export function tellOfCode(isThere: boolean): void {
  tells ??= ["1", "true"].includes(getenv("BUN_JSC_verboseDiskCache") ?? "");
  if (tells) writeAllTo(2, utf8("[Disk Cache] Cache " + (isThere ? "hit" : "miss") + " for sourceCode\n"));
}

/** Before it is parsed */
export function takeCodeOfBundle(path: string, text: Text, isAnnounced: boolean): boolean {
  const inside = carried.get(path);
  const code = inside !== undefined ? latin1(inside.code) : isAnnounced ? codeBeside(path) : "";
  if (code === "" || !take(code.slice(1), settingsOfBundle(text), text)) return false;
  text.isPartlyKnown = !code.startsWith("=");
  return true;
}

class Entry {
  readonly shown: string;
  readonly kind: string;
  readonly key: string;
  private readonly settings: string;
  /** What is said if it comes to be used */
  report = "";
  wasAccepted = false;
  isPersisted = false;

  /** `text` is null if there is nothing to be written. */
  constructor(
    path: string,
    readonly isModule: boolean,
    readonly code: string,
    public text: Text | null,
  ) {
    const below = isPortable ? relative(false, directory, path) : "";
    if (below !== "") this.report = "[compile cache] using relative path " + below + " from " + directory + "\n";
    this.shown = isModule ? "file://" + path : path;
    this.kind = isModule ? "ESM" : "CommonJS";
    this.settings = text === null ? "" : settingsOf(text);
    this.key = load64(sha256(utf8((isModule ? "\0" : "\x01") + (below || path))), 0).toString(16).padStart(16, "0");
  }

  /** What is wrong with it, if anything */
  private flawIn(all: Uint8Array): string {
    if (all.length < HEADER) return "reading header failed";
    const code = utf8(this.code);
    const [magic, size, blobSize] = [load32(all, 0), load32(all, 4), load32(all, 8)];
    const [hash, blobHash] = [hexText(all.subarray(12, 44)), hexText(all.subarray(44, HEADER))];
    this.report += "[" + [magic, size, blobSize, hash, blobHash].join(" ") + "]...";
    if (magic !== MAGIC) return "magic number mismatch: expected " + MAGIC + ", actual " + magic;
    if (size !== code.length) return "code size mismatch: expected " + code.length + ", actual " + size;
    const isSameCode = isSame(all.subarray(HEADER, HEADER + size), code);
    const expected = isSameCode ? hash : hexText(sha256(code));
    const blob = all.subarray(startOfBlob(size));
    const isWhole = all.length === startOfBlob(size) + blobSize;
    if (hash !== expected || (isWhole && !isSameCode)) return "code hash mismatch: expected " + expected + ", actual " + hash;
    if (!isWhole) return "cache size mismatch: expected " + blobSize + ", actual " + blob.length;
    if (hexText(sha256(blob)) !== blobHash) return "cache hash mismatch: expected " + blobHash + ", actual " + hexText(sha256(blob));
    this.wasAccepted = this.text !== null && take(new TextDecoder("utf-8", { ignoreBOM: true }).decode(blob), this.settings, this.text);
    return " success, size=" + blobSize;
  }

  private outcome(): string {
    const opened = open(directory + "/" + this.key, 0o400000, 0);
    if (typeof opened === "number") return opened === -2 ? " no such file or directory" : " " + nameOf(opened);
    using fd = opened;
    const look = (all: Uint8Array): string => this.flawIn(all);
    const found = readAll<string>(fd, 2147483647, look, look);
    return typeof found === "number" ? " " + nameOf(found) : found;
  }

  read(): void {
    this.report += "[compile cache] reading cache from " + directory + "/" + this.key + " for " + this.kind + " " + this.shown + "...";
    const outcome = this.outcome();
    this.report += outcome + "\n";
  }

  private put(into: string, header: Uint8Array, code: Uint8Array, blob: Uint8Array): int {
    const opened = open(into, 0o301, 0o600);
    if (typeof opened === "number") return log("failed. " + nameOf(opened) + "\n"), opened;
    using fd = opened;
    log(" -> " + into + "\n");
    const about = [MAGIC, code.length, blob.length, hexText(header.subarray(12, 44)), hexText(header.subarray(44))].join(" ");
    say("writing cache for " + this.kind + " " + this.shown + " to temporary file " + into + " [" + about + "]...");
    const gap = new Uint8Array(startOfBlob(code.length) - HEADER - code.length);
    const result = Math.min(writeAll(fd, header), writeAll(fd, code), writeAll(fd, gap), writeAll(fd, blob), 0);
    log(result < 0 ? "failed: " + nameOf(result) + "\n" : "success\n");
    return result;
  }

  write(text: Text): void {
    "use gate";
    const made = (text.syntax & Syntax.Metadata) === 0 ? outline(text) : null;
    const blob = utf8(this.settings + (made === null ? "" : String.fromCharCode(48 + text.jsx.used) + made));
    const code = utf8(this.code);
    const header = new Uint8Array(HEADER);
    store32(header, 0, MAGIC);
    store32(header, 4, code.length >>> 0);
    store32(header, 8, blob.length >>> 0);
    header.set(sha256(code), 12);
    header.set(sha256(blob), 44);
    const target = directory + "/" + this.key;
    const scratch = directory + "/." + sys.processNumber() + "-" + Math.random().toString(16).slice(2) + "." + this.key;
    say("Creating temporary file for cache of " + this.shown + " (" + this.kind + ")...");
    let result = this.put(scratch, header, code, blob);
    if (result === 0) {
      say("Renaming " + scratch + " to " + target + "...");
      result = atPath(scratch, from => atPath(target, to => calls.rename(HERE, from, HERE, to)));
      log(result < 0 ? "failed: " + nameOf(result) + "\n" : "success\n");
    }
    this.isPersisted = result === 0;
    if (result < 0) atPath(scratch, path => calls.unlink(HERE, path, 0));
    else this.text = null;
  }
}

const entries = new Map<string, Entry>();
/** It takes parsing to know what kind of module a file is. */
let tried: Entry[] = [];

function result(status: Status, message: string, place: string = ""): JSObject {
  const made = E.objectWith("status", status);
  if (message !== "") made.append("message", message, P.All);
  if (place !== "") made.append("directory", place, P.All);
  return made;
}

/** Its mode, with the number of the owner above */
function modeAndOwner(path: string): i64 {
  const status = new BigInt64Array(18);
  const found = atPath(path, p => calls.describePath(HERE, p, status, 0x100));
  return found < 0 ? -1n : status[3];
}

function enableIn(given: string, portable: boolean): JSObject {
  const user = sys.user();
  const tag = (isArm64() ? "v1.4.6-aarch64" : "v1.4.6-x86_64") + "-626d01310-" + user;
  const whole = given.startsWith("/") ? given : resolve(false, 1, () => given);
  if (whole.length + tag.length + 3 > 4096) return result(Status.Failed, "Cannot create cache directory: path too long");
  const tagged = whole + (whole.endsWith("/") ? "" : "/") + tag;
  say("resolved path " + given + " + " + tag + " -> " + tagged + "\n");
  const made = makeAll(tagged, 0o755);
  const found = modeAndOwner(tagged);
  const error = made < 0 ? made : (found & 0o170000n) === 0o40000n ? 0 : -20;
  const isPrivate = found >> 32n === user && (found & 0o22n) === 0n;
  const outcome = error < 0 ? nameOf(error) : isPrivate ? "success" : "not owned by the current user or writable by others";
  say("creating cache directory " + tagged + "..." + outcome + "\n");
  if (error < 0) return result(Status.Failed, "Cannot create cache directory: " + outcome);
  const rule = "it must be owned by the current user and not be group- or world-writable";
  if (!isPrivate) return result(Status.Failed, "Cannot use cache directory: " + rule);
  const real = portable ? realPath(tagged) : tagged;
  directory = typeof real === "number" ? tagged : real;
  isPortable = portable;
  return result(Status.Enabled, "", whole);
}

function isDisabled(): boolean {
  const yes = getenv("NODE_DISABLE_COMPILE_CACHE") !== undefined;
  if (yes) say("Disabled by NODE_DISABLE_COMPILE_CACHE.\n");
  return yes;
}

function enable(given: JS, portable: JS): JSObject {
  if (isDisabled()) return result(Status.Disabled, "Disabled by NODE_DISABLE_COMPILE_CACHE");
  if (directory !== "") return result(Status.AlreadyEnabled, "", directory);
  const usual = (getenv("TMPDIR") || getenv("TMP") || getenv("TEMP") || "/tmp") + "/node-compile-cache";
  const place = typeof given === "string" ? given : getenv("NODE_COMPILE_CACHE") || usual.replace("//", "/");
  return enableIn(place, portable === undefined ? getenv("NODE_COMPILE_CACHE_PORTABLE") === "1" : E.toBoolean(portable));
}

export function isCaching(): boolean {
  if (hasLooked) return directory !== "";
  hasLooked = true;
  const place = carried.size > 0 ? "" : (getenv("NODE_COMPILE_CACHE") ?? "");
  if (place !== "" && directory === "" && !isDisabled()) enableIn(place, getenv("NODE_COMPILE_CACHE_PORTABLE") === "1");
  return directory !== "";
}

const isFile = (path: string): boolean => path.startsWith("/") && !path.endsWith("/[eval]") && !path.endsWith("/[stdin]");

/** Before it is parsed */
export function consultCache(path: string, text: Text, isModule: boolean): void {
  "use gate";
  if (!isFile(path)) return;
  const entry = new Entry(path, isModule, text.whole, text);
  entry.read();
  tried.push(entry);
}

/** After that */
export function noteInCache(path: string, isModule: boolean, hasFailed: boolean): void {
  "use gate";
  const entry = hasFailed ? new Entry(path, isModule, "", null) : tried.find(each => each.isModule === isModule);
  tried = [];
  if (entry === undefined || !isFile(path)) return;
  const known = entries.get(entry.key);
  if (known !== undefined && (hasFailed || known.code === entry.code)) return;
  if (hasFailed) entry.read();
  log(entry.report);
  entries.set(entry.key, entry);
  if (hasFailed) return;
  const outcome = entry.wasAccepted ? " was accepted, keeping" : " was not initialized, initializing";
  say("code cache for " + entry.kind + " " + entry.shown + outcome + " the in-memory entry\n");
  if (entry.wasAccepted) entry.text = null;
}

export function persistCache(): void {
  if (directory === "") return;
  const due: Entry[] = [];
  for (const entry of entries.values()) {
    const { isPersisted, wasAccepted } = entry;
    const why = isPersisted ? "cache was already persisted" : wasAccepted ? "cache was the same" : "the cache was not initialized";
    if (entry.text === null) say("skip persisting " + entry.kind + " " + entry.shown + " because " + why + "\n");
    else due.push(entry);
  }
  for (const entry of due) E.attempt(() => entry.write(entry.text!), () => {});
  say("Clear deserialized cache.\n");
}

function flush(): void {
  if (directory === "") return;
  say("module.flushCompileCache() requested.\n");
  persistCache();
  say("module.flushCompileCache() finished.\n");
}

export function exposeCompileCache(b: JSObject): void {
  expose(b, "enableCompileCache", 2, (self, args) => enable(args.at(0), args.at(1)));
  expose(b, "getCompileCacheDir", 0, () => (contact(), directory || undefined));
  expose(b, "flushCompileCache", 0, () => (contact(), void flush()));
}
