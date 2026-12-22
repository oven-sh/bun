// A method of a class that the program replaces, wraps, removes and lays anew, before and behind its first object, in loops: no call may enter another function than plain Bun's.
const show = (label, f) => {
  let r;
  try {
    r = f();
  } catch (e) {
    r = `${e?.name}: ${e?.message}`.slice(0, 90);
  }
  console.log(label, r);
};
const loop = (o, other) => {
  let s = 0;
  for (let i = 0; i < 300; i++) {
    const c = i % 7 === 6 && other !== undefined ? other : o;
    s += c.m(i & 3);
  }
  return s;
};
class A {
  k = 2;
  m(n) {
    return n + this.k;
  }
}
const a0 = new A();
show("declared", () => loop(a0));
const declared = A.prototype.m;
A.prototype.m = function (n) {
  return n * 10 + this.k;
};
const a1 = new A();
show("replaced", () => [loop(a0), loop(a1), loop(a0, a1)].join(" "));
const replaced = A.prototype.m;
const wrapped = (A.prototype.m = function (n) {
  return replaced.call(this, n) + 1000;
});
show("wrapped", () => [loop(a0), loop(a1), loop(a1, new A())].join(" "));
A.prototype.m = declared;
show("restored", () => [loop(a0), loop(a1)].join(" "));
A.prototype.m = replaced;
show("replaced again", () => loop(a0));
delete A.prototype.m;
show("deleted", () => loop(a0));
A.prototype.m = n => n + 5;
show("arrow", () => loop(a0));
Object.defineProperty(A.prototype, "m", {
  get() {
    return declared;
  },
  configurable: true,
});
show("getter of the declared", () => loop(a0));
Object.defineProperty(A.prototype, "m", {
  get() {
    return this === a0 ? declared : replaced;
  },
  configurable: true,
});
show("getter of two", () => [loop(a0), loop(a1), loop(a0, a1)].join(" "));
Object.defineProperty(A.prototype, "m", { value: declared, writable: true, configurable: true });
show("declared by descriptor", () => loop(a0));
A.prototype.m = 5;
show("number", () => loop(a0));
A.prototype.m = null;
show("null", () => loop(a0));
A.prototype.m = class {};
show("class", () => loop(a0));
A.prototype.m = Math.max;
show("builtin", () => loop(a0));
A.prototype.m = declared.bind({ k: 100 });
show("bound", () => loop(a0));
A.prototype.m = new Proxy(declared, { apply: (t, self, args) => t.apply(self, args) + 7 });
show("proxy", () => loop(a0));
A.prototype.m = async function (n) {
  return n;
};
show("async", () => loop(a0).slice(0, 20));
A.prototype.m = replaced;
class B extends A {
  m(n) {
    return super.m(n) + 1;
  }
}
const b0 = new B();
show("heir", () => [loop(b0), loop(a0, b0)].join(" "));
B.prototype.m = function (n) {
  return A.prototype.m.call(this, n) + 2;
};
show("heir replaced", () => [loop(b0), loop(a0, b0)].join(" "));
delete B.prototype.m;
show("heir deleted", () => loop(b0));
Object.setPrototypeOf(B.prototype, {
  m(n) {
    return n + 300;
  },
});
show("heir relinked", () => [loop(b0), loop(a0, b0)].join(" "));
const own = new A();
own.m = replaced;
show("own replaced", () => [loop(own), loop(a0, own)].join(" "));
own.m = declared;
show("own declared", () => [loop(own), loop(a0, own)].join(" "));
show("in the loop", () => {
  let s = 0;
  for (let i = 0; i < 300; i++) {
    if (i === 100) A.prototype.m = declared;
    if (i === 200) A.prototype.m = replaced;
    s += a0.m(i & 3);
  }
  return s;
});
show("in the call", () => {
  class C {
    k = 1;
    m(n) {
      if (n === 3)
        C.prototype.m = function (n) {
          return n * 100;
        };
      return n + this.k;
    }
  }
  const c = new C();
  let s = 0;
  for (let i = 0; i < 300; i++) s += c.m(i & 3);
  return s;
});
show("argument replaces", () => {
  class C {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  const c = new C();
  let s = 0;
  const f = i => {
    if (i === 150)
      C.prototype.m = function (n) {
        return n * 100;
      };
    return i & 3;
  };
  for (let i = 0; i < 300; i++) s += c.m(f(i));
  return s;
});
show("per object closures", () => {
  const make = k =>
    function (n) {
      return n + k;
    };
  class C {
    m(n) {
      return n;
    }
  }
  let s = 0;
  const c = new C();
  for (let j = 0; j < 4; j++) {
    C.prototype.m = make(j * 1000);
    for (let i = 0; i < 100; i++) s += c.m(i & 3);
  }
  return s;
});
show("this and arguments", () => {
  class C {
    m(...r) {
      return [this === c, r.length].join();
    }
  }
  C.prototype.m = function () {
    return [this === c, arguments.length, new.target === undefined].join();
  };
  const c = new C();
  let s = "";
  for (let i = 0; i < 300; i++) s = c.m(1, 2, i) + c.m();
  return s;
});
show("throws", () => {
  class C {
    m(n) {
      return n;
    }
  }
  C.prototype.m = function m2(n) {
    if (n === 2) throw new RangeError("at " + n);
    return n;
  };
  const c = new C();
  let s = 0;
  for (let i = 0; i < 300; i++) {
    try {
      s += c.m(i & 3);
    } catch (e) {
      s += e.message.length;
    }
  }
  return s;
});
show("default and rest", () => {
  class C {
    m(a, b = 5, ...r) {
      return a + b + r.length;
    }
  }
  C.prototype.m = function (a, b = 7, ...r) {
    return a * b - r.length;
  };
  const c = new C();
  let s = 0;
  for (let i = 0; i < 300; i++) s += c.m(i) + c.m(i, 2) + c.m(i, 2, 3, 4);
  return s;
});
show("generator", () => {
  class C {
    m(n) {
      return [n];
    }
  }
  C.prototype.m = function* (n) {
    yield n;
    yield n + 1;
  };
  const c = new C();
  let s = 0;
  for (let i = 0; i < 300; i++) for (const x of c.m(i & 3)) s += x;
  return s;
});
show("primitive receiver", () => {
  class C {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  C.prototype.m = function (n) {
    "use strict";
    return n + (this?.k ?? 50);
  };
  const c = new C();
  const os = [c, { m: C.prototype.m, k: 9 }, Object.assign(Object(3), { m: C.prototype.m })];
  let s = 0;
  for (let i = 0; i < 300; i++) s += os[i % 3].m(i & 3);
  return s;
});
show("twice evaluated", () => {
  const make = f =>
    class {
      k = 3;
      m(n) {
        return f(n) + this.k;
      }
    };
  const X = make(n => n + 1),
    Y = make(n => n * 2);
  const x = new X(),
    y = new Y();
  let s = [loop(x), loop(y), loop(x, y)];
  X.prototype.m = function (n) {
    return n - this.k;
  };
  s.push(loop(x), loop(y), loop(x, y));
  return s.join(" ");
});
show("mixin heirs", () => {
  const M = P =>
    class extends P {
      hi(n) {
        return n + this.z;
      }
    };
  class P0 {
    z = 1;
  }
  class P1 {
    z = 2;
    hi(n) {
      return n;
    }
  }
  class X extends M(P0) {
    m(n) {
      return this.hi(n) + 10;
    }
  }
  class Y extends M(P1) {
    m(n) {
      return this.hi(n) + 20;
    }
  }
  const x = new X(),
    y = new Y();
  let s = [loop(x), loop(y), loop(x, y)];
  Object.getPrototypeOf(X.prototype).hi = function (n) {
    return n * 5;
  };
  s.push(loop(x), loop(y));
  X.prototype.m = Y.prototype.m;
  s.push(loop(x), loop(x, y));
  return s.join(" ");
});
