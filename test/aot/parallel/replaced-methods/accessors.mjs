// Accessors of classes that the program replaces in every way, read and stored in loops of their own.
const show = (label, f) => {
  let r;
  try {
    r = f();
  } catch (e) {
    r = `${e?.name}: ${e?.message}`.slice(0, 90);
  }
  console.log(label, typeof r === "object" ? JSON.stringify(r) : String(r).slice(0, 70));
};
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("declared" + " read before", run);
  show("change", () => {});
  show("declared" + " read", run);
  a = new A();
  show("declared" + " read new", run);
}
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("declared" + " store before", run);
  show("change", () => {});
  show("declared" + " store", run);
  a = new A();
  show("declared" + " store new", run);
}
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("declared" + " both before", run);
  show("change", () => {});
  show("declared" + " both", run);
  a = new A();
  show("declared" + " both new", run);
}
function f0() {
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("declared" + " in a function", f0);
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("getter" + " read before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        return this.k + 10;
      },
      configurable: true,
    });
  });
  show("getter" + " read", run);
  a = new A();
  show("getter" + " read new", run);
}
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("getter" + " store before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        return this.k + 10;
      },
      configurable: true,
    });
  });
  show("getter" + " store", run);
  a = new A();
  show("getter" + " store new", run);
}
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("getter" + " both before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        return this.k + 10;
      },
      configurable: true,
    });
  });
  show("getter" + " both", run);
  a = new A();
  show("getter" + " both new", run);
}
function f1() {
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.defineProperty(A.prototype, "m", {
    get() {
      return this.k + 10;
    },
    configurable: true,
  });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("getter" + " in a function", f1);
{
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("both" + " read before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        return this.k + 10;
      },
      set(v) {
        this.k = v * 2;
      },
      configurable: true,
    });
  });
  show("both" + " read", run);
  a = new A();
  show("both" + " read new", run);
}
{
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("both" + " store before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        return this.k + 10;
      },
      set(v) {
        this.k = v * 2;
      },
      configurable: true,
    });
  });
  show("both" + " store", run);
  a = new A();
  show("both" + " store new", run);
}
{
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("both" + " both before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        return this.k + 10;
      },
      set(v) {
        this.k = v * 2;
      },
      configurable: true,
    });
  });
  show("both" + " both", run);
  a = new A();
  show("both" + " both new", run);
}
function f2() {
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.defineProperty(A.prototype, "m", {
    get() {
      return this.k + 10;
    },
    set(v) {
      this.k = v * 2;
    },
    configurable: true,
  });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("both" + " in a function", f2);
{
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("setter" + " read before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      set(v) {
        this.k = v * 2;
      },
      configurable: true,
    });
  });
  show("setter" + " read", run);
  a = new A();
  show("setter" + " read new", run);
}
{
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("setter" + " store before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      set(v) {
        this.k = v * 2;
      },
      configurable: true,
    });
  });
  show("setter" + " store", run);
  a = new A();
  show("setter" + " store new", run);
}
{
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("setter" + " both before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      set(v) {
        this.k = v * 2;
      },
      configurable: true,
    });
  });
  show("setter" + " both", run);
  a = new A();
  show("setter" + " both new", run);
}
function f3() {
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.defineProperty(A.prototype, "m", {
    set(v) {
      this.k = v * 2;
    },
    configurable: true,
  });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("setter" + " in a function", f3);
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("value" + " read before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", { value: 77, writable: true, configurable: true });
  });
  show("value" + " read", run);
  a = new A();
  show("value" + " read new", run);
}
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("value" + " store before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", { value: 77, writable: true, configurable: true });
  });
  show("value" + " store", run);
  a = new A();
  show("value" + " store new", run);
}
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("value" + " both before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", { value: 77, writable: true, configurable: true });
  });
  show("value" + " both", run);
  a = new A();
  show("value" + " both new", run);
}
function f4() {
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.defineProperty(A.prototype, "m", { value: 77, writable: true, configurable: true });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("value" + " in a function", f4);
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("read only" + " read before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", { value: 77, configurable: true });
  });
  show("read only" + " read", run);
  a = new A();
  show("read only" + " read new", run);
}
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("read only" + " store before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", { value: 77, configurable: true });
  });
  show("read only" + " store", run);
  a = new A();
  show("read only" + " store new", run);
}
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("read only" + " both before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", { value: 77, configurable: true });
  });
  show("read only" + " both", run);
  a = new A();
  show("read only" + " both new", run);
}
function f5() {
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.defineProperty(A.prototype, "m", { value: 77, configurable: true });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("read only" + " in a function", f5);
{
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("deleted" + " read before", run);
  show("change", () => {
    delete A.prototype.m;
  });
  show("deleted" + " read", run);
  a = new A();
  show("deleted" + " read new", run);
}
{
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("deleted" + " store before", run);
  show("change", () => {
    delete A.prototype.m;
  });
  show("deleted" + " store", run);
  a = new A();
  show("deleted" + " store new", run);
}
{
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("deleted" + " both before", run);
  show("change", () => {
    delete A.prototype.m;
  });
  show("deleted" + " both", run);
  a = new A();
  show("deleted" + " both new", run);
}
function f6() {
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  delete A.prototype.m;
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("deleted" + " in a function", f6);
{
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("own" + " read before", run);
  show("change", () => {
    Object.defineProperty(a, "m", { value: 5, writable: true });
  });
  show("own" + " read", run);
  a = new A();
  show("own" + " read new", run);
}
{
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("own" + " store before", run);
  show("change", () => {
    Object.defineProperty(a, "m", { value: 5, writable: true });
  });
  show("own" + " store", run);
  a = new A();
  show("own" + " store new", run);
}
{
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("own" + " both before", run);
  show("change", () => {
    Object.defineProperty(a, "m", { value: 5, writable: true });
  });
  show("own" + " both", run);
  a = new A();
  show("own" + " both new", run);
}
function f7() {
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.defineProperty(a, "m", { value: 5, writable: true });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("own" + " in a function", f7);
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("own getter" + " read before", run);
  show("change", () => {
    Object.defineProperty(a, "m", {
      get() {
        return 6;
      },
    });
  });
  show("own getter" + " read", run);
  a = new A();
  show("own getter" + " read new", run);
}
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("own getter" + " store before", run);
  show("change", () => {
    Object.defineProperty(a, "m", {
      get() {
        return 6;
      },
    });
  });
  show("own getter" + " store", run);
  a = new A();
  show("own getter" + " store new", run);
}
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("own getter" + " both before", run);
  show("change", () => {
    Object.defineProperty(a, "m", {
      get() {
        return 6;
      },
    });
  });
  show("own getter" + " both", run);
  a = new A();
  show("own getter" + " both new", run);
}
function f8() {
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.defineProperty(a, "m", {
    get() {
      return 6;
    },
  });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("own getter" + " in a function", f8);
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("old way" + " read before", run);
  show("change", () => {
    A.prototype.__defineGetter__("m", function () {
      return this.k + 20;
    });
  });
  show("old way" + " read", run);
  a = new A();
  show("old way" + " read new", run);
}
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("old way" + " store before", run);
  show("change", () => {
    A.prototype.__defineGetter__("m", function () {
      return this.k + 20;
    });
  });
  show("old way" + " store", run);
  a = new A();
  show("old way" + " store new", run);
}
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("old way" + " both before", run);
  show("change", () => {
    A.prototype.__defineGetter__("m", function () {
      return this.k + 20;
    });
  });
  show("old way" + " both", run);
  a = new A();
  show("old way" + " both new", run);
}
function f9() {
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  A.prototype.__defineGetter__("m", function () {
    return this.k + 20;
  });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("old way" + " in a function", f9);
{
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("wrapped" + " read before", run);
  show("change", () => {
    const d = Object.getOwnPropertyDescriptor(A.prototype, "m");
    Object.defineProperty(A.prototype, "m", {
      get() {
        return d.get.call(this) + 100;
      },
      set(v) {
        d.set.call(this, v + 1);
      },
    });
  });
  show("wrapped" + " read", run);
  a = new A();
  show("wrapped" + " read new", run);
}
{
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("wrapped" + " store before", run);
  show("change", () => {
    const d = Object.getOwnPropertyDescriptor(A.prototype, "m");
    Object.defineProperty(A.prototype, "m", {
      get() {
        return d.get.call(this) + 100;
      },
      set(v) {
        d.set.call(this, v + 1);
      },
    });
  });
  show("wrapped" + " store", run);
  a = new A();
  show("wrapped" + " store new", run);
}
{
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("wrapped" + " both before", run);
  show("change", () => {
    const d = Object.getOwnPropertyDescriptor(A.prototype, "m");
    Object.defineProperty(A.prototype, "m", {
      get() {
        return d.get.call(this) + 100;
      },
      set(v) {
        d.set.call(this, v + 1);
      },
    });
  });
  show("wrapped" + " both", run);
  a = new A();
  show("wrapped" + " both new", run);
}
function f10() {
  class A {
    k = 2;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const d = Object.getOwnPropertyDescriptor(A.prototype, "m");
  Object.defineProperty(A.prototype, "m", {
    get() {
      return d.get.call(this) + 100;
    },
    set(v) {
      d.set.call(this, v + 1);
    },
  });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("wrapped" + " in a function", f10);
{
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("throws" + " read before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        throw new RangeError("no");
      },
      configurable: true,
    });
  });
  show("throws" + " read", run);
  a = new A();
  show("throws" + " read new", run);
}
{
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("throws" + " store before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        throw new RangeError("no");
      },
      configurable: true,
    });
  });
  show("throws" + " store", run);
  a = new A();
  show("throws" + " store new", run);
}
{
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("throws" + " both before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        throw new RangeError("no");
      },
      configurable: true,
    });
  });
  show("throws" + " both", run);
  a = new A();
  show("throws" + " both new", run);
}
function f11() {
  class A {
    k = 3;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.defineProperty(A.prototype, "m", {
    get() {
      throw new RangeError("no");
    },
    configurable: true,
  });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("throws" + " in a function", f11);
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("relinked" + " read before", run);
  show("change", () => {
    Object.setPrototypeOf(a, {
      get m() {
        return 8;
      },
    });
  });
  show("relinked" + " read", run);
  a = new A();
  show("relinked" + " read new", run);
}
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("relinked" + " store before", run);
  show("change", () => {
    Object.setPrototypeOf(a, {
      get m() {
        return 8;
      },
    });
  });
  show("relinked" + " store", run);
  a = new A();
  show("relinked" + " store new", run);
}
{
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("relinked" + " both before", run);
  show("change", () => {
    Object.setPrototypeOf(a, {
      get m() {
        return 8;
      },
    });
  });
  show("relinked" + " both", run);
  a = new A();
  show("relinked" + " both new", run);
}
function f12() {
  class A {
    k = 0;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.setPrototypeOf(a, {
    get m() {
      return 8;
    },
  });
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("relinked" + " in a function", f12);
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      s += a.m;
    }
    return s;
  };
  show("frozen" + " read before", run);
  show("change", () => {
    Object.freeze(a);
  });
  show("frozen" + " read", run);
  a = new A();
  show("frozen" + " read new", run);
}
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m = i & 3;
      s += a.k;
    }
    return s;
  };
  show("frozen" + " store before", run);
  show("change", () => {
    Object.freeze(a);
  });
  show("frozen" + " store", run);
  a = new A();
  show("frozen" + " store new", run);
}
{
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 150; i++) {
      a.m += 1;
      s = (s + a.m) % 1e6;
    }
    return s;
  };
  show("frozen" + " both before", run);
  show("change", () => {
    Object.freeze(a);
  });
  show("frozen" + " both", run);
  a = new A();
  show("frozen" + " both new", run);
}
function f13() {
  class A {
    k = 1;
    get m() {
      return this.k;
    }
    set m(v) {
      this.k = v;
    }
  }
  let a = new A();
  Object.freeze(a);
  let s = 0;
  for (let i = 0; i < 150; i++) {
    a.m = i & 7;
    s += a.m;
  }
  return s;
}
show("frozen" + " in a function", f13);
