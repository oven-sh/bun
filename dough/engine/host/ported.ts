"use dough";
// The bindings of what is in bun/.
import { getenv, withUtf8 } from "dough";
import { deepEquals, Mode, symComparesAs } from "../../bun/equal/deep-equals.ts";
import { Match } from "../../bun/equal/deep-match.ts";
import { adler32, crc32 } from "../../bun/hash/checksums.ts";
import { cityHash32, cityHash64 } from "../../bun/hash/cityhash.ts";
import { murmur32v2, murmur32v3, murmur64v2 } from "../../bun/hash/murmur.ts";
import { rapidhash } from "../../bun/hash/rapidhash.ts";
import { wyhash } from "../../bun/hash/wyhash.ts";
import { xxHash32, xxHash64 } from "../../bun/hash/xxhash.ts";
import { xxHash3 } from "../../bun/hash/xxhash3.ts";
import { MAX_PATH_BYTES, workingDirectory } from "../../bun/path/directory.ts";
import { display } from "../../bun/rust/bytes.ts";
import type { Bytes } from "../../bun/rust/bytes.ts";
import { intersects } from "../../bun/semver/intersects.ts";
import { order, parseQuery, satisfies } from "../../bun/semver/query.ts";
import { symLength } from "../../bun/test/matchers-collections.ts";
import { stripAnsi } from "../../bun/text/ansi.ts";
import { escapeHtml } from "../../bun/text/escape-html.ts";
import { sliceAnsi } from "../../bun/text/slice.ts";
import { wrapAnsi, Wrapping } from "../../bun/text/wrap.ts";
import { stringWidth, widthByCodePoint } from "../../bun/text/width.ts";
import { which } from "../../bun/which/which.ts";
import * as E from "../index.ts";
import { runKernel } from "./kernels.ts";
import { Args, JSObject, P } from "../index.ts";
import type { JS } from "../index.ts";
import { exposeFormats } from "./formats.ts";
import { exposeGlobs } from "./globs.ts";
import { mostInText } from "./limits.ts";
import { exposeLinting } from "./lint/index.ts";
import { exposePaths } from "./paths.ts";
import { exposeShell } from "./shell.ts";
import { exposeSinks } from "./sinks.ts";
import { exposeSourceMaps } from "./source-maps.ts";
import { exposeTranspiler } from "./transpiler.ts";
import { exposeUtilities } from "./utilities.ts";
import { bytesOf, expose, newError, optionOf, typeError } from "./system.ts";

function exposeEquality(binding: JSObject): void {
  binding.append("comparesAs", symComparesAs, P.All);
  binding.append("lengthForTests", symLength, P.All);
  expose(binding, "deepEquals", 2, (self, args) => {
    if (args.length < 2) E.throwType("Bun.deepEquals() expects 2 values to compare");
    return deepEquals(
      args.at(0),
      args.at(1),
      args.at(2) !== true ? Mode.Loose : args.at(3) === true ? Mode.Strict | Mode.AnyPrototype : Mode.Strict,
    );
  });
  expose(binding, "deepMatch", 2, (self, args) => {
    if (args.length < 2) E.throwType("Bun.deepMatch() expects 2 values to compare");
    const subset = args.at(0);
    const object = args.at(1);
    if (!(subset instanceof JSObject) || !(object instanceof JSObject)) E.throwType("Bun.deepMatch() expects 2 objects to compare");
    return new Match(object, subset, false, false).isMatch;
  });
  expose(binding, "jsFunctionIsDeepStrictEqual", 3, (self, args) =>
    deepEquals(args.at(0), args.at(1), E.toBoolean(args.at(2)) ? Mode.Strict | Mode.Node | Mode.AnyPrototype : Mode.Strict | Mode.Node),
  );
}

function seedOf(v: JS): u64 {
  if (v instanceof E.JSBigInt) return v.low64();
  if (typeof v !== "number" || v !== v || v === -Infinity) return 0n;
  return v >= 18446744073709551616 ? 0xffffffffffffffffn : E.bigFromNumber(Math.trunc(v)).low64();
}

function low32(x: u64): u32 {
  return Number(x & 0xffffffffn) >>> 0;
}

function hashed(binding: JSObject, args: Args, hash: (data: Uint8Array, seed: u64) => JS): JS {
  "use inline";
  const data = args.at(0);
  return args.length === 1 && data instanceof E.Uint8Elements ? hash(data.bytes(), 0n) : hashedWhatever(binding, data, args.at(1), hash);
}

function hashedWhatever(binding: JSObject, data: JS, seeded: JS, hash: (data: Uint8Array, seed: u64) => JS): JS {
  const seed = seedOf(seeded);
  if (data == null) throw typeError("data must be a string, ArrayBuffer, ArrayBufferView or Blob");
  if (!(data instanceof E.BufferView) && data instanceof JSObject) data = E.call1(binding.getProp("bytesIfBlob"), undefined, data);
  if (data instanceof E.BufferView || data instanceof E.BufferObject) return hash(bytesOf(data, "data"), seed);
  return withUtf8(E.toStr(data), bytes => hash(bytes, seed));
}

function newHash(b: JSObject): JSObject {
  const all = E.newNative("hash", 1, (self, args) => hashed(b, args, (data, seed) => E.bigFromU64(wyhash(seed, data))));
  all.materialize();
  expose(all, "wyhash", 1, (self, args) => hashed(b, args, (data, seed) => E.bigFromU64(wyhash(seed, data))));
  expose(all, "adler32", 1, (self, args) => hashed(b, args, data => adler32(data, 1)));
  expose(all, "crc32", 1, (self, args) => hashed(b, args, (data, seed) => crc32(data, low32(seed))));
  expose(all, "cityHash32", 1, (self, args) => hashed(b, args, data => cityHash32(data)));
  expose(all, "cityHash64", 1, (self, args) => hashed(b, args, (data, seed) => E.bigFromU64(cityHash64(data, seed))));
  expose(all, "xxHash32", 1, (self, args) => hashed(b, args, (data, seed) => xxHash32(low32(seed), data)));
  expose(all, "xxHash64", 1, (self, args) => hashed(b, args, (data, seed) => E.bigFromU64(xxHash64(seed, data))));
  expose(all, "xxHash3", 1, (self, args) => hashed(b, args, (data, seed) => E.bigFromU64(xxHash3(seed & 0xffffffffn, data))));
  expose(all, "murmur32v2", 1, (self, args) => hashed(b, args, (data, seed) => murmur32v2(data, low32(seed))));
  expose(all, "murmur32v3", 1, (self, args) => hashed(b, args, (data, seed) => murmur32v3(data, low32(seed))));
  expose(all, "murmur64v2", 1, (self, args) => hashed(b, args, (data, seed) => E.bigFromU64(murmur64v2(data, seed))));
  expose(all, "rapidhash", 1, (self, args) => hashed(b, args, (data, seed) => E.bigFromU64(rapidhash(seed, data))));
  expose(b, "xxHash3", 2, (self, args) => E.bigFromU64(xxHash3(seedOf(args.at(1)), bytesOf(args.at(0), "data"))));
  return all;
}

function onTwoTexts(args: Args, use: (a: Uint8Array, b: Uint8Array) => JS): JS {
  "use inline";
  const a = E.toStr(args.at(0));
  const b = E.toStr(args.at(1));
  return withUtf8(a, x => withUtf8(b, y => use(x, y)));
}

function newSemver(binding: JSObject): JSObject {
  const semver = E.newObject();
  expose(semver, "satisfies", 2, (self, args) => onTwoTexts(args, (version, range) => satisfies(version, range)));
  expose(semver, "order", 2, (self, args) =>
    onTwoTexts(args, (a, b) => {
      const result = order(a, b);
      if (typeof result === "string") throw newError("Invalid SemVer: " + result + "\n");
      return result;
    }),
  );
  expose(binding, "runKernel", 3, (self, args) => runKernel(args));
  expose(binding, "semverIntersects", 2, (self, args) => onTwoTexts(args, (a, b) => intersects(parseQuery(a), a, parseQuery(b), b)));
  return semver;
}

function wrapped(text: string, columns: JS, options: JS): string {
  if (text.length === 0) return text;
  const wanted = E.toInteger(columns);
  const option = (name: Atom): JS => (options instanceof JSObject ? options.getProp(name) : undefined);
  const isHard = E.toBoolean(option("hard"));
  const keepsWords = option("wordWrap") !== false;
  const trims = option("trim") !== false;
  const isNarrow = option("ambiguousIsNarrow");
  const count = wanted > 0 && wanted < Infinity ? (Math.min(wanted, 0xffffffffff) as int) : 0;
  const how = new Wrapping(count, isHard, keepsWords, trims, isNarrow !== undefined && !E.toBoolean(isNarrow));
  return wrapAnsi(text, how, mostInText()) ?? E.throwRange("Out of memory");
}

function sliced(text: string, start: JS, end: JS, options: JS, last: JS): string {
  if (text.length === 0) return text;
  const from = E.toInteger(start);
  const to = end === undefined ? Infinity : E.toInteger(end);
  const ellipsis = options instanceof JSObject ? options.getProp("ellipsis") : options;
  const isNarrow = options instanceof JSObject ? options.getProp("ambiguousIsNarrow") : undefined;
  const isLastAsked = typeof options === "string" || options === undefined;
  const isWide = isNarrow !== undefined ? !E.toBoolean(isNarrow) : (isLastAsked ? last : options) === false;
  const part = sliceAnsi(text, from, to, typeof ellipsis === "string" ? ellipsis : "", isWide, mostInText());
  return part ?? E.throwRange("Out of memory");
}

function exposeText(binding: JSObject): void {
  expose(binding, "escapeHTML", 2, (self, args) => escapeHtml(E.toStr(args.at(0)), () => E.throwRange("Out of memory")));
  expose(binding, "stripANSI", 1, (self, args) => stripAnsi(E.toStr(args.at(0)), mostInText()) ?? E.throwRange("Out of memory"));
  expose(binding, "wrapAnsi", 3, (self, args) => wrapped(E.toStr(args.at(0)), args.at(1), args.at(2)));
  expose(binding, "sliceAnsi", 5, (self, args) => sliced(E.toStr(args.at(0)), args.at(1), args.at(2), args.at(3), args.at(4)));
  expose(binding, "widthOfComposed", 1, (self, args) => widthByCodePoint(E.normalize(E.toStr(args.at(0)), "NFC"), true, false));
  expose(binding, "widthOfClusters", 1, (self, args) => stringWidth(E.normalize(E.toStr(args.at(0)), "NFC"), false, false));
  expose(binding, "stringWidth", 2, (self, args) => {
    const text = args.at(0) === undefined ? "" : E.toStr(args.at(0));
    const options = args.at(1);
    if (text.length === 0 || !(options instanceof JSObject)) return stringWidth(text, false, false);
    const flag = (name: Atom, otherwise: boolean): boolean => {
      const v = optionOf(options, name);
      return v == null || v === "" ? otherwise : E.toBoolean(v);
    };
    const countsAnsi = flag("countAnsiEscapeCodes", false);
    const isAmbiguousWide = !flag("ambiguousIsNarrow", true);
    return flag("perCodePoint", false)
      ? widthByCodePoint(text, countsAnsi, isAmbiguousWide)
      : stringWidth(text, countsAnsi, isAmbiguousWide);
  });
}

const utf8 = (v: JS): Bytes => new TextEncoder().encode(E.toStr(v));

let searchedByDefault: Bytes | null = null;

function findExecutable(args: Args): JS {
  const command = utf8(args.at(0) ?? "");
  const options = args.at(1);
  const path = options instanceof JSObject ? optionOf(options, "PATH") : undefined;
  const searched = path === undefined ? (searchedByDefault ??= utf8(getenv("PATH") ?? "")) : utf8(path);
  const cwd = options instanceof JSObject ? optionOf(options, "cwd") : undefined;
  const directory = cwd === undefined ? workingDirectory() : utf8(cwd);
  if (command.length >= MAX_PATH_BYTES) throw newError("bin path is too long");
  const found = which(searched, directory, command);
  return found === null ? null : display(found.view());
}

export function exposePorted(binding: JSObject): void {
  exposeEquality(binding);
  exposeFormats(binding);
  exposeGlobs(binding);
  exposeTranspiler(binding);
  exposePaths(binding);
  exposeShell(binding);
  exposeSinks(binding);
  exposeSourceMaps(binding);
  exposeLinting(binding);
  exposeUtilities(binding);
  exposeText(binding);
  expose(binding, "which", 1, (self, args) => findExecutable(args));
  binding.append("hash", newHash(binding), P.All);
  binding.append("semver", newSemver(binding), P.All);
}
