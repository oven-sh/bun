// What a script calls while a function of a module can be suspended cannot be, and what leaves by an exception gives its registers back.
const section = (id, all) => [id, all.length, ...all], body = code => [code.length + 2, 0, ...code, 0x0b], name = s => [s.length, ...Buffer.from(s)];
const I = 0x7f, get = i => [0x20, i], k = n => [0x41, n], call = f => [0x10, f], load = [...k(0), 0x28, 2, 0];
const pad = Array.from({ length: 12 }, (_, i) => [...k(4 + i), ...get(0), 0x3a, 0, 0]).flat();
function make(hasMemory, imports) {
  const funcs = [
    [...get(0), ...call(1), ...get(0), ...call(0), 0x6a, ...get(0), ...call(1), 0x6a],
    [...get(0), ...call(0), ...k(1), 0x6a],
    [...get(0), ...k(3), 0x6c, ...(hasMemory ? [...load, 0x6a] : [])],
    [...get(0), ...k(63), 0x71, 0x45, 0x04, I, ...get(0), ...call(6), 0x05, ...get(0), 0x0b],
    [...(hasMemory ? pad : []), ...get(0), ...call(1)],
  ];
  const bytes = [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [1, 0x60, 1, I, 1, I]), ...section(2, [2, ...name("m"), ...name("wait"), 0, 0, ...name("m"), ...name("ask"), 0, 0]),
    ...section(3, [funcs.length, ...funcs.map(() => 0)]), ...(hasMemory ? section(5, [1, 0, 1]) : []),
    ...section(7, [4, ...["outer", "waits", "plain", "rare"].flatMap((s, i) => [...name(s), 0, 2 + i])]), 10, ...(all => [(all.length & 127) | 128, all.length >> 7, ...all])([funcs.length, ...funcs.flatMap(body)])];
  return new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes)), { m: imports }).exports;
}
(async () => {
  for (const hasMemory of [true, false]) {
    let refused = 0, throws = false;
    const ask = x => {
      if (throws) throw new Error("no");
      try { return e.waits(x); } catch (error) { refused += error instanceof WebAssembly.SuspendError; }
      return e.plain(x);
    };
    const e = make(hasMemory, { wait: new WebAssembly.Suspending(async x => x + 1), ask }), outer = WebAssembly.promising(e.outer);
    let sum = 0, caught = 0;
    for (let i = 0; i < 3000; i++) sum = (sum + (await outer(i)) + e.plain(i)) | 0;
    throws = true;
    for (let i = 0; i < 64 * 300000; i += 16) try { sum = (sum + e.rare(i)) | 0; } catch (error) { caught += error.message === "no"; }
    throws = false;
    for (let i = 0; i < 300000; i++) try { e.waits(i); } catch (error) { caught += error instanceof WebAssembly.SuspendError; }
    console.log(sum, refused, caught, await outer(5));
  }
})();
