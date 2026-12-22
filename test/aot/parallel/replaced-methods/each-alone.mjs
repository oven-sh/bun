// STATISTIC: MethodsTestedAfterEndedGuards >= 20
// A method of a class of its own that the program replaces in every way, called in a loop of its own before and behind it.
const show = (label, f) => {
  let r;
  try {
    r = f();
  } catch (e) {
    r = `${e?.name}: ${e?.message}`.slice(0, 90);
  }
  console.log(label, typeof r === "object" ? Object.prototype.toString.call(r) : String(r).slice(0, 60));
};
{
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("declared" + " before", run);
  show("change", () => {});
  show("declared", run);
  a = new A();
  show("declared" + " new", run);
}
function f0() {
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {});
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("declared" + " in a function", f0);
class A0 {
  k = 0;
  m(n) {
    return n + this.k;
  }
}
let a0 = new A0();
function r0() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a0.m(i & 3);
  return s;
}
show("declared" + " of the module", r0);
show("change", () => {});
show("declared" + " of the module", r0);
show("in the loop", () => {
  let s = 0;
  const x = new A0();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A0.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A0.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("assigned" + " before", run);
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
  });
  show("assigned", run);
  a = new A();
  show("assigned" + " new", run);
}
function f1() {
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("assigned" + " in a function", f1);
class A1 {
  k = 1;
  m(n) {
    return n + this.k;
  }
}
let a1 = new A1();
function r1() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a1.m(i & 3);
  return s;
}
show("assigned" + " of the module", r1);
show("change", () => {
  A1.prototype.m = function (n) {
    return n * 10 + this.k;
  };
});
show("assigned" + " of the module", r1);
show("in the loop", () => {
  let s = 0;
  const x = new A1();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A1.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A1.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("assigned arrow" + " before", run);
  show("change", () => {
    A.prototype.m = n => n + 5;
  });
  show("assigned arrow", run);
  a = new A();
  show("assigned arrow" + " new", run);
}
function f2() {
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = n => n + 5;
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("assigned arrow" + " in a function", f2);
class A2 {
  k = 2;
  m(n) {
    return n + this.k;
  }
}
let a2 = new A2();
function r2() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a2.m(i & 3);
  return s;
}
show("assigned arrow" + " of the module", r2);
show("change", () => {
  A2.prototype.m = n => n + 5;
});
show("assigned arrow" + " of the module", r2);
show("in the loop", () => {
  let s = 0;
  const x = new A2();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A2.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A2.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("wrapped" + " before", run);
  show("change", () => {
    const f = A.prototype.m;
    A.prototype.m = function (n) {
      return f.call(this, n) + 1000;
    };
  });
  show("wrapped", run);
  a = new A();
  show("wrapped" + " new", run);
}
function f3() {
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    const f = A.prototype.m;
    A.prototype.m = function (n) {
      return f.call(this, n) + 1000;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("wrapped" + " in a function", f3);
class A3 {
  k = 3;
  m(n) {
    return n + this.k;
  }
}
let a3 = new A3();
function r3() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a3.m(i & 3);
  return s;
}
show("wrapped" + " of the module", r3);
show("change", () => {
  const f = A3.prototype.m;
  A3.prototype.m = function (n) {
    return f.call(this, n) + 1000;
  };
});
show("wrapped" + " of the module", r3);
show("in the loop", () => {
  let s = 0;
  const x = new A3();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A3.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A3.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("wrapped rest" + " before", run);
  show("change", () => {
    const f = A.prototype.m;
    A.prototype.m = function (...r) {
      return f.apply(this, r) + 1000;
    };
  });
  show("wrapped rest", run);
  a = new A();
  show("wrapped rest" + " new", run);
}
function f4() {
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    const f = A.prototype.m;
    A.prototype.m = function (...r) {
      return f.apply(this, r) + 1000;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("wrapped rest" + " in a function", f4);
class A4 {
  k = 4;
  m(n) {
    return n + this.k;
  }
}
let a4 = new A4();
function r4() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a4.m(i & 3);
  return s;
}
show("wrapped rest" + " of the module", r4);
show("change", () => {
  const f = A4.prototype.m;
  A4.prototype.m = function (...r) {
    return f.apply(this, r) + 1000;
  };
});
show("wrapped rest" + " of the module", r4);
show("in the loop", () => {
  let s = 0;
  const x = new A4();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A4.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A4.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("assigned twice" + " before", run);
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10;
    };
    A.prototype.m = function (n) {
      return n * 100 + this.k;
    };
  });
  show("assigned twice", run);
  a = new A();
  show("assigned twice" + " new", run);
}
function f5() {
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10;
    };
    A.prototype.m = function (n) {
      return n * 100 + this.k;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("assigned twice" + " in a function", f5);
class A5 {
  k = 0;
  m(n) {
    return n + this.k;
  }
}
let a5 = new A5();
function r5() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a5.m(i & 3);
  return s;
}
show("assigned twice" + " of the module", r5);
show("change", () => {
  A5.prototype.m = function (n) {
    return n * 10;
  };
  A5.prototype.m = function (n) {
    return n * 100 + this.k;
  };
});
show("assigned twice" + " of the module", r5);
show("in the loop", () => {
  let s = 0;
  const x = new A5();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A5.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A5.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("restored" + " before", run);
  show("change", () => {
    const f = A.prototype.m;
    A.prototype.m = function (n) {
      return n * 10;
    };
    A.prototype.m = f;
  });
  show("restored", run);
  a = new A();
  show("restored" + " new", run);
}
function f6() {
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    const f = A.prototype.m;
    A.prototype.m = function (n) {
      return n * 10;
    };
    A.prototype.m = f;
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("restored" + " in a function", f6);
class A6 {
  k = 1;
  m(n) {
    return n + this.k;
  }
}
let a6 = new A6();
function r6() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a6.m(i & 3);
  return s;
}
show("restored" + " of the module", r6);
show("change", () => {
  const f = A6.prototype.m;
  A6.prototype.m = function (n) {
    return n * 10;
  };
  A6.prototype.m = f;
});
show("restored" + " of the module", r6);
show("in the loop", () => {
  let s = 0;
  const x = new A6();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A6.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A6.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("deleted" + " before", run);
  show("change", () => {
    A.prototype.m = function (n) {
      return 1;
    };
    delete A.prototype.m;
  });
  show("deleted", run);
  a = new A();
  show("deleted" + " new", run);
}
function f7() {
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n) {
      return 1;
    };
    delete A.prototype.m;
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("deleted" + " in a function", f7);
class A7 {
  k = 2;
  m(n) {
    return n + this.k;
  }
}
let a7 = new A7();
function r7() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a7.m(i & 3);
  return s;
}
show("deleted" + " of the module", r7);
show("change", () => {
  A7.prototype.m = function (n) {
    return 1;
  };
  delete A7.prototype.m;
});
show("deleted" + " of the module", r7);
show("in the loop", () => {
  let s = 0;
  const x = new A7();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A7.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A7.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("number" + " before", run);
  show("change", () => {
    A.prototype.m = 5;
  });
  show("number", run);
  a = new A();
  show("number" + " new", run);
}
function f8() {
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = 5;
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("number" + " in a function", f8);
class A8 {
  k = 3;
  m(n) {
    return n + this.k;
  }
}
let a8 = new A8();
function r8() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a8.m(i & 3);
  return s;
}
show("number" + " of the module", r8);
show("change", () => {
  A8.prototype.m = 5;
});
show("number" + " of the module", r8);
show("in the loop", () => {
  let s = 0;
  const x = new A8();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A8.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A8.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("null" + " before", run);
  show("change", () => {
    A.prototype.m = function (n) {
      return 1;
    };
    A.prototype.m = null;
  });
  show("null", run);
  a = new A();
  show("null" + " new", run);
}
function f9() {
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n) {
      return 1;
    };
    A.prototype.m = null;
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("null" + " in a function", f9);
class A9 {
  k = 4;
  m(n) {
    return n + this.k;
  }
}
let a9 = new A9();
function r9() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a9.m(i & 3);
  return s;
}
show("null" + " of the module", r9);
show("change", () => {
  A9.prototype.m = function (n) {
    return 1;
  };
  A9.prototype.m = null;
});
show("null" + " of the module", r9);
show("in the loop", () => {
  let s = 0;
  const x = new A9();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A9.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A9.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("builtin" + " before", run);
  show("change", () => {
    A.prototype.m = Math.max;
  });
  show("builtin", run);
  a = new A();
  show("builtin" + " new", run);
}
function f10() {
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = Math.max;
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("builtin" + " in a function", f10);
class A10 {
  k = 0;
  m(n) {
    return n + this.k;
  }
}
let a10 = new A10();
function r10() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a10.m(i & 3);
  return s;
}
show("builtin" + " of the module", r10);
show("change", () => {
  A10.prototype.m = Math.max;
});
show("builtin" + " of the module", r10);
show("in the loop", () => {
  let s = 0;
  const x = new A10();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A10.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A10.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("bound" + " before", run);
  show("change", () => {
    A.prototype.m = A.prototype.m.bind({ k: 100 });
  });
  show("bound", run);
  a = new A();
  show("bound" + " new", run);
}
function f11() {
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = A.prototype.m.bind({ k: 100 });
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("bound" + " in a function", f11);
class A11 {
  k = 1;
  m(n) {
    return n + this.k;
  }
}
let a11 = new A11();
function r11() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a11.m(i & 3);
  return s;
}
show("bound" + " of the module", r11);
show("change", () => {
  A11.prototype.m = A11.prototype.m.bind({ k: 100 });
});
show("bound" + " of the module", r11);
show("in the loop", () => {
  let s = 0;
  const x = new A11();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A11.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A11.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("proxy" + " before", run);
  show("change", () => {
    A.prototype.m = new Proxy(A.prototype.m, { apply: (t, self, args) => t.apply(self, args) + 7 });
  });
  show("proxy", run);
  a = new A();
  show("proxy" + " new", run);
}
function f12() {
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = new Proxy(A.prototype.m, { apply: (t, self, args) => t.apply(self, args) + 7 });
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("proxy" + " in a function", f12);
class A12 {
  k = 2;
  m(n) {
    return n + this.k;
  }
}
let a12 = new A12();
function r12() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a12.m(i & 3);
  return s;
}
show("proxy" + " of the module", r12);
show("change", () => {
  A12.prototype.m = new Proxy(A12.prototype.m, { apply: (t, self, args) => t.apply(self, args) + 7 });
});
show("proxy" + " of the module", r12);
show("in the loop", () => {
  let s = 0;
  const x = new A12();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A12.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A12.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("class" + " before", run);
  show("change", () => {
    A.prototype.m = class {};
  });
  show("class", run);
  a = new A();
  show("class" + " new", run);
}
function f13() {
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = class {};
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("class" + " in a function", f13);
class A13 {
  k = 3;
  m(n) {
    return n + this.k;
  }
}
let a13 = new A13();
function r13() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a13.m(i & 3);
  return s;
}
show("class" + " of the module", r13);
show("change", () => {
  A13.prototype.m = class {};
});
show("class" + " of the module", r13);
show("in the loop", () => {
  let s = 0;
  const x = new A13();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A13.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A13.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("getter" + " before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        return n => n + 60;
      },
      configurable: true,
    });
  });
  show("getter", run);
  a = new A();
  show("getter" + " new", run);
}
function f14() {
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      get() {
        return n => n + 60;
      },
      configurable: true,
    });
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("getter" + " in a function", f14);
class A14 {
  k = 4;
  m(n) {
    return n + this.k;
  }
}
let a14 = new A14();
function r14() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a14.m(i & 3);
  return s;
}
show("getter" + " of the module", r14);
show("change", () => {
  Object.defineProperty(A14.prototype, "m", {
    get() {
      return n => n + 60;
    },
    configurable: true,
  });
});
show("getter" + " of the module", r14);
show("in the loop", () => {
  let s = 0;
  const x = new A14();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A14.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A14.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("getter of declared" + " before", run);
  show("change", () => {
    const f = A.prototype.m;
    Object.defineProperty(A.prototype, "m", {
      get() {
        return f;
      },
    });
  });
  show("getter of declared", run);
  a = new A();
  show("getter of declared" + " new", run);
}
function f15() {
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    const f = A.prototype.m;
    Object.defineProperty(A.prototype, "m", {
      get() {
        return f;
      },
    });
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("getter of declared" + " in a function", f15);
class A15 {
  k = 0;
  m(n) {
    return n + this.k;
  }
}
let a15 = new A15();
function r15() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a15.m(i & 3);
  return s;
}
show("getter of declared" + " of the module", r15);
show("change", () => {
  const f = A15.prototype.m;
  Object.defineProperty(A15.prototype, "m", {
    get() {
      return f;
    },
  });
});
show("getter of declared" + " of the module", r15);
show("in the loop", () => {
  let s = 0;
  const x = new A15();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A15.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A15.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("descriptor" + " before", run);
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      value: function (n) {
        return n * 10 + this.k;
      },
    });
  });
  show("descriptor", run);
  a = new A();
  show("descriptor" + " new", run);
}
function f16() {
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    Object.defineProperty(A.prototype, "m", {
      value: function (n) {
        return n * 10 + this.k;
      },
    });
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("descriptor" + " in a function", f16);
class A16 {
  k = 1;
  m(n) {
    return n + this.k;
  }
}
let a16 = new A16();
function r16() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a16.m(i & 3);
  return s;
}
show("descriptor" + " of the module", r16);
show("change", () => {
  Object.defineProperty(A16.prototype, "m", {
    value: function (n) {
      return n * 10 + this.k;
    },
  });
});
show("descriptor" + " of the module", r16);
show("in the loop", () => {
  let s = 0;
  const x = new A16();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A16.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A16.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("object assign" + " before", run);
  show("change", () => {
    Object.assign(A.prototype, {
      m(n) {
        return n * 10 + this.k;
      },
    });
  });
  show("object assign", run);
  a = new A();
  show("object assign" + " new", run);
}
function f17() {
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    Object.assign(A.prototype, {
      m(n) {
        return n * 10 + this.k;
      },
    });
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("object assign" + " in a function", f17);
class A17 {
  k = 2;
  m(n) {
    return n + this.k;
  }
}
let a17 = new A17();
function r17() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a17.m(i & 3);
  return s;
}
show("object assign" + " of the module", r17);
show("change", () => {
  Object.assign(A17.prototype, {
    m(n) {
      return n * 10 + this.k;
    },
  });
});
show("object assign" + " of the module", r17);
show("in the loop", () => {
  let s = 0;
  const x = new A17();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A17.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A17.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("reflect" + " before", run);
  show("change", () => {
    Reflect.set(A.prototype, "m", function (n) {
      return n * 10 + this.k;
    });
  });
  show("reflect", run);
  a = new A();
  show("reflect" + " new", run);
}
function f18() {
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    Reflect.set(A.prototype, "m", function (n) {
      return n * 10 + this.k;
    });
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("reflect" + " in a function", f18);
class A18 {
  k = 3;
  m(n) {
    return n + this.k;
  }
}
let a18 = new A18();
function r18() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a18.m(i & 3);
  return s;
}
show("reflect" + " of the module", r18);
show("change", () => {
  Reflect.set(A18.prototype, "m", function (n) {
    return n * 10 + this.k;
  });
});
show("reflect" + " of the module", r18);
show("in the loop", () => {
  let s = 0;
  const x = new A18();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A18.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A18.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("computed" + " before", run);
  show("change", () => {
    const name = "m";
    A.prototype[name + ""] = function (n) {
      return n * 10 + this.k;
    };
  });
  show("computed", run);
  a = new A();
  show("computed" + " new", run);
}
function f19() {
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    const name = "m";
    A.prototype[name + ""] = function (n) {
      return n * 10 + this.k;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("computed" + " in a function", f19);
class A19 {
  k = 4;
  m(n) {
    return n + this.k;
  }
}
let a19 = new A19();
function r19() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a19.m(i & 3);
  return s;
}
show("computed" + " of the module", r19);
show("change", () => {
  const name = "m";
  A19.prototype[name + ""] = function (n) {
    return n * 10 + this.k;
  };
});
show("computed" + " of the module", r19);
show("in the loop", () => {
  let s = 0;
  const x = new A19();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A19.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A19.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("computed late" + " before", run);
  show("change", () => {
    A.prototype[["m"].join("")] = function (n) {
      return n * 10 + this.k;
    };
  });
  show("computed late", run);
  a = new A();
  show("computed late" + " new", run);
}
function f20() {
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype[["m"].join("")] = function (n) {
      return n * 10 + this.k;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("computed late" + " in a function", f20);
class A20 {
  k = 0;
  m(n) {
    return n + this.k;
  }
}
let a20 = new A20();
function r20() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a20.m(i & 3);
  return s;
}
show("computed late" + " of the module", r20);
show("change", () => {
  A20.prototype[["m"].join("")] = function (n) {
    return n * 10 + this.k;
  };
});
show("computed late" + " of the module", r20);
show("in the loop", () => {
  let s = 0;
  const x = new A20();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A20.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A20.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("own" + " before", run);
  show("change", () => {
    a.m = function (n) {
      return n * 10 + this.k;
    };
  });
  show("own", run);
  a = new A();
  show("own" + " new", run);
}
function f21() {
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    a.m = function (n) {
      return n * 10 + this.k;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("own" + " in a function", f21);
class A21 {
  k = 1;
  m(n) {
    return n + this.k;
  }
}
let a21 = new A21();
function r21() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a21.m(i & 3);
  return s;
}
show("own" + " of the module", r21);
show("change", () => {
  a21.m = function (n) {
    return n * 10 + this.k;
  };
});
show("own" + " of the module", r21);
show("in the loop", () => {
  let s = 0;
  const x = new A21();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A21.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A21.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("own after assigned" + " before", run);
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
    a.m = function (n) {
      return n * 20 + this.k;
    };
  });
  show("own after assigned", run);
  a = new A();
  show("own after assigned" + " new", run);
}
function f22() {
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
    a.m = function (n) {
      return n * 20 + this.k;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("own after assigned" + " in a function", f22);
class A22 {
  k = 2;
  m(n) {
    return n + this.k;
  }
}
let a22 = new A22();
function r22() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a22.m(i & 3);
  return s;
}
show("own after assigned" + " of the module", r22);
show("change", () => {
  A22.prototype.m = function (n) {
    return n * 10 + this.k;
  };
  a22.m = function (n) {
    return n * 20 + this.k;
  };
});
show("own after assigned" + " of the module", r22);
show("in the loop", () => {
  let s = 0;
  const x = new A22();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A22.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A22.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("relinked" + " before", run);
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
    Object.setPrototypeOf(a, {
      m(n) {
        return n - 1;
      },
    });
  });
  show("relinked", run);
  a = new A();
  show("relinked" + " new", run);
}
function f23() {
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
    Object.setPrototypeOf(a, {
      m(n) {
        return n - 1;
      },
    });
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("relinked" + " in a function", f23);
class A23 {
  k = 3;
  m(n) {
    return n + this.k;
  }
}
let a23 = new A23();
function r23() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a23.m(i & 3);
  return s;
}
show("relinked" + " of the module", r23);
show("change", () => {
  A23.prototype.m = function (n) {
    return n * 10 + this.k;
  };
  Object.setPrototypeOf(a23, {
    m(n) {
      return n - 1;
    },
  });
});
show("relinked" + " of the module", r23);
show("in the loop", () => {
  let s = 0;
  const x = new A23();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A23.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A23.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("relinked without" + " before", run);
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
    Object.setPrototypeOf(a, {});
  });
  show("relinked without", run);
  a = new A();
  show("relinked without" + " new", run);
}
function f24() {
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
    Object.setPrototypeOf(a, {});
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("relinked without" + " in a function", f24);
class A24 {
  k = 4;
  m(n) {
    return n + this.k;
  }
}
let a24 = new A24();
function r24() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a24.m(i & 3);
  return s;
}
show("relinked without" + " of the module", r24);
show("change", () => {
  A24.prototype.m = function (n) {
    return n * 10 + this.k;
  };
  Object.setPrototypeOf(a24, {});
});
show("relinked without" + " of the module", r24);
show("in the loop", () => {
  let s = 0;
  const x = new A24();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A24.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A24.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("throws" + " before", run);
  show("change", () => {
    A.prototype.m = function (n) {
      if (n === 2) throw new RangeError("at " + n);
      return n;
    };
  });
  show("throws", run);
  a = new A();
  show("throws" + " new", run);
}
function f25() {
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n) {
      if (n === 2) throw new RangeError("at " + n);
      return n;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("throws" + " in a function", f25);
class A25 {
  k = 0;
  m(n) {
    return n + this.k;
  }
}
let a25 = new A25();
function r25() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a25.m(i & 3);
  return s;
}
show("throws" + " of the module", r25);
show("change", () => {
  A25.prototype.m = function (n) {
    if (n === 2) throw new RangeError("at " + n);
    return n;
  };
});
show("throws" + " of the module", r25);
show("in the loop", () => {
  let s = 0;
  const x = new A25();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A25.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A25.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("generator" + " before", run);
  show("change", () => {
    A.prototype.m = function* (n) {
      yield n;
    };
  });
  show("generator", run);
  a = new A();
  show("generator" + " new", run);
}
function f26() {
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function* (n) {
      yield n;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("generator" + " in a function", f26);
class A26 {
  k = 1;
  m(n) {
    return n + this.k;
  }
}
let a26 = new A26();
function r26() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a26.m(i & 3);
  return s;
}
show("generator" + " of the module", r26);
show("change", () => {
  A26.prototype.m = function* (n) {
    yield n;
  };
});
show("generator" + " of the module", r26);
show("in the loop", () => {
  let s = 0;
  const x = new A26();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A26.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A26.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("async" + " before", run);
  show("change", () => {
    A.prototype.m = async function (n) {
      return n;
    };
  });
  show("async", run);
  a = new A();
  show("async" + " new", run);
}
function f27() {
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = async function (n) {
      return n;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("async" + " in a function", f27);
class A27 {
  k = 2;
  m(n) {
    return n + this.k;
  }
}
let a27 = new A27();
function r27() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a27.m(i & 3);
  return s;
}
show("async" + " of the module", r27);
show("change", () => {
  A27.prototype.m = async function (n) {
    return n;
  };
});
show("async" + " of the module", r27);
show("in the loop", () => {
  let s = 0;
  const x = new A27();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A27.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A27.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("arguments" + " before", run);
  show("change", () => {
    A.prototype.m = function () {
      return arguments.length * 10 + arguments[0] + this.k;
    };
  });
  show("arguments", run);
  a = new A();
  show("arguments" + " new", run);
}
function f28() {
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function () {
      return arguments.length * 10 + arguments[0] + this.k;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("arguments" + " in a function", f28);
class A28 {
  k = 3;
  m(n) {
    return n + this.k;
  }
}
let a28 = new A28();
function r28() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a28.m(i & 3);
  return s;
}
show("arguments" + " of the module", r28);
show("change", () => {
  A28.prototype.m = function () {
    return arguments.length * 10 + arguments[0] + this.k;
  };
});
show("arguments" + " of the module", r28);
show("in the loop", () => {
  let s = 0;
  const x = new A28();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A28.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A28.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("default" + " before", run);
  show("change", () => {
    A.prototype.m = function (n, z = 7, ...r) {
      return n * z - r.length + this.k;
    };
  });
  show("default", run);
  a = new A();
  show("default" + " new", run);
}
function f29() {
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n, z = 7, ...r) {
      return n * z - r.length + this.k;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("default" + " in a function", f29);
class A29 {
  k = 4;
  m(n) {
    return n + this.k;
  }
}
let a29 = new A29();
function r29() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a29.m(i & 3);
  return s;
}
show("default" + " of the module", r29);
show("change", () => {
  A29.prototype.m = function (n, z = 7, ...r) {
    return n * z - r.length + this.k;
  };
});
show("default" + " of the module", r29);
show("in the loop", () => {
  let s = 0;
  const x = new A29();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A29.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A29.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("new target" + " before", run);
  show("change", () => {
    A.prototype.m = function (n) {
      return new.target === undefined ? n + 1 : 5;
    };
  });
  show("new target", run);
  a = new A();
  show("new target" + " new", run);
}
function f30() {
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    A.prototype.m = function (n) {
      return new.target === undefined ? n + 1 : 5;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("new target" + " in a function", f30);
class A30 {
  k = 0;
  m(n) {
    return n + this.k;
  }
}
let a30 = new A30();
function r30() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a30.m(i & 3);
  return s;
}
show("new target" + " of the module", r30);
show("change", () => {
  A30.prototype.m = function (n) {
    return new.target === undefined ? n + 1 : 5;
  };
});
show("new target" + " of the module", r30);
show("in the loop", () => {
  let s = 0;
  const x = new A30();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A30.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A30.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("from loop" + " before", run);
  show("change", () => {
    for (const name of ["m"]) {
      const f = A.prototype[name];
      A.prototype[name] = function (n) {
        return f.call(this, n) + 1;
      };
    }
  });
  show("from loop", run);
  a = new A();
  show("from loop" + " new", run);
}
function f31() {
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    for (const name of ["m"]) {
      const f = A.prototype[name];
      A.prototype[name] = function (n) {
        return f.call(this, n) + 1;
      };
    }
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("from loop" + " in a function", f31);
class A31 {
  k = 1;
  m(n) {
    return n + this.k;
  }
}
let a31 = new A31();
function r31() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a31.m(i & 3);
  return s;
}
show("from loop" + " of the module", r31);
show("change", () => {
  for (const name of ["m"]) {
    const f = A31.prototype[name];
    A31.prototype[name] = function (n) {
      return f.call(this, n) + 1;
    };
  }
});
show("from loop" + " of the module", r31);
show("in the loop", () => {
  let s = 0;
  const x = new A31();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A31.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A31.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("from helper" + " before", run);
  show("change", () => {
    const wrap = (C, name) => {
      const f = C.prototype[name];
      C.prototype[name] = function (n) {
        return f.call(this, n) + 2;
      };
    };
    wrap(A, "m");
  });
  show("from helper", run);
  a = new A();
  show("from helper" + " new", run);
}
function f32() {
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    const wrap = (C, name) => {
      const f = C.prototype[name];
      C.prototype[name] = function (n) {
        return f.call(this, n) + 2;
      };
    };
    wrap(A, "m");
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("from helper" + " in a function", f32);
class A32 {
  k = 2;
  m(n) {
    return n + this.k;
  }
}
let a32 = new A32();
function r32() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a32.m(i & 3);
  return s;
}
show("from helper" + " of the module", r32);
show("change", () => {
  const wrap = (C, name) => {
    const f = C.prototype[name];
    C.prototype[name] = function (n) {
      return f.call(this, n) + 2;
    };
  };
  wrap(A32, "m");
});
show("from helper" + " of the module", r32);
show("in the loop", () => {
  let s = 0;
  const x = new A32();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A32.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A32.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("closure each" + " before", run);
  show("change", () => {
    const make = k =>
      function (n) {
        return n + k;
      };
    A.prototype.m = make(50);
    A.prototype.m = make(70);
  });
  show("closure each", run);
  a = new A();
  show("closure each" + " new", run);
}
function f33() {
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    const make = k =>
      function (n) {
        return n + k;
      };
    A.prototype.m = make(50);
    A.prototype.m = make(70);
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("closure each" + " in a function", f33);
class A33 {
  k = 3;
  m(n) {
    return n + this.k;
  }
}
let a33 = new A33();
function r33() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a33.m(i & 3);
  return s;
}
show("closure each" + " of the module", r33);
show("change", () => {
  const make = k =>
    function (n) {
      return n + k;
    };
  A33.prototype.m = make(50);
  A33.prototype.m = make(70);
});
show("closure each" + " of the module", r33);
show("in the loop", () => {
  let s = 0;
  const x = new A33();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A33.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A33.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("other object's" + " before", run);
  show("change", () => {
    class Z {
      m(n) {
        return n * 4 + this.k;
      }
    }
    A.prototype.m = Z.prototype.m;
  });
  show("other object's", run);
  a = new A();
  show("other object's" + " new", run);
}
function f34() {
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    class Z {
      m(n) {
        return n * 4 + this.k;
      }
    }
    A.prototype.m = Z.prototype.m;
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("other object's" + " in a function", f34);
class A34 {
  k = 4;
  m(n) {
    return n + this.k;
  }
}
let a34 = new A34();
function r34() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a34.m(i & 3);
  return s;
}
show("other object's" + " of the module", r34);
show("change", () => {
  class Z {
    m(n) {
      return n * 4 + this.k;
    }
  }
  A34.prototype.m = Z.prototype.m;
});
show("other object's" + " of the module", r34);
show("in the loop", () => {
  let s = 0;
  const x = new A34();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A34.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A34.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("heir's" + " before", run);
  show("change", () => {
    class H extends A {
      m(n) {
        return super.m(n) * 2;
      }
    }
    A.prototype.m = function (n) {
      return n * 10;
    };
    a = new H();
  });
  show("heir's", run);
  a = new A();
  show("heir's" + " new", run);
}
function f35() {
  class A {
    k = 0;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    class H extends A {
      m(n) {
        return super.m(n) * 2;
      }
    }
    A.prototype.m = function (n) {
      return n * 10;
    };
    a = new H();
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("heir's" + " in a function", f35);
class A35 {
  k = 0;
  m(n) {
    return n + this.k;
  }
}
let a35 = new A35();
function r35() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a35.m(i & 3);
  return s;
}
show("heir's" + " of the module", r35);
show("change", () => {
  class H extends A35 {
    m(n) {
      return super.m(n) * 2;
    }
  }
  A35.prototype.m = function (n) {
    return n * 10;
  };
  a35 = new H();
});
show("heir's" + " of the module", r35);
show("in the loop", () => {
  let s = 0;
  const x = new A35();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A35.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A35.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("heir without" + " before", run);
  show("change", () => {
    class H extends A {}
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
    a = new H();
  });
  show("heir without", run);
  a = new A();
  show("heir without" + " new", run);
}
function f36() {
  class A {
    k = 1;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    class H extends A {}
    A.prototype.m = function (n) {
      return n * 10 + this.k;
    };
    a = new H();
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("heir without" + " in a function", f36);
class A36 {
  k = 1;
  m(n) {
    return n + this.k;
  }
}
let a36 = new A36();
function r36() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a36.m(i & 3);
  return s;
}
show("heir without" + " of the module", r36);
show("change", () => {
  class H extends A36 {}
  A36.prototype.m = function (n) {
    return n * 10 + this.k;
  };
  a36 = new H();
});
show("heir without" + " of the module", r36);
show("in the loop", () => {
  let s = 0;
  const x = new A36();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A36.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A36.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("heir replaced" + " before", run);
  show("change", () => {
    class H extends A {
      m(n) {
        return n;
      }
    }
    H.prototype.m = function (n) {
      return n * 30 + this.k;
    };
    a = new H();
  });
  show("heir replaced", run);
  a = new A();
  show("heir replaced" + " new", run);
}
function f37() {
  class A {
    k = 2;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    class H extends A {
      m(n) {
        return n;
      }
    }
    H.prototype.m = function (n) {
      return n * 30 + this.k;
    };
    a = new H();
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("heir replaced" + " in a function", f37);
class A37 {
  k = 2;
  m(n) {
    return n + this.k;
  }
}
let a37 = new A37();
function r37() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a37.m(i & 3);
  return s;
}
show("heir replaced" + " of the module", r37);
show("change", () => {
  class H extends A37 {
    m(n) {
      return n;
    }
  }
  H.prototype.m = function (n) {
    return n * 30 + this.k;
  };
  a37 = new H();
});
show("heir replaced" + " of the module", r37);
show("in the loop", () => {
  let s = 0;
  const x = new A37();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A37.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A37.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("heir deleted" + " before", run);
  show("change", () => {
    class H extends A {
      m(n) {
        return n;
      }
    }
    H.prototype.m = function (n) {
      return n * 30;
    };
    delete H.prototype.m;
    a = new H();
  });
  show("heir deleted", run);
  a = new A();
  show("heir deleted" + " new", run);
}
function f38() {
  class A {
    k = 3;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    class H extends A {
      m(n) {
        return n;
      }
    }
    H.prototype.m = function (n) {
      return n * 30;
    };
    delete H.prototype.m;
    a = new H();
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("heir deleted" + " in a function", f38);
class A38 {
  k = 3;
  m(n) {
    return n + this.k;
  }
}
let a38 = new A38();
function r38() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a38.m(i & 3);
  return s;
}
show("heir deleted" + " of the module", r38);
show("change", () => {
  class H extends A38 {
    m(n) {
      return n;
    }
  }
  H.prototype.m = function (n) {
    return n * 30;
  };
  delete H.prototype.m;
  a38 = new H();
});
show("heir deleted" + " of the module", r38);
show("in the loop", () => {
  let s = 0;
  const x = new A38();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A38.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A38.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
{
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  const run = () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s += a.m(i & 3);
    return s;
  };
  show("heir base replaced later" + " before", run);
  show("change", () => {
    class H extends A {
      m(n) {
        return super.m(n) + 1;
      }
    }
    a = new H();
    A.prototype.m = function (n) {
      return n * 30;
    };
  });
  show("heir base replaced later", run);
  a = new A();
  show("heir base replaced later" + " new", run);
}
function f39() {
  class A {
    k = 4;
    m(n) {
      return n + this.k;
    }
  }
  let a = new A();
  show("change", () => {
    class H extends A {
      m(n) {
        return super.m(n) + 1;
      }
    }
    a = new H();
    A.prototype.m = function (n) {
      return n * 30;
    };
  });
  let s = 0;
  for (let i = 0; i < 200; i++) s += a.m(i & 3);
  const b = new A();
  for (let i = 0; i < 200; i++) s += b.m(i & 3);
  return s;
}
show("heir base replaced later" + " in a function", f39);
class A39 {
  k = 4;
  m(n) {
    return n + this.k;
  }
}
let a39 = new A39();
function r39() {
  let s = 0;
  for (let i = 0; i < 200; i++) s += a39.m(i & 3);
  return s;
}
show("heir base replaced later" + " of the module", r39);
show("change", () => {
  class H extends A39 {
    m(n) {
      return super.m(n) + 1;
    }
  }
  a39 = new H();
  A39.prototype.m = function (n) {
    return n * 30;
  };
});
show("heir base replaced later" + " of the module", r39);
show("in the loop", () => {
  let s = 0;
  const x = new A39();
  for (let i = 0; i < 300; i++) {
    if (i === 100)
      A39.prototype.m = function (n) {
        return n - 1;
      };
    if (i === 200)
      A39.prototype.m = function (n) {
        return n * 9 + this.k;
      };
    s += x.m(i & 3);
  }
  return s;
});
