// Prints what `parseArgs` does with every pair of some awkward arguments. Runs in Bun and in Node.js.
const { parseArgs, inspect } = require("node:util");

const boolean = more => ({ type: "boolean", ...more });
const string = more => ({ type: "string", ...more });
const optionSets = [
  { alpha: boolean({ short: "a" }), file: string({ short: "f", multiple: true }), foo: boolean(), bar: string() },
  { "no-foo": boolean({ short: "a" }), "no-bar": string({ short: "f" }), foo: boolean({ default: true }) },
  { "": string({ short: "a" }), "-": string(), dash: boolean({ short: "-" }), half: string({ short: "\ud83d" }) },
];

let conversions;
/** Says `first` that many times, then `then`. */
const fickle = (length, first, times, then) => () => {
  let said = 0;
  return { length, toString: () => (conversions++, said++ < times ? first : then) };
};
const makers = [
  ...'- -- -a -f -af -afx -a-b -a- -😀 -x😀 --foo --bar --bar=x --=a=b --== --no-foo --no-foo=x --no-bar --no-__proto__ --__proto__ --"\\ x'
    .split(" ")
    .map(text => () => text),
  ...[null, undefined, 5, -5, -0, 5n, Symbol("s"), {}, ["-", "a"], new String("-af"), new String("--")].map(
    value => () => value,
  ),
  fickle(undefined, "--foo=bar", 1, "x"),
  fickle(undefined, "-af", 9, "x"),
  fickle(2, "-f", 3, "--q"),
  fickle(3, "-af", 4, "x"),
  fickle(9, "--bar=x", 6, "x"),
  fickle(9, "--bar=x", 7, "=x"),
  fickle("3", "--bar", 9, "x"),
];

const keepWhatJsonDrops = (_, value) =>
  typeof value === "string" || (typeof value === "object" && !(value instanceof String)) ? value : inspect(value);

// Node.js inspects an unexpected object and -0. Bun converts them to a string.
const inspected = /(?<=^Unexpected argument ')(-?0|\{\}|\[object Object\]|--|\[String: '--'\])(?='\. )/;

function print(name, config) {
  conversions = 0;
  let result;
  try {
    result = JSON.stringify(parseArgs(config), keepWhatJsonDrops);
  } catch (error) {
    // The engine words the errors that have no code.
    result = error.code ? `${error.code} ${JSON.stringify(error.message.replace(inspected, ""))}` : error.name;
  }
  console.log(name, conversions, result);
}

for (const [set, options] of optionSets.entries()) {
  for (const flags of [{}, { allowPositionals: true, allowNegative: true }, { strict: false, allowNegative: true }]) {
    for (const [i, first] of makers.entries()) {
      for (const j of [i, (i * 7 + 1) % makers.length, (i * 11 + 5) % makers.length]) {
        print(`${set} ${Object.keys(flags)} ${i} ${j}`, {
          args: [first(), makers[j]()],
          options,
          tokens: true,
          ...flags,
        });
      }
    }
  }
}

const wrong = [
  undefined,
  null,
  1,
  "ab",
  "",
  [],
  ["a", true],
  {},
  () => {},
  Symbol("s"),
  new String("a"),
  new Proxy([], {}),
];
for (const [i, value] of wrong.entries()) {
  for (const key of ["args", "strict", "allowPositionals", "tokens", "allowNegative", "options"]) {
    print(`${key} ${i}`, { args: ["--"], [key]: value ?? 0 });
  }
  print(`option ${i}`, { args: [], options: { x: value } });
  for (const key of ["type", "short", "multiple", "default"]) {
    for (const option of [string(), boolean(), string({ multiple: true }), boolean({ multiple: true })]) {
      print(`${key} ${i}`, { args: [], options: { x: { ...option, [key]: value } } });
    }
  }
}
