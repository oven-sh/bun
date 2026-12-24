// usage: <seed> <steps>. Keeps and changes values of the engine that take another form when memory is short.
import { deserialize, serialize } from "node:v8";

let [seed, sum] = [+process.argv[2], 0];
const r = limit => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % limit;
const any = list => list[r(list.length)];
/** In place of an older one, once there are so many. */
const keep = (list, most, x) => (list[list.length < most ? list.length : r(most)] = x);
function mix(x) {
  for (const c of String(x)) sum = (sum * 31 + c.charCodeAt(0)) | 0;
}

// A long text that both heaps have is a twin.
const [owners, texts] = [[], []];
const longText = () => (r(3) ? "ab" : "\u3042b").repeat(140000 + r(9000)) + r(1e6);
const readText = text => mix(text.length + text.slice(-9) + text[r(text.length)]);
const TEXTS = [
  () => keep(texts, 5, keep(owners, 3, deserialize(serialize(new Error(longText())))).message),
  () => keep(texts, 5, any(owners).message),
  () => keep(texts, 5, any(texts) + r(99)),
  () => keep(texts, 5, any(texts).slice(r(9))),
  () => keep(texts, 5, deserialize(serialize([any(texts)]))[0]),
  () => readText(any(texts)),
  () => readText(any(owners).message),
];

// A few bytes of the engine are parked if only the program has them.
const [chunks, events] = [[], []];
const bytes = serialize("abcdefg".repeat(100));
const sources = Array.from({ length: 40 }, (_, n) => bytes.subarray(50, 51 + (n < 30 ? n % 8 : r(600))));
const hold = data => [new MessageEvent("message", { data }), data];
const readEvent = ([event, data]) => mix([event.data === data, event.data[0]]);
const CHUNKS = [
  () => keep(chunks, 300, any(sources).toReversed()),
  () => keep(events, 9, hold(any(chunks))),
  () => keep(chunks, 300, any(chunks).toReversed()),
  () => (any(chunks)[0] = r(256)),
  () => any(chunks).fill(r(256)),
  () => (any(chunks).subarray(0)[0] = r(256)),
  () => mix(any(chunks).join()),
  () => readEvent(any(events)),
];

for (const step of [...TEXTS, ...CHUNKS]) step();
for (let n = +process.argv[3]; n > 0; n--) {
  any(r(30) ? CHUNKS : TEXTS)();
  if (!r(200)) await new Promise(resolve => setImmediate(resolve));
}
texts.forEach(readText);
events.forEach(readEvent);
mix(chunks.map(chunk => chunk.join()));
console.log(sum);
