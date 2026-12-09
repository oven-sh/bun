// The build-time heap as bytes. It is mapped at a fixed address, so its pointers are constants.

import type { Class } from "./infer";
import type { Plan, Rep } from "./plan";

const IMAGE = 0x10000000;
const IMAGE_LIMIT = 0x08000000;
const IMMORTAL = 0x80000000;
export const STRING_TAG = 8;
const HOLE = Symbol("hole");
const SPECIALS: unknown[] = [undefined, null, false, true, HOLE, NaN, -0];
const special = (value: unknown) => SPECIALS.findIndex(s => Object.is(s, value));

export class Image {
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

  address(value: any): number {
    if (special(value) >= 0) return special(value);
    let at = this.#addresses.get(value);
    if (at) return at;
    if (typeof value === "string") {
      const wide = +/[^\0-\xff]/.test(value);
      at = this.reserve(16 + (value.length << wide));
      this.#words(at, IMMORTAL | STRING_TAG, value.length, at + 16, wide);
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
    const { table } = plan.layout(c);
    const properties = plan.inference.snapshot.properties(object);
    for (const f of plan.inlineFields(c)) {
      const d = properties.get(f.key);
      if (!d || (f.read && "value" in d)) this.write(at + f.offset, plan.fieldRep(f), d ? d.value : HOLE);
    }
    const entries = [...properties].filter(([key]) => c.fields.get(key)!.external && c.fields.get(key)!.read);
    if (!entries.length) return;
    const side = this.reserve(12 + 12 * entries.length);
    this.#words(at + table, side);
    this.#words(side, entries.length, entries.length);
    entries.forEach(([key, d], n) => {
      if (!d.writable || !d.enumerable)
        throw new Error(`unsupported: deleting from ${c.name}, which has property attributes`);
      this.write(side + 12 + 12 * n, "R", key);
      this.write(side + 16 + 12 * n, "V", d.value);
    });
  }

  finish(): Uint8Array {
    const { plan } = this;
    for (const object of this.#pending as any[]) {
      const at = this.address(object);
      const c = plan.inference.objects.get(object)!;
      this.#fields(at, c, object);
      if (plan.values.has(c)) continue;
      this.objects.push([c, at]);
      this.#words(at, IMMORTAL | plan.tags.get(c)!);
      if (!c.indexed) continue;
      const rep = plan.elementRep(c);
      const size = plan.sizeOf(rep);
      const data = this.reserve(object.length * size);
      this.#words(at + 4, object.length, data, object.length * 4);
      for (let n = 0; n < object.length; n++) this.write(data + n * size, rep, n in object ? object[n] : HOLE);
    }
    return new Uint8Array(this.#view.buffer, 0, (this.#size + 4095) & ~4095);
  }
}
