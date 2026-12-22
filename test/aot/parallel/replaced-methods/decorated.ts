// @ts-nocheck
// Decorators that keep, wrap, replace, throw and answer nonsense, on every kind of member, in loops.
const show = (label, f) => {
  let r;
  try {
    r = f();
  } catch (e) {
    r = `${e?.name}: ${e?.message}`.slice(0, 90);
  }
  console.log(label, r);
};
const loop = (o, name = "m") => {
  let s = 0;
  for (let i = 0; i < 300; i++) s += o[name](i & 3);
  return s;
};
const loopM = o => {
  let s = 0;
  for (let i = 0; i < 300; i++) s += o.m(i & 3);
  return s;
};
const keep = (f, c) => {};
const same = (f, c) => f;
const wrap = (f, c) =>
  function (n) {
    return f.call(this, n) + 100;
  };
const plus = k => (f, c) =>
  function (n) {
    return f.call(this, n) + k;
  };
const other = (f, c) =>
  function (n) {
    return n * 7;
  };
const arrow = (f, c) => n => n - 1;
const bad = (f, c) => 5;
const throws = (f, c) => {
  throw new RangeError("decorator " + c.name);
};
show("kinds", () => {
  class A {
    k = 2;
    @keep a(n) {
      return n + this.k;
    }
    @same b(n) {
      return n + this.k;
    }
    @wrap c(n) {
      return n + this.k;
    }
    @plus(5) d(n) {
      return n + this.k;
    }
    @plus(1) @wrap @plus(3) e(n) {
      return n + this.k;
    }
    @other f(n) {
      return n;
    }
    @arrow g(n) {
      return n;
    }
  }
  const a = new A();
  return "abcdefg"
    .split("")
    .map(x => loop(a, x))
    .join(" ");
});
show("wrapped", () => {
  class A {
    k = 2;
    @wrap m(n) {
      return n + this.k;
    }
  }
  const a = new A();
  let s = [loopM(a)];
  const f = A.prototype.m;
  A.prototype.m = function (n) {
    return f.call(this, n) + 1;
  };
  s.push(loopM(a));
  return s.join(" ");
});
show("heir", () => {
  class A {
    k = 2;
    @wrap m(n) {
      return n + this.k;
    }
  }
  class B extends A {
    @plus(1) m(n) {
      return super.m(n) + 1;
    }
  }
  return [loopM(new A()), loopM(new B())].join(" ");
});
show("nonsense", () => {
  class A {
    @bad m(n) {
      return n;
    }
  }
  return loopM(new A());
});
show("throws", () => {
  class A {
    @throws m(n) {
      return n;
    }
  }
  return loopM(new A());
});
show("static", () => {
  class A {
    static k = 3;
    @wrap static m(n) {
      return n + this.k;
    }
  }
  return loopM(A);
});
show("private", () => {
  class A {
    #k = 3;
    @wrap #p(n) {
      return n + this.#k;
    }
    m(n) {
      return this.#p(n);
    }
  }
  return loopM(new A());
});
show("getter", () => {
  const g = (f, c) =>
    function () {
      return f.call(this) + 1;
    };
  class A {
    k = 2;
    @g get x() {
      return this.k;
    }
    m(n) {
      return this.x + n;
    }
  }
  return loopM(new A());
});
show("setter", () => {
  const st = (f, c) =>
    function (v) {
      f.call(this, v * 2);
    };
  class A {
    k = 2;
    @st set x(v) {
      this.k = v;
    }
    m(n) {
      this.x = n;
      return this.k;
    }
  }
  return loopM(new A());
});
show("field", () => {
  const init = (f, c) => v => v + 1;
  class A {
    @init k = 2;
    @keep j = 3;
    @init @init static z = 4;
    m(n) {
      return this.k + this.j + n + A.z;
    }
  }
  return loopM(new A());
});
show("field this", () => {
  const init = (f, c) =>
    function (v) {
      return this.q + v;
    };
  class A {
    q = 10;
    @init k = 2;
    m(n) {
      return this.k + n;
    }
  }
  return loopM(new A());
});
show("field unset", () => {
  const init = (f, c) => v => (v === undefined ? 9 : 1);
  class A {
    @init k;
    m(n) {
      return this.k + n;
    }
  }
  return loopM(new A());
});
show("private field", () => {
  const init = (f, c) => v => v + 1;
  class A {
    @init #k = 2;
    m(n) {
      return this.#k + n;
    }
  }
  return loopM(new A());
});
show("accessor", () => {
  const ac = (t, c) => ({
    get() {
      return t.get.call(this) + 1;
    },
    set(v) {
      t.set.call(this, v * 2);
    },
    init: v => v + 5,
  });
  class A {
    @ac accessor k = 2;
    m(n) {
      const r = this.k;
      this.k = n;
      return r;
    }
  }
  return loopM(new A());
});
show("class keep", () => {
  const d = (C, c) => {};
  @d
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  return [loopM(new A()), A.name, new A() instanceof A].join(" ");
});
show("class same", () => {
  const d = (C, c) => C;
  @d
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  return loopM(new A());
});
show("class heir", () => {
  const d = (C, c) =>
    class extends C {
      z = 1;
      m(n) {
        return super.m(n) + this.z;
      }
    };
  @d
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  return [loopM(new A()), new A().z].join(" ");
});
show("class other", () => {
  const d = (C, c) =>
    class Other {
      m(n) {
        return n * 3;
      }
    };
  @d
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
    self() {
      return A;
    }
  }
  return [loopM(new A()), A.name].join(" ");
});
show("class function", () => {
  const d = (C, c) =>
    function (z) {
      return Reflect.construct(C, [z], new.target);
    };
  @d
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  return loopM(new A());
});
show("class nonsense", () => {
  const d = (C, c) => 5;
  @d
  class A {
    m(n) {
      return n;
    }
  }
  return loopM(new A());
});
show("class initializer", () => {
  const d = (C, c) => {
    c.addInitializer(function () {
      this.q = 4;
    });
  };
  @d
  class A {
    k = 2;
    m(n) {
      return n + this.k + A.q;
    }
  }
  return loopM(new A());
});
show("method initializer", () => {
  const d = (f, c) => {
    c.addInitializer(function () {
      this[c.name] = f.bind(this);
    });
  };
  class A {
    k = 2;
    @d m(n) {
      return n + this.k;
    }
  }
  const a = new A(),
    f = a.m;
  let s = 0;
  for (let i = 0; i < 300; i++) s += f(i & 3);
  return s + " " + loopM(a);
});
show("made in loop", () => {
  let s = 0;
  for (let j = 0; j < 4; j++) {
    class A {
      k = j;
      @plus(j * 10) m(n) {
        return n + this.k;
      }
      @keep f = j;
    }
    s += loopM(new A()) + new A().f;
  }
  return s;
});
show("new in loop", () => {
  const init = (f, c) => v => v + 1;
  class A {
    @init k = 2;
    @keep j = 1;
    constructor(z) {
      this.z = z;
    }
  }
  let s = 0;
  for (let i = 0; i < 300; i++) s += new A(i).k + new A(i).z + new A(i).j;
  return s;
});
show("new of kept class", () => {
  const d = (C, c) => {};
  @d
  class A {
    k = 2;
    constructor(z) {
      this.z = z;
    }
    m(n) {
      return n + this.k + this.z;
    }
  }
  let s = 0;
  for (let i = 0; i < 300; i++) s += new A(i).m(i & 3);
  return s;
});
show("new of heir class", () => {
  const d = (C, c) =>
    class extends C {
      m(n) {
        return super.m(n) + 1;
      }
    };
  @d
  class A {
    k = 2;
    constructor(z) {
      this.z = z;
    }
    m(n) {
      return n + this.k + this.z;
    }
  }
  let s = 0;
  for (let i = 0; i < 300; i++) s += new A(i).m(i & 3);
  return s;
});
show("initializer throws", () => {
  const d = (f, c) => v => {
    throw new RangeError("init " + c.name);
  };
  class A {
    @d k = 2;
  }
  return new A();
});
show("pushes later", () => {
  let add;
  const d = (f, c) => {
    add = c.addInitializer;
  };
  class A {
    @d k = 2;
  }
  try {
    add(() => {});
  } catch (e) {
    return e.message;
  }
  return new A().k;
});
show("metadata", () => {
  const d = (f, c) => {
    c.metadata && (c.metadata[c.name] = c.kind);
  };
  class A {
    @d m(n) {
      return n;
    }
    @d k = 1;
  }
  return JSON.stringify(A[Symbol.metadata ?? Symbol.for("Symbol.metadata")] ?? null);
});
export {};
