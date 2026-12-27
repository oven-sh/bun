// What a bundler writes for `export * as inner from "./inner"`.
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all) __defProp(target, name, { get: all[name], enumerable: true });
};
var outer = {};
__export(outer, { inner: () => inner });
var inner = {};
__export(inner, { a: () => a, deep: () => deep });
var deep = {};
__export(deep, { b: () => b });
var a = 1;
var b = 2;
console.log(outer.inner.a, outer.inner.deep.b);
export {};
