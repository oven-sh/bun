// An object goes into a container and comes out of it (object assign onto an unseen object). What comes out gets a field of another type, gains a property, loses one, gets an accessor, another prototype, or is frozen: whoever reads the object afterwards sees it.
class A {
  constructor() {
    this.x = "a";
    this.y = 1;
  }
  get k() {
    return "A";
  }
}
class B {
  constructor() {
    this.x = "b";
    this.y = 2;
  }
  get k() {
    return "B";
  }
}
class C {
  constructor() {
    this.x = "c";
    this.y = 3;
  }
  get k() {
    return "C";
  }
}
class D {
  constructor() {
    this.x = "d";
    this.y = 4;
  }
  get k() {
    return "D";
  }
}
class E {
  constructor() {
    this.x = "e";
    this.y = 5;
  }
  get k() {
    return "E";
  }
}
class F {
  constructor() {
    this.x = "f";
    this.y = 6;
  }
  get k() {
    return "F";
  }
}
function showA(o) {
  return (
    typeof o.x + " " + o.x + " " + (o.y + 1) + " " + Object.keys(o).join("|") + " " + o.k + " " + Object.isFrozen(o)
  );
}
function showB(o) {
  return (
    typeof o.x + " " + o.x + " " + (o.y + 1) + " " + Object.keys(o).join("|") + " " + o.k + " " + Object.isFrozen(o)
  );
}
function showC(o) {
  return (
    typeof o.x + " " + o.x + " " + (o.y + 1) + " " + Object.keys(o).join("|") + " " + o.k + " " + Object.isFrozen(o)
  );
}
function showD(o) {
  return (
    typeof o.x + " " + o.x + " " + (o.y + 1) + " " + Object.keys(o).join("|") + " " + o.k + " " + Object.isFrozen(o)
  );
}
function showE(o) {
  return (
    typeof o.x + " " + o.x + " " + (o.y + 1) + " " + Object.keys(o).join("|") + " " + o.k + " " + Object.isFrozen(o)
  );
}
function showF(o) {
  return (
    typeof o.x + " " + o.x + " " + (o.y + 1) + " " + Object.keys(o).join("|") + " " + o.k + " " + Object.isFrozen(o)
  );
}
function changeA(o) {
  o.x = 7;
}
function changeB(o) {
  o.z = true;
}
function changeC(o) {
  delete o.y;
}
function changeD(o) {
  Object.defineProperty(o, "x", {
    get() {
      return 42;
    },
    configurable: true,
    enumerable: true,
  });
}
function changeE(o) {
  Object.setPrototypeOf(o, {
    get k() {
      return "other";
    },
  });
}
function changeF(o) {
  Object.freeze(o);
  try {
    o.x = 9;
  } catch {}
}
function fillA(t, r) {
  Object.assign(t, r);
}
function throughA(o) {
  const t = JSON.parse("{}");
  fillA(t, { v: o });
  return t.v;
}
function fillB(t, r) {
  Object.assign(t, r);
}
function throughB(o) {
  const t = JSON.parse("{}");
  fillB(t, { v: o });
  return t.v;
}
function fillC(t, r) {
  Object.assign(t, r);
}
function throughC(o) {
  const t = JSON.parse("{}");
  fillC(t, { v: o });
  return t.v;
}
function fillD(t, r) {
  Object.assign(t, r);
}
function throughD(o) {
  const t = JSON.parse("{}");
  fillD(t, { v: o });
  return t.v;
}
function fillE(t, r) {
  Object.assign(t, r);
}
function throughE(o) {
  const t = JSON.parse("{}");
  fillE(t, { v: o });
  return t.v;
}
function fillF(t, r) {
  Object.assign(t, r);
}
function throughF(o) {
  const t = JSON.parse("{}");
  fillF(t, { v: o });
  return t.v;
}
const a = new A(),
  b = new B(),
  c = new C(),
  d = new D(),
  e = new E(),
  f = new F();
console.log(showA(a), showB(b), showC(c), showD(d), showE(e), showF(f));
changeA(throughA(a));
changeB(throughB(b));
changeC(throughC(c));
changeD(throughD(d));
changeE(throughE(e));
changeF(throughF(f));
console.log(showA(a));
console.log(showB(b));
console.log(showC(c));
console.log(showD(d));
console.log(showE(e));
console.log(showF(f));
