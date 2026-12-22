// A CommonJS file throws in the middle of its body, or at one of several places, and is required again. Each run makes its own functions, classes and objects.
// The output shows what the exports of the run that ended hold, and what the functions that an earlier run left with another file still answer.
import type { Random } from "./random";

const names = ["a", "b", "c", "d"];

export function generate(random: Random) {
  let made = 0;
  const unique = (prefix: string) => `${prefix}${++made}`;
  const exported = () => `exports.${random.pick(names)}`;
  const value = () =>
    random.pick(["1", `"text"`, "[1, 2]", "{ m: 1 }", "() => held", "run", "held", "null", "1.5", "undefined"]);

  const throws = (): string =>
    random.pick([
      () => `if (mayThrow()) throw new Error("at ${++made}");`,
      () => `if (mayThrow()) null.x;`,
      () => `require("./throws.cjs");`,
      () => `(function () { if (mayThrow()) throw new Error("inside"); })();`,
      () => `mayThrow() && JSON.parse("{");`,
      () => `const [${unique("thrown")}] = mayThrow() ? undefined : [1];`,
      () =>
        `${exported()} = mayFail(); function mayFail() { if (mayThrow()) throw new TypeError("called"); return 1; }`,
    ])();

  // prettier-ignore
  const statements: (() => string)[] = [
    () => `${exported()} = ${value()};`,
    () => `${exported()} = ${exported()} = ${value()};`,
    () => `${exported()} ||= { run };`,
    () => `held = { run };`,
    () => `delete ${exported()};`,
    () => `exports.had = ${random.pick([`"a" in exports`, "typeof exports.c", "Object.keys(exports).join()"])};`,
    () => `exports.count = (exports.count || 0) + 1;`,
    () => `if (run < 1) exports.first = () => held;`,
    () => `Object.defineProperty(exports, "getter", { enumerable: true, get() { return ${exported()}; } });`,
    () => `const ${unique("kept")} = {}; kept${made}["run" + run] = 1; ${exported()} = () => Object.keys(kept${made});`,
    () => `const ${unique("map")} = new Map(); map${made}.set(run, held); ${exported()} = () => [...map${made}.keys()];`,
    () => `let ${unique("calls")} = 0; function count${made}() { return ++calls${made}; } count${made}(); ${exported()} = count${made};`,
    () => `var ${unique("Space")}; (function (space) { space[(space["A"] = run)] = "A"; })(Space${made} || (Space${made} = {})); ${exported()} = Space${made};`,
    () => `function ${unique("F")}() { this.v = held; } F${made}.prototype.m = function () { return [this.v, F${made}.n]; }; F${made}.n = (F${made}.n || 0) + 1; ${exported()} = () => new F${made}().m();`,
    () => `function ${unique("G")}() {} if (run < 1) G${made}.prototype.only = 1; ${exported()} = [new G${made}().only, G${made}.prototype.constructor === G${made}];`,
    () => `function ${unique("Base")}() {} Base${made}.prototype.hi = () => "base" + run; function Heir${made}() { Base${made}.call(this); } Heir${made}.prototype = Object.create(Base${made}.prototype); if (run < 1) Heir${made}.prototype.hi = () => "heir"; ${exported()} = () => new Heir${made}().hi();`,
    () => `var ${unique("Made")} = (function () { var count = 0; function Made() { this.k = ++count; } Made.prototype.get = function () { return this.k + count; }; return Made; })(); ${exported()} = new Made${made}().get();`,
    () => `class ${unique("H")} { static s = run; k = held; m() { return [this.k, H${made}.s]; } } ${exported()} = () => new H${made}().m(); H${made}.q = (H${made}.q || 0) + 1; ${exported()} = H${made}.q;`,
    () => `class ${unique("N")} {} ${exported()} = [N${made}.q, N${made}.prototype.p]; N${made}.q = ${value()}; N${made}.prototype.p = ${value()};`,
    () => `class ${unique("M")} { m() { return held; } } class O${made} extends M${made} { m() { return [super.m(), O${made}.w]; } } ${exported()} = [O${made}.prototype.p, M${made}.q]; O${made}.prototype.p = 1; M${made}.q = 2; O${made}.w = run; ${exported()} = () => new O${made}().m();`,
    () => `class ${unique("P")} { static #p = run; static early = P${made}.late; static late = 1; static get p() { return P${made}.#p; } } ${exported()} = [P${made}.p, P${made}.early];`,
    () => `const ${unique("list")} = [1, 2]; list${made}.push(run); ${exported()} = list${made}.map(it => it + run); ${exported()} = () => list${made};`,
    () => `const ${unique("once")} = (() => { let made; return () => (made ??= { run }); })(); ${exported()} = once${made}();`,
    () => `take({ run });`,
  ];
  // prettier-ignore
  const handsOut: (() => string)[] = [
    () => `keep(() => held);`,
    () => `keep(function () { return ${exported()}; });`,
    () => `keep(() => { exports.a = "stored"; return held; });`,
    () => `keep(() => require("./file.cjs").a);`,
    () => `keep(() => module.loaded);`,
    () => `keep((() => { const first = get(); return () => get() === first && get() !== tag\`here\`; })());`,
    () => `keep(() => tag\`of a run \${run}\` === get());`,
    () => `take(exports);`,
    () => `take(class { static q = held; });`,
    () => `class ${unique("B")} extends Base {} B${made}.label = held; ${exported()} = new B${made}().own;`,
    () => `const ${unique("s")} = Object.create(proto); s${made}.held = () => held; ${exported()} = s${made}.name;`,
  ];

  const handsSomethingOut = random.chance(0.4);
  const replacesExports = random.chance(0.2);
  const body = Array.from({ length: random.between(2, 9) }, () => {
    if (handsSomethingOut && random.chance(0.3)) return random.pick(handsOut)();
    if (replacesExports && random.chance(0.15)) return `module.exports = { a: ${value()}, own() { return held; } };`;
    return random.pick(statements)();
  });
  for (
    let left = random.weighted([
      [4, 1],
      [1, 2],
    ] as const);
    left--;
  )
    body.splice(random.below(body.length + 1), 0, throws());

  const loads = random.pick(["file.cjs", "holds.cjs"]);
  const asksAgain = random.chance(0.15);
  const runsKept = random.chance(0.5) ? "runKept();\n" : "";
  const shown = [...names, "had", "count", "first", "getter"].map(name => `say(() => file.${name})`).join(", ");
  const text =
    `require("./start.cjs");\nconst { runKept } = require("./keeps.cjs");\n` +
    `for (let turn = 0; turn < 3; turn++) {\n  try {\n    const file = require("./${loads}");\n    console.log(${shown});\n` +
    `  } catch (error) {\n    console.log("caught", error.constructor.name);\n  }\n  ${runsKept}}\nrunKept();\n`;
  const files: Record<string, string> = {
    "start.cjs":
      `globalThis.runs = 0;\nglobalThis.throwing = ${random.weighted([
        [4, 1],
        [2, 2],
        [1, 0],
      ] as const)};\n` +
      `globalThis.mayThrow = () => runs++ < throwing;\n` +
      `globalThis.say = ask => {\n  try {\n    const answer = ask();\n` +
      `    return typeof answer === "function" ? "called " + JSON.stringify(answer()) : typeof answer + " " + JSON.stringify(answer);\n` +
      `  } catch (error) {\n    return error.constructor.name;\n  }\n};\n`,
    "keeps.cjs":
      `const kept = [], taken = [];\nexports.keep = one => void kept.push(one);\nexports.take = one => void taken.push(one);\n` +
      `exports.Base = class { static set label(it) { taken.push(this); } own = 1; };\n` +
      `exports.proto = { set held(it) { taken.push(this); }, name: "proto" };\n` +
      `exports.runKept = () => {\n  for (const one of kept) console.log("kept", say(one));\n  for (const one of taken) console.log("taken", say(() => Object.keys(one)), say(() => one.a));\n};\n`,
    "throws.cjs": `if (mayThrow()) throw new RangeError("thrown by another file");\nexports.ok = 1;\n`,
    "holds.cjs": `module.exports = require("./file.cjs");\n`,
    "asks.cjs": `const { keep } = require("./keeps.cjs");\nconst file = require("./file.cjs");\nkeep(() => file.a);\n`,
    "file.cjs":
      (random.chance(0.5) ? `"use strict";\n` : "") +
      (random.chance(0.5) ? `Object.defineProperty(exports, "__esModule", { value: true });\n` : "") +
      `const { keep, take, Base, proto } = require("./keeps.cjs");\n` +
      (asksAgain ? `require("./asks.cjs");\n` : "") +
      `const run = runs;\nlet held = 1;\nconst tag = strings => strings, get = () => tag\`got\`;\n` +
      body.join("\n") +
      "\n",
  };
  return { file: "main.cjs", text, files };
}
