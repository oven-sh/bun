// `export * as inner from "./inner.mjs"` in bundles of Bun: a namespace that is reached through a literal that spreads the one around it.
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
    });
};
const out = [];
var outer = {};
__export(outer, { inner: () => inner, own: () => own });
var inner = {};
__export(inner, { value: () => value, double: () => double, innermost: () => innermost });
var innermost = {};
__export(innermost, { deep: () => deep });
var deep = "deep";
var value = 1;
function double(x) {
  return x * 2;
}
var own = "own";
out.push({ ...outer }.inner.value);
const api = { first: 0, ...outer, last: 9 };
out.push(api.inner.double(21), api.inner.innermost.deep, api.own, Object.keys(api).join());

var lib = {};
__export(lib, { math: () => math });
var math = {};
__export(math, { add: () => add });
function add(a, b) {
  return a + b;
}
const read = holder => holder.math.add(1, 2);
out.push(read({ ...lib }), Object.keys({ ...lib }.math).join());

var late = {};
__export(late, { part: () => part });
const before = { ...late };
var part = {};
__export(part, { name: () => name });
var name = "name";
out.push(before.part, { ...late }.part.name, { ...{ ...late }.part }.name);
console.log(out.join(" "));
