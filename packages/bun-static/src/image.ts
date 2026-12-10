// The build-time heap as bytes. It is mapped at a fixed address, so its pointers are constants.

import type { Class } from "./infer";
import { flagsOf, type Plan, type Rep } from "./plan";
import type { Key } from "./snapshot";
import { RUNTIME } from "./runtime";

const { IMAGE, SEGMENT } = RUNTIME;
const IMAGE_LIMIT = RUNTIME.CODE - IMAGE;
const IMMORTAL = 0x80000000;
export const STRING_TAG = 8;
const HOLE = Symbol("hole");
const SPECIALS: unknown[] = [undefined, null, false, true, HOLE, NaN, -0];
const special = (value: unknown) => SPECIALS.findIndex(s => Object.is(s, value));

/** As `str_rehash`. */
function hashOf(text: string) {
  let hash = 1;
  for (let n = 0; n < text.length; n++) hash = (Math.imul(hash, 257) + text.charCodeAt(n)) | 0;
  hash = Math.imul(hash ^ (hash >>> 15), 0x9e3779b1);
  return ((hash ^ (hash >>> 16)) << 3) >>> 3;
}
const maskFor = (count: number) => 2 ** Math.ceil(Math.log2(3 * count + 1)) - 1;

export class Image {
  #buffers = new Map<ArrayBufferLike, number>();
  #sets = new Map<string, number>();
  #view = new DataView(new ArrayBuffer(IMAGE_LIMIT));
  #size = 0;
  #addresses = new Map<unknown, number>();
  #pending: unknown[] = [];
  objects: [Class, number][] = [];

  constructor(public plan: Plan) {
    // runtime.h finds these by position.
    for (let code = 0; code < 256; code++) this.address(String.fromCharCode(code));
    this.address("");
  }

  reserve(bytes: number): number {
    const at = this.#size;
    this.#size += (bytes + 3) & ~3;
    return IMAGE + at;
  }
  #words(at: number, ...words: number[]) {
    words.forEach((word, n) => this.#view.setUint32(at - IMAGE + 4 * n, word, true));
  }

  array(words: ArrayLike<number>): number {
    const at = this.reserve(4 * words.length);
    new Uint32Array(this.#view.buffer, at - IMAGE).set(words);
    return at;
  }
  bytes(bytes: ArrayLike<number>): number {
    return this.#bytes(Uint8Array.from(bytes).buffer);
  }
  /** As `key_of`. */
  key(key: Key): number {
    return typeof key === "string" && String((+key << 1) >> 1) === key ? (2 * +key + 1) >>> 0 : this.address(key);
  }
  /** For `image_lookup`. */
  keySet(keys: Key[], valueAt = (_: number) => 1): number {
    const mask = maskFor(keys.length);
    const words = new Uint32Array(2 * mask + 3).fill(mask, 0, 1);
    keys.forEach((key, n) => {
      let at = Math.imul(this.key(key), 0x9e3779b1) >>> 7;
      while (words[1 + 2 * (at & mask)]) at++;
      words.set([this.key(key), valueAt(n)], 1 + 2 * (at & mask));
    });
    if (!this.#sets.has(`${words}`)) this.#sets.set(`${words}`, this.array(words));
    return this.#sets.get(`${words}`)!;
  }

  address(value: any): number {
    if (special(value) >= 0) return special(value);
    let at = this.#addresses.get(value);
    if (at) return at;
    if (typeof value === "string") {
      const wide = +/[^\0-\xff]/.test(value);
      at = this.reserve(16 + (value.length << wide));
      this.#words(at, IMMORTAL | STRING_TAG, value.length, at + 16, wide | (hashOf(value) << 3));
      Buffer.from(this.#view.buffer).write(value, at + 16 - IMAGE, wide ? "utf16le" : "latin1");
    } else {
      const c = this.plan.inference.objects.get(value);
      at = this.reserve(c ? this.plan.layout(c).size : 4);
      // Without a class, it is a symbol that only ever appears as a key.
      c ? this.#pending.push(value) : this.#words(at, IMMORTAL);
    }
    this.#addresses.set(value, at);
    return at;
  }

  write(at: number, rep: Rep, value: any): void {
    const view = this.#view;
    const offset = at - IMAGE;
    const code = special(value);
    const c = this.plan.classOfRep(rep);
    if (c) {
      if (rep[0] === "O") this.#words(at + this.plan.layout(c).size, code < 0 ? 8 : code);
      return code < 0 ? this.#fields(at, c, value) : undefined;
    }
    switch (rep) {
      case "R":
      case "P":
        return this.#words(at, this.address(value));
      case "V":
        if (typeof value !== "number") return this.#words(at, this.address(value));
        view.setFloat64(offset, value, true);
        return this.#words(at + 4, view.getUint32(offset + 4, true) + 1);
      case "N":
      case "i64":
        return view.setBigInt64(offset, code < 0 ? BigInt(value) : -(2n ** 63n) + BigInt(code), true);
      case "N32":
        return this.#words(at, code < 0 ? value : 2 ** 31 + code);
      case "f64":
        return view.setFloat64(offset, value, true);
      case "f32":
        return view.setFloat32(offset, value, true);
    }
    const size = this.plan.sizeOf(rep);
    size === 4
      ? this.#words(at, value)
      : size === 2
        ? view.setUint16(offset, value, true)
        : view.setUint8(offset, +value);
  }

  #fields(at: number, c: Class, object: any) {
    const { plan } = this;
    const { table, attributes } = plan.layout(c);
    const properties = plan.inference.snapshot.properties(object);
    for (const f of plan.inlineFields(c)) {
      const d = properties.get(f.key);
      if (!d || (f.read && "value" in d)) this.write(at + f.offset, plan.fieldRep(f), d ? d.value : HOLE);
    }
    const entries = [...properties].filter(([key]) => c.fields.get(key)!.external);
    const flags = (c.singleton ? entries : [...properties]).flatMap(([key, d]) =>
      flagsOf(d) ? [this.key(key), flagsOf(d), 0] : [],
    );
    if (Object(object) === object && !Object.isExtensible(object))
      flags.push(2, Object.isFrozen(object) ? 6 : Object.isSealed(object) ? 4 : 0, 0);
    if (attributes && flags.length)
      this.#words(at + attributes, this.array([flags.length / 3, flags.length / 3, 0, ...flags]));
    if (!entries.length) return;
    const side = this.reserve(12 + 12 * entries.length);
    this.#words(at + table, side);
    this.#words(side, entries.length, entries.length);
    entries.forEach(([key, d], n) => {
      this.#words(side + 12 + 12 * n, this.key(key));
      if (c.fields.get(key)!.read) this.write(side + 16 + 12 * n, "V", d.value);
    });
  }
  #bytes(buffer: ArrayBufferLike): number {
    if (!this.#buffers.has(buffer)) {
      this.#buffers.set(buffer, this.reserve(buffer.byteLength));
      new Uint8Array(this.#view.buffer).set(new Uint8Array(buffer), this.#buffers.get(buffer)! - IMAGE);
    }
    return this.#buffers.get(buffer)!;
  }

  /** `atoms` is the table that `interned` searches. */
  finish() {
    const { plan } = this;
    for (const object of this.#pending as any[]) {
      const at = this.address(object);
      const c = plan.inference.objects.get(object)!;
      this.#fields(at, c, object);
      if (plan.values.has(c)) continue;
      this.objects.push([c, at]);
      this.#words(at, IMMORTAL | plan.tags.get(c)!);
      if (c.kind === "typed") this.#words(at + 4, object.length, this.#bytes(object.buffer) + object.byteOffset);
      if (c.kind !== "array") continue;
      const rep = plan.elementRep(c);
      const size = plan.sizeOf(rep);
      const data = this.reserve(object.length * size);
      this.#words(at + 4, object.length, data, object.length * 4);
      for (let n = 0; n < object.length; n++) this.write(data + n * size, rep, n in object ? object[n] : HOLE);
    }
    const strings = [...this.#addresses.keys()].filter(value => typeof value === "string");
    const mask = maskFor(strings.length);
    const words = new Uint32Array(mask + 1);
    for (const text of strings) {
      let at = hashOf(text);
      while (words[at & mask]) at++;
      words[at & mask] = this.address(text);
    }
    const atoms = this.array(words);
    const objects = this.array([...this.objects.map(([, at]) => at), 0]);
    return {
      data: new Uint8Array(this.#view.buffer, 0, (this.#size + 16 + SEGMENT) & -SEGMENT),
      atoms,
      atom_mask: mask,
      objects,
    };
  }
}
