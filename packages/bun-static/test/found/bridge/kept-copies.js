// The engine has copies of these objects. A script keeps them, changes them, and passes them on.
import { inspect, isDeepStrictEqual } from "node:util";
import vm from "node:vm";

const context = vm.createContext({});
/** Runs code with an "x" that only crosses once. */
const keep = vm.runInContext("x => (code, f) => eval(code)", context);

const readBefore = new Date(process.argv.length * 1e9);
console.log(readBefore.getFullYear(), readBefore.getMonth());
const withReadBefore = keep(readBefore);
withReadBefore("void x.setFullYear(2001, 6)");
console.log(readBefore.getFullYear(), readBefore.getMonth());

const date = new Date(0),
  withDate = keep(date);
for (const read of [
  d => d.getTime(),
  d => +d,
  d => d.getFullYear(),
  d => d.getFullYear() + d.getFullYear(),
  d => d.toISOString(),
  d => d.toUTCString(),
  d => JSON.stringify({ d }),
  d => +new Date(d),
  d => +structuredClone(d),
  d => inspect(d),
  d => Bun.inspect(d),
  d => d,
  d => d.setUTCHours(3),
]) {
  withDate("void x.setUTCFullYear(x.getUTCFullYear() + 1, 5)");
  console.log(read(date));
}
withDate("void x.setTime(7)");
console.log(isDeepStrictEqual(date, new Date(7)));
for (const change of [
  d => d.setTime(5),
  d => d.setUTCMonth(3, 4),
  d => d.setSeconds(9),
  d => d.setTime(NaN),
  d => d.setUTCFullYear(2000),
])
  console.log(
    change(date),
    withDate("+x"),
    withDate("x.setTime(+x + 1), f()", () => +date),
  );
console.log(withDate("f(), +x", () => void date.setTime(11)));

const url = new URL("http://a/?a=1"),
  withURL = keep(url);
withURL("x.pathname = '/b'");
console.log(url.href, ((url.hash = "c"), withURL("x.href")));
withURL("x.searchParams.append('b', 2)");
console.log(url.searchParams.get("b"), url.searchParams.set("a", "3"), withURL("x.search"));
const query = url.searchParams,
  withQuery = keep(query);
withQuery("x.delete('a')");
console.log(url.search, withURL("x.search"));
withURL("x.search = 'z=1&y=2'");
console.log(query.size, [...query].join(), withQuery("x + ''"), query.sort(), withQuery("x + ''"), withURL("x.href"));
withURL("x.port = 81");
url.href = "http://a/b?y=2&z=1#c";
console.log(
  withURL("x.href"),
  withURL("x.port = 82, f(x)", u => new Request(u).url),
);
const alone = new URLSearchParams(),
  withAlone = keep(alone);
for (let n = 0; n < 3; n++) (alone.append("?ours", n), withAlone("x.append('theirs', x.size)"));
console.log(alone.toString());
// Each step must not take as long as the whole query.
for (let n = 0; n < 200_000; n++) alone.append("n", n);
console.log(keep(alone)("x.size"));

const pattern = /a/g;
console.log(keep(pattern)("x.exec('bba'), f(x)", p => p.lastIndex));

const add = vm.runInContext("x => void ((x.added = 1), (x.ours += 1), (x[Symbol.for('itself')] = x))", context);
for (const x of [
  new Date(0),
  /a/,
  new URL("a:b"),
  Promise.resolve(),
  Buffer.from("a"),
  new Float64Array(2),
  new ArrayBuffer(1),
  Object(1),
]) {
  x.ours = 1;
  add(x);
  const [withIt, found] = [keep(x), [x.added, x.ours, x[Symbol.for("itself")] === x]];
  found.push(withIt("delete x.added, x.later = () => 3, f(x)", o => ["added" in o, o.later()]));
  delete x.later;
  context.global = x;
  found.push(vm.runInContext("global.ours++, global.ours++, 'later' in global", context), x.ours);
  console.log(found.join());
}
context.start = () => Promise.resolve();
console.log(vm.runInContext("Object.assign(start(), { cancel: () => 'cancelled' })", context).cancel());
