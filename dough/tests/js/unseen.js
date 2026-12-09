// What the profile has not seen: the second part of each test is left out while it is taken.
const isProfiling = process.env.DOUGH_PROFILE !== undefined;
function test(expected, usual, unusual) {
  for (let i = 0; i < 300; i++) usual(i);
  const got = isProfiling ? expected : unusual();
  console.log(got === expected ? "as expected" : got);
}
const show = o => {
  const keys = [];
  for (const k in o) keys.push(k);
  return [JSON.stringify(o), keys, Object.keys(o), JSON.stringify({ ...o }), JSON.stringify(Object.assign({}, o)), Object.values(o).length].join(" ");
};

class Node {
  constructor(start) {
    this.type = "";
    this.start = start;
  }
  width() {
    return this.end - this.start;
  }
  kind() {
    return "node";
  }
}
function finish(n, type, end) {
  n.type = type;
  n.end = end;
  return n;
}
function pair(n, a, b) {
  n.left = a;
  n.right = b;
  return n;
}
function sum(n) {
  return n.start + n.end + n.width() + n.kind().length + (n.missing === undefined ? 0 : 100);
}
function has(n) {
  return [n.hasOwnProperty("extra"), "extra" in n, Object.hasOwn(n, "left"), n.hasOwnProperty("end")].join();
}
function copy(n) {
  return JSON.stringify([{ ...n }, Object.keys(n), Object.assign({}, n)]);
}
const usual = i => {
  const n = pair(finish(new Node(i), "A", i + 1), 1, 2);
  return sum(n) + has(n) + copy(n) + sum(finish(new Node(i), "B", i + 2));
};

test('{"type":"A","start":1,"end":2,"left":3,"right":4,"extra":5} type,start,end,left,right,extra type,start,end,left,right,extra {"type":"A","start":1,"end":2,"left":3,"right":4,"extra":5} {"type":"A","start":1,"end":2,"left":3,"right":4,"extra":5} 6 8 true,true,true,true', usual, () => {
  const n = pair(finish(new Node(1), "A", 2), 3, 4);
  n.extra = 5;
  return show(n) + " " + sum(n) + " " + has(n);
});

test('[{"type":"A","start":1,"extra":6,"end":2,"more":7,"left":3,"right":4},["type","start","extra","end","more","left","right"],{"type":"A","start":1,"extra":6,"end":2,"more":7,"left":3,"right":4}] 8 9 6 7 3', usual, () => {
  const n = new Node(1);
  n.extra = 5;
  finish(n, "A", 2);
  n.more = 7;
  pair(n, 3, 4);
  n.extra++;
  const before = copy(n) + " " + sum(n);
  for (const k of ["end"]) n[k] = 2.5;
  return [before, sum(n), n.extra, n.more, n.left].join(" ");
});

test("type,start,right,end,left 2 1 8", usual, () => {
  const n = new Node(1);
  n.right = 0;
  pair(finish(n, "A", 2), 1, 2);
  return [Object.keys(n), n.right, n.left, sum(n)].join(" ");
});

test("type,start,end type,end,other 8 NaN false,false,false,true", usual, () => {
  const n = finish(new Node(1), "A", 2);
  n.extra = 1;
  delete n.extra;
  const m = finish(new Node(1), "A", 2);
  m.other = 1;
  delete m.start;
  return [Object.keys(n), Object.keys(m), sum(n), sum(m), has(n)].join(" ");
});

test("108 7 8 14 type,start,end,missing", usual, () => {
  const n = finish(new Node(1), "A", 2);
  n.missing = 1;
  const m = finish(new Node(1), "A", 2);
  m.kind = () => "own";
  const o = finish(new Node(1), "A", 2);
  Object.defineProperty(o, "width", { get: () => () => 7 });
  return [sum(n), sum(m), sum(finish(new Node(1), "A", 2)), sum(o), Object.keys(n)].join(" ");
});

test("3 true 1 TypeError 2 set 5 undefined 154 149 8", usual, () => {
  const s = Symbol("s");
  const n = finish(new Node(1), "A", 2);
  n[s] = 3;
  n.extra = 1;
  Object.freeze(n);
  Reflect.set(n, "extra", 2);
  let error = "";
  try {
    finish(n, "B", 9);
  } catch (e) {
    error = e.name;
  }
  let said = "";
  Object.defineProperty(Node.prototype, "viaSetter", { set: v => void (said = "set " + v), configurable: true });
  const m = finish(new Node(1), "A", 2);
  m.viaSetter = 5;
  delete Node.prototype.viaSetter;
  const many = finish(new Node(1), "A", 2);
  for (let i = 0; i < 150; i++) many["k" + i] = i;
  many[7] = 1;
  return [n[s], Object.isFrozen(n), n.extra, error, n.end, said, String(m.viaSetter), Object.keys(many).length, many.k149, sum(many)].join(" ");
});

const mark = Symbol("mark");
Node.prototype.inherited = 1;
Node.prototype.nothing = null;
function optional(n) {
  return [n.inherited, n.nothing, n[mark], n.left].join("");
}
test("1 2 1a 1b 1c 1", i => optional(finish(new Node(i), "A", 1)) + optional(pair(finish(new Node(i), "A", 1), 1, 2)), () => {
  const made = (k, v) => optional(Object.assign(finish(new Node(1), "A", 2), { [k]: v }));
  const early = new Node(1);
  early.left = "c";
  return [made("other", 0), made("inherited", 2), made("nothing", "a"), made(mark, "b"), optional(finish(early, "A", 1)), made("other", 0)].join(" ");
});

function count(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) n += text.charCodeAt(i) === 97 ? 1 : text.charAt(i) === "b" ? 2 : 0;
  return n;
}
function total(list, scale) {
  let sum = 0;
  outer: for (let i = 0; i < list.length; i++) {
    if (list[i] < 0) {
      for (let k = 0; k < 3; k++) {
        if (k === 1 && list[i] < -5) continue outer;
        sum += k;
      }
    }
    sum += list[i] * scale;
  }
  return sum;
}
test("6 6 9 7.5 -1 NaN 6 5000050000", i => count("abcab") + total([1, 2, i], 2), () => {
  const long = Array.from({ length: 100001 }, (_, i) => i);
  long[0] = -0;
  return [count("ab中ab"), count("xabcab".slice(1)), count("ab" + "ab".repeat(isProfiling ? 1 : 2)), total([1, 2], 2.5), total([-2, -9], 2), total([1, undefined], 1), total(["1", "2"], 2), total(long, 1)].join(" ");
});

function never(a, ...rest) {
  const made = [];
  for (let i = 0; i < 2; i++) made.push(() => i + a);
  try {
    if (rest.length > 1) throw new RangeError("r" + rest.length);
    made.push(() => rest[0]);
  } catch (e) {
    made.push(() => e.message);
  } finally {
    made.push(() => "f");
  }
  switch (typeof a) {
    case "string":
      made.push(() => "s");
    case "number":
      made.push(() => "n");
      break;
    default:
      made.push(() => "d");
  }
  return made.map(f => f()).join("");
}
function counted() {
  arguments[0] = 9;
  return arguments.length + ":" + Array.prototype.join.call(arguments, "");
}
class Later extends Node {
  #own = 4;
  static made = 0;
  constructor(start) {
    super(start);
    Later.made++;
  }
  get own() {
    return this.#own;
  }
  kind() {
    return super.kind() + "s";
  }
}
function* three() {
  for (let i = 0; i < 3; i++) yield i;
}
function spread() {
  const [a, ...b] = three();
  const { x = 5, ...y } = { z: 1 };
  return `${a}${b}${x}${y.z}${new.target === undefined}${typeof this}`;
}
test("127fn 0a1ar2fsn 3:923 9 4 1 01,251trueundefined", usual, () => {
  const l = finish(new Later(1), "L", 2);
  return [never(1, 7), never("a", 1, 2), counted(1, 2, 3), sum(l), l.own, Later.made, spread()].join(" ");
});

function inner(x) {
  if (x === "fail") throw new Error("failed");
  return x + 1;
}
function middle(x) {
  return inner(x) * 2;
}
function deep(n) {
  return n === 0 ? 0 : 1 + deep(n - 1);
}
test("inner middle RangeError 3000", i => middle(i) + deep(3), () => {
  let names = "";
  try {
    middle("fail");
  } catch (e) {
    names = e.stack.match(/(inner|middle)/g).join(" ");
  }
  try {
    deep(Infinity);
  } catch (e) {
    names += " " + e.name;
  }
  return names + " " + deep(3000);
});

function rarely(n) {
  if (n > 5) return 1 + rarely(n + 1);
  return n;
}
function next() {
  return this.next;
}
const ends = [{ next: 1 }, { a: 1, next: 2 }, { b: 1, next: 3 }, { c: 1, next: 4 }, { d: 1, next: 5 }, { e: 1, next: 6 }];
for (const end of ends) end.get = next;
test("RangeError RangeError", i => rarely(i === 299 ? -1 : i % 5) + ends[i % 6].get(), () => {
  const endless = Object.defineProperty({ get: next }, "next", { get: next });
  return [() => rarely(6), () => endless.get()].map(f => {
    try {
      return f();
    } catch (e) {
      return e.name;
    }
  }).join(" ");
});

let shared = 1;
const settings = { depth: 1 };
function reads() {
  return shared + settings.depth + Math.max(1, 2) + helper();
}
function helper() {
  return 1;
}
test("5 x121 7 13 NaN", reads, () => {
  const seen = [reads()];
  shared = "x";
  seen.push(reads());
  shared = 1;
  helper = () => 3;
  seen.push(reads());
  const max = Math.max;
  Math.max = () => 8;
  seen.push(reads());
  Math.max = max;
  delete settings.depth;
  seen.push(reads());
  return seen.join(" ");
});

const first = Symbol("a"), second = Symbol("b");
let key = first;
class Both {
  [second] = 1;
  [first] = 2;
}
const readKey = o => o[key], writeKey = (o, v) => void (o[key] = v), withKey = v => ({ tag: 1, [key]: v });
function keyed() {
  const o = new Both();
  writeKey(o, 5);
  return [readKey(o), o[first], o[second], Object.getOwnPropertySymbols(withKey(0))[0].description].join("");
}
test("525b 525b", keyed, () => {
  key = second;
  return keyed() + " " + keyed();
});

const byName = (...pairs) => pairs.reduce((o, [k, v]) => ((o[k] = v), o), {});
const readOne = o => o.one, writeTwo = o => ((o.two = 9), o);
test('undefined {"one\\u0000Htwo":7,"p":1,"two":9}', i => readOne(writeTwo(byName(["one", i], ["two", 2]))), () => {
  let last;
  for (let i = 0; i < 40; i++) last = readOne(byName(["one\0Htwo", 7])) + " " + JSON.stringify(writeTwo(byName(["one\0Htwo", 7], ["p", 1])));
  return last;
});

class Early extends Map {}
class Late extends Map {}
const having = (o, key, how, more) => ((Object.defineProperty(o, key, { ...how, enumerable: true, configurable: true })[more] = 1), o);
const plain = i => Object.defineProperty(new Late(), "x", { value: i, writable: true, enumerable: true, configurable: true }), longer = i => having(new Late(), "x", { value: i, writable: true }, "z");
const computed = () => having(new Early(), "x", { get: () => 42 }, "xy"), fixed = () => having(new Early(), "x", { value: 7 }, "xz");
const readX = o => o.x, writeX = o => Reflect.has(((o.x = 3), o), "x"), readXy = o => o.xy, readXz = o => o.xz, readZ = o => o.z;
test("42 7", i => readX(plain(i)) + writeX(plain(i)) + readXy(computed()) + readXz(fixed()) + readZ(longer(i)), () => {
  const o = fixed();
  try {
    writeX(o);
  } catch {}
  return readX(computed()) + " " + o.x;
});

const shifting = { "a\n\n\x04c": Math.abs };
const below = i => Object.defineProperty(Object.create(shifting), "k", { value: i });
const readK = o => o.k, readP = o => o.p, readQ = o => o.q, pq = () => JSON.parse('{"p":1,"q":2}'), qp = () => JSON.parse('{"q":3,"p":4}');
test("2 4 undefined", i => readK(below(i)) + readP(pq()) + readQ(qp()), () => {
  let last;
  for (let i = 0; i < 40; i++) last = readQ(pq()) + " " + readP(qp()) + " " + readK(pq());
  return last;
});

class Tagged {
  [Symbol.toStringTag] = "tag";
  x = 1;
}
const asText = (o, isLate) => (isLate ? o["\x02 Symbol.toStringTag"] : o[Symbol.toStringTag] + o.x);
test("undefined", () => asText(new Tagged(), false), () => String(asText(new Tagged(), true)));

const heirOfList = Object.create([1, 2, 3]), heirOfText = Object.create(new String("ab"));
const lengthOfList = o => o.length, lengthOfText = o => o.length, setLength = o => Reflect.has(((o.length = 5), o), "x");
const heir = () => Object.create(Object.getPrototypeOf(heirOfText)), attemptSet = o => { try { setLength(o); } catch {} return o.length; };
test("3 2 2", () => lengthOfList(heirOfList) + lengthOfText(heirOfText) + attemptSet(heir()), () => [lengthOfList(heirOfList), lengthOfText(heirOfText), attemptSet(heir())].join(" "));

const firstOf = list => { const [a] = list; return a; }, leaves = list => { for (const x of list) return x; };
test("2", () => firstOf([1, 2]) + leaves([1, 2]), () => {
  let closed = 0;
  Object.prototype.return = () => (closed++, {});
  firstOf([1, 2]);
  leaves([1, 2]);
  delete Object.prototype.return;
  return String(closed);
});
