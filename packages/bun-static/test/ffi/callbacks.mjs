import { CFunction, JSCallback, dlopen, ptr, read } from "bun:ffi";
import { AsyncLocalStorage } from "node:async_hooks";
import { LIBC, outcome, through } from "./common.mjs";

const libc = dlopen(LIBC, {
  qsort: { args: ["ptr", "usize", "usize", "function"] },
  puts: { args: ["cstring"] },
  chdir: { args: ["cstring"], returns: "i32" },
  __errno_location: { returns: "ptr" },
}).symbols;
const threads = dlopen("libpthread.so.0", {
  pthread_create: { args: ["ptr", "ptr", "function", "cstring"], returns: "i32" },
  pthread_join: { args: ["u64", "ptr"], returns: "i32" },
}).symbols;

function sorted(count, compare) {
  const numbers = Int32Array.from({ length: count }, (_, n) => (n * 7919) % 1009);
  using callback = new JSCallback((a, b) => compare(read.i32(a), read.i32(b)), {
    args: ["ptr", "ptr"],
    returns: "i32",
  });
  libc.qsort(numbers, count, 4, callback);
  return numbers.join();
}

libc.puts(sorted(300, (a, b) => JSON.parse(JSON.stringify({ a })).a - b));
console.log(sorted(5, (a, b) => (Bun.gc(true), sorted(3, (c, d) => d - c), b - a)));
let calls = 0;
console.log(
  outcome(() =>
    sorted(50, () => {
      if (++calls === 3) throw new RangeError("third");
    }),
  ),
  calls,
);
console.log(
  outcome(() => sorted(50, () => "no number")),
  libc.chdir("/no/such"),
  read.i32(libc.__errno_location()),
);

const down = through(n => n && down(n - 1) + 1, { args: ["i32"], returns: "i32" });
console.log(
  down(500),
  outcome(() => down(-1)),
  down(3),
);

function outer() {
  return [
    through(
      function inner() {
        return new Error().stack;
      },
      { returns: "cstring" },
    )(),
  ];
}
console.log(
  outer()[0]
    .match(/at (inner|outer)/g)
    .join(),
);

const storage = new AsyncLocalStorage();
const later = through(() => {
  console.log("in", storage.getStore());
  queueMicrotask(() => console.log("job", storage.getStore()));
}, {});
storage.run("context", later);

// There are more than have entries at a time.
let sum = 0;
for (let n = 0; n < 5000; n++) {
  const once = new JSCallback(() => (once.close(), n), { returns: "i32" });
  sum += CFunction({ ptr: once.ptr, returns: "i32" })();
}
console.log(sum);

const given = [];
function inThread(callback, text) {
  const id = new Uint8Array(8);
  const bytes = typeof text === "string" ? Buffer.from(text + "\0") : text;
  given.push(bytes);
  threads.pthread_create(id, null, callback, bytes);
  return () => threads.pthread_join(read.u64(ptr(id)), null);
}

process.on("uncaughtException", error => console.log("uncaught", error.message));
const print = new JSCallback(
  text => {
    console.log("posted", text, storage.getStore());
    queueMicrotask(() => console.log("after", text));
    if (text === "b") throw new Error(text);
  },
  { args: ["cstring"], threadsafe: true },
);
storage.run("other", () => ["a", "b", null, "é"].forEach(text => inThread(print, text)()));
const address = print.ptr;
print.close();
inThread(address, "closed")();
console.log("joined");

const { promise, resolve } = Promise.withResolvers();
const wake = new JSCallback(resolve, { args: ["u8"], threadsafe: true });
const join = inThread(wake, 300);
console.log(await promise, join(), print.ptr);
wake.close();

let total = 0;
const add = through(x => (total += x), { args: ["f64"], threadsafe: true });
for (let n = 0; n < 3000; n++) add(n / 2);
process.on("exit", () => console.log(total));
