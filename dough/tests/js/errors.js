// Prints the same in Bun.
module.exports = {};
let calls = 0;
Error.prepareStackTrace = function (e, sites) {
  calls++;
  return this === Error && Array.isArray(sites) ? sites : null;
};
function inner() {
  const e = new Error("x");
  return e;
}
function outer() {
  const e = inner();
  return e;
}
const e = outer();
console.log(calls, e.stack === e.stack, calls);
for (const s of e.stack.slice(0, 2)) {
  console.log(s.getFunctionName(), s.getLineNumber(), s.getFileName() === __filename, s.getFunction().name, s.isEval(), s.isNative(), s.isConstructor());
}
const target = {};
Error.captureStackTrace(target);
console.log(calls, typeof target.stack, Object.prototype.toString.call(target.stack[0]));
Error.prepareStackTrace = error => "seen " + error.stack.split("\n")[0] + ", " + typeof new Error("within").stack;
console.log(new TypeError("y").stack);
Error.prepareStackTrace = () => {
  throw new RangeError("z");
};
for (const f of [() => new Error().stack, () => Error.captureStackTrace({})]) {
  try {
    f();
  } catch (thrown) {
    console.log(thrown.name);
  }
}
Error.prepareStackTrace = 5;
console.log(typeof new Error().stack);

for (const close of ["ab", "abc"]) {
  const proto = Object.getPrototypeOf(""[Symbol.iterator]());
  for (const c of close) {
    proto.return = function () {
      console.log("closed before", this.next().value);
      return {};
    };
    if (c === "b") break;
  }
  delete proto.return;
}

const endless = new Proxy({}, { getPrototypeOf: () => endless });
try {
  for (const key in endless);
} catch (thrown) {
  console.log(thrown.name);
}

let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
for (let i = 0; i < 3000; i++) {
  const x = Number(((random() - 0.5) * 10 ** Math.floor(random() * 30 - 8)).toPrecision(1 + Math.floor(random() * 17)));
  const least = Math.floor(random() * 6);
  const options = [undefined, { minimumFractionDigits: least }, { maximumFractionDigits: least }, { useGrouping: false }][i & 3];
  console.log(x.toLocaleString("en-US", options));
}
console.log((-1234567890123456789012n).toLocaleString(), (-0).toLocaleString(), NaN.toLocaleString(), (-Infinity).toLocaleString());
for (const options of [{ minimumFractionDigits: NaN }, { maximumFractionDigits: 101 }, { minimumFractionDigits: 3, maximumFractionDigits: 2 }, null]) {
  try {
    console.log((1).toLocaleString("en-US", options));
  } catch (thrown) {
    console.log(thrown.name);
  }
}

console.log(
  (0, eval)(`(function own() {
    const before = typeof own;
    function early() { return late(); }
    { function late() { return 20; } function own() {} }
    return before + (late() + early());
  })()`),
);

// A small function is woven in where it is called, and what lies in the registers of the caller is not what it calls.
{
  const small = () => new Error("x");
  const caller = (a, b, c, d, e) => small() ?? [a, b, c, d, e];
  const names = new Set();
  for (let i = 0, { map } = []; i < 3000; i++) names.add(caller(map, map, map, map, map).stack.match(/at \w+/g).slice(0, 2).join());
  console.log([...names].join(" "));
}

// And a getter that it has not expected finds it at the read.
{
  const lineOfReader = () => new Error("x").stack.split("\n")[3].replace(/.*:(\d+):\d+\)?$/, "$1");
  const all = [0, 1, 2].map(i => Object.create({ get here() { return String(lineOfReader()); } }, { ["k" + i]: { value: i } }));
  const small = o => {
    Math.max(1, 2);
    return o.here;
  };
  const caller = i => String(small(all[i < 500 ? 0 : i % 3]));
  const lines = new Set();
  for (let i = 0; i < 1500; i++) lines.add(caller(i));
  console.log(lines.size);
}

// A chain of comparisons with variables, and a handler that does not look at what has been thrown
(function () {
  function nameOf(a) {
    switch (a.kind) {
      case A: return "a";
      case B: return "b";
      case C: return "c";
      case D: return "d";
      case E:
        try {
          return nameOf(a.init());
        } catch (e) {}
    }
    return null;
  }
  var A = Symbol(), B = Symbol(), C = Symbol(), D = Symbol(), E = Symbol();
  const all = [{ kind: B }, { kind: E, init: () => ({ kind: D }) }, { kind: E }, {}];
  let names = "";
  for (let i = 0; i < 400; i++) names = all.map(nameOf).join();
  console.log(names);
})();
function nothing() {}
function inPlace(f) { return !f(); }
(function whoStepsAnIterator() {
  const seen = new Set(), note = () => seen.add(new Error().stack.split("\n").slice(2, 4).map(line => line.trim().split(" ")[1]).join());
  function* steps() { try { for (let k = 0; k < 3; k++) yield [k], note(); } finally { note(); } }
  function loops() {
    for (const e of steps()) inPlace(nothing);
    for (const [e] of steps()) inPlace(nothing);
    for (const e of steps()) if (inPlace(nothing)) break;
    inPlace(nothing);
    const [a, b] = steps();
  }
  for (let i = 0; i < 100; i++) loops();
  console.log([...seen].join(" "));
})();
