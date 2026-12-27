// The seal lets the attributes of a method change. These operands make its shortcut give up.
const odd = value => ({ toString: () => value, valueOf: () => value });
function use(text, one) {
  const list = [1, 2, one];
  return [
    /s/.test(text),
    "as".indexOf(text),
    "as".replace(/s/, text),
    "as".slice(one),
    list.slice(one).length,
    list.join(text),
  ].join();
}
setTimeout(() => {
  for (let n = 0; n < 2000; n++) use("s", 1);
  for (const attributes of [{ writable: false }, { enumerable: true }, { configurable: false }]) {
    for (const { prototype } of [Array, String, RegExp])
      for (const key of ["test", "indexOf", "replace", "slice", "join"])
        if (key in prototype) Object.defineProperty(prototype, key, attributes);
    console.log(use("s", 1), use(odd("s"), odd(1)));
  }
});
export {};
