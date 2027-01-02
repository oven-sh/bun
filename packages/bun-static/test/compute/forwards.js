// Arguments that are no list until they have to be, guesses that fail, and objects whose slots have moved.
const two = process.argv.length;
const unknown = x => [x, x, x, x][two];
function show() {
  return this?.tag + ":" + arguments.length + ":" + Array.from(arguments, String);
}
const holder = { tag: "h", show };
const grabs = { apply: (self, list) => ((list[0] = "changed"), list.length) };
const forwarders = [
  (...list) => show(...list),
  (...list) => holder.show(...list) + list.length,
  (...list) => holder.none?.show(...list),
  (...list) => holder.none(...list),
  (...list) => grabs.apply(null, list) + list[0] + show(...list),
  (...list) => "" + list[unknown("length")] + list[unknown(-0)] + list[unknown(0.5)],
  (...list) => Math.max(...list),
  function (a, b = "b") {
    a = "other";
    return show.apply(holder, arguments) + a + b;
  },
  function () {
    let text = "";
    for (let n = 0; n <= arguments.length; n++) text += arguments[n];
    return text;
  },
];
for (const f of forwarders)
  for (let count = 0; count < 7; count++)
    try {
      console.log(f(...Array.from({ length: count }, (_, n) => n + "" + two)));
    } catch (error) {
      console.log(error.name);
    }

function mix(words, rounds = 3, start) {
  let sum = 0;
  start = start || 1;
  for (let n = 4 - rounds; n < 6; n++) {
    words[n] ^= ((words[n - 1] >>> 1) ^ (start << 30)) | (n * 2);
    sum += words[n];
  }
  return sum + " " + words;
}
for (const make of [Array, Int32Array, Uint32Array, Float64Array])
  for (const rounds of [undefined, 4, "2", 2.5, null])
    console.log(unknown(mix)(make.of(-1, 2 ** 31, 7, 0.5), rounds, rounds));
const wide = Uint32Array.of(2 ** 32 - two, 5, 2 ** 31);
for (let n = 0, x = 0; n < 2 + two; n++) console.log((x ^= wide[n]), (wide[n] * wide[n]) | 0, (wide[n] + x) >>> 0);
console.log([10, "10", 10.5, -0, null].map(x => unknown(x) === 10).join());

function* upTo(n) {
  for (let i = 0; i < n; i++) yield i;
}
const numbers = upTo(3 + two);
for (const n of numbers) console.log(n, n === 1 ? (numbers.extra = n) : n === 3 && numbers.return(7).value);
class Tagged extends Promise {
  tag = two;
}
const slow = () => Promise.resolve(two).then(x => x + 1);
for (const promise of [
  Object.freeze(slow()),
  Object.assign(slow(), { a: 1, b: 2 }),
  new Tagged(resolve => resolve(slow())),
])
  console.log(await promise, Object.keys(promise).join());

const registry = new FinalizationRegistry(() => {});
for (let count = 0; count < 4; count++) {
  for (let n = 0; n < count; n++) registry.register(holder, n, grabs);
  console.log(registry.unregister(grabs), registry.unregister(grabs));
}
