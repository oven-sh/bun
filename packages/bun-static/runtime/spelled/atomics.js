// Atomics on numbers. See static_tier/services.h.
// Spelled by the program itself: \bAtomics\b

const ATOMIC_SIZES = FORMATS.map(
  name => ({ Int8: -1, Uint8: 1, Int16: -2, Uint16: 2, Int32: -4, Uint32: 4 })[name] ?? 0,
);
"load store exchange compareExchange add sub and or xor".split(" ").forEach((name, operation) => {
  const [isLoad, isStore, compares] = [name === "load", name === "store", name === "compareExchange"];
  HOST[`Atomics.${name}`] = function call(list, at, given, next) {
    const x = isLoad ? 0 : given;
    const y = compares ? next : 0;
    let old = NaN;
    if (isOffset(at, MAX_BUFFER) && Number.isInteger(x) && typeof y === "number") {
      const n = numberOnly(at) >>> 0;
      if ($is(list, "typed"))
        old = $c_typed_atomically(list, ATOMIC_SIZES[list.$$format] | 0, n, operation, numberOnly(x), y);
      else if ($is(list, "host")) old = $c_host_atomically(idOf(list) | 0, n, operation, numberOnly(x), y);
    }
    if (old !== old) return fallBack(call, undefined, list, at, given, next);
    return isStore ? numberOnly(x) + 0 : old;
  };
});
