// Loops that have the code of their generator inlined. Some ways out of them, and changes to its methods, need the real one.
let seed = 1;
const below = n => (seed = (seed * 48271) % 0x7fffffff) % n;
let log = [];
const GENERATOR = Object.getPrototypeOf(function* () {}).prototype;
const { next: NEXT, return: RETURN } = GENERATOR;

function* range(from, to, step = 1) {
  for (let n = from; n < to; n += step) yield n;
  return "unseen";
}
function* kinds(limit) {
  let [text, half, isOdd] = ["", 0.5, false];
  for (let n = 0, bits = -1; n < limit; n++, bits <<= 9) {
    yield n;
    ((text += n), (half *= 1.5), (isOdd = !isOdd));
    if (isOdd) log.push(yield [text, half, bits]);
  }
  yield { text, half, isOdd };
}
function* mapped(items, f) {
  for (const item of items) yield f(item);
}
function* guarded({ length }) {
  try {
    while (length--) yield visit(length);
  } finally {
    log.push(`closed at ${length}`);
    if (length === 2) yield "late";
  }
}
function* closures(o) {
  let count = 0;
  const add = () => ++count;
  for (const key in o) yield [key, add()];
}
function* sums(limit) {
  while (limit--) {
    let sum = 0;
    for (const n of range(0, limit)) sum += n;
    yield sum;
  }
}
class List {
  constructor(length) {
    while (length--) this.head = { value: length, next: this.head };
  }
  *values() {
    for (let node = this.head; node; node = node.next) yield node.value;
  }
}

/** Runs the rest of a generator that is to be closed. */
function drain() {
  for (let step; !(step = NEXT.call(this, "sent")).done;) log.push(step.value);
  return {};
}
function loudly(value) {
  return (log.push("next"), NEXT.call(this, value));
}
const FUNCTIONS = [range, kinds, mapped, guarded, closures, sums, List.prototype.values];
const PROTOTYPES = FUNCTIONS.map(f => f.prototype);
const CHANGES = [
  () => (GENERATOR.return = drain),
  () => (GENERATOR.return = undefined),
  () => (GENERATOR.next = loudly),
  () => FUNCTIONS.forEach(f => (f.prototype = null)),
  () => FUNCTIONS.forEach(f => (f.prototype = { [Symbol.iterator]: () => [[1, 2]].values() })),
  () => PROTOTYPES.forEach(above => (above.return = drain)),
];
let mayChange = false;
function visit(x) {
  log.push(x);
  if (mayChange && !below(6)) CHANGES[below(CHANGES.length)]();
  return below(12) ? !below(5) : x.no.such.key;
}

const LOOPS = [
  function ofRange(n) {
    for (const x of range(below(2) ? 0 : 0.5, n)) if (visit(x)) break;
  },
  function ofKinds(n) {
    for (const x of kinds(n)) if (visit(x)) return x;
  },
  function ofList(n) {
    for (const x of mapped([1, { n }, "b"], x => [x, n])) if (visit(x)) break;
  },
  function ofGenerator(n) {
    for (const x of mapped(guarded({ length: n }), visit)) if (x) break;
  },
  function ofGuarded(n) {
    for (const x of guarded(n ? { length: n } : null)) if (x) break;
  },
  function ofClosures(n) {
    for (const [key, count] of closures({ a: n, b: 2, c: 3 })) if (visit(key + count)) break;
  },
  function ofTwo(n) {
    outer: for (const x of sums(n)) for (const y of kinds(x)) if (visit([x, y])) continue outer;
  },
  function ofMethod(n) {
    const list = new List(n);
    if (!below(40)) list[["val", "ues"].join("")] = () => "ab";
    for (const x of list.values()) if (visit(x)) break;
  },
];
for (let n = 0; n < 6000; n++) {
  [log, mayChange] = [[], n > 4000 && !process.env.SEALED];
  try {
    (visit(n), log.push(LOOPS[n % LOOPS.length](below(6))));
  } catch (error) {
    log.push(error.name, error.stack.match(/(?<=at )(of\w+|mapped|guarded|visit)\b/g));
  }
  console.log(JSON.stringify(log));
  if (!mayChange) continue;
  Object.assign(GENERATOR, { next: NEXT, return: RETURN });
  FUNCTIONS.forEach((f, n) => delete (f.prototype = PROTOTYPES[n]).return);
}

function* deeper(n) {
  yield depth(n + 1);
}
function depth(n) {
  for (const x of deeper(n)) n += x;
  return n;
}
try {
  depth(0);
} catch (error) {
  console.log(error.name);
}
