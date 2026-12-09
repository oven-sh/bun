// Which built-in functions a trace names, however they have been called.
const text = `({
  parse: JSON.parse, from: Array.from, repeat: String.prototype.repeat, define: Object.defineProperty, map: Array.prototype.map, each: Array.prototype.forEach,
  call: Function.prototype.call, apply: Function.prototype.apply, reflect: Reflect.apply, replace: String.prototype.replace, bound: JSON.parse.bind(null),
  script(x) { return x.y.z; },
})`;
const realms = { near: (0, eval)(text), far: require("vm").runInNewContext(text) };
globalThis.names = e => e.stack.split("\n").slice(1, 5).map(l => l.trim().split(" ")[1].replace(/^[/(].*/, "")).join();
globalThis.here = function here() { throw new Error("here"); };
const ways = [
  "o[k](undefined)", "(0, o[k])(undefined)", "o[k].call(undefined, undefined)", "o[k].call()", "o[k].apply(undefined, [undefined])", "o[k].apply(undefined)",
  "o[k].call(...[undefined, undefined])", "o[k].call.call(o[k], undefined, undefined)", "o.call.call(o.call, o[k], undefined)", "o.apply.call(o[k], undefined, [])",
  "Reflect.apply(o[k], undefined, [undefined])", "o.reflect(o[k], undefined, [undefined])", "Reflect.apply(o[k], undefined)", "Reflect.apply.call(0, o[k], undefined, [])",
  "o[k].bind(undefined, undefined)()", "[undefined].forEach(o[k])", "[undefined].map(o[k])", "[undefined, undefined].reduce(o[k])", "o.each.call([undefined], o[k])",
  "new Set([undefined]).forEach(o[k])", "Array.from([undefined], o[k])", "'{'.replace('{', o[k])", "'{'.replace(/{/g, o[k])", "['{', '{'].sort(o[k])",
  "Reflect.apply(o.map, [1], [here])", "o.map.call([1], here)", "Reflect.apply(o[k], [1], [here, here])", "o[k].call([1], here, here)", "new o.bound()", "new o.parse()", "Reflect.construct(o[k], [])",
];
for (const realm in realms) {
  const o = realms[realm];
  for (const way of ways) {
    const said = Object.keys(o).filter(k => k !== "call" && k !== "apply").map(k => {
      const f = new Function("o", "k", `return function w() { try { return typeof ${way}; } catch (e) { return names(e); } } // ${realm} ${k}`)(o, k);
      const seen = new Set();
      for (let i = 0; i < 400; i++) seen.add(f());
      return k + ":" + [...seen].join("|");
    });
    console.log(realm, way, said.join(" "));
  }
}

const sorts = [a => a.sort(Number), a => a.sort(String), a => a.sort(Boolean)];
for (const sort of sorts) for (let i = 0; i <= 3000; i++) if (sort(i < 3000 ? [2, 1] : [3, 1, 2, 0]).length > 2) console.log("sorted");
