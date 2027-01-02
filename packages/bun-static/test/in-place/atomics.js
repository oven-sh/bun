// Atomics on each kind of integer.
for (const C of [Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array])
  for (const x of [-0, 1, -1, 200, 2 ** 31, 2 ** 40 + 3]) {
    const a = new C(new SharedArrayBuffer(16));
    console.log(Atomics.store(a, 1, x), Atomics.add(a, 1, x), Atomics.sub(a, 1, 7), Atomics.xor(a, 1, x));
    console.log(Atomics.or(a, 1, 64), Atomics.and(a, 1, x), Atomics.exchange(a, 1, x));
    console.log(
      Atomics.compareExchange(a, 1, x, -5),
      Atomics.compareExchange(a, 1, x, 9),
      Atomics.load(a, 1),
      a[0],
      a[2],
    );
  }
