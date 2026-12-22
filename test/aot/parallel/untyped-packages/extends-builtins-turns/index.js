// classes over Map, Array, Set and Error
class DefaultMap extends Map {
  constructor(make, entries) {
    super();
    this.make = make;
    this.misses = 0;
    if (entries) for (const [k, v] of entries) this.set(k, v);
  }
  get(k) {
    if (!this.has(k)) {
      this.misses++;
      this.set(k, this.make(k));
    }
    return super.get(k);
  }
  increment(k, by = 1) {
    const v = this.get(k) + by;
    this.set(k, v);
    return v;
  }
  toJSON() {
    return [...this];
  }
}
class Stack extends Array {
  get top() {
    return this[this.length - 1];
  }
  push(...x) {
    for (const v of x) if (v === undefined) throw new RangeError("nothing to push");
    return super.push(...x);
  }
  sum() {
    let s = 0;
    for (let i = 0; i < this.length; i++) s += this[i];
    return s;
  }
  static get [Symbol.species]() {
    return Array;
  }
}
class Matrix extends Array {
  static identity(n) {
    return Matrix.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => +(i === j)));
  }
  times(o) {
    return this.map(r => o[0].map((_, j) => r.reduce((s, v, k) => s + v * o[k][j], 0)));
  }
  get trace() {
    return this.reduce((s, r, i) => s + r[i], 0);
  }
}
class Lru extends Map {
  constructor(max) {
    super();
    this.max = max;
  }
  get(k) {
    if (!super.has(k)) return undefined;
    const v = super.get(k);
    super.delete(k);
    super.set(k, v);
    return v;
  }
  set(k, v) {
    super.delete(k);
    super.set(k, v);
    if (this.size > this.max) super.delete(this.keys().next().value);
    return this;
  }
}
class Bag extends Set {
  add(x) {
    this.adds = (this.adds || 0) + 1;
    return super.add(typeof x === "string" ? x.toLowerCase() : x);
  }
  union2(o) {
    const r = new this.constructor(this);
    for (const x of o) r.add(x);
    return r;
  }
}
class HttpError extends Error {
  constructor(status, message, props) {
    super(message || HttpError.texts[status]);
    this.status = status;
    Object.assign(this, props);
    this.name = this.constructor.name;
  }
  get expose() {
    return this.status < 500;
  }
  static from(e) {
    return e instanceof HttpError ? e : new ServerError(500, e.message, { cause2: e });
  }
}
HttpError.texts = { 400: "Bad Request", 404: "Not Found", 500: "Internal" };
class ServerError extends HttpError {
  constructor(...a) {
    super(...a);
    this.at = "server";
  }
  get expose() {
    return super.expose || false;
  }
}
module.exports = { DefaultMap, Stack, Matrix, Lru, Bag, HttpError, ServerError };
