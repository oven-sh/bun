// Functions that records hold, called off the records and off other receivers, in a strict file.
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    out.push(String(0));
    let t830 = this.w;
    return this.w && this.s.v;
  };
  lib.f1 = function* (x) {
    for (let i = 0; i < 3; i++) {
      this.n++;
      if (this.n > 100) continue;
    }
    out.push(String(this.n - x));
    yield x;
    this.s += 2;
    yield (this.n ?? "none") - (this.n && this.v.v);
  };
  lib.f2 = function (x) {
    out.push(String(this.n ?? "none"));
    return this.w ?? "none";
  };
  function make0(m) {
    return { w: { v: 4 }, next: { v: 4 }, v: 0, n: 3.5, m, k: lib.f1 };
  }
  let r0 = make0(lib.f2);
  let r1 = {};
  r1.v = 3.5;
  r1.w = r0;
  r1.m = lib.f0;
  function make2(m) {
    return { s: 3.5, m, k: lib.f0 };
  }
  let r2 = make2(lib.f1);
  let r3 = { m: lib.f0, n: "t", v: 1, s: 3.5, k: lib.f1 };
  let r4 = {};
  r4.w = r0;
  r4.next = null;
  r4.v = null;
  r4.n = 2;
  r4.m = lib.f1;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  globalThis.v = 2;
  say(() => show(lib.f2.call(undefined, "q")));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(0.5);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  r2.extra3 = 1;
  r0.m = lib.f2;
  say(() => show(r0.m(2)));
  inst.m = lib.f2;
  say(() => show(inst.m(undefined)));
  say(() => show(r3.m(1)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    let t100 = this.s;
    return this.w;
  };
  lib.f1 = function (x) {
    this.w = this.n - (this.s ?? "none") == (this.w ?? "none") - (this.s ?? "none");
    return x;
  };
  lib.f2 = function* (x) {
    let t361 = this.next;
    yield this.w ?? "none";
    let t338 = this.next;
    yield this.v ?? "none";
  };
  lib.f3 = function (x) {
    if (this.s) {
      this.s = this.s;
    }
    out.push(show(this.next));
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    return (this.w ?? "none") === (this.w ?? "none");
  };
  lib.f4 = function (x) {
    return 1.5;
  };
  let r0 = { w: null, next: { v: 4 }, v: "t", n: 3.5, m: lib.f2 };
  let r1 = {};
  r1.m = lib.f1;
  r1.v = "t";
  r1.n = 1;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r1.m(undefined)));
  say(() => show(r1.m(2)));
  say(() => delete r0.w);
  inst.m = lib.f0;
  say(() => show(inst.m(2)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m("q");
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  inst.m = lib.f4;
  say(() => show(inst.m(undefined)));
  Object.setPrototypeOf(r1, { s: 8, n: 3, v: 6 });
  say(() => show(lib.f2.call(null, 2)));
  say(() => [r0, r0].map(z => show(z.m ? z.m("q") : 0)).join());
  say(() => show(r0.m(1)));
  say(() => show(lib.f2.call(inst, "q")));
  say(() => show(r1.m(0.5)));
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    this.w = 0;
    if (this.v == this.n) {
      out.push(show(x));
    }
    if (this.w) this.w.w = x;
    return x;
  };
  lib.f1 = function (x) {
    out.push(String(this.n ?? "none"));
    return (this.n && this.n.v) < "a";
  };
  let r0 = { n: null, v: 1, s: 0, m: lib.f1, k: lib.f1 };
  function make1(m) {
    return { n: 1, v: 1, s: undefined, m, k: lib.f0 };
  }
  let r1 = make1(lib.f1);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => [r0, r1].map(z => show(z.m ? z.m(undefined) : 0)).join());
  globalThis.v = 1;
  say(() => show(lib.f1.call(undefined, undefined)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r0.m(undefined)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m("q");
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  say(() => Object.freeze(r1) && 1);
  say(() => [r0, r1].map(z => show(z.m ? z.m(undefined) : 0)).join());
  say(() => show(r0.m("q")));
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function* (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    yield this.next ?? "none";
    let t217 = 0;
    yield this.n ?? "none";
  };
  lib.f1 = function (x) {
    for (let i = 0; i < 3; i++) {
      this.n++;
    }
    if (this.w) this.w.s = x;
    return this.s && this.w.v;
  };
  lib.f2 = function (x) {
    this.s = this.next - x;
    if (x) {
      if (0) {
        out.push(show(((this.v ?? "none") === (this.next ?? "none")) == (this.v ?? "none")));
      }
    }
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    return this.w < x;
  };
  lib.f3 = function* (x) {
    this.s += 1;
    out.push(show(this.n && this.w.v));
    yield this.n;
    out.push(String(this.w ?? "none"));
    yield null;
  };
  lib.f4 = function (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
    }
    out.push(String(this.n));
    out.push(show(x));
    return this.n ?? "none";
  };
  lib.f5 = function* (x) {
    out.push(String(this.w ?? "none"));
    out.push(show((this.v ?? "none") + (this.v ?? "none") == (this.v ?? "none")));
    yield this.s && this.next.v;
    let t391 = x > 0 ? this.k(x - 1) : 0;
    yield (this.w ?? "none") * 7;
  };
  let r0 = {};
  r0.n = "t";
  r0.v = 0;
  r0.s = 3.5;
  r0.m = lib.f0;
  function make1(m) {
    return { m, s: 0, k: lib.f4 };
  }
  let r1 = make1(lib.f1);
  let r2 = {};
  r2.n = 3.5;
  r2.v = undefined;
  r2.s = 2;
  r2.m = lib.f4;
  function make3(m) {
    return { m, s: 1 };
  }
  let r3 = make3(lib.f4);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show((0, lib.f2)("q")));
  say(() => show(r2.m("q")));
  say(() => show(r2.m(1)));
  say(() => [r2, r0].map(z => show(z.m ? z.m("q") : 0)).join());
  say(() => show(r2.m(undefined)));
  globalThis.v = 1;
  say(() => show(lib.f3.call(undefined, "q")));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r1.m(undefined)));
  say(() => show(r0.m(2)));
  say(() => show(r2.m(1)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function* (x) {
    if (this.w) this.w.v = x;
    this.next = this.v ?? "none";
    yield this.v ?? "none";
    out.push(show(this.v ?? "none"));
    yield this.w;
  };
  lib.f1 = function (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
    }
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    this.v += 1;
    return x > 0 ? this.m(x - 1) : 0;
  };
  lib.f2 = function* (x) {
    out.push(String(this.v ?? "none"));
    this.n = this.next + x;
    yield this.v;
    for (let i = 0; i < 3; i++) {
      this.n++;
      if (this.n > 100) continue;
    }
    yield this.v ?? "none";
  };
  lib.f3 = function (x) {
    return this.next;
  };
  lib.f4 = function (x) {
    if (this.w) this.w.next = x;
    return x;
  };
  lib.f5 = function (x) {
    return this.n && this.n.v;
  };
  let r0 = { v: 0, w: { v: 5, n: 1 }, m: lib.f5, k: lib.f2 };
  let r1 = {};
  r1.m = lib.f2;
  r1.n = "t";
  r1.v = "t";
  r1.s = undefined;
  let r2 = { m: lib.f0, s: undefined };
  function make3(m) {
    return { m, v: 2, n: "t" };
  }
  let r3 = make3(lib.f5);
  let r4 = {};
  r4.s = 2;
  r4.m = lib.f0;
  r4.k = lib.f2;
  let r5 = { m: lib.f0, n: undefined, v: undefined, s: undefined, k: lib.f1 };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  r4.m = lib.f5;
  say(() => show(r4.m(1)));
  say(() => [r1, r2].map(z => show(z.m ? z.m(2) : 0)).join());
  say(() => delete r4.v);
  say(() => show(r1.m("q")));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m(undefined);
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  say(() => show(lib.f1.call(r0, "q")));
  say(() => show(r0.m(2)));
  inst.m = lib.f4;
  say(() => show(inst.m(undefined)));
  say(() => [r0, r0].map(z => show(z.m ? z.m(1) : 0)).join());
  say(() => show(r3.m(undefined)));
  say(() => show(lib.f3.call(new Map(), "q")));
  for (let j = 0; j < 200; j++) {
    if (j == 7) out.push(show(r5.v));
    try {
      r5.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r5));
  say(() => show(r4.m(2)));
  say(() => show(r5.m(1)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function* (x) {
    yield this.v;
    this.n = this.v;
    yield this.s;
  };
  lib.f1 = function* (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
    }
    this.s = x > 0 ? this.k(x - 1) : 0;
    yield this.next;
    if (this.next ?? "none") {
      if (this.w) this.w.s = x;
    }
    yield this.w;
  };
  lib.f2 = function (x) {
    out.push(String(this.v));
    if (null) {
      if (this.w) this.w.s = x;
    }
    this.next = this.s;
    return x > 0 ? this.k(x - 1) : 0;
  };
  lib.f3 = function (x) {
    if (this.next && this.next.v) {
      for (let i = 0; i < 3; i++) {
        this.v++;
        if (this.n > 100) continue;
      }
    }
    this.w = this.s;
    return this.v && this.s.v;
  };
  lib.f4 = function (x) {
    out.push(show(this.s ?? "none"));
    return this.next;
  };
  function make0(m) {
    return { v: null, n: 0, m };
  }
  let r0 = make0(lib.f2);
  let r1 = {};
  r1.m = lib.f4;
  r1.v = undefined;
  r1.n = "t";
  let r2 = {};
  r2.m = lib.f2;
  r2.v = 1;
  r2.w = { v: 5, n: 1 };
  let r3 = { m: lib.f4, v: 1, n: null, k: lib.f2 };
  let r4 = { w: null, next: null, v: 2, n: 0, m: lib.f2 };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r1.m(0.5)));
  say(() => show(r1.m("q")));
  say(() => [r4, r2].map(z => show(z.m ? z.m(undefined) : 0)).join());
  inst.m = lib.f2;
  say(() => show(inst.m(2)));
  say(() => [r3, r0].map(z => show(z.m ? z.m(2) : 0)).join());
  say(() => show(r1.m(2)));
  say(() => show(r1.m(undefined)));
  say(() => [r2, r3].map(z => show(z.m ? z.m(undefined) : 0)).join());
  r2.m = lib.f3;
  say(() => show(r2.m(undefined)));
  say(() => show(r0.m(undefined)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(0.5);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function* (x) {
    if (x) {
      if (this.s && this.v.v) {
        if (this.next) {
          out.push(show(this.w));
        }
      }
    }
    yield this.next;
    if ("a") {
      let t832 = this.n ?? "none";
    }
    yield this.next ?? "none";
  };
  const f1 = function (x) {
    let t282 = this.n + (this.s && this.v.v);
    if (x > 0 ? this.m(x - 1) : 0) {
      out.push(show(this.next ?? "none"));
    }
    return this.w;
  };
  const f2 = function f2Named(x) {
    if (this.w) this.w.n = x;
    return this.n && this.s.v;
  };
  const f3 = function* f3Named(x) {
    if (this.w) this.w.next = x;
    yield x > 0 ? this.m(x - 1) : 0;
    this.w += 1;
    yield x;
  };
  const f4 = function* f4Named(x) {
    if (this.w) this.w.v = x;
    if (this.next) {
      for (let i = 0; i < 3; i++) {
        this.n++;
      }
    }
    yield this.s;
    this.next = this.v ?? "none";
    yield this.v ?? "none";
  };
  const f5 = function* f5Named(x) {
    this.s += 2;
    yield x;
    this.n = x;
    yield 1.5;
  };
  function make0(m) {
    return { m, w: null, next: { v: 5, n: 1 }, v: undefined, n: 2, k: f3 };
  }
  let r0 = make0(f0);
  let r1 = {};
  r1.m = f1;
  r1.n = undefined;
  r1.v = null;
  r1.s = null;
  let r2 = { m: f2, n: 2, v: 1, s: 0 };
  let r3 = {};
  r3.v = undefined;
  r3.w = null;
  r3.m = f3;
  let r4 = {};
  r4.m = f1;
  r4.n = 2;
  r4.v = "t";
  r4.s = 3.5;
  let r5 = {};
  r5.m = f0;
  r5.n = null;
  r5.v = undefined;
  r5.s = 3.5;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => [r0, r2].map(z => show(z.m ? z.m("q") : 0)).join());
  say(() => show(r0.m(1)));
  say(() => show((0, f5)(1)));
  say(() => show(r4.m("q")));
  say(() => show(r1.m(undefined)));
  say(() => show(f3.call(r1, 0.5)));
  say(() => show(f4.call(r5, undefined)));
  say(() => show(r0.m(undefined)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    let t201 = this.v;
    return this.next;
  };
  lib.f1 = function* (x) {
    yield x;
    this.n += 1;
    yield this.w;
  };
  let r0 = {};
  r0.w = null;
  r0.next = null;
  r0.v = null;
  r0.n = 1;
  r0.m = lib.f0;
  r0.k = lib.f1;
  function make1(m) {
    return { n: undefined, v: undefined, s: undefined, m, k: lib.f0 };
  }
  let r1 = make1(lib.f1);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => [r1, r0].map(z => show(z.m ? z.m(0.5) : 0)).join());
  say(() => show(r1.m(2)));
  say(() => show(r0.m("q")));
  say(() => show(lib.f1.call(inst, 2)));
  say(() => show(r1.m(undefined)));
  {
    const b = lib.f0.bind(r1);
    say(() => show(b(0.5)));
  }
  say(() => show(r1.m("q")));
  say(() => show(r0.m(0.5)));
  say(() => show(r0.m(undefined)));
  say(() => [r0, r0].map(z => show(z.m ? z.m("q") : 0)).join());
  say(() => show(lib.f1.call([1, 2], 2)));
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function* (x) {
    yield this.w ?? "none";
    this.v += 1;
    yield x;
  };
  lib.f1 = function (x) {
    if (this.w) this.w.w = x;
    out.push(String(x > 0 ? this.k(x - 1) : 0));
    return x > 0 ? this.m(x - 1) : 0;
  };
  let r0 = { w: null, next: null, v: 3.5, n: 2, m: lib.f1, k: lib.f0 };
  let r1 = {};
  r1.s = 1;
  r1.m = lib.f0;
  r1.k = lib.f0;
  let r2 = {};
  r2.s = "t";
  r2.m = lib.f1;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r1.m(0.5)));
  say(() => show((0, lib.f0)("q")));
  {
    const b = lib.f0.bind(r1);
    say(() => show(b("q")));
  }
  say(() => show(r0.m(1)));
  inst.m = lib.f1;
  say(() => show(inst.m(undefined)));
  say(() => show(r1.m(0.5)));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m(0.5);
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  globalThis.v = 2;
  say(() => show(lib.f1.call(undefined, "q")));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show((0, lib.f1)(0.5)));
  Object.setPrototypeOf(r1, { s: 8, n: 3, v: 6 });
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    return this.w ?? "none";
  };
  lib.f1 = function* (x) {
    this.s += 2;
    out.push(show(this.v));
    yield this.n && this.w.v;
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    yield x > 0 ? this.m(x - 1) : 0;
  };
  lib.f2 = function* (x) {
    out.push(show(this.w - this.w));
    let t786 = x;
    out.push(String(this.s));
    yield x > 0 ? this.m(x - 1) : 0;
    this.next += 2;
    yield x > 0 ? this.m(x - 1) : 0;
  };
  lib.f3 = function (x) {
    out.push(String(this.next));
    let t143 = this.next;
    return this.v ?? "none";
  };
  lib.f4 = function (x) {
    if (this.w) this.w.w = x;
    if (this.w) this.w.s = x;
    return 7;
  };
  function make0(m) {
    return { v: "t", n: "t", m, k: lib.f4 };
  }
  let r0 = make0(lib.f4);
  function make1(m) {
    return { m, n: 2, v: 1, s: 1 };
  }
  let r1 = make1(lib.f1);
  let r2 = {};
  r2.m = lib.f0;
  r2.s = null;
  let r3 = {};
  r3.m = lib.f1;
  r3.n = 2;
  r3.v = 2;
  r3.s = null;
  let r4 = { m: lib.f2, v: undefined, n: 1 };
  function make5(m) {
    return { v: 2, w: null, m, k: lib.f0 };
  }
  let r5 = make5(lib.f1);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r1.m(1)));
  say(() => show(r4.m(2)));
  say(() => delete r4.w);
  say(() => show(r4.m(1)));
  Object.setPrototypeOf(r0, { s: 8, n: 3, v: 6 });
  say(() => show(lib.f1.call(r5, "q")));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(undefined);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  globalThis.v = 2;
  say(() => show(lib.f4.call(undefined, "q")));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  inst.m = lib.f3;
  say(() => show(inst.m("q")));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    this.n = (this.v && this.s.v) === x;
    out.push(show(this.s && this.next.v));
    out.push(show("a"));
    return this.w ?? "none";
  };
  lib.f1 = function* (x) {
    if (this.v) {
      this.v += 1;
    }
    out.push(String(x));
    let t436 = (this.w ?? "none") + this.w;
    yield x > 0 ? this.k(x - 1) : 0;
    if (x) {
      out.push(String(1));
    }
    yield x > 0 ? this.k(x - 1) : 0;
  };
  lib.f2 = function (x) {
    if (this.w) this.w.next = x;
    return this.w;
  };
  lib.f3 = function (x) {
    if (this.w) this.w.n = x;
    out.push(show(x > 0 ? this.k(x - 1) : 0));
    this.next = x > 0 ? this.k(x - 1) : 0;
    return x;
  };
  lib.f4 = function (x) {
    return x;
  };
  function make0(m) {
    return { m, w: { v: 5, n: 1 }, next: { v: 5, n: 1 }, v: 3.5, n: 2 };
  }
  let r0 = make0(lib.f0);
  function make1(m) {
    return { v: undefined, n: undefined, m };
  }
  let r1 = make1(lib.f3);
  function make2(m) {
    return { w: null, next: { v: 5, n: 1 }, v: null, n: "t", m };
  }
  let r2 = make2(lib.f1);
  function make3(m) {
    return { m, v: "t", n: 3.5 };
  }
  let r3 = make3(lib.f2);
  function make4(m) {
    return { m, v: 0, n: 2, k: lib.f0 };
  }
  let r4 = make4(lib.f0);
  function make5(m) {
    return { v: 3.5, n: "t", m, k: lib.f2 };
  }
  let r5 = make5(lib.f2);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r4.m(2)));
  say(() => show(r1.m(1)));
  say(() => show(r2.m(undefined)));
  say(() => show(r2.m(0.5)));
  say(() => show(r0.m("q")));
  inst.m = lib.f0;
  say(() => show(inst.m(undefined)));
  r4.m = lib.f4;
  say(() => show(r4.m(1)));
  say(() => show(r1.m(0.5)));
  say(() => show(r4.m(0.5)));
  say(() => show(r2.m(undefined)));
  say(() => show(lib.f2.call("str", "q")));
  inst.m = lib.f2;
  say(() => show(inst.m(0.5)));
  Object.defineProperty(r4, "n", {
    get() {
      return 42;
    },
    set(y) {
      out.push("set " + y);
    },
    configurable: true,
  });
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r5.v));
    try {
      r5.m("q");
    } catch (z) {
      break;
    }
  }
  say(() => show(r5));
  say(() => show(r5.m("q")));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    return x;
  };
  lib.f1 = function (x) {
    this.s = x;
    if (this.v) {
      for (let i = 0; i < 3; i++) {
        this.v++;
        if (this.n > 100) continue;
      }
    }
    return this.s;
  };
  lib.f2 = function (x) {
    if (this.w) this.w.v = x;
    return this.v && this.next.v;
  };
  function make0(m) {
    return { m, s: 1 };
  }
  let r0 = make0(lib.f0);
  let r1 = {};
  r1.w = null;
  r1.next = { v: 5, n: 1 };
  r1.v = "t";
  r1.n = null;
  r1.m = lib.f2;
  let r2 = { n: 1, v: 3.5, s: 0, m: lib.f0, k: lib.f0 };
  let r3 = { m: lib.f0, v: 2, n: "t" };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r2.m(0.5)));
  say(() => show(r2.m("q")));
  inst.m = lib.f0;
  say(() => show(inst.m(undefined)));
  say(() => show(r1.m(2)));
  say(() => show(r3.m("q")));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r3.v));
    try {
      r3.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r3));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function f0Named(x) {
    out.push(String(this.n));
    return this.v ?? "none";
  };
  const f1 = function (x) {
    if (this.w) this.w.w = x;
    return this.v ?? "none";
  };
  let r0 = { m: f0, v: null, n: 3.5, k: f1 };
  function make1(m) {
    return { v: 1, n: 3.5, m, k: f1 };
  }
  let r1 = make1(f0);
  let r2 = {};
  r2.m = f1;
  r2.n = 1;
  r2.v = 3.5;
  r2.s = 1;
  let r3 = { m: f0, w: null, next: r2, v: "t", n: 2 };
  let r4 = { w: null, next: null, v: 3.5, n: 2, m: f0, k: f0 };
  let r5 = { w: r3, next: r2, v: undefined, n: 0, m: f1 };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  globalThis.v = 1;
  say(() => show(f0.call(undefined, 1)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r1.m(undefined)));
  r2.m = f1;
  say(() => show(r2.m(1)));
  say(() => show(r1.m(2)));
  inst.m = f1;
  say(() => show(inst.m(0.5)));
  say(() => show(r1.m(2)));
  say(() => show(r3.m(2)));
  say(() => show(r4.m(2)));
  r2.m = f1;
  say(() => show(r2.m(1)));
  say(() => show(f0.call(r2, 1)));
  say(() => show(r2.m(1)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function f0Named(x) {
    return this.w;
  };
  const f1 = function* (x) {
    yield (this.v ?? "none") == this.s;
    let t963 = this.v ?? "none";
    yield this.n;
  };
  const f2 = function (x) {
    return x > 0 ? this.k(x - 1) : 0;
  };
  const f3 = function (x) {
    if (x > 0 ? this.m(x - 1) : 0) {
      for (let i = 0; i < 3; i++) {
        this.v++;
        if (this.n > 100) continue;
      }
    }
    return this.next;
  };
  const f4 = function f4Named(x) {
    for (let i = 0; i < 3; i++) {
      this.n++;
    }
    out.push(String(0));
    return 1;
  };
  let r0 = {};
  r0.s = 2;
  r0.m = f2;
  r0.k = f3;
  let r1 = {};
  r1.m = f0;
  r1.w = r0;
  r1.next = r0;
  r1.v = "t";
  r1.n = undefined;
  r1.k = f1;
  function make2(m) {
    return { n: 3.5, v: null, s: 1, m, k: f0 };
  }
  let r2 = make2(f4);
  let r3 = { v: 2, w: null, m: f2 };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r2.m(0.5)));
  inst.m = f3;
  say(() => show(inst.m(undefined)));
  say(() => show(r1.m(0.5)));
  r0.m = f3;
  say(() => show(r0.m(0.5)));
  inst.m = f1;
  say(() => show(inst.m(0.5)));
  say(() => show(f3.call(undefined, "q")));
  say(() => show(r0.m("q")));
  Object.defineProperty(r3, "s", {
    get() {
      return 42;
    },
    set(y) {
      out.push("set " + y);
    },
    configurable: true,
  });
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    return this.v === this.w;
  };
  lib.f1 = function (x) {
    return this.v ?? "none";
  };
  lib.f2 = function (x) {
    this.w += 2;
    return 1;
  };
  lib.f3 = function* (x) {
    yield this.n;
    let t659 = x > 0 ? this.k(x - 1) : 0;
    yield 0 + (this.next ?? "none");
  };
  let r0 = {};
  r0.m = lib.f0;
  r0.n = "t";
  r0.v = undefined;
  r0.s = 1;
  r0.k = lib.f0;
  let r1 = { n: undefined, v: 0, s: 3.5, m: lib.f0, k: lib.f1 };
  let r2 = { m: lib.f1, s: 1, k: lib.f3 };
  function make3(m) {
    return { m, n: null, v: 2, s: 1, k: lib.f3 };
  }
  let r3 = make3(lib.f1);
  let r4 = {};
  r4.s = "t";
  r4.m = lib.f0;
  let r5 = { m: lib.f3, v: 0, n: 3.5 };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  inst.m = lib.f3;
  say(() => show(inst.m(1)));
  say(() => show(r3.m(2)));
  say(() => [r3, r5].map(z => show(z.m ? z.m(0.5) : 0)).join());
  r3.m = lib.f1;
  say(() => show(r3.m(2)));
  say(() => Object.freeze(r4) && 1);
  globalThis.v = 2;
  say(() => show(lib.f2.call(undefined, 2)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  for (let j = 0; j < 200; j++) {
    if (j == 7) out.push(show(r5.v));
    try {
      r5.m(0.5);
    } catch (z) {
      break;
    }
  }
  say(() => show(r5));
  {
    const b = lib.f1.bind(r3);
    say(() => show(b(0.5)));
  }
  say(() => show(r5.m(2)));
  say(() => [r1, r2].map(z => show(z.m ? z.m(undefined) : 0)).join());
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    return 0;
  };
  lib.f1 = function (x) {
    out.push(show(this.next));
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    return x > 0 ? this.m(x - 1) : 0;
  };
  let r0 = { n: 2, v: 3.5, s: "t", m: lib.f0 };
  let r1 = {};
  r1.m = lib.f0;
  r1.n = null;
  r1.v = 0;
  r1.s = null;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r0.m(undefined)));
  r1.m = lib.f1;
  say(() => show(r1.m(2)));
  inst.m = lib.f0;
  say(() => show(inst.m(2)));
  say(() => show(r1.m(1)));
  say(() => show(r1.m(undefined)));
  r0.m = lib.f0;
  say(() => show(r0.m("q")));
  r0.extra7 = 1;
  say(() => show(r0.m("q")));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  say(() => show(r0.m(0.5)));
  say(() => show(r1.m(0.5)));
  say(() => [r1, r1].map(z => show(z.m ? z.m(0.5) : 0)).join());
  globalThis.v = 1;
  say(() => show(lib.f0.call(undefined, "q")));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show((0, lib.f1)(1)));
  {
    const b = lib.f1.bind(r0);
    say(() => show(b(2)));
  }
  say(() => show((0, lib.f0)(undefined)));
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function (x) {
    return this.s && this.v.v;
  };
  const f1 = function* f1Named(x) {
    out.push(String(x > 0 ? this.m(x - 1) : 0));
    yield this.w;
    if (this.w) this.w.n = x;
    yield this.s && this.v.v;
  };
  const f2 = function f2Named(x) {
    this.w = this.next ?? "none";
    return x > 0 ? this.m(x - 1) : 0;
  };
  const f3 = function* f3Named(x) {
    yield x;
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    yield this.w ?? "none";
  };
  function make0(m) {
    return { v: undefined, w: { v: 4 }, m };
  }
  let r0 = make0(f0);
  let r1 = {};
  r1.w = null;
  r1.next = null;
  r1.v = undefined;
  r1.n = 2;
  r1.m = f0;
  let r2 = {};
  r2.w = { v: 5, n: 1 };
  r2.next = { v: 5, n: 1 };
  r2.v = "t";
  r2.n = 3.5;
  r2.m = f2;
  r2.k = f0;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  say(() => show(r0.m(0.5)));
  globalThis.v = 1;
  say(() => show(f0.call(undefined, "q")));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(f0.call(undefined, undefined)));
  say(() => show(r0.m(0.5)));
  for (let j = 0; j < 200; j++) {
    if (j == 7) out.push(show(r2.v));
    try {
      r2.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r2));
  inst.m = f1;
  say(() => show(inst.m("q")));
  say(() => show(f2.call(r1, undefined)));
  say(() => [r2, r2].map(z => show(z.m ? z.m(0.5) : 0)).join());
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    return this.s;
  };
  lib.f1 = function (x) {
    return x > 0 ? this.m(x - 1) : 0;
  };
  let r0 = { s: 0, m: lib.f0 };
  let r1 = { w: null, next: r0, v: undefined, n: 3.5, m: lib.f0 };
  let r2 = { m: lib.f1, v: 1, w: null };
  function make3(m) {
    return { m, n: undefined, v: "t", s: null };
  }
  let r3 = make3(lib.f1);
  let r4 = {};
  r4.v = "t";
  r4.n = 3.5;
  r4.m = lib.f1;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r4.m(undefined)));
  globalThis.v = 2;
  say(() => show(lib.f0.call(undefined, 1)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  r2.m = lib.f0;
  say(() => show(r2.m(2)));
  globalThis.v = 2;
  say(() => show(lib.f0.call(undefined, 2)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => [r0, r2].map(z => show(z.m ? z.m("q") : 0)).join());
  say(() => show(r2.m(undefined)));
  say(() => show(r4.m(0.5)));
  say(() => show(r4.m(undefined)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r3.v));
    try {
      r3.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r3));
  say(() => show(r0.m(2)));
  say(() => show(r2.m(0.5)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    this.n = this.v ?? "none";
    out.push(show(this.next));
    let t854 = this.v && this.s.v;
    return "a";
  };
  lib.f1 = function (x) {
    if (this.w) this.w.n = x;
    return this.v;
  };
  lib.f2 = function* (x) {
    yield this.next;
    out.push(show("a"));
    yield (this.w && this.s.v) === this.next;
  };
  lib.f3 = function (x) {
    let t681 = this.n;
    out.push(String(null));
    this.w = this.next;
    return x;
  };
  lib.f4 = function (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    return this.n;
  };
  lib.f5 = function (x) {
    if (this.n * ((this.v ?? "none") * this.w)) {
      this.next += 2;
    }
    if (this.s) {
      let t867 = this.w && this.w.v;
    }
    out.push(show(this.n));
    return x;
  };
  let r0 = {};
  r0.v = null;
  r0.n = "t";
  r0.m = lib.f3;
  r0.k = lib.f5;
  let r1 = { s: 3.5, m: lib.f4, k: lib.f5 };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  r0.extra7 = 1;
  say(() => show(r1.m(0.5)));
  say(() => [r1, r0].map(z => show(z.m ? z.m(2) : 0)).join());
  say(() => show(r0.m("q")));
  say(() => show(r1.m(1)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m("q");
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    out.push(String(this.w ?? "none"));
    this.next += 2;
    if (this.next ?? "none") {
      out.push(String(this.s));
    }
    return this.n ?? "none";
  };
  lib.f1 = function (x) {
    out.push(String(x));
    return this.next;
  };
  let r0 = {};
  r0.s = 0;
  r0.m = lib.f0;
  r0.k = lib.f1;
  let r1 = {};
  r1.m = lib.f0;
  r1.w = { v: 5, n: 1 };
  r1.next = r0;
  r1.v = "t";
  r1.n = 2;
  r1.k = lib.f1;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  globalThis.v = 1;
  say(() => show(lib.f1.call(undefined, 0.5)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r1.m(2)));
  inst.m = lib.f1;
  say(() => show(inst.m(0.5)));
  say(() => show(r1.m(1)));
  say(() => [r0, r1].map(z => show(z.m ? z.m("q") : 0)).join());
  for (let j = 0; j < 200; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(undefined);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  say(() => show(lib.f0.call(r1, 2)));
  say(() => show(r0.m(1)));
  r1.m = lib.f1;
  say(() => show(r1.m("q")));
  say(() => show(lib.f0.call(new Map(), "q")));
  say(() => show(r1.m(1)));
  say(() => show(r0.m(2)));
  say(() => show(r1.m(0.5)));
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    if (this.w) this.w.v = x;
    out.push(String(1));
    return 1.5;
  };
  lib.f1 = function (x) {
    let t808 = this.v;
    if (this.next) {
      if (x > 0 ? this.k(x - 1) : 0) {
        out.push(show(x));
      }
    }
    for (let i = 0; i < 3; i++) {
      this.n++;
    }
    return this.w;
  };
  let r0 = { m: lib.f0, n: undefined, v: 3.5, s: undefined };
  function make1(m) {
    return { v: null, w: { v: 5, n: 1 }, m, k: lib.f0 };
  }
  let r1 = make1(lib.f0);
  let r2 = {};
  r2.s = 1;
  r2.m = lib.f1;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r1.m(1)));
  inst.m = lib.f1;
  say(() => show(inst.m(1)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m(0.5);
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  inst.m = lib.f1;
  say(() => show(inst.m("q")));
  {
    const b = lib.f1.bind(r0);
    say(() => show(b(0.5)));
  }
  inst.m = lib.f1;
  say(() => show(inst.m("q")));
  say(() => show(r0.m("q")));
  say(() => delete r0.v);
  inst.m = lib.f0;
  say(() => show(inst.m(1)));
  say(() => show(r0.m("q")));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function f0Named(x) {
    out.push(show(x));
    for (let i = 0; i < 3; i++) {
      this.n++;
      if (this.n > 100) continue;
    }
    this.n = this.w;
    return this.next;
  };
  const f1 = function (x) {
    if (this.w) this.w.v = x;
    this.v += 2;
    return this.s;
  };
  const f2 = function (x) {
    return null;
  };
  let r0 = {};
  r0.n = "t";
  r0.v = 0;
  r0.s = 0;
  r0.m = f0;
  let r1 = { m: f0, s: 2, k: f0 };
  let r2 = {};
  r2.m = f0;
  r2.v = "t";
  r2.w = { v: 5, n: 1 };
  r2.k = f2;
  let r3 = { m: f1, w: null, next: r2, v: 0, n: null };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r0.m(1)));
  say(() => show(r1.m("q")));
  {
    const b = f0.bind(r1);
    say(() => show(b(1)));
  }
  say(() => show(f1.call(r0, undefined)));
  r2.m = f1;
  say(() => show(r2.m(undefined)));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r3.v));
    try {
      r3.m("q");
    } catch (z) {
      break;
    }
  }
  say(() => show(r3));
  say(() => show(r3.m(2)));
  say(() => show(r3.m("q")));
  say(() => show(r0.m("q")));
  say(() => show(r1.m(0.5)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function f0Named(x) {
    this.w += 2;
    if (this.w ?? "none") {
      out.push(show(this.n ?? "none"));
    }
    out.push(String(this.s));
    return this.s ?? "none";
  };
  const f1 = function (x) {
    out.push(show(7));
    return this.next;
  };
  let r0 = {};
  r0.w = { v: 4 };
  r0.next = null;
  r0.v = undefined;
  r0.n = 3.5;
  r0.m = f1;
  let r1 = { m: f1, s: 3.5, k: f1 };
  function make2(m) {
    return { m, n: 0, v: null, s: 2, k: f1 };
  }
  let r2 = make2(f0);
  let r3 = { s: 2, m: f1 };
  function make4(m) {
    return { w: r3, next: null, v: null, n: null, m };
  }
  let r4 = make4(f0);
  function make5(m) {
    return { s: "t", m };
  }
  let r5 = make5(f1);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(f1.call(r3, 2)));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m(undefined);
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  say(() => show(r2.m(1)));
  say(() => show(r5.m(0.5)));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r3.v));
    try {
      r3.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r3));
  {
    const b = f1.bind(r2);
    say(() => show(b(0.5)));
  }
  say(() => show(r0.m(2)));
  say(() => show(r2.m(2)));
  say(() => show(r3.m(undefined)));
  say(() => show(r5.m("q")));
  say(() => show(f1.call(5, 2)));
  say(() => show(r5.m(0.5)));
  say(() => show(r2.m(0.5)));
  say(() => show(f1.call(undefined, undefined)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function* (x) {
    yield this.v && this.s.v;
    let t560 = this.n;
    yield (this.next ?? "none") * null - 0;
  };
  lib.f1 = function (x) {
    out.push(String(x > 0 ? this.k(x - 1) : 0));
    if (0 < 0) {
      for (let i = 0; i < 3; i++) {
        this.n++;
        if (this.n > 100) continue;
      }
    }
    return this.n;
  };
  lib.f2 = function (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    return this.next < (this.w && this.v.v);
  };
  lib.f3 = function* (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
    }
    if (x > 0 ? this.k(x - 1) : 0) {
      if (this.w) this.w.v = x;
    }
    let t55 = x + (this.v && this.n.v);
    yield this.v && this.next.v;
    this.s = this.n && this.n.v;
    yield this.n;
  };
  let r0 = { n: null, v: 2, s: null, m: lib.f1 };
  let r1 = {};
  r1.v = 1;
  r1.w = null;
  r1.m = lib.f1;
  function make2(m) {
    return { m, n: "t", v: "t", s: 0, k: lib.f3 };
  }
  let r2 = make2(lib.f0);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  globalThis.v = 1;
  say(() => show(lib.f2.call(undefined, 2)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  inst.m = lib.f0;
  say(() => show(inst.m("q")));
  say(() => show(r1.m("q")));
  say(() => show(r1.m(2)));
  r0.m = lib.f3;
  say(() => show(r0.m(2)));
  inst.m = lib.f2;
  say(() => show(inst.m(1)));
  globalThis.v = 1;
  say(() => show(lib.f1.call(undefined, 1)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show((0, lib.f3)(undefined)));
  globalThis.v = 2;
  say(() => show(lib.f0.call(undefined, 2)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  inst.m = lib.f2;
  say(() => show(inst.m("q")));
  say(() => show(r2.m(0.5)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m(0.5);
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  {
    const b = lib.f2.bind(r0);
    say(() => show(b(0.5)));
  }
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    return x;
  };
  lib.f1 = function (x) {
    let t207 = this.s;
    this.n += 1;
    return x;
  };
  lib.f2 = function (x) {
    for (let i = 0; i < 3; i++) {
      this.n++;
    }
    return this.v + this.n;
  };
  function make0(m) {
    return { s: "t", m, k: lib.f2 };
  }
  let r0 = make0(lib.f0);
  let r1 = {};
  r1.m = lib.f2;
  r1.s = null;
  function make2(m) {
    return { m, w: null, next: null, v: 3.5, n: 2, k: lib.f1 };
  }
  let r2 = make2(lib.f0);
  let r3 = { m: lib.f2, s: "t", k: lib.f0 };
  function make4(m) {
    return { m, n: null, v: 1, s: 3.5 };
  }
  let r4 = make4(lib.f1);
  let r5 = { s: 0, m: lib.f2, k: lib.f1 };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  r3.m = lib.f0;
  say(() => show(r3.m(1)));
  say(() => show(r4.m(0.5)));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r3.v));
    try {
      r3.m("q");
    } catch (z) {
      break;
    }
  }
  say(() => show(r3));
  r0.m = lib.f0;
  say(() => show(r0.m(undefined)));
  say(() => show(r4.m(0.5)));
  say(() => show(r3.m(0.5)));
  say(() => show((0, lib.f2)(1)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function f0Named(x) {
    if (this.w) this.w.w = x;
    this.w = x;
    return x;
  };
  const f1 = function f1Named(x) {
    let t705 = this.s ?? "none";
    this.n += 1;
    out.push(String(this.s ?? "none"));
    return x;
  };
  function make0(m) {
    return { s: 1, m, k: f1 };
  }
  let r0 = make0(f1);
  function make1(m) {
    return { m, v: 2, w: null, k: f0 };
  }
  let r1 = make1(f1);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r0.m(1)));
  inst.m = f0;
  say(() => show(inst.m(1)));
  r1.m = f1;
  say(() => show(r1.m(undefined)));
  say(() => show(r0.m(0.5)));
  say(() => show(r1.m(2)));
  Object.setPrototypeOf(r1, { s: 8, n: 3, v: 6 });
  {
    const b = f1.bind(r1);
    say(() => show(b(1)));
  }
  say(() => show(r0.m("q")));
  say(() => show(r0.m("q")));
  inst.m = f0;
  say(() => show(inst.m(2)));
  inst.m = f0;
  say(() => show(inst.m("q")));
  globalThis.v = 2;
  say(() => show(f0.call(undefined, "q")));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r0.m(1)));
  say(() => show((0, f0)(2)));
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function* (x) {
    if (this.w) this.w.w = x;
    if (this.w) this.w.w = x;
    yield this.n ?? "none";
    let t774 = (this.n ?? "none") < (this.w ?? "none");
    yield this.n;
  };
  lib.f1 = function (x) {
    return 7;
  };
  function make0(m) {
    return { m, v: undefined, n: 1 };
  }
  let r0 = make0(lib.f1);
  let r1 = { s: "t", m: lib.f1, k: lib.f1 };
  let r2 = {};
  r2.v = 0;
  r2.w = null;
  r2.m = lib.f1;
  r2.k = lib.f0;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r0.m(undefined)));
  say(() => show(r1.m(1)));
  say(() => show((0, lib.f0)("q")));
  r0.m = lib.f1;
  say(() => show(r0.m(0.5)));
  say(() => show(r0.m(1)));
  say(() => show((0, lib.f0)("q")));
  say(() => show(r1.m(0.5)));
  say(() => show(lib.f0.call([1, 2], 1)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(0.5);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  say(() => show(r0.m(2)));
  say(() => show(r1.m(2)));
  r0.m = lib.f0;
  say(() => show(r0.m(0.5)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    return 1.5;
  };
  lib.f1 = function (x) {
    return this.s ?? "none";
  };
  lib.f2 = function (x) {
    out.push(String(this.n));
    out.push(String(this.s));
    if (this.w) this.w.v = x;
    return 1.5;
  };
  function make0(m) {
    return { w: { v: 5, n: 1 }, next: null, v: null, n: null, m, k: lib.f1 };
  }
  let r0 = make0(lib.f0);
  let r1 = {};
  r1.w = null;
  r1.next = null;
  r1.v = undefined;
  r1.n = 1;
  r1.m = lib.f2;
  let r2 = {};
  r2.n = null;
  r2.v = 0;
  r2.s = 0;
  r2.m = lib.f0;
  r2.k = lib.f1;
  function make3(m) {
    return { v: null, n: 1, m, k: lib.f1 };
  }
  let r3 = make3(lib.f1);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r2.v));
    try {
      r2.m("q");
    } catch (z) {
      break;
    }
  }
  say(() => show(r2));
  say(() => [r2, r2].map(z => show(z.m ? z.m(2) : 0)).join());
  say(() => show(r2.m(undefined)));
  globalThis.v = 1;
  say(() => show(lib.f1.call(undefined, 0.5)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  inst.m = lib.f2;
  say(() => show(inst.m(1)));
  say(() => show(r3.m("q")));
  say(() => show((0, lib.f0)(undefined)));
  say(() => show(lib.f1.call(undefined, 2)));
  say(() => show(r2.m(0.5)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    return this.next && this.v.v;
  };
  lib.f1 = function (x) {
    if (this.w) this.w.w = x;
    this.v = this.next;
    this.v = this.v;
    return 7;
  };
  lib.f2 = function (x) {
    out.push(String(this.n));
    out.push(show(this.w));
    for (let i = 0; i < 3; i++) {
      this.n++;
    }
    return x > 0 ? this.m(x - 1) : 0;
  };
  lib.f3 = function (x) {
    out.push(show(this.w && this.n.v));
    return this.s;
  };
  lib.f4 = function* (x) {
    out.push(String(0));
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    if (this.n) {
      out.push(show(null));
    }
    yield this.v;
    if (1) {
      out.push(show(this.n));
    }
    yield this.v ?? "none";
  };
  lib.f5 = function (x) {
    if (this.next && this.n.v) {
      if (this.w) this.w.next = x;
    }
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    return this.s;
  };
  function make0(m) {
    return { m, w: null, next: null, v: 3.5, n: 3.5, k: lib.f5 };
  }
  let r0 = make0(lib.f5);
  let r1 = {};
  r1.n = 1;
  r1.v = null;
  r1.s = undefined;
  r1.m = lib.f2;
  function make2(m) {
    return { m, v: 1, w: { v: 5, n: 1 } };
  }
  let r2 = make2(lib.f5);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r0.m(2)));
  say(() => [r2, r0].map(z => show(z.m ? z.m(2) : 0)).join());
  say(() => show(lib.f4.call([1, 2], undefined)));
  say(() => show(r1.m(0.5)));
  globalThis.v = 1;
  say(() => show(lib.f5.call(undefined, 1)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  globalThis.v = 2;
  say(() => show(lib.f3.call(undefined, 2)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r0.m(0.5)));
  say(() => show((0, lib.f5)(2)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    return 0;
  };
  lib.f1 = function (x) {
    if (this.w) this.w.w = x;
    if (this.w) this.w.n = x;
    this.w += 2;
    return this.next;
  };
  lib.f2 = function (x) {
    let t459 = 1;
    return this.next ?? "none";
  };
  let r0 = { v: 0, w: { v: 5, n: 1 }, m: lib.f2 };
  function make1(m) {
    return { m, n: undefined, v: "t", s: 0, k: lib.f1 };
  }
  let r1 = make1(lib.f1);
  let r2 = {};
  r2.m = lib.f2;
  r2.v = "t";
  r2.w = r1;
  r2.k = lib.f1;
  let r3 = { w: null, next: null, v: "t", n: null, m: lib.f2 };
  let r4 = {};
  r4.n = 2;
  r4.v = 0;
  r4.s = undefined;
  r4.m = lib.f0;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  globalThis.v = 2;
  say(() => show(lib.f0.call(undefined, 0.5)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r3.m(2)));
  say(() => show(r3.m(undefined)));
  say(() => show(r4.m(0.5)));
  r4.m = lib.f1;
  say(() => show(r4.m(1)));
  say(() => show(r1.m(0.5)));
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m("q");
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  say(() => show(r0.m(undefined)));
  inst.m = lib.f1;
  say(() => show(inst.m(0.5)));
  r0.m = lib.f2;
  say(() => show(r0.m(1)));
  say(() => [r4, r0].map(z => show(z.m ? z.m(1) : 0)).join());
  globalThis.v = 2;
  say(() => show(lib.f0.call(undefined, undefined)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r0.m(undefined)));
  say(() => show(r1.m(2)));
  say(() => show(r1.m(0.5)));
  globalThis.v = 1;
  say(() => show(lib.f0.call(undefined, 1)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    if (this.n ?? "none") {
      out.push(show(this.w));
    }
    this.next += 2;
    this.next += 2;
    return this.n ?? "none";
  };
  lib.f1 = function (x) {
    return this.next && this.next.v;
  };
  lib.f2 = function (x) {
    return x > 0 ? this.m(x - 1) : 0;
  };
  lib.f3 = function (x) {
    if (this.w) this.w.next = x;
    out.push(show(x > 0 ? this.k(x - 1) : 0));
    return this.w;
  };
  lib.f4 = function (x) {
    this.v += 1;
    return this.v;
  };
  let r0 = {};
  r0.n = 0;
  r0.v = 2;
  r0.s = null;
  r0.m = lib.f1;
  let r1 = {};
  r1.m = lib.f0;
  r1.v = 1;
  r1.n = undefined;
  r1.k = lib.f0;
  function make2(m) {
    return { n: "t", v: null, s: 3.5, m };
  }
  let r2 = make2(lib.f3);
  function make3(m) {
    return { m, w: { v: 5, n: 1 }, next: { v: 5, n: 1 }, v: 0, n: 1, k: lib.f2 };
  }
  let r3 = make3(lib.f4);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => [r2, r2].map(z => show(z.m ? z.m(1) : 0)).join());
  Object.setPrototypeOf(r0, { s: 8, n: 3, v: 6 });
  r1.extra6 = 1;
  say(() => show((0, lib.f0)(0.5)));
  say(() => show(r1.m(1)));
  say(() => [r2, r3].map(z => show(z.m ? z.m(0.5) : 0)).join());
  say(() => show(r0.m(2)));
  r3.m = lib.f3;
  say(() => show(r3.m(0.5)));
  say(() => show(r0.m("q")));
  say(() => show(r3.m(0.5)));
  say(() => show((0, lib.f2)(undefined)));
  say(() => show(r2.m(2)));
  globalThis.v = 1;
  say(() => show(lib.f3.call(undefined, 1)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(lib.f4.call(null, 1)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function (x) {
    let t522 = this.w && this.v.v;
    this.v = this.n;
    return this.next;
  };
  const f1 = function f1Named(x) {
    if (this.w) this.w.w = x;
    out.push(String(this.v));
    return this.n;
  };
  const f2 = function (x) {
    let t831 = this.next;
    this.s += 2;
    return x > 0 ? this.k(x - 1) : 0;
  };
  let r0 = { s: 2, m: f1, k: f1 };
  let r1 = {};
  r1.m = f0;
  r1.n = 3.5;
  r1.v = 3.5;
  r1.s = 1;
  r1.k = f2;
  let r2 = { m: f0, v: 2, n: undefined, k: f1 };
  let r3 = {};
  r3.m = f2;
  r3.w = null;
  r3.next = { v: 5, n: 1 };
  r3.v = 1;
  r3.n = 3.5;
  let r4 = {};
  r4.v = 0;
  r4.w = { v: 5, n: 1 };
  r4.m = f2;
  let r5 = { m: f0, s: 1 };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => [r3, r4].map(z => show(z.m ? z.m(0.5) : 0)).join());
  inst.m = f2;
  say(() => show(inst.m(0.5)));
  say(() => show(f1.call("str", 0.5)));
  say(() => Object.freeze(r3) && 1);
  r1.m = f0;
  say(() => show(r1.m(2)));
  inst.m = f2;
  say(() => show(inst.m(1)));
  say(() => show(r1.m("q")));
  say(() => show(r5.m(0.5)));
  say(() => show(r3.m(1)));
  globalThis.v = 1;
  say(() => show(f2.call(undefined, "q")));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m(1);
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  say(() => show(r0.m(2)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function (x) {
    out.push(String(7 * (this.next ?? "none")));
    out.push(show(this.n && this.n.v));
    this.w += 2;
    return this.n;
  };
  const f1 = function* f1Named(x) {
    this.s += 2;
    yield x > 0 ? this.m(x - 1) : 0;
    if (x > 0 ? this.m(x - 1) : 0) {
      let t475 = this.n && this.w.v;
    }
    yield x > 0 ? this.m(x - 1) : 0;
  };
  const f2 = function f2Named(x) {
    if (this.w) this.w.next = x;
    return this.n && this.w.v;
  };
  const f3 = function f3Named(x) {
    out.push(show(this.v === this.s));
    if (this.n ?? "none") {
      if (this.next) {
        this.n = this.v && this.next.v;
      }
    }
    this.w += 1;
    return x;
  };
  const f4 = function* (x) {
    this.v = x;
    out.push(show(7));
    yield this.v ?? "none";
    for (let i = 0; i < 3; i++) {
      this.v++;
    }
    yield this.s ?? "none";
  };
  let r0 = {};
  r0.m = f0;
  r0.s = "t";
  r0.k = f2;
  let r1 = { v: null, n: 1, m: f4, k: f1 };
  let r2 = {};
  r2.m = f3;
  r2.v = 3.5;
  r2.w = { v: 5, n: 1 };
  r2.k = f3;
  let r3 = {};
  r3.m = f2;
  r3.v = null;
  r3.w = r0;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r1.m("q")));
  inst.m = f0;
  say(() => show(inst.m(1)));
  r0.extra1 = 1;
  say(() => delete r0.n);
  say(() => show(r0.m(0.5)));
  say(() => delete r3.s);
  say(() => show(r0.m(2)));
  say(() => show(r0.m(2)));
  globalThis.v = 1;
  say(() => show(f0.call(undefined, 2)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r2.m("q")));
  Object.setPrototypeOf(r2, { s: 8, n: 3, v: 6 });
  say(() => show(r3.m(undefined)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    return this.v ?? "none";
  };
  lib.f1 = function (x) {
    out.push(String(this.next && this.next.v));
    if (this.w) this.w.next = x;
    return this.v;
  };
  lib.f2 = function (x) {
    this.next += 2;
    return this.w;
  };
  let r0 = {};
  r0.m = lib.f0;
  r0.v = 2;
  r0.n = 2;
  r0.k = lib.f0;
  let r1 = { m: lib.f2, s: undefined };
  let r2 = {};
  r2.m = lib.f1;
  r2.v = 0;
  r2.w = null;
  r2.k = lib.f0;
  function make3(m) {
    return { m, v: 0, w: r1, k: lib.f0 };
  }
  let r3 = make3(lib.f0);
  function make4(m) {
    return { m, v: 0, w: r0 };
  }
  let r4 = make4(lib.f2);
  function make5(m) {
    return { m, s: 2, k: lib.f0 };
  }
  let r5 = make5(lib.f1);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  inst.m = lib.f0;
  say(() => show(inst.m("q")));
  inst.m = lib.f0;
  say(() => show(inst.m(undefined)));
  say(() => show(r0.m("q")));
  say(() => show(lib.f0.call(5, 1)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r4.v));
    try {
      r4.m(0.5);
    } catch (z) {
      break;
    }
  }
  say(() => show(r4));
  say(() => show(r4.m(0.5)));
  Object.defineProperty(r5, "w", {
    get() {
      return 42;
    },
    set(y) {
      out.push("set " + y);
    },
    configurable: true,
  });
  say(() => show(r1.m(0.5)));
  say(() => show(r5.m(2)));
  say(() => show(r0.m("q")));
  inst.m = lib.f0;
  say(() => show(inst.m(2)));
  inst.m = lib.f0;
  say(() => show(inst.m(undefined)));
  globalThis.v = 1;
  say(() => show(lib.f2.call(undefined, undefined)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  Object.setPrototypeOf(r3, { s: 8, n: 3, v: 6 });
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function* (x) {
    yield this.v;
    out.push(show(this.w && this.n.v));
    yield this.v;
  };
  lib.f1 = function (x) {
    this.s = this.v && this.s.v;
    let t914 = null;
    return this.w && this.next.v;
  };
  lib.f2 = function (x) {
    if (this.w) this.w.v = x;
    if (this.s ?? "none") {
      if (this.w) this.w.next = x;
    }
    return (this.n ?? "none") + this.n - (this.next ?? "none");
  };
  lib.f3 = function (x) {
    if (this.w) this.w.w = x;
    return this.n;
  };
  let r0 = { v: "t", n: null, m: lib.f3 };
  let r1 = {};
  r1.m = lib.f0;
  r1.s = 3.5;
  r1.k = lib.f3;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  globalThis.v = 2;
  say(() => show(lib.f2.call(undefined, 2)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  for (let j = 0; j < 200; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(1);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  r0.m = lib.f2;
  say(() => show(r0.m(undefined)));
  say(() => show(r1.m("q")));
  say(() => [r1, r0].map(z => show(z.m ? z.m("q") : 0)).join());
  say(() => show(r1.m(0.5)));
  say(() => show(r0.m(undefined)));
  say(() => show(lib.f3.call([1, 2], 2)));
  say(() => show(r0.m("q")));
  say(() => [r0, r0].map(z => show(z.m ? z.m(0.5) : 0)).join());
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function (x) {
    out.push(String(this.next ?? "none"));
    if (this.w) this.w.w = x;
    out.push(String((this.next ?? "none") < this.s));
    return this.v ?? "none";
  };
  const f1 = function (x) {
    if (this.w) this.w.n = x;
    this.n += 1;
    return x > 0 ? this.m(x - 1) : 0;
  };
  let r0 = { m: f1, n: 0, v: 1, s: 2, k: f1 };
  let r1 = { m: f1, v: 0, n: null };
  let r2 = { n: "t", v: null, s: 2, m: f0, k: f1 };
  let r3 = { m: f1, v: 1, n: null };
  let r4 = { v: "t", w: r0, m: f0, k: f0 };
  let r5 = {};
  r5.m = f1;
  r5.v = "t";
  r5.w = { v: 5, n: 1 };
  r5.k = f1;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  for (let j = 0; j < 40; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m(1);
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  say(() => [r4, r4].map(z => show(z.m ? z.m(0.5) : 0)).join());
  say(() => show(f0.call(r1, undefined)));
  r1.m = f0;
  say(() => show(r1.m(1)));
  say(() => show((0, f0)(1)));
  say(() => [r1, r5].map(z => show(z.m ? z.m(2) : 0)).join());
  r0.extra2 = 1;
  inst.m = f0;
  say(() => show(inst.m("q")));
  say(() => show(r3.m("q")));
  inst.m = f1;
  say(() => show(inst.m(0.5)));
  say(() => show(f1.call(r3, undefined)));
  say(() => show(f0.call(r5, 2)));
  inst.m = f1;
  say(() => show(inst.m("q")));
  say(() => show(r1.m(0.5)));
  Object.defineProperty(r4, "next", {
    get() {
      return 42;
    },
    set(y) {
      out.push("set " + y);
    },
    configurable: true,
  });
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const f0 = function f0Named(x) {
    let t611 = this.next;
    return x;
  };
  const f1 = function* f1Named(x) {
    yield x > 0 ? this.m(x - 1) : 0;
    this.n = this.s && this.next.v;
    yield this.v ?? "none";
  };
  let r0 = { m: f0, w: { v: 5, n: 1 }, next: { v: 5, n: 1 }, v: 1, n: 1, k: f1 };
  function make1(m) {
    return { m, v: 1, n: 1, k: f0 };
  }
  let r1 = make1(f0);
  let r2 = { n: 1, v: 3.5, s: 2, m: f1 };
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  globalThis.v = 2;
  say(() => show(f1.call(undefined, 0.5)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r2.m("q")));
  say(() => show(r1.m(1)));
  say(() => show(r1.m("q")));
  say(() => [r2, r1].map(z => show(z.m ? z.m(0.5) : 0)).join());
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r1.v));
    try {
      r1.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r1));
  say(() => show(r0.m(undefined)));
  say(() => show(r2.m(0.5)));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    if (this.w) this.w.v = x;
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    return this.n ?? "none";
  };
  lib.f1 = function (x) {
    this.v += 1;
    if (this.w) this.w.w = x;
    return this.s ?? "none";
  };
  let r0 = { s: 0, m: lib.f0 };
  let r1 = {};
  r1.m = lib.f1;
  r1.n = "t";
  r1.v = null;
  r1.s = 2;
  r1.k = lib.f0;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => [r1, r0].map(z => show(z.m ? z.m(0.5) : 0)).join());
  say(() => [r0, r1].map(z => show(z.m ? z.m("q") : 0)).join());
  say(() => [r1, r1].map(z => show(z.m ? z.m(undefined) : 0)).join());
  say(() => show((0, lib.f0)(0.5)));
  inst.m = lib.f1;
  say(() => show(inst.m(0.5)));
  say(() => show(r0.m(2)));
  {
    const b = lib.f0.bind(r1);
    say(() => show(b(1)));
  }
  say(() => show(r1.m(0.5)));
  say(() => show(r1.m(0.5)));
  inst.m = lib.f0;
  say(() => show(inst.m(2)));
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function (x) {
    this.n += 1;
    out.push(String(this.next && this.n.v));
    this.v += 1;
    return this.w;
  };
  lib.f1 = function (x) {
    this.w += 1;
    for (let i = 0; i < 3; i++) {
      this.n++;
    }
    out.push(String((this.v && this.n.v) - 0 * (this.v ?? "none")));
    return 1;
  };
  lib.f2 = function (x) {
    return x;
  };
  let r0 = { m: lib.f1, w: { v: 4 }, next: null, v: 0, n: 1 };
  let r1 = { s: 1, m: lib.f0 };
  let r2 = { m: lib.f0, v: "t", w: r1, k: lib.f0 };
  let r3 = {};
  r3.m = lib.f1;
  r3.v = 0;
  r3.w = { v: 5, n: 1 };
  let r4 = {};
  r4.m = lib.f2;
  r4.w = { v: 5, n: 1 };
  r4.next = { v: 5, n: 1 };
  r4.v = "t";
  r4.n = 1;
  r4.k = lib.f2;
  let r5 = {};
  r5.s = 3.5;
  r5.m = lib.f1;
  r5.k = lib.f0;
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  say(() => show(r1.m("q")));
  say(() => [r4, r3].map(z => show(z.m ? z.m(2) : 0)).join());
  say(() => [r4, r0].map(z => show(z.m ? z.m(undefined) : 0)).join());
  say(() => show(r2.m(2)));
  say(() => show(r4.m(1)));
  say(() => show(r5.m(1)));
  say(() => show(r3.m("q")));
  say(() => show(r5.m(undefined)));
  r0.m = lib.f1;
  say(() => show(r0.m(0.5)));
  globalThis.v = 1;
  say(() => show(lib.f2.call(undefined, 1)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  say(() => show(r1.m(undefined)));
  say(() => show((0, lib.f0)("q")));
  say(() => show(r1.m(1)));
  globalThis.v = 1;
  say(() => show(lib.f1.call(undefined, 1)));
  delete globalThis.v;
  delete globalThis.n;
  delete globalThis.w;
  delete globalThis.s;
  delete globalThis.next;
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r4.v));
    try {
      r4.m(2);
    } catch (z) {
      break;
    }
  }
  say(() => show(r4));
  say(() => show(r0));
  say(() => show(r1));
  say(() => show(r2));
  say(() => show(r3));
  say(() => show(r4));
  say(() => show(r5));
  console.log(out.join("\n"));
})();
(function () {
  const out = [];
  function say(f) {
    try {
      out.push(String(f()));
    } catch (x) {
      out.push(x instanceof TypeError ? "TypeError" : String((x && x.message) || x));
    }
  }
  const show = x => {
    if (x === globalThis) return "global";
    const t = typeof x;
    if (t === "object" && x && typeof x.next === "function" && t.next === undefined && x[Symbol.iterator]) {
      const a = [];
      for (const y of x) {
        a.push(show(y));
        if (a.length > 4) break;
      }
      return "[" + a + "]";
    }
    return t === "object" && x
      ? "{" +
          Object.keys(x)
            .filter(k => typeof x[k] !== "function" && typeof x[k] !== "object")
            .map(k => k + ":" + String(x[k])) +
          "}"
      : t === "function"
        ? "function"
        : t + " " + String(x);
  };
  const lib = {};
  lib.f0 = function* (x) {
    for (let i = 0; i < 3; i++) {
      this.v++;
      if (this.n > 100) continue;
    }
    out.push(String(this.n ?? "none"));
    yield x;
    out.push(show(this.s && this.w.v));
    yield this.next ?? "none";
  };
  lib.f1 = function (x) {
    return 0;
  };
  lib.f2 = function (x) {
    if (this.w) this.w.v = x;
    return this.s;
  };
  lib.f3 = function* (x) {
    let t801 = x;
    out.push(String(this.n));
    if (this.s && this.s.v) {
      out.push(String(this.next));
    }
    yield 1.5;
    if (this.w) this.w.next = x;
    yield this.next;
  };
  function make0(m) {
    return { m, w: { v: 4 }, next: null, v: 3.5, n: undefined };
  }
  let r0 = make0(lib.f3);
  function make1(m) {
    return { n: undefined, v: 0, s: "t", m, k: lib.f2 };
  }
  let r1 = make1(lib.f0);
  class C {
    constructor() {
      this.v = 9;
      this.n = 2;
    }
  }
  const inst = new C();
  r1.m = lib.f2;
  say(() => show(r1.m("q")));
  say(() => show(lib.f1.call("str", 2)));
  say(() => [r1, r1].map(z => show(z.m ? z.m(2) : 0)).join());
  say(() => show(r0.m(0.5)));
  for (let j = 0; j < 3; j++) {
    if (j == 7) out.push(show(r0.v));
    try {
      r0.m("q");
    } catch (z) {
      break;
    }
  }
  say(() => show(r0));
  say(() => [r0, r1].map(z => show(z.m ? z.m(1) : 0)).join());
  say(() => show(lib.f2.call(5, 2)));
  say(() => show(r1.m(0.5)));
  inst.m = lib.f2;
  say(() => show(inst.m(0.5)));
  say(() => [r1, r0].map(z => show(z.m ? z.m(1) : 0)).join());
  say(() => show(r0));
  say(() => show(r1));
  console.log(out.join("\n"));
})();
