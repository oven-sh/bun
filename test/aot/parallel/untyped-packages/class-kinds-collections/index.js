// hierarchies over built-ins: arrays that know their kind, maps with defaults, errors with causes, promises, typed arrays, functions that are classes
"use strict";
class Stack extends Array {
  static get [Symbol.species]() {
    return Array;
  }
  push(...a) {
    Stack.pushed = (Stack.pushed || 0) + a.length;
    return super.push(...a);
  }
  get top() {
    return this[this.length - 1];
  }
  peek(n = 1) {
    return this.at(-n);
  }
}
class Vector extends Array {
  static of(...a) {
    const v = new Vector(a.length);
    a.forEach((x, i) => {
      v[i] = +x;
    });
    return v;
  }
  plus(o) {
    return this.map((x, i) => x + (typeof o === "number" ? o : (o[i] ?? 0)));
  }
  dot(o) {
    return this.reduce((s, x, i) => s + x * o[i], 0);
  }
  get norm() {
    return Math.sqrt(this.dot(this));
  }
  toString() {
    return "<" + this.join(" ") + ">";
  }
}
class DefaultMap extends Map {
  constructor(make, it) {
    super(it);
    this.make = make;
    this.made = 0;
  }
  get(k) {
    if (!super.has(k)) {
      this.made++;
      super.set(k, this.make(k));
    }
    return super.get(k);
  }
  update(k, f) {
    return this.set(k, f(this.get(k)));
  }
  sorted(by = ([a], [b]) => (a < b ? -1 : 1)) {
    return new Map([...this].sort(by));
  }
  toJSON() {
    return Object.fromEntries(this);
  }
}
class MultiSet extends Set {
  #counts = new Map();
  add(x) {
    this.#counts?.set(x, (this.#counts.get(x) ?? 0) + 1);
    return super.add(x);
  }
  delete(x) {
    const n = this.#counts.get(x) ?? 0;
    if (n > 1) {
      this.#counts.set(x, n - 1);
      return true;
    }
    this.#counts.delete(x);
    return super.delete(x);
  }
  count(x) {
    return this.#counts.get(x) ?? 0;
  }
  get total() {
    let t = 0;
    for (const n of this.#counts.values()) t += n;
    return t;
  }
  static of(it) {
    const s = new MultiSet();
    for (const x of it) s.add(x);
    return s;
  }
}
class AppError extends Error {
  constructor(message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code ?? this.constructor.code;
  }
  static wrap(e, message) {
    return e instanceof this ? e : new this(message + ": " + e.message, { cause: e });
  }
  get chain() {
    const out = [];
    for (let e = this; e; e = e.cause) out.push(e.name + (e.code ? "[" + e.code + "]" : ""));
    return out.join(" < ");
  }
  toJSON() {
    return { name: this.name, message: this.message, code: this.code, cause: this.cause?.message };
  }
}
class NotFound extends AppError {
  static code = "E_NONE";
  constructor(what, o) {
    super(what + " not found", o);
    this.what = what;
  }
}
class Timeout extends NotFound {
  static code = "E_TIME";
  get message() {
    return "timeout of " + this.what;
  }
}
class Chain extends Promise {
  static made = 0;
  constructor(f) {
    super(f);
    this.constructor.made++;
  }
  tap(f) {
    return this.then(v => {
      f(v);
      return v;
    });
  }
  static get [Symbol.species]() {
    return this;
  }
}
class Ring extends Float64Array {
  constructor(n) {
    super(n);
    this.at_ = 0;
    this.filled = 0;
  }
  add(x) {
    this[this.at_] = x;
    this.at_ = (this.at_ + 1) % this.length;
    if (this.filled < this.length) this.filled++;
    return this;
  }
  get mean() {
    let s = 0;
    for (let i = 0; i < this.filled; i++) s += this[i];
    return this.filled ? s / this.filled : 0;
  }
  static get [Symbol.species]() {
    return Float64Array;
  }
}
function Callable(fn) {
  const self = function (...a) {
    return fn.apply(self, a);
  };
  Object.setPrototypeOf(self, new.target ? new.target.prototype : Callable.prototype);
  self.calls = 0;
  return self;
}
Callable.prototype = Object.create(Function.prototype, {
  constructor: { value: Callable, writable: true, configurable: true },
});
Callable.prototype.twice = function (x) {
  this.calls += 2;
  return this(this(x));
};
class Counter extends Callable {
  constructor(step) {
    super(function (x) {
      this.calls++;
      return (x || 0) + step;
    });
    this.step = step;
  }
  get info() {
    return "step " + this.step + " calls " + this.calls;
  }
}
const Serial = Base =>
    class extends Base {
      static from(o) {
        return Object.assign(new this(), o);
      }
      save() {
        return JSON.stringify(this);
      }
    },
  Timed = Base =>
    class extends Base {
      #t = 0;
      tick() {
        return ++this.#t;
      }
      get time() {
        return this.#t;
      }
      static isTimed(x) {
        return #t in x;
      }
    };
class Plain {
  constructor(a = 1) {
    this.a = a;
  }
  who() {
    return "plain " + this.a;
  }
}
class Mixed extends Serial(Timed(Plain)) {
  who() {
    return "mixed " + super.who() + " t" + this.tick();
  }
}
module.exports = {
  Stack,
  Vector,
  DefaultMap,
  MultiSet,
  AppError,
  NotFound,
  Timeout,
  Chain,
  Ring,
  Callable,
  Counter,
  Plain,
  Mixed,
  Timed,
};
