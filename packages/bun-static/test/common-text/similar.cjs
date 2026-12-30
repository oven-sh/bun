// Strings of the same length cross a few times each. The engine collects often, so it uses their cells again.
function side() {
  const [all, returned] = [[], []];
  return {
    make(place, n) {
      const encoding = n % 3 ? "latin1" : "utf16le";
      const bytes = Buffer.alloc(n % 3 ? 40000 : 80000, n % 6 ? "a" : "\u3042", encoding);
      bytes.write(`<${n}>`, 2 * (n % 9999), encoding);
      all[place] = bytes.toString(encoding);
    },
    get: place => all[place],
    pass: (place, f) => f(all[place]),
    swap: (place, text) => [returned[place] ?? text, (returned[place] = text)][0],
    useReturnedAsKey: place => void { [returned[place]]: 0 },
    useAsKey: place => void { [all[place]]: 0 },
    collect: () => void Bun.gc(true),
  };
}
// The comment leaves the text to the engine.
const engine = require("node:vm").runInThisContext(`/* bun:jsc */ (${side})()`);

let seed = +process.argv[3] || 1;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const kept = [];
let digest = 0n;
const note = text => void (digest = Bun.hash(`${digest} ${text.length} ${text.indexOf("<")} ${/<.*?>/.exec(text)}`));
for (let place = 0; place < 40; place++) engine.make(place, place);
for (let n = 40; n < +process.argv[2]; n++) {
  const places = n % 200 < 75 ? 3 : n % 200 < 150 ? 7 : 40;
  engine.make(below(places), n);
  for (let k = below(8); k--;) {
    const text = below(2) ? engine.get(below(places)) : engine.pass(below(places), text => text);
    note(text);
    if (!below(2)) note(engine.swap(below(10), text));
    if (!below(4)) note((kept[below(5)] = [text, text + n, n + text, text.slice(1)][below(4)]));
  }
  if (!below(20)) engine.useAsKey(below(places));
  if (!below(20)) engine.useReturnedAsKey(below(10));
  if (!below(10)) engine.collect();
}
kept.forEach(note);
console.log(digest);
