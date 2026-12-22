// @ts-nocheck
const out = [];
const say = (n, f) => {
  let r;
  try {
    r = String(f());
  } catch (e) {
    r = "threw " + e.constructor.name;
  }
  out.push(n + ": " + r);
};
class P {
  #x = 1;
  open = 2;
  static get(o) {
    return o.#x;
  }
  static has(o) {
    return #x in o;
  }
  static set(o) {
    o.#x = 5;
    return o.#x;
  }
  #m() {
    return this.#x + 1;
  }
  static call(o) {
    return o.#m();
  }
  m() {
    return this.#m();
  }
  g() {
    return this.#x;
  }
  h() {
    return #x in this;
  }
}
globalThis.P0 = P;
globalThis.kept = new P();
class Q {
  open = 3;
}
class Q0 {}
function F() {
  this.open = 4;
}
class R {
  #y = 7;
  static y(o) {
    return o.#y;
  }
}
class Leak {
  static first;
  #a = ((Leak.first ??= this), 1);
  #b = Leak.look(this);
  #c = 3;
  static look(o) {
    let r = [];
    try {
      r.push(o.#a);
    } catch {
      r.push("no a");
    }
    try {
      r.push(o.#c);
    } catch {
      r.push("no c");
    }
    r.push(#c in o, #a in o);
    return r.join();
  }
  get b() {
    return this.#b;
  }
  static after(o) {
    return [o.#a, o.#b, o.#c, #c in o].join();
  }
}
class Throws {
  static last;
  #a = 1;
  #b =
    ((Throws.last = this),
    (() => {
      throw 1;
    })());
  #c = 2;
  static look(o) {
    return (
      [#a in o, #b in o, #c in o].join() +
      (() => {
        try {
          return o.#c;
        } catch (e) {
          return e.constructor.name;
        }
      })()
    );
  }
}
class Ctor {
  #a = 1;
  #late;
  constructor(leak) {
    leak?.(this);
    this.#late = 9;
  }
  static look(o) {
    return [#a in o, #late in o, o.#a, o.#late].join();
  }
}
class Getter {
  #a = 1;
  constructor() {
    this.pub = 1;
  }
  static look(o) {
    return [#a in o, o.#a].join();
  }
}
Object.defineProperty(Getter.prototype, "pub", {
  set(v) {
    out.push("setter " + Getter.look(this));
  },
  configurable: true,
});
class Empty {}
class HeirOfAnother extends P {}
Object.setPrototypeOf(HeirOfAnother, Empty);
class HeirOfAnotherWithFields extends P {
  z = 1;
}
Object.setPrototypeOf(HeirOfAnotherWithFields, Q);
class HeirLaidBelowP extends Empty {}
Object.setPrototypeOf(HeirLaidBelowP, P);
const mk = {
  heirOfAnother: () => new HeirOfAnother(),
  heirOfAnotherWithFields: () => new HeirOfAnotherWithFields(),
  heirLaidBelowP: () => new HeirLaidBelowP(),
  create: () => Object.create(P.prototype),
  setp: () => Object.setPrototypeOf({}, P.prototype),
  lit: () => ({ __proto__: P.prototype }),
  robj: () => Reflect.construct(Object, [], P),
  rq: () => Reflect.construct(Q, [], P),
  rf: () => Reflect.construct(F, [], P),
  rr: () => Reflect.construct(R, [], P),
  rarr: () => Reflect.construct(Array, [], P),
  rmap: () => Reflect.construct(Map, [], P),
  rp: () => Reflect.construct(P, [], Q),
  rpf: () => Reflect.construct(P, [], F),
  rp0: () => Reflect.construct(P, [], Q0),
  rpo: () => Reflect.construct(P, [], Object),
  rpa: () => Reflect.construct(globalThis.P0, [], class {}),
  n: () => new P(),
  ke: () => globalThis.kept,
  proto: () => P.prototype,
  lit2: () => Object.assign(Object.create(P.prototype), { open: 1 }),
  cr2: () => {
    const o = Object.create(P.prototype);
    o.open = 2;
    return o;
  },
  clone: () => Object.create(Object.getPrototypeOf(globalThis.kept), Object.getOwnPropertyDescriptors(globalThis.kept)),
  heir: () =>
    new (class extends P {
      z = 1;
    })(),
  heirRet: () =>
    new (class extends P {
      constructor() {
        super();
        return Object.create(P.prototype);
      }
    })(),
  heirProto: () => {
    class H extends P {}
    Object.setPrototypeOf(H, Q);
    return new H();
  },
  derivedFn: () => {
    const H = new Function("P", "return class extends P { constructor() { super(); this.k = 1; } }")(globalThis.P0);
    return new H();
  },
};
for (let round = 0; round < 4; round++)
  for (const [n, f] of Object.entries(mk))
    for (const m of ["get", "has", "set", "call"]) say(n + "." + m, () => P[m](f()));
for (let round = 0; round < 4; round++)
  for (const [n, f] of Object.entries(mk))
    for (const m of ["m", "g", "h"]) {
      say(n + ":" + m, () => P.prototype[m].call(f()));
      say(n + "::" + m, () => f()[m]());
    }
for (let i = 0; i < 3; i++) {
  const l = new Leak();
  out.push("leak " + l.b + " " + Leak.after(l) + " " + Leak.after(Leak.first));
  try {
    new Throws();
  } catch {}
  out.push("throws " + Throws.look(Throws.last));
  new Ctor(o => out.push("ctor " + Ctor.look(o)));
  out.push("ctor2 " + Ctor.look(new Ctor()));
  new Getter();
}
const hot = [mk.n(), mk.create(), mk.ke(), mk.rq(), mk.n(), mk.setp()];
let t = 0;
for (let i = 0; i < 60000; i++) {
  const o = hot[i % 6];
  if (P.has(o)) t += P.get(o);
  else {
    try {
      P.get(o);
      t = NaN;
    } catch {
      t += 3;
    }
  }
}
out.push("hot " + t);
console.log(out.join("\n"));
