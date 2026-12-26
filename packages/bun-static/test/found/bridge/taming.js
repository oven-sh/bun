// A script may be refused, but never finds a constructor of functions that the program has hidden.
import vm from "node:vm";

const samples = [function () {}, async () => {}, function* () {}, async function* () {}];
const prototypes = samples.map(Object.getPrototypeOf);
const originals = prototypes.map(o => Object.getOwnPropertyDescriptor(o, "constructor"));
const inert = () => "inert";
const WAYS = [
  o => Object.defineProperty(o, "constructor", { value: inert }),
  o => Object.defineProperty(o, "constructor", { get: () => inert }),
];
function finds(f) {
  try {
    return typeof f() === "function";
  } catch (error) {
    return !(error instanceof TypeError);
  }
}
function attempts(f) {
  const text = "f.constructor('return process')" + process.argv.slice(9);
  return [
    finds(() => vm.runInNewContext(text, { f })),
    finds(() => new Function("scope", "/* bun:jsc */ with (scope) return " + text)({ f })),
  ];
}
const restore = n => Object.defineProperty(prototypes[n], "constructor", originals[n]);

// The build may do this.
WAYS[0](prototypes[1]);
console.log(process.argv.length, attempts(samples[1]), (0, eval)("/* bun:jsc */ " + process.argv.length));
restore(1);

for (const when of ["before the first context", "after it"]) {
  for (const way of WAYS)
    samples.forEach((f, n) => {
      console.log(
        when,
        finds(() => (way(prototypes[n]), attempts(f).includes(true) && f)),
      );
      restore(n);
    });
  Object.defineProperty(Function.prototype, "constructor", { writable: false });
  console.log(samples.map(attempts).join());
}
