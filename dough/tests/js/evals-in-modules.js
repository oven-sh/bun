// What eval sees in a module and in every kind of scope, when the code around it has not been parsed.
import { createRequire } from "node:module";
import * as path from "node:path";
import { basename, sep as separator } from "node:path";
import { count as counted } from "./evals-in-modules.js";

export let count = 0;
export default function named() {
  return eval("named.name");
}

const out = [];
const attempt = f => {
  try {
    return f();
  } catch (e) {
    return e.name + ": " + e.message;
  }
};
const repeat = f => {
  let last;
  for (let i = 0; i < 3000; i++) last = f(i);
  return last;
};

out.push(eval("basename('/a/b') + separator + path.extname('c.d') + typeof createRequire"));
out.push(repeat(() => counted + count));
eval("count = 5");
out.push(repeat(() => counted + count), eval("counted + count"), eval("() => counted")());
out.push(attempt(() => eval("counted = 1")), attempt(() => eval("out = 1")), attempt(() => eval("later")), eval("typeof this"), named());
let later = "set";
out.push(eval("later"), eval("eval('eval(\"later + count\")')"), eval("var own = 1; own"), typeof own);
out.push(attempt(() => eval("new.target")), attempt(() => eval("import.meta")), attempt(() => eval("super.x")));

class Base {
  constructor(v) {
    this.v = v;
    this.made = eval("new.target.name");
  }
  who() {
    return "base";
  }
}
class Derived extends Base {
  field = eval("this.v + 1");
  static kind = eval("this.name");
  constructor(v) {
    const early = attempt(() => eval("this"));
    eval("super(v)");
    this.early = early;
  }
  who() {
    return eval("super.who() + (() => super.who())()");
  }
  get count() {
    return eval("arguments.length + count");
  }
}
const d = repeat(i => new Derived(i));
out.push(JSON.stringify(d), d.who(), d.count, Derived.kind);

function parameters(a, b = eval("a + 1"), ...rest) {
  let inner = 1;
  for (let i = 0; i < 2; i++) rest.push(eval("() => i + inner++"));
  return [a, b, arguments.length, ...rest.map(f => (typeof f === "function" ? f() : f)), eval("arguments[0] + inner")].join();
}
out.push(repeat(i => parameters(i)), parameters(1, 2, 3));

function* steps(n) {
  for (let i = 0; i < n; i++) yield eval("i * n");
  try {
    throw new Error("caught");
  } catch (e) {
    yield eval("e.message");
  }
  switch (n) {
    case 3:
      let inCase = n;
      yield eval("inCase");
  }
}
out.push([...steps(3)].join());
out.push(await (async v => eval("v + await0()"))(1).catch(e => e.name));

const sloppy = new Function("a", "eval('var b = a + 1; eval(\"var c = b + 1\")'); with ({ a: 10 }) return eval('a + b + c')");
out.push(repeat(sloppy));

// More than a few letters that take two bytes.
const wide = "αβγδεζηθικλμνξοπρστυφχψωαβγδεζηθικλμνξοπρστυφχψωαβγδεζηθικλμνξοπρστυφχψωαβγδεζηθικλμνξοπρστυφχψω";
out.push(eval("wide.length"), String(steps).length, String(() => "ω"));
console.log(out.join("\n"));
