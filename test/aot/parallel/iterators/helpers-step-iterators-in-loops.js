// some, every, find, reduce, map and the rest over the engine's iterators, where a loop knows which iterator it has and where it does not: lists that change in between, holes, views, closed and shared iterators, next replaced.
const out = [];
const say = (...values) =>
  out.push(
    values
      .map(value => (typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)))
      .join(" "),
  );
const list = [3, 1, 2],
  holes = [1, , 3],
  doubles = [0.5, 1.5],
  texts = ["b", "a"],
  empty = [],
  mixed = [1, "x", null, undefined, 2.5];
const map = new Map([
    ["a", 1],
    ["b", 2],
    ["c", 3],
  ]),
  set = new Set(["x", "y", 5]),
  view = new Uint8Array([7, 8, 9]);
function* numbers(n) {
  try {
    for (let i = 0; i < n; i++) yield i;
    return 99;
  } finally {
    say("closed", n);
  }
}
const own = n => ({
  i: 0,
  next() {
    return { done: this.i >= n, value: this.i++ };
  },
  return() {
    say("return of own");
    return {};
  },
  __proto__: Iterator.prototype,
});
const makers = {
  values: () => list.values(),
  keys: () => list.keys(),
  entries: () => list.entries(),
  holes: () => holes.values(),
  holeKeys: () => holes.keys(),
  doubles: () => doubles.values(),
  texts: () => texts.values(),
  empty: () => empty.values(),
  mixed: () => mixed.values(),
  map: () => map.values(),
  mapKeys: () => map.keys(),
  mapEntries: () => map.entries(),
  set: () => set.values(),
  setEntries: () => set.entries(),
  view: () => view.values(),
  viewEntries: () => view.entries(),
  text: () => "héy"[Symbol.iterator](),
  generator: () => numbers(3),
  own: () => own(3),
  chained: () => list.values().map(x => x + 1),
  taken: () => list.values().take(2),
  from: () => Iterator.from(list),
  match: () => "a1b2".matchAll(/\d/g),
};
const plain = value => (Array.isArray(value) ? value.map(plain).join("/") : String(value));
const uses = {
  some: it => it.some(x => plain(x) === "2"),
  someNone: it => it.some(x => false),
  every: it => it.every(x => plain(x) !== "1"),
  everyAll: it => it.every(x => true),
  find: it => plain(it.find((x, i) => i === 1)),
  findNone: it => plain(it.find(x => false)),
  reduce: it => plain(it.reduce((a, b) => plain(a) + "|" + plain(b), "s")),
  reduceNone: it => {
    try {
      return plain(it.reduce((a, b) => plain(a) + "|" + plain(b)));
    } catch (error) {
      return error.constructor.name + error.message;
    }
  },
  forEach: it => {
    let t = "";
    it.forEach((x, i) => {
      t += i + plain(x);
    });
    return t;
  },
  toArray: it => it.toArray().map(plain).join(),
  map: it =>
    it
      .map(x => plain(x) + "!")
      .toArray()
      .join(),
  filter: it =>
    it
      .filter((x, i) => i !== 1)
      .toArray()
      .map(plain)
      .join(),
  take: it => it.take(2).toArray().map(plain).join(),
  drop: it => it.drop(1).toArray().map(plain).join(),
  flatMap: it =>
    it
      .flatMap(x => [x, x])
      .toArray()
      .map(plain)
      .join(),
  spread: it => [...it].map(plain).join(),
  of: it => {
    let t = "";
    for (const x of it) t += plain(x);
    return t;
  },
};
for (let turn = 0; turn < 3; turn++)
  for (const [name, make] of Object.entries(makers))
    for (const [use, act] of Object.entries(uses)) say(name, use, act(make()));
function sums(n) {
  let r = 0;
  for (let j = 0; j < n; j++) {
    r += list.values().reduce((a, b) => a + b, j);
    if (list.values().some(x => x > 2)) r += 1;
    if (list.keys().every(x => x < 3)) r += 2;
    r += list.entries().find(([i, x]) => i === 1)[1];
    r += map.values().reduce((a, b) => a + b, 0);
    if (set.values().some(x => x === 5)) r += 3;
    r += doubles.values().reduce((a, b) => a + b);
    r += numbers(2).reduce((a, b) => a + b, 0);
    r += view.values().reduce((a, b) => a + b, 0);
  }
  return r;
}
say(sums(5), sums(9));
function grows() {
  const own = [1, 2];
  let n = 0;
  const r = own.values().reduce((a, b) => {
    if (n++ < 3) own.push(b + 10);
    return a + "," + b;
  }, "");
  return r;
}
function shrinks() {
  const own = [1, 2, 3, 4];
  return own.values().reduce((a, b) => {
    own.length = 2;
    return a + "," + b;
  }, "");
}
function mapGrows() {
  const own = new Map([[1, 1]]);
  return own.keys().reduce((a, b) => {
    if (b < 4) own.set(b + 1, 0);
    return a + "," + b;
  }, "");
}
function setDeletes() {
  const own = new Set([1, 2, 3]);
  return own.values().reduce((a, b) => {
    own.delete(b + 1);
    return a + "," + b;
  }, "");
}
for (let turn = 0; turn < 4; turn++) say(grows(), shrinks(), mapGrows(), setDeletes());
function shared() {
  const it = list.values();
  const t = [it.some(x => x === 1), it.next().value, it.next().done, it.some(x => true), it.toArray().length];
  return t.join();
}
function thrown(make) {
  const it = make();
  try {
    it.forEach((x, i) => {
      if (i === 1) throw new Error("stop");
    });
  } catch (error) {
    say("thrown", error.message);
  }
  return plain(it.next().value);
}
for (let turn = 0; turn < 3; turn++) {
  say(shared());
  for (const name of Object.keys(makers)) say("thrown", name, thrown(makers[name]));
}
for (const name of Object.keys(makers))
  for (const use of ["some", "every", "find", "reduce"]) {
    try {
      makers[name]()[use](5);
    } catch (error) {
      say(name, use, error.constructor.name, error.message);
    }
  }
const inherited = { __proto__: list.values() };
try {
  say(inherited.some(x => x === 3));
} catch (error) {
  say(error.constructor.name, error.message);
}
const wrapped = Object.create(Iterator.prototype, { next: { value: () => ({ done: true, value: 5 }) } });
say(
  wrapped.some(x => true),
  wrapped.reduce((a, b) => a, 7),
  plain(wrapped.find(x => true)),
);
const ArrayIterator = Object.getPrototypeOf([][Symbol.iterator]()),
  MapIterator = Object.getPrototypeOf(new Map().values()),
  SetIterator = Object.getPrototypeOf(new Set().values());
{
  const it = list.values();
  it.next = () => ({ done: true });
  say(
    "own next",
    it.some(x => true),
  );
}
{
  const next = MapIterator.next;
  const it = list.values();
  try {
    say(next.call(it));
  } catch (error) {
    say(error.constructor.name);
  }
  const strange = list.values();
  strange.next = next;
  try {
    say(strange.some(x => true));
  } catch (error) {
    say(error.constructor.name, error.message);
  }
  const other = map.values();
  other.next = ArrayIterator.next;
  try {
    say(other.some(x => true));
  } catch (error) {
    say(error.constructor.name, error.message);
  }
}
console.log(out.join("\n"));
