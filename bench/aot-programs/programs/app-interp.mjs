import { start, done } from "../harness.mjs";
class Env {
  constructor(parent) {
    this.vars = new Map();
    this.parent = parent;
  }
  lookup(n) {
    for (let e = this; e; e = e.parent) if (e.vars.has(n)) return e.vars.get(n);
    throw new Error(n);
  }
}
function read(t) {
  const x = t.shift();
  if (x !== "(") return isNaN(x) ? { type: "var", name: x } : { type: "num", value: +x };
  const l = [];
  while (t[0] !== ")") l.push(read(t));
  t.shift();
  const [h, ...r] = l;
  if (h.name === "if") return { type: "if", test: r[0], then: r[1], otherwise: r[2] };
  if (h.name === "def")
    return { type: "def", name: r[0].name, params: r.slice(1, -1).map(p => p.name), body: r.at(-1) };
  return "+-*<".includes(h.name)
    ? { type: "bin", op: h.name, left: r[0], right: r[1] }
    : { type: "call", callee: h, args: r };
}
function run(n, env) {
  switch (n.type) {
    case "num":
      return n.value;
    case "var":
      return env.lookup(n.name);
    case "if":
      return run(run(n.test, env) ? n.then : n.otherwise, env);
    case "def":
      env.vars.set(n.name, { node: n, env });
      return 0;
    case "bin": {
      const a = run(n.left, env),
        b = run(n.right, env);
      switch (n.op) {
        case "+":
          return a + b;
        case "-":
          return a - b;
        case "*":
          return a * b;
        default:
          return a < b;
      }
    }
    case "call": {
      const f = run(n.callee, env),
        inner = new Env(f.env);
      f.node.params.forEach((p, i) => inner.vars.set(p, run(n.args[i], env)));
      return run(f.node.body, inner);
    }
  }
}
const tokens =
  "(def fib num (if (< num 2) num (+ (fib (- num 1)) (fib (- num 2))))) (def tak x y z (if (< y x) (tak (tak (- x 1) y z) (tak (- y 1) z x) (tak (- z 1) x y)) z)) (fib 30) (tak 22 16 8)"
    .replace(/[()]/g, " $& ")
    .trim()
    .split(/\s+/);
start();
const env = new Env(null);
let sum = 0;
while (tokens.length) sum += run(read(tokens), env);
done(sum);
