"use dough";
import { latin1, load16, load32, load64, nanoseconds, store16, store32, store64, u64, wrapU64 } from "dough";
import { Address, Family } from "../../../bun/net/address.ts";
import * as E from "../../index.ts";
import { JSObject, Loose, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { checkpoint } from "../loop.ts";
import { isBinary, quietly, utf8 } from "../net/shared.ts";
import { bytesOf } from "../system.ts";
import { eachGlobal, former } from "../renewal.ts";

/** Numbers that the JavaScript side reads and writes where they are */
export class Exposed {
  private readonly block: E.Block;

  constructor(holder: JSObject, name: Atom, size: Int<0, 512>) {
    this.block = E.newBlock(size);
    this.block.lent++;
    holder.append(name, E.newBuffer(this.block), P.All);
  }

  is(at: int): boolean {
    return this.block.bytes[at] !== 0;
  }

  set(at: int, value: u8 = 1): void {
    this.block.bytes[at] = value;
  }

  u16(at: int): u16 {
    return load16(this.block.bytes, at);
  }

  setU16(at: int, value: u16): void {
    store16(this.block.bytes, at, value);
  }

  u32(at: int): u32 {
    return load32(this.block.bytes, at);
  }

  setU32(at: int, value: u32): void {
    store32(this.block.bytes, at, value);
  }

  u64(at: int): u64 {
    return load64(this.block.bytes, at);
  }

  setU64(at: int, value: u64): void {
    store64(this.block.bytes, at, value);
  }
}

export abstract class Handle extends Loose {
  readonly state: Exposed;
  private readonly stats: Exposed;

  constructor(shape: E.Shape, size: Int<0, 64>, count: Int<0, 64>) {
    super(shape);
    this.state = new Exposed(this, "state", size);
    this.stats = new Exposed(this, "stats", 8 * count);
    this.append("stateByteOffset", 0, P.All);
    this.append("statsByteOffset", 0, P.All);
    this.stamp(0);
  }

  figure(index: int): u64 {
    return this.stats.u64(8 * index);
  }

  record(index: int, value: number): void {
    this.stats.setU64(8 * index, u64(Math.trunc(Math.min(Math.max(value, 0), 9e15))));
  }

  stamp(index: int): void {
    this.stats.setU64(8 * index, nanoseconds());
  }

  count(index: int, more: int = 1): void {
    this.stats.setU64(8 * index, wrapU64(this.stats.u64(8 * index) + u64(Math.max(more, 0))));
  }
}

export const script = { callbacks: null as JSObject | null, addresses: null as JSObject | null, isOver: false };
eachGlobal<JSObject | null>(it => former(script.callbacks, (script.callbacks = it)), () => null);
eachGlobal<JSObject | null>(it => former(script.addresses, (script.addresses = it)), () => null);

export function run(f: JS, args: JS[], self: JS = undefined): void {
  if (script.isOver) return;
  quietly(() => void E.callWith(f, self, args));
  checkpoint();
}

export function tell(name: Atom, self: JS, ...args: JS[]): void {
  if (script.isOver) return;
  quietly(() => void E.callWith(script.callbacks?.getProp(name), self, args));
  checkpoint();
}

function helper(name: Atom, a: JS, b: JS = undefined, c: JS = undefined): JS {
  return E.call3(script.addresses!.getProp(name), undefined, a, b, c);
}

export function addressFrom(v: JS): Address | null {
  const text = helper("textOf", v);
  return typeof text === "string" ? Address.parse(text, E.toInt32(helper("portOf", v)) & 0xffff) : null;
}

export function addressValue(address: Address | null): JS {
  return address === null ? undefined : helper("make", address.ip, address.port, address.family);
}

export function isListed(list: JS, address: Address): boolean {
  return E.attempt(() => helper("isListed", list, address.ip, address.family === Family.V6 ? "ipv6" : "ipv4") === true, () => false);
}

export function objectIn(from: JS, name: Atom): JSObject | null {
  const v = valueIn(from, name);
  return v instanceof JSObject ? v : null;
}

export function valueIn(from: JS, name: Atom): JS {
  return from instanceof JSObject ? from.getProp(name) : undefined;
}

export function codeOf(v: JS): u64 {
  if (v instanceof E.JSBigInt) return v.low64();
  return typeof v !== "number" || !(v > 0) ? 0n : v >= 18446744073709551615 ? 0xffffffffffffffffn : u64(Math.trunc(v));
}

/** Null if there is none */
export function amountIn(from: JS, name: Atom, most: u32 = 4294967295): u32 | null {
  const v = valueIn(from, name);
  if (typeof v !== "number" && !(v instanceof E.JSBigInt)) return null;
  const n = codeOf(v);
  return n > u64(most) ? most : Number(n) >>> 0;
}

export function textIn(from: JS, name: Atom): string | null {
  const v = valueIn(from, name);
  return v === undefined ? null : E.toStr(v);
}

export function flagIn(from: JS, name: Atom, usual: boolean): boolean {
  const v = valueIn(from, name);
  return v === undefined ? usual : E.toBoolean(v);
}

/** A unit for each byte */
export function bytewise(v: JS): string | null {
  return typeof v === "string" ? latin1(utf8(v)) : isBinary(v) ? latin1(bytesOf(v, "value")) : null;
}

export function decoded(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}
