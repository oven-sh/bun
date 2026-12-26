// A built-in that leaves a call to the engine means the original, whatever the program has put in its place.
import stream from "node:stream";

const holder = new Bun.Transpiler();
let calls = 0;
const wrap = f =>
  function (...args) {
    if (++calls > 5) throw new Error("it calls itself");
    return f.apply(this, args);
  };
const getterOf = (o, key) => ({ get: wrap(Object.getOwnPropertyDescriptor(o, key).get) });
function show(f) {
  calls = 0;
  try {
    console.log(f(), calls);
  } catch (error) {
    console.log(error.code ?? error.message, calls);
  }
}

Date.prototype.toLocaleString = wrap(Date.prototype.toLocaleString);
show(() => new Date(1e12).toLocaleString());
show(() => new Date(1e12).toLocaleString("en-US", { dateStyle: "full" }));
show(() => new Date(1e12).toLocaleString("th-TH-u-nu-thai"));
Date.parse = wrap(Date.parse);
show(() => Date.parse("March 7, 2020 (été)"));
Intl.DateTimeFormat.prototype.resolvedOptions = wrap(Intl.DateTimeFormat.prototype.resolvedOptions);
show(() => new Intl.DateTimeFormat("th").resolvedOptions().locale);
Object.defineProperty(Intl.Collator.prototype, "compare", getterOf(Intl.Collator.prototype, "compare"));
show(() => new Intl.Collator("th").compare("a", "b"));
Object.defineProperty(AbortSignal.prototype, "aborted", getterOf(AbortSignal.prototype, "aborted"));
show(() => (holder.signal = new AbortController().signal).aborted);
stream.setDefaultHighWaterMark = wrap(stream.setDefaultHighWaterMark);
show(() => stream.setDefaultHighWaterMark(true, 3));
stream.Readable.toWeb = wrap(stream.Readable.toWeb);
show(() => stream.Readable.toWeb(stream.Readable.from([])).locked);
process.getBuiltinModule = wrap(process.getBuiltinModule);
show(() => typeof process.getBuiltinModule("node:trace_events".slice(calls)));
