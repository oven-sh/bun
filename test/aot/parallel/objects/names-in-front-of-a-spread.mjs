// Literals with names in front of a spread, and spreads behind spreads, whose sources the program writes: names that meet and do not, sources of several kinds, undefined among the values, getters, and what is done to the copy.
const out = (...words) => console.log(words.map(String).join(" ")),
  show = object =>
    Object.entries(Object.getOwnPropertyDescriptors(object))
      .map(
        ([name, held]) =>
          name +
          "=" +
          ("value" in held ? String(held.value) : "get") +
          (held.writable ? "" : "r") +
          (held.enumerable ? "" : "h"),
      )
      .join() +
    " " +
    JSON.stringify(object) +
    " " +
    Object.keys(object).length;
function one(i) {
  return { a: i, b: "b" + i, c: i % 3 ? void 0 : null };
}
function two(i) {
  return { c: i, timeout: 9, z: [i] };
}
function late(i) {
  const made = { a: i };
  if (i & 1) made.b = i;
  if (i & 2) made.late = void 0;
  return made;
}
function wide(i) {
  return {
    w0: i,
    w1: i,
    w2: i,
    w3: i,
    w4: i,
    w5: i,
    w6: i,
    w7: i,
    w8: i,
    w9: i,
    w10: i,
    w11: i,
    w12: i,
    w13: i,
    w14: i,
    w15: i,
    w16: i,
    w17: i,
  };
}
const inFront = o => ({ timeout: 5, retries: 2, ...o }),
  inFrontOne = o => ({ timeout: 5, b: "mine", ...o }),
  ofBoth = o => ({ timeout: 5, a: -1, ...o }),
  behindToo = o => ({ timeout: 5, ...o, a: "last", q: 1 }),
  twice = (d, o) => ({ ...d, ...o }),
  threeTimes = (d, e, o) => ({ first: 1, ...d, mid: 2, ...e, ...o }),
  maybe = (o, on) => ({ timeout: 5, ...(on && one(1)), ...(o ?? {}) }),
  ofLate = o => ({ timeout: 5, ...o }),
  ofWide = o => ({ timeout: 5, w3: "mine", ...o }),
  ofSymbol = o => ({ timeout: 5, ...o }),
  ofIndex = o => ({ timeout: 5, 1: "one", ...o }),
  ofProto = o => ({ timeout: 5, ...o }),
  ofGetter = o => ({
    timeout: 5,
    get a() {
      return "mine";
    },
    ...o,
  });

class Held {
  a = 1;
  b = 2;
  #hidden = 3;
  get seen() {
    return this.#hidden;
  }
}
const ofClass = o => ({ timeout: 5, ...o }),
  symbol = Symbol("s");
function Component(props) {
  const { children, ...rest } = props,
    all = { size: 1, color: "red", ...rest };
  return children ? children + show(all) : all;
}
let sum = 0;
for (let i = 0; i < 200; i++) {
  const made = [
    inFront(one(i)),
    inFront(two(i)),
    inFrontOne(one(i)),
    ofBoth(one(i)),
    ofBoth(two(i)),
    behindToo(one(i)),
    twice(one(i), two(i)),
    twice(two(i), one(i)),
    threeTimes(one(i), two(i), { mid: i }),
    maybe(i & 1 ? two(i) : null, !!(i & 2)),
    ofLate(late(i)),
    ofWide(wide(i)),
    ofSymbol({ [symbol]: i, a: 1 }),
    ofIndex({ 0: "zero", 2: "two", a: 1 }),
    ofProto({ ["__proto__"]: i, a: 1 }),
    ofGetter({ a: i }),
    ofClass(new Held()),
    Component({ size: i, title: "t" }),
    Component({ color: i }),
    inFront({}),
    inFront({ timeout: void 0, retries: i }),
  ];
  if (i & 1)
    for (const each of made) {
      each.timeout += 1;
      each.added = i;
      if (i & 4) delete each.a;
      if (i & 8) each.a = "again";
      if (i & 16) Object.freeze(each);
    }
  for (const [at, each] of made.entries()) {
    const line = show(each) + show({ ...each }) + show({ a: 0, ...each });
    for (let k = 0; k < line.length; k++) sum = (sum * 31 + line.charCodeAt(k)) | 0;
    if (i > 196 || i === 4) out(i, at, show(each), each.a, each.timeout, "b" in each);
  }
}
out(Component({ children: "<", size: 3 }));
out(sum);
