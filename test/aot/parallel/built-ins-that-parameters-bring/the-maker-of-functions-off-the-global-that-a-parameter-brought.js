function f(o) {
  return o.Function;
}
console.log(f(globalThis)("return 7")());
