// Optimized code must not keep a value across a read that calls a listener. This imports nothing, so that the compiler knows all of it.

const opaque = value => (process.argv.length > 100 ? JSON.parse(process.argv[100]) : value);
const key = opaque("aborted");
let variable = 0;

function check(name, sum) {
  const controller = new AbortController();
  const [object, bytes] = [{ field: 1 }, new Uint8Array(4096).fill(1)];
  variable = 1;
  controller.signal.addEventListener("abort", () => {
    variable = object.field = 0;
    bytes.buffer.transfer(0);
  });
  new Thread(() => {}).join();
  for (let i = 0; i < 20_000; i++) sum(controller.signal, object, bytes);
  new Thread(() => controller.abort("reason")).join();
  const result = sum(controller.signal, object, bytes);
  if (result !== 3) console.log(name, result);
}

const load = (object, bytes) => variable + object.field + (bytes[100] | 0);

check("aborted", (signal, a, b) => load(a, b) + (signal.aborted ? load(a, b) : load(a, b) + 9));
check("reason", (signal, a, b) => load(a, b) + (signal.reason ? load(a, b) : load(a, b) + 9));
check("unused", (signal, a, b) => load(a, b) + (signal.aborted, load(a, b)));
check("by key", (signal, a, b) => load(a, b) + (signal[key], load(a, b)));
check("of anything", (signal, a, b) => load(a, b) + (opaque(signal).aborted, load(a, b)));
check("Reflect.get", (signal, a, b) => load(a, b) + (Reflect.get(signal, "aborted"), load(a, b)));
check("JSON.stringify", (signal, a, b) => load(a, b) + (JSON.stringify(signal, ["aborted"]), load(a, b)));
check("throwIfAborted", (signal, a, b) => {
  const before = load(a, b);
  try {
    signal.throwIfAborted();
  } catch {}
  return before + load(a, b);
});
console.log("done");
