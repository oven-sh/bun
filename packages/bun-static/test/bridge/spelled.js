// What only a small open program has.
import async_hooks from "node:async_hooks";
import vm from "node:vm";

function attempt(f) {
  try {
    return f();
  } catch (e) {
    return [e.name, e.code, e.message].join(" ");
  }
}
console.log("run time");

// The context behind a step of a generator
{
  const a = new async_hooks.AsyncLocalStorage();
  a.run(0, () => {});
  async function* g() {
    await 0;
    a.enterWith(1);
    yield;
  }
  for await (const x of g()) console.log(a.getStore());
}
// A reader that takes its buffer
{
  const b = new Uint8Array(4);
  const r = new ReadableStream({
    type: "bytes",
    pull(c) {
      c.enqueue(new Uint8Array([1, 2]));
    },
  }).getReader({ mode: "byob" });
  const { value } = await r.read(b);
  console.log(value, b.length);
}
// A time limit
{
  let finished = false;
  globalThis.spin = () => {
    try {
      for (;;)
        try {
          for (;;);
        } catch {}
    } finally {
      finished = true;
    }
  };
  console.log(
    attempt(() => vm.runInThisContext("spin()", { timeout: 50 })),
    finished,
  );
}
// Fake timers
{
  const { jest } = Bun.jest();
  jest.useFakeTimers();
  setTimeout(() => console.log("fired"), 1e6);
  jest.advanceTimersByTime(1e6);
  jest.useRealTimers();
}
