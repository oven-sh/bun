// Constructor functions whose classes are linked by code that the compiler doesn't follow: a store in a constructor meets whatever has come above its object since the last one was made.
"use strict";
const heard = [];

function describe(object) {
  if (object === null || typeof object !== "object") return String(object);
  const own = Object.keys(object).map(name => {
    const { value } = Object.getOwnPropertyDescriptor(object, name);
    return `${name}=${typeof value === "function" ? value.name : value}`;
  });
  return `[${own.join(" ")}]${Object.isExtensible(object) ? "" : " not extensible"}${Object.isFrozen(object) ? " frozen" : ""}`;
}

function attempt(label, make) {
  let made;
  try {
    made = describe(make());
  } catch (error) {
    made = error instanceof TypeError ? "TypeError" : String(error);
  }
  console.log(label, made, heard.splice(0).join(" "));
}

function inherit(constructor, parent) {
  constructor.prototype.constructor = constructor;
  constructor.prototype["$is" + constructor.name] = constructor;
  if (parent !== null) Object.setPrototypeOf(constructor.prototype, parent.prototype);
}

function inheritMany(parent, constructors) {
  for (let i = 0; i < constructors.length; i++) inherit(constructors[i], parent);
}

const classes = {};
exports.load = function () {
  (function program() {
    const A = {
      Parent0: function Parent0() {},
      Triple0: function Triple0(first, second, third) {
        this.first = first;
        this.second = second;
        this.third = third;
      },
      Parent1: function Parent1() {},
      Triple1: function Triple1(first, second, third) {
        var _ = this;
        _.first = first;
        _.second = second;
        _.count = 0;
        _.third = third;
      },
      Parent2: function Parent2() {},
      Triple2: function Triple2(first, second, third) {
        this.first = first;
        this.second = second;
        this.third = third;
      },
      Parent3: function Parent3() {},
      Triple3: function Triple3(first, second, third) {
        var _ = this;
        _.first = first;
        _.second = second;
        _.count = 0;
        _.third = third;
      },
      Parent4: function Parent4() {},
      Triple4: function Triple4(first, second, third) {
        this.first = first;
        this.second = second;
        this.third = third;
      },
      Parent5: function Parent5() {},
      Triple5: function Triple5(first, second, third) {
        var _ = this;
        _.first = first;
        _.second = second;
        _.count = 0;
        _.third = third;
      },
      Parent6: function Parent6() {},
      Triple6: function Triple6(first, second, third) {
        this.first = first;
        this.second = second;
        this.third = third;
      },
      Parent7: function Parent7() {},
      Triple7: function Triple7(first, second, third) {
        var _ = this;
        _.first = first;
        _.second = second;
        _.count = 0;
        _.third = third;
      },
      Parent8: function Parent8() {},
      Triple8: function Triple8(first, second, third) {
        this.first = first;
        this.second = second;
        this.third = third;
      },
      Parent9: function Parent9() {},
      Triple9: function Triple9(first, second, third) {
        var _ = this;
        _.first = first;
        _.second = second;
        _.count = 0;
        _.third = third;
      },
      Parent10: function Parent10() {},
      Triple10: function Triple10(first, second, third) {
        this.first = first;
        this.second = second;
        this.third = third;
      },
      Parent11: function Parent11() {},
      Triple11: function Triple11(first, second, third) {
        var _ = this;
        _.first = first;
        _.second = second;
        _.count = 0;
        _.third = third;
      },
      Parent12: function Parent12() {},
      Triple12: function Triple12(first, second, third) {
        this.first = first;
        this.second = second;
        this.third = third;
      },
      Parent13: function Parent13() {},
      Triple13: function Triple13(first, second, third) {
        var _ = this;
        _.first = first;
        _.second = second;
        _.count = 0;
        _.third = third;
      },
      Parent14: function Parent14() {},
      Triple14: function Triple14(first, second, third) {
        this.first = first;
        this.second = second;
        this.third = third;
      },
    };
    inheritMany(null, [
      A.Parent0,
      A.Parent1,
      A.Parent2,
      A.Parent3,
      A.Parent4,
      A.Parent5,
      A.Parent6,
      A.Parent7,
      A.Parent8,
      A.Parent9,
      A.Parent10,
      A.Parent11,
      A.Parent12,
      A.Parent13,
      A.Parent14,
    ]);
    inheritMany(A.Parent0, [A.Triple0]);
    inheritMany(A.Parent1, [A.Triple1]);
    inheritMany(A.Parent2, [A.Triple2]);
    inheritMany(A.Parent3, [A.Triple3]);
    inheritMany(A.Parent4, [A.Triple4]);
    inheritMany(A.Parent5, [A.Triple5]);
    inheritMany(A.Parent6, [A.Triple6]);
    inheritMany(A.Parent7, [A.Triple7]);
    inheritMany(A.Parent8, [A.Triple8]);
    inheritMany(A.Parent9, [A.Triple9]);
    inheritMany(A.Parent10, [A.Triple10]);
    inheritMany(A.Parent11, [A.Triple11]);
    inheritMany(A.Parent12, [A.Triple12]);
    inheritMany(A.Parent13, [A.Triple13]);
    inheritMany(A.Parent14, [A.Triple14]);
    classes.make0 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple0(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple0 = A.Triple0;
    classes.make1 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple1(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple1 = A.Triple1;
    classes.make2 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple2(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple2 = A.Triple2;
    classes.make3 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple3(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple3 = A.Triple3;
    classes.make4 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple4(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple4 = A.Triple4;
    classes.make5 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple5(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple5 = A.Triple5;
    classes.make6 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple6(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple6 = A.Triple6;
    classes.make7 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple7(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple7 = A.Triple7;
    classes.make8 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple8(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple8 = A.Triple8;
    classes.make9 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple9(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple9 = A.Triple9;
    classes.make10 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple10(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple10 = A.Triple10;
    classes.make11 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple11(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple11 = A.Triple11;
    classes.make12 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple12(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple12 = A.Triple12;
    classes.make13 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple13(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple13 = A.Triple13;
    classes.make14 = function () {
      let made;
      for (let turn = 0; turn < 5; turn++) made = new A.Triple14(turn, turn + 1, `${turn}`);
      return made;
    };
    classes.Triple14 = A.Triple14;
  })();
};
exports.load();

{
  const C = classes.Triple0;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a setter: before", classes.make0);
  Object.defineProperty(P, "second", {
    configurable: true,
    set(value) {
      heard.push(`second=${value}`);
    },
  });
  attempt("a setter: first", classes.make0);
  delete P.second;
  attempt("a setter: then", classes.make0);
}
{
  const C = classes.Triple1;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a setter of the first name: before", classes.make1);
  Object.defineProperty(P, "first", {
    configurable: true,
    set(value) {
      heard.push(`first=${value}`);
    },
  });
  attempt("a setter of the first name: first", classes.make1);
  delete P.first;
  attempt("a setter of the first name: then", classes.make1);
}
{
  const C = classes.Triple2;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("an accessor without a setter: before", classes.make2);
  Object.defineProperty(P, "third", {
    configurable: true,
    get() {
      return 1;
    },
  });
  attempt("an accessor without a setter: first", classes.make2);
  delete P.third;
  attempt("an accessor without a setter: then", classes.make2);
}
{
  const C = classes.Triple3;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a read-only property: before", classes.make3);
  Object.defineProperty(P, "second", { configurable: true, writable: false, value: "above" });
  attempt("a read-only property: first", classes.make3);
  Object.defineProperty(P, "second", { writable: true });
  attempt("a read-only property: then", classes.make3);
}
{
  const C = classes.Triple4;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a property that becomes read-only: before", classes.make4);
  P.second = "above";
  attempt("a property that becomes read-only: first", classes.make4);
  Object.defineProperty(P, "second", { writable: false });
  attempt("a property that becomes read-only: then", classes.make4);
}
{
  const C = classes.Triple5;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a frozen prototype: before", classes.make5);
  P.third = "above";
  attempt("a frozen prototype: first", classes.make5);
  Object.freeze(P);
  attempt("a frozen prototype: then", classes.make5);
}
{
  const C = classes.Triple6;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a sealed prototype: before", classes.make6);
  P.third = "above";
  attempt("a sealed prototype: first", classes.make6);
  Object.seal(P);
  attempt("a sealed prototype: then", classes.make6);
}
{
  const C = classes.Triple7;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a setter of the class above: before", classes.make7);
  Object.defineProperty(Q, "second", {
    configurable: true,
    set(value) {
      heard.push(`above second=${value}`);
    },
  });
  attempt("a setter of the class above: first", classes.make7);
  P.second = "between";
  attempt("a setter of the class above: then", classes.make7);
}
{
  const C = classes.Triple8;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a frozen class above: before", classes.make8);
  Q.first = "above";
  attempt("a frozen class above: first", classes.make8);
  Object.freeze(Q);
  attempt("a frozen class above: then", classes.make8);
}
{
  const C = classes.Triple9;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a proxy above: before", classes.make9);
  Object.setPrototypeOf(
    P,
    new Proxy(Q, {
      set(target, name, value, receiver) {
        heard.push(`trap ${String(name)}`);
        return name !== "second" && Reflect.set(target, name, value, receiver);
      },
    }),
  );
  attempt("a proxy above: first", classes.make9);
  Object.setPrototypeOf(P, Q);
  attempt("a proxy above: then", classes.make9);
}
{
  const C = classes.Triple10;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a proxy between: before", classes.make10);
  Object.setPrototypeOf(
    Q,
    new Proxy(
      {},
      {
        set(target, name, value, receiver) {
          heard.push(`trap ${String(name)}`);
          return Reflect.set(target, name, value, receiver);
        },
      },
    ),
  );
  attempt("a proxy between: first", classes.make10);
  Object.setPrototypeOf(Q, null);
  attempt("a proxy between: then", classes.make10);
}
{
  const C = classes.Triple11;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("another object above: before", classes.make11);
  Object.setPrototypeOf(P, {
    set third(value) {
      heard.push(`third=${value}`);
    },
  });
  attempt("another object above: first", classes.make11);
  Object.setPrototypeOf(P, Object.prototype);
  attempt("another object above: then", classes.make11);
}
{
  const C = classes.Triple12;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a list above: before", classes.make12);
  Object.setPrototypeOf(P, [1, 2]);
  attempt("a list above: first", classes.make12);
  Object.setPrototypeOf(P, Object.freeze([1, 2]));
  attempt("a list above: then", classes.make12);
}
{
  const C = classes.Triple13;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a prototype in its place: before", classes.make13);
  C.prototype = {
    set first(value) {
      heard.push(`first=${value}`);
    },
  };
  attempt("a prototype in its place: first", classes.make13);
  C.prototype = { first: "above" };
  attempt("a prototype in its place: then", classes.make13);
}
{
  const C = classes.Triple14;
  const P = C.prototype;
  const Q = Object.getPrototypeOf(P);
  attempt("a frozen prototype in its place: before", classes.make14);
  C.prototype = Object.freeze({ second: "above" });
  attempt("a frozen prototype in its place: first", classes.make14);
  C.prototype = null;
  attempt("a frozen prototype in its place: then", classes.make14);
}
