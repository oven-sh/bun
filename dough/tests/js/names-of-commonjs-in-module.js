const tried = read => {
  try {
    return String(read());
  } catch (e) {
    return e.message;
  }
};
console.log(typeof module, typeof exports, tried(() => module), tried(() => (exports.a = 1)), typeof require);
globalThis.module = { exports: 5 };
console.log(module.exports);
class Derived extends TypeError {}
console.log(new Function(), Bun.inspect(new Derived("said")).split("\n").find(line => line.endsWith(": said")));
export {};
delete globalThis.module;
console.log(require.main === module, module != require.main, (() => 1 && require.main !== module)());
const place = e => Bun.inspect(e).split("\n").find(line => line.startsWith("      at")).replace(/.*js:|\)/g, "");
const returned = () => new Error("x"), kept = [new Error(), new Error("x")];
console.log(place(returned()), kept.map(place).join());
