// Static methods and fields that the program replaces in every way, called in loops of their own.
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
    static k = 0;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("declared" + " before", run);
  show("change", () => {});
  show("declared", run);
}
class A0 {
  static k = 0;
  static m(n) {
    return n + this.k;
  }
}
class B0 extends A0 {
  static k = 9;
}
function r0() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A0.m(i & 3) + B0.m(i & 1);
  return s;
}
show("declared" + " of the module", r0);
show("change", () => {});
show("declared" + " of the module", r0);
{
  class A {
    static k = 1;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("assigned" + " before", run);
  show("change", () => {
    A.m = function (n) {
      return n * 10 + this.k;
    };
  });
  show("assigned", run);
}
class A1 {
  static k = 1;
  static m(n) {
    return n + this.k;
  }
}
class B1 extends A1 {
  static k = 9;
}
function r1() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A1.m(i & 3) + B1.m(i & 1);
  return s;
}
show("assigned" + " of the module", r1);
show("change", () => {
  A1.m = function (n) {
    return n * 10 + this.k;
  };
});
show("assigned" + " of the module", r1);
{
  class A {
    static k = 2;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("wrapped" + " before", run);
  show("change", () => {
    const f = A.m;
    A.m = function (n) {
      return f.call(this, n) + 100;
    };
  });
  show("wrapped", run);
}
class A2 {
  static k = 2;
  static m(n) {
    return n + this.k;
  }
}
class B2 extends A2 {
  static k = 9;
}
function r2() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A2.m(i & 3) + B2.m(i & 1);
  return s;
}
show("wrapped" + " of the module", r2);
show("change", () => {
  const f = A2.m;
  A2.m = function (n) {
    return f.call(this, n) + 100;
  };
});
show("wrapped" + " of the module", r2);
{
  class A {
    static k = 3;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("arrow" + " before", run);
  show("change", () => {
    A.m = n => n - 1;
  });
  show("arrow", run);
}
class A3 {
  static k = 3;
  static m(n) {
    return n + this.k;
  }
}
class B3 extends A3 {
  static k = 9;
}
function r3() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A3.m(i & 3) + B3.m(i & 1);
  return s;
}
show("arrow" + " of the module", r3);
show("change", () => {
  A3.m = n => n - 1;
});
show("arrow" + " of the module", r3);
{
  class A {
    static k = 0;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("twice" + " before", run);
  show("change", () => {
    A.m = function (n) {
      return 1;
    };
    A.m = function (n) {
      return n * 2 + this.k;
    };
  });
  show("twice", run);
}
class A4 {
  static k = 0;
  static m(n) {
    return n + this.k;
  }
}
class B4 extends A4 {
  static k = 9;
}
function r4() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A4.m(i & 3) + B4.m(i & 1);
  return s;
}
show("twice" + " of the module", r4);
show("change", () => {
  A4.m = function (n) {
    return 1;
  };
  A4.m = function (n) {
    return n * 2 + this.k;
  };
});
show("twice" + " of the module", r4);
{
  class A {
    static k = 1;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("deleted" + " before", run);
  show("change", () => {
    delete A.m;
  });
  show("deleted", run);
}
class A5 {
  static k = 1;
  static m(n) {
    return n + this.k;
  }
}
class B5 extends A5 {
  static k = 9;
}
function r5() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A5.m(i & 3) + B5.m(i & 1);
  return s;
}
show("deleted" + " of the module", r5);
show("change", () => {
  delete A5.m;
});
show("deleted" + " of the module", r5);
{
  class A {
    static k = 2;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("null" + " before", run);
  show("change", () => {
    A.m = null;
  });
  show("null", run);
}
class A6 {
  static k = 2;
  static m(n) {
    return n + this.k;
  }
}
class B6 extends A6 {
  static k = 9;
}
function r6() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A6.m(i & 3) + B6.m(i & 1);
  return s;
}
show("null" + " of the module", r6);
show("change", () => {
  A6.m = null;
});
show("null" + " of the module", r6);
{
  class A {
    static k = 3;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("getter" + " before", run);
  show("change", () => {
    Object.defineProperty(A, "m", {
      get() {
        return n => n + 60;
      },
    });
  });
  show("getter", run);
}
class A7 {
  static k = 3;
  static m(n) {
    return n + this.k;
  }
}
class B7 extends A7 {
  static k = 9;
}
function r7() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A7.m(i & 3) + B7.m(i & 1);
  return s;
}
show("getter" + " of the module", r7);
show("change", () => {
  Object.defineProperty(A7, "m", {
    get() {
      return n => n + 60;
    },
  });
});
show("getter" + " of the module", r7);
{
  class A {
    static k = 0;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("descriptor" + " before", run);
  show("change", () => {
    Object.defineProperty(A, "m", {
      value: function (n) {
        return n * 7;
      },
    });
  });
  show("descriptor", run);
}
class A8 {
  static k = 0;
  static m(n) {
    return n + this.k;
  }
}
class B8 extends A8 {
  static k = 9;
}
function r8() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A8.m(i & 3) + B8.m(i & 1);
  return s;
}
show("descriptor" + " of the module", r8);
show("change", () => {
  Object.defineProperty(A8, "m", {
    value: function (n) {
      return n * 7;
    },
  });
});
show("descriptor" + " of the module", r8);
{
  class A {
    static k = 1;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("bound" + " before", run);
  show("change", () => {
    A.m = A.m.bind({ k: 40 });
  });
  show("bound", run);
}
class A9 {
  static k = 1;
  static m(n) {
    return n + this.k;
  }
}
class B9 extends A9 {
  static k = 9;
}
function r9() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A9.m(i & 3) + B9.m(i & 1);
  return s;
}
show("bound" + " of the module", r9);
show("change", () => {
  A9.m = A9.m.bind({ k: 40 });
});
show("bound" + " of the module", r9);
{
  class A {
    static k = 2;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("builtin" + " before", run);
  show("change", () => {
    A.m = Math.max;
  });
  show("builtin", run);
}
class A10 {
  static k = 2;
  static m(n) {
    return n + this.k;
  }
}
class B10 extends A10 {
  static k = 9;
}
function r10() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A10.m(i & 3) + B10.m(i & 1);
  return s;
}
show("builtin" + " of the module", r10);
show("change", () => {
  A10.m = Math.max;
});
show("builtin" + " of the module", r10);
{
  class A {
    static k = 3;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("frozen" + " before", run);
  show("change", () => {
    Object.freeze(A);
  });
  show("frozen", run);
}
class A11 {
  static k = 3;
  static m(n) {
    return n + this.k;
  }
}
class B11 extends A11 {
  static k = 9;
}
function r11() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A11.m(i & 3) + B11.m(i & 1);
  return s;
}
show("frozen" + " of the module", r11);
show("change", () => {
  Object.freeze(A11);
});
show("frozen" + " of the module", r11);
{
  class A {
    static k = 0;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("extra" + " before", run);
  show("change", () => {
    A.q = 1;
    A.m = function (n) {
      return n * 3 + this.k;
    };
  });
  show("extra", run);
}
class A12 {
  static k = 0;
  static m(n) {
    return n + this.k;
  }
}
class B12 extends A12 {
  static k = 9;
}
function r12() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A12.m(i & 3) + B12.m(i & 1);
  return s;
}
show("extra" + " of the module", r12);
show("change", () => {
  A12.q = 1;
  A12.m = function (n) {
    return n * 3 + this.k;
  };
});
show("extra" + " of the module", r12);
{
  class A {
    static k = 1;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("computed" + " before", run);
  show("change", () => {
    A["m" + ""] = function (n) {
      return n * 4;
    };
  });
  show("computed", run);
}
class A13 {
  static k = 1;
  static m(n) {
    return n + this.k;
  }
}
class B13 extends A13 {
  static k = 9;
}
function r13() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A13.m(i & 3) + B13.m(i & 1);
  return s;
}
show("computed" + " of the module", r13);
show("change", () => {
  A13["m" + ""] = function (n) {
    return n * 4;
  };
});
show("computed" + " of the module", r13);
{
  class A {
    static k = 2;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("late" + " before", run);
  show("change", () => {
    A[["m"].join("")] = function (n) {
      return n * 5;
    };
  });
  show("late", run);
}
class A14 {
  static k = 2;
  static m(n) {
    return n + this.k;
  }
}
class B14 extends A14 {
  static k = 9;
}
function r14() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A14.m(i & 3) + B14.m(i & 1);
  return s;
}
show("late" + " of the module", r14);
show("change", () => {
  A14[["m"].join("")] = function (n) {
    return n * 5;
  };
});
show("late" + " of the module", r14);
{
  class A {
    static k = 3;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("field" + " before", run);
  show("change", () => {
    A.k = 70;
  });
  show("field", run);
}
class A15 {
  static k = 3;
  static m(n) {
    return n + this.k;
  }
}
class B15 extends A15 {
  static k = 9;
}
function r15() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A15.m(i & 3) + B15.m(i & 1);
  return s;
}
show("field" + " of the module", r15);
show("change", () => {
  A15.k = 70;
});
show("field" + " of the module", r15);
{
  class A {
    static k = 0;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("field text" + " before", run);
  show("change", () => {
    A.k = "t";
  });
  show("field text", run);
}
class A16 {
  static k = 0;
  static m(n) {
    return n + this.k;
  }
}
class B16 extends A16 {
  static k = 9;
}
function r16() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A16.m(i & 3) + B16.m(i & 1);
  return s;
}
show("field text" + " of the module", r16);
show("change", () => {
  A16.k = "t";
});
show("field text" + " of the module", r16);
{
  class A {
    static k = 1;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("field deleted" + " before", run);
  show("change", () => {
    delete A.k;
  });
  show("field deleted", run);
}
class A17 {
  static k = 1;
  static m(n) {
    return n + this.k;
  }
}
class B17 extends A17 {
  static k = 9;
}
function r17() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A17.m(i & 3) + B17.m(i & 1);
  return s;
}
show("field deleted" + " of the module", r17);
show("change", () => {
  delete A17.k;
});
show("field deleted" + " of the module", r17);
{
  class A {
    static k = 2;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("field accessor" + " before", run);
  show("change", () => {
    Object.defineProperty(A, "k", {
      get() {
        return 33;
      },
    });
  });
  show("field accessor", run);
}
class A18 {
  static k = 2;
  static m(n) {
    return n + this.k;
  }
}
class B18 extends A18 {
  static k = 9;
}
function r18() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A18.m(i & 3) + B18.m(i & 1);
  return s;
}
show("field accessor" + " of the module", r18);
show("change", () => {
  Object.defineProperty(A18, "k", {
    get() {
      return 33;
    },
  });
});
show("field accessor" + " of the module", r18);
{
  class A {
    static k = 3;
    static m(n) {
      return n + this.k;
    }
  }
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += A.m(i & 3);
    return s;
  };
  show("relinked" + " before", run);
  show("change", () => {
    Object.setPrototypeOf(A, {
      m(n) {
        return 4;
      },
    });
    delete A.m;
  });
  show("relinked", run);
}
class A19 {
  static k = 3;
  static m(n) {
    return n + this.k;
  }
}
class B19 extends A19 {
  static k = 9;
}
function r19() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += A19.m(i & 3) + B19.m(i & 1);
  return s;
}
show("relinked" + " of the module", r19);
show("change", () => {
  Object.setPrototypeOf(A19, {
    m(n) {
      return 4;
    },
  });
  delete A19.m;
});
show("relinked" + " of the module", r19);
