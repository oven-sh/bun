// The build-time heap as bytes. It is mapped at a fixed address, so its pointers are constants.

import { types } from "node:util";
import type { Class } from "./infer";
import { flagsOf, type Plan, type Rep } from "./plan";
import { SEES_DEATHS } from "./queues";
import { RUNTIME } from "./runtime";
import { NeedsRunTime, type Key } from "./snapshot";
import { BOX } from "./words";

const { IMAGE, SEGMENT, SHAPES, MAX_IMAGE_SHAPES, MAX_SYSTEM_PAGE } = RUNTIME;
const WORDS_OF_SHAPE = 9;
const IMAGE_LIMIT = RUNTIME.WIDE_UNITS - IMAGE;
const IMMORTAL = 0x80000000;
/** In hoisting.ts, one test of an address is good for loads at offsets up to this. */
export const REACH = 256;
export const STRING_TAG = 8;
export const HOLE = Symbol("hole");
const SPECIALS: unknown[] = [undefined, null, false, true, HOLE, NaN, -0];
const special = (value: unknown) => SPECIALS.findIndex(s => Object.is(s, value));

/** As `str_rehash`. */
export function hashOf(text: string, mayBeWide = true) {
  let hash = text.length;
  for (let at = 0; at < text.length; at += 8)
    for (let shift = mayBeWide ? 8 : 0; shift >= 0; shift -= 8) {
      let low = 0,
        high = 0;
      for (let n = Math.min(text.length - at, 8); n--;) {
        high = (high << 8) | (low >>> 24);
        low = (low << 8) | ((text.charCodeAt(at + n) >> shift) & 255);
      }
      if (shift && !low && !high) continue;
      high = Math.imul(high, 0xc2b2ae35);
      hash = Math.imul(
        (hash ^ (hash >>> 15)) + Math.imul(low, 0x85ebca6b) + ((high << 13) | (high >>> 19)),
        0x9e3779b1,
      );
    }
  hash = Math.imul(hash ^ (hash >>> 15), 0x9e3779b1);
  return ((hash ^ (hash >>> 16)) << 3) >>> 3;
}
const maskFor = (count: number) => 2 ** Math.ceil(Math.log2(3 * count + 1)) - 1;

/** What a word of the image may ever hold. As in tracing.h. */
const [NO_REFERENCE, LOW_HALF, UNINSPECTED] = [1, 2, 3];
/** As in mortal.h. */
const [OBJECT, STORAGE, BYTES] = [0, 1, 2];

/** Stands for an object that is in the image already. */
export class Address {
  constructor(public at: number) {}
}
export interface SavedImage {
  bytes: Uint8Array;
  kinds: Uint8Array;
  sharedShapes: Uint32Array;
  strings: Map<string, number>;
  objects: Image["objects"];
}

export class Image {
  #buffers = new Map<ArrayBufferLike, number>();
  #sets = new Map<string, number>();
  #view = new DataView(new ArrayBuffer(IMAGE_LIMIT));
  #words = new Uint32Array(this.#view.buffer);
  #buffer = Buffer.from(this.#view.buffer);
  /** Two bits for each word. */
  #kinds = new Uint8Array(IMAGE_LIMIT / 16);
  #size = 0;
  /** They end the data, but are mapped at SHAPES. */
  #shapes = new Uint32Array(MAX_IMAGE_SHAPES / 4);
  #shapeWords = 0;
  #addresses = new Map<unknown, number>();
  #pending: unknown[] = [];
  #last: [at: number, value: string][] = [];
  /** By address, the second word of each `ImagePiece`. */
  #pieces = new Map<number, number>();
  #hasPieces = false;
  /** In a program that sees deaths, the values of the fields that the image lacks. */
  #unread?: Set<any>;
  #lastBytes = 0;
  #endsWithObject = false;
  #isFinished = false;
  objects: [{ kind: string }, number][] = [];
  plan!: Plan;

  /** One that goes on from a saved one takes no objects. */
  constructor(from: Plan | SavedImage) {
    if ("bytes" in from) {
      this.#buffer.set(from.bytes, this.reserve(from.bytes.length) - IMAGE);
      this.#kinds.set(from.kinds);
      this.#shapes.set(from.sharedShapes);
      this.#shapeWords = from.sharedShapes.length;
      [this.#addresses, this.objects] = [from.strings, from.objects];
    } else {
      const { snapshot } = (this.plan = from).inference;
      this.#hasPieces = !snapshot.parts;
      if (this.#hasPieces && snapshot.text.has(SEES_DEATHS)) this.#unread = new Set();
    }
    // runtime.h finds these by position.
    for (let code = 0; code < 256; code++) this.address(String.fromCharCode(code));
    for (const text of ["", "undefined", "null", "false", "true"]) this.address(text);
  }

  save(): SavedImage {
    return {
      bytes: this.slice(IMAGE),
      kinds: this.kinds(this.#size),
      sharedShapes: this.#shapes.slice(0, this.#shapeWords),
      strings: new Map(this.#addresses.entries().filter(([value]) => typeof value === "string") as Iterable<any>),
      objects: this.objects.map(([{ kind }, at]) => [{ kind }, at]),
    };
  }
  slice(from: number, to = IMAGE + this.#size) {
    return new Uint8Array(this.#view.buffer.slice(from - IMAGE, to - IMAGE));
  }

  /** What has been reserved so far is mapped up to here, with room for reads that pass its end. */
  get mappedEnd() {
    return IMAGE + ((this.#size + REACH + 64 + SEGMENT) & -SEGMENT);
  }
  reserve(bytes: number): number {
    const at = this.#size;
    this.#size += 4 * Math.ceil(bytes / 4);
    if (this.#size > IMAGE_LIMIT - 2 * SEGMENT) throw new NeedsRunTime("this much data");
    this.#endsWithObject = false;
    return IMAGE + at;
  }
  addShape(words: ArrayLike<number>): number {
    // ARM64 has other instructions for an address as round as the first, and parts/relocations.ts could not change those.
    const at = (this.#shapeWords ||= WORDS_OF_SHAPE);
    if ((this.#shapeWords += words.length) > this.#shapes.length) throw new NeedsRunTime("this much data");
    return (this.#shapes.set(words, at), SHAPES + 4 * at);
  }
  /** The words of the shared shape that has this address in it. */
  shapeAt(address: number) {
    const at = WORDS_OF_SHAPE * Math.floor((address - SHAPES) / 4 / WORDS_OF_SHAPE);
    return this.#shapes.subarray(at, at + WORDS_OF_SHAPE);
  }
  #placeShapes(): Record<string, number> {
    // The linker goes on with the image of the prelude.
    if (!this.#shapeWords || this.plan?.inference.snapshot.parts) return {};
    this.reserve(-this.#size & (MAX_SYSTEM_PAGE - 1));
    const at = this.numbers(this.#shapes.subarray(0, this.#shapeWords));
    return { shapes: at - IMAGE, shapes_size: (4 * this.#shapeWords + MAX_SYSTEM_PAGE - 1) & -MAX_SYSTEM_PAGE };
  }
  /** Reserves what mortal.h may clear once no word in use points into it. */
  protected piece(bytes: number, kind = STORAGE): number {
    if (!bytes || !this.#hasPieces) return this.reserve(bytes);
    // A pointer to the end of a list, as that of an empty one, would keep this.
    if (!this.#endsWithObject) this.reserve(4);
    const at = this.reserve(bytes);
    this.#pieces.set(at, ((IMAGE + this.#size - at) << 2) | kind);
    this.#endsWithObject = kind === OBJECT;
    return at;
  }
  /** For an object that has a place of its own. */
  protected reserveApart?(object: object, c: Class, size: number): number | undefined;
  /** Reserves what has no references. Among many strings, some hash would pass for one. */
  #reserveBytes(bytes: number): number {
    const at = this.reserve(bytes);
    if (!bytes || !this.#hasPieces) return at;
    if (this.#lastBytes + ((this.#pieces.get(this.#lastBytes) ?? 0) >> 2) !== at) this.#lastBytes = at;
    this.#pieces.set(this.#lastBytes, ((IMAGE + this.#size - this.#lastBytes) << 2) | BYTES);
    return at;
  }
  words(at: number, ...words: number[]) {
    words.forEach((word, n) => this.#view.setUint32(at - IMAGE + 4 * n, word, true));
  }
  setByte(at: number, byte: number) {
    this.#buffer[at - IMAGE] = byte;
  }

  /** For `is_number` of tracing.h, of so many bytes. */
  kinds(size: number) {
    return this.#kinds.slice(0, Math.ceil(size / 16));
  }
  #setKind(at: number, bytes: number, kind: number) {
    for (let word = (at - IMAGE + 3) >> 2; word < (at - IMAGE + bytes) >> 2; word++)
      this.#kinds[word >> 2] |= kind << (2 * (word & 3));
  }
  /** Makes so many elements like the first, which has whole words. */
  #repeat(at: number, size: number, count: number) {
    const [words, kinds] = [this.#words, this.#kinds];
    const end = (at - IMAGE + size * count) >> 2;
    for (let from = (at - IMAGE) >> 2, to = from + (size >> 2); to < end; from++, to++) {
      words[to] = words[from];
      kinds[to >> 2] |= ((kinds[from >> 2] >> (2 * (from & 3))) & 3) << (2 * (to & 3));
    }
  }
  /** The collector skips these bytes, so nothing may ever store a reference there. */
  holdsNumbers(at: number, bytes: number): number {
    return (this.#setKind(at, bytes, NO_REFERENCE), at);
  }
  /** For an integer variable, which may equal an address. The inspector does not believe the other kinds, since it tests them. */
  hideFromInspector(at: number, bytes: number) {
    this.#setKind(at, bytes, UNINSPECTED);
  }
  /** Nothing may ever store anything else there. */
  holds(at: number, rep: Rep): number {
    if (rep === "V") (this.#setKind(at, 4, LOW_HALF), this.holdsNumbers(at + 4, 4));
    else if (/^(N|[Niuf]\d+)$/.test(rep)) this.holdsNumbers(at, this.plan.sizeOf(rep));
    return at;
  }

  /** As `array`, for what never has an address of the heap or of a `piece`. */
  numbers(words: ArrayLike<number>): number {
    return this.holdsNumbers(this.array(words), 4 * words.length);
  }
  array(words: ArrayLike<number>): number {
    const at = this.reserve(4 * words.length);
    if (words.length > 16) this.#words.set(words, (at - IMAGE) >> 2);
    else for (let n = 0; n < words.length; n++) this.#words[((at - IMAGE) >> 2) + n] = words[n];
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

  /** For any use, such as a constant in code. The object then never dies. */
  address(value: any): number {
    const at = this.storedAddress(value);
    if (typeof value === "object" && this.#pieces.delete(at) && this.#isFinished)
      throw new Error("internal error: an object has become a constant too late");
    return at;
  }
  /** Only for a word of the image, or for the first value of a variable. */
  storedAddress(value: any): number {
    if (value instanceof Address) return value.at;
    if (typeof value !== "string" && special(value) >= 0) return special(value);
    let at = this.#addresses.get(value);
    if (at) return at;
    if (typeof value === "string") {
      const wide = +/[^\0-\xff]/.test(value);
      const size = 16 + 4 * Math.ceil(value.length / (wide ? 2 : 4));
      at = this.holdsNumbers(this.#reserveBytes(size), size);
      this.words(at, IMMORTAL | STRING_TAG, value.length, at + 16, wide);
    } else {
      const c = this.plan.inference.objects.get(value);
      const size = c ? this.plan.layout(c).size : 4;
      const mayDie = (c?.kind === "object" || c?.kind === "array") && !this.plan.inference.snapshot.paths.has(value);
      at = c && this.reserveApart?.(value, c, size);
      at ??= mayDie ? this.piece(size, this.plan.values.has(c) ? STORAGE : OBJECT) : this.reserve(size);
      if (!c || !this.plan.values.has(c)) this.holdsNumbers(at, 4);
      // Without a class, it is a symbol that only ever appears as a key.
      c ? this.#pending.push(value) : this.words(at, IMMORTAL);
    }
    this.#addresses.set(value, at);
    return at;
  }

  write(at: number, rep: Rep, value: any): void {
    const view = this.#view;
    const offset = at - IMAGE;
    const code = special(value);
    const c = this.plan?.classOfRep(rep);
    if (c) {
      if (rep[0] === "O") this.words(at + this.plan.layout(c).size, code < 0 ? 8 : code);
      return code < 0 ? this.writeProperties(at, c, value) : undefined;
    }
    this.holds(at, rep);
    switch (rep) {
      case "R":
      case "P":
        return this.words(at, this.storedAddress(value));
      case "V":
        if (typeof value !== "number") return this.words(at, this.storedAddress(value));
        view.setFloat64(offset, value, true);
        return this.words(at + 4, view.getUint32(offset + 4, true) + BOX / 2 ** 32);
      case "N":
      case "i64":
        return view.setBigInt64(offset, code < 0 ? BigInt(value) : -(2n ** 63n) + BigInt(code), true);
      case "N32":
        return this.words(at, code < 0 ? value : 2 ** 31 + code);
      case "f64":
        return view.setFloat64(offset, value, true);
      case "f32":
        return view.setFloat32(offset, value, true);
    }
    const size = this.plan.sizeOf(rep);
    size === 4
      ? this.words(at, value)
      : size === 2
        ? view.setUint16(offset, value, true)
        : view.setUint8(offset, +value);
  }

  protected writeProperties(at: number, c: Class, object: any) {
    const { plan } = this;
    const { table, attributes } = plan.layout(c);
    const properties = plan.inference.snapshot.properties(object);
    for (const f of plan.inlineFields(c)) {
      const d = properties.get(f.key);
      if (!d || (f.read && "value" in d)) this.write(at + f.offset, plan.fieldRep(f), d ? d.value : HOLE);
    }
    if (this.#unread) for (const [key, d] of properties) if (!c.fields.get(key)!.read) this.#unread.add(d.value);
    const entries = [...properties].filter(([key]) => c.fields.get(key)!.external);
    const flags = (c.singleton ? entries : [...properties]).flatMap(([key, d]) =>
      flagsOf(d) ? [this.key(key), flagsOf(d), 0] : [],
    );
    if (Object(object) === object && !Object.isExtensible(object))
      flags.push(2, Object.isFrozen(object) ? 6 : Object.isSealed(object) ? 4 : 0, 0);
    if (attributes && flags.length)
      this.words(at + attributes, this.array([flags.length / 3, flags.length / 3, 0, -1, -1, ...flags]));
    if (!entries.length) return;
    const side = this.piece(20 + 12 * entries.length);
    this.words(at + table, side);
    this.words(side, entries.length, entries.length, 0, -1, -1);
    entries.forEach(([key, d], n) => {
      this.words(side + 20 + 12 * n, this.key(key));
      if (c.fields.get(key)!.read) this.write(side + 24 + 12 * n, "V", d.value);
    });
  }
  dataOf(view: ArrayBufferView) {
    return this.#bytes(view.buffer) + view.byteOffset;
  }

  #bytes(buffer: ArrayBufferLike): number {
    if (!this.#buffers.has(buffer)) {
      this.#buffers.set(buffer, this.holdsNumbers(this.#reserveBytes(buffer.byteLength), buffer.byteLength));
      new Uint8Array(this.#view.buffer).set(new Uint8Array(buffer), this.#buffers.get(buffer)! - IMAGE);
    }
    return this.#buffers.get(buffer)!;
  }

  /** What such an object holds comes behind everything else, since pages become resident with their neighbors. */
  protected isSeldomRead(_object: unknown) {
    return false;
  }
  /** The same for the value that is to be at this address. */
  protected writeLast(at: number, value: string) {
    this.#last.push([at, value]);
  }
  writeLastValues() {
    for (const [at, value] of this.#last) this.write(at, "V", value);
  }
  /** That includes those that are found meanwhile. */
  *#unwritten(): Generator<any> {
    const seldomRead: unknown[] = [];
    for (const object of this.#pending) this.isSeldomRead(object) ? seldomRead.push(object) : yield object;
    yield* (this.#pending = seldomRead);
  }
  /**
   * The image lacks the fields and variables that only the build uses. Such a one may be all that leads to a weak target,
   * or to what native code has the address of. So the objects that they lead to never die.
   */
  #keepUnread(values: Set<any>) {
    const { snapshot, globals } = this.plan.inference;
    // A bound function is a closure of the prelude.
    for (const [f, { fn, env }] of snapshot.closures)
      for (const v of fn.prelude && snapshot.paths.has(f) ? [] : fn.free)
        if ((!v.fn.prelude || v.fn.parent) && !globals.has(snapshot.global(v, env)))
          values.add(snapshot.global(v, env).value);
    for (const o of values) {
      if (Object(o) !== o || snapshot.paths.has(o)) continue;
      if (this.#addresses.has(o)) this.address(o);
      else if (snapshot.isOfHost(o) || types.isProxy(o)) continue;
      else if (snapshot.hidesValues(o)) return this.#addresses.forEach((_, other) => this.address(other));
      else for (const [, value] of [[, Object.getPrototypeOf(o)], ...snapshot.entriesIn(o)]) values.add(value);
    }
  }

  /** `atoms` is the table that `interned` searches. */
  /** "isRare" takes the hash and the address of a string. */
  finish(isRare?: (hash: number, at: number) => boolean) {
    const { plan } = this;
    const views: Uint8Array[] = [];
    for (const object of this.#unwritten()) {
      const at = this.storedAddress(object);
      const c = plan.inference.objects.get(object)!;
      this.writeProperties(at, c, object);
      if (plan.values.has(c)) continue;
      this.objects.push([c, at]);
      this.words(at, IMMORTAL | plan.tags.get(c)!);
      if (c.kind === "typed") views.push(object);
      if (c.kind !== "array") continue;
      const rep = plan.elementRep(c);
      const size = plan.sizeOf(rep);
      const isNumeric = /^(B|N|N32|i32|i64|f64)$/.test(rep);
      const data = isNumeric ? this.#reserveBytes(object.length * size) : this.piece(object.length * size);
      this.words(at + 4, object.length, data, object.length * 4);
      const indices = size && size % 4 === 0 && plan.inference.snapshot.fewIndices(object);
      if (indices) {
        (this.write(data, rep, HOLE), this.#repeat(data, size, object.length));
        for (const n of indices) this.write(data + n * size, rep, object[n]);
      } else
        for (let n = 0; n < object.length; n++)
          this.write(data + n * size, rep, Object.hasOwn(object, n) ? object[n] : HOLE);
    }
    this.writeLastValues();
    // Apart from the objects, so that large tables do not spread those over more pages.
    for (const view of views.sort((a, b) => +(a.byteLength > 1024) - +(b.byteLength > 1024)))
      this.words(this.address(view) + 4, view.length, this.dataOf(view));
    const strings: number[] = [];
    // Only now, since others wait for their addresses.
    this.#addresses.forEach((at, value) => {
      if (typeof value !== "string") return;
      const word = strings[strings.push((at - IMAGE) >> 2) - 1];
      const isWide = !!(this.#words[word + 3] & 1);
      this.#words[word + 3] |= hashOf(value, isWide) << 3;
      this.#buffer.write(value, at + 16 - IMAGE, isWide ? "utf16le" : "latin1");
    });
    // See `find_atom`.
    const hashAt = (word: number) => this.#words[word + 3] >>> 3;
    const tableOf = (strings: number[]) => {
      const mask = maskFor(strings.length / 2);
      const words = new Uint32Array(mask + 1);
      for (const word of strings) {
        let at = hashAt(word);
        while (words[at & mask]) at++;
        words[at & mask] = ((word + 1) << 7) | (hashAt(word) >> 22);
      }
      return [this.numbers(words), mask];
    };
    const { usual = [], rare = [] } = Object.groupBy(strings, word =>
      isRare?.(hashAt(word), IMAGE + 4 * word) ? "rare" : "usual",
    );
    const filter = new Uint32Array(Math.ceil(rare.length / 3));
    for (const hash of rare.map(hashAt))
      for (let shift = 12; shift < 32; shift += 5)
        filter[Math.floor((hash * filter.length) / 2 ** 29)] |= 1 << (Math.imul(hash, 0x9e3779b1) >>> shift);
    const [[atoms, atom_mask], atom_filter] = [tableOf(usual), this.numbers(filter)];
    const [rare_atoms, rare_atom_mask] = rare.length ? tableOf(rare) : [0, 0];
    // The symbols come first, and the others by address.
    const rank = ([{ kind }, at]: Image["objects"][number]) => (kind === "symbol" ? 0 : at);
    this.objects.sort((a, b) => rank(a) - rank(b));
    const objects = this.array([...this.objects.map(([, at]) => at), 0]);
    if (this.#unread) this.#keepUnread(this.#unread);
    const pieces = this.array([...this.#pieces].flat());
    this.#isFinished = true;
    return {
      ...this.#placeShapes(),
      data: new Uint8Array(this.#view.buffer, 0, this.mappedEnd - IMAGE),
      atoms,
      atom_mask,
      atom_filter,
      atom_filter_size: filter.length,
      rare_atoms,
      rare_atom_mask,
      objects,
      pieces,
      piece_count: this.#pieces.size,
      sees_deaths: +!!this.#unread,
    };
  }
}
