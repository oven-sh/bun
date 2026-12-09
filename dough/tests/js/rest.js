const log = [];
const d = { a: 1, b: 2 };
function kept(...args) { log.push(args); return d[args[1]] + args.length; }
function grown(...args) { args.push(7); return [args.length, args[args.length - 1], Math.max(...args)]; }
function passed(f, ...args) { return f(0, ...args); }
function twice(...args) { const it = Array.prototype[Symbol.iterator]; Array.prototype[Symbol.iterator] = function* () { this.push(1); yield this.length; }; try { return [Math.max(...args), Math.max(...args)]; } finally { Array.prototype[Symbol.iterator] = it; } }
class A { constructor(...args) { this.args = args; } }
class B extends A {}
class C extends B { constructor(...args) { try { super(...args, (() => { throw 1; })()); } catch { super(...args); } } }
let calls = 0;
class D { constructor() { if (calls++ === 0) { log.push(this); throw 1; } this.x = calls; } }
class E extends D { constructor() { try { super(); } catch { super(); } } }
console.log(kept(0, "a"), kept(0, "b", 1), grown(1, 2), grown());
for (let n = 0; n < 7; n++) console.log(passed((...all) => all.join(), ...Array(n).fill(n)), new B(...Array(n).fill(n)).args, new C(...Array(n).fill(n)).args);
console.log(twice(5, 6), new E(), log.at(-1), ((...a) => a[3])(1), ((...a) => a["length"])(1, 2));
{
  const setLength = (o, n) => { o.length = n; };
  for (let i = 0; i < 20; i++) setLength(Object.create(Array.prototype), i);
  const a = [1, 2, 3];
  a[5000000] = 1;
  a.length = 3;
  a.push(4);
  a.unshift(0);
  setLength(a, 1);
  console.log(a.length + " " + Object.keys(a));
}

{
  const seen = [];
  const odd = { apply(self, list) { list[0] = "changed"; list.length = 1; return seen.push("odd"); } };
  const plain = function () { return seen.push([...arguments].join()); };
  function twice() { twice.first.apply(this, arguments); return plain.apply(this, arguments); }
  for (let i = 0; i < 60; i++) { twice.first = i > 50 && i & 1 ? odd : plain; twice(i, 2); }
  console.log(seen.slice(-24).join(" "));
}

{
  function element(type, props, child) {
    const count = arguments.length - 2;
    let children = child;
    if (count > 1) {
      children = Array(count);
      for (let i = 0; i < count; i++) children[i] = arguments[i + 2];
    }
    return { type, props, children, count };
  }
  const by = f => (...args) => f.apply(null, args);
  const again = by(element);
  let sum = 0;
  for (let i = 0; i < 6000; i++) {
    sum += element("a", null, i).children + element("b", { i }).count + element("c", null, i, 1, 2).children.length;
    sum += again("d", null, 1, i).children[1] + again().count + new element("e", null, 3).count;
  }
  console.log(sum, JSON.stringify(element("z", 1, 2, 3, 4, 5, 6, 7, 8, 9)), JSON.stringify(element()));
}

{
  const rule = (type, at) => ({ type, at, rule: type + at });
  const rules = [rule("begin", 0), rule("end", 1)];
  const note = (target, i) => Object.assign(target, rules[i & 1]);
  let text = "";
  class Watched extends Array {
    set at(value) { text += value; }
  }
  for (let i = 0; i < 6000; i++) {
    const match = note(/(a)|(b)/.exec(i & 2 ? "a" : "b"), i);
    if (i % 1000 === 0) text += match.type + match.at + match.rule + match.index + Object.keys(match).join();
  }
  text += Object.keys(note(new Watched(), 1)).join() + note(Object.assign([], { at: 9 }), 0).at;
  for (const target of [Object.freeze([]), Object.preventExtensions([1]), Object.defineProperty([], "at", { value: 1 })]) {
    try {
      note(target, 0);
    } catch (e) {
      text += e.name + Object.keys(target).join();
    }
  }
  Object.defineProperty(Array.prototype, "rule", { set(value) { text += "!" + value; }, configurable: true });
  text += Object.keys(note([], 1)).join();
  delete Array.prototype.rule;
  console.log(text);
}

{
  const seen = [];
  const odd = { apply(self, list) { list[0] = "changed"; list.length = 1; return seen.push("odd"); } };
  const plain = function () { return seen.push(typeof this + [...arguments].join()); };
  function twice(f, ...rest) { f.apply(this, rest); return plain.apply(rest[7] ?? f, rest); }
  function kept(isKept, ...rest) { if (isKept) seen.push(rest), rest.push("more"); return plain.apply(1, rest); }
  const arrow = (a, b, ...rest) => Math.max.apply(null, rest) + String.fromCharCode.apply(a = null, rest).length;
  const failing = (f, ...rest) => { try { return f.apply(null, rest); } catch (e) { return e.name + rest.length; } };
  for (let i = 0; i < 60; i++) {
    twice(i > 50 && i & 1 ? odd : plain, ...Array(i > 40 ? i % 10 : 2).fill(i));
    kept(i > 55, i, 2, 3, 4, 5);
    seen.push(arrow(...Array(i > 45 ? i % 6 : 4).fill(i)), failing(i > 57 ? class {} : i > 55 ? { apply: 1 } : plain.bind(i, i), i, i));
  }
  console.log(seen.slice(-60).join(" "));
}
