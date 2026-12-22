// The library's map, filter, reduce, forEach and their like expect a list as `this`. Here they get array-likes, texts, `arguments`, lists with holes, lists below another prototype, lists that the callback changes, and species.
// Under: --aot-testing=ForceStraightCompilation: the closed ways give the same answers
globalThis.report = value => {
  console.log(typeof value === "string" ? JSON.stringify(value) : Object.is(value, -0) ? "-0" : String(value));
};
const show = value => JSON.stringify(value);
const like = { length: 3, 0: "a", 1: "b", 2: "c" };
report(show(Array.prototype.map.call(like, x => x + x)));
report(show(Array.prototype.filter.call(like, x => x !== "b")));
report(Array.prototype.reduce.call(like, (s, x) => s + x, ""));
let seen = "";
Array.prototype.forEach.call(like, (x, i, all) => {
  seen += x + i + (all === like);
});
report(seen);
report(show(Array.prototype.map.call("xyz", x => x + x)));
report(Array.prototype.reduce.call("xyz", (s, x) => x + s));
report(Array.prototype.some.call("xyz", x => x === "y") + "," + Array.prototype.every.call("xyz", x => x === "y"));
for (const method of ["map", "filter", "forEach", "reduce", "some", "every", "find", "findIndex"]) {
  try {
    Array.prototype[method].call(null, x => x);
    report("no error");
  } catch (error) {
    report(method + (error instanceof TypeError));
  }
  try {
    Array.prototype[method].call(undefined, x => x);
    report("no error");
  } catch (error) {
    report(method + (error instanceof TypeError));
  }
  try {
    [1][method](5);
    report("no error");
  } catch (error) {
    report(method + (error instanceof TypeError));
  }
}
const holey = [1, , 3];
let visits = 0;
report(
  show(
    holey.map(x => {
      visits++;
      return x * 2;
    }),
  ) +
    visits +
    "," +
    (1 in holey.map(x => x)),
);
visits = 0;
holey.forEach(() => visits++);
report(visits);
report(
  holey.reduce((s, x) => s + x, 0) +
    "," +
    show(holey.filter(() => true)) +
    "," +
    holey.find(x => x === undefined) +
    "," +
    holey.findIndex(x => x === undefined),
);
const above = [1, , 3];
Object.setPrototypeOf(above, { __proto__: Array.prototype, 1: "up" });
report(show(above.map(x => x)) + "," + above.reduce((s, x) => s + x, ""));
const growing = [1, 2, 3];
report(
  show(
    growing.map((x, i) => {
      if (i === 0) growing.push(9);
      return x;
    }),
  ) + growing.length,
);
const shrinking = [1, 2, 3, 4];
visits = 0;
shrinking.forEach(() => {
  visits++;
  shrinking.pop();
});
report(visits + "," + shrinking.length);
const replaced = [1, 2, 3];
report(
  show(
    replaced.map((x, i) => {
      replaced[i + 1] = "r";
      return x;
    }),
  ),
);
const withGetter = [1, 2, 3];
let reads = 0;
Object.defineProperty(withGetter, "1", {
  get() {
    reads++;
    return 20;
  },
});
report(show(withGetter.map(x => x)) + reads + "," + withGetter.reduce((s, x) => s + x, 0) + "," + reads);
const lengthGetter = {
  get length() {
    reads = 100;
    return 1;
  },
  0: "z",
};
report(show(Array.prototype.map.call(lengthGetter, x => x)) + reads);
report(
  show(Array.prototype.map.call({ length: "2", 0: 1, 1: 2 }, x => x)) +
    show(Array.prototype.map.call({ length: -1, 0: 1 }, x => x)) +
    show(Array.prototype.map.call({ length: 1.9, 0: 1, 1: 2 }, x => x)) +
    show(Array.prototype.map.call({ 0: 1 }, x => x)) +
    show(Array.prototype.map.call(5, x => x)),
);
class List extends Array {}
const sub = List.from([1, 2, 3]);
report(
  (sub.map(x => x) instanceof List) + "," + (sub.filter(x => x) instanceof List) + "," + sub.map(x => x * 2).length,
);
class Other extends Array {
  static get [Symbol.species]() {
    return Array;
  }
}
report(Other.from([1]).map(x => x) instanceof Other);
const odd = [1, 2];
odd.constructor = {
  [Symbol.species]: function (n) {
    return { made: n };
  },
};
report(show(odd.map(x => x)) + show(odd.filter(x => x > 1)));
const receiver = { k: 2 };
report(
  show(
    [1, 2].map(function (x) {
      return x * this.k;
    }, receiver),
  ) +
    show(
      [1, 2].filter(function (x) {
        return x === this.k;
      }, receiver),
    ),
);
report(
  show(
    [1].map(function () {
      "use strict";
      return this === undefined;
    }),
  ) +
    show(
      [1].map(function () {
        "use strict";
        return this;
      }, 5),
    ),
);
report(show([1, 2, 3].map((x, i, all) => i + all.length)));
report(
  [1, 2, 3].reduce((s, x, i, all) => s + i + all.length, 0) +
    "," +
    [5].reduce((s, x) => "never") +
    "," +
    [1, 2, 3].reduceRight((s, x) => s + "" + x),
);
try {
  [].reduce((s, x) => s);
  report("no error");
} catch (error) {
  report(error instanceof TypeError);
}
try {
  [, ,].reduce((s, x) => s);
  report("no error");
} catch (error) {
  report(error instanceof TypeError);
}
report(String([].reduce((s, x) => s, undefined)));
try {
  [1, 2, 3].forEach(x => {
    if (x === 2) throw new Error("stop" + x);
  });
} catch (error) {
  report(error.message);
}
const proxied = new Proxy([1, 2], {
  get(t, k) {
    if (k === "length") seen += "L";
    return t[k];
  },
  has(t, k) {
    seen += "H";
    return k in t;
  },
});
seen = "";
report(show(Array.prototype.map.call(proxied, x => x)) + seen);
const typed = new Int8Array([1, 2, 3]);
report(show(Array.prototype.map.call(typed, x => x * 100)) + show(Array.from(typed.map(x => x * 100))));
function onArguments() {
  return (
    show(Array.prototype.map.call(arguments, x => x + 1)) + Array.prototype.reduce.call(arguments, (s, x) => s + x, 0)
  );
}
report(onArguments(1, 2, 3));
report(onArguments());
const frozen = Object.freeze([1, 2]);
report(show(frozen.map(x => x + 1)) + Object.isFrozen(frozen.map(x => x)));
const doubles = [1.5, 2.5];
report(show(doubles.map(x => x * 2)) + doubles.reduce((s, x) => s + x, 0));
const mixed = [1, "a", null, undefined, { v: 1 }, 2.5];
report(show(mixed.map(x => x)) + show(mixed.filter(x => x)) + mixed.reduce((s, x) => s + typeof x, ""));
for (let turn = 0; turn < 3; turn++) {
  const list = [turn, 1, 2];
  report(
    show(list.map(x => x + turn)) +
      show(list.filter(x => x > turn)) +
      list.reduce((s, x) => s + x, turn) +
      list.some(x => x === turn) +
      list.every(x => x >= turn) +
      list.find(x => x > turn) +
      list.findIndex(x => x > turn),
  );
}
report("end");
