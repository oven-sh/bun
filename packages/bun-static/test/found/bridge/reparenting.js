// A context sees the new prototype although the first attempts to change it were cut short.
import { runInNewContext } from "node:vm";

const prototypeOf = runInNewContext(`Object.getPrototypeOf // ${process.argv.length}`);
const keep = runInNewContext("const all = []; o => all.push(o)");
function nearOverflow(o, prototype) {
  try {
    nearOverflow(o, prototype);
  } catch {
    Object.setPrototypeOf(o, prototype);
  }
}
function afterTimeout(o, prototype) {
  const late = () => {
    try {
      Bun.sleepSync(60);
    } catch {}
    Object.setPrototypeOf(o, prototype);
  };
  try {
    runInNewContext("late()", { late }, { timeout: 20 });
  } catch {}
  Object.setPrototypeOf(o, prototype);
}
for (const attempt of [afterTimeout, nearOverflow])
  for (const [o, prototype, show] of [
    [{}, null, keep],
    [[], null, keep],
    [{}, null, prototypeOf],
    [{ __proto__: null }, {}, prototypeOf],
  ]) {
    show(o);
    attempt(o, prototype);
    console.log(attempt.name, prototypeOf(o) === prototype);
  }

// The engine has an object of its own for these. The script holds on to that, since crossing again would mend it.
const watch = runInNewContext("o => () => Object.getPrototypeOf(o)");
for (const make of [
  () => new Date(0),
  () => new Uint8Array(1),
  () => Promise.resolve(),
  () => new URL("http://a/"),
  () => new Headers(),
  () => new AbortController().signal,
]) {
  let o, seen;
  const cut = () => void Object.setPrototypeOf(o, null);
  function deep() {
    try {
      deep();
    } catch {
      cut();
    }
  }
  function step() {
    seen = undefined;
    seen = watch((o = make()));
    cut();
  }
  seen = watch((o = make()));
  deep();
  console.log(seen() === null);
  let stale = 0;
  for (let n = 0; n < 100; n++) {
    try {
      runInNewContext("for (;;) step()", { step }, { timeout: 1 });
    } catch {}
    if (Object.getPrototypeOf(o) === null && seen?.()) stale++;
  }
  console.log(stale);
}

// A timeout may have cut off only the copy, which crossing again mends.
let [bytes, orphans] = [undefined, 0];
for (let n = 0; n < 200; n++) {
  const step = () => void (watch((bytes = Buffer.alloc(1))), Object.setPrototypeOf(bytes, null));
  try {
    runInNewContext("for (;;) step()", { step }, { timeout: 1 });
  } catch {}
  if (bytes && watch(bytes)() !== Object.getPrototypeOf(bytes)) orphans++;
}
console.log(orphans);

// On the way through Object.prototype, nothing is lost and nothing stays behind.
const headers = Object.setPrototypeOf(new Headers({ a: "1" }), null);
watch(headers);
for (const prototype of [Object.prototype, null, Headers.prototype]) Object.setPrototypeOf(headers, prototype);
console.log(runInNewContext("o => o.get('a')")(headers));
const date = Object.assign(new Date(0), { secret: {} });
const secret = runInNewContext("o => () => o.secret")(date);
delete date.secret;
for (const prototype of [Object.prototype, null]) Object.setPrototypeOf(date, prototype);
console.log(secret());
