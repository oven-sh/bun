// Atomics on static arrays, which no other thread can have.
// Spelled, without the system library: \bAtomics\b

for (const [name, change] of Object.entries({
  load: old => old,
  store: (_, x) => x,
  exchange: (_, x) => x,
  compareExchange: (old, x, y) => ((old | 0) === (x | 0) ? y : old),
  add: (old, x) => old + (x | 0),
  sub: (old, x) => old - (x | 0),
  and: (old, x) => old & x,
  or: (old, x) => old | x,
  xor: (old, x) => old ^ x,
}))
  HOST[`Atomics.${name}`] = function call(list, at, x, y) {
    const isOurs =
      $is(list, "typed") && (list instanceof Int32Array || list instanceof Uint32Array) && isUpTo(at, list.length - 1);
    if (
      !isOurs ||
      !(name === "load" || Number.isInteger(x)) ||
      $is(y, "object") ||
      (name === "compareExchange" && typeof y !== "number")
    )
      return fallBack(call, undefined, list, at, x, y);
    const old = numberOnly(list[numberOnly(at)]);
    list[numberOnly(at)] = change(old, numberOnly(x), numberOnly(y));
    return name === "store" ? numberOnly(x) + 0 : old;
  };
