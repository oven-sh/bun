"use dough";
"use on demand";
// Stats, StatFs and Dirent
import { i64, u64, wrapI64, wrapU64 } from "dough";
import type * as Disk from "../../../bun/sys/disk.ts";
import { dirname, join } from "../../../bun/path/strings.ts";
import { timeClip } from "../../builtins/date-math.ts";
import { DateObject } from "../../builtins/date.ts";
import * as E from "../../index.ts";
import { Args, JSObject, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Attribute } from "../../web/dom-exception.ts";
import { privateName } from "../diagnostics.ts";
import { errorWithCode, expose } from "../system.ts";
import { eachGlobal, former } from "../renewal.ts";

export const facts = new BigInt64Array(32);
const FIELDS = "dev ino mode nlink uid gid rdev size blksize blocks atimeMs mtimeMs ctimeMs birthtimeMs".split(" ");
const NANOSECONDS = "atimeNs mtimeNs ctimeNs birthtimeNs".split(" ");
/** For each field, which argument of the constructor it is */
const ARGUMENTS = new Uint8Array([0, 7, 1, 2, 3, 4, 5, 8, 6, 9, 10, 11, 12, 13]);
const TIMES = new Uint8Array([8, 14, 12, 10]);
const TESTS = "isBlockDevice isCharacterDevice isDirectory isFIFO isFile isSocket isSymbolicLink".split(" ");
const FORMATS = new Uint16Array([0o60000, 0o20000, 0o40000, 0o10000, 0o100000, 0o140000, 0o120000]);
const TYPES = new Uint8Array([7, 6, 2, 4, 1, 5, 3]);
/** By `d_type` */
const KINDS = new Uint8Array([0, 4, 6, 0, 2, 0, 7, 0, 1, 0, 3, 0, 5, 0, 0, 0]);
let statsShape = E.NO_SHAPE;
let bigStatsShape = E.NO_SHAPE;
let direntShape = E.NO_SHAPE;
let dateShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(statsShape, (statsShape = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(bigStatsShape, (bigStatsShape = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(direntShape, (direntShape = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(dateShape, (dateShape = it)), () => E.NO_SHAPE);

function low(i: Int<0, 31>): u32 {
  return Number(facts[i] & 0xffffffffn) >>> 0;
}

function high(i: Int<0, 31>): u32 {
  return Number((facts[i] >> 32n) & 0xffffffffn) >>> 0;
}

function device(i: Int<0, 31>): number {
  const minor = u64(high(i));
  return Number(((u64(low(i)) & 0xfffn) << 8n) | (minor & 255n) | ((minor & 0xfff00n) << 12n));
}

function whole(n: number): JS {
  return (n | 0) === n ? n | 0 : n;
}

function unsigned(i: Int<0, 31>): number {
  return Number(wrapU64(facts[i]));
}

function plainStats(): JSObject {
  const s = new E.PlainObject(statsShape, 16);
  const all = s.slots;
  all[0] = whole(device(17));
  all[1] = whole(unsigned(4));
  all[2] = high(3) & 0xffff;
  all[3] = low(2);
  all[4] = high(2);
  all[5] = low(3);
  all[6] = whole(device(16));
  all[7] = whole(unsigned(5));
  all[8] = high(0);
  all[9] = whole(unsigned(6));
  for (let i = 0; i < 4; i++) all[10 + i] = Number(facts[TIMES[i]]) * 1e3 + low((TIMES[i] + 1) & 31) / 1e6;
  return s;
}

function nanoseconds(seconds: i64, more: u32): E.JSBigInt {
  if (seconds > -9000000000n && seconds < 9000000000n) return E.bigFromI64(wrapU64(wrapI64(seconds * 1000000000n) + i64(more)));
  return E.bigOp(E.Arith.Add, E.bigOp(E.Arith.Mul, E.bigFromI64(wrapU64(seconds)), E.bigFromInt(1000000000)), E.bigFromInt(more));
}

function bigStats(): JSObject {
  const plain = plainStats();
  const s = new E.PlainObject(bigStatsShape, 20);
  for (let i = 0; i < 10; i++) s.slots[i] = E.bigFromNumber(E.toNumber(plain.slot(i)));
  s.slots[1] = E.bigFromI64(wrapU64(facts[4]));
  s.slots[7] = E.bigFromI64(wrapU64(facts[5]));
  for (let i = 0; i < 4; i++) {
    const time = nanoseconds(facts[TIMES[i]], low((TIMES[i] + 1) & 31));
    s.slots[10 + i] = E.bigOp(E.Arith.Div, time, E.bigFromInt(1000000));
    s.slots[14 + i] = time;
  }
  return s;
}

/** Of `facts` */
export function stats(isBig: boolean): JSObject {
  if (statsShape === E.NO_SHAPE) classes();
  return isBig ? bigStats() : plainStats();
}

function numberOf(v: JS, isBig: boolean): number {
  return isBig ? Number(wrapI64(E.toBigInt(v).low64())) : E.toNumber(v);
}

function keep(on: JSObject, name: E.Key, value: JS): void {
  on.defineOrThrow(name, E.dataDesc(value, P.All));
}

function addDate(proto: JSObject, name: string, isBig: boolean): void {
  const key = E.keyOfString(name);
  const source = E.keyOfString(name + "Ms");
  const getter = E.newNative("get " + name, 0, self => {
    if (!(self instanceof JSObject)) return undefined;
    const date = new DateObject(dateShape, timeClip(numberOf(self.getProp(source), isBig)));
    if ((self.flags & E.O.IsProto) === 0 && !self.hidesProto()) keep(self, key, date);
    return date;
  });
  const setter = E.newNative("set " + name, 1, (self, args) => void (self instanceof JSObject && keep(self, key, args.at(0))));
  proto.append(key, new Attribute(getter, setter), P.Enumerable | P.Configurable | P.Accessor);
}

function shapeWith(from: E.Shape, names: string[]): E.Shape {
  return names.reduce((shape, name) => shape.with(E.keyOfString(name), P.All), from);
}

function constructed(args: Args, newTarget: JSObject | undefined, proto: JSObject, isBig: boolean): JSObject {
  const s = new Loose(newTarget === undefined ? E.rootShape(proto) : E.shapeFor(newTarget, () => E.rootShape(proto)));
  for (let i = 0; i < FIELDS.length; i++) {
    const given = args.at(ARGUMENTS[i]);
    s.append(E.keyOfString(FIELDS[i]), isBig && i >= 10 ? numberOf(given, true) / 1e6 : given, P.All);
  }
  for (let i = 0; isBig && i < 4; i++) s.append(E.keyOfString(NANOSECONDS[i]), args.at(10 + i), P.All);
  return s;
}

function defineStats(isBig: boolean): JSObject {
  const proto = E.newProto(realm.objectProto);
  for (let i = 0; i < TESTS.length; i++) {
    const format = FORMATS[i];
    const test = E.newNative(TESTS[i], 0, self => {
      if (!(self instanceof JSObject)) return undefined;
      const mode = self.getProp("mode");
      return ((isBig ? Number(E.toBigInt(mode).low64() & 0xffffn) : E.toInt32(mode)) & 0o170000) === format;
    });
    proto.append(E.keyOfString(TESTS[i]), test, P.All);
  }
  for (const name of ["atime", "mtime", "ctime", "birthtime"]) addDate(proto, name, isBig);
  E.tag(proto, isBig ? "BigIntStats" : "Stats");
  if (isBig) bigStatsShape = shapeWith(shapeWith(E.rootShape(proto), FIELDS), NANOSECONDS);
  else statsShape = shapeWith(E.rootShape(proto), FIELDS);
  return E.constructor(isBig ? "BigIntStats" : "Stats", 0, proto, (self, args, newTarget) => constructed(args, newTarget, proto, isBig));
}

function defineDirent(): JSObject {
  const proto = E.newProto(realm.objectProto);
  const data = privateName("data");
  for (let i = 0; i < TESTS.length; i++) {
    const type = TYPES[i];
    proto.append(E.keyOfString(TESTS[i]), E.newNative(TESTS[i], 0, self => self instanceof JSObject && self.getProp(data) === type), P.All);
  }
  E.tag(proto, "Dirent");
  direntShape = shapeWith(E.rootShape(proto), ["name", "path"]).with(data, P.All).with("parentPath", P.All);
  return E.constructor("Dirent", 3, proto, (self, args, newTarget) => {
    if (newTarget === undefined) {
      throw errorWithCode(realm.typeErrorProto, "ERR_ILLEGAL_CONSTRUCTOR", "Dirent constructor cannot be called as a function");
    }
    const entry = new Loose(E.shapeFor(newTarget, () => E.rootShape(proto)));
    entry.append("name", args.at(0), P.All);
    entry.append("path", args.at(2), P.All);
    entry.append(data, args.at(1), P.All);
    entry.append("parentPath", args.at(2), P.All);
    return entry;
  });
}

let made: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(made, (made = it)), () => null);

export function classes(): JSObject {
  if (made !== null) return made;
  const all = new Loose(E.rootShape(null));
  made = all;
  dateShape = E.rootShape(realm.intrinsic("Date.prototype"));
  all.append("Stats", defineStats(false), P.All);
  all.append("BigIntStats", defineStats(true), P.All);
  all.append("Dirent", defineDirent(), P.All);
  expose(all, "createStatsForIno", 2, (self, args) => {
    facts.set(new BigInt64Array(32));
    facts[4] = wrapI64(E.toBigInt(args.at(0)).low64());
    return stats(E.toBoolean(args.at(1)));
  });
  return all;
}

let systemShapes: Gc<E.Shape[]> = [];
eachGlobal<Gc<E.Shape[]>>(it => former(systemShapes, (systemShapes = it)), () => []);
const SYSTEM = new Uint8Array([0, 1, 9, 2, 3, 4, 5, 6]);

export function systemStats(from: BigInt64Array, isBig: boolean): JSObject {
  for (const name of systemShapes.length === 0 ? ["StatFs", "BigIntStatFs"] : []) {
    const proto = E.newProto(realm.objectProto);
    E.tag(proto, name);
    systemShapes.push(shapeWith(E.rootShape(proto), "type bsize frsize blocks bfree bavail files ffree".split(" ")));
  }
  const s = new E.PlainObject(systemShapes[isBig ? 1 : 0], 8);
  for (let i = 0; i < 8; i++) s.slots[i] = isBig ? E.bigFromI64(wrapU64(from[SYSTEM[i]])) : whole(Number(from[SYSTEM[i]]));
  return s;
}

/** The directory in which the entries are, as it is shown */
function placeOf(root: string, below: string, goesDown: boolean): string {
  if (!goesDown) return root;
  const parts = [root, below, "x"];
  return dirname(false, join(false, 3, i => parts[i]));
}

export function addNames(all: E.JSArray, found: Disk.Listing, named: (name: string) => JS): E.JSArray {
  let place = -1;
  let prefix = "";
  for (let i = 0; i < found.names.length; i++) {
    if (found.places[i] !== place) {
      place = found.places[i];
      prefix = found.below[place] === "" ? "" : found.below[place] + "/";
    }
    const name = named(prefix + found.names[i]);
    all.elems.push(name);
  }
  return all;
}

export function addEntries(all: E.JSArray, found: Disk.Listing, root: string, goesDown: boolean, named: (name: string) => JS): E.JSArray {
  if (direntShape === E.NO_SHAPE) classes();
  let place = -1;
  let directory: JS = undefined;
  for (let i = 0; i < found.names.length; i++) {
    if (found.places[i] !== place) {
      place = found.places[i];
      directory = named(placeOf(root, found.below[place], goesDown));
    }
    const entry = new E.PlainObject(direntShape, 4);
    entry.slots[0] = named(found.names[i]);
    entry.slots[1] = entry.slots[3] = directory;
    entry.slots[2] = KINDS[found.kinds[i] & 15];
    all.elems.push(entry);
  }
  return all;
}
