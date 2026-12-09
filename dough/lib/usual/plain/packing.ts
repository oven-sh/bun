"use dough";
// Values as bytes, in the format of engine/web/wire.ts. What is written has been through `structuredClone`.
const VERSION = 14, END = 0xffffffff, KNOWN_TEXT = 0xfffffffe, NAMES_FOLLOW = 0xfffffffd, NARROW = 0x80000000;
const VIEWS = [DataView, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array];
const ERRORS = [Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError], SIMPLE = new Map([[undefined, 3], [null, 4], [0, 6], [1, 7], [false, 8], [true, 9], ["", 17]]);
const widthFor = count => (count <= 0xff ? 1 : count <= 0xffff ? 2 : 4);

export function packed(value) {
  const objects = new Map(), texts = new Map();
  let out = Buffer.alloc(256), end = 0;
  const room = count => {
    if (end + count > out.length) out = Buffer.concat([out], Math.max(out.length * 2, end + count));
    return (end += count) - count;
  };
  const put = (n, width) => {
    const at = room(width);
    out.writeUIntLE(n, at, width);
  };
  const size = n => (put(n % 2 ** 32, 4), put(Math.floor(n / 2 ** 32), 4));
  const bytes = all => {
    const at = room(all.length);
    out.set(all, at);
  };
  const number = (tag, n) => {
    put(tag, 1);
    const at = room(8);
    out.writeDoubleLE(n, at);
  };
  const text = s => {
    if (texts.has(s)) return put(KNOWN_TEXT, 4), put(texts.get(s), widthFor(texts.size));
    const isNarrow = !/[^\0-\xff]/.test(s);
    texts.set(s, texts.size);
    put(s.length + (isNarrow ? NARROW : 0), 4);
    bytes(Buffer.from(s, isNarrow ? "latin1" : "utf16le"));
  };
  const textOrNull = s => (put(+(s === undefined), 4), s === undefined || text(s));
  const properties = (x, keys) => {
    for (const key of keys) text(key), add(x[key]);
    put(END, 4);
  };
  const list = x => {
    const keys = Object.keys(x), names = keys.filter(key => `${key >>> 0}` !== key);
    put(1, 1), put(x.length, 4);
    for (const key of keys.slice(0, keys.length - names.length)) put(+key, 4), add(x[key]);
    if (names.length > 0) put(NAMES_FOLLOW, 4);
    properties(x, names);
  };
  const object = x => {
    if (objects.has(x)) return put(19, 1), put(objects.get(x), widthFor(objects.size));
    const tag = Object.prototype.toString.call(x).slice(8, -1), isView = ArrayBuffer.isView(x);
    if (isView) put(22, 1), put(VIEWS.findIndex(it => it.name === tag), 1), size(x.byteOffset), size(x.byteLength), object(x.buffer);
    objects.set(x, objects.size);
    if (isView) return;
    if (tag === "Object") return put(2, 1), properties(x, Object.keys(x));
    if (tag === "Array") return list(x);
    if (tag === "Date") return number(11, x.getTime());
    if (tag === "RegExp") return put(18, 1), text(x.source), text(x.flags);
    if (tag === "DOMException") return put(51, 1), text(x.message), text(x.name);
    if (tag === "ArrayBuffer") return put(21, 1), size(x.byteLength), bytes(new Uint8Array(x));
    if (tag === "Error") return put(55, 1), put(ERRORS.findIndex(it => it.name === x.name), 1), textOrNull(Object.hasOwn(x, "message") ? x.message : undefined), size(0), textOrNull(), textOrNull(x.stack);
    $$check(tag === "Map" || tag === "Set");
    put(tag === "Map" ? 30 : 29, 1);
    for (const it of [...x].flat(+(tag === "Map"))) add(it);
    put(tag === "Map" ? 31 : 32, 1);
    properties(x, Object.keys(x));
  };
  const add = x => {
    if (typeof x === "object" && x !== null) return object(x);
    if (SIMPLE.has(x) && !Object.is(x, -0)) return put(SIMPLE.get(x), 1);
    if (typeof x === "string") return put(16, 1), text(x);
    if (typeof x === "number") return Object.is(x, x | 0) ? (put(5, 1), put(x >>> 0, 4)) : number(10, x);
    const digits = [];
    for (let left = x < 0n ? -x : x; left > 0n; left >>= 64n) digits.push(BigInt.asUintN(64, left));
    put(47, 1), put(+(x < 0n), 1), put(digits.length, 4), bytes(new Uint8Array(new BigUint64Array(digits).buffer));
  };
  put(VERSION, 4);
  add(value);
  return out.subarray(0, end);
}

/** It traps on what makes no sense. */
export function unpacked(from) {
  const objects = [], texts = [], simple = new Map([...SIMPLE].map(([value, tag]) => [tag, value]));
  let at = 0;
  const bytes = count => ($$check(at + count <= from.length), from.subarray(at, (at += count))), take = width => bytes(width).readUIntLE(0, width), size = () => take(4) + take(4) * 2 ** 32;
  const noted = x => (objects.push(x), x), text = (head = take(4)) => {
    if (head === KNOWN_TEXT) return texts[take(widthFor(texts.length))];
    texts.push(head >= NARROW ? bytes(head - NARROW).toString("latin1") : bytes(head * 2).toString("utf16le"));
    return texts.at(-1);
  };
  const textOrNull = () => (take(4) === 1 ? undefined : text()), define = (x, key, value, enumerable) => Object.defineProperty(x, key, { value, writable: true, configurable: true, enumerable });
  const properties = x => {
    for (let head; (head = take(4)) !== END; ) define(x, text(head), next(), true);
    return x;
  };
  const list = () => {
    const made = noted([]), length = take(4);
    for (let i; (i = take(4)) !== END; made[i] = next()) if (i === NAMES_FOLLOW) return (made.length = length), properties(made);
    made.length = length;
    return made;
  };
  const error = () => {
    const made = noted(new ERRORS[take(1)]()), message = textOrNull(), [, , stack] = [size(), textOrNull(), textOrNull()];
    if (message !== undefined) define(made, "message", message, false);
    return define(made, "stack", stack, false);
  };
  const next = (tag = take(1)) => {
    if (simple.has(tag)) return simple.get(tag);
    if (tag === 1) return list();
    if (tag === 2) return properties(noted({}));
    if (tag === 5) return take(4) | 0;
    if (tag === 10) return bytes(8).readDoubleLE(0);
    if (tag === 11) return noted(new Date(bytes(8).readDoubleLE(0)));
    if (tag === 16) return text();
    if (tag === 18) return noted(new RegExp(text(), text()));
    if (tag === 19) return objects[take(widthFor(objects.length))];
    if (tag === 21) return noted(new Uint8Array(bytes(size())).buffer);
    if (tag === 51) return noted(new DOMException(text(), text()));
    if (tag === 55) return error();
    if (tag === 22) {
      const kind = VIEWS[take(1)], offset = size(), length = size();
      return noted(new kind(next(), offset, length / (kind === DataView ? 1 : kind.BYTES_PER_ELEMENT)));
    }
    if (tag === 47) {
      const sign = take(1) === 1 ? -1n : 1n;
      return sign * [...new BigUint64Array(new Uint8Array(bytes(take(4) * 8)).buffer)].reduceRight((sum, digit) => (sum << 64n) | digit, 0n);
    }
    $$check(tag === 29 || tag === 30);
    const made = noted(tag === 30 ? new Map() : new Set());
    for (let head; (head = take(1)) !== (tag === 30 ? 31 : 32); ) tag === 30 ? made.set(next(head), next()) : made.add(next(head));
    return properties(made);
  };
  $$check(take(4) === VERSION);
  return next();
}
