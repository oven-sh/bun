// FFI, WebAssembly with shared memory, and node:vm sandboxes with timeouts, from threads.
import { dlopen, JSCallback, read } from "bun:ffi";
import vm from "node:vm";
import { eq, ok, par, range, rounds } from "./lib/shared.ts";

const { symbols: c } = dlopen("libc.so.6", {
  qsort: { args: ["ptr", "usize", "usize", "function"] },
  usleep: { args: ["u32"] },
  strerror: { args: ["i32"], returns: "cstring" },
});
const cmp = new JSCallback((a, b) => read.i32(a) - read.i32(b), { args: ["ptr", "ptr"], returns: "i32" });
const mod = new WebAssembly.Module(
  new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 2, 9, 1, 1, 101, 1, 109, 2, 3, 1, 10, 3, 2, 1, 0, 7, 5, 1, 1,
    102, 0, 0, 10, 12, 1, 10, 0, 65, 0, 65, 1, 254, 30, 2, 0, 11,
  ]),
);
const script = new vm.Script("out = items.map(x => x * 2).join()"),
  spin = new vm.Script("for (;;) ({})");
for await (const r of rounds()) {
  const m = new WebAssembly.Memory({ initial: 1, maximum: 10, shared: true });
  await par(4, async t => {
    const a = Int32Array.from(range(100), i => (i * 37) % 100);
    c.qsort(a, 100, 4, cmp);
    eq(a.join(), range(100).join());
    c.usleep(100);
    eq(String(c.strerror(2)), "No such file or directory");
    const f = (await WebAssembly.instantiate(mod, { e: { m } })).exports.f as Function;
    for (const i of range(2000)) f();
    m.grow(1);
    const ctx = vm.createContext({ items: [t, 1] });
    script.runInContext(ctx, { timeout: 60_000 });
    eq(ctx.out, t * 2 + ",2");
    if (t & 1)
      try {
        spin.runInContext(ctx, { timeout: 3 });
        ok(false);
      } catch (e: any) {
        eq(e.code, "ERR_SCRIPT_EXECUTION_TIMEOUT");
      }
    await Bun.sleep(1);
  });
  eq(new Int32Array(m.buffer)[0], 8000);
  eq(m.buffer.byteLength, 5 * 65536);
}
