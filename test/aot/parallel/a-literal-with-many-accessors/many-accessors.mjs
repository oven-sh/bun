// More accessors than the run time lays at a time, over names that repeat, and in places that a literal runs through more than once.
const out = [];
const wide = {
  get a0() {
    return 0;
  },
  get a1() {
    return 1;
  },
  get a2() {
    return 2;
  },
  get a3() {
    return 3;
  },
  get a4() {
    return 4;
  },
  get a5() {
    return 5;
  },
  get a6() {
    return 6;
  },
  get a7() {
    return 7;
  },
  get a8() {
    return 8;
  },
  get a9() {
    return 9;
  },
  get b0() {
    return 10;
  },
  get b1() {
    return 11;
  },
  get b2() {
    return 12;
  },
  get b3() {
    return 13;
  },
  get b4() {
    return 14;
  },
  get b5() {
    return 15;
  },
  get b6() {
    return 16;
  },
  get b7() {
    return 17;
  },
  get b8() {
    return 18;
  },
  get b9() {
    return 19;
  },
  get c0() {
    return 20;
  },
  get c1() {
    return 21;
  },
  get c2() {
    return 22;
  },
  get c3() {
    return 23;
  },
  get c4() {
    return 24;
  },
  get c5() {
    return 25;
  },
  get c6() {
    return 26;
  },
  get c7() {
    return 27;
  },
  get c8() {
    return 28;
  },
  get c9() {
    return 29;
  },
  set d0(v) {
    out.push("d0=" + v);
  },
  get d0() {
    return "first";
  },
  get d0() {
    return "second";
  },
  get d1() {
    return this;
  },
  set d2(v) {
    this.kept = v;
  },
  get "with space"() {
    return "spaced";
  },
  get "7"() {
    return "seven";
  },
  get __proto__() {
    return "own";
  },
};
out.push(
  Object.keys(wide).join(),
  Object.values(wide)
    .filter(v => typeof v === "number")
    .reduce((a, b) => a + b),
);
wide.d0 = 5;
wide.d2 = 6;
out.push(
  wide.d0,
  wide.d1 === wide,
  wide.d2,
  wide.kept,
  wide["with space"],
  wide[7],
  wide.__proto__,
  Object.getPrototypeOf(wide) === Object.prototype,
);
const { get, set, enumerable, configurable } = Object.getOwnPropertyDescriptor(wide, "d0");
out.push(get.name, set.name, get.length, set.length, enumerable, configurable, "prototype" in get);
function make() {
  return {
    get x() {
      return "x";
    },
    get y() {
      return "y";
    },
    set y(v) {},
    z: 1,
    get w() {
      return "w";
    },
  };
}
const [one, two] = [make(), make()];
const half = (object, name) => Object.getOwnPropertyDescriptor(object, name).get;
out.push(
  half(one, "x") === half(two, "x"),
  half(one, "x") === half(one, "x"),
  Object.keys(one).join(),
  one.x + one.y + one.w,
);
delete one.x;
Object.defineProperty(two, "y", { value: 2 });
out.push("x" in one, two.y, two.x);
function* steps() {
  const object = {
    get p() {
      return "p";
    },
    get [yield 1]() {
      return "q";
    },
    get r() {
      return "r";
    },
  };
  return object.p + object.q + object.r;
}
const running = steps();
running.next();
out.push(running.next("q").value);
for (let i = 0; i < 200; i++) {
  const { x, y, w } = make();
  if (x + y + w !== "xyw") out.push("wrong");
  if (i % 50 === 0) Bun.gc(true);
}
const frozen = Object.freeze({
  get f() {
    return 1;
  },
  get g() {
    return 2;
  },
});
out.push(Object.isFrozen(frozen), frozen.f + frozen.g);
console.log(out.join("\n"));
