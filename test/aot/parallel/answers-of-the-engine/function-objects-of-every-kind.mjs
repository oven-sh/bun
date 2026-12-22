// function objects of every kind: name, length, prototype, added properties, new, bind, toString, caller, keys of maps
// Under: --aot-testing=ForceStraightCompilation: the closed ways give the same answers
globalThis.report = value => {
  console.log(typeof value === "string" ? JSON.stringify(value) : Object.is(value, -0) ? "-0" : String(value));
};
function show(value) {
  return typeof value === "function"
    ? "function " + value.name
    : typeof value === "object" && value !== null
      ? "object"
      : String(value);
}
function describe(f, key) {
  const d = Object.getOwnPropertyDescriptor(f, key);
  return d === undefined
    ? "none"
    : (d.writable ? "w" : "-") + (d.enumerable ? "e" : "-") + (d.configurable ? "c" : "-") + " " + show(d.value);
}
function attempt(work) {
  try {
    return show(work());
  } catch (error) {
    return error instanceof TypeError
      ? "TypeError"
      : error instanceof ReferenceError
        ? "ReferenceError"
        : "other error";
  }
}
function each(list, work) {
  for (let i = 0; i < list.length; i++) work(list[i]);
}
function makeAll(captured, other) {
  function plain(a, b) {
    return captured + a + b;
  }
  const arrow = a => captured + other + a;
  const nameless = (() =>
    function () {
      return captured;
    })();
  async function later(a, b, c) {
    return captured;
  }
  const asyncArrow = async () => other;
  const holder = {
    method(a) {
      return captured + a;
    },
    get got() {
      return captured;
    },
    set got(value) {
      captured = value;
    },
    ["comp" + "uted"](a, b) {
      return other;
    },
    arrowField: () => captured,
    functionField: function () {
      return other;
    },
  };
  const accessors = Object.getOwnPropertyDescriptor(holder, "got");
  function withDefault(a, b = 2, c) {
    return a;
  }
  function withRest(a, ...rest) {
    return rest.length;
  }
  return [
    plain,
    arrow,
    nameless,
    later,
    asyncArrow,
    holder.method,
    accessors.get,
    accessors.set,
    holder.computed,
    holder.arrowField,
    holder.functionField,
    withDefault,
    withRest,
  ];
}
const all = makeAll(1, 2);
each(all, f => {
  report(
    f.name +
      "|" +
      f.length +
      "|" +
      typeof f +
      "|" +
      (f instanceof Function) +
      "|" +
      (Object.getPrototypeOf(f) === Function.prototype),
  );
});
each(all, f => {
  report(
    describe(f, "name") +
      "|" +
      describe(f, "length") +
      "|" +
      describe(f, "prototype") +
      "|" +
      describe(f, "caller") +
      "|" +
      describe(f, "arguments"),
  );
});
each(all, f => {
  report(Object.getOwnPropertyNames(f).join(",") + "|" + Object.keys(f).length + "|" + Reflect.ownKeys(f).length);
});
each(all, f => {
  report(
    f.hasOwnProperty("prototype") +
      "|" +
      ("prototype" in f) +
      "|" +
      ("call" in f) +
      "|" +
      f.hasOwnProperty("name") +
      "|" +
      ("missing" in f),
  );
});
each(all, f => {
  report(
    attempt(() => new f(1, 2)) +
      "|" +
      attempt(() => Reflect.construct(Object, [], f)) +
      "|" +
      attempt(() => f.caller) +
      "|" +
      attempt(() => f.arguments),
  );
});
each(all, f => {
  report(
    attempt(() => {
      const p = f.prototype;
      return p === undefined
        ? "no prototype"
        : (p.constructor === f) + " " + Object.getOwnPropertyNames(p).join(",") + " " + (f.prototype === p);
    }),
  );
});
report(
  all[0](1, 2) +
    "|" +
    all[1](3) +
    "|" +
    all[2]() +
    "|" +
    all[5](4) +
    "|" +
    all[6]() +
    "|" +
    all[8]() +
    "|" +
    all[9]() +
    "|" +
    all[10]() +
    "|" +
    all[11](7) +
    "|" +
    all[12](1, 2, 3),
);
const again = makeAll(10, 20);
report(
  (all[0] === again[0]) +
    "|" +
    (all[1] === all[1]) +
    "|" +
    (all[1] == again[1]) +
    "|" +
    Object.is(all[5], all[5]) +
    "|" +
    again[0](1, 2) +
    "|" +
    again[1](3),
);
each(makeAll(1, 2), f => {
  f.added = f.length + 1;
  f[7] = "seven";
  f[Symbol.for("s")] = "symbol";
  report(
    f.added +
      "|" +
      f[7] +
      "|" +
      f[Symbol.for("s")] +
      "|" +
      Object.keys(f).join(",") +
      "|" +
      Object.getOwnPropertyNames(f).join(",") +
      "|" +
      f.name +
      "|" +
      f.length +
      "|" +
      attempt(() => f(1, 2, 3) !== null),
  );
});
each(makeAll(1, 2), f => {
  const before = f.name;
  report(
    attempt(() => {
      f.name = "assigned";
      return "no error";
    }) +
      "|" +
      attempt(() => {
        f.length = 99;
        return "no error";
      }) +
      "|" +
      (f.name === before) +
      "|" +
      f.length +
      "|" +
      Reflect.set(f, "name", "reflected") +
      "|" +
      f.name,
  );
});
each(makeAll(1, 2), f => {
  Object.defineProperty(f, "name", { value: "renamed" });
  Object.defineProperty(f, "length", { value: 42 });
  report(
    f.name +
      "|" +
      f.length +
      "|" +
      describe(f, "name") +
      "|" +
      describe(f, "length") +
      "|" +
      Object.getOwnPropertyNames(f).join(","),
  );
});
each(makeAll(1, 2), f => {
  report(
    delete f.name +
      "|" +
      delete f.length +
      "|" +
      f.name +
      "|" +
      f.length +
      "|" +
      f.hasOwnProperty("name") +
      "|" +
      attempt(() => delete f.prototype) +
      "|" +
      Object.getOwnPropertyNames(f).join(","),
  );
});
each(makeAll(1, 2), f => {
  const bound = f.bind({ tag: 1 }, 5);
  if (f.name === "computed") return;
  report(
    bound.name +
      "|" +
      bound.length +
      "|" +
      bound.hasOwnProperty("prototype") +
      "|" +
      attempt(() => bound(6, 7) !== null) +
      "|" +
      attempt(() => new bound()) +
      "|" +
      (bound === f) +
      "|" +
      f.bind().bind().name,
  );
});
each(makeAll(1, 2), f => {
  report(
    attempt(() => f.call(null, 1, 2) !== null) +
      "|" +
      attempt(() => f.apply(undefined, [1, 2]) !== null) +
      "|" +
      attempt(() => Reflect.apply(f, {}, [1, 2]) !== null) +
      "|" +
      attempt(() => Function.prototype.call.call(f, null, 1) !== null),
  );
});
each(makeAll(1, 2), f => {
  const text = f.toString();
  report(
    typeof text +
      "|" +
      (text === f.toString()) +
      "|" +
      (String(f) === text) +
      "|" +
      (f + "" === text) +
      "|" +
      (text.length > 0),
  );
});
{
  const fs = makeAll(1, 2);
  const weak = new WeakMap();
  const map = new Map();
  const set = new Set();
  const weakSet = new WeakSet();
  for (let i = 0; i < fs.length; i++) {
    const f = fs[i];
    weak.set(f, i);
    map.set(f, i);
    set.add(f);
    weakSet.add(f);
  }
  fs[3].extra = 1;
  void fs[0].prototype;
  Object.freeze(fs[1]);
  let found = "";
  for (let i = 0; i < fs.length; i++) {
    const f = fs[i];
    found += (weak.get(f) === i) + "" + (map.get(f) === i) + set.has(f) + weakSet.has(f) + "|";
  }
  report(found);
  report(
    weak.has(makeAll(1, 2)[0]) +
      "|" +
      map.size +
      "|" +
      set.size +
      "|" +
      map.delete(fs[4]) +
      "|" +
      map.has(fs[4]) +
      "|" +
      weak.delete(fs[9]) +
      "|" +
      weak.has(fs[9]),
  );
}
each(makeAll(1, 2), f => {
  Object.freeze(f);
  report(
    attempt(() => {
      f.late = 1;
      return "no error";
    }) +
      "|" +
      Object.isFrozen(f) +
      "|" +
      Object.isExtensible(f) +
      "|" +
      f.late +
      "|" +
      f.name +
      "|" +
      f.length +
      "|" +
      attempt(() => f(1, 2) !== null) +
      "|" +
      Reflect.set(f, "late", 1),
  );
});
each(makeAll(1, 2), f => {
  Object.preventExtensions(f);
  report(
    attempt(() => {
      f.late = 1;
      return "no error";
    }) +
      "|" +
      Object.isExtensible(f) +
      "|" +
      f.late +
      "|" +
      Object.isSealed(f) +
      "|" +
      Object.isFrozen(f),
  );
});
each(makeAll(1, 2), f => {
  const parent = { inherited: "from parent", call: Function.prototype.call };
  Object.setPrototypeOf(f, parent);
  report(
    f.inherited +
      "|" +
      (Object.getPrototypeOf(f) === parent) +
      "|" +
      (f instanceof Function) +
      "|" +
      typeof f +
      "|" +
      attempt(() => f(1, 2) !== null) +
      "|" +
      f.name +
      "|" +
      attempt(() => f.bind),
  );
});
{
  const made13 = makeAll(1, 2);
  const plain = made13[0];
  const arrow = made13[1];
  const method = made13[5];
  plain.prototype.greet = function () {
    return "hello";
  };
  const made = new plain(1, 2);
  report(
    made.greet() +
      "|" +
      (made instanceof plain) +
      "|" +
      (Object.getPrototypeOf(made) === plain.prototype) +
      "|" +
      made.constructor.name +
      "|" +
      attempt(() => ({}) instanceof arrow) +
      "|" +
      attempt(() => ({}) instanceof method),
  );
  plain.prototype = { other: true };
  report(new plain(1, 2).other + "|" + (made instanceof plain) + "|" + describe(plain, "prototype"));
  plain.prototype = 5;
  report((Object.getPrototypeOf(new plain(1, 2)) === Object.prototype) + "|" + attempt(() => made instanceof plain));
}
{
  const pair = makeAll(1, 2);
  const plain = pair[0];
  const arrow = pair[1];
  Object.defineProperty(arrow, Symbol.hasInstance, { value: v => v === 1 });
  report((1 instanceof arrow) + "|" + (2 instanceof arrow) + "|" + plain[Symbol.hasInstance]({}));
}
{
  class Below extends makeAll(1, 2)[0] {
    constructor() {
      super(1, 2);
      this.own = 1;
    }
  }
  const b = new Below();
  report(
    b.own +
      "|" +
      (b instanceof Below) +
      "|" +
      Below.name +
      "|" +
      Object.getPrototypeOf(Below).name +
      "|" +
      attempt(() => class extends makeAll(1, 2)[1] {}),
  );
}
{
  const copy = Object.assign({}, makeAll(1, 2)[0]);
  const spread = { ...makeAll(1, 2)[1] };
  const f = makeAll(1, 2)[0];
  f.a = 1;
  f.b = 2;
  report(
    Object.keys(copy).length +
      "|" +
      Object.keys(spread).length +
      "|" +
      JSON.stringify(makeAll(1, 2)[0]) +
      "|" +
      JSON.stringify({ f: makeAll(1, 2)[1] }) +
      "|" +
      JSON.stringify({ ...f }) +
      "|" +
      Object.keys(f).join(";"),
  );
  let names = "";
  for (const key in f) names += key;
  report(names);
}
{
  function asksForCaller() {
    return asksForCaller.caller === null ? "null" : typeof asksForCaller.caller;
  }
  report(
    attempt(() => asksForCaller()) +
      "|" +
      attempt(() => asksForCaller.arguments) +
      "|" +
      attempt(() => {
        asksForCaller.caller = 1;
        return "no error";
      }),
  );
}
{
  const f = makeAll(1, 2)[1];
  const g = f;
  g.shared = "seen";
  report(f.shared + "|" + (f === g) + "|" + Object.getOwnPropertyNames(f).join(","));
}
{
  const counted = makeAll(0, 0);
  let sum = 0;
  for (let i = 0; i < 2000; i++) {
    const f = makeAll(i, 1)[i % 2];
    if (i % 500 === 0) f.mark = i;
    sum += f(1, 1) + (f.mark ?? 0) + f.length;
  }
  report(sum + "|" + counted.length);
}
report("end");
