// @runtime node, bun
import * as vm from "node:vm";
import { bench, run } from "../runner.mjs";

const context = {
  animal: "cat",
  count: 2,
};

const script = new vm.Script("animal = 'hey'");

vm.createContext(context);

bench("new vm.Script(source)", () => {
  new vm.Script("animal = 'hey'");
});

bench("new vm.Script(source, { filename })", () => {
  new vm.Script("animal = 'hey'", { filename: "hey.js" });
});

let alternate = 0;
bench("new vm.Script(source, { filename }), two filenames in turn", () => {
  new vm.Script("animal = 'hey'", { filename: alternate++ & 1 ? "hey.js" : "hi.js" });
});

let distinct = 0;
bench("new vm.Script(source), a new source each call", () => {
  new vm.Script("count = " + distinct++);
});

bench("vm.Script.runInContext", () => {
  script.runInContext(context);
});

bench("vm.Script.runInContext, options object", () => {
  script.runInContext(context, { displayErrors: true });
});

bench("vm.Script.runInThisContext", () => {
  script.runInThisContext(context);
});

bench("vm.Script.runInNewContext", () => {
  script.runInNewContext(context);
});

bench("vm.runInContext", () => {
  vm.runInContext("animal = 'hey'", context);
});

bench("vm.runInNewContext", () => {
  vm.runInNewContext("animal = 'hey'", context);
});

bench("vm.runInThisContext", () => {
  vm.runInThisContext("animal = 'hey'", context);
});

bench("vm.createContext", () => {
  vm.createContext({ yo: 1 });
});

// Code reads and writes the global object of its realm by name. Each row is 1000 accesses in a function of that realm.
const evaluators = [
  ["main realm", code => (0, eval)(code), body => vm.compileFunction(body, [], { contextExtensions: [{}] })],
  ...[
    ["DONT_CONTEXTIFY", vm.createContext(vm.constants.DONT_CONTEXTIFY)],
    ["createContext({})", vm.createContext({})],
  ].map(([name, inside]) => [
    name,
    code => vm.runInContext(code, inside),
    body => vm.compileFunction(body, [], { parsingContext: inside, contextExtensions: [{}] }),
  ]),
];
for (const [name, evaluate, compileWithExtension] of evaluators) {
  evaluate(
    "globalThis.benchValue = 1;" +
      "Object.defineProperty(globalThis, 'benchAccessor', { get() { return 1; }, set(v) {}, configurable: true });" +
      "Object.prototype.benchInherited = 1;" +
      "Object.defineProperty(Object.prototype, 'benchInheritedAccessor', { get() { return 1; }, set(v) {}, configurable: true });",
  );
  const loop = (body, prologue = "") =>
    `${prologue} var sum = 0; for (var i = 0; i < 1000; i++) sum += ${body}; return sum;`;
  for (const [form, body] of [
    ["Array", "(Array === undefined ? 0 : 1)"],
    ["typeof Array", "(typeof Array === 'undefined' ? 0 : 1)"],
    ["typeof benchAbsent", "(typeof benchAbsent === 'undefined' ? 0 : 1)"],
    ["isNaN(i)", "(isNaN(i) ? 0 : 1)"],
    ["benchValue = i", "(benchValue = i, 1)"],
    ["globalThis.Array", "(globalThis.Array === undefined ? 0 : 1)"],
    ["benchAccessor", "benchAccessor"],
    ["benchAccessor = i", "(benchAccessor = i, 1)"],
    ["benchInherited", "benchInherited"],
    ["benchInheritedAccessor", "benchInheritedAccessor"],
    ["benchInheritedAccessor = i", "(benchInheritedAccessor = i, 1)"],
  ]) {
    const sloppy = evaluate(`(function () { ${loop(body)} })`);
    bench(`${name}: ${form}`, () => sloppy());
    if (form.endsWith("= i")) {
      const strict = evaluate(`(function () { ${loop(body, '"use strict";')} })`);
      bench(`${name}: ${form}, strict`, () => strict());
    }
  }
  const withExtension = compileWithExtension(loop("(benchValue = i, 1)"));
  bench(`${name}: benchValue = i, compileFunction with contextExtensions`, () => withExtension());
}

await run();
