"use dough";
import { bitsOf, bitsOf32, floatOf, floatOf32, heldAsInt32, load16, load32, load64, store16, store32, store64 } from "dough";
import { atom, int, swap32, swap64, u64, wrapU64 } from "dough";
import * as E from "../index.ts";
import { Args, JSObject, Uint8Elements } from "../index.ts";
import type { JS } from "../index.ts";
import { Shortcuts } from "./shortcuts.ts";

const numbers = new Shortcuts(true);

function swap16(x: u16): u16 {
  return ((x << 8) | (x >> 8)) & 65535;
}

function slowly(name: Atom, self: JS, args: Args): JS {
  "use inline";
  E.noteUnusual();
  return numbers.slowly(name, self, args);
}

function read(name: Atom, self: JS, args: Args, size: Int<1, 8>, how: (bytes: Uint8Array, at: usize) => JS): JS {
  "use inline";
  const at = args.at(0);
  if (!(self instanceof Uint8Elements) || !heldAsInt32(at)) return slowly(name, self, args);
  const bytes = self.block.bytes;
  const start = self.offset + at;
  return at >= 0 && start + size <= Math.min(self.quickEnd, bytes.length) ? how(bytes, start) : slowly(name, self, args);
}

type Stores = (bytes: Uint8Array, at: usize, n: number) => void;

function writeAny(name: Atom, self: JS, args: Args, size: Int<1, 8>, how: Stores): JS {
  "use inline";
  const n = args.at(0);
  const at = args.at(1);
  if (!(self instanceof Uint8Elements) || !heldAsInt32(at) || typeof n !== "number") return slowly(name, self, args);
  const bytes = self.block.bytes;
  const start = self.offset + at;
  if (at < 0 || start + size > Math.min(self.quickEnd, bytes.length)) return slowly(name, self, args);
  how(bytes, start, n);
  return at + size;
}

function write(name: Atom, self: JS, args: Args, size: Int<1, 8>, least: int, most: int, how: Stores): JS {
  "use inline";
  const n = args.at(0);
  return typeof n === "number" && n >= least && n <= most ? writeAny(name, self, args, size, how) : slowly(name, self, args);
}

function writeBig(name: Atom, self: JS, args: Args, isSigned: boolean, isLittle: boolean): JS {
  const n = args.at(0);
  const at = args.at(1);
  if (!(self instanceof Uint8Elements) || !heldAsInt32(at) || !(n instanceof E.JSBigInt) || !n.fits64(isSigned)) return slowly(name, self, args);
  const bytes = self.block.bytes;
  const start = self.offset + at;
  const low = n.low64();
  if (at < 0 || start + 8 > Math.min(self.quickEnd, bytes.length)) return slowly(name, self, args);
  store64(bytes, start, isLittle ? low : swap64(low));
  return at + 8;
}

function readSome(name: Atom, self: JS, args: Args, isSigned: boolean, isLittle: boolean): JS {
  const at = args.at(0);
  const size = args.at(1);
  if (!(self instanceof Uint8Elements) || !heldAsInt32(at) || !heldAsInt32(size) || size < 1 || size > 6) return slowly(name, self, args);
  const bytes = self.block.bytes;
  const start = self.offset + at;
  if (at < 0 || start + size > Math.min(self.quickEnd, bytes.length)) return slowly(name, self, args);
  let n: u64 = 0n;
  for (let i = 0; i < size; i++) n = wrapU64(n << 8n) | u64(bytes[isLittle ? start + size - 1 - i : start + i]);
  const sign = isSigned ? 1n << u64(size * 8 - 1) : 0n;
  return int((n ^ sign) & 0xffffffffffffn) - int(sign & 0xffffffffffffn);
}

function writeSome(name: Atom, self: JS, args: Args, isSigned: boolean, isLittle: boolean): JS {
  const n = args.at(0);
  const at = args.at(1);
  const size = args.at(2);
  if (!(self instanceof Uint8Elements) || !heldAsInt32(at) || !heldAsInt32(size) || size < 1 || size > 6) return slowly(name, self, args);
  const bytes = self.block.bytes;
  const start = self.offset + at;
  const above = 2 ** (size * 8 - (isSigned ? 1 : 0));
  if (typeof n !== "number" || !(n >= (isSigned ? -above : 0) && n < above) || Math.trunc(n) !== n) return slowly(name, self, args);
  if (at < 0 || start + size > Math.min(self.quickEnd, bytes.length)) return slowly(name, self, args);
  let rest = u64((n + 2 ** 48) as int);
  for (let i = 0; i < size; i++, rest >>= 8n) bytes[isLittle ? start + i : start + size - 1 - i] = int(rest & 255n);
  return at + size;
}

function addTheRest(proto: JSObject): void {
  for (const isLittle of [true, false]) {
    for (const isSigned of [true, false]) {
      const kind = (isSigned ? "Int" : "UInt") + (isLittle ? "LE" : "BE");
      const reads = atom("read" + kind), writes = atom("write" + kind), writesBig = atom("writeBig" + kind.replace("t", "t64"));
      numbers.add(proto, reads, (self, args) => readSome(reads, self, args, isSigned, isLittle));
      numbers.add(proto, writes, (self, args) => writeSome(writes, self, args, isSigned, isLittle));
      numbers.add(proto, writesBig, (self, args) => writeBig(writesBig, self, args, isSigned, isLittle));
    }
  }
}

export function addAccessors(proto: JSObject): void {
  addTheRest(proto);
  numbers.add(proto, "readUInt8", (self, args) => {
    "use open";
    "use name readUInt8";
    return read("readUInt8", self, args, 1, (b, at) => b[at]);
  });
  numbers.add(proto, "readInt8", (self, args) => {
    "use open";
    "use name readInt8";
    return read("readInt8", self, args, 1, (b, at) => (b[at] << 24) >> 24);
  });
  numbers.add(proto, "readUInt16LE", (self, args) => {
    "use open";
    "use name readUInt16LE";
    return read("readUInt16LE", self, args, 2, (b, at) => load16(b, at));
  });
  numbers.add(proto, "readUInt16BE", (self, args) => {
    "use open";
    "use name readUInt16BE";
    return read("readUInt16BE", self, args, 2, (b, at) => swap16(load16(b, at)));
  });
  numbers.add(proto, "readInt16LE", (self, args) => {
    "use open";
    "use name readInt16LE";
    return read("readInt16LE", self, args, 2, (b, at) => (load16(b, at) << 16) >> 16);
  });
  numbers.add(proto, "readInt16BE", (self, args) => {
    "use open";
    "use name readInt16BE";
    return read("readInt16BE", self, args, 2, (b, at) => (swap16(load16(b, at)) << 16) >> 16);
  });
  numbers.add(proto, "readUInt32LE", (self, args) => {
    "use open";
    "use name readUInt32LE";
    return read("readUInt32LE", self, args, 4, (b, at) => load32(b, at));
  });
  numbers.add(proto, "readUInt32BE", (self, args) => {
    "use open";
    "use name readUInt32BE";
    return read("readUInt32BE", self, args, 4, (b, at) => swap32(load32(b, at)));
  });
  numbers.add(proto, "readInt32LE", (self, args) => {
    "use open";
    "use name readInt32LE";
    return read("readInt32LE", self, args, 4, (b, at) => load32(b, at) | 0);
  });
  numbers.add(proto, "readInt32BE", (self, args) => {
    "use open";
    "use name readInt32BE";
    return read("readInt32BE", self, args, 4, (b, at) => swap32(load32(b, at)) | 0);
  });
  numbers.add(proto, "readFloatLE", (self, args) => {
    "use open";
    "use name readFloatLE";
    return read("readFloatLE", self, args, 4, (b, at) => floatOf32(load32(b, at)));
  });
  numbers.add(proto, "readFloatBE", (self, args) => {
    "use open";
    "use name readFloatBE";
    return read("readFloatBE", self, args, 4, (b, at) => floatOf32(swap32(load32(b, at))));
  });
  numbers.add(proto, "readDoubleLE", (self, args) => {
    "use open";
    "use name readDoubleLE";
    return read("readDoubleLE", self, args, 8, (b, at) => floatOf(load64(b, at)));
  });
  numbers.add(proto, "readDoubleBE", (self, args) => {
    "use open";
    "use name readDoubleBE";
    return read("readDoubleBE", self, args, 8, (b, at) => floatOf(swap64(load64(b, at))));
  });
  numbers.add(proto, "readBigUInt64LE", (self, args) => {
    "use open";
    "use name readBigUInt64LE";
    return read("readBigUInt64LE", self, args, 8, (b, at) => E.bigFromU64(load64(b, at)));
  });
  numbers.add(proto, "readBigUInt64BE", (self, args) => {
    "use open";
    "use name readBigUInt64BE";
    return read("readBigUInt64BE", self, args, 8, (b, at) => E.bigFromU64(swap64(load64(b, at))));
  });
  numbers.add(proto, "readBigInt64LE", (self, args) => {
    "use open";
    "use name readBigInt64LE";
    return read("readBigInt64LE", self, args, 8, (b, at) => E.bigFromI64(load64(b, at)));
  });
  numbers.add(proto, "readBigInt64BE", (self, args) => {
    "use open";
    "use name readBigInt64BE";
    return read("readBigInt64BE", self, args, 8, (b, at) => E.bigFromI64(swap64(load64(b, at))));
  });
  numbers.add(proto, "writeUInt8", (self, args) => {
    "use open";
    "use name writeUInt8";
    return write("writeUInt8", self, args, 1, 0, 255, (b, at, n) => void (b[at] = n & 255));
  });
  numbers.add(proto, "writeInt8", (self, args) => {
    "use open";
    "use name writeInt8";
    return write("writeInt8", self, args, 1, -128, 127, (b, at, n) => void (b[at] = n & 255));
  });
  numbers.add(proto, "writeUInt16LE", (self, args) => {
    "use open";
    "use name writeUInt16LE";
    return write("writeUInt16LE", self, args, 2, 0, 65535, (b, at, n) => store16(b, at, n & 65535));
  });
  numbers.add(proto, "writeUInt16BE", (self, args) => {
    "use open";
    "use name writeUInt16BE";
    return write("writeUInt16BE", self, args, 2, 0, 65535, (b, at, n) => store16(b, at, swap16(n & 65535)));
  });
  numbers.add(proto, "writeInt16LE", (self, args) => {
    "use open";
    "use name writeInt16LE";
    return write("writeInt16LE", self, args, 2, -32768, 32767, (b, at, n) => store16(b, at, n & 65535));
  });
  numbers.add(proto, "writeInt16BE", (self, args) => {
    "use open";
    "use name writeInt16BE";
    return write("writeInt16BE", self, args, 2, -32768, 32767, (b, at, n) => store16(b, at, swap16(n & 65535)));
  });
  numbers.add(proto, "writeUInt32LE", (self, args) => {
    "use open";
    "use name writeUInt32LE";
    return write("writeUInt32LE", self, args, 4, 0, 4294967295, (b, at, n) => store32(b, at, n >>> 0));
  });
  numbers.add(proto, "writeUInt32BE", (self, args) => {
    "use open";
    "use name writeUInt32BE";
    return write("writeUInt32BE", self, args, 4, 0, 4294967295, (b, at, n) => store32(b, at, swap32(n >>> 0)));
  });
  numbers.add(proto, "writeInt32LE", (self, args) => {
    "use open";
    "use name writeInt32LE";
    return write("writeInt32LE", self, args, 4, -2147483648, 2147483647, (b, at, n) => store32(b, at, n >>> 0));
  });
  numbers.add(proto, "writeInt32BE", (self, args) => {
    "use open";
    "use name writeInt32BE";
    return write("writeInt32BE", self, args, 4, -2147483648, 2147483647, (b, at, n) => store32(b, at, swap32(n >>> 0)));
  });
  numbers.add(proto, "writeFloatLE", (self, args) => {
    "use open";
    "use name writeFloatLE";
    return writeAny("writeFloatLE", self, args, 4, (b, at, n) => store32(b, at, bitsOf32(Math.fround(n))));
  });
  numbers.add(proto, "writeFloatBE", (self, args) => {
    "use open";
    "use name writeFloatBE";
    return writeAny("writeFloatBE", self, args, 4, (b, at, n) => store32(b, at, swap32(bitsOf32(Math.fround(n)))));
  });
  numbers.add(proto, "writeDoubleLE", (self, args) => {
    "use open";
    "use name writeDoubleLE";
    return writeAny("writeDoubleLE", self, args, 8, (b, at, n) => store64(b, at, bitsOf(n)));
  });
  numbers.add(proto, "writeDoubleBE", (self, args) => {
    "use open";
    "use name writeDoubleBE";
    return writeAny("writeDoubleBE", self, args, 8, (b, at, n) => store64(b, at, swap64(bitsOf(n))));
  });
  E.markBuffers(proto);
}
